import { useException } from "../shared/error";

/**
 * Declare duplex when reconstructing a Request as a stream (required under Node when there is a body)
 * 以流的方式重建 Request 时需要声明 duplex（Node 下存在 body 时必须）
 */
export type StreamingRequestInit = RequestInit & { duplex?: "half" };

/**
 * Tracks requests whose streaming read exceeded the limit: distinguishes over-limit from malformed on read failure, without relying on runtime-wrapped error messages
 * 记录流式读取超出上限的请求：读取失败时区分「超限」与「格式错误」，不依赖运行时包装过的错误消息
 */
const overflowed = new WeakSet<Request>();

/**
 * Cap the request body: a Content-Length over the limit throws 413 immediately; a known length safely within the limit returns the original request unchanged (no reconstruction or stream wrapping); all other cases (including chunked and invalid lengths) are limited while streaming, and on overflow the reader receives a stream error (recorded in overflowed)
 * 限制请求体大小：Content-Length 超过上限时立即抛出 413；已知长度且安全地落在上限内时原样返回原请求（不重建、不包装流）；其余情况（包括 chunked 与非法长度）在流式读取过程中限制，超限时读取方收到流错误（记录在 overflowed 中）
 */
export function limitRequestBody(req: Request, maxBytes: number): Request {
  const length = req.headers.get("content-length");
  if (length && Number(length) > maxBytes) useException("Request body too large", { status: 413 });
  if (!req.body) return req;
  // Fast path: Content-Length is a valid non-negative decimal integer and is within the limit — skip Request reconstruction and TransformStream wrapping.
  // This path trusts the upstream Content-Length and is safe only when the HTTP parser guarantees CL consistency; untrusted synthetic Requests still go through streaming counting.
  //
  // 快速路径：Content-Length 是有效的非负十进制整数且落在上限之内——跳过 Request 重建与 TransformStream 包装。
  // 该路径信任上游的 Content-Length，仅在 HTTP 解析器保证 CL 一致时才安全；不受信任的合成 Request 仍走流式计数。
  if (length !== null && /^\d+$/.test(length)) {
    const bytes = Number(length);
    if (Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= maxBytes) return req;
  }
  const init: StreamingRequestInit = {
    method: req.method,
    headers: req.headers,
    signal: req.signal,
    body: limitBody(req.body, maxBytes, () => overflowed.add(limited)),
    duplex: "half",
  };
  const limited = new Request(req.url, init);
  return limited;
}

/**
 * Read failure: throw 413 when the limit is exceeded mid-stream, 400 otherwise (malformed)
 * 读取失败：流式读取中途超出上限时抛出 413，否则抛出 400（格式错误）
 */
export function bodyReadError(limited: Request): never {
  if (overflowed.has(limited)) useException("Request body too large", { status: 413 });
  useException("Parse error", { status: 400 });
}

/**
 * Wrap the body stream with a byte cap, aborting the read when exceeded
 * 用字节上限包装请求体流，超出时中断读取
 */
function limitBody(body: ReadableStream<Uint8Array>, maxBytes: number, onExceed: () => void): ReadableStream<Uint8Array> {
  let size = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          onExceed();
          controller.error(new Error("Request body too large"));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

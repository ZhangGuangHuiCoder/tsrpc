/**
 * HTTP server layer, built on node:http.
 * Chains IncomingMessage → Web Request → fetch → ServerResponse into one flow.
 *
 * HTTP 服务器层，基于 node:http 构建。
 * 将 IncomingMessage → Web Request → fetch → ServerResponse 串成一条流程。
 */
import { createServer, type IncomingMessage, type Server as Server_, type ServerResponse } from "node:http";
import { pipeline, Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

import { errMessage, log } from "../shared";
import type { StreamingRequestInit } from "./body-limit";
import type { HttpHandler } from "./handler";

/**
 * Options for cross-runtime serve
 * 跨运行时 serve 的选项
 */
type ServeOptions = {
  fetch: HttpHandler;
  /**
   * Port to listen on, default 0 (random port)
   * 监听端口，默认 0（随机端口）
   */
  port?: number;
};

/**
 * Handle for the started server
 * 已启动服务器的操作句柄
 */
export type Server = {
  readonly url: URL;
  /**
   * Stop listening and close connections: idle connections close immediately, in-flight requests wait at most `GRACE_MS`, after which they are force-closed (including long-lived SSE)
   * 停止监听并关闭连接：空闲连接立即关闭，进行中的请求最多等待 `GRACE_MS`，之后被强制关闭（包括长连接的 SSE）
   */
  stop: () => Promise<void>;
};

/**
 * Maximum time (ms) to wait for in-flight requests to finish during shutdown
 * 关闭时等待进行中请求结束的最长时间（毫秒）
 */
const GRACE_MS = 3000;

/**
 * Start the HTTP server (node:http, works on Bun and Node.js 22+): IncomingMessage → Web Request → fetch → ServerResponse
 * 启动 HTTP 服务器（node:http，可在 Bun 与 Node.js 22+ 上运行）：IncomingMessage → Web Request → fetch → ServerResponse
 */
export async function serve({ fetch, port = 0 }: ServeOptions): Promise<Server> {
  const server = createServer(async (req, res) => {
    try {
      const response = await fetch(toWebRequest(req, abortOnClose(res)));
      // Responding before the request body is fully consumed (e.g. limit exceeded → 413): close this connection after the response. Otherwise, leftover body bytes on a keep-alive connection cause the client's next request to hang indefinitely
      // 在请求体被完全消费之前就响应（例如超出上限 → 413）：响应后关闭该连接。否则 keep-alive 连接上残留的请求体字节会让客户端的下一次请求无限挂起
      sendWebResponse(res, response, !req.complete);
    } catch (err: unknown) {
      log.error(`HTTP: ${errMessage(err)}`);
      // Return 500 if writeHead has not been called yet; otherwise destroy the connection
      // 如果尚未调用 writeHead 则返回 500；否则销毁连接
      if (res.headersSent) return void res.destroy();
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
    }
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, () => {
      const addr = server.address();
      // Bind to all interfaces; report localhost as the externally reachable address; use the system-assigned actual port when port is 0
      // 绑定所有网络接口；以 localhost 作为对外可达地址；port 为 0 时使用系统实际分配的端口
      const bound = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        url: new URL(`http://localhost:${bound}`),
        stop: () => closeServer(server),
      });
    });
  });
}

/**
 * Graceful shutdown: stop accepting and disconnect idle connections first, then force-close anything still running past the grace period (e.g. SSE)
 * 优雅关闭：先停止接受新连接并断开空闲连接，再强制关闭超过宽限期仍在运行的部分（例如 SSE）
 */
function closeServer(server: Server_): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => server.closeAllConnections(), GRACE_MS);
    timer.unref?.();
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.closeIdleConnections();
  });
}

/**
 * Signal triggered when the client disconnects before the response ends: lets `req.signal` cancel in-flight processing
 * 客户端在响应结束前断开时触发的信号：让 `req.signal` 能够取消进行中的处理
 */
function abortOnClose(res: ServerResponse): AbortSignal {
  const controller = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

/**
 * Node IncomingMessage → Web Request (streamed when a body is present)
 * Node IncomingMessage → Web Request（存在 body 时以流的方式传入）
 */
function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const url = new URL(req.url ?? "/", `http://${req.headers.host || "localhost"}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) headers.append(key, v);
    else headers.append(key, value);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const init: StreamingRequestInit = {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : null,
    duplex: hasBody ? "half" : undefined,
    signal,
  };
  return new Request(url.href, init);
}

/**
 * Web Response → Node ServerResponse (strip the hop-by-hop transfer-encoding to avoid conflicting with Node's automatic chunking)
 * Web Response → Node ServerResponse（去掉逐跳首部 transfer-encoding，避免与 Node 的自动分块冲突）
 */
function sendWebResponse(res: ServerResponse, response: Response, close: boolean): void {
  // Object.fromEntries keeps only the last entry for duplicate keys; multiple Set-Cookie headers must be written as an array
  // Object.fromEntries 对重复的键只保留最后一项；多个 Set-Cookie 响应头必须写成数组
  const raw: Record<string, string | string[]> = Object.fromEntries(response.headers);
  delete raw["transfer-encoding"];
  if (close) raw.connection = "close";
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) raw["set-cookie"] = cookies;
  res.writeHead(response.status, raw);
  if (!response.body) return void res.end();

  // Pipeline handles both directions: destroy the connection when the source stream errors (won't become an uncaught exception);
  // when the client disconnects early, destroy the source stream so the Web stream cancel triggers — otherwise long-lived producers (like SSE) keep writing into an unread stream
  //
  // pipeline 同时处理两个方向：源流出错时销毁连接（不会变成未捕获异常）；
  // 客户端提前断开时销毁源流，从而触发 Web 流的 cancel——否则长生命周期的生产者（例如 SSE）会继续写入无人读取的流
  pipeline(Readable.fromWeb(response.body as NodeWebReadableStream), res, (err) => {
    if (err && (err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") log.error(`HTTP response stream interrupted: ${errMessage(err)}`);
  });
}

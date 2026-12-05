import { ZodError } from "zod";

import type { RuntimeProcedure } from "../core";
import { SseSubject, toSseResponse } from "../core/sse";
import { errMessage, log, type HttpErrorCause } from "../shared";

/**
 * JSON response; when the procedure returns undefined (e.g. Promise<void>), serialize as null so the body is always valid JSON
 * JSON 响应；过程返回 undefined 时（例如 Promise<void>）序列化为 null，保证请求体始终是合法 JSON
 */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body ?? null), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Convert an exception to error content `{ code, message, data? }`, where code is a standard HTTP status code:
 * Error.cause carrying a 400–599 status (see useException) → that status; ZodError → 400;
 * everything else → 500 with a fixed message: driver/filesystem errors may contain internal details such as SQL or paths, which go to logs only.
 * Public custom filters (`@Catch`) may reuse this function to avoid duplicating the mapping everywhere.
 *
 * 将异常转换为错误内容 `{ code, message, data? }`，其中 code 是标准 HTTP 状态码：
 * Error.cause 携带 400–599 状态码时（见 useException）取该状态码；ZodError → 400；
 * 其余情况 → 500 并使用固定文案：驱动/文件系统错误可能包含 SQL 或路径等内部细节，这些只写入日志。
 * 对外暴露的自定义过滤器（`@Catch`）可以复用本函数，避免到处重复这份映射。
 */
export function mapExceptionToHttpError(err: unknown): {
  code: number;
  message: string;
  data?: unknown;
} {
  if (err instanceof ZodError) return { code: 400, message: "Invalid parameters", data: err.issues };
  if (err instanceof Error && !(err.cause instanceof Error)) {
    // When cause is an Error, it is a wrapped original error — not an HTTP error descriptor
    // cause 是 Error 时，说明它是被包装的原始错误，而不是 HTTP 错误描述
    const { status, data } = (err.cause ?? {}) as Partial<HttpErrorCause>;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      return data === undefined ? { code: status, message: err.message } : { code: status, message: err.message, data };
    }
  }
  return { code: 500, message: "Internal server error" };
}

/**
 * Convert an exception to an error response
 * 将异常转换为错误响应
 */
export function errorResponse(err: unknown): Response {
  const body = mapExceptionToHttpError(err);
  return jsonResponse(body, body.code);
}

/**
 * SSE procedure: errors are delivered as an error event over the SSE channel, avoiding EventSource disconnecting on a non-200 response
 * SSE 过程：错误通过 SSE 通道以 error 事件送达，避免 EventSource 因非 200 响应而断开
 */
export async function resolveSse(procedure: RuntimeProcedure, params: unknown, req: Request): Promise<Response> {
  const subject = new SseSubject();
  try {
    const result = await procedure.resolve(params, req);
    if (result instanceof SseSubject || result instanceof ReadableStream) return toSseResponse(result);
    subject.sendEvent({
      event: "error",
      data: {
        message: "SSE procedure must return an SseSubject or ReadableStream",
      },
    });
  } catch (err) {
    const { code, message } = mapExceptionToHttpError(err);
    if (code === 500) log.error(`SSE ${procedure.method}: ${errMessage(err)}`);
    subject.sendEvent({
      event: "error",
      data: {
        message,
        issues: err instanceof ZodError ? err.issues : undefined,
      },
    });
  }
  subject.close();
  return toSseResponse(subject);
}

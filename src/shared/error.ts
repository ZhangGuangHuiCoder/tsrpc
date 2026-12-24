/**
 * HTTP error information on a standard Error `cause`; `status` is a standard HTTP status code
 * 标准 Error 的 `cause` 上承载的 HTTP 错误信息；`status` 是标准 HTTP 状态码
 */
export type HttpErrorCause = {
  status: number;
  data?: unknown;
};

/**
 * Single entry point for throwing: throws a standard Error with `cause` set to an HttpErrorCause (e.g. `{ status: 401 }`) or the wrapped original exception
 * 抛错的统一入口：抛出标准 Error，其 `cause` 为 HttpErrorCause（例如 `{ status: 401 }`）或被包装的原始异常
 */
export function useException(message: string, cause?: unknown): never {
  throw new Error(message, { cause });
}

/**
 * Convert any error to a readable message: use the message for Error; otherwise JSON-stringify or stringify the value
 * 把任意错误转换为可读消息：Error 使用其 message；其他值先尝试 JSON 序列化，否则转为字符串
 */
export function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

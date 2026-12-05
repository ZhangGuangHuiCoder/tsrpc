import { Catch, mapExceptionToHttpError, ZodError, type ExceptionHost } from "@ofis/tsrpc";

/** Global exception filter: keeps the framework's default mapping and only replaces parameter errors with a plain English message */
@Catch()
export class AllCatchErrorHandler {
  catch(exception: unknown, host: ExceptionHost) {
    const { code, message, data } = mapExceptionToHttpError(exception);
    return {
      status: code,
      message: exception instanceof ZodError ? "Invalid parameters" : message,
      data: data ?? (code === 500 ? { method: host.method } : undefined),
    };
  }
}

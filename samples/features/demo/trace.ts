import { type HttpMiddleware } from "@ofis/tsrpc";

/** HTTP-layer plugin middleware: stamps each response with a request id and records duration (a separate chain from RPC onion middleware) */
export const globalTrace: HttpMiddleware = async (ctx, next) => {
  const requestId = ctx.get("x-request-id") ?? crypto.randomUUID();
  const start = performance.now();
  ctx.set("x-request-id", requestId);
  try {
    await next();
  } finally {
    console.info(`${requestId} ${ctx.method} ${ctx.path} ${ctx.res.status} ${Math.round(performance.now() - start)}ms`);
  }
};

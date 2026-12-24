import { Controller, Ctx, Middleware, Query, useException, zod, type Context } from "@ofis/tsrpc";

/** Example RPC middleware — records the duration in ctx.state */
const timingMiddleware: Middleware = async (ctx, next) => {
  const state = (ctx.state ??= {}) as Record<string, unknown>;
  const start = performance.now();
  try {
    return await next();
  } finally {
    state.durationMs = Math.round(performance.now() - start);
  }
};

/** Example RPC middleware — demonstrates reading and writing state on Context */
const auditMiddleware: Middleware = async (ctx, next) => {
  const state = (ctx.state ??= {}) as Record<string, unknown>;
  state.startedAt = new Date().toISOString();
  return next();
};

const echoInput = zod.object({ message: zod.string().describe("Message to echo back") });

/**
 * Demonstrates the @Middleware decorator (RPC layer, distinct from HTTP HttpMiddleware):
 * - @Middleware on a class applies to all methods (onion order: later declarations are more outer)
 * - @Middleware on a method applies only to that method
 */
@Controller({ tag: "Demo" })
@Middleware(timingMiddleware, auditMiddleware)
export class DemoController {
  /** A plain query — passes through the two class-level middleware */
  @Query({ summary: "Health check" })
  ping() {
    return { ok: true, from: "demo.ping" };
  }

  /** With method-level middleware: more inner than the class-level ones (class middleware runs first, then method middleware, then the handler) */
  @Middleware(async (ctx: Context, next) => {
    const state = (ctx.state ??= {}) as Record<string, unknown>;
    state.methodLevel = true;
    return next();
  })
  @Query({ schema: echoInput, summary: "Echo message" })
  echo(input: zod.infer<typeof echoInput>) {
    const ctx = Ctx;
    return {
      echo: input.message,
      state: ctx.state,
    };
  }

  /** Deliberately throws to demonstrate the global exception filter's error mapping */
  @Query({ summary: "Trigger an error" })
  boom() {
    useException("Something went wrong in demo.boom", { status: 418 });
  }
}

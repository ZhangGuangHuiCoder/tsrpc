import { useException, type Context, type Middleware } from "@ofis/tsrpc";

/** Procedures that do not require sign-in; the sign-in procedure itself must be public, otherwise the first token cannot be obtained */
const PUBLIC_METHODS = new Set(["auth.login", "auth.verify", "upload.logo"]);

/**
 * Global sign-in guard (registered in bootstrap's middlewares):
 * - public procedures pass through; when a token is present, authMiddleware has already populated ctx.claims;
 * - all other procedures return 401 when not signed in.
 *
 * ctx.claims / ctx.session are mounted automatically by the framework's built-in authMiddleware (injected automatically when bootstrap is configured with jwt).
 */
export const authGuard: Middleware = (ctx: Context, next: () => Promise<unknown>) => {
  if (!PUBLIC_METHODS.has(ctx.method) && !ctx.claims) useException("Not signed in", { status: 401 });
  return next();
};

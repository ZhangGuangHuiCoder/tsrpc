import { tryGetContext } from "../http/async-context";
import { useException } from "../shared/error";
import type { ProcedureKind } from "./metadata";

// =============================================================================
// RPC Context — request-scoped context threaded through the middleware chain and procedure handler
// RPC 上下文 —— 贯穿中间件链与过程处理器的请求级上下文
// =============================================================================

/**
 * RPC invocation context. One per request, passed layer by layer along the onion middleware chain,
 * and retrieved as the same instance inside a procedure method via `Ctx`.
 *
 * Fields written by the framework:
 * - method / type / params / req — locked read-only by createContext
 * - claims / session / sign / clear — mounted automatically by authMiddleware, see src/core/auth.ts
 *
 * Business code may extend it freely: `ctx.user = { id: 1 }`, `Ctx.role = 'admin'`.
 *
 * RPC 调用上下文。每个请求一个，沿洋葱式中间件链逐层传递，
 * 在过程方法内通过 `Ctx` 取回的也是同一个实例。
 *
 * 框架写入的字段：
 * - method / type / params / req — 由 createContext 锁定为只读
 * - claims / session / sign / clear — 由 authMiddleware 自动挂载，参见 src/core/auth.ts
 *
 * 业务代码可自由扩展：`ctx.user = { id: 1 }`、`Ctx.role = 'admin'`。
 */
export interface Context {
  /**
   * Procedure path, e.g. `auth.login` (read-only, locked by createContext)
   * 过程路径，例如 `auth.login`（只读，由 createContext 锁定）
   */
  readonly method: string;
  /**
   * Procedure kind (read-only)
   * 过程类型（只读）
   */
  readonly type: ProcedureKind;
  /**
   * Raw input parameters (read-only; already validated by the schema and unpacked by parseArgs)
   * 原始输入参数（只读；已由 schema 校验并由 parseArgs 解包）
   */
  readonly params?: unknown;
  /**
   * Current HTTP Request (read-only; undefined in non-HTTP scenarios such as SSE)
   * 当前 HTTP 请求（只读；在 SSE 等非 HTTP 场景下为 undefined）
   */
  readonly req?: Request;

  // ---- Auth (auto-mounted by authMiddleware; createContext provides noop fallbacks) ----
  // ---- 认证（由 authMiddleware 自动挂载；createContext 提供空实现兜底） ----

  /**
   * Verified JWT claims; undefined when the request carries no valid token,
   *  a null check in business code distinguishes public procedures from those requiring sign-in
   *
   * 已校验的 JWT claims；请求未携带有效 token 时为 undefined，
   *  业务代码中做空值判断即可区分公开过程与需要登录的过程
   */
  claims?: Record<string, unknown>;
  /**
   * Server-side Session: keyed by `claims.sub` in the global default cache,
   *  reuse claims already verified by authMiddleware when the signature header is unchanged; re-verification occurs only when the header changes or there is no context, and the SessionService singleton is reusable across requests
   *
   * 服务端 Session：在全局默认缓存中以 `claims.sub` 为键，
   *  签名请求头未变时复用 authMiddleware 已校验的 claims；仅在请求头变化或没有上下文时重新校验，SessionService 单例可跨请求复用
   */
  session: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<unknown>;
    has(key: string): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    toJSON(): Promise<Record<string, unknown>>;
    clear(): Promise<void>;
  };
  /**
   * Issue a JWT (writes the Set-Authorization header + ctx.req.authorization,
   *  the client saves it automatically so later requests need no manual Authorization)
   *
   * 签发 JWT（写入 Set-Authorization 请求头 + ctx.req.authorization，
   *  客户端会自动保存，后续请求无需手动设置 Authorization）
   */
  sign(claims: { sub: string; [key: string]: unknown }): Promise<string>;
  /**
   * Clear the client token (writes an empty Set-Authorization header; combine with session.clear() for a full sign-out)
   * 清除客户端 token（写入空的 Set-Authorization 请求头；配合 session.clear() 可完整登出）
   */
  clear(): void;

  /**
   * Custom business fields such as `ctx.user` and `ctx.role`.
   *  Context itself performs no validation; any middleware/handler may read and write them freely
   *
   * 自定义业务字段，例如 `ctx.user` 和 `ctx.role`。
   *  Context 自身不做校验；任何中间件 / 处理器都可自由读写
   */
  [key: string]: unknown;
}

/**
 * Create an RPC context instance. Only method/type/params/req are locked read-only;
 * session/sign/clear get noop fallbacks (overridden with real implementations once authMiddleware is registered),
 * and all other fields may be assigned freely by business code.
 *
 * 创建 RPC 上下文实例。仅 method/type/params/req 被锁定为只读；
 * session/sign/clear 获得空实现兜底（注册 authMiddleware 后会被真实实现覆盖），
 * 其余字段可由业务代码自由赋值。
 *
 * @param init  must provide method / type; session/sign/clear are optional (noop fallback)
 *              必须提供 method / type；session/sign/clear 可选（空实现兜底）
 */
export function createContext(init: Omit<Context, "session" | "sign" | "clear"> & Partial<Pick<Context, "session" | "sign" | "clear">>): Context {
  const ctx = {
    session: {
      get: async () => undefined,
      set: async () => undefined,
      has: async () => false,
      delete: async () => false,
      toJSON: async () => ({}),
      clear: async () => {},
    },
    sign: async () => {
      throw new Error("JWT not configured");
    },
    clear: () => {},
    ...init,
  } as Context;
  for (const key of ["method", "type", "params", "req"])
    Object.defineProperty(ctx, key, {
      value: ctx[key],
      enumerable: true,
      writable: false,
      configurable: false,
    });
  return ctx;
}

/**
 * Get the RPC Context for the current request (internal; the public entry point is the `Ctx` facade) —
 * the framework stores one in the async local storage, so requests cannot bleed into each other.
 *
 * Note: Controller classes are process-wide singletons; **do not** store request state in instance fields,
 * keep all data shared across methods on ctx (`ctx.foo = ...`).
 *
 * 获取当前请求的 RPC Context（内部使用；对外入口是 `Ctx` 门面）——
 * 框架把 Context 存放在异步局部存储中，因此请求之间不会相互串扰。
 *
 * 注意：控制器类是进程级单例；**不要**把请求状态存放在实例字段上，
 * 需要跨方法共享的数据请放在 ctx 上（`ctx.foo = ...`）。
 */
export function useCtx(): Context {
  return tryGetContext()?.rpc ?? useException("Missing RPC context. Access Ctx inside a procedure method, or make sure the request goes through buildRouter.");
}

/**
 * Static facade of the RPC context: `Ctx.claims`, `Ctx.session`, `Ctx.sign(...)`. Forwards to the context of the current request.
 * Reading or writing it outside a procedure throws, and business fields are readable and writable through it (`Ctx.user = { id: 1 }`).
 *
 * RPC 上下文的静态门面：`Ctx.claims`、`Ctx.session`、`Ctx.sign(...)`。转发到当前请求的上下文。
 * 在过程之外读写会抛错；业务字段也可通过它读写（`Ctx.user = { id: 1 }`）。
 */
export const Ctx = new Proxy({} as Context, {
  get(_target, property) {
    const ctx = useCtx();
    const value = (ctx as unknown as Record<string | symbol, unknown>)[property];
    return typeof value === "function" ? value.bind(ctx) : value;
  },
  set(_target, property, value) {
    const ctx = useCtx();
    const descriptor = Reflect.getOwnPropertyDescriptor(ctx, property);
    // Read-only fields are refused, exactly as a direct assignment would be
    // 只读字段与直接赋值一样被拒绝
    if (descriptor && !descriptor.writable && !descriptor.set) return false;
    (ctx as unknown as Record<string | symbol, unknown>)[property] = value;
    return true;
  },
  has(_target, property) {
    return property in useCtx();
  },
  deleteProperty(_target, property) {
    delete (useCtx() as unknown as Record<string | symbol, unknown>)[property];
    return true;
  },
  ownKeys() {
    return Reflect.ownKeys(useCtx());
  },
  getOwnPropertyDescriptor(_target, property) {
    const descriptor = Reflect.getOwnPropertyDescriptor(useCtx(), property);
    // The proxy target is an empty object, so every reported property has to stay configurable
    // 代理的目标是空对象，因此上报的属性必须全部可配置
    return descriptor ? { ...descriptor, configurable: true } : undefined;
  },
}) as Context;

// =============================================================================
// RPC Middleware — onion-model decorator
// RPC 中间件 —— 洋葱模型装饰器
// =============================================================================

/**
 * RPC onion middleware signature. `next()` enters the next layer (or the terminal handler).
 * Synchronous middleware need not be async and may simply return the result of next().
 *
 * RPC 洋葱中间件签名。`next()` 进入下一层（或最终的处理器）。
 * 同步中间件不必是 async，可以直接返回 next() 的结果。
 */
export type Middleware = (ctx: Context, next: () => Promise<unknown>) => unknown | Promise<unknown>;

/**
 * Registered middleware: keyed by the decorated target (Controller class or procedure method function), value is the onion chain
 * 已注册的中间件：以被装饰的目标（控制器类或过程方法函数）为键，值为洋葱链
 */
const registered = new WeakMap<object, Middleware[]>();

/**
 * Register RPC middleware on a Controller class or procedure method.
 * Onion order: later declarations are more outer (run first, next enters inner layers).
 *
 * 在控制器类或过程方法上注册 RPC 中间件。
 * 洋葱顺序：后声明的位于更外层（先执行，next 进入更内层）。
 *
 * @example
 * ```ts
 * @Middleware(requireLogin)
 * @Query({ ... })
 * list() { return Ctx.claims!.sub; }
 * ```
 */
export function Middleware(...middlewares: Middleware[]) {
  return (value: object, _context: ClassDecoratorContext | ClassMethodDecoratorContext): void => {
    registered.set(value, [...middlewares, ...getMiddlewares(value)]);
  };
}

/**
 * Read the middleware list registered on a Controller class or procedure method (read-only).
 * router.ts uses it during buildRouter to assemble the full onion chain.
 *
 * 读取注册在控制器类或过程方法上的中间件列表（只读）。
 * router.ts 在 buildRouter 期间用它组装完整的洋葱链。
 */
export function getMiddlewares(target: object): Middleware[] {
  return registered.get(target) ?? [];
}

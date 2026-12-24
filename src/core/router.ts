import { ZodObject, ZodTuple, type ZodType } from "zod";

import { runWithRpcContext } from "../http/async-context";
import { useException } from "../shared/error";
import { runOnion } from "../shared/onion";
import { getFilters, runExceptionFilters, type ExceptionFilterRef } from "./filter";
import { getProcedures, type ControllerMap, type ProcedureKind } from "./metadata";
import { createContext, getMiddlewares, type Context, type Middleware } from "./middleware";
import type { SseSubject } from "./sse";

// 1. Type-level router shape (inferred from controllers; client infers call signatures from this)
// 1. 类型级路由结构（从控制器推导；客户端据此推断调用签名）
/**
 * Type-level procedure: `@Query` and `@Mutation` are indistinguishable at the type level and are both rpc; SSE and raw are inferred from the return type
 * 类型级过程：`@Query` 与 `@Mutation` 在类型层面无法区分，均为 rpc；SSE 与 raw 由返回类型推导
 */
export type ProcedureDef<TKind extends "rpc" | "sse" | "raw" = "rpc" | "sse" | "raw", TInput extends unknown[] = unknown[], TOutput = unknown> = {
  kind: TKind;
  input: TInput;
  output: TOutput;
};

/**
 * Router shape: controller prefix → procedure name → procedure definition
 * 路由结构：控制器前缀 → 过程名 → 过程定义
 */
export type RouterRecord = Record<string, Record<string, ProcedureDef>>;

type InferKind<O> = Awaited<O> extends SseSubject | ReadableStream<Uint8Array> ? "sse" : Awaited<O> extends Response ? "raw" : "rpc";

type InferProcedure<T> = T extends (...args: infer A) => infer O ? ProcedureDef<InferKind<O>, A, Awaited<O>> : never;

/**
 * String method names on an instance
 * 实例上的字符串方法名
 */
type MethodKeys<T> = {
  [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? (K extends string ? K : never) : never;
}[keyof T];

/**
 * Infer the whole route type from the controller map
 * 从控制器映射推导整个路由类型
 */
export type InferRouter<T extends ControllerMap> = {
  [K in keyof T & string]: T[K] extends new () => infer Instance ? { [M in MethodKeys<Instance>]: InferProcedure<Instance[M]> } : never;
};

// 2. Runtime router
// 2. 运行时路由
/**
 * Runtime procedure: carries kind, input schema, and a callable resolve (validation, middleware, filters)
 * 运行时过程：携带类型、输入 schema 以及可调用的 resolve（校验、中间件、过滤器）
 */
export type RuntimeProcedure = {
  /**
   * Procedure path, e.g. `user.list`
   * 过程路径，例如 `user.list`
   */
  method: string;
  kind: ProcedureKind;
  /**
   * The procedure's input schema, used by the HTTP layer to interpret form fields by type
   * 过程的输入 schema，HTTP 层据此按类型解析表单字段
   */
  schema?: ZodType<unknown>;
  resolve: (params?: unknown, req?: Request) => Promise<unknown>;
};

/**
 * Runtime router: `controller/procedure` → procedure
 * 运行时路由：`controller/procedure` → 过程
 */
export type Router = Map<string, RuntimeProcedure>;

/**
 * Scan controllers metadata to assemble the runtime router.
 * Middleware order: global → controller → method; filters are the reverse (method first, global last).
 *
 * 扫描控制器元数据以组装运行时路由。
 * 中间件顺序：全局 → 控制器 → 方法；异常过滤器顺序相反（先方法，后全局）。
 */
export function buildRouter(controllers: ControllerMap, options: { middlewares?: Middleware[]; filters?: ExceptionFilterRef[] } = {}): Router {
  const router: Router = new Map();

  for (const [prefix, Controller] of Object.entries(controllers)) {
    /**
     * Stateless controller singleton, created on first call
     * 无状态控制器单例，首次调用时创建
     */
    let instance: object | undefined;

    const controllerMiddlewares = getMiddlewares(Controller);
    const controllerFilters = getFilters(Controller);

    for (const proc of getProcedures(Controller)) {
      const method = `${prefix}.${proc.name}`;
      const path = `${prefix}/${proc.name}`;
      if (router.has(path)) useException(`Duplicate procedure: ${method}`);
      const handler = (Controller.prototype as Record<string | symbol, unknown>)[proc.methodKey];
      if (typeof handler !== "function") useException(`Procedure ${method} is not a method on its controller`);

      const chain = [...(options.middlewares ?? []), ...controllerMiddlewares, ...getMiddlewares(handler)];
      // Object inputs always strip unknown fields
      // 对象输入总是剥离未知字段
      const schema = proc.schema instanceof ZodObject ? proc.schema.strip() : proc.schema;
      const filters = [...getFilters(handler), ...controllerFilters, ...(options.filters ?? [])].map((ref) => (typeof ref === "function" ? new ref() : ref));

      /**
       * Validate input → run the middleware chain → call the handler; exceptions are first mapped by filters
       * 校验输入 → 执行中间件链 → 调用处理函数；异常先由过滤器映射
       */
      const resolve: RuntimeProcedure["resolve"] = async (params, req) => {
        const host = { method, type: proc.kind, params, req };
        try {
          const args = parseArgs(params, schema);
          const context = createContext(host);
          return await runWithRpcContext(context, () => runOnion<Context, unknown>(chain, context, () => handler.apply((instance ??= new Controller()), args)));
        } catch (exception) {
          const handled = await runExceptionFilters(filters, exception, host);
          if (!handled) throw exception;
          useException(handled.message, {
            status: handled.status,
            data: handled.data,
          });
        }
      };

      router.set(path, { method, kind: proc.kind, schema, resolve });
    }
  }

  return router;
}

// 3. Input validation (when a procedure is executed)
// 3. 输入校验（过程执行时）
/**
 * Normalize RPC params into an argument list: an array means positional arguments, otherwise a single argument
 * 将 RPC 参数规范化为参数列表：数组表示位置参数，否则视为单个参数
 */
function toArgList(params: unknown): unknown[] {
  if (params === undefined || params === null) return [];
  return Array.isArray(params) ? params : [params];
}

/**
 * Parse input by schema: ZodTuple validates positional arguments, everything else is treated as a single argument
 * 按 schema 解析输入：ZodTuple 校验位置参数，其余一律视为单个参数
 */
function parseArgs(params: unknown, schema?: ZodType<unknown>): unknown[] {
  if (!schema) return toArgList(params);

  if (schema instanceof ZodTuple) return schema.parse(toArgList(params)) as unknown[];

  // The client wraps a single array input as `[arr]`; try unwrapping first so schemas like
  // `z.array(z.unknown())` do not mistake that wrapper for the business data.
  //
  // 客户端会把单个数组输入包装成 `[arr]`；先尝试解包，避免
  // `z.array(z.unknown())` 之类的 schema 把这层包装误当成业务数据。
  if (Array.isArray(params) && params.length === 1) {
    const unwrapped = schema.safeParse(params[0]);
    if (unwrapped.success) return [unwrapped.data];
  }

  const direct = schema.safeParse(params ?? undefined);
  if (direct.success) return [direct.data];
  // Empty input: object schemas need `{}` for their `default` fields to apply. Other schemas keep
  // throwing `direct.error`, so the message is unchanged.
  //
  // 空输入：对象 schema 需要 `{}` 才能让 `default` 字段生效。其他 schema 仍然
  // 抛出 `direct.error`，因此报错信息保持不变。
  if (params === undefined || params === null) {
    const empty = schema.safeParse({});
    if (empty.success) return [empty.data];
  }
  throw direct.error;
}

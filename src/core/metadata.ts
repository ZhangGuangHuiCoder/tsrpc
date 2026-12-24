/**
 * RPC metadata: written at class definition time by `@Controller` / `@Query` / `@Mutation` / `@SSE`,
 * read when assembling routes (buildRouter) and generating docs.
 *
 * RPC 元数据：由 `@Controller` / `@Query` / `@Mutation` / `@SSE` 在类定义时写入，
 * 在组装路由（buildRouter）和生成文档时读取。
 */
import { z, type ZodType } from "zod";

// 1. Types
// 1. 类型
/**
 * RPC procedure kind
 * RPC 过程类型
 */
export type ProcedureKind = "query" | "mutation" | "sse" | "raw";

/**
 * Options for `@Query` / `@Mutation` / `@SSE`: schema, RPC alias, and OpenAPI documentation fields
 * `@Query` / `@Mutation` / `@SSE` 的选项：schema、RPC 别名以及 OpenAPI 文档字段
 */
export type ProcedureOptions = {
  /**
   * RPC alias, defaults to the method name
   * RPC 别名，默认取方法名
   */
  name?: string;
  /**
   * Input Zod schema
   * 输入 Zod schema
   */
  schema?: ZodType<unknown>;
  /**
   * OpenAPI `summary`, used for the docs sidebar and procedure title
   * OpenAPI `summary`，用于文档侧边栏与过程标题
   */
  summary?: string;
  /**
   * OpenAPI `description`, the procedure description
   * OpenAPI `description`，过程描述
   */
  description?: string;
  /**
   * Whether to mark as deprecated in the docs
   * 是否在文档中标记为已废弃
   */
  deprecated?: boolean;
};

/**
 * Procedure metadata registered on a method, for router scanning
 * 注册在方法上的过程元数据，用于路由扫描
 */
export type ProcedureMetadata = Omit<ProcedureOptions, "name"> & {
  /**
   * Procedure kind
   * 过程类型
   */
  kind: ProcedureKind;
  /**
   * RPC procedure name (may be overridden by an alias)
   * RPC 过程名（可被别名覆盖）
   */
  name: string;
  /**
   * Method key on the prototype
   * 原型上的方法键
   */
  methodKey: string | symbol;
};

/**
 * Class that can be decorated with `@Controller`
 * 可被 `@Controller` 装饰的类
 */
export type ControllerClass = new () => object;

/**
 * Prefix → controller class map, for assembling routes
 * 前缀 → 控制器类映射，用于组装路由
 */
export type ControllerMap = Record<string, ControllerClass>;

/**
 * `@Controller` options
 * `@Controller` 选项
 */
type ControllerOptions = {
  /**
   * OpenAPI / docs sidebar grouping tag
   * OpenAPI / 文档侧边栏分组标签
   */
  tag?: string;
};

/**
 * Method decorator: writes procedure metadata onto the method
 * 方法装饰器：把过程元数据写入方法
 */
type ProcedureDecorator = (method: (...args: never[]) => unknown, context: ClassMethodDecoratorContext) => void;

// 2. Decorators (executed at class definition time)
// 2. 装饰器（类定义时执行）
/**
 * Mark a controller class; `tag` is the docs grouping
 * 标记控制器类；`tag` 为文档分组
 */
export function Controller(options: ControllerOptions = {}) {
  return (controllerClass: ControllerClass, _context: ClassDecoratorContext): void => {
    controllerOptions.set(controllerClass, options);
  };
}

/**
 * Procedure decorator factory: accepts only an options object (schema, alias, and docs fields all inside); omitting it uses all defaults
 * 过程装饰器工厂：只接受一个选项对象（schema、别名与文档字段都在其中）；省略时使用全部默认值
 */
function createProcedureDecorator(kind: ProcedureKind) {
  return (options: ProcedureOptions = {}): ProcedureDecorator =>
    (method, context) => {
      procedures.set(method, {
        ...options,
        kind,
        name: options.name ?? String(context.name),
        methodKey: context.name,
      });
    };
}

/**
 * Mark a read-only query procedure; on the wire it uses POST like mutation, differing only in semantics
 * 标记只读查询过程；在链路上与 mutation 一样使用 POST，区别仅在语义
 */
export const Query = createProcedureDecorator("query");

/**
 * Mark a mutation procedure
 * 标记变更过程
 */
export const Mutation = createProcedureDecorator("mutation");

/**
 * Mark an SSE server-push procedure; the method should return an `SseSubject` or `ReadableStream`
 * 标记 SSE 服务端推送过程；方法应返回 `SseSubject` 或 `ReadableStream`
 */
export const SSE = createProcedureDecorator("sse");

/**
 * Mark a procedure that returns a native `Response` (e.g. PDF / file download): routed as GET,
 * but the handler returns a `Response` directly and the framework passes it through unchanged, without JSON wrapping.
 *
 * 标记返回原生 `Response` 的过程（例如 PDF / 文件下载）：按 GET 路由，
 * 但处理函数直接返回 `Response`，框架原样透传，不做 JSON 包装。
 */
export const Raw = createProcedureDecorator("raw");

/**
 * Minimal projection of Zod `def`: declares only the fields that unwrapping reads
 * Zod `def` 的最小投影：只声明解包时读取的字段
 */
type WrapperDef = {
  type: string;
  innerType?: z.ZodType;
  in?: z.ZodType;
  out?: z.ZodType;
};

/**
 * Strip optional / nullable / default / pipe wrappers to get the structural type that actually takes part in validation.
 * For pipe, take the `side` given: `'in'` (default) is the input shape, `'out'` is the shape after transform.
 *
 * 剥离 optional / nullable / default / pipe 包装，得到真正参与校验的结构类型。
 * 对于 pipe，取传入的 `side`：`'in'`（默认）是输入形态，`'out'` 是 transform 之后的形态。
 */
export function unwrapSchema(schema: z.ZodType, side: "in" | "out" = "in"): z.ZodType {
  let current = schema;
  for (;;) {
    const def = current.def as unknown as WrapperDef;
    let next: z.ZodType | undefined;
    switch (def.type) {
      case "optional":
      case "nullable":
      case "default":
        next = def.innerType;
        break;
      case "pipe":
        next = def[side];
        break;
    }
    // `next === current` guards against a malformed self-referencing def looping forever
    // `next === current` 用于防止格式错误的自引用 def 造成死循环
    if (!next || next === current) return current;
    current = next;
  }
}

// 3. Metadata access
// 3. 元数据访问
/**
 * Procedure metadata: keyed by the method function on the prototype (which is what the decorator receives)
 * 过程元数据：以原型上的方法函数为键（装饰器接收到的正是它）
 */
const procedures = new WeakMap<object, ProcedureMetadata>();

/**
 * Controller decorator options
 * 控制器装饰器选项
 */
const controllerOptions = new WeakMap<ControllerClass, ControllerOptions>();

/**
 * Read controller decorator options
 * 读取控制器装饰器选项
 */
export function getControllerOptions(target: ControllerClass): ControllerOptions {
  return controllerOptions.get(target) ?? {};
}

/**
 * Collect procedure metadata for decorated methods in prototype definition order (read property descriptors, do not trigger getters)
 * 按原型定义顺序收集被装饰方法的过程元数据（读取属性描述符，不触发 getter）
 */
export function getProcedures(target: ControllerClass): ProcedureMetadata[] {
  const found: ProcedureMetadata[] = [];
  for (const key of Reflect.ownKeys(target.prototype)) {
    const value: unknown = Object.getOwnPropertyDescriptor(target.prototype, key)?.value;
    if (typeof value !== "function") continue;
    const meta = procedures.get(value);
    if (meta) found.push(meta);
  }
  return found;
}

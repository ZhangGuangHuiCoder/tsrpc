import type { ProcedureKind } from "./metadata";

// 1. Types
// 1. 类型
/**
 * Exception constructor matchable by `instanceof`
 * 可用 `instanceof` 匹配的异常构造函数
 */
type ExceptionType = abstract new (...args: never[]) => object;

/**
 * Invocation site seen by filters
 * 过滤器看到的调用点
 */
export type ExceptionHost = {
  /**
   * Procedure path
   * 过程路径
   */
  method: string;
  /**
   * Procedure kind
   * 过程类型
   */
  type: ProcedureKind;
  /**
   * Raw input parameters
   * 原始输入参数
   */
  params?: unknown;
  /**
   * Current HTTP Request
   * 当前 HTTP 请求
   */
  req?: Request;
};

/**
 * HTTP error shape into which a filter converts an exception
 * 过滤器将异常转换成的 HTTP 错误结构
 */
type ExceptionFilterResult = {
  /**
   * Standard HTTP status code
   * 标准 HTTP 状态码
   */
  status: number;
  /**
   * Error message
   * 错误消息
   */
  message: string;
  /**
   * Additional data
   * 附加数据
   */
  data?: unknown;
};

/**
 * Exception filter: maps a caught exception to a uniform error response
 * 异常过滤器：将捕获到的异常映射为统一的错误响应
 */
type ExceptionFilter = {
  catch(exception: unknown, host: ExceptionHost): ExceptionFilterResult | Promise<ExceptionFilterResult>;
};

/**
 * A filter instance or a filter class (instantiated at runtime)
 * 过滤器实例或过滤器类（在运行时实例化）
 */
export type ExceptionFilterRef = ExceptionFilter | (new () => ExceptionFilter);

// 2. @Catch decorator
// 2. @Catch 装饰器
/**
 * Exception types declared as caught by a filter class
 * 过滤器类声明要捕获的异常类型
 */
const filterExceptions = new WeakMap<object, ExceptionType[]>();

/**
 * Registered filters: keyed by the decorated controller class or procedure method function itself
 * 已注册的过滤器：以被装饰的控制器类或过程方法函数本身为键
 */
const registered = new WeakMap<object, ExceptionFilterRef[]>();

/**
 * Whether a value is a filter instance or filter class (has a catch method)
 * 判断一个值是过滤器实例还是过滤器类（具有 catch 方法）
 */
function isFilterRef(value: unknown): value is ExceptionFilterRef {
  const target: unknown = typeof value === "function" ? value.prototype : value;
  return typeof target === "object" && target !== null && typeof (target as { catch?: unknown }).catch === "function";
}

/**
 * Exception filter decorator (later registrations match first): on a method, filters are attached to that procedure; on a class, filters are attached to the controller,
 * while exception types declare what the filter class catches (empty means catch all).
 *
 * 异常过滤器装饰器（后注册的优先匹配）：用于方法时，过滤器挂载到该过程；用于类时，过滤器挂载到控制器，
 * 而异常类型声明过滤器类要捕获的范围（为空表示捕获全部）。
 */
export function Catch(...args: Array<ExceptionType | ExceptionFilterRef>) {
  return (value: object, context: ClassDecoratorContext | ClassMethodDecoratorContext): void => {
    if (context.kind === "method" || (args.length > 0 && args.every(isFilterRef))) registered.set(value, [...(args as ExceptionFilterRef[]), ...getFilters(value)]);
    else filterExceptions.set(value, args as ExceptionType[]);
  };
}

// 3. Assembly and matching
// 3. 组装与匹配
/**
 * Read filters registered on a controller class or procedure method
 * 读取注册在控制器类或过程方法上的过滤器
 */
export function getFilters(target: object): ExceptionFilterRef[] {
  return registered.get(target) ?? [];
}

/**
 * Catch types declared by a filter class: walk the prototype chain to the nearest ancestor with a declaration; subclasses inherit the parent's declaration by default
 * 过滤器类声明的捕获类型：沿原型链向上找到最近的有声明的祖先；子类默认继承父类的声明
 */
function declaredTypes(ctor: object): ExceptionType[] {
  for (let current: object | null = ctor; current; current = Object.getPrototypeOf(current) as object | null) {
    const types = filterExceptions.get(current);
    if (types) return types;
  }
  return [];
}

/**
 * Handle an exception with the first matching filter in method → controller → global order; filters with no declared catch types match all
 * 按 方法 → 控制器 → 全局 的顺序，使用首个匹配的过滤器处理异常；未声明捕获类型的过滤器匹配全部
 */
export async function runExceptionFilters(filters: ExceptionFilter[], exception: unknown, host: ExceptionHost): Promise<ExceptionFilterResult | undefined> {
  for (const filter of filters) {
    const types = declaredTypes(filter.constructor);
    if (types.length === 0 || types.some((Type) => exception instanceof Type)) return filter.catch(exception, host);
  }
  return undefined;
}

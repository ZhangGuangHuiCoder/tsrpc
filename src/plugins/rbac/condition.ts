/**
 * Condition expressions (based on jsep): comparisons, `&&` / `||`, `!` / unary +/-, property access, and method calls (e.g. `user.roles.includes('editor')`).
 * All other syntax is treated as unsupported: an evaluation failure counts as not satisfied, rather than continuing as some falsy value (otherwise wrapping it in `!` would allow access).
 *
 * Expressions may come from the database (a rule's condition), so they must not reach `Function`: access to `constructor` / `__proto__` / `prototype` is forbidden,
 * functions may only be called in the object.method(...) position and cannot flow as values (blocking `.call` / `.apply` / `.bind`), and identifiers only resolve to the scope's own properties.
 *
 * 条件表达式（基于 jsep）：比较运算、`&&` / `||`、`!` / 一元 +/-, 属性访问和方法调用（例如 `user.roles.includes('editor')`）。
 * 其余语法一律视为不支持：求值失败按“不满足”处理，而不是继续当作某个假值（否则用 `!` 包裹后就允许访问了）。
 *
 * 表达式可能来自数据库（规则的 condition），因此不得传入 `Function`：禁止访问 `constructor` / `__proto__` / `prototype`，
 * 函数只能在 object.method(...) 的位置被调用，且不能作为值流动（阻断 `.call` / `.apply` / `.bind`），标识符只能解析到作用域自身的属性。
 */
import jsep from "jsep";

import { errMessage, log } from "../../shared";

type Scope = Record<string, any>;

const UNARY: Record<string, (value: any) => any> = {
  "!": (value) => !value,
  "-": (value) => -value,
  "+": (value) => +value,
};

const BINARY: Record<string, (left: any, right: any) => any> = {
  ">": (left, right) => left > right,
  "<": (left, right) => left < right,
  ">=": (left, right) => left >= right,
  "<=": (left, right) => left <= right,
  "==": (left, right) => left == right,
  "!=": (left, right) => left != right,
  "===": (left, right) => left === right,
  "!==": (left, right) => left !== right,
};

/**
 * Properties leading to the `Function` constructor: never accessible
 * 指向 `Function` 构造器的属性：一律不可访问
 */
const BLOCKED_KEYS = new Set(["constructor", "__proto__", "prototype"]);

/**
 * Methods allowed in conditions: read-only, side-effect-free, with bounded cost (excluding methods such as padEnd / repeat that can amplify memory); everything else is unsupported
 * 条件中允许使用的方法：只读、无副作用、开销有界（排除 padEnd / repeat 等可能放大内存占用的方法）；其余方法均不支持
 */
const ALLOWED_METHODS = new Set(["includes", "indexOf", "lastIndexOf", "startsWith", "endsWith", "toLowerCase", "toUpperCase", "trim", "slice", "at", "has", "join", "toString"]);

/**
 * Maximum condition expression length: conditions come from the database, so overly long text must not slow down every permission check
 * 条件表达式的最大长度：条件来自数据库，过长的文本不能让每次权限检查都变慢
 */
export const MAX_CONDITION_LENGTH = 500;

/**
 * Upper bound on the parse-result cache: condition text from the database is usually bounded, but a limit guards against accidental memory blowup
 * 解析结果缓存的上限：数据库中的条件文本通常是有界的，但仍设限以防止内存意外膨胀
 */
const MAX_PARSED_CACHE = 1000;
type Parsed = { ast?: any; error?: unknown };
/**
 * ASTs are only evaluated, never mutated, so they can be safely reused; parse failures are cached too (logged once, then fail closed)
 * AST 只会被求值、不会被修改，因此可以安全复用；解析失败同样会被缓存（只记录一次日志，随后 fail closed）
 */
const parsedCache = new Map<string, Parsed>();

/**
 * Evaluate a condition expression; log and treat parse or evaluation failures as not satisfied
 * 对条件表达式求值；记录日志，并将解析或求值失败视为不满足
 */
export function evaluateCondition(condition: string, scope: Scope): boolean {
  try {
    if (condition.length > MAX_CONDITION_LENGTH) unsupported(`expression: exceeds ${MAX_CONDITION_LENGTH} character limit`);
    let parsed = parsedCache.get(condition);
    if (!parsed) {
      try {
        parsed = { ast: jsep(condition) };
      } catch (error) {
        parsed = { error };
        log.error(`Condition expression parse failed: ${condition} (${errMessage(error)})`);
      }
      if (parsedCache.size >= MAX_PARSED_CACHE) {
        const oldest = parsedCache.keys().next();
        if (!oldest.done) parsedCache.delete(oldest.value);
      }
      parsedCache.set(condition, parsed);
    }
    // Parse failures are logged once; subsequent cache hits fall through silently to avoid duplicate parsing and duplicate log lines
    // 解析失败只记录一次日志；后续命中缓存时静默跳过，避免重复解析和重复日志
    if ("error" in parsed) return false;
    return Boolean(evaluate(parsed.ast, scope));
  } catch (error) {
    log.error(`Condition expression evaluation failed: ${condition} (${errMessage(error)})`);
    return false;
  }
}

/**
 * Evaluate a jsep AST; property access behaves like `?.` (a null in the middle yields undefined, no throw)
 * 对 jsep AST 求值；属性访问的行为类似 `?.`（中间遇到 null 得到 undefined，不抛出）
 */
function evaluate(node: any, scope: Scope): any {
  switch (node.type) {
    case "Literal":
      return node.value;
    case "Identifier":
      // Only own properties of the scope resolve as variables; inherited names like 'constructor'/'toString' do not
      // 只有作用域自身的属性能解析为变量；'constructor'/'toString' 这类继承来的名字不行
      return value(Object.hasOwn(scope, node.name) ? scope[node.name] : undefined);
    case "MemberExpression":
      return value(member(evaluate(node.object, scope), keyOf(node, scope)));
    case "CallExpression": {
      // Only object.method(...) calls are supported; missing methods yield undefined
      // 只支持 object.method(...) 调用；方法不存在时得到 undefined
      if (node.callee.type !== "MemberExpression") return unsupported("function call");
      const object = evaluate(node.callee.object, scope);
      const key = keyOf(node.callee, scope);
      if (!ALLOWED_METHODS.has(String(key))) return unsupported(`method: ${String(key)}`);
      const method = member(object, key);
      if (typeof method !== "function") return undefined;
      const args = node.arguments.map((arg: any) => evaluate(arg, scope));
      return value(method.apply(object, args));
    }
    case "UnaryExpression":
      return (UNARY[node.operator] ?? unsupported(`operator: ${node.operator}`))(evaluate(node.argument, scope));
    case "BinaryExpression":
      // Logical operators also parse as BinaryExpression in jsep; handle them separately to preserve short-circuiting
      // 逻辑运算符在 jsep 中同样会解析为 BinaryExpression；单独处理以保留短路行为
      if (node.operator === "&&") return evaluate(node.left, scope) && evaluate(node.right, scope);
      if (node.operator === "||") return evaluate(node.left, scope) || evaluate(node.right, scope);
      return (BINARY[node.operator] ?? unsupported(`operator: ${node.operator}`))(evaluate(node.left, scope), evaluate(node.right, scope));
    default:
      return unsupported(`syntax: ${node.type}`);
  }
}

/**
 * Key for property access: `a.b` takes the property name, `a[b]` evaluates the subscript
 * 属性访问的键：`a.b` 取属性名，`a[b]` 对下标求值
 */
function keyOf(member: any, scope: Scope): any {
  return member.computed ? evaluate(member.property, scope) : member.property.name;
}

/**
 * Read a property: the key must be a string / number and not on the deny list; a null object yields undefined
 * 读取属性：键必须是字符串 / 数字且不在拒绝列表中；对象为 null 时得到 undefined
 */
function member(object: any, key: unknown): any {
  if (typeof key !== "string" && typeof key !== "number") return unsupported("property key type");
  if (BLOCKED_KEYS.has(String(key))) return unsupported(`blocked property: ${key}`);
  return object === null || object === undefined ? undefined : object[key];
}

/**
 * Values flowing through an expression cannot be functions: functions may only appear in the called position
 * 表达式中流动的值不能是函数：函数只能出现在被调用的位置
 */
function value(result: any): any {
  return typeof result === "function" ? unsupported("function-as-value") : result;
}

function unsupported(what: string): never {
  throw new Error(`Unsupported ${what}`);
}

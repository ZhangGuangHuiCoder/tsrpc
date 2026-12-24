/**
 * Request input interpretation: GET (SSE/raw only) accepts only `?input=<JSON>` (other query parameters are ignored); form fields are coerced to types by the schema
 * 请求输入解析：GET（仅 SSE/raw）只接受 `?input=<JSON>`（忽略其他查询参数）；表单字段按 schema 转换为对应类型
 */
import { ZodArray, ZodBoolean, ZodNumber, ZodObject, type ZodType } from "zod";

import { useException } from "../shared/error";
import { unwrapSchema } from "./metadata";

/**
 * Read GET input (SSE/raw only): parse `input` as JSON; return undefined when `input` is absent, throw 400 on invalid JSON
 * 读取 GET 输入（仅 SSE/raw）：将 `input` 解析为 JSON；`input` 缺失时返回 undefined，JSON 非法时抛出 400
 */
export function readQueryInput(params: URLSearchParams): unknown {
  const raw = params.get("input");
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    useException("Parse error", { status: 400 });
  }
}

/**
 * Coerce a single form text value to the target type: number, boolean, object/array (JSON text); if the type does not match, leave it as-is and let schema validation report the error
 * 将单个表单文本值转换为目标类型：number、boolean、object/array（JSON 文本）；类型不匹配时保持原值，交由 schema 校验报错
 */
function coerceFormValue(schema: ZodType | undefined, value: unknown): unknown {
  if (typeof value !== "string" || !schema) return value;
  const node = unwrapSchema(schema);
  if (node instanceof ZodNumber) {
    const num = value.trim() === "" ? Number.NaN : Number(value);
    return Number.isFinite(num) ? num : value;
  }
  if (node instanceof ZodBoolean) return value === "true" ? true : value === "false" ? false : value;
  if (node instanceof ZodObject || node instanceof ZodArray) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "object" && parsed !== null ? parsed : value;
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * Form (multipart / urlencoded) fields are all text: coerce them to numbers, booleans, and JSON structures according to the object schema's field types,
 * matching the shape of JSON body input. Only own fields declared in the schema are processed; others are kept as-is; repeated values (arrays) are coerced one by one.
 *
 * 表单（multipart / urlencoded）字段都是文本：按对象 schema 的字段类型转换为数字、布尔值和 JSON 结构，
 * 与 JSON body 输入的形态保持一致。只处理 schema 中声明的自有字段；其余字段保持原值；重复值（数组）逐个转换。
 */
export function coerceFormInput(schema: ZodType<unknown> | undefined, input: unknown): unknown {
  if (!schema || typeof input !== "object" || input === null) return input;
  const node = unwrapSchema(schema);
  if (!(node instanceof ZodObject)) return input;
  const shape = node.def.shape as Record<string, ZodType>;
  const out = new Map<string, unknown>();
  for (const [key, value] of Object.entries(input)) {
    const field = Object.hasOwn(shape, key) ? shape[key] : undefined;
    const fieldNode = field && unwrapSchema(field);
    if (Array.isArray(value)) {
      const element = fieldNode instanceof ZodArray ? (fieldNode.def as unknown as { element: ZodType }).element : field;
      out.set(
        key,
        value.map((item) => coerceFormValue(element, item)),
      );
    } else if (fieldNode instanceof ZodArray) {
      // Single value given to an array field: try JSON.parse first (coerceFormValue handles it),
      // otherwise coerce with the element schema and wrap in a single-element array.
      //
      // 数组字段收到单个值：先尝试 JSON.parse（由 coerceFormValue 处理），
      // 否则用元素 schema 转换，并包装成单元素数组。
      const elementSchema = (fieldNode.def as unknown as { element: ZodType }).element;
      const coerced = coerceFormValue(fieldNode, value);
      out.set(key, Array.isArray(coerced) ? coerced : [coerceFormValue(elementSchema, value)]);
    } else {
      out.set(key, coerceFormValue(field, value));
    }
  }
  // Map → plain object: keys like `__proto__` become own properties and won't alter the prototype
  // Map → 普通对象：像 `__proto__` 这样的键会成为自有属性，不会改动原型
  return Object.fromEntries(out);
}

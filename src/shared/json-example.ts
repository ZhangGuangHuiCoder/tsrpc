/**
 * Example value generation from JSON Schema: shared by OpenAPI docs and OAS UI request body defaults (pure function, no Node/browser dependency)
 * 由 JSON Schema 生成示例值：供 OpenAPI 文档与 OAS UI 的请求体默认值共用（纯函数，不依赖 Node/浏览器环境）
 */

/**
 * Minimal projection of JSON Schema: `Record<string, unknown>` is compatible with both Zod output and values parsed on the UI side
 * JSON Schema 的最小投影：`Record<string, unknown>` 同时兼容 Zod 输出与 UI 端解析出的值
 */
type SchemaLike = Record<string, unknown>;

/**
 * Generate a simple example value from JSON Schema: prefer examples / example / default,
 * otherwise use a zero value for the type (fallback when there is no type).
 *
 * 由 JSON Schema 生成简单的示例值：优先取 examples / example / default，
 * 否则按类型取零值（没有 type 时使用 fallback）。
 */
export function exampleFromSchema(schema: SchemaLike | undefined, fallback: unknown = {}): unknown {
  if (!schema) return fallback;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if ("example" in schema) return schema.example;
  if ("default" in schema) return schema.default;
  switch (schema.type) {
    case "object":
      return Object.fromEntries(Object.entries((schema.properties ?? {}) as Record<string, SchemaLike>).map(([key, prop]) => [key, exampleFromSchema(prop, "")]));
    case "array":
      return [];
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "string":
      return "";
    default:
      return fallback;
  }
}

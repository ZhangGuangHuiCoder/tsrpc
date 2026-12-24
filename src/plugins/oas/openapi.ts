/**
 * OpenAPI 3.1 document generation: scans controller metadata, converts Zod → JSON Schema; uses multipart when a POST has file fields
 * OpenAPI 3.1 文档生成：扫描控制器元数据，将 Zod 转换为 JSON Schema；当 POST 含文件字段时使用 multipart
 */
import { z, type ZodType } from "zod";

import { getControllerOptions, getProcedures, unwrapSchema, type ControllerMap, type ProcedureMetadata } from "../../core";
import { errMessage, exampleFromSchema, useException } from "../../shared";

// 1. Types
// 1. 类型
/**
 * JSON Schema object
 * JSON Schema 对象
 */
type JsonSchema = Record<string, unknown>;

/**
 * OpenAPI `info` block
 * OpenAPI `info` 块
 */
type OpenApiInfo = {
  title: string;
  version: string;
  description?: string;
};

/**
 * A single OpenAPI response
 * 单个 OpenAPI 响应
 */
type OpenApiResponse = {
  description: string;
  content?: Record<string, { schema: JsonSchema }>;
};

/**
 * A single OpenAPI operation (GET / POST)
 * 单个 OpenAPI 操作（GET / POST）
 */
type OpenApiOperation = {
  operationId: string;
  tags: string[];
  summary: string;
  description?: string;
  deprecated?: boolean;
  /**
   * Framework extension: the procedure decorator kind (Query / Mutation / SSE / Raw) for display in the docs site; not part of standard OpenAPI semantics
   * 框架扩展：过程装饰器类型（Query / Mutation / SSE / Raw），用于在文档站点展示；不属于标准 OpenAPI 语义
   */
  "x-tsrpc-kind"?: ProcedureMetadata["kind"];
  parameters?: Array<{
    name: string;
    in: "query";
    required?: boolean;
    description?: string;
    schema: JsonSchema;
  }>;
  requestBody?: {
    required?: boolean;
    content: Record<string, { schema: JsonSchema }>;
  };
  responses: Record<string, OpenApiResponse>;
};

/**
 * Complete OpenAPI 3.1 document
 * 完整的 OpenAPI 3.1 文档
 */
type OpenApiDocument = {
  openapi: "3.1.0";
  info: OpenApiInfo;
  tags: { name: string }[];
  /**
   * Path → POST (query / mutation) / GET (SSE / raw)
   * 路径 → POST（query / mutation）/ GET（SSE / raw）
   */
  paths: Record<string, { get?: OpenApiOperation; post?: OpenApiOperation }>;
};

// 2. Document
// 2. 文档
/**
 * Generate an OpenAPI 3.1 document from controllers metadata; paths are `/endpoint/controller/name`
 * 从控制器元数据生成 OpenAPI 3.1 文档；路径为 `/endpoint/controller/name`
 */
export function createOpenApiDocument(controllers: ControllerMap, endpoint: string, info: OpenApiInfo): OpenApiDocument {
  const prefix = endpoint === "/" ? "" : endpoint;
  const paths: OpenApiDocument["paths"] = {};
  const tags = new Set<string>();

  for (const [controller, Controller] of Object.entries(controllers)) {
    const { tag = controller } = getControllerOptions(Controller);
    tags.add(tag);
    for (const proc of getProcedures(Controller)) {
      const item = (paths[`${prefix}/${controller}/${proc.name}`] ??= {});
      if (proc.kind === "mutation" || proc.kind === "query") item.post = buildOperation(controller, proc, "post", tag);
      else item.get = buildOperation(controller, proc, "get", tag);
    }
  }

  return {
    openapi: "3.1.0",
    info,
    tags: [...tags].map((name) => ({ name })),
    paths,
  };
}

/**
 * 400 response: JSON shape for invalid parameters
 * 400 响应：参数无效时的 JSON 结构
 */
const ERROR_400: OpenApiResponse = {
  description: "Invalid parameters",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          code: { type: "number", description: "HTTP status code" },
          message: { type: "string" },
          data: {},
        },
        required: ["code", "message"],
      },
    },
  },
};

/**
 * 200 response: success, the response body is the procedure return value
 * 200 响应：成功，响应体为过程的返回值
 */
const SUCCESS_200: OpenApiResponse = {
  description: "Success; the response body is the procedure return value",
  content: { "application/json": { schema: {} } },
};

/**
 * 200 response: SSE event stream
 * 200 响应：SSE 事件流
 */
const SSE_200: OpenApiResponse = {
  description: "Success; the response body is a text/event-stream event stream",
  content: { "text/event-stream": { schema: {} } },
};

/**
 * 200 response: a native Response returned directly by a raw procedure (content type decided by the handler, e.g. a PDF download)
 * 200 响应：raw 过程直接返回的原生 Response（内容类型由处理器决定，例如 PDF 下载）
 */
const RAW_200: OpenApiResponse = {
  description: "Success; raw response (e.g. file download), content type decided by the handler",
};

/**
 * Success response per procedure kind
 * 按过程类型区分的成功响应
 */
const SUCCESS_BY_KIND: Record<ProcedureMetadata["kind"], OpenApiResponse> = {
  query: SUCCESS_200,
  mutation: SUCCESS_200,
  sse: SSE_200,
  raw: RAW_200,
};

/**
 * Default description per kind; mutation depends on whether files are uploaded
 * 按类型区分的默认描述；mutation 取决于是否上传文件
 */
const DESCRIPTION_BY_KIND = {
  query: "POST query with a JSON request body (read-only semantics).",
  sse: "SSE streaming endpoint (GET); the server pushes events continuously as `text/event-stream`.",
  raw: "GET raw response (e.g. file download); pass input as JSON in the `input` query parameter; the handler returns a Response directly.",
} as const;

/**
 * Compile a single procedure's metadata into an OpenAPI operation (including input and responses)
 * 将单个过程的元数据编译为 OpenAPI 操作（含输入与响应）
 */
function buildOperation(controller: string, proc: ProcedureMetadata, httpMethod: "get" | "post", tag: string): OpenApiOperation {
  const operationId = `${controller}.${proc.name}`;
  const schema = zodToJsonSchema(proc.schema);
  /**
   * Use multipart for POST when a File is present
   * 当存在 File 时 POST 使用 multipart
   */
  const multipart = httpMethod === "post" ? getMultipartFields(proc.schema) : null;
  const description = proc.kind === "mutation" ? (multipart ? "POST mutation; use `multipart/form-data` when it includes files." : "POST mutation with a JSON request body.") : DESCRIPTION_BY_KIND[proc.kind];

  const operation: OpenApiOperation = {
    operationId,
    tags: [tag],
    "x-tsrpc-kind": proc.kind,
    summary: proc.summary ?? operationId,
    description: proc.description ?? description,
    ...(proc.deprecated ? { deprecated: true } : {}),
    responses: {
      "200": SUCCESS_BY_KIND[proc.kind],
      "400": ERROR_400,
    },
  };

  if (proc.schema === undefined) return operation;
  if (httpMethod === "get") {
    operation.parameters = [
      {
        name: "input",
        in: "query",
        required: false,
        description: "JSON-encoded input",
        schema: {
          type: "string",
          examples: [JSON.stringify(exampleFromSchema(schema))],
        },
      },
    ];
  } else {
    operation.requestBody = {
      required: true,
      content: multipart
        ? {
            "multipart/form-data": { schema: multipartToJsonSchema(multipart) },
          }
        : { "application/json": { schema } },
    };
  }
  return operation;
}

// 3. Zod → JSON Schema and examples
// 3. Zod → JSON Schema 与示例
/**
 * Empty object schema when there is no input
 * 无输入时的空对象 schema
 */
const EMPTY_OBJECT: JsonSchema = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

/**
 * Zod → JSON Schema (for OpenAPI)
 * Zod → JSON Schema（用于 OpenAPI）
 */
function zodToJsonSchema(schema: ZodType<unknown> | undefined): JsonSchema {
  if (!schema) return EMPTY_OBJECT;
  try {
    const { $schema: _, ...rest } = z.toJSONSchema(schema, {
      target: "draft-2020-12",
      unrepresentable: "any",
      io: "input",
    }) as JsonSchema;
    return rest;
  } catch (error) {
    useException(`Failed to convert Zod schema to OpenAPI: ${errMessage(error)}`, error);
  }
}

// 4. Multipart field detection
// 4. Multipart 字段检测
/**
 * Description of a multipart field extracted from a Zod schema
 * 从 Zod schema 中提取出的 multipart 字段描述
 */
type MultipartField = {
  name: string;
  required: boolean;
  /**
   * Text field or file field
   * 文本字段或文件字段
   */
  kind: "text" | "file";
  /**
   * Whether multiple files are allowed: the same form field may be appended more than once
   * 是否允许多个文件：同一个表单字段可追加多次
   */
  multiple: boolean;
};

/**
 * Minimal projection of Zod `def`, declaring only the fields that are read
 * Zod `def` 的最小投影，只声明会被读取的字段
 */
type ZodDef = {
  /**
   * Node type name, e.g. object / union / optional
   * 节点类型名，例如 object / union / optional
   */
  type: string;
  /**
   * Branches of a union
   * union 的各个分支
   */
  options?: ZodType<unknown>[];
  /**
   * Inner type of optional / nullable / default
   * optional / nullable / default 的内部类型
   */
  innerType?: ZodType<unknown>;
  /**
   * Element type of an array
   * 数组的元素类型
   */
  element?: ZodType<unknown>;
  /**
   * Output type of a pipe
   * pipe 的输出类型
   */
  out?: ZodType<unknown>;
  /**
   * Field table of an object
   * 对象的字段表
   */
  shape?: Record<string, ZodType<unknown>>;
  /**
   * Validation function of a custom node
   * 自定义节点的校验函数
   */
  fn?: (v: unknown) => boolean;
};

/**
 * Read a Zod schema's def
 * 读取 Zod schema 的 def
 */
function defOf(schema: ZodType<unknown>): ZodDef {
  return schema.def as ZodDef;
}

/**
 * Extract multipart fields from the input schema; return null when there is no File field (use a JSON body instead)
 * 从输入 schema 中提取 multipart 字段；没有 File 字段时返回 null（改用 JSON 请求体）
 */
function getMultipartFields(schema: ZodType<unknown> | undefined): MultipartField[] | null {
  const shape = schema && defOf(unwrapSchema(schema, "out")).shape;
  if (!shape) return null;
  const fields = Object.entries(shape).map(([name, prop]): MultipartField => {
    const { isFile, multiple } = detectFile(prop);
    return {
      name,
      required: isRequired(prop),
      kind: isFile ? "file" : "text",
      multiple,
    };
  });
  return fields.some((f) => f.kind === "file") ? fields : null;
}

/**
 * Multipart fields → OpenAPI requestBody schema
 * multipart 字段 → OpenAPI requestBody schema
 */
function multipartToJsonSchema(fields: MultipartField[]): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const field of fields) {
    if (field.required) required.push(field.name);
    const binary: JsonSchema = { type: "string", format: "binary" };
    properties[field.name] = field.kind === "text" ? { type: "string" } : field.multiple ? { type: "array", items: binary } : binary;
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

/**
 * Whether a field is required (aligned with Zod → JSON Schema required): nullable / pipe require looking into the inner type
 * 字段是否必填（与 Zod → JSON Schema 的 required 对齐）：nullable / pipe 需要查看内部类型
 */
function isRequired(schema: ZodType<unknown>): boolean {
  const def = defOf(schema);
  if (def.type === "optional" || def.type === "default") return false;
  if (def.type === "nullable" && def.innerType) return isRequired(def.innerType);
  if (def.type === "pipe" && def.out) return isRequired(def.out);
  return true;
}

/**
 * Used to probe whether a custom schema accepts File (compared with Blob to exclude plain Blobs)
 * 用于探测自定义 schema 是否接受 File（与 Blob 对比，以排除普通 Blob）
 */
const FILE_PROBE = new File([], "probe");
const BLOB_PROBE = new Blob([]);

/**
 * Whether File is accepted; multiple means File[] is allowed
 * 是否接受 File；multiple 表示允许 File[]
 */
function detectFile(schema: ZodType<unknown>): {
  isFile: boolean;
  multiple: boolean;
} {
  const node = unwrapSchema(schema, "out");
  const def = defOf(node);
  if (def.type === "custom") {
    try {
      return {
        isFile: typeof def.fn === "function" && def.fn(FILE_PROBE) === true && def.fn(BLOB_PROBE) === false,
        multiple: false,
      };
    } catch {
      return { isFile: false, multiple: false };
    }
  }
  if (def.type === "array" && def.element) {
    const { isFile } = detectFile(def.element);
    return { isFile, multiple: isFile };
  }
  if (def.type === "union" && def.options) {
    const results = def.options.map(detectFile);
    return {
      isFile: results.some((r) => r.isFile),
      multiple: results.some((r) => r.multiple),
    };
  }
  return { isFile: false, multiple: false };
}

/**
 * ORM plugin: connects the `@ofis/tsorm` client on startup and exposes it through the static facade `Db` (`Db.user.findMany()`).
 * Zero configuration: set `DATABASE_URL` and keep `schema.orm` at the application root — the client is built from it automatically, no generated file needed.
 * A generated client (`generateOrmClient()`) is still supported and provides the full type.
 *
 * ORM 插件：启动时连接 `@ofis/tsorm` 客户端，并通过静态门面 `Db` 暴露（`Db.user.findMany()`）。
 * 零配置：设置 `DATABASE_URL` 并把 `schema.orm` 放在应用根目录——客户端会自动构建，无需生成文件。
 * 也支持生成的客户端（`generateOrmClient()`），此时可获得完整类型。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

import type { Plugin } from "../../app";
import { errMessage, useException, log, useHome } from "../../shared";

/**
 * Global registry of the generated ORM client type.
 * The generated client file augments it with the concrete client type, so the `Db` facade is typed automatically;
 * without a generated file it degrades to `any`.
 *
 * 生成的 ORM 客户端类型的全局注册表。
 * 生成的客户端文件会补充具体的客户端类型，因此 `Db` 门面的类型自动获得；没有生成文件时退化为 `any`。
 */
declare global {
  interface TsrpcOrmClient {}
}

/**
 * Type registration appended to the generated client: it hands the concrete client type to the `Db` facade
 * 类型注册片段：追加在生成的客户端文件末尾，把具体的客户端类型交给 `Db` 门面
 */
const GLOBAL_REGISTRATION = `
declare global {
  interface TsrpcOrmClient {
    client: import("@ofis/tsorm").Client<Models>;
  }
}
`;

/**
 * Minimal client shape: the lifecycle needs only `$close`; everything else is determined by the generated types
 * 最小客户端形态：生命周期只需要 `$close`；其余由生成的类型决定
 */
type OrmClient = { $close(): Promise<void> };

/**
 * Client factory: the `createClient` exported by the generated client file
 * 客户端工厂：生成的客户端文件导出的 `createClient`
 */
type CreateClient = (options: any) => OrmClient | Promise<OrmClient>;

/**
 * Conventional locations of the generated client, relative to the application root (`useHome()`), in priority order
 * 生成客户端的约定位置（相对应用根目录 `useHome()`），按优先级排列
 */
const GENERATED_CLIENT_PATHS = [
  "src/generated/client.ts",
  "src/generated/client.js",
  "src/generated/client.mjs",
  "generated/client.ts",
  "generated/client.js",
  "generated/client.mjs",
  "dist/generated/client.js",
  "dist/generated/client.mjs",
] as const;

/**
 * Options for generating the ORM client
 * 生成 ORM 客户端的选项
 */
export type GenerateOrmClientOptions = {
  /**
   * Schema file path, default `schema.orm` at the application root
   * 模型文件路径，默认为应用根目录下的 `schema.orm`
   */
  schema?: string;
  /**
   * Output file path, default `src/generated/client.ts` at the application root
   * 输出文件路径，默认为应用根目录下的 `src/generated/client.ts`
   */
  out?: string;
};

/**
 * Generate the ORM client from the schema file through the API exposed by `@ofis/tsorm` (no CLI involved).
 * The generated file also registers its type globally, so the `Db` facade is typed automatically.
 * The output must live under the application's `src/` directory so that it takes part in the TypeScript program.
 *
 * 通过 `@ofis/tsorm` 暴露的 API 从模型文件生成 ORM 客户端（不经过 CLI）。
 * 生成的文件同时注册全局类型，因此 `Db` 门面的类型自动获得。
 * 输出文件必须位于应用的 `src/` 目录下，才会进入 TypeScript 程序。
 */
export async function generateOrmClient(options: GenerateOrmClientOptions = {}): Promise<string> {
  const { parseSchema, generateClient } = await import("@ofis/tsorm/schema");
  const schemaPath = useHome(options.schema ?? "schema.orm");
  if (!existsSync(schemaPath)) useException(`ORM schema not found: ${schemaPath}`);
  const schema = parseSchema(readFileSync(schemaPath, "utf8"));
  const out = useHome(options.out ?? "src/generated/client.ts");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, generateClient(schema) + GLOBAL_REGISTRATION);
  return out;
}

/**
 * Build the client straight from the schema file through the API exposed by `@ofis/tsorm`: no generated file is needed
 * 通过 `@ofis/tsorm` 暴露的 API 直接从模型文件构建客户端：无需生成文件
 */
async function createClientFromSchema(connection: string, logger: ((event: OrmEvent) => void | Promise<void>) | undefined, schemaFile: string = "schema.orm"): Promise<OrmClient | undefined> {
  const schemaPath = useHome(schemaFile);
  if (!existsSync(schemaPath)) return undefined;
  try {
    const [{ parseSchema }, { internalCreateClient }] = await Promise.all([import("@ofis/tsorm/schema"), import("@ofis/tsorm")]);
    const schema = parseSchema(readFileSync(schemaPath, "utf8"));
    const client = internalCreateClient(schema, {
      connection,
      logger: logger ? (event) => logger(event as unknown as OrmEvent) : undefined,
    });
    return client as unknown as OrmClient;
  } catch (err) {
    log.warn(`ORM: failed to build the client from schema.orm: ${errMessage(err)}`);
    return undefined;
  }
}

/**
 * Auto-discover the generated client: look for the generated file by convention and import it dynamically; returns undefined when nothing is found or the import fails
 * 自动发现生成的客户端：按约定查找生成的文件并动态导入；未找到或导入失败时返回 undefined
 */
async function discoverCreateClient(): Promise<CreateClient | undefined> {
  for (const relative of GENERATED_CLIENT_PATHS) {
    const file = useHome(relative);
    if (!existsSync(file)) continue;
    try {
      const module = (await import(pathToFileURL(file).href)) as { createClient?: unknown; default?: unknown };
      const factory = typeof module.createClient === "function" ? module.createClient : typeof module.default === "function" ? module.default : undefined;
      if (!factory) {
        log.warn(`ORM: ${relative} does not export createClient; ignored`);
        continue;
      }
      return factory as CreateClient;
    } catch (err) {
      log.warn(`ORM: failed to import ${relative}: ${errMessage(err)}`);
    }
  }
  return undefined;
}

/**
 * A tsorm log event (the argument of the `Logger` callback); only the used fields are declared
 * 一条 tsorm 日志事件（`Logger` 回调的参数）；只声明用到的字段
 */
type OrmEvent = {
  type: "query" | "transaction" | "client";
  status: "success" | "error";
  durationMs: number;
  /**
   * SQL of a query event
   * 查询事件的 SQL
   */
  sql?: string;
  /**
   * transaction: begin / commit / rollback; client: connect / close
   * transaction：begin / commit / rollback；client：connect / close
   */
  action?: string;
  error?: unknown;
};

/**
 * ORM configuration (`bootstrap({ orm })`): `createClient`, `logger` and `schema` are consumed by tsrpc; the rest (`connection`, `maxAffected`) are passed unchanged to tsorm's client factory
 * ORM 配置（`bootstrap({ orm })`）：`createClient`、`logger`、`schema` 由 tsrpc 消费；其余（`connection`、`maxAffected`）原样传给 tsorm 的客户端工厂
 */
export type OrmOptions = {
  /**
   * The `createClient` generated by `generateOrmClient()` (or by the `tsorm` CLI), e.g. `import { createClient } from './generated/client'`.
   * Optional: when omitted, the generated file is auto-discovered by convention (`src/generated/client.ts`, `generated/client.ts`, ...).
   *
   * 由 `generateOrmClient()`（或 `tsorm` CLI）生成的 `createClient`，例如 `import { createClient } from './generated/client'`。
   * 可选：省略时按约定自动发现生成的文件（`src/generated/client.ts`、`generated/client.ts` 等）。
   */
  createClient?: CreateClient;
  /**
   * Schema file path, default `schema.orm` at the application root.
   * Only used when the client is built from the schema (no generated file); the path is relative to the application root.
   *
   * 模型文件路径，默认为应用根目录下的 `schema.orm`。
   * 仅在客户端由模型文件构建时生效（没有生成文件）；路径相对应用根目录。
   */
  schema?: string;
  /**
   * Database connection string, e.g. `postgresql://...`, `mysql://...`.
   * When omitted, the environment variable `DATABASE_URL` is read automatically (the legacy alias `POSTGRES_URL` is also accepted).
   *
   * 数据库连接串，例如 `postgresql://...`、`mysql://...`。
   * 省略时自动读取环境变量 `DATABASE_URL`（也兼容旧别名 `POSTGRES_URL`）。
   */
  connection?: string;
  /**
   * Upper limit on affected rows for bulk writes; abort when exceeded
   * 批量写入时受影响行数的上限；超出即中止
   */
  maxAffected?: number;
  /**
   * Event logging: by default writes to the `orm` log channel (SQL and transactions at debug level, connect/close at info level, failures at error level); bound parameters are not logged because they may contain business data.
   * Pass a custom callback to take full control; pass `false` to disable (no adapter wrapping, no overhead).
   *
   * 事件日志：默认写入 `orm` 日志通道（SQL 和事务为 debug 级别，连接/关闭为 info 级别，失败为 error 级别）；绑定参数不予记录，因为其中可能包含业务数据。
   * 传入自定义回调即可完全接管；传入 `false` 则禁用（不做适配器包装，零开销）。
   */
  logger?: false | ((event: OrmEvent) => void | Promise<void>);
};

/**
 * In-process client; available only after startup
 * 进程内客户端；仅在启动后可用
 */
let client: OrmClient | undefined;

/**
 * The in-process client; throws when the database is not ready yet
 * 进程内客户端；数据库尚未就绪时抛出异常
 */
function getOrmClient(): OrmClient {
  return client ?? useException("Database is not ready: set DATABASE_URL, provide schema.orm, and call Db.* after the app has started");
}

/**
 * The database client type: taken from the global registration of the generated client; degrades to `any` when no generated file is present.
 * It is also the parameter type of `useRbac(Db, "user")`.
 * 数据库客户端类型：取自生成客户端的全局注册；没有生成文件时退化为 `any`。
 * 它同时是 `useRbac(Db, "user")` 的参数类型。
 */
export type DbClient = TsrpcOrmClient extends { client: infer Client } ? Client : any;

/**
 * Static facade for the database client: `Db.user.findMany()`. Forwards to the client created at startup.
 * 数据库客户端的静态门面：`Db.user.findMany()`，转发到启动时创建的客户端
 */
export const Db = new Proxy({} as DbClient, {
  get(_target, property) {
    const current = getOrmClient();
    const value = (current as Record<string | symbol, unknown>)[property];
    return typeof value === "function" ? value.bind(current) : value;
  },
}) as DbClient;



/**
 * Default event logger
 * 默认事件日志记录器
 */
function logEvent(event: OrmEvent): void {
  const what = event.action ? `${event.type} ${event.action}` : event.type;
  if (event.status === "error") log.error(`${what} failed after ${event.durationMs.toFixed(1)}ms: ${errMessage(event.error)}${event.sql ? ` — ${event.sql}` : ""}`);
  else if (event.type === "query") log.debug(`${event.durationMs.toFixed(1)}ms ${event.sql ?? ""}`);
  else if (event.type === "transaction") log.debug(`${what} ${event.durationMs.toFixed(1)}ms`);
  else log.info(`${what} ${event.durationMs.toFixed(1)}ms`);
}

/**
 * ORM plugin (registered via `bootstrap({ orm })`): connects at startup and closes at shutdown (releases the connection after in-flight operations finish)
 * ORM 插件（通过 `bootstrap({ orm })` 注册）：启动时连接，关闭时断开（在途操作结束后释放连接）
 */
export function orm({ createClient, logger, connection, schema, ...options }: OrmOptions = {}): Plugin {
  const resolvedConnection = connection ?? process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (!resolvedConnection) useException("orm.connection is required, or set DATABASE_URL / POSTGRES_URL");
  return {
    name: "orm",
    async onStart() {
      const eventLogger = logger === false ? undefined : logger ?? logEvent;
      const factory = createClient ?? (await discoverCreateClient());
      if (factory) {
        client = await factory({
          ...options,
          connection: resolvedConnection,
          ...(eventLogger ? { logger: eventLogger } : {}),
        });
        return;
      }
      client = await createClientFromSchema(resolvedConnection, eventLogger, schema);
      if (!client) {
        log.warn("ORM: no client available. Provide schema.orm at the application root, or pass bootstrap({ orm: { createClient } }); Db stays unavailable until then");
      }
    },
    async onStop() {
      const closing = client;
      client = undefined;
      await closing?.$close();
    },
  };
}

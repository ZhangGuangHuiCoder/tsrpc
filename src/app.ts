import { buildRouter, type ControllerMap, type ExceptionFilterRef, type InferRouter, type Middleware, type RouterRecord } from "./core";
import { authMiddleware, configureJwt, type JwtOptions } from "./core/auth";
import { corsMiddleware, type CorsOptions } from "./http/cors";
import { createHttpHandler, type HttpHandler } from "./http/handler";
import type { HttpMiddleware } from "./http/middleware";
import { serve, type Server } from "./http/server";
import { closeCache, configureCache, type CacheOptions } from "./plugins/cache";
import { cron } from "./plugins/cron";
import type { JobClass } from "./plugins/cron/service";
import { OAS_PATH, oas, type OasOptions } from "./plugins/oas";
import { orm, type OrmOptions } from "./plugins/orm";
import { staticEntries, staticFiles, type StaticOptions } from "./plugins/static";
import { errMessage, log, normalizePath, useException } from "./shared";

/**
 * Start/stop hooks: may be synchronous or asynchronous
 * 启动/停止钩子：可以是同步或异步
 */
type LifecycleHook = () => void | Promise<void>;

/**
 * Plugin: built-in capabilities are registered by `bootstrap` according to configuration; extensions not covered by configuration (e.g. the application's own resources) go into `plugins`.
 * `onStart` runs in registration order, `onStop` in reverse registration order.
 *
 * 插件：内置能力由 `bootstrap` 按配置注册；配置未覆盖的扩展（例如应用自身的资源）放入 `plugins`。
 * `onStart` 按注册顺序执行，`onStop` 按注册顺序的逆序执行。
 */
export type Plugin = {
  /**
   * Plugin name, used to identify it when shutdown fails
   * 插件名称，用于在关闭失败时标识是哪个插件
   */
  name: string;
  /**
   * HTTP middleware: wraps RPC and terminal dispatch
   * HTTP 中间件：包裹 RPC 与终结分发
   */
  middleware?: HttpMiddleware;
  /**
   * Tail middleware: claims requests outside RPC (e.g. SPA fallback); calling next() means it does not claim; runs after static assets
   * 尾部中间件：接管 RPC 之外的请求（例如 SPA 回退）；调用 next() 表示不接管；在静态资源之后运行
   */
  tail?: HttpMiddleware;
  /**
   * Runs on startup; a throw fails startup without leaving a bound port behind
   * 启动时运行；抛出异常将导致启动失败，且不会留下已绑定的端口
   */
  onStart?: LifecycleHook;
  /**
   * Runs on shutdown (`SIGINT` / `SIGTERM`); a throw does not affect other steps, errors are reported together afterwards
   * 关闭时运行（`SIGINT` / `SIGTERM`）；抛出异常不影响其他步骤，错误在之后统一报告
   */
  onStop?: LifecycleHook;
};

/**
 * Startup configuration: all capabilities are declared here, registration order is guaranteed by the framework, and the server starts when this is called. controllers is required, the rest optional.
 * Empty values (`undefined` or an empty string) use defaults, so unset environment variables can be passed straight through.
 *
 * 启动配置：所有能力都在这里声明，注册顺序由框架保证，调用本函数即启动服务器。controllers 必填，其余可选。
 * 空值（`undefined` 或空字符串）使用默认值，因此未设置的环境变量可以直接传入。
 *
 * @example
 * ```ts
 * await bootstrap({ controllers, port: 3000, orm: { createClient, connection: 'postgresql://postgres:pass@127.0.0.1:5432/app' } }); // @ofis/tsorm
 * await bootstrap({ controllers, port: 3000, cors: { origin: ['https://your-domain.com'] }, oas: { password: process.env.OAS_PASSWORD }, jwt: { secret: process.env.JWT_SECRET } });
 * ```
 */
type BootstrapConfig<T extends ControllerMap> = {
  /**
   * Controller map to register
   * 要注册的控制器映射
   */
  controllers: T;
  /**
   * Global RPC middleware, run in registration order (procedure onion, distinct from the HTTP middleware in `plugins`)
   * 全局 RPC 中间件，按注册顺序执行（过程洋葱模型，与 `plugins` 中的 HTTP 中间件不同）
   */
  middlewares?: Middleware[];
  /**
   * Global exception filters
   * 全局异常过滤器
   */
  filters?: ExceptionFilterRef[];
  /**
   * Port to listen on, default 0 (system-assigned)
   * 监听端口，默认 0（由系统分配）
   */
  port?: number;
  /**
   * RPC path prefix, default `/api` (a leading `/` is added and trailing `/` removed automatically); the client's `useClient({ endpoint })` must match
   * RPC 路径前缀，默认 `/api`（自动补上开头的 `/` 并去掉结尾的 `/`）；客户端的 `useClient({ endpoint })` 必须与之一致
   */
  endpoint?: string;
  /**
   * Overall multipart (file upload) body size limit, default `200mb` (`b` / `kb` / `mb` / `gb`, etc., lowercase, no spaces)
   * multipart（文件上传）请求体的总大小上限，默认 `200mb`（`b` / `kb` / `mb` / `gb` 等，小写，不含空格）
   */
  maxBodySize?: string;
  /**
   * JSON and urlencoded body size limit, default `1mb`; the body is fully read before sign-in validation, so the default is small — raise it only when large JSON must be accepted
   * JSON 与 urlencoded 请求体大小上限，默认 `1mb`；请求体会在登录校验之前被完整读取，因此默认值较小——只有必须接受大体积 JSON 时才调高
   */
  maxJsonSize?: string;
  /**
   * Per-file multipart size limit, default `20mb`
   * 单个 multipart 文件的大小上限，默认 `20mb`
   */
  maxFileSize?: string;
  /**
   * JWT credentials: signing secret, time to live, sliding renewal (Session shares the TTL and renewal)
   * JWT 凭据：签名密钥、有效期、滑动续期（Session 共用同一有效期与续期）
   */
  jwt?: JwtOptions;
  /**
   * Cache: driver (`file` / `redis`) and connection details; used by Session and cron distributed locks
   * 缓存：驱动（`file` / `redis`）与连接信息；供 Session 和 cron 分布式锁使用
   */
  cache?: CacheOptions;
  /**
   * Database (`@ofis/tsorm`): connects on startup and closes on shutdown; the client is then reachable through the `Db` facade.
   * Setting `DATABASE_URL` alone is enough — the client is built from `schema.orm` automatically.
   * 数据库（`@ofis/tsorm`）：启动时连接、关闭时断开；之后通过 `Db` 门面访问客户端。
   * 仅设置 `DATABASE_URL` 即可——客户端会根据 `schema.orm` 自动构建。
   */
  orm?: OrmOptions;
  /**
   * Static assets: a single directory written directly or a directory map; providing `root` enables it; each request reads the disk directly (changes take effect immediately), with ETag / 304, Range, and gzip support
   * 静态资源：直接写入的单个目录或目录映射；提供 `root` 即可启用；每个请求直接读取磁盘（改动立即生效），支持 ETag / 304、Range 与 gzip
   */
  static?: StaticOptions;
  /**
   * Cross-origin: always enabled; by default all origins (*) are allowed when unconfigured, so production must configure origin explicitly
   * 跨域：始终启用；未配置时默认允许所有来源（*），因此生产环境必须显式配置 origin
   */
  cors?: CorsOptions;
  /**
   * API docs site (`/oas`): providing this option enables it, an empty object uses all defaults; it is off by default. Public-facing environments must set a password
   * API 文档站点（`/oas`）：提供该选项即启用，传空对象则使用全部默认值；默认关闭。对外开放的环境必须设置密码
   */
  oas?: OasOptions;
  /**
   * Scheduled jobs: the `@Job` classes to register; the application imports and hands them over itself
   * 定时任务：要注册的 `@Job` 类；由应用自行导入并传入
   */
  crons?: JobClass[];
  /**
   * Runs on startup, before cron jobs enter scheduling; a throw fails startup
   * 启动时运行，在 cron 任务进入调度之前；抛出异常将导致启动失败
   */
  onStart?: LifecycleHook;
  /**
   * Runs on shutdown, after cron jobs have stopped and before the cache closes; a throw does not affect other steps
   * 关闭时运行，在 cron 任务停止之后、缓存关闭之前；抛出异常不影响其他步骤
   */
  onStop?: LifecycleHook;
  /**
   * Extension plugins, registered in array order, e.g. `[{ name: 'trace', middleware: trace }]`
   * 扩展插件，按数组顺序注册，例如 `[{ name: 'trace', middleware: trace }]`
   */
  plugins?: Plugin[];
};

/**
 * Running application; `typeof app` lets the client infer interface types (`useClient<typeof app>`)
 * 运行中的应用；`typeof app` 可让客户端推断接口类型（`useClient<typeof app>`）
 */
export type App<TShape extends RouterRecord = RouterRecord> = {
  /**
   * RPC HTTP path prefix
   * RPC 的 HTTP 路径前缀
   */
  readonly endpoint: string;
  /**
   * Controller map passed at startup
   * 启动时传入的控制器映射
   */
  readonly controllers: ControllerMap;
  /**
   * Server address
   * 服务器地址
   */
  readonly url: URL;
  /**
   * Handles requests directly without the network, for tests
   * 直接处理请求而无需经过网络，便于测试
   */
  readonly handler: HttpHandler;
  /**
   * Router shape, type-level only
   * 路由结构，仅存在于类型层面
   */
  readonly __shape?: TShape;
};

/**
 * The application running in the current process. Built-in capabilities such as cache and logger are process-level singletons, so only one app is allowed per process; `running` is set once the port is bound
 * 当前进程中运行的应用。缓存与日志器等内置能力是进程级单例，因此每个进程只允许一个应用；端口绑定成功后即设置 `running`
 */
let running: App | undefined;

/**
 * Get the application instance in the current process; throws if not yet started. Used by built-in plugins to read controllers, e.g. for the docs site to generate the spec
 * 获取当前进程中的应用实例；尚未启动时抛出异常。供内置插件读取控制器，例如文档站点生成接口描述时使用
 */
export function useApp(): App {
  return running ?? useException("App not created yet. Call bootstrap(...) first.");
}

/**
 * Whether a database connection string is present in the environment; when present, the ORM plugin is enabled automatically and the generated client is discovered by convention
 * 环境中是否存在数据库连接串；存在时自动启用 ORM 插件，并按约定发现生成的客户端
 */
function hasDatabaseUrl(): boolean {
  return !!(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

/**
 * Built-in capabilities in a fixed order: cache and database register first and close last;
 * cron registers last, so it starts once the other resources are ready and stops first.
 *
 * 以固定顺序注册内置能力：缓存与数据库最先注册、最后关闭；
 * cron 最后注册，因此它在其他资源就绪后才启动，并在第一时间停止。
 */
function buildPlugins(options: { orm?: OrmOptions; oas?: OasOptions; static?: StaticOptions; crons: JobClass[]; cors: HttpMiddleware; onStart?: LifecycleHook; onStop?: LifecycleHook; plugins: Plugin[] }): Plugin[] {
  return [
    { name: "cache", onStop: closeCache },
    ...(options.orm || hasDatabaseUrl() ? [orm(options.orm ?? {})] : []),
    { name: "app", onStart: options.onStart, onStop: options.onStop },
    { name: "cors", middleware: options.cors },
    ...(options.oas ? [{ name: "oas", middleware: oas(options.oas) }] : []),
    staticFiles(options.static),
    ...options.plugins,
    cron(options.crons),
  ];
}

/**
 * Startup banner: the RPC endpoint plus the docs site and the first static prefix when enabled
 * 启动横幅：RPC 端点，以及启用时的文档站点与第一个静态前缀
 */
function logEndpoints(app: App, oasEnabled: boolean, assets: StaticOptions | undefined): void {
  const links = [`🚀 API endpoint → ${new URL(app.endpoint, app.url)}`];
  if (oasEnabled) links.push(`📚 API docs → ${new URL(OAS_PATH, app.url)}`);
  const staticDirs = staticEntries(assets);
  if (staticDirs.length) links.push(`🌏 Static assets → ${new URL(staticDirs[0]!.prefix || "/static", app.url)}`);
  log.info(links.join("\n"));
}

/**
 * Start the application: build the router, register built-in capabilities and `plugins`, bind the port, and run `onStart` in order. On `SIGINT` / `SIGTERM`, shut down gracefully and exit.
 * On startup failure, release acquired resources and throw. Only one application is allowed per process.
 *
 * 启动应用：构建路由、注册内置能力与 `plugins`、绑定端口，并按顺序执行 `onStart`。收到 `SIGINT` / `SIGTERM` 时优雅关闭并退出。
 * 启动失败时释放已获取的资源并抛出异常。每个进程只允许一个应用。
 */
export async function bootstrap<const T extends ControllerMap>(config: BootstrapConfig<T>): Promise<App<InferRouter<T>>> {
  if (running) useException("App already exists: only one app per process (built-ins like cache and logger are process-level singletons)");

  const {
    controllers,
    middlewares,
    filters,
    port = 0,
    endpoint = "/api",
    maxBodySize = "200mb",
    maxJsonSize = "1mb",
    maxFileSize = "20mb",
    jwt,
    cache,
    orm: ormOptions,
    static: assets,
    cors: corsOptions,
    oas: oasOptions,
    crons = [],
    onStart,
    onStop,
    plugins = [],
  } = config;
  if (!Number.isInteger(port) || port < 0) useException(`Port must be a non-negative integer: ${String(port)}`);
  configureJwt(jwt);
  configureCache(cache);
  const installed = buildPlugins({
    orm: ormOptions,
    oas: oasOptions,
    static: assets,
    crons,
    cors: corsMiddleware(corsOptions),
    onStart,
    onStop,
    plugins,
  });
  // authMiddleware is always registered: JWT is on by default (a random secret is generated when none is
  // configured), so ctx.claims / ctx.session work out of the box
  //
  // authMiddleware 始终注册：JWT 默认开启（未配置时会随机生成一个密钥），
  // 因此 ctx.claims / ctx.session 开箱即用
  const resolvedMiddlewares: Middleware[] = [authMiddleware, ...(middlewares ?? [])];
  const normalizedEndpoint = normalizePath(endpoint);
  const handler = createHttpHandler({
    router: buildRouter(controllers, {
      middlewares: resolvedMiddlewares,
      filters,
    }),
    endpoint: normalizedEndpoint,
    maxBodySize,
    maxJsonSize,
    maxFileSize,
    middleware: installed.flatMap((plugin) => plugin.middleware ?? []),
    tail: installed.flatMap((plugin) => plugin.tail ?? []),
  });

  let server: Server | undefined;
  // Stop gracefully on a signal before exiting, so resources (e.g. a Vite child process) are not left behind
  // 收到信号后先优雅关闭再退出，避免残留资源（例如 Vite 子进程）
  const onSignal = (): void => void stop().then(() => process.exit(0));
  const stop = async (): Promise<void> => {
    running = undefined;
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    const closing = server?.stop();
    const errors: string[] = [];
    for (const { name, onStop: hook } of installed.toReversed()) {
      try {
        await hook?.();
      } catch (err) {
        errors.push(`${name}: ${errMessage(err)}`);
      }
    }
    await closing;
    if (errors.length) log.error(`${errors.length} shutdown step(s) failed —`, errors.join("; "));
  };

  let app: App<InferRouter<T>>;
  try {
    server = await serve({ fetch: handler, port });
    app = {
      endpoint: normalizedEndpoint,
      controllers,
      handler,
      url: server.url,
    };
    running = app;
    for (const plugin of installed) await plugin.onStart?.();
  } catch (err) {
    await stop();
    throw err;
  }
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  logEndpoints(app, Boolean(oasOptions), assets);
  return app;
}

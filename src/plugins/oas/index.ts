/**
 * API docs plugin: `bootstrap({ oas })` mounts the docs UI (`/oas`) and OpenAPI JSON (`/oas/openapi.json`).
 * Title, description, version, and access password are all set in configuration; with no password, access requires no authentication.
 *
 * API 文档插件：`bootstrap({ oas })` 会挂载文档 UI（`/oas`）和 OpenAPI JSON（`/oas/openapi.json`）。
 * 标题、描述、版本和访问密码均在配置中设置；未设置密码时，无需认证即可访问。
 */
import { useApp } from "../../app";
import type { HttpMiddleware } from "../../http/middleware";
import { isUnder, usePkg } from "../../shared";
import { BRAND_DESCRIPTION, BRAND_NAME } from "../../shared/constants";
import { createOasHandler, OAS_PATH, type OasConfig } from "./service";

export { OAS_PATH } from "./service";

/**
 * Docs plugin configuration: title, description, and version default to `package.json`; the access password is used for HTTP Basic auth (username defaults to `oas`), usually read from an environment variable by the application, e.g. `oas: { username: 'admin', password: process.env.OAS_PASSWORD }`
 * 文档插件配置：title、description 和 version 默认取自 `package.json`；访问密码用于 HTTP Basic 认证（用户名默认为 `oas`），通常由应用从环境变量读取，例如 `oas: { username: 'admin', password: process.env.OAS_PASSWORD }`
 */
export type OasOptions = Partial<OasConfig>;

/**
 * Normalize the configuration; when there is no access password, `password` is undefined and the docs are accessible without authentication
 * 规范化配置；当没有访问密码时，`password` 为 undefined，文档无需认证即可访问
 */
function resolveOasConfig(options: OasOptions = {}): OasConfig {
  return {
    // Treat empty string as unset so environment variables that aren't set can be passed through directly
    // 把空字符串视为未设置，这样未设置的环境变量可以直接透传
    username: options.username || undefined,
    password: options.password || undefined,
    title: options.title || usePkg("name") || BRAND_NAME,
    description: options.description || usePkg("description") || BRAND_DESCRIPTION,
    version: options.version || usePkg("version") || "1.0.0",
  };
}

/**
 * Docs plugin (registered via `bootstrap({ oas })`): returns middleware that claims all requests under `/oas` and lets others through.
 * When an access password is set (the `password` option), HTTP Basic auth is used (username defaults to `oas`);
 * otherwise anyone can access it directly, so public-facing environments must set a password: the docs site exposes descriptions and examples for every API.
 *
 * 文档插件（通过 `bootstrap({ oas })` 注册）：返回中间件，拦截 `/oas` 下的所有请求，其余请求放行。
 * 设置了访问密码（`password` 选项）时使用 HTTP Basic 认证（用户名默认为 `oas`）；
 * 否则任何人都能直接访问，因此面向公网的环境必须设置密码：文档站点会暴露每个 API 的描述和示例。
 */
export function oas(options: OasOptions = {}): HttpMiddleware {
  /**
   * Generated only on the first docs request: the spec must scan the controllers from `useApp()`
   * 仅在首次访问文档时生成：规范必须扫描 `useApp()` 中的控制器
   */
  let handler: ReturnType<typeof createOasHandler> | undefined;
  return async (ctx, next) => {
    if (!isUnder(ctx.path, OAS_PATH)) return next();
    handler ??= createOasHandler(resolveOasConfig(options), useApp());
    ctx.res = await handler(ctx.req);
  };
}

/**
 * Constants shared across runtimes. Browser code (client/) must always import from the leaf path `../shared/constants`,
 * not the `shared/index.ts` barrel — the barrel pulls in the node-only `home.ts` (node:fs), which breaks the browser build.
 *
 * 跨运行时共享的常量。浏览器端代码（client/）必须始终从叶子路径 `../shared/constants` 导入，
 * 而不是 `shared/index.ts` 这个 barrel —— barrel 会引入仅限 Node 的 `home.ts`（node:fs），从而破坏浏览器构建。
 */

// 1. Protocol headers
// 1. 协议请求头
/**
 * Response header for the business token: written by JWT, read by the client; when present, the framework automatically adds it to CORS Expose-Headers
 * 业务 token 的响应头：由 JWT 写入、客户端读取；存在时框架会自动将其加入 CORS Expose-Headers
 */
export const AUTH_HEADER = "Set-Authorization";

// 2. Stable storage keys: values must not change (changing would invalidate existing users' localStorage / Redis keys / log file names)
// 2. 稳定的存储键：值不可更改（更改会导致已有用户的 localStorage / Redis key / 日志文件名失效）
/**
 * localStorage key for the business token
 * 业务 token 的 localStorage key
 */
export const TOKEN_KEY = "ice.token";
/**
 * Redis key prefix (isolates this app when sharing Redis with others; clear only deletes this prefix)
 * Redis key 前缀（与其他应用共用 Redis 时用于隔离；清理时只删除此前缀下的数据）
 */
export const REDIS_KEY_PREFIX = "ice:";

// 3. Brand display copy: only affects newly rendered content, does not touch stored data
// 3. 品牌展示文案：只影响新渲染的内容，不改动已存储的数据
/**
 * Default docs site title
 * 文档站默认标题
 */
export const BRAND_NAME = "Ice";
/**
 * Default docs site description
 * 文档站默认描述
 */
export const BRAND_DESCRIPTION = "Ice API";

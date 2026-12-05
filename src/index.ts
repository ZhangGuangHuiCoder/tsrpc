/**
 * Package entry: bootstrap, RPC decorators, built-in plugins, and the client
 * 包入口：bootstrap、RPC 装饰器、内置插件与客户端
 */

// 1. Bootstrap and assembly
// 1. 启动与装配
export { bootstrap, useApp } from "./app";

// 2. Decorators and context
// 2. 装饰器与上下文
export { Controller, Query, Mutation, SSE, Raw, Catch, Middleware, Ctx, subject } from "./core";
export { Job, CronExpression, Cron } from "./plugins/cron";

// 3. Client
// 3. 客户端
export { useClient } from "./client/browser";

// 4. Built-in capabilities
// 4. 内置能力
export { closeCache, Cache } from "./plugins/cache";
export { authMiddleware } from "./core/auth";
export { Db, generateOrmClient } from "./plugins/orm";
// RBAC: `const rbac = useRbac(Db, 'user')` — create once then use directly (see plugins/rbac/rbac.md)
// RBAC：`const rbac = useRbac(Db, 'user')`——创建一次后直接使用（见 plugins/rbac/rbac.md）
export { RbacService, useRbac } from "./plugins/rbac";

// 5. Utilities
// 5. 工具函数
export { useException } from "./shared/error";
export { mapExceptionToHttpError } from "./http/response";
export { z as zod, ZodError } from "zod";

// 6. Types
// 6. 类型
// Only types that carry information of their own are exported; a plain rename of another type is written inline at the call site.
// 只导出自身携带信息的类型；仅仅是另一个类型的改写别名，一律在使用处直接写。
export type { App, Plugin } from "./app";
export type { HttpContext, HttpMiddleware } from "./http/middleware";
export type { CorsOptions } from "./http/cors";
export type { CacheOptions, CacheStore, CacheFacade } from "./plugins/cache";
export type { JwtClaims, JwtOptions } from "./core/auth";
export type { OasOptions } from "./plugins/oas";
export type { OrmOptions, DbClient, GenerateOrmClientOptions } from "./plugins/orm";
export type { StaticOptions } from "./plugins/static";
export type { CronService, CronTaskStatus, IJob, JobClass, JobOptions } from "./plugins/cron";
export type { Grant, Group, RbacUser } from "./plugins/rbac";
export type { ClientFetch, ClientRequestInit, ClientResponse, TokenStorage, UseClientOptions } from "./client";
export type { HttpErrorCause } from "./shared/error";
export type { ExceptionHost, Context, ControllerMap, ProcedureMetadata, ProcedureOptions } from "./core";

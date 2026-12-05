/**
 * Permission plugin: create it with `const rbac = useRbac(Db, 'user')` and use it directly.
 * It is paired with ORM: permission data is read and written through the `@ofis/tsorm` generated database client (`bootstrap({ orm })` + the `Db` facade); replacing the storage implementation is not supported.
 *
 * 权限插件：通过 `const rbac = useRbac(Db, 'user')` 创建后直接使用。
 * 它与 ORM 配套：权限数据通过 `@ofis/tsorm` 生成的数据库客户端（`bootstrap({ orm })` + `Db` 门面）读写；不支持替换存储实现。
 */
export { RbacService, useRbac } from "./service";
export type { Grant, Group, RbacUser } from "./service";

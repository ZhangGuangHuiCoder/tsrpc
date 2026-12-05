/**
 * Data source: the ORM plugin connects to the database; the connection string is read automatically from process.env.DATABASE_URL.
 * The static facade `Db` is the only entry point — no client instance is passed around.
 *
 * Prerequisites:
 *   1. MySQL is running and the database has been created (mysql -u root -e "CREATE DATABASE tsrpc_samples DEFAULT CHARSET utf8mb4;")
 *   2. `bun run example` has been run: it syncs the schema and generates the client
 */
import { Db, useRbac, type OrmOptions } from "@ofis/tsrpc";

import { createClient } from "../generated/client";

/** ORM configuration: when connection is omitted, the plugin reads DATABASE_URL automatically */
export const ormOptions: OrmOptions = { createClient };

/** Connection description for startup logs, with the password redacted */
export function databaseLabel(connectionUrl?: string): string {
  return redactUrl(connectionUrl ?? process.env.DATABASE_URL ?? "(unset)");
}

/** Idempotently write seed data: users, groups, member relations, and grants */
export async function seedDatabase(): Promise<void> {
  for (const user of [
    { bizId: "1", name: "Lead" },
    { bizId: "2", name: "Alice" },
  ]) {
    if (!(await Db.user.findFirst({ where: { bizId: user.bizId } }))) {
      await Db.user.create({ data: user });
    }
  }

  const rbac = useRbac(Db, "user");
  await rbac.addGroup("admin", 1, "Administrator");
  await rbac.addGroup("editor", 3, "Editor");
  await rbac.addGroup("viewer", 6, "Viewer");

  await rbac.join("1", "admin");
  await rbac.join("2", "editor");

  await rbac.grant("admin", "rbac:manage", 1);
  await rbac.grant("admin", "post:read", 1);
  await rbac.grant("admin", "post:write", 1);
  await rbac.grant("editor", "post:read", 3);
  await rbac.grant("editor", "post:write", 3);
  await rbac.grant("viewer", "post:read", 6);
}

/** Hide the password in the connection string so startup logs do not leak credentials */
function redactUrl(url: string): string {
  return url.replace(/:\/\/([^:/@]+):([^@/]+)@/, "://$1:***@");
}

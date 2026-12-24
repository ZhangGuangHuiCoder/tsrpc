import { Controller, Mutation, Query, Ctx, useException, Db, useRbac, zod } from "@ofis/tsrpc";

/**
 * Demonstrates RBAC: group directory, members, grants, and permission checks.
 * Seed data is written by seedDatabase() in infra/db.ts (three groups: admin / editor / viewer).
 */

/** RbacService instance: the `Db` facade resolves the client lazily, so module-level creation is safe (the database is not actually accessed before bootstrap) */
const rbac = useRbac(Db, "user");

const permissionsInput = zod.object({ userId: zod.string().optional() });

const actionInput = zod.object({ action: zod.string().default("post:read") });

const grantInput = zod.object({
  groupId: zod.string(),
  action: zod.string(),
  level: zod.number().int().min(0).max(12),
});

@Controller({ tag: "RBAC" })
export class RbacController {
  /** List all groups */
  @Query({ summary: "List groups" })
  async groups() {
    return await rbac.groups();
  }

  /** Get a user's effective permissions; when userId is omitted, use the current JWT's sub */
  @Query({ schema: permissionsInput, summary: "User permissions" })
  async permissions(input: zod.infer<typeof permissionsInput>) {
    const actor = currentUserId();
    if (input.userId !== undefined && String(actor) !== input.userId) await requireManage(actor);
    return rbac.permissions(input.userId ?? actor);
  }

  /** Check whether the current user can perform an action */
  @Query({ schema: actionInput, summary: "Check permission" })
  async can(input: zod.infer<typeof actionInput>) {
    const userId = currentUserId();
    return {
      userId,
      action: input.action,
      can: await rbac.can(userId, input.action),
    };
  }

  /** Query the data scope where clause, which can be passed directly to a business table's findMany */
  @Query({ schema: actionInput, summary: "Query scope" })
  async scope(input: zod.infer<typeof actionInput>) {
    return await rbac.where(currentUserId(), input.action);
  }

  /** Write a grant (demonstrates a grant call) */
  @Mutation({ schema: grantInput, summary: "Grant permission" })
  async grant(input: zod.infer<typeof grantInput>) {
    await requireManage(currentUserId());
    return { ok: await rbac.grant(input.groupId, input.action, input.level) };
  }
}

function currentUserId(): string | number {
  const id = Ctx.claims?.sub;
  if (typeof id === "string" || typeof id === "number") return id;
  return useException("Not signed in", { status: 401 });
}

async function requireManage(actor: string | number): Promise<void> {
  if (!(await rbac.can(actor, "rbac:manage"))) useException("Missing rbac:manage permission", { status: 403 });
}

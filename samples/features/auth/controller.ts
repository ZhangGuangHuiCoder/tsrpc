import { Controller, Ctx, Mutation, Query, useException, zod } from "@ofis/tsrpc";

/** Local users for demonstration (replace with ORM / external authentication in production) */
const USERS: Record<string, { id: number; password: string; name: string }> = {
  lead: { id: 1, password: "lead", name: "Lead" },
  alice: { id: 2, password: "alice", name: "Alice" },
};

const loginInput = zod.object({
  name: zod.string(),
  password: zod.string(),
}).meta({ examples: [{ name: "lead", password: "lead" }] });

@Controller({ tag: "Auth" })
export class AuthController {
  @Mutation({ schema: loginInput, summary: "Sign in" })
  async login(input: zod.infer<typeof loginInput>) {
    const user = USERS[input.name];
    if (!user || user.password !== input.password) useException("Invalid username or password", { status: 401 });
    const token = await Ctx.sign({
      sub: String(user.id),
      name: user.name,
    });
    await Ctx.session.set("lastLoginAt", new Date().toISOString());
    return { token };
  }

  @Query({ summary: "Verify token" })
  verify() {
    return Ctx.claims ?? useException("Not signed in", { status: 401 });
  }

  @Query({ summary: "Session" })
  async session() {
    return await Ctx.session.toJSON();
  }

  @Mutation({ summary: "Sign out" })
  async logout() {
    try {
      await Ctx.session.clear();
    } finally {
      Ctx.clear();
    }
    return { ok: true };
  }
}

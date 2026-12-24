/** Demonstrates the Cache facade: the global store follows REDIS_URL (redis) or falls back to file. */
import { Cache, Controller, Mutation, Query, zod } from "@ofis/tsrpc";

const keyInput = zod.object({ key: zod.string().min(1) });
const setInput = keyInput.extend({ value: zod.string(), ttl: zod.number().int().positive() });
const touchInput = keyInput.extend({ ttl: zod.number().int().positive() });

@Controller({ tag: "Cache" })
export class CacheController {
  /** Which built-in driver the global Cache facade resolves to in this process */
  @Query({ summary: "Active cache driver" })
  driver() {
    return { store: process.env.REDIS_URL ? "redis" : "file" };
  }

  @Mutation({ schema: setInput, summary: "Write a cache entry" })
  async set(input: zod.infer<typeof setInput>) {
    await Cache.set(input.key, input.value, input.ttl);
    return { key: input.key, ok: true };
  }

  @Query({ schema: keyInput, summary: "Read a cache entry" })
  async get(input: zod.infer<typeof keyInput>) {
    return { key: input.key, value: (await Cache.get<string>(input.key)) ?? null };
  }

  @Mutation({ schema: touchInput, summary: "Refresh a cache entry TTL" })
  async touch(input: zod.infer<typeof touchInput>) {
    await Cache.touch(input.key, input.ttl);
    return { key: input.key, ok: true };
  }

  @Mutation({ schema: keyInput, summary: "Delete a cache entry and its lock" })
  async delete(input: zod.infer<typeof keyInput>) {
    await Cache.delete(input.key);
    return { key: input.key, ok: true };
  }

  @Mutation({ schema: touchInput, summary: "Try to acquire a distributed lock" })
  async lock(input: zod.infer<typeof touchInput>) {
    return { key: input.key, acquired: await Cache.tryAcquireLock(input.key, input.ttl) };
  }
}

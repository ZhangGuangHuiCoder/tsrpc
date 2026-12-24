/**
 * Unified authentication: JWT (HS256) + Session. JWT is enabled by default (a random secret is generated when none is configured),
 * authMiddleware is injected automatically by bootstrap, and the Ctx facade gives direct access to claims / session.
 *
 * 统一认证：JWT（HS256）+ Session。JWT 默认启用（未配置密钥时随机生成一个），
 * authMiddleware 由 bootstrap 自动注入，Ctx 门面可直接访问 claims / session。
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { getRequest, tryGetContext } from "../http/async-context";
import { Cache, type CacheStore } from "../plugins/cache";
import { log, parseDurationSec, useException } from "../shared";
import { AUTH_HEADER } from "../shared/constants";
import type { Context, Middleware } from "./middleware";

// ===== Minimal HS256 JWT =====
// ===== 最小实现 HS256 JWT =====
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function b64urlDecode(str: string): Uint8Array {
  return new Uint8Array(Buffer.from(str, "base64url"));
}

function hmacSha256(key: Uint8Array, data: string): Uint8Array {
  return new Uint8Array(createHmac("sha256", key).update(data).digest());
}

class JwtExpiredError extends Error {
  constructor(message = "JWT token has expired") {
    super(message);
    this.name = "JwtExpiredError";
  }
}

class JwtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JwtError";
  }
}

function signJWT(payload: Record<string, unknown>, secret: Uint8Array, opts: { subject?: string; expiresIn?: number } = {}): string {
  const header = b64urlEncode(textEncoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const body: Record<string, unknown> = { ...payload, iat: now };
  if (opts.subject !== undefined) body.sub = opts.subject;
  if (opts.expiresIn !== undefined) body.exp = now + opts.expiresIn;
  const payloadStr = b64urlEncode(textEncoder.encode(JSON.stringify(body)));
  const signingInput = `${header}.${payloadStr}`;
  return `${signingInput}.${b64urlEncode(hmacSha256(secret, signingInput))}`;
}

function verifyJWT(token: string, secret: Uint8Array, opts: { subject?: string } = {}): Record<string, unknown> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new JwtError("JWT must have three parts");
  const [headerStr, payloadStr, sigStr] = parts as [string, string, string];

  let header: Record<string, unknown>;
  try {
    header = JSON.parse(textDecoder.decode(b64urlDecode(headerStr)));
  } catch {
    throw new JwtError("Invalid JWT header");
  }
  if (header.alg !== "HS256") throw new JwtError(`Unsupported algorithm: ${String(header.alg)}`);

  const expectedSig = hmacSha256(secret, `${headerStr}.${payloadStr}`);
  const actualSig = b64urlDecode(sigStr);
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(Buffer.from(expectedSig), Buffer.from(actualSig))) throw new JwtError("Signature verification failed");

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(textDecoder.decode(b64urlDecode(payloadStr)));
  } catch {
    throw new JwtError("Invalid JWT payload");
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === "number" && now >= payload.exp) throw new JwtExpiredError();
  if (opts.subject !== undefined && payload.sub !== opts.subject) throw new JwtError("JWT subject mismatch");

  return payload;
}

// ===== JWT Configuration =====
// ===== JWT 配置 =====
export type JwtOptions = {
  /**
   * Signing secret; if omitted, a one-time random secret is generated (convenient for development; configure explicitly in production)
   * 签名密钥；省略时会一次性生成随机密钥（便于开发；生产环境请显式配置）
   */
  secret?: string;
  /**
   * Time to live, default `7d` (`ms` / `s` / `m` / `h` / `d` / `w`)
   * 有效期，默认 `7d`（`ms` / `s` / `m` / `h` / `d` / `w`）
   */
  expiresIn?: string;
  /**
   * Sliding renewal threshold as a fraction of the lifetime remaining (0–1); `0` disables renewal, default `0.6`
   * 滑动续期阈值（剩余有效期占比，0–1）；`0` 表示关闭，默认 `0.6`
   */
  sliding?: number;
};

/**
 * Options after defaults and validation: parsed once in configureJwt, not on the first request
 * 应用默认值并校验后的选项：在 configureJwt 中解析一次，而非在首个请求时解析
 */
type ResolvedJwtOptions = {
  secret: string;
  expiresInSec: number;
  sliding: number;
};

const MIN_SECRET_BYTES = 32;
/**
 * Random secret generated once per process when no secret is configured
 * 未配置密钥时，每个进程生成一次的随机密钥
 */
let defaultSecret: string | undefined;
let options: ResolvedJwtOptions | undefined;
let service: JwtService | undefined;

function resolveJwtOptions(next: JwtOptions = {}): ResolvedJwtOptions {
  const expiresIn = next.expiresIn?.trim() || "7d";
  const sliding = next.sliding ?? 0.6;
  if (typeof sliding !== "number" || !Number.isFinite(sliding) || sliding < 0 || sliding > 1) {
    useException(`Invalid jwt.sliding: ${String(sliding)} (must be a number between 0 and 1)`);
  }
  return {
    secret: next.secret?.trim() || (defaultSecret ??= randomBytes(MIN_SECRET_BYTES).toString("hex")),
    expiresInSec: parseDurationSec(expiresIn, "jwt.expiresIn"),
    sliding,
  };
}

export function configureJwt(next?: JwtOptions): void {
  options = resolveJwtOptions(next);
  service = undefined;
}

function jwtOptions(): ResolvedJwtOptions {
  return (options ??= resolveJwtOptions());
}

function useJwt(): JwtService {
  return (service ??= new JwtService());
}

// ===== JwtService =====
// ===== JwtService 类 =====
export type JwtClaims = { sub: string; [key: string]: unknown };

const JWT_REGISTERED_CLAIMS = new Set(["exp", "nbf", "iat", "jti"]);

export class JwtService {
  readonly #secretKey: Uint8Array;
  readonly #expiresInSec: number;
  readonly #sliding: number;

  constructor() {
    const { secret, expiresInSec, sliding } = jwtOptions();
    this.#secretKey = textEncoder.encode(secret);
    if (this.#secretKey.byteLength < MIN_SECRET_BYTES) log.warn(`JWT secret < ${MIN_SECRET_BYTES} bytes; HS256 should be at least 32 random bytes`);
    this.#expiresInSec = expiresInSec;
    this.#sliding = sliding;
  }

  async sign(claims: JwtClaims): Promise<string> {
    if (!claims.sub) useException("JWT claims.sub must not be empty");
    const { sub, ...rest } = claims;
    const token = signJWT(rest, this.#secretKey, {
      subject: sub,
      expiresIn: this.#expiresInSec,
    });
    const authorization = `Bearer ${token}`;
    const ctx = tryGetContext();
    ctx?.headers.set(AUTH_HEADER, authorization);
    // Outside HTTP there is no request to mirror the header onto
    // 在 HTTP 之外没有请求可供镜像该请求头
    ctx?.req?.headers.set("authorization", authorization);
    return token;
  }

  clear(): void {
    tryGetContext()?.headers.set(AUTH_HEADER, "");
  }

  async verify(): Promise<JwtClaims> {
    const bearer = extractBearer(getRequest().headers.get("authorization")) ?? useException("JWT token must not be empty", { status: 401 });
    const claims = await this.#verifyToken(bearer);
    if (this.#sliding > 0) await this.#slide(claims);
    return claims;
  }

  async #verifyToken(token: string): Promise<JwtClaims> {
    let payload: Record<string, unknown>;
    try {
      payload = verifyJWT(token, this.#secretKey);
    } catch (err) {
      if (err instanceof JwtExpiredError) useException("JWT token has expired", { status: 401 });
      if (err instanceof JwtError) useException(err.message, { status: 401 });
      useException("JWT token verification failed", { status: 401 });
    }
    if (!payload.sub) useException("JWT payload is missing sub", { status: 401 });
    return payload as JwtClaims;
  }

  async #slide(claims: JwtClaims): Promise<void> {
    const ctx = tryGetContext();
    if (!ctx || ctx.headers.has(AUTH_HEADER) || !shouldSlide(claims, this.#sliding)) return;
    const next: JwtClaims = { sub: claims.sub };
    for (const [key, value] of Object.entries(claims)) {
      if (key !== "sub" && !JWT_REGISTERED_CLAIMS.has(key)) next[key] = value;
    }
    await this.sign(next);
  }
}

function shouldSlide(claims: JwtClaims, threshold: number): boolean {
  const exp = (claims.exp as number | undefined) ?? 0;
  const iat = (claims.iat as number | undefined) ?? 0;
  if (!exp || !iat) return false;
  const remaining = exp - Math.floor(Date.now() / 1000);
  return remaining > 0 && remaining < (exp - iat) * threshold;
}

export function extractBearer(authorization: string | null): string | null {
  const trimmed = authorization?.trim();
  if (!trimmed || !/^Bearer/i.test(trimmed)) return null;
  return /^Bearer\s+(\S+)/i.exec(trimmed)?.[1] ?? useException("Authorization header must be Bearer <token>", { status: 401 });
}

/**
 * Verified claims cache: keyed only by the request's ctx identity and reused only when it matches the current signature header;
 *  never read the writable ctx.claims, to prevent downstream overwrites from granting unauthorized access to another user's session.
 *
 * 已校验 claims 缓存：仅以请求的 ctx 身份为键，且仅在签名请求头与当前值匹配时复用；
 * 绝不读取可写的 ctx.claims，以免下游覆盖导致越权访问其他用户的会话。
 */
const verifiedClaims = new WeakMap<Context, { token: string; claims: JwtClaims }>();

/** Cache verified claims under the current authorization header as the identity anchor; never write the writable ctx.claims */
function cacheVerifiedClaims(ctx: Context, claims: JwtClaims): void {
  const token = tryGetContext()?.req?.headers.get("authorization")?.trim() ?? "";
  verifiedClaims.set(ctx, { token, claims: Object.freeze({ ...claims }) });
}

// ===== Session =====
// ===== 会话 =====
/**
 * Get the current identity: reuse only claims cached at verification time; a changed signature header falls back to re-verification
 * 获取当前身份：仅复用校验时缓存的 claims；签名请求头变化时回退为重新校验
 */
async function currentClaims(): Promise<JwtClaims> {
  const store = tryGetContext();
  const ctx = store?.rpc;
  if (ctx) {
    const cached = verifiedClaims.get(ctx);
    const current = store?.req?.headers.get("authorization")?.trim();
    if (cached && current === cached.token && cached.claims.sub.length > 0 && (typeof cached.claims.exp !== "number" || Math.floor(Date.now() / 1000) < cached.claims.exp)) return cached.claims;
  }
  const claims = await useJwt().verify();
  if (ctx) cacheVerifiedClaims(ctx, claims);
  return claims;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const WRITE_LOCK_TTL = 1;
const WRITE_LOCK_RETRY_MS = 10;

export class SessionService {
  get #ttlSec(): number {
    return Math.floor(jwtOptions().expiresInSec);
  }
  get #sliding(): boolean {
    return jwtOptions().sliding > 0;
  }
  get #cache(): CacheStore<Record<string, unknown>> {
    return Cache;
  }

  async get(key: string): Promise<unknown> {
    const store = await this.#load();
    return Object.hasOwn(store, key) ? store[key] : undefined;
  }

  async set(key: string, value: unknown): Promise<this> {
    if (UNSAFE_KEYS.has(key)) useException(`Invalid session key: ${key}`);
    await this.#update((store) => {
      store[key] = value;
      return true;
    });
    return this;
  }

  async has(key: string): Promise<boolean> {
    return Object.hasOwn(await this.#load(), key);
  }

  async delete(key: string): Promise<boolean> {
    return this.#update((store) => Object.hasOwn(store, key) && delete store[key]);
  }

  async clear(): Promise<void> {
    await this.#locked(async (cache, key) => {
      await cache.delete(key);
    });
  }

  async toJSON(): Promise<Record<string, unknown>> {
    return await this.#load();
  }

  /**
   * Refresh the current user's session TTL without changing its data; works even when sliding renewal is disabled.
   * Omit `ttl` to use the JWT lifetime (`jwt.expiresInSec`).
   *
   * 刷新当前用户 session 的 TTL，不改变数据；即使关闭滑动续期也生效。
   * 省略 `ttl` 时使用 JWT 有效期（`jwt.expiresInSec`）。
   */
  async touch(ttl?: number): Promise<void> {
    if (ttl !== undefined && (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl < 0)) {
      useException(`Invalid session ttl: ${String(ttl)} (must be a non-negative finite number)`);
    }
    const { sub } = await currentClaims();
    await this.#cache.touch(`session_${sub}`, ttl ?? this.#ttlSec);
  }

  async #load(): Promise<Record<string, unknown>> {
    const { sub } = await currentClaims();
    const key = `session_${sub}`;
    const data = await this.#cache.get(key);
    if (data === undefined) return {};
    if (this.#sliding) await this.#cache.touch(key, this.#ttlSec);
    return data;
  }

  #update(change: (store: Record<string, unknown>) => boolean): Promise<boolean> {
    return this.#locked(async (cache, key) => {
      const store = (await cache.get(key)) ?? {};
      const changed = change(store);
      if (changed) await cache.set(key, store, this.#ttlSec);
      return changed;
    });
  }

  async #locked<T>(run: (cache: CacheStore<Record<string, unknown>>, key: string) => Promise<T>): Promise<T> {
    const { sub } = await currentClaims();
    const key = `session_${sub}`;
    const lock = `session-lock:${sub}`;
    const cache = this.#cache;
    const deadline = Date.now() + WRITE_LOCK_TTL * 1000;
    while (!(await cache.tryAcquireLock(lock, WRITE_LOCK_TTL))) {
      if (Date.now() > deadline) useException("Session is busy, please retry later", { status: 503 });
      await sleep(WRITE_LOCK_RETRY_MS);
    }
    const startedAt = Date.now();
    try {
      return await run(cache, key);
    } finally {
      if (Date.now() - startedAt < WRITE_LOCK_TTL * 1000) await cache.delete(lock);
    }
  }
}

// ===== Middleware =====
// ===== 中间件 =====
const sessionService = new SessionService();

export const authMiddleware: Middleware = async (ctx, next) => {
  ctx.session = sessionService;
  const jwt = useJwt();
  ctx.sign = (c) => jwt.sign(c);
  ctx.clear = () => jwt.clear();
  // Public requests usually carry no token: read the header first, only verify when non-empty to avoid redundant verify + Error construction.
  // tryGetContext?.req?. handles direct invocations outside a request context (legacy code swallows similar reads in try, claims are also undefined).
  //
  // 公开请求通常不携带 token：先读取请求头，仅在非空时才校验，避免重复校验与 Error 构造。
  // tryGetContext?.req?. 用于处理请求上下文之外的直接调用（旧代码在 try 中吞掉类似的读取，此时 claims 也为 undefined）。
  const authorization = tryGetContext()?.req?.headers.get("authorization");
  if (authorization?.trim()) {
    try {
      const claims = await jwt.verify();
      ctx.claims = claims;
      // Sliding renewal inside verify() rewrites the header; capture the final value as the identity anchor to avoid re-verification during the renewal window
      // verify() 内的滑动续期会重写请求头；捕获最终值作为身份锚点，避免在续期窗口内重复校验
      cacheVerifiedClaims(ctx, claims);
    } catch {}
  }
  return next();
};

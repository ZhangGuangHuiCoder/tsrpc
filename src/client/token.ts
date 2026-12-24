import { AUTH_HEADER, TOKEN_KEY } from "../shared/constants";
import { findHeader } from "./shared";

/**
 * Token storage: replaceable with any environment's implementation (mini program local storage, encrypted storage, etc.), sync or async. It stores the complete Authorization value
 * Token 存储：可替换为任意环境的实现（小程序本地存储、加密存储等），同步或异步均可。它保存完整的 Authorization 值
 */
export type TokenStorage = {
  get(): string | null | Promise<string | null>;
  set(token: string | null): void | Promise<void>;
};

/**
 * Synchronous token storage: the in-memory / localStorage implementations are synchronous and can be assigned to TokenStorage
 * 同步 token 存储：内存 / localStorage 实现是同步的，可直接赋值给 TokenStorage
 */
type SyncTokenStorage = {
  get(): string | null;
  set(token: string | null): void;
};

function memoryStore(): SyncTokenStorage {
  let current: string | null = null;
  return {
    get: () => current,
    set: (token) => {
      current = token;
    },
  };
}

function browserStore(key: string): SyncTokenStorage {
  return {
    get() {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(token) {
      try {
        if (token) localStorage.setItem(key, token);
        else localStorage.removeItem(key);
      } catch {
        // Silently ignore when write fails (e.g. private browsing mode)
        // 写入失败时静默忽略（例如隐私浏览模式）
      }
    },
  };
}

/**
 * Create a token store for the current environment: when `localStorage` exists, read/write by key (same key is naturally shared, matching browser semantics);
 * otherwise create a fresh in-memory store each time, so tokens are not shared between clients (e.g. clients representing different users during server-side rendering).
 * Passing different keys isolates tokens for different purposes (e.g. docs site token vs. tested API token) so they do not overwrite each other.
 *
 * 为当前环境创建 token 存储：存在 `localStorage` 时按 key 读写（同一个 key 天然共享，符合浏览器语义）；
 * 否则每次创建新的内存存储，使不同客户端之间不共享 token（例如服务端渲染时代表不同用户的客户端）。
 * 传入不同的 key 可以按用途隔离 token（例如文档站 token 与测试 API token），避免相互覆盖。
 */
export function createTokenStore(key = TOKEN_KEY): SyncTokenStorage {
  return typeof localStorage !== "undefined" ? browserStore(key) : memoryStore();
}

/**
 * Add the token when Authorization was not explicitly provided
 * 未显式提供 Authorization 时补上 token
 */
export function applyToken(headers: Record<string, string>, token: string | null): void {
  if (token && !findHeader(headers, "authorization")) headers.Authorization = token;
}

/**
 * Sync storage from the `Set-Authorization` response header (cookie-like): write when the header is present and non-empty, clear when present and empty, do nothing when absent
 * 从 `Set-Authorization` 响应头同步存储（类 cookie 行为）：请求头存在且非空时写入，存在且为空时清除，不存在时不做任何处理
 */
export function saveResponseToken(response: { headers: { get(name: string): string | null } }, storage: TokenStorage): void | Promise<void> {
  const value = response.headers.get(AUTH_HEADER);
  if (value != null) return storage.set(value.trim() || null);
}

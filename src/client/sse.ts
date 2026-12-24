import { useException } from "../shared/error";
import { argsToParams, createSseFramer, methodToUrl, parseJson, withInput, type ClientRuntime, type SseChannel, type SseChunk, type SseErrorEvent, type SseMessageEvent } from "./shared";
import { applyToken, saveResponseToken } from "./token";

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

/**
 * Upper bound on the reconnect interval in milliseconds: exponential backoff after failures, reset on a successful connection
 * 重连间隔的上限（毫秒）：失败后指数退避，连接成功后重置
 */
const MAX_RETRY_MS = 30_000;

/**
 * Whether this is a non-retryable failure (e.g. 204: `useException(msg, { noRetry: true })`)
 * 是否为不可重试的失败（例如 204：`useException(msg, { noRetry: true })`）
 */
function isNoRetry(err: unknown): boolean {
  return err instanceof Error && (err.cause as { noRetry?: boolean } | undefined)?.noRetry === true;
}

class SseChannelImpl implements SseChannel {
  // ① Initialized first during construction
  // ① 构造期间最先初始化
  readonly #ctrl = new AbortController();
  #state = CONNECTING;
  /**
   * Base reconnect interval specified (or defaulted) by the server's `retry:` field
   * 服务端 `retry:` 字段指定（或默认）的基础重连间隔
   */
  #retryMs = 3000;
  /**
   * Current backoff interval: doubles on consecutive failures, returns to the base after connecting
   * 当前退避间隔：连续失败时翻倍，连接成功后回到基础值
   */
  #backoffMs = 3000;
  /**
   * Whether this connection has received a server `error` event (used by the server to deliver a procedure error before closing the stream)
   * 本次连接是否收到过服务端 `error` 事件（服务端用于在关闭流之前传递过程错误）
   */
  #sawError = false;
  #lastEventId = "";
  readonly #runtime: ClientRuntime;
  readonly #url: string;
  #messageCb?: (event: SseMessageEvent) => void;
  #errorCb?: (event: SseErrorEvent) => void;
  #openCb?: () => void;

  // ② Constructor: save params and start the auto-reconnect main loop
  // ② 构造函数：保存参数并启动自动重连主循环
  constructor(runtime: ClientRuntime, url: string) {
    this.#runtime = runtime;
    this.#url = url;
    void this.#run();
  }

  /**
   * ③ Main loop: reconnect indefinitely until close() (aligned with EventSource)
   * ③ 主循环：一直重连直到 close()（与 EventSource 对齐）
   */
  async #run(): Promise<void> {
    while (!this.#ctrl.signal.aborted) {
      try {
        await this.#connect();
        return;
      } catch (err) {
        if (this.#ctrl.signal.aborted) return;
        const reason = err instanceof Error ? err.message : String(err);
        const fatal = isNoRetry(err);
        this.#state = fatal ? CLOSED : CONNECTING;
        this.#errorCb?.({ type: "error", reason, readyState: this.#state });
        if (fatal || this.#ctrl.signal.aborted) return;
        await this.#wait(this.#backoffMs);
        this.#backoffMs = Math.min(this.#backoffMs * 2, MAX_RETRY_MS);
      }
    }
  }

  /**
   * ④ Single connection: establish the SSE connection and continuously read and dispatch messages
   * ④ 单次连接：建立 SSE 连接并持续读取、分发消息
   */
  async #connect(): Promise<void> {
    const headers = { ...this.#runtime.headers };
    applyToken(headers, await this.#runtime.storage.get());
    headers.accept = "text/event-stream";
    if (this.#lastEventId) headers["Last-Event-ID"] = this.#lastEventId;

    // SSE streams are long-lived — don't apply an overall timeout
    // SSE 流是长连接——不要应用整体超时
    const res = await this.#runtime.streamFetch(this.#url, {
      method: "GET",
      headers,
      signal: this.#ctrl.signal,
    });
    await saveResponseToken(res, this.#runtime.storage);
    if (res.status === 204) useException("HTTP 204", { noRetry: true });
    if (res.status !== 200 || !res.body) {
      const message = (await res.text().catch(() => "")) || `HTTP ${res.status}`;
      // Same as EventSource: 4xx (except timeout/rate-limit) means the request itself is broken — reconnecting will just fail again, so give up. 5xx and network errors are retryable.
      // 与 EventSource 相同：4xx（超时/限流除外）意味着请求本身有问题——重连只会再次失败，因此放弃。5xx 与网络错误可以重试。
      const fatal = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      useException(message, fatal ? { noRetry: true } : undefined);
    }
    const mime = res.headers.get("content-type") ?? "";
    if (!/^text\/event-stream(?:;|$)/i.test(mime)) {
      useException(`Content-Type is not text/event-stream: ${mime || "(none)"}`, {
        noRetry: true,
      });
    }

    const signal = this.#ctrl.signal;
    const reader = res.body.getReader();
    const cancel = (): void => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      if (signal.aborted) return;
      this.#state = OPEN;
      this.#backoffMs = this.#retryMs;
      this.#sawError = false;
      this.#openCb?.();

      const framer = createSseFramer();
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        const events = done ? framer.end() : framer.push(value);
        for (const event of events) {
          if (signal.aborted) return;
          this.#dispatch(event);
        }
        if (done) break;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
      reader.releaseLock();
    }
    // Server sent an error event before closing — the procedure itself failed, reconnecting would only repeat the same error
    // 服务端在关闭前发送了 error 事件——过程本身已失败，重连只会重复同样的错误
    if (this.#sawError) useException("Server returned an error event", { noRetry: true });
    useException("Connection closed"); // Stream ended → treat as failed to trigger reconnect (EventSource semantics)
    // 流结束 → 视为失败以触发重连（EventSource 语义）
  }

  /**
   * ⑤ Parse a single SSE block and dispatch it to the user's message callback
   * ⑤ 解析单个 SSE 块并分发给用户的消息回调
   */
  #dispatch(chunk: SseChunk): void {
    if (chunk.id !== undefined) this.#lastEventId = chunk.id.replace(/\u0000/g, "");
    if (chunk.retry !== undefined) {
      this.#retryMs = chunk.retry;
      this.#backoffMs = chunk.retry;
    }
    if (chunk.data === undefined) return;
    // A valid JSON `null` should stay null; only fall back to raw text when parsing fails (undefined)
    // 合法的 JSON `null` 应保持为 null；仅在解析失败（undefined）时回退为原始文本
    const parsed = parseJson(chunk.data);
    const data = parsed === undefined ? chunk.data : parsed;
    if (chunk.event === "error") this.#sawError = true;
    this.#messageCb?.({
      type: chunk.event ?? "message",
      data,
      lastEventId: this.#lastEventId,
    });
  }

  /**
   * ⑥ Wait for the reconnect interval (returns immediately on close() to exit)
   * ⑥ 等待重连间隔（close() 时立即返回以便退出）
   */
  #wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      // Both paths must clear the timer and remove the listener. With `once` alone, the listener from a normal timeout would stay attached
      // to the same signal; reconnects are common, and frequently disconnected connections would accumulate stale listeners.
      //
      // 两条路径都必须清除定时器并移除监听器。只用 `once` 的话，正常超时触发的监听器会继续挂在
      // 同一个 signal 上；重连很常见，频繁断开的连接会不断堆积失效监听器。
      const done = (): void => {
        clearTimeout(timer);
        this.#ctrl.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.#ctrl.signal.addEventListener("abort", done, { once: true });
    });
  }

  // ⑦ Public API: event registration and connection control (called by consumers at any time)
  // ⑦ 公共 API：事件注册与连接控制（消费方可在任意时刻调用）
  get signal(): AbortSignal {
    return this.#ctrl.signal;
  }

  get readyState(): number {
    return this.#state;
  }

  onopen(cb: () => void): SseChannel {
    this.#openCb = cb;
    return this;
  }

  onmessage(cb: (event: SseMessageEvent) => void): SseChannel {
    this.#messageCb = cb;
    return this;
  }

  onerror(cb: (event: SseErrorEvent) => void): SseChannel {
    this.#errorCb = cb;
    return this;
  }

  close(): void {
    this.#state = CLOSED;
    this.#ctrl.abort();
  }
}

export function callSse(runtime: ClientRuntime, method: string, args: unknown[]): SseChannel {
  return new SseChannelImpl(runtime, withInput(methodToUrl(runtime.url, method), argsToParams(args)));
}

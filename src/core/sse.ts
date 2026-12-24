import { errMessage, log } from "../shared";

/**
 * SSE event payload
 * SSE 事件负载
 */
export type SseEvent = {
  /**
   * Event name (matches `addEventListener(name, ...)` on the client)
   * 事件名（与客户端的 `addEventListener(name, ...)` 对应）
   */
  event?: string;
  /**
   * Data; objects are JSON-serialized, strings are sent as-is
   * 数据；对象会被序列化为 JSON，字符串原样发送
   */
  data: unknown;
  /**
   * Event id (for resuming after reconnect)
   * 事件 id（用于重连后续传）
   */
  id?: string;
  /**
   * Reconnect retry delay in milliseconds
   * 重连重试延迟（毫秒）
   */
  retry?: number;
};

/**
 * Serialize an event to SSE protocol text
 * 将事件序列化为 SSE 协议文本
 */
function formatSseEvent(payload: SseEvent): string {
  /**
   * SSE text frame under construction
   * 正在构建的 SSE 文本帧
   */
  let chunk = "";
  // Field values must not contain newlines: SSE splits on \r / \n / \r\n, embedded newlines would inject extra fields or events
  // 字段值不得包含换行：SSE 以 \r / \n / \r\n 分隔，内嵌换行会注入额外字段或事件
  if (payload.id != null) chunk += `id: ${oneLine(String(payload.id))}\n`;
  if (payload.event != null) chunk += `event: ${oneLine(String(payload.event))}\n`;
  if (payload.retry != null && Number.isFinite(payload.retry)) chunk += `retry: ${Math.trunc(payload.retry)}\n`;

  /**
   * Normalized data line text (strings as-is, everything else JSON)
   * 规范化后的 data 行文本（字符串原样，其余为 JSON）
   */
  // JSON.stringify returns undefined for undefined / functions / Symbols; treat as empty data
  // JSON.stringify 对 undefined / 函数 / Symbol 返回 undefined；视为空数据
  const data = typeof payload.data === "string" ? payload.data : (JSON.stringify(payload.data) ?? "");
  // Multi-line data is prefixed line by line (\r and \r\n are also line terminators)
  // 多行数据逐行加前缀（\r 与 \r\n 同样是行结束符）
  for (const line of data.split(/\r\n|\r|\n/)) {
    chunk += `data: ${line}\n`;
  }
  return `${chunk}\n`;
}

/**
 * Fold newlines in a value into spaces to keep it on a single line
 * 将值中的换行折叠为空格，使其保持在同一行
 */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

/**
 * Heartbeat comment line, ignored by the client but keeps the connection alive
 * 心跳注释行，客户端会忽略，但可保持连接存活
 */
function sseComment(comment: string): string {
  return `: ${oneLine(comment)}\n\n`;
}

/**
 * Maximum number of pending events when the client is not reading: exceeding it is treated as a disconnect, avoiding unbounded memory growth
 * 客户端未读取时允许的最大待处理事件数：超出即视为断连，避免内存无限增长
 */
const MAX_PENDING_EVENTS = 1000;

/**
 * A manually driven SSE channel: create and return it from a controller, push events with `send`/`sendEvent`, and end the stream with `close`.
 * When the channel ends (business `close()` or client disconnect), `onClose` fires to clean up timers/subscriptions so each disconnected connection does not leak resources.
 *
 * 手动驱动的 SSE 通道：在控制器中创建并返回，用 `send`/`sendEvent` 推送事件，用 `close` 结束流。
 * 通道结束时（业务调用 `close()` 或客户端断开），`onClose` 触发以清理定时器 / 订阅，避免每条断开的连接泄漏资源。
 *
 * @example
 * ```ts
 * const sse = useChannel();
 * const timer = setInterval(() => sse.send({ now: Date.now() }), 1000);
 * sse.onClose(() => clearInterval(timer));
 * return sse;
 * ```
 */
export class SseSubject {
  /**
   * Encode SSE text into bytes
   * 将 SSE 文本编码为字节
   */
  static readonly #encoder = new TextEncoder();

  /**
   * The enqueue/close entry point of the underlying ReadableStream
   * 底层 ReadableStream 的入队与关闭入口
   */
  #controller!: ReadableStreamDefaultController<Uint8Array>;
  /**
   * The SSE byte stream exposed to callers
   * 暴露给调用方的 SSE 字节流
   */
  readonly #stream: ReadableStream<Uint8Array>;
  /**
   * Whether the channel has ended, preventing writes to a closed stream
   * 通道是否已结束，用于防止向已关闭的流写入
   */
  #closed = false;
  /**
   * End callbacks: cleared after running (callbacks often hold timers and other resources)
   * 结束回调：执行后清空（回调通常持有定时器等资源）
   */
  readonly #closeCallbacks: Array<() => void> = [];

  /**
   * Create a writable SSE ReadableStream
   * 创建可写的 SSE ReadableStream
   */
  constructor() {
    this.#stream = new ReadableStream<Uint8Array>({
      /**
       * Save the DefaultController for later enqueue calls
       * 保存 DefaultController 供后续入队调用
       */
      start: (controller) => {
        this.#controller = controller;
      },
      /**
       * When the client disconnects, the runtime cancels the stream: this shares the same cleanup path as an explicit business close
       * 客户端断开时运行时会取消该流：与显式业务关闭共用同一套清理路径
       */
      cancel: () => {
        this.close();
      },
    });
  }

  /**
   * Whether the channel has ended (business closed it, or the client disconnected)
   * 通道是否已结束（业务关闭或客户端断开）
   */
  get closed(): boolean {
    return this.#closed;
  }

  /**
   * Register an end callback (fires once on business `close()` or client disconnect), used to stop timers / cancel subscriptions.
   * If the channel has already ended, the callback runs immediately.
   *
   * 注册结束回调（业务 `close()` 或客户端断开时触发一次），用于停止定时器 / 取消订阅。
   * 若通道已结束，回调立即执行。
   */
  onClose(callback: () => void): this {
    if (this.#closed) callback();
    else this.#closeCallbacks.push(callback);
    return this;
  }

  /**
   * Write a piece of SSE text to the stream; silently return if closed
   * 向流写入一段 SSE 文本；已关闭时静默返回
   */
  #write(text: string): void {
    if (this.#closed) return;
    // Default queue watermark is 1: more negative desiredSize means more backlog; treat as disconnect if client stops reading
    // 默认队列水位为 1：desiredSize 越负表示积压越多；客户端停止读取时视为断连
    if ((this.#controller.desiredSize ?? 0) <= -MAX_PENDING_EVENTS) {
      this.close();
      return;
    }
    try {
      this.#controller.enqueue(SseSubject.#encoder.encode(text));
    } catch {
      // Write failure means the stream was cancelled or errored; treat as ended so business code gets notified
      // 写入失败意味着流已被取消或出错；视为已结束，以便通知业务代码
      this.close();
    }
  }

  /**
   * Push an event (data is serialized automatically)
   * 推送一个事件（数据自动序列化）
   */
  send(data: unknown, opts?: Omit<SseEvent, "data">): void {
    if (!this.#closed) this.#write(formatSseEvent({ data, ...opts }));
  }

  /**
   * Push a structured event
   * 推送一个结构化事件
   */
  sendEvent(payload: SseEvent): void {
    if (!this.#closed) this.#write(formatSseEvent(payload));
  }

  /**
   * Send a comment to keep the connection alive
   * 发送注释以保持连接存活
   */
  comment(text: string): void {
    this.#write(sseComment(text));
  }

  /**
   * End the SSE stream: run end callbacks and close the underlying stream; idempotent
   * 结束 SSE 流：执行结束回调并关闭底层流；可重复调用
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    // Splice out and clear: callbacks run only once, and re-entry from close() inside a callback is safe
    // 取出并清空：回调只执行一次，回调内部再次调用 close() 也是安全的
    for (const callback of this.#closeCallbacks.splice(0)) {
      try {
        callback();
      } catch (err) {
        log.error(`SSE onClose callback failed: ${errMessage(err)}`);
      }
    }
    try {
      this.#controller.close();
    } catch {
      // Stream already cancelled or closed — ignore
      // 流已被取消或关闭 —— 忽略
    }
  }

  /**
   * The readable stream consumed by the HTTP response
   * 被 HTTP 响应消费的可读流
   */
  get readable(): ReadableStream<Uint8Array> {
    return this.#stream;
  }
}

/**
 * Convenience constructor for an SseSubject
 * SseSubject 的便捷构造函数
 */
export function useChannel(): SseSubject {
  return new SseSubject();
}

/**
 * SSE response headers: disable buffering and caching, keep the connection alive
 * SSE 响应头：关闭缓冲与缓存，保持连接存活
 */
const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  connection: "keep-alive",
  "x-accel-buffering": "no",
} as const;

/**
 * Wrap an SSE data source (SseSubject or ReadableStream) as an HTTP response.
 * 将 SSE 数据源（SseSubject 或 ReadableStream）包装为 HTTP 响应
 */
export function toSseResponse(source: SseSubject | ReadableStream<Uint8Array>): Response {
  const stream = source instanceof SseSubject ? source.readable : source;
  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}

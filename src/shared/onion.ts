/**
 * Onion composition (aligned with koa-compose): shared by HTTP and RPC middleware
 * 洋葱组合（对齐 koa-compose）：供 HTTP 与 RPC 中间件共用
 */

/**
 * Onion middleware: `next` enters the next layer; the return value is the downstream result
 * 洋葱中间件：`next` 进入下一层；返回值即下游结果
 */
type OnionMiddleware<C, R> = (ctx: C, next: () => Promise<R>) => unknown;

/**
 * Invoke middleware in order, running `terminal` at the end. `next()` may be called only once per layer,
 * otherwise downstream middleware and the terminal run more than once. Synchronous throws become rejected Promises.
 *
 * 按顺序调用中间件，最后执行 `terminal`。每层的 `next()` 只能调用一次，
 * 否则下游中间件与 terminal 会被执行多次。同步抛出的异常会转成 rejected Promise。
 */
export function runOnion<C, R>(middleware: readonly OnionMiddleware<C, R>[], ctx: C, terminal: () => R | Promise<R>): Promise<R> {
  let called = -1;
  const dispatch = (i: number): Promise<R> => {
    if (i <= called) return Promise.reject(new Error("next() called multiple times"));
    called = i;
    const current = middleware[i];
    try {
      return Promise.resolve(current ? (current(ctx, () => dispatch(i + 1)) as R) : terminal());
    } catch (err) {
      return Promise.reject(err);
    }
  };
  return dispatch(0);
}

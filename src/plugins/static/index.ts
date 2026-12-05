import type { Plugin } from "../../app";
import { StaticService, type StaticDir, type StaticOptions } from "./service";

export type { StaticOptions } from "./service";

/**
 * Normalize into a list of directory entries: a string root means a single directory written directly, otherwise treat it as a directory map; entries without a root are skipped
 * 归一化为目录条目列表：root 为字符串表示直接写入单个目录，否则视为目录映射；没有 root 的条目会被跳过
 */
export function staticEntries(options: StaticOptions = {}): StaticDir[] {
  const list = typeof (options as Partial<StaticDir>).root === "string" ? [options as StaticDir] : Object.values(options as Record<string, StaticDir>);
  return list.filter((dir) => Boolean(dir?.root));
}

/**
 * Static asset plugin (registered via `bootstrap({ static })`): acts as tail middleware claiming requests outside RPC, passing to the next tail middleware when no file matches.
 * A single directory is written directly as `static: { root, prefix }`; multiple directories are flattened under static: keys are arbitrary, each entry has its own prefix / root and behavior options, and entries claim requests in declaration order.
 *
 * 静态资源插件（通过 `bootstrap({ static })` 注册）：作为尾部中间件拦截 RPC 之外的请求，没有匹配到文件时交给下一个尾部中间件处理。
 * 单个目录直接写作 `static: { root, prefix }`；多个目录则展平在 static 之下：键名任意，每一项都有自己的 prefix / root 和行为选项，并按声明顺序依次认领请求。
 */
export function staticFiles(options: StaticOptions = {}): Plugin {
  const entries = staticEntries(options);
  if (!entries.length) return { name: "static" };
  const services = entries.map((dir) => new StaticService({ ...dir, prefix: dir.prefix || "/static" }));
  return {
    name: "static",
    tail: async (ctx, next) => {
      for (const service of services) {
        const res = await service.serve(ctx.req, ctx.url);
        if (res) {
          ctx.res = res;
          return;
        }
      }
      await next();
    },
  };
}

/**
 * Static asset service: stats the disk on every request (no preloading or cache state, so added / modified files take effect immediately),
 * with nginx-style mtime+size ETag, 304 negotiation, single-range Range, streaming output, and optional gzip.
 *
 * 静态资源服务：每次请求都 stat 磁盘（不做预加载，也不保留缓存状态，因此新增 / 修改的文件立即生效），
 * 提供 nginx 风格的 mtime+size ETag、304 协商、单区间 Range、流式输出以及可选的 gzip。
 */
import { createReadStream, type Stats } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, posix, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";

import { normalizePath, useHome } from "../../shared";

/**
 * A single hosted directory: disk root + URL prefix + behavior options
 * 单个托管目录：磁盘根目录 + URL 前缀 + 行为选项
 */
export type StaticDir = {
  /**
   * Disk root directory; a relative path is resolved against the application root (`useHome()`), and absolute paths are also accepted
   * 磁盘根目录；相对路径基于应用根目录（`useHome()`）解析，也接受绝对路径
   */
  root: string;
  /**
   * URL prefix, default /static
   * URL 前缀，默认为 /static
   */
  prefix?: string;
  /**
   * Cache switch, default `true`; when `false`, respond with `Cache-Control: no-store`, no ETag / Last-Modified, and no 304 negotiation (full content is returned every time); `maxAge` and `cacheControl` are ignored
   * 缓存开关，默认为 `true`；为 `false` 时响应使用 `Cache-Control: no-store`，不返回 ETag / Last-Modified，也不做 304 协商（每次都返回完整内容）；`maxAge` 与 `cacheControl` 被忽略
   */
  cache?: boolean;
  /**
   * Cache duration in seconds, written as Cache-Control: public, max-age; 0 means no-cache
   * 缓存时长（秒），写作 Cache-Control: public, max-age；0 表示 no-cache
   */
  maxAge?: number;
  /**
   * Fully override the Cache-Control header
   * 完全覆盖 Cache-Control 响应头
   */
  cacheControl?: string;
  /**
   * Stream-gzip large files of compressible types; Accept-Encoding is not checked (clients in common use all support gzip)
   * 对可压缩类型的大文件做流式 gzip；不检查 Accept-Encoding（常用客户端均支持 gzip）
   */
  gzip?: boolean;
  /**
   * SPA mode: a missed GET falls back to index.html under the prefix for the front-end router to handle; no fallback by default
   * SPA 模式：GET 未命中时回退到前缀下的 index.html，交由前端路由处理；默认不回退
   */
  spa?: boolean;
};

/**
 * Static asset plugin configuration: a single directory written directly (with `root`), or a flattened directory map (keys are arbitrary)
 * 静态资源插件配置：直接写入单个目录（带 `root`），或展平后的目录映射（键名任意）
 */
export type StaticOptions = Partial<StaticDir> | Record<string, StaticDir>;

/**
 * Check whether `target` lies within `root`, blocking `..` traversal and absolute-path escapes
 * 检查 `target` 是否位于 `root` 之内，阻止 `..` 穿越与绝对路径逃逸
 */
function insideRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  // Only `..` itself or a path starting with `../` is out of bounds; a name like `..foo` that merely starts with `..` is a legal sub-path
  // 只有 `..` 本身或以 `../` 开头的路径才越界；像 `..foo` 这样仅以 `..` 开头的名称是合法的子路径
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}

/**
 * A resolved file on disk
 * 磁盘上已解析出的文件
 */
type Found = { path: string; stat: Stats };

/**
 * Files smaller than this are not worth compressing
 * 小于该尺寸的文件不值得压缩
 */
const MIN_GZIP_BYTES = 1024;

/**
 * Static asset service: one directory + one prefix
 * 静态资源服务：一个目录 + 一个前缀
 */
export class StaticService {
  readonly #dir: StaticDir;
  /**
   * Normalized prefix ending with / (the root prefix is '/')
   * 归一化后以 / 结尾的前缀（根前缀为 '/'）
   */
  readonly #prefix: string;
  /**
   * Real path of the root directory (compare after resolving symlinks; otherwise, when root itself is a link, its internal paths would be judged out of bounds); resolved on the first request, falling back to the original value if resolution fails
   * 根目录的真实路径（解析符号链接后再比较；否则当 root 本身是链接时，其内部路径会被判定为越界）；首次请求时解析，失败则回退到原值
   */
  #root?: Promise<string>;

  constructor(dir: StaticDir) {
    this.#dir = dir;
    const prefix = normalizePath(dir.prefix);
    this.#prefix = prefix === "/" ? "/" : `${prefix}/`;
  }

  /**
   * Find the disk file for the relative path after the prefix: return only a regular file that still lies within the root after symlink resolution; dotfiles (any segment starting with `.`), out-of-bounds paths, missing paths, and directories all count as a miss
   * 查找前缀之后相对路径对应的磁盘文件：只返回符号链接解析后仍位于根目录内的普通文件；隐藏文件（任意路径段以 `.` 开头）、越界路径、不存在的路径以及目录都算未命中
   */
  async #find(name: string): Promise<{ path: string; stat: Stats } | null> {
    if (name.split("/").some((part) => part.startsWith("."))) return null;
    const { root } = this.#dir;
    const base = isAbsolute(root) ? resolve(root) : useHome(root);
    const realBase = await (this.#root ??= realpath(base).catch(() => base));
    try {
      const real = await realpath(resolve(realBase, name));
      if (!insideRoot(realBase, real)) return null;
      const st = await stat(real);
      return st.isFile() ? { path: real, stat: st } : null;
    } catch {
      return null;
    }
  }

  /**
   * Respond to GET / HEAD requests matching this service's prefix; return null on a miss so the next tail middleware can handle it
   * 响应匹配本服务前缀的 GET / HEAD 请求；未命中时返回 null，交由下一个尾部中间件处理
   */
  async serve(req: Request, { pathname }: URL): Promise<Response | null> {
    if (req.method !== "GET" && req.method !== "HEAD") return null;
    if (!pathname.startsWith(this.#prefix)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null; // Invalid percent-encoding is treated as a miss
      // 非法的百分号编码视为未命中
    }
    // Normalize `.` / `..` before the prefix check so a traversal cannot escape the hosted prefix
    // 在前缀检查之前归一化 `.` / `..`，避免穿越逃出托管前缀
    const filename = normalizePath(posix.normalize(decoded));
    // Normalization drops the trailing `/`, so a directory URL (e.g. /static/) becomes the prefix itself and passes through
    // 归一化会去掉末尾的 `/`，因此目录 URL（例如 /static/）会变成前缀本身并被放行
    if (!filename.startsWith(this.#prefix) && filename !== this.#prefix.slice(0, -1)) return null;

    // SPA fallback: an unmatched path (including directories and `/`) falls back to index.html
    // SPA 回退：未匹配的路径（包括目录和 `/`）回退到 index.html
    const found = (await this.#find(filename.slice(this.#prefix.length))) ?? (this.#dir.spa ? await this.#find("index.html") : null);
    return found ? this.#respond(req, found) : null;
  }

  /**
   * Build the response for a resolved file: cache headers, 304 negotiation, single-range support, and optional gzip
   * 为已解析出的文件构造响应：缓存响应头、304 协商、单区间支持以及可选的 gzip
   */
  #respond(req: Request, { path, stat: st }: Found): Response {
    const { cache = true, maxAge = 0, cacheControl, gzip: gzipOn = false } = this.#dir;
    const mtimeMs = Math.floor(st.mtimeMs);
    const etag = etagOf(mtimeMs, st.size);
    const headers = new Headers();

    if (cache) {
      headers.set("Cache-Control", cacheControl ?? (maxAge > 0 ? `public, max-age=${maxAge}` : "no-cache"));
      headers.set("Last-Modified", new Date(mtimeMs).toUTCString());
      headers.set("ETag", etag);
      // Negotiated cache hit: a 304 carries no body
      // 协商命中缓存：304 响应不带响应体
      if (isFresh(req, etag, mtimeMs)) return new Response(null, { status: 304, headers });
    } else {
      headers.set("Cache-Control", "no-store");
    }

    const type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
    headers.set("Content-Type", type);

    // Compress large compressible files on the fly (length unknown, so no Content-Length); HEAD and GET share the same headers
    // 实时压缩较大的可压缩文件（长度未知，因此不设置 Content-Length）；HEAD 与 GET 共用同一套响应头
    const gzip = gzipOn && st.size > MIN_GZIP_BYTES && COMPRESSIBLE.test(type);
    let range: { start: number; end: number } | undefined;
    let status = 200;

    if (gzip) {
      headers.set("Content-Encoding", "gzip");
    } else {
      headers.set("Content-Length", String(st.size));
      headers.set("Accept-Ranges", "bytes");
      // Range: a single range only; multi-range is ignored and the whole file is returned (gzip offsets are meaningless to the client)
      // Range：只支持单区间；多区间会被忽略并返回整个文件（gzip 下的偏移对客户端没有意义）
      const parsed = parseRange(req.headers.get("range"), st.size);
      if (parsed === "unsatisfiable")
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${st.size}` },
        });
      if (parsed && (!cache || isRangeFresh(req, etag, mtimeMs))) {
        range = parsed;
        status = 206;
        headers.set("Content-Range", `bytes ${parsed.start}-${parsed.end}/${st.size}`);
        headers.set("Content-Length", String(parsed.end - parsed.start + 1));
      }
    }

    if (req.method === "HEAD") return new Response(null, { status, headers });
    // Stream straight from disk: the file never enters memory
    // 直接从磁盘流式读取：文件不会进入内存
    const source = createReadStream(path, range);
    return new Response(Readable.toWeb(gzip ? source.pipe(createGzip()) : source) as ReadableStream, { status, headers });
  }
}

/**
 * Extension (lowercase) → Content-Type: only browser-recognizable formats are kept, text types carry charset=utf-8; unknown extensions fall back to octet-stream (browsers treat it as a download)
 * 扩展名（小写）→ Content-Type：只保留浏览器可识别的格式，文本类型带 charset=utf-8；未知扩展名回退为 octet-stream（浏览器会当作下载处理）
 */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "text/xml; charset=utf-8",
  ".pdf": "application/pdf",
  ".wasm": "application/wasm",

  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",

  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",

  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/**
 * nginx-style ETag: mtime seconds + file size in hex, with no disk read or hashing
 * nginx 风格的 ETag：mtime 秒数 + 文件大小的十六进制，无需读取磁盘或计算哈希
 */
function etagOf(mtimeMs: number, size: number): string {
  return `"${Math.floor(mtimeMs / 1000).toString(16)}-${size.toString(16)}"`;
}

/**
 * Compressible types: text and structured text such as JSON / JS / XML / SVG; already-compressed binaries are not compressed again
 * 可压缩类型：文本以及 JSON / JS / XML / SVG 等结构化文本；已压缩的二进制不再重复压缩
 */
const COMPRESSIBLE = /text\/|json|javascript|xml|svg/;

/**
 * Parse `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`: return null for no header / multiple ranges / invalid syntax (respond with the whole file, 200); return 'unsatisfiable' (416) when the range lies outside the file
 * 解析 `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`：无请求头 / 多区间 / 语法非法时返回 null（响应整个文件，200）；区间超出文件范围时返回 'unsatisfiable'（416）
 */
function parseRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!header || size === 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  let start: number;
  let end: number;
  if (match[1] === "") {
    // Suffix range: the last n bytes
    // 后缀区间：最后 n 个字节
    const suffix = Number(match[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  return start >= size || start > end ? "unsatisfiable" : { start, end };
}

/**
 * If-Range: when a validator is present, return a range only if it matches the current ETag / Last-Modified, otherwise return the whole file
 * If-Range：存在校验器时，只有与当前 ETag / Last-Modified 匹配才返回区间，否则返回整个文件
 */
function isRangeFresh(req: Request, etag: string, mtimeMs: number): boolean {
  const ifRange = req.headers.get("if-range");
  if (!ifRange) return true;
  if (ifRange.startsWith('"') || ifRange.startsWith("W/")) return ifRange === etag;
  const since = Date.parse(ifRange);
  return !Number.isNaN(since) && Math.floor(mtimeMs / 1000) === Math.floor(since / 1000);
}

/**
 * Conditional cache check: If-None-Match takes priority (W/ weak validators and multiple values are recognized), otherwise If-Modified-Since is used
 * 条件缓存检查：优先使用 If-None-Match（可识别 W/ 弱校验器与多个取值），否则使用 If-Modified-Since
 */
function isFresh(req: Request, etag: string, mtimeMs: number): boolean {
  const inm = req.headers.get("if-none-match");
  if (inm) {
    return inm
      .split(",")
      .map((tag) => tag.trim().replace(/^W\//, ""))
      .some((tag) => tag === "*" || tag === etag);
  }
  const ims = req.headers.get("if-modified-since");
  if (!ims) return false;
  const since = Date.parse(ims);
  // Last-Modified has one-second resolution, so compare at second granularity: otherwise a file
  // whose mtime carries milliseconds would never match and every request would resend the body.
  //
  // Last-Modified 的精度只有一秒，因此按秒比较：否则携带毫秒的 mtime 永远无法匹配，每次请求都会重发响应体。
  return !Number.isNaN(since) && Math.floor(mtimeMs / 1000) <= Math.floor(since / 1000);
}

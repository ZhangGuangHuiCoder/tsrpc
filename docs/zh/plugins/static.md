---
description: URL 前缀、选项、多目录、匹配规则、缓存与传输、安全、SPA 回退。
---

# 静态资源

- `static` 把磁盘目录挂到 URL 前缀下，用于托管图片、前端构建产物等。

```ts
await bootstrap({ controllers, static: { root: "public" } });
```

- `public/logo.png` → `/static/logo.png`。

## 配置

| 选项           | 类型    | 默认值    | 行为                                                               |
| -------------- | ------- | --------- | ------------------------------------------------------------------ |
| `root`         | string  | 无        | 磁盘目录；不设置则整项跳过，相对路径基于应用根目录                 |
| `prefix`       | string  | `/static` | URL 前缀                                                           |
| `cache`        | boolean | `true`    | `false` 时返回 `no-store`，不返回 ETag / Last-Modified，也不做 304 |
| `maxAge`       | number  | `0`       | `max-age` 秒数，0 表示 `no-cache`                                  |
| `cacheControl` | string  | 无        | 完全覆盖 `Cache-Control`                                           |
| `gzip`         | boolean | `false`   | 对可压缩的大文件实时 gzip                                          |
| `spa`          | boolean | `false`   | 未命中的 GET 回退到 `index.html`                                   |

## 多目录

- 目录映射中每项有独立的 `prefix` 与选项，按声明顺序接管请求。

```ts
await bootstrap({
  controllers,
  static: {
    default: { root: "public", prefix: "/", maxAge: 60 },
    assets: { root: "dist/assets", prefix: "/assets", maxAge: 365 * 24 * 60 * 60 },
  },
});
```

```ts
await bootstrap({ controllers, static: { root: "dist/web", prefix: "/", spa: true } });
```

## 匹配规则

- 只处理 `GET` 与 `HEAD`。

1. RPC 端点下的路径交给 RPC。
2. 命中某个 `prefix` 且磁盘存在文件时返回；开启 `spa` 后未命中回退 `index.html`。
3. 其余交给 `plugins[].tail`，无人接管则 404。

- 未命中不算错误，会继续交给下一步。

## 缓存与传输

- 文件修改立即生效，无需重启。
- 支持 ETag / Last-Modified 协商缓存，命中返回 304。
- 支持单区间 `Range`，用于音视频拖动与断点续传。
- 大文件以流式下载；可选的 gzip 压缩。

## 安全

- 拒绝 `..`、编码后的穿越，以及指向 `root` 之外的符号链接。
- 任意路径段以 `.` 开头的文件不会返回。
- 不处理写方法；`root` 下的所有内容都是公开的，不要放密钥或数据库文件。

## 下一步

- [自定义插件](./custom.md)：HTTP 中间件、tail 与生命周期钩子
- [文件上传与限制](../guide/upload.md)：multipart 上传与请求体大小限制

---
description: URL prefixes, options, multiple directories, matching, caching and transfer, security, SPA fallback.
---

# Static Assets

- `static` serves a disk directory under a URL prefix (images, front-end builds, similar files).

```ts
await bootstrap({ controllers, static: { root: "public" } });
```

- `public/logo.png` → `/static/logo.png`.

## Options

| Option         | Type    | Default   | Behavior                                                                                     |
| -------------- | ------- | --------- | -------------------------------------------------------------------------------------------- |
| `root`         | string  | none      | Disk directory; the entry is skipped when unset. Relative paths resolve against the app root |
| `prefix`       | string  | `/static` | URL prefix                                                                                   |
| `cache`        | boolean | `true`    | `false` sends `no-store`, drops ETag / Last-Modified and skips 304                           |
| `maxAge`       | number  | `0`       | `max-age` in seconds; 0 means `no-cache`                                                     |
| `cacheControl` | string  | none      | Fully overrides `Cache-Control`                                                              |
| `gzip`         | boolean | `false`   | gzip large compressible files on the fly                                                     |
| `spa`          | boolean | `false`   | Unmatched GET falls back to `index.html`                                                     |

## Multiple Directories

- A directory map gives each entry its own `prefix` and options; entries claim requests in declaration order.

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

## Matching

- Only `GET` and `HEAD` are handled.

1. Paths under the RPC endpoint go to RPC.
2. A path under a `prefix` with an existing file is served; with `spa`, a miss falls back to `index.html`.
3. Everything else goes to `plugins[].tail`, then 404 when unclaimed.

- A miss is not an error; it hands over to the next step.

## Caching and Transfer

- File changes take effect without a restart.
- ETag / Last-Modified negotiation, with 304 on a hit.
- Single `Range` support for media seeking and download resumption.
- Large files stream to the client; gzip is optional.

## Security

- Rejects `..`, encoded traversal, and symlinks pointing outside `root`.
- Files with any path segment starting with `.` are never served.
- Write methods are not handled; everything under `root` is public, so keep secrets and database files out.

## Next Steps

- [Custom Plugins](./custom.md): HTTP middleware, tail and lifecycle hooks
- [Upload & Limits](../guide/upload.md): multipart uploads and body size limits

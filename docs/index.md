---
layout: home
hero:
  name: TSRPC
  text: "Decorator-driven, type-safe RPC"
  tagline: "Zod validation, JWT and Session auth, SSE streaming, with cache, ORM, cron and API docs built in."
  image:
    src: https://tsorm.js.org/logo.svg
    alt: TSORM
  actions:
    - theme: brand
      text: Get Started
      link: /guide/
    - theme: alt
      text: API Reference
      link: /reference/
features:
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z"/><path d="M3 7.5 12 12l9-4.5"/><path d="M12 12v9"/></svg>
    title: End-to-end Types
    details: "`useClient<typeof app>` infers every procedure signature from the controller; changes surface at the call site."
    link: /guide/client
    linkText: Learn more
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7.5 10 2.5 2.5-2.5 2.5"/><path d="M13 15h3.5"/></svg>
    title: Decorator Procedures
    details: "Query, Mutation, SSE and Raw; schema, middleware and documentation metadata live in the declaration. SSE supports named events and reconnects on its own."
    link: /reference/decorators
    linkText: Learn more
  - icon: |-
      <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5.5c0 4.2 2.9 7.6 7 9.5 4.1-1.9 7-5.3 7-9.5V6l-7-3Z"/><path d="m9.2 11.8 2 2 3.6-3.8"/></svg>
    title: Auth and Batteries Included
    details: "JWT and Session work out of the box; every request gets claims and session. Cache, ORM, static assets, cron and /oas are bootstrap options; RBAC comes from useRbac."
    link: /auth/
    linkText: Learn more
---

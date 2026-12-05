import { useClient, type UseClientOptions } from "@ofis/tsrpc";

import type { App } from "./main";

/** End-to-end typed client */
export function createClient(options: Partial<UseClientOptions> = {}) {
  return useClient<App>({ url: "http://localhost:3000/api", ...options });
}

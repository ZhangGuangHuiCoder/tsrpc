/** Aggregates all controllers and references shared across modules */

/**
 * The order of this map decides the order of the groups in the API docs site:
 * identity → permissions → framework basics → cache → scheduling → streaming → files.
 */
import { AuthController } from "./features/auth/controller";
import { authGuard } from "./features/auth/guard";
import { RbacController } from "./features/rbac/controller";
import { DemoController } from "./features/demo/controller";
import { globalTrace } from "./features/demo/trace";
import { AllCatchErrorHandler } from "./features/demo/catch-all";
import { CacheController } from "./features/cache/controller";
import { CronController } from "./features/cron/controller";
import { SseController } from "./features/sse/controller";
import { UploadController } from "./features/upload/controller";

export const controllers = {
  auth: AuthController,
  rbac: RbacController,
  demo: DemoController,
  cache: CacheController,
  cron: CronController,
  sse: SseController,
  upload: UploadController,
};

export { authGuard, globalTrace, AllCatchErrorHandler };
export default controllers;

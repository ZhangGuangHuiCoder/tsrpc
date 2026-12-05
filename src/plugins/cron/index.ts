import type { Plugin } from "../../app";
import { CronService, __setCronService, type JobClass } from "./service";

export { CronExpression } from "./expression";
export { CronService, Job, Cron } from "./service";
export type { IJob, CronTaskStatus, JobClass, JobOptions } from "./service";

/**
 * Cron plugin (registered via `bootstrap({ crons })`): tasks enter scheduling only when the application starts serving (when merely assembling without serving — build time, or unit tests that only take the router — no timers should run);
 * on stop, destroy all tasks and wait for any in-flight tick to finish.
 *
 * The job classes are handed over by the application: `bootstrap({ crons: [JobClass] })`.
 *
 * After bootstrap, use `Cron` from anywhere in the process to introspect or manage jobs at runtime (list / trigger / pause / resume / register / remove).
 *
 * Cron 插件（通过 `bootstrap({ crons })` 注册）：只有当应用开始提供服务时，任务才会进入调度（仅组装而不提供服务时——例如构建期，或只取用 router 的单元测试——不应运行任何定时器）；
 * 停止时销毁所有任务，并等待执行中的 tick 结束。
 *
 * 任务类由应用传入：`bootstrap({ crons: [JobClass] })`。
 *
 * bootstrap 之后，可在进程内任意位置使用 `Cron`，在运行时查看或管理任务（list / trigger / pause / resume / register / remove）。
 */
export function cron(jobs: JobClass[]): Plugin {
  const service = new CronService(jobs);
  __setCronService(service);
  return {
    name: "cron",
    onStart: () => service.start(),
    onStop: async () => {
      __setCronService(undefined);
      await service.destroy();
    },
  };
}

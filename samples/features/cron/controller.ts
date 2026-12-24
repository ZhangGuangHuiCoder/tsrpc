import { Controller, Cron, Job, Mutation, Query, useException, zod, type IJob, type JobClass } from "@ofis/tsrpc";

import { recordTick, tickCount } from "./jobs";

/** Job name, e.g. "HeartbeatJob" */
const nameInput = zod.object({ name: zod.string().min(1) }).meta({ examples: [{ name: "HeartbeatJob" }] });

/** A job created at runtime: the name and the cron expression it runs on */
const registerInput = zod.object({
  name: zod.string().min(1),
  cronTime: zod.string().min(1),
}).meta({ examples: [{ name: "AdHocJob", cronTime: "*/30 * * * * *" }] });

/**
 * Cron control demo: drives the cron service at runtime through `Cron`.
 *
 * The tasks of `features/cron/jobs.ts` are registered through `bootstrap({ crons })` when the app starts;
 * the `cron.register` procedure creates one more task on the fly.
 */
@Controller({ tag: "Cron" })
export class CronController {
  /** List every registered job with its status snapshot and tick counter */
  @Query({ summary: "List jobs" })
  list() {
    return Cron
      .list()
      .map((job) => ({ ...job.status(), ticks: tickCount(job.name) }));
  }

  /** Status of a single job */
  @Query({ schema: nameInput, summary: "Job status" })
  status(input: zod.infer<typeof nameInput>) {
    const job = requireJob(input.name);
    return { ...job.status(), ticks: tickCount(job.name) };
  }

  /** Run a job once, right now, without waiting for its schedule */
  @Mutation({ schema: nameInput, summary: "Trigger now" })
  async trigger(input: zod.infer<typeof nameInput>) {
    const job = requireJob(input.name);
    await job.trigger();
    return { ok: true, ...job.status(), ticks: tickCount(job.name) };
  }

  /** Pause the schedule: the timer is cleared and an in-flight run is not interrupted */
  @Mutation({ schema: nameInput, summary: "Pause" })
  pause(input: zod.infer<typeof nameInput>) {
    const job = requireJob(input.name);
    job.pause();
    return { ok: true, ...job.status() };
  }

  /** Resume a paused job; the next trigger is recomputed */
  @Mutation({ schema: nameInput, summary: "Resume" })
  resume(input: zod.infer<typeof nameInput>) {
    const job = requireJob(input.name);
    job.resume();
    return { ok: true, ...job.status() };
  }

  /** Pause every job at once */
  @Mutation({ summary: "Pause all" })
  pauseAll() {
    Cron.pauseAll();
    return { ok: true, jobs: Cron.list().map((job) => job.status()) };
  }

  /** Resume every paused job at once */
  @Mutation({ summary: "Resume all" })
  resumeAll() {
    Cron.resumeAll();
    return { ok: true, jobs: Cron.list().map((job) => job.status()) };
  }

  /** Create a job on the fly and register it; it enters scheduling immediately */
  @Mutation({ schema: registerInput, summary: "Register job" })
  register(input: zod.infer<typeof registerInput>) {
    if (Cron.has(input.name)) {
      /** A removed job keeps its name reserved for the lifetime of the process, so it cannot be registered again */
      const removed = Cron.get(input.name).status().state === "destroyed";
      useException(removed ? `Job was already removed in this process: ${input.name}` : `Job is already registered: ${input.name}`, { status: 409 });
    }
    return { ok: true, ...Cron.register(createJob(input.name, input.cronTime)) };
  }

  /** Destroy a job: it stops scheduling and disappears from the list */
  @Mutation({ schema: nameInput, summary: "Remove job" })
  async remove(input: zod.infer<typeof nameInput>) {
    const job = requireJob(input.name);
    await job.remove();
    return { ok: true, removed: input.name, remaining: Cron.list().length };
  }
}

/** Look up a job; 404 when it is not registered (a removed job counts as gone) */
function requireJob(name: string) {
  if (!Cron.has(name)) useException(`Cron job not found: ${name}`, { status: 404 });
  const job = Cron.get(name);
  if (job.status().state === "destroyed") useException(`Cron job not found: ${name}`, { status: 404 });
  return job;
}

/**
 * Create a job class at runtime: the class is defined here, so it is not one of the registered jobs.
 * The `@Job` metadata is applied by hand, exactly like the decorator does.
 */
function createJob(name: string, cronTime: string): JobClass {
  class RuntimeJob implements IJob {
    async onTick() {
      console.info(`⏱️  ${name} #${recordTick(name)}`);
    }
  }
  /** The class name is the job name */
  Object.defineProperty(RuntimeJob, "name", { value: name });
  Job({ cronTime })(RuntimeJob);
  return RuntimeJob;
}

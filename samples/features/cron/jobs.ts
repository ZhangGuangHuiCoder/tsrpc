import { CronExpression, Job, type IJob } from "@ofis/tsrpc";

/**
 * Demo jobs for the cron control procedures (`cron.*`).
 *
 * Every job here is registered through `bootstrap({ crons })`: the class carries the `@Job` decorator
 * and `cronTime` says when it runs.
 *
 * The framework creates a new instance for every trigger and discards it afterwards,
 * so the tick counters live at module level instead of on the instance.
 */

/** Trigger counter per job name */
const ticks: Record<string, number> = {};

/** Record one trigger and return the new counter */
export function recordTick(name: string): number {
  ticks[name] = (ticks[name] ?? 0) + 1;
  return ticks[name];
}

/** How many times a job has run; 0 when it never ran */
export function tickCount(name: string): number {
  return ticks[name] ?? 0;
}

/** Ticks every 10 seconds; pause / resume / trigger are visible right away */
@Job({ cronTime: CronExpression.EVERY_10_SECONDS })
export class TickerJob implements IJob {
  async onTick() {
    console.info(`⏱️  ticker #${recordTick("TickerJob")}`);
  }
}

/** Daily report at midnight; the distributed lock lets only one instance run a given trigger (Redis is required across machines) */
@Job({ cronTime: CronExpression.EVERY_DAY_AT_MIDNIGHT, lockTtl: 3600 })
export class DailyReportJob implements IJob {
  async onTick() {
    console.info(`📊 daily report #${recordTick("DailyReportJob")}`);
  }
}

/** Hourly cleanup; `start: false` registers it without starting it, so it only runs when triggered by hand */
@Job({ cronTime: CronExpression.EVERY_HOUR, start: false })
export class CleanupJob implements IJob {
  async onTick() {
    console.info(`🧹 cleanup #${recordTick("CleanupJob")}`);
  }
}

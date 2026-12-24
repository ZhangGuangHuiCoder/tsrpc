import { CronExpression, Job, type IJob } from "@ofis/tsrpc";

/**
 * Prints a heartbeat log once a minute (including at startup); production can replace it with
 * maintenance work such as cleaning expired data.
 *
 * The class is handed to `bootstrap({ crons })`: the `@Job` decorator carries the schedule.
 */
@Job({ cronTime: CronExpression.EVERY_MINUTE, runOnInit: true })
export class HeartbeatJob implements IJob {
  private tick = 0;

  async onTick() {
    console.info(`💓 heartbeat #${++this.tick} at ${new Date().toISOString()}`);
  }
}

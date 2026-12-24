import { Controller, SSE, useChannel } from "@ofis/tsrpc";

@Controller({ tag: "SSE" })
export class SseController {
  /** Pushes a tick every second and stops on disconnect. Demonstrates useChannel() + onClose */
  @SSE({ summary: "Heartbeat stream" })
  heartbeat() {
    const sse = useChannel();
    let n = 0;
    const timer = setInterval(() => {
      sse.send({ n: ++n, at: new Date().toISOString() });
      if (n >= 10) {
        sse.close();
        clearInterval(timer);
      }
    }, 1000);
    sse.onClose(() => clearInterval(timer));
    return sse;
  }
}

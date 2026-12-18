import handler from "vinext/server/fetch-handler";
import { sendTomorrowReminders } from "../lib/line-reminder";

const worker = {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext) {
    return handler.fetch(request, env, ctx);
  },
  scheduled(
    _controller: ScheduledController,
    env: Cloudflare.Env,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(
      sendTomorrowReminders(env).then(
        (result) => {
          console.log("LINE day-before reminders completed:", result);
        },
        (err) => {
          console.error("LINE day-before reminders failed:", err);
        },
      ),
    );
  },
};

export default worker;

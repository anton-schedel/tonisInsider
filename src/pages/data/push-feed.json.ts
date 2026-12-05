import { articles, lineups } from "../../lib/data.ts";
import { pushFeed } from "../../lib/push.ts";

/** What the push notifications' sender reads every minute (src/lib/push.ts), written with each build. */
export function GET() {
  return Response.json(pushFeed(articles(), lineups(), new Date()));
}

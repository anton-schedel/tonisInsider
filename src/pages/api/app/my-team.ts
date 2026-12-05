import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { appTeam, myTeamData } from "../../../lib/myTeam.ts";
import { loadSnapshot } from "../../../lib/snapshotServer.ts";
import { loadKbHistory } from "../../../lib/kbHistoryServer.ts";
import { json, later } from "../../../lib/http.ts";
import { scoutOwner } from "../../../lib/scout.ts";
import { keepSquad } from "../../../lib/pushSquad.ts";

export const prerender = false;

/** GET /api/app/my-team/?league=…: Mein Team for the iOS app (src/lib/myTeam.ts), the same data as the page. */
export const GET: APIRoute = async ({ url, cookies, locals }) => {
  const result = await myTeamData({
    cookies, key: env.CREDENTIALS_KEY, fetch, league: url.searchParams.get("league"),
    snapshot: () => loadSnapshot(url), history: () => loadKbHistory(url),
  });
  // For the push notifications: who this account hears news about (after the answer is out).
  later(locals)(scoutOwner(cookies, env.CREDENTIALS_KEY).then((owner) => keepSquad(env.COMMENTS, owner, result.data.players)));
  return json(appTeam(result, cookies, Date.now()));
};


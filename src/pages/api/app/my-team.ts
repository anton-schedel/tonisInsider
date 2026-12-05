import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { appTeam, myTeamData } from "../../../lib/myTeam.ts";
import { loadSnapshot } from "../../../lib/snapshotServer.ts";
import { loadKbHistory } from "../../../lib/kbHistoryServer.ts";
import { json, later } from "../../../lib/http.ts";
import { scoutOwner } from "../../../lib/scout.ts";
import { squadRows } from "../../../lib/push.ts";
import type { MyPlayer } from "../../../lib/match.ts";

export const prerender = false;

/** GET /api/app/my-team/?league=…: Mein Team for the iOS app (src/lib/myTeam.ts), the same data as the page. */
export const GET: APIRoute = async ({ url, cookies, locals }) => {
  const result = await myTeamData({
    cookies, key: env.CREDENTIALS_KEY, fetch, league: url.searchParams.get("league"),
    snapshot: () => loadSnapshot(url), history: () => loadKbHistory(url),
  });
  later(locals)(keepSquad(cookies, result.data.players));
  return json(appTeam(result, cookies, Date.now()));
};

/**
 * The squad as just loaded, for the push notifications (src/lib/push.ts): who the phone's owner hears news about.
 * Only for an account with a phone that asked for them; done after the answer is out.
 */
async function keepSquad(cookies: Parameters<typeof scoutOwner>[0], players: MyPlayer[]) {
  const db = env.COMMENTS;
  const squad = squadRows(players);
  if (!db || !squad.length) return;
  const owner = await scoutOwner(cookies, env.CREDENTIALS_KEY);
  if (!owner || !(await db.prepare("SELECT 1 AS x FROM push_devices WHERE owner = ? LIMIT 1").bind(owner).first())) return;
  await db.batch([
    db.prepare("DELETE FROM push_squad WHERE owner = ?").bind(owner),
    ...squad.map((p) => db.prepare("INSERT OR IGNORE INTO push_squad (owner, name, club_id, li_id) VALUES (?, ?, ?, ?)").bind(owner, p.name, p.clubId, p.liId ?? null)),
  ]);
}

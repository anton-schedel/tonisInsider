import type { Lineup } from "../../scraper/types.ts";
import { USER_AGENT } from "../../scraper/fetch.ts";
import { hedged } from "./comments.ts";
import { teamCenter } from "./kickbase.ts";
import { espnUrls, LI_HOME_URL, mergeScores, parseEspn, parseLiScores, type LiScore } from "./live.ts";
import { mapClubs } from "./match.ts";
import type { Finished, PushClub, PushFixture } from "./push.ts";
import { serviceTable, withService } from "./serviceKickbase.ts";

// What the Worker asks the outside world for scores and final points (the live scores' route and the result
// notifications share the first; src/lib/push.ts does the rest).

/**
 * Scores and ends of the matchday's games: LigaInsider's match bar, and ESPN's scoreboard for games it doesn't
 * list (its homepage sometimes has no match bar at all). Throws when neither answers.
 */
export async function currentScores(clubs: () => Promise<{ name: string; slug: string }[] | undefined>): Promise<LiScore[]> {
  const day = (u: string) => fetch(u, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined);
  const [li, espn] = await Promise.allSettled([
    hedged(async (signal) => {
      const res = await fetch(LI_HOME_URL, { headers: { "user-agent": USER_AGENT, "accept-language": "de-DE,de;q=0.9" }, signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseLiScores(await res.text());
    }),
    (async () => {
      const [days, known] = await Promise.all([Promise.all(espnUrls(new Date()).map(day)), clubs()]);
      if (days.every((d) => d === undefined)) throw new Error("ESPN unavailable");
      if (!known) throw new Error("no clubs");
      return parseEspn(days, known);
    })(),
  ]);
  if (li.status === "rejected" && espn.status === "rejected") throw new Error("scores unavailable");
  return mergeScores(li.status === "fulfilled" ? li.value : [], espn.status === "fulfilled" ? espn.value : []);
}

/**
 * A game once it is really over: the score's source says so, and Kickbase has closed the match for both clubs (only
 * then the points are the final ones, bonus included). Undefined until then, or when a source can't say.
 */
export async function finishedMatch(fixture: PushFixture, scores: () => Promise<LiScore[]>): Promise<Finished | undefined> {
  const game = (await scores()).find((g) => g.home === fixture.home.slug && g.away === fixture.away.slug);
  if (!game?.score || !game.finished) return undefined;
  const asLineup = (club: PushClub) => ({ club }) as unknown as Lineup;
  return withService(async (token) => {
    const teams = mapClubs(await serviceTable(token), [asLineup(fixture.home), asLineup(fixture.away)]);
    const idOf = (club: PushClub) => [...teams].find(([, l]) => l.club.slug === club.slug)?.[0];
    const home = idOf(fixture.home), away = idOf(fixture.away);
    if (!home || !away) return undefined;
    const [h, a] = await Promise.all([teamCenter(fetch, token, home), teamCenter(fetch, token, away)]);
    if (h.live.state !== 2 || a.live.state !== 2) return undefined;
    return { score: game.score!, home: { players: h.players }, away: { players: a.players } };
  });
}

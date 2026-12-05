import type { APIRoute } from "astro";
import { edgeCache, later } from "../../lib/http.ts";
import { loadSnapshot } from "../../lib/snapshotServer.ts";
import { currentScores } from "../../lib/resultsServer.ts";

export const prerender = false;

/** Shared by every viewer: the sources are asked at most every 30 s, however many have the page open. */
const TTL_SECONDS = 30;
const KEY = "https://live.cache/scores";

/**
 * GET /api/live/: scores and ends of the matchday's games. From LigaInsider's match bar; games it doesn't list
 * (its homepage sometimes has no match bar at all) come from ESPN's scoreboard.
 */
export const GET: APIRoute = async ({ url, locals }) => {
  const cache = edgeCache();
  const hit = await cache?.match(KEY);
  if (hit) return hit;
  let games;
  try {
    // ESPN's games are named by our club slugs (the clubs come from the site's own data).
    games = await currentScores(async () => (await loadSnapshot(url))?.lineups.map((l) => ({ name: l.club.name, slug: l.club.slug })));
  } catch {
    return Response.json({ error: "unavailable" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
  const res = Response.json(games, { headers: { "cache-control": `public, max-age=${TTL_SECONDS}` } });
  if (games.length && cache) later(locals)(cache.put(KEY, res.clone()));
  return res;
};

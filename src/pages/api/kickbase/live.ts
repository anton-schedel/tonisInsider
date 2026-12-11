import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { login, myEleven, type KbLive } from "../../../lib/kickbase.ts";
import { withKickbase } from "../../../lib/session.ts";
import { json } from "../../../lib/http.ts";

export const prerender = false;

/**
 * GET /api/kickbase/live/?league=<id>: the logged-in manager's live Kickbase points (XI total and per player),
 * polled by Mein Team while a match runs.
 */
export const GET: APIRoute = async ({ url, cookies }) => {
  const league = url.searchParams.get("league");
  if (!league || !/^\d{1,12}$/.test(league)) return json({ error: "league fehlt" }, 400);
  const doLogin = (email: string, password: string) => login(fetch, email, password);
  const read = async (token: string) => {
    const { starters, bench, points } = await myEleven(fetch, token, league);
    const players: Record<string, KbLive> = {};
    for (const p of [...starters, ...bench]) if (p.live) players[p.id] = p.live;
    return { points, players };
  };
  return withKickbase(cookies, env.CREDENTIALS_KEY, doLogin, read);
};

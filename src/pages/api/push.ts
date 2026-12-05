import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { isSameOrigin } from "../../lib/session.ts";
import { scoutOwner } from "../../lib/scout.ts";
import { isDeviceToken } from "../../lib/push.ts";
import { forgetUnwatchedSquad } from "../../lib/pushSquad.ts";
import { json, notAllowed, readJson } from "../../lib/http.ts";

export const prerender = false;

/**
 * POST /api/push/ {token, sandbox?, news, lineups, results}: the iOS app's phone wants (or no longer wants) notifications.
 * They belong to the signed-in account (its squad and scout list say about whom), so with every kind off, or
 * without a login, the phone is forgotten. Answers {news, lineups} as kept.
 */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request)) return notAllowed();
  const db = env.COMMENTS;
  if (!db) return json({ error: "Nicht verfügbar." }, 503);
  const raw = await readJson<{ token?: unknown; sandbox?: unknown; news?: unknown; lineups?: unknown; results?: unknown }>(request);
  if (raw instanceof Response) return raw;
  if (!isDeviceToken(raw.token)) return json({ error: "Ungültige Anfrage." }, 400);
  const token = raw.token.toLowerCase();
  const news = raw.news === true, lineups = raw.lineups === true, results = raw.results === true;
  const owner = await scoutOwner(cookies, env.CREDENTIALS_KEY);
  if (!owner || (!news && !lineups && !results)) {
    await db.prepare("DELETE FROM push_devices WHERE token = ?").bind(token).run();
    // A squad nobody is told about isn't kept.
    if (owner) await forgetUnwatchedSquad(db, owner);
    return json({ news: false, lineups: false, results: false, ...(owner ? {} : { account: false }) });
  }
  await db.prepare(
    `INSERT INTO push_devices (token, owner, sandbox, news, lineups, results, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET owner = excluded.owner, sandbox = excluded.sandbox, news = excluded.news, lineups = excluded.lineups,
       results = excluded.results, updated_at = excluded.updated_at`,
  ).bind(token, owner, raw.sandbox === true ? 1 : 0, news ? 1 : 0, lineups ? 1 : 0, results ? 1 : 0, new Date().toISOString()).run();
  return json({ news, lineups, results });
};

import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { isSameOrigin } from "../../lib/session.ts";
import { scoutOwner } from "../../lib/scout.ts";
import { forgetUnwatchedSquad } from "../../lib/pushSquad.ts";
import { isSubscription, parseVapidKey, vapidPublicKey } from "../../lib/webPush.ts";
import { json, notAllowed, readJson } from "../../lib/http.ts";

export const prerender = false;

/** GET /api/push-web/: the key a browser subscribes with ({key}); 503 while the site has none. */
export const GET: APIRoute = () => {
  const key = parseVapidKey((env as { VAPID_KEY?: string }).VAPID_KEY);
  return key ? json({ key: vapidPublicKey(key) }) : json({ error: "Nicht verfügbar." }, 503);
};

/**
 * POST /api/push-web/ {endpoint, p256dh, auth, news, lineups}: this browser wants (or no longer wants)
 * notifications. Like the app's /api/push/: they belong to the signed-in account, and with both kinds off, or
 * without a login, the browser is forgotten. Answers {news, lineups} as kept.
 */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request)) return notAllowed();
  const db = env.COMMENTS;
  if (!db) return json({ error: "Nicht verfügbar." }, 503);
  const raw = await readJson<{ endpoint?: unknown; p256dh?: unknown; auth?: unknown; news?: unknown; lineups?: unknown }>(request);
  if (raw instanceof Response) return raw;
  const news = raw.news === true, lineups = raw.lineups === true;
  if (!isSubscription(raw)) return json({ error: "Ungültige Anfrage." }, 400);
  const owner = await scoutOwner(cookies, env.CREDENTIALS_KEY);
  if (!owner || (!news && !lineups)) {
    await db.prepare("DELETE FROM push_web WHERE endpoint = ?").bind(raw.endpoint).run();
    if (owner) await forgetUnwatchedSquad(db, owner);
    return json({ news: false, lineups: false, ...(owner ? {} : { account: false }) });
  }
  await db.prepare(
    `INSERT INTO push_web (endpoint, owner, p256dh, auth, origin, news, lineups, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET owner = excluded.owner, p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin,
       news = excluded.news, lineups = excluded.lineups, updated_at = excluded.updated_at`,
  ).bind(raw.endpoint, owner, raw.p256dh, raw.auth, new URL(request.url).origin, news ? 1 : 0, lineups ? 1 : 0, new Date().toISOString()).run();
  return json({ news, lineups });
};

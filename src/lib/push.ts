import type { Article, Lineup } from "../../scraper/types.ts";
import { confirmedLineup } from "./lineupNews.ts";
import { nameMatches, normalize } from "./match.ts";
import { sendWeb, type VapidKey, type WebSubscription } from "./webPush.ts";

// Push notifications for the iOS app and, in the browser, for the website (webPush.ts): a phone or browser hears about news on its owner's players (the Kickbase squad and the
// scout list) and, when a club's lineup is confirmed, which of them start. Sent by the Worker's minute cron when a
// build brings a post nobody was told about yet (src/worker.ts), through Apple's push service.

/** A post as the sender needs it: who it is about and, for a confirmed lineup, the eleven and the bench. */
export type PushPost = {
  id: number;
  headline: string;
  publishedAt: string;
  player?: { id: number; slug: string; name: string };
  club?: { id: number; name: string };
  lineup?: { xi: string; bench?: string };
};

/**
 * /data/push-feed.json: the latest posts and the names of the players in the predicted lineups (a scouted player is
 * only an id on our side). Small on purpose: the cron reads it every minute, the app's whole feed would be megabytes.
 */
export type PushFeed = { generatedAt: string; posts: PushPost[]; names: Record<string, { name: string; club: number }> };

/** How many of the latest posts the file holds: far more than a build ever brings at once. */
const FEED_POSTS = 40;

export function pushFeed(articles: Article[], lineups: Lineup[], now: Date): PushFeed {
  const posts = articles
    // Our own posts and the coach's are no player news; a post built in ahead of its minute comes with a later build.
    .filter((a) => !a.own && Date.parse(a.publishedAt) <= now.getTime())
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, FEED_POSTS)
    .map((a): PushPost => {
      const lineup = confirmedLineup(a);
      return {
        id: a.id, headline: a.headline, publishedAt: a.publishedAt,
        ...(a.player ? { player: { id: a.player.id, slug: a.player.slug, name: a.player.name } } : {}),
        ...(a.club ? { club: { id: a.club.id, name: a.club.name } } : {}),
        ...(lineup ? { lineup } : {}),
      };
    });
  const names: PushFeed["names"] = {};
  for (const l of lineups) {
    for (const p of l.lines.flat()) {
      names[p.id] = { name: p.name, club: l.club.id };
      if (p.alternative) names[p.alternative.id] = { name: p.alternative.name, club: l.club.id };
    }
  }
  return { generatedAt: now.toISOString(), posts, names };
}

/** One of the owner's squad players (push_squad). */
export type SquadPlayer = { name: string; clubId: number; liId?: number };
/** Whose players a phone hears about. */
export type Watcher = { scout: number[]; squad: SquadPlayer[] };

/** A loaded squad as it is kept: every player whose club we know (without it a name alone says too little). */
export function squadRows(players: { kickbase: { name: string }; club?: { id: number }; ligainsider?: { id: number } }[]): SquadPlayer[] {
  return players.flatMap((p) => (p.club ? [{ name: p.kickbase.name, clubId: p.club.id, ...(p.ligainsider ? { liId: p.ligainsider.id } : {}) }] : []));
}

/** Whether a post is news about one of the watcher's players: scouted (by id), or in the squad (by id, else by name at his club). */
export function isNewsFor(post: PushPost, watcher: Watcher): boolean {
  const player = post.player;
  if (!player || post.lineup) return false;
  if (watcher.scout.includes(player.id)) return true;
  return watcher.squad.some((p) =>
    p.liId === player.id || (post.club?.id === p.clubId && nameMatches(p.name, { id: player.id, slug: player.slug, name: player.name })));
}

/** The names of a lineup's line: "Kobel – Gadou, Anton, N. Schlotterbeck – Ryerson" → its players. */
export function lineupNames(line: string | undefined): string[] {
  return (line ?? "").split(/\s[–—-]\s|,/).map((n) => n.trim()).filter(Boolean);
}

/**
 * Whether a player is among a lineup's names. They are written short ("N. Schlotterbeck", "Jobe", "El Aynaoui"), ours
 * come as Kickbase's surname or LigaInsider's full name: the surname decides, and an initial has to fit a first name
 * we know (the brothers Nmecha at one club).
 */
export function inLineup(name: string, names: string[]): boolean {
  const mine = normalize(name).split(" ").filter(Boolean);
  if (!mine.length) return false;
  const full = mine.join(" ");
  return names.some((entry) => {
    const words = normalize(entry).split(" ").filter(Boolean);
    const initials = words.filter((w) => w.length === 1);
    const rest = words.filter((w) => w.length > 1).join(" ");
    if (!rest) return false;
    const hit = full === rest || full.endsWith(` ${rest}`) || rest.endsWith(` ${full}`) || (!rest.includes(" ") && mine.includes(rest));
    if (!hit) return false;
    const first = mine.length > 1 && !rest.split(" ").includes(mine[0]) ? mine[0] : undefined;
    return !initials.length || !first || first[0] === initials[0];
  });
}

/** Where the watcher's players of a club are in its confirmed lineup. Undefined: none of them plays there. */
export function lineupFor(post: PushPost, watcher: Watcher, names: PushFeed["names"]): { start: string[]; bench: string[]; out: string[] } | undefined {
  if (!post.lineup || !post.club) return undefined;
  const club = post.club.id;
  const mine = new Map<string, string>();
  for (const p of watcher.squad) if (p.clubId === club) mine.set(normalize(p.name), p.name);
  for (const id of watcher.scout) {
    const known = names[id];
    // The same player from the squad (Kickbase's "Olise") and the scout list ("Michael Olise") is one line.
    if (known?.club === club && ![...mine.values()].some((n) => inLineup(n, [known.name]) || inLineup(known.name, [n]))) mine.set(normalize(known.name), known.name);
  }
  if (!mine.size) return undefined;
  const xi = lineupNames(post.lineup.xi), bench = lineupNames(post.lineup.bench);
  const out = { start: [] as string[], bench: [] as string[], out: [] as string[] };
  for (const name of mine.values()) (inLineup(name, xi) ? out.start : inLineup(name, bench) ? out.bench : out.out).push(name);
  return out;
}

/** A notification: what the phone shows and the post a tap opens. */
export type Notice = { title: string; body: string; article: number };

export function newsNotice(post: PushPost): Notice {
  return { title: post.player?.name ?? post.club?.name ?? "TonInsider", body: post.headline, article: post.id };
}

/** "Startelf: Olise, Karl · Bank: Díaz · Nicht im Kader: Musiala" under the club's name. */
export function lineupNotice(post: PushPost, where: { start: string[]; bench: string[]; out: string[] }): Notice {
  const parts = [
    where.start.length ? `Startelf: ${where.start.join(", ")}` : "",
    where.bench.length ? `Bank: ${where.bench.join(", ")}` : "",
    where.out.length ? `Nicht im Kader: ${where.out.join(", ")}` : "",
  ].filter(Boolean);
  return { title: `Aufstellung ${post.club?.name ?? ""}`.trim(), body: parts.join(" · "), article: post.id };
}

/** A phone as push_devices has it. */
export type Device = { token: string; owner: string; sandbox: boolean; news: boolean; lineups: boolean };

/** What a post means for a phone: the notice to send, or nothing. */
export function noticeFor(post: PushPost, device: Pick<Device, "news" | "lineups">, watcher: Watcher, names: PushFeed["names"]): Notice | undefined {
  if (post.lineup) {
    const where = device.lineups ? lineupFor(post, watcher, names) : undefined;
    return where ? lineupNotice(post, where) : undefined;
  }
  return device.news && isNewsFor(post, watcher) ? newsNotice(post) : undefined;
}

// ---------- Apple's push service ----------

/** The key of the developer account the app belongs to (Worker secrets), and the app's bundle id. */
export type Apns = { key: string; keyId: string; teamId: string; topic: string };

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The provider token Apple wants: a JWT signed with the account's key (ES256), good for up to an hour. */
export async function apnsToken(apns: Pick<Apns, "key" | "keyId" | "teamId">, now: number): Promise<string> {
  const pem = apns.key.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: apns.keyId }));
  const claims = b64url(JSON.stringify({ iss: apns.teamId, iat: Math.floor(now / 1000) }));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${claims}`));
  return `${head}.${claims}.${b64url(new Uint8Array(signature))}`;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** sent: Apple took it. gone: the token is no longer a phone of ours (app deleted, or of the other environment). */
export type Sent = "sent" | "gone" | "failed";

export async function sendNotice(fetchFn: Fetch, apns: Apns, bearer: string, device: Pick<Device, "token" | "sandbox">, notice: Notice): Promise<Sent> {
  const host = device.sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  try {
    const res = await fetchFn(`https://${host}/3/device/${device.token}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${bearer}`, "apns-topic": apns.topic, "apns-push-type": "alert", "apns-priority": "10",
        // News an hour old is no news: Apple drops what it couldn't deliver by then.
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 3600),
        // A corrected post replaces its notification instead of adding one.
        "apns-collapse-id": `article-${notice.article}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ aps: { alert: { title: notice.title, body: notice.body }, sound: "default", "thread-id": "news" }, article: notice.article }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "sent";
    const reason = ((await res.json().catch(() => ({}))) as { reason?: string }).reason;
    return res.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic" ? "gone" : "failed";
  } catch {
    return "failed";
  }
}

// ---------- The round ----------

/** The part of D1 the round uses. */
type Db = {
  prepare(query: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> }; all<T>(): Promise<{ results: T[] }> };
  batch(statements: unknown[]): Promise<unknown>;
};

/** Only posts this fresh are worth a notification (a build after a long break doesn't tell about yesterday). */
export const FRESH_MS = 2 * 3600_000;

/** The feed last worked through, per Worker isolate: an unchanged one costs no database read. */
const seen = { generatedAt: "" };

/** A browser as push_web has it. */
export type Browser = WebSubscription & { owner: string; origin: string; news: boolean; lineups: boolean };

/** Who can be sent to: the app's phones need Apple's key, the browsers ours. Without either there is nothing to do. */
export type Channels = { apns?: Apns; vapid?: VapidKey };

/**
 * One look: tells the phones and browsers about posts nobody was told about yet. The first look ever only notes
 * what is there. Returns how many notifications were taken.
 */
export async function pushRound(input: { db: Db; feed: () => Promise<PushFeed | undefined>; fetchFn?: Fetch; now?: number } & Channels): Promise<number> {
  const { db, apns, vapid } = input;
  if (!apns && !vapid) return 0;
  const fetchFn = input.fetchFn ?? fetch;
  const now = input.now ?? Date.now();
  const feed = await input.feed();
  if (!feed || feed.generatedAt === seen.generatedAt) return 0;
  const ids = feed.posts.map((p) => p.id);
  const [known, any] = await Promise.all([
    db.prepare("SELECT article_id FROM push_sent WHERE article_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all<{ article_id: number }>(),
    db.prepare("SELECT article_id FROM push_sent LIMIT 1").all<{ article_id: number }>(),
  ]);
  const had = new Set(known.results.map((r) => r.article_id));
  const fresh = feed.posts.filter((p) => !had.has(p.id));
  if (fresh.length) {
    // Noted before sending: a round that overlaps this one, or one after a failure half way, never sends twice.
    await db.prepare("INSERT OR IGNORE INTO push_sent (article_id, at) SELECT value, ? FROM json_each(?)").bind(new Date(now).toISOString(), JSON.stringify(fresh.map((p) => p.id))).run();
  }
  seen.generatedAt = feed.generatedAt;
  const posts = any.results.length ? fresh.filter((p) => now - Date.parse(p.publishedAt) < FRESH_MS) : [];
  if (!posts.length) return 0;

  const [phones, browsers] = await Promise.all([
    apns ? db.prepare("SELECT token, owner, sandbox, news, lineups FROM push_devices").all<{ token: string; owner: string; sandbox: number; news: number; lineups: number }>() : { results: [] },
    vapid ? db.prepare("SELECT endpoint, owner, p256dh, auth, origin, news, lineups FROM push_web").all<{ endpoint: string; owner: string; p256dh: string; auth: string; origin: string; news: number; lineups: number }>() : { results: [] },
  ]);
  const devices = phones.results.map((d): Device => ({ token: d.token, owner: d.owner, sandbox: !!d.sandbox, news: !!d.news, lineups: !!d.lineups }));
  const webs = browsers.results.map((b): Browser => ({ ...b, news: !!b.news, lineups: !!b.lineups }));
  if (!devices.length && !webs.length) return 0;
  const owners = JSON.stringify([...new Set([...devices, ...webs].map((d) => d.owner))]);
  const [scout, squad] = await Promise.all([
    db.prepare("SELECT owner, player_id FROM scout WHERE owner IN (SELECT value FROM json_each(?))").bind(owners).all<{ owner: string; player_id: number }>(),
    db.prepare("SELECT owner, name, club_id, li_id FROM push_squad WHERE owner IN (SELECT value FROM json_each(?))").bind(owners).all<{ owner: string; name: string; club_id: number; li_id: number | null }>(),
  ]);
  const watchers = new Map<string, Watcher>();
  const watcher = (owner: string) => watchers.get(owner) ?? watchers.set(owner, { scout: [], squad: [] }).get(owner)!;
  for (const r of scout.results) watcher(r.owner).scout.push(r.player_id);
  for (const r of squad.results) watcher(r.owner).squad.push({ name: r.name, clubId: r.club_id, ...(r.li_id ? { liId: r.li_id } : {}) });

  const toPhones = posts.flatMap((post) => devices.flatMap((device) => {
    const notice = noticeFor(post, device, watcher(device.owner), feed.names);
    return notice ? [{ device, notice }] : [];
  }));
  const toBrowsers = posts.flatMap((post) => webs.flatMap((browser) => {
    const notice = noticeFor(post, browser, watcher(browser.owner), feed.names);
    return notice ? [{ browser, notice }] : [];
  }));
  const bearer = apns && toPhones.length ? await apnsToken(apns, now) : "";
  const [phoneResults, browserResults] = await Promise.all([
    Promise.all(toPhones.map(async (j) => ({ id: j.device.token, sent: await sendNotice(fetchFn, apns!, bearer, j.device, j.notice) }))),
    Promise.all(toBrowsers.map(async (j) => ({ id: j.browser.endpoint, sent: await sendWeb(fetchFn, vapid!, j.browser.origin, j.browser, j.notice, now) }))),
  ]);
  const gone = (results: { id: string; sent: Sent }[]) => JSON.stringify([...new Set(results.filter((r) => r.sent === "gone").map((r) => r.id))]);
  if (phoneResults.some((r) => r.sent === "gone")) await db.prepare("DELETE FROM push_devices WHERE token IN (SELECT value FROM json_each(?))").bind(gone(phoneResults)).run();
  if (browserResults.some((r) => r.sent === "gone")) await db.prepare("DELETE FROM push_web WHERE endpoint IN (SELECT value FROM json_each(?))").bind(gone(browserResults)).run();
  return [...phoneResults, ...browserResults].filter((r) => r.sent === "sent").length;
}

/** For tests: forget the feed last worked through. */
export function forgetSeenFeed() { seen.generatedAt = ""; }

/** A device token as Apple gives it out: hex, 64 characters today, longer allowed. */
export const isDeviceToken = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64,200}$/i.test(value);

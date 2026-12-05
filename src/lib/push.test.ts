import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { Article, Lineup } from "../../scraper/types.ts";
import {
  apnsToken, endingMatches, forgetSeenFeed, inLineup, matchKey, pushResults, resultBody, resultFor, resultTitle, isDeviceToken, isNewsFor, lineupFor, lineupNames, lineupNotice, newsNotice, noticeFor, pushFeed, pushRound,
  sendNotice, squadRows, type Apns, type Finished, type PushFeed, type PushFixture, type PushPost, type Watcher,
} from "./push.ts";

const bayern = { id: 1, name: "FC Bayern München" };
const olise = { id: 77, slug: "michael-olise", name: "Michael Olise" };
const news: PushPost = { id: 500, headline: "Olise fehlt im Training", publishedAt: "2026-12-05T10:00:00.000Z", player: olise, club: bayern };
const lineupPost: PushPost = {
  id: 501, headline: "Aufstellung des FC Bayern München", publishedAt: "2026-12-05T13:30:00.000Z", club: bayern,
  lineup: { xi: "Neuer – Boey, Tah, Minjae, Stanišić – Pavlović, Karl, Bischof – Olise, F. Nmecha, Brown", bench: "Ulreich – Ito, Díaz, K. Nmecha, Ndiaye" },
};
const names: PushFeed["names"] = { 77: { name: "Michael Olise", club: 1 }, 78: { name: "Luis Díaz", club: 1 }, 90: { name: "Julian Brandt", club: 2 } };
const nobody: Watcher = { scout: [], squad: [] };

describe("pushFeed", () => {
  const article = (over: Partial<Article>): Article => ({
    id: 1, url: "https://www.ligainsider.de/x_1/", headline: "H", listHeadline: "H", category: "bundesliga", newsType: "sonstiges",
    publishedAt: "2026-12-05T10:00:00.000Z", bodyHtml: "<p>Text</p>", fetchedAt: "2026-12-05T10:01:00.000Z", ...over,
  });
  const lineups = [{ club: { id: 1, slug: "fc-bayern-muenchen", name: "FC Bayern München" }, formation: "4-3-3", lines: [[
    { id: 77, slug: "michael-olise", name: "Michael Olise", status: "set", alternative: { id: 78, slug: "luis-diaz", name: "Luis Díaz" } },
  ]] }] as Lineup[];

  it("holds the latest posts with who they are about, a confirmed lineup's eleven, and the lineups' player names", () => {
    const feed = pushFeed([
      article({ id: 1, player: olise, club: { ...bayern, slug: "fc-bayern-muenchen" } }),
      article({ id: 2, url: "https://www.ligainsider.de/aufstellung-des-fc-bayern-muenchen_2/", club: { ...bayern, slug: "fc-bayern-muenchen" }, publishedAt: "2026-12-05T11:00:00.000Z", bodyHtml: "<p><b>Startelf: </b>Neuer – Tah<br>\n<b>Bank: </b>Ulreich</p>" }),
      article({ id: 3, own: true }),
      article({ id: 4, publishedAt: "2026-12-05T13:00:00.000Z" }),
    ], lineups, new Date("2026-12-05T12:00:00.000Z"));
    expect(feed.posts).toEqual([
      { id: 2, headline: "H", publishedAt: "2026-12-05T11:00:00.000Z", club: bayern, lineup: { xi: "Neuer – Tah", bench: "Ulreich" } },
      { id: 1, headline: "H", publishedAt: "2026-12-05T10:00:00.000Z", player: olise, club: bayern },
    ]);
    expect(feed.names).toEqual({ 77: { name: "Michael Olise", club: 1 }, 78: { name: "Luis Díaz", club: 1 } });
    expect(feed.generatedAt).toBe("2026-12-05T12:00:00.000Z");
    // One club alone is no game.
    expect(feed.fixtures).toEqual([]);
  });
});

describe("whose news a post is", () => {
  it("is a scouted player's by his id, a squad player's by his id or his name at his club", () => {
    expect(isNewsFor(news, { scout: [77], squad: [] })).toBe(true);
    expect(isNewsFor(news, { scout: [], squad: [{ name: "Brown", clubId: 1, liId: 77 }] })).toBe(true);
    expect(isNewsFor(news, { scout: [], squad: [{ name: "Olise", clubId: 1 }] })).toBe(true);
    expect(isNewsFor(news, { scout: [], squad: [{ name: "Olise", clubId: 2 }] })).toBe(false);
    expect(isNewsFor(news, { scout: [5], squad: [{ name: "Karl", clubId: 1 }] })).toBe(false);
    expect(isNewsFor({ ...news, player: undefined }, { scout: [77], squad: [] })).toBe(false);
    expect(isNewsFor(lineupPost, { scout: [77], squad: [{ name: "Olise", clubId: 1 }] })).toBe(false);
  });

  it("keeps of a loaded squad whoever has a club", () => {
    expect(squadRows([
      { kickbase: { name: "Olise" }, club: { id: 1 }, ligainsider: { id: 77 } },
      { kickbase: { name: "Ito" }, club: { id: 1 } },
      { kickbase: { name: "Niemand" } },
    ])).toEqual([{ name: "Olise", clubId: 1, liId: 77 }, { name: "Ito", clubId: 1 }]);
  });
});

describe("a confirmed lineup", () => {
  it("is read name by name", () => {
    expect(lineupNames("Kobel – Gadou, Anton, N. Schlotterbeck – Ryerson")).toEqual(["Kobel", "Gadou", "Anton", "N. Schlotterbeck", "Ryerson"]);
    expect(lineupNames(undefined)).toEqual([]);
  });

  it("finds a player by his surname, short names and initials included", () => {
    const xi = lineupNames(lineupPost.lineup!.xi);
    expect(inLineup("Olise", xi)).toBe(true);
    expect(inLineup("Michael Olise", xi)).toBe(true);
    expect(inLineup("Stanisic", xi)).toBe(true);
    expect(inLineup("Jobe Bellingham", ["Jobe"])).toBe(true);
    expect(inLineup("El Aynaoui", ["El Aynaoui"])).toBe(true);
    expect(inLineup("Neil El Aynaoui", ["El Aynaoui"])).toBe(true);
    expect(inLineup("Felix Nmecha", xi)).toBe(true);
    // His brother is on the bench: the initial tells them apart when we know the first name.
    expect(inLineup("Karim Nmecha", xi)).toBe(false);
    expect(inLineup("Karim Nmecha", lineupNames(lineupPost.lineup!.bench))).toBe(true);
    expect(inLineup("Nmecha", xi)).toBe(true);
    expect(inLineup("Díaz", xi)).toBe(false);
    expect(inLineup("Brownlee", xi)).toBe(false);
    expect(inLineup("", xi)).toBe(false);
  });

  it("says where the watcher's players of that club are, squad and scout list as one", () => {
    const watcher: Watcher = { scout: [77, 78, 90], squad: [{ name: "Olise", clubId: 1 }, { name: "Karl", clubId: 1 }, { name: "Musiala", clubId: 1 }, { name: "Kobel", clubId: 2 }] };
    const where = lineupFor(lineupPost, watcher, names)!;
    expect(where).toEqual({ start: ["Olise", "Karl"], bench: ["Luis Díaz"], out: ["Musiala"] });
    expect(lineupNotice(lineupPost, where)).toEqual({ title: "Aufstellung FC Bayern München", body: "Startelf: Olise, Karl · Bank: Luis Díaz · Nicht im Kader: Musiala", article: 501 });
    expect(lineupFor(lineupPost, { scout: [90], squad: [{ name: "Kobel", clubId: 2 }] }, names)).toBeUndefined();
    expect(lineupFor(news, watcher, names)).toBeUndefined();
  });
});

describe("noticeFor", () => {
  const watcher: Watcher = { scout: [77], squad: [] };
  it("gives each kind only to a phone that wants it", () => {
    expect(noticeFor(news, { news: true, lineups: false }, watcher, names)).toEqual(newsNotice(news));
    expect(newsNotice(news)).toEqual({ title: "Michael Olise", body: "Olise fehlt im Training", article: 500 });
    expect(noticeFor(news, { news: false, lineups: true }, watcher, names)).toBeUndefined();
    expect(noticeFor(lineupPost, { news: true, lineups: false }, watcher, names)).toBeUndefined();
    expect(noticeFor(lineupPost, { news: false, lineups: true }, watcher, names)?.body).toBe("Startelf: Michael Olise");
    expect(noticeFor(news, { news: true, lineups: true }, nobody, names)).toBeUndefined();
  });
});

async function testKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  return { pem: `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`, publicKey: pair.publicKey };
}

describe("Apple's push service", () => {
  it("signs the provider token with the account's key", async () => {
    const { pem, publicKey } = await testKey();
    const token = await apnsToken({ key: pem, keyId: "KEY123", teamId: "TEAM456" }, 1_800_000_000_000);
    const [head, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM456", iat: 1_800_000_000 });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, Buffer.from(signature, "base64url"), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
  });

  const apns: Apns = { key: "", keyId: "K", teamId: "T", topic: "de.example.toninsider" };
  const notice = { title: "Michael Olise", body: "Olise fehlt im Training", article: 500 };

  it("sends the notice to the right one of Apple's two services, with the post to open", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => { calls.push({ url, init: init! }); return new Response(null, { status: 200 }); };
    expect(await sendNotice(fetchFn, apns, "JWT", { token: "ab", sandbox: false }, notice)).toBe("sent");
    expect(await sendNotice(fetchFn, apns, "JWT", { token: "cd", sandbox: true }, notice)).toBe("sent");
    expect(calls.map((c) => c.url)).toEqual(["https://api.push.apple.com/3/device/ab", "https://api.sandbox.push.apple.com/3/device/cd"]);
    expect(calls[0].init.headers).toMatchObject({ authorization: "bearer JWT", "apns-topic": "de.example.toninsider", "apns-push-type": "alert", "apns-collapse-id": "article-500" });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ aps: { alert: { title: "Michael Olise", body: "Olise fehlt im Training" }, sound: "default", "thread-id": "news" }, article: 500 });
  });

  it("tells a phone that is gone from a failure", async () => {
    const answer = (status: number, reason?: string) => async () => new Response(reason ? JSON.stringify({ reason }) : null, { status });
    expect(await sendNotice(answer(410, "Unregistered"), apns, "J", { token: "a", sandbox: false }, notice)).toBe("gone");
    expect(await sendNotice(answer(400, "BadDeviceToken"), apns, "J", { token: "a", sandbox: false }, notice)).toBe("gone");
    expect(await sendNotice(answer(403, "InvalidProviderToken"), apns, "J", { token: "a", sandbox: false }, notice)).toBe("failed");
    expect(await sendNotice(async () => { throw new Error("offline"); }, apns, "J", { token: "a", sandbox: false }, notice)).toBe("failed");
  });

  it("knows a device token", () => {
    expect(isDeviceToken("a".repeat(64))).toBe(true);
    expect(isDeviceToken("A1".repeat(40))).toBe(true);
    expect(isDeviceToken("a".repeat(63))).toBe(false);
    expect(isDeviceToken("z".repeat(64))).toBe(false);
    expect(isDeviceToken(123)).toBe(false);
  });
});

const hsv = { id: 9, slug: "hamburger-sv", name: "Hamburger SV" };
const b04 = { id: 4, slug: "bayer-04-leverkusen", name: "Bayer 04 Leverkusen" };
const derby: PushFixture = { home: hsv, away: b04, kickoff: "2026-12-05T14:30:00.000Z" };

describe("a result", () => {
  it("is told with the winner first, by the clubs' short names", () => {
    expect(resultTitle(derby, [1, 2])).toBe("Leverkusen gewinnt 2:1 gegen Hamburg");
    expect(resultTitle(derby, [3, 0])).toBe("Hamburg gewinnt 3:0 gegen Leverkusen");
    expect(resultTitle(derby, [1, 1])).toBe("Hamburg und Leverkusen trennen sich 1:1");
    expect(resultTitle({ ...derby, home: { id: 99, slug: "sv-neu", name: "SV Neu" } }, [1, 0])).toBe("SV Neu gewinnt 1:0 gegen Leverkusen");
  });

  it("says what the watcher's players of both clubs scored, the most first", () => {
    const finished: Finished = {
      score: [1, 2],
      home: { players: [{ name: "Glatzel", points: 54 }, { name: "Vuskovic" }] },
      away: { players: [{ name: "Schick", points: 200 }, { name: "Tah", points: 87 }, { name: "Grimaldo", points: 1 }] },
    };
    const names = { 300: { name: "Patrik Schick", club: 4 }, 301: { name: "Alejandro Grimaldo", club: 4 }, 302: { name: "Luka Vuskovic", club: 9 } };
    const watcher: Watcher = { scout: [300, 301, 302], squad: [{ name: "Schick", clubId: 4 }, { name: "Glatzel", clubId: 9 }, { name: "Olise", clubId: 1 }] };
    const mine = resultFor(derby, watcher, names, finished)!;
    // Schick is in the squad and scouted: once.
    expect(mine).toEqual([{ name: "Schick", points: 200 }, { name: "Glatzel", points: 54 }, { name: "Alejandro Grimaldo", points: 1 }, { name: "Luka Vuskovic" }]);
    expect(resultBody(mine)).toBe("Schick 200 · Glatzel 54 · Alejandro Grimaldo 1 Punkte · Luka Vuskovic ohne Einsatz");
    expect(resultBody([{ name: "Schick", points: 200 }])).toBe("Schick mit 200 Punkten");
    expect(resultBody([{ name: "Grimaldo", points: 1 }])).toBe("Grimaldo mit 1 Punkt");
    expect(resultBody([{ name: "Tah", points: -3 }])).toBe("Tah mit -3 Punkten");
    expect(resultBody([{ name: "Vuskovic" }])).toBe("Vuskovic ohne Einsatz");
    expect(resultFor(derby, { scout: [], squad: [{ name: "Olise", clubId: 1 }] }, names, finished)).toBeUndefined();
  });

  it("is looked for from the 105th minute after kickoff, for five hours", () => {
    const at = (minutes: number) => Date.parse(derby.kickoff) + minutes * 60_000;
    expect(endingMatches([derby], at(104))).toEqual([]);
    expect(endingMatches([derby], at(105))).toEqual([derby]);
    expect(endingMatches([derby], at(300))).toEqual([derby]);
    expect(endingMatches([derby], at(301))).toEqual([]);
    expect(endingMatches(undefined, at(120))).toEqual([]);
    expect(matchKey(derby)).toBe("hamburger-sv:bayer-04-leverkusen:2026-12-05T14:30:00.000Z");
  });
});

describe("pushRound", () => {
  /** D1 played by SQLite, with the real tables. */
  function d1() {
    const db = new DatabaseSync(":memory:");
    for (const file of ["0002_scout.sql", "0009_push.sql", "0010_push_web.sql", "0011_push_results.sql"]) db.exec(readFileSync(new URL(`../../migrations/${file}`, import.meta.url), "utf8"));
    const statement = (query: string, values: unknown[] = []) => ({
      bind: (...v: unknown[]) => statement(query, v),
      all: async <T>() => ({ results: db.prepare(query).all(...(values as never[])) as T[] }),
      run: async () => db.prepare(query).run(...(values as never[])),
    });
    return { raw: db, db: { prepare: (q: string) => statement(q), batch: async () => {} } };
  }
  const NOW = Date.parse("2026-12-05T14:00:00.000Z");
  const feedOf = (posts: PushPost[], generatedAt: string): PushFeed => ({ generatedAt, posts, names });
  let apns: Apns;
  beforeEach(async () => {
    forgetSeenFeed();
    apns = { key: (await testKey()).pem, keyId: "K", teamId: "T", topic: "de.example.toninsider" };
  });

  function setup() {
    const { raw, db } = d1();
    raw.exec(`INSERT INTO push_devices (token, owner, sandbox, news, lineups, updated_at) VALUES ('aa', 'anna', 0, 1, 1, 'x'), ('bb', 'ben', 1, 1, 0, 'x'), ('cc', 'cleo', 0, 1, 1, 'x');
      INSERT INTO scout (owner, player_id, added_at) VALUES ('anna', 77, 'x'), ('nobody', 77, 'x');
      INSERT INTO push_squad (owner, name, club_id, li_id) VALUES ('ben', 'Olise', 1, NULL), ('anna', 'Karl', 1, NULL), ('cleo', 'Kobel', 2, NULL);`);
    const sent: { url: string; body: { aps: { alert: { title: string; body: string } }; article: number } }[] = [];
    let status = 200;
    const fetchFn = async (url: string, init?: RequestInit) => { sent.push({ url, body: JSON.parse(init!.body as string) }); return new Response(status === 200 ? null : JSON.stringify({ reason: "Unregistered" }), { status }); };
    return { raw, db, sent, fetchFn, gone: () => { status = 410; } };
  }

  it("only notes what is there on the first look ever, then tells the right phones about what is new", async () => {
    const t = setup();
    const old: PushPost = { ...news, id: 400 };
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf([old], "g1") })).toBe(0);
    expect(t.sent).toEqual([]);

    const posts = [{ ...lineupPost, publishedAt: "2026-12-05T13:55:00.000Z" }, { ...news, publishedAt: "2026-12-05T13:50:00.000Z" }, old];
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf(posts, "g2") })).toBe(3);
    const got = t.sent.map((s) => [s.url.split("/").pop(), s.body.article, s.body.aps.alert.body]).sort();
    expect(got).toEqual([
      ["aa", 500, "Olise fehlt im Training"],
      // Anna scouts Olise and has Karl: both in the eleven. Ben wants no lineups, Cleo has nobody at Bayern.
      ["aa", 501, "Startelf: Karl, Michael Olise"],
      ["bb", 500, "Olise fehlt im Training"],
    ]);
    expect(t.sent.find((s) => s.url.endsWith("/bb"))!.url).toContain("api.sandbox.push.apple.com");

    // The same feed again, and a new build without new posts: nobody hears twice.
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf(posts, "g2") })).toBe(0);
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf(posts, "g3") })).toBe(0);
    expect(t.sent).toHaveLength(3);
  });

  it("says nothing about a post that is hours old, and forgets a phone Apple no longer knows", async () => {
    const t = setup();
    await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf([{ ...news, id: 400 }], "g1") });
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf([{ ...news, id: 401, publishedAt: "2026-12-05T11:00:00.000Z" }], "g2") })).toBe(0);
    t.gone();
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => feedOf([{ ...news, id: 402, publishedAt: "2026-12-05T13:59:00.000Z" }], "g3") })).toBe(0);
    expect((t.raw.prepare("SELECT token FROM push_devices ORDER BY token").all() as { token: string }[]).map((r) => r.token)).toEqual(["cc"]);
  });

  it("tells browsers the same way, each by its own push service, and does nothing without a key", async () => {
    const t = setup();
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = Buffer.from((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer).toString("base64url");
    const insert = t.raw.prepare("INSERT INTO push_web (endpoint, owner, p256dh, auth, origin, news, lineups, updated_at) VALUES (?, ?, ?, ?, 'https://example.org', ?, 1, 'x')");
    insert.run("https://fcm.googleapis.com/fcm/send/anna", "anna", p256dh, Buffer.alloc(16, 1).toString("base64url"), 1);
    insert.run("https://web.push.apple.com/cleo", "cleo", p256dh, Buffer.alloc(16, 2).toString("base64url"), 1);
    const signing = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", signing.privateKey);
    const vapid = { kty: "EC" as const, crv: "P-256" as const, x: jwk.x!, y: jwk.y!, d: jwk.d! };
    const urls: string[] = [];
    const fetchFn = async (url: string) => { urls.push(url); return new Response(null, { status: url.includes("web.push.apple.com") ? 410 : 201 }); };
    const fresh = (id: number, club = bayern): PushPost => ({ ...news, id, club, publishedAt: "2026-12-05T13:59:00.000Z" });

    expect(await pushRound({ db: t.db, fetchFn, now: NOW, feed: async () => feedOf([fresh(600)], "g1") })).toBe(0);
    expect(await pushRound({ db: t.db, vapid, fetchFn, now: NOW, feed: async () => feedOf([{ ...news, id: 400 }], "g1") })).toBe(0);
    // Only browsers: the phones aren't even asked for. Anna scouts Olise; Cleo has nobody at Bayern.
    expect(await pushRound({ db: t.db, vapid, fetchFn, now: NOW, feed: async () => feedOf([fresh(601)], "g2") })).toBe(1);
    expect(urls).toEqual(["https://fcm.googleapis.com/fcm/send/anna"]);
    // A browser that unsubscribed is forgotten.
    t.raw.exec("INSERT INTO scout (owner, player_id, added_at) VALUES ('cleo', 77, 'x')");
    // With both keys: the three phones (Anna's, Ben's, now Cleo's too) and Anna's browser; Cleo's browser is gone.
    expect(await pushRound({ db: t.db, vapid, apns, fetchFn, now: NOW, feed: async () => feedOf([fresh(602)], "g3") })).toBe(4);
    expect((t.raw.prepare("SELECT owner FROM push_web").all() as { owner: string }[]).map((r) => r.owner)).toEqual(["anna"]);
  });

  it("tells who wants results how a finished game ended and what their players scored, once", async () => {
    const t = setup();
    t.raw.exec(`UPDATE push_devices SET results = 1 WHERE token IN ('aa', 'cc');
      INSERT INTO push_squad (owner, name, club_id, li_id) VALUES ('anna', 'Schick', 4, NULL), ('ben', 'Tah', 4, NULL);`);
    const finishedGame: Finished = { score: [1, 2], home: { players: [] }, away: { players: [{ name: "Schick", points: 200 }, { name: "Tah", points: 87 }] } };
    const report: PushPost = { id: 700, headline: "Schick-Doppelpack: Bayer siegt in Hamburg", publishedAt: "2026-12-05T16:25:00.000Z", club: b04 };
    const feed: PushFeed = { generatedAt: "g", posts: [report], names, fixtures: [derby] };
    const asked: string[] = [];
    const round = (finished: Finished | undefined, now: number) => pushResults({
      db: t.db, apns, feed, fetchFn: t.fetchFn, now, finished: async (f) => { asked.push(matchKey(f)); return finished; },
    });
    const at = (minutes: number) => Date.parse(derby.kickoff) + minutes * 60_000;

    // Too early to be over: nobody is even asked. Then still running: asked, nothing told.
    expect(await round(finishedGame, at(90))).toBe(0);
    expect(asked).toEqual([]);
    expect(await round(undefined, at(106))).toBe(0);
    expect(t.sent).toEqual([]);
    // Over: Anna has Schick and wants results. Ben has Tah but didn't ask for them; Cleo has nobody there.
    expect(await round(finishedGame, at(112))).toBe(1);
    expect(t.sent.map((s) => [s.url.split("/").pop(), s.body.aps.alert.title, s.body.aps.alert.body, s.body.article])).toEqual([
      ["aa", "Leverkusen gewinnt 2:1 gegen Hamburg", "Schick mit 200 Punkten", 700],
    ]);
    // The next look: told already, nobody asked again.
    asked.length = 0;
    expect(await round(finishedGame, at(113))).toBe(0);
    expect(asked).toEqual([]);
    expect(t.sent).toHaveLength(1);
    // Nothing without a key or a feed.
    expect(await pushResults({ db: t.db, feed, finished: async () => finishedGame, now: at(112) })).toBe(0);
    expect(await pushResults({ db: t.db, apns, feed: undefined, finished: async () => finishedGame, now: at(112) })).toBe(0);
  });

  it("does nothing without a feed", async () => {
    const t = setup();
    expect(await pushRound({ db: t.db, apns, fetchFn: t.fetchFn, now: NOW, feed: async () => undefined })).toBe(0);
  });
});

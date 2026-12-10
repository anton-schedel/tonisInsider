export const KICKBASE_API = "https://api.kickbase.com";
const TIMEOUT_MS = 8000;

/** Kickbase rejected the credentials or the token (HTTP 401). */
export class KickbaseAuthError extends Error {}
/**
 * Kickbase refused the token: an empty HTTP 403 on a call with one (missing, expired or revoked; a wrong password
 * is still a 401). Worth logging in again — but it says nothing about the password, so a fresh token refused as
 * well means Kickbase isn't usable right now, not that the user is signed out.
 */
export class KickbaseTokenError extends KickbaseAuthError {}
/** Kickbase is unreachable or answered unexpectedly. */
export class KickbaseUnavailableError extends Error {}

export type KbLogin = { token: string; expires: string; userId: string; name: string };
export type KbLeague = { id: string; name: string };
/**
 * A player's match today from Kickbase's team center: state 0 = not started, 1 = running, 2 = over. points are
 * the live Kickbase points (missing until he gets any, and for players who didn't play).
 */
export type KbLive = { state: 0 | 1 | 2; points?: number; minute?: number; kickoff?: string };
/** pos: 1 = TW, 2 = ABW, 3 = MF, 4 = ST */
export type KbPlayer = { id: string; name: string; teamId: string; position: 1 | 2 | 3 | 4; image?: string; live?: KbLive };
/** played: Bundesliga matches played so far (from the table). */
export type KbTeam = { id: string; name: string; played?: number };

type Fetch = typeof fetch;

async function call<T>(fetchFn: Fetch, path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetchFn(`${KICKBASE_API}${path}`, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new KickbaseUnavailableError("network error or timeout");
  }
  // 401: credentials or token invalid. A 403 with a token: the token was refused (a new login is tried, see
  // KickbaseTokenError); without one (the login) it can also be a WAF or rate limit and logs nobody out.
  if (res.status === 401) throw new KickbaseAuthError(`HTTP ${res.status}`);
  if (res.status === 403 && init.token) throw new KickbaseTokenError(`HTTP ${res.status}`);
  if (!res.ok) throw new KickbaseUnavailableError(`HTTP ${res.status}`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new KickbaseUnavailableError("invalid JSON");
  }
}

export async function login(fetchFn: Fetch, email: string, password: string): Promise<KbLogin> {
  const r = await call<{ tkn?: string; tknex?: string; u?: { id?: string; name?: string } }>(fetchFn, "/v4/user/login", {
    method: "POST",
    body: { em: email, pass: password, loy: false, rep: {} },
  });
  if (!r.tkn) throw new KickbaseUnavailableError("login response without token");
  return { token: r.tkn, expires: r.tknex ?? new Date(Date.now() + 86_400_000).toISOString(), userId: r.u?.id ?? "", name: r.u?.name ?? "" };
}

export async function leagues(fetchFn: Fetch, token: string): Promise<KbLeague[]> {
  const r = await call<{ it?: { i: string; n: string }[] }>(fetchFn, "/v4/leagues/selection", { token });
  return (r.it ?? []).map((l) => ({ id: String(l.i), name: l.n }));
}

type ApiPlayer = { i: string; n: string; tid: string; pos: number; pim?: string; p?: number; mst?: number; mt?: number; md?: string };

function toPlayer(p: ApiPlayer): KbPlayer {
  return {
    id: String(p.i),
    name: p.n,
    teamId: String(p.tid),
    position: ([1, 2, 3, 4].includes(p.pos) ? p.pos : 3) as KbPlayer["position"],
    image: p.pim ? `https://kickbase.b-cdn.net/${p.pim}` : undefined,
    ...(p.mst !== undefined ? { live: toLive(p) } : {}),
  };
}

/** A match counts as running for this long after kickoff when Kickbase's own state doesn't say (matchState). */
const RUNNING_MS = 3 * 3600_000;

/**
 * The state of a match from Kickbase's number and its kickoff. Kickbase says 1 (running) and 2 (over), but a
 * running match can come with another number while its points already count (Bremen – HSV, 22.11.2026: "not
 * started" through the second half): from kickoff on, for three hours, anything but "over" is a running match.
 */
export function matchState(raw: number | undefined, kickoff: string | undefined, now = Date.now()): KbLive["state"] {
  if (raw === 1 || raw === 2) return raw;
  const at = Date.parse(kickoff ?? "");
  return at <= now && now < at + RUNNING_MS ? 1 : 0;
}

function toLive(p: ApiPlayer): KbLive {
  const state = matchState(p.mst, p.md);
  return {
    state,
    ...(typeof p.p === "number" ? { points: p.p } : {}),
    ...(state === 1 && typeof p.mt === "number" ? { minute: p.mt } : {}),
    ...(p.md ? { kickoff: p.md } : {}),
  };
}

export async function squad(fetchFn: Fetch, token: string, leagueId: string): Promise<KbPlayer[]> {
  const r = await call<{ it?: ApiPlayer[] }>(fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/squad`, { token });
  return (r.it ?? []).map(toPlayer);
}

/**
 * The manager's Kickbase lineup: starting XI (lp) and the rest of the squad (nlp), with each player's live
 * match state, and the XI's points on this matchday (p).
 */
export async function myEleven(fetchFn: Fetch, token: string, leagueId: string): Promise<{ starters: KbPlayer[]; bench: KbPlayer[]; points?: number }> {
  const r = await call<{ lp?: ApiPlayer[]; nlp?: ApiPlayer[]; p?: number }>(
    fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/teamcenter/myeleven`, { token },
  );
  return { starters: (r.lp ?? []).map(toPlayer), bench: (r.nlp ?? []).map(toPlayer), ...(typeof r.p === "number" ? { points: r.p } : {}) };
}

/** All player names of a Bundesliga club (Kickbase display names), used to detect same-surname teammates. */
export async function teamRoster(fetchFn: Fetch, token: string, teamId: string): Promise<string[]> {
  const r = await call<{ it?: { n: string }[] }>(fetchFn, `/v4/competitions/1/teams/${encodeURIComponent(teamId)}/teamprofile`, { token });
  return (r.it ?? []).map((p) => p.n);
}

/** A Bundesliga club's players with their Kickbase ids and positions (1 = TW … 4 = ST). */
export async function teamSquad(fetchFn: Fetch, token: string, teamId: string): Promise<{ id: string; name: string; position: number }[]> {
  const r = await call<{ it?: { i: string; n: string; pos: number }[] }>(fetchFn, `/v4/competitions/1/teams/${encodeURIComponent(teamId)}/teamprofile`, { token });
  return (r.it ?? []).map((p) => ({ id: String(p.i), name: p.n, position: p.pos }));
}

/**
 * A player's Bundesliga matches this season, played or not (Kickbase's "performance"): t1 is the home team; goals,
 * points and minutes only once the match has started. state: 0 = not started, 1 = running, 2 = over.
 */
export type KbPerfMatch = {
  day: number; matchId: string; date: string; home: string; away: string; homeGoals?: number; awayGoals?: number;
  /** The player's club in that match (he may have moved since). */
  team?: string;
  points?: number; minutes?: number; state: number;
};

export async function performance(fetchFn: Fetch, token: string, playerId: string): Promise<{ season: string; matches: KbPerfMatch[] }> {
  const r = await call<{ it?: { ti: string; ph?: { mi: string; day: number; md: string; t1: string; t2: string; t1g?: number | null; t2g?: number | null; pt?: string | null; p?: number | null; mp?: string | null; mdst?: number }[] }[] }>(
    fetchFn, `/v4/competitions/1/players/${encodeURIComponent(playerId)}/performance`, { token },
  );
  // Grouped by season ("2026/2027"): this season is the latest.
  const season = [...(r.it ?? [])].sort((a, b) => a.ti.localeCompare(b.ti)).at(-1);
  return { season: season?.ti ?? "", matches: (season?.ph ?? []).map((m) => ({
    day: m.day, matchId: String(m.mi), date: m.md, home: String(m.t1), away: String(m.t2),
    ...(m.pt ? { team: String(m.pt) } : {}),
    ...(typeof m.t1g === "number" ? { homeGoals: m.t1g } : {}),
    ...(typeof m.t2g === "number" ? { awayGoals: m.t2g } : {}),
    ...(typeof m.p === "number" ? { points: m.p } : {}),
    ...(m.mp ? { minutes: parseInt(m.mp, 10) } : {}),
    state: m.mdst ?? 0,
  })) };
}

export async function clubTable(fetchFn: Fetch, token: string): Promise<KbTeam[]> {
  const r = await call<{ it?: { tid: string; tn: string; mc?: number }[] }>(fetchFn, "/v4/competitions/1/table", { token });
  return (r.it ?? []).map((t) => ({ id: String(t.tid), name: t.tn, ...(typeof t.mc === "number" ? { played: t.mc } : {}) }));
}

/** A club's players and their Kickbase points on the current matchday (none before kickoff), and its match. */
export type KbTeamCenter = { live: Omit<KbLive, "points">; matchId?: string; players: { id: string; name: string; points?: number }[] };

export async function teamCenter(fetchFn: Fetch, token: string, teamId: string): Promise<KbTeamCenter> {
  const r = await call<{
    ma?: { mi?: string; st?: number; mt?: number; dt?: string };
    it?: { i: string; n: string; p?: number }[];
  }>(fetchFn, `/v4/competitions/1/teams/${encodeURIComponent(teamId)}/teamcenter`, { token });
  const state = matchState(r.ma?.st, r.ma?.dt);
  return {
    live: { state, ...(state === 1 && typeof r.ma?.mt === "number" ? { minute: r.ma.mt } : {}), ...(r.ma?.dt ? { kickoff: r.ma.dt } : {}) },
    ...(r.ma?.mi ? { matchId: String(r.ma.mi) } : {}),
    players: (r.it ?? []).map((p) => ({ id: String(p.i), name: p.n, ...(typeof p.p === "number" ? { points: p.p } : {}) })),
  };
}

/** One action that earned or cost a player points (type: Kickbase event type id). */
export type KbEvent = { type: number; points: number; minute?: number };

/**
 * A player's match on the current matchday (or the match `matchId`; Kickbase ignores a "day" parameter and answers
 * with the current match): state, points and every action behind them.
 */
export async function playerCenter(fetchFn: Fetch, token: string, playerId: string, matchId?: string): Promise<{ live: KbLive; events: KbEvent[] }> {
  const r = await call<ApiPlayer & { events?: { eti: number; p: number; mt?: number }[] }>(
    fetchFn, `/v4/competitions/1/playercenter/${encodeURIComponent(playerId)}${matchId ? `?matchId=${encodeURIComponent(matchId)}` : ""}`, { token },
  );
  return {
    live: toLive(r),
    events: (r.events ?? []).map((e) => ({ type: e.eti, points: e.p, ...(typeof e.mt === "number" ? { minute: e.mt } : {}) })),
  };
}

/** Kickbase's names of the event types ("Pass vorderes Drittel"), in German. */
export async function eventTypes(fetchFn: Fetch, token: string): Promise<Map<number, string>> {
  let res: Response;
  try {
    res = await fetchFn(`${KICKBASE_API}/v4/live/eventtypes`, {
      headers: { accept: "application/json", "accept-language": "de-DE", authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new KickbaseUnavailableError("network error or timeout");
  }
  if (res.status === 401) throw new KickbaseAuthError(`HTTP ${res.status}`);
  if (res.status === 403) throw new KickbaseTokenError(`HTTP ${res.status}`);
  if (!res.ok) throw new KickbaseUnavailableError(`HTTP ${res.status}`);
  const r = (await res.json().catch(() => ({}))) as { it?: { i: number; ti: string }[] };
  return new Map((r.it ?? []).map((t) => [t.i, t.ti]));
}

/** A substitution: who came on (with his photo) for whom, and when. */
export type KbSub = { teamId: string; minute: number; inId: string; inName: string; inPhoto?: string; outName: string };

/** A match's starting elevens (names, by Kickbase club id) and its substitutions so far. */
export async function matchDetails(fetchFn: Fetch, token: string, matchId: string): Promise<{ starters: Record<string, string[]>; subs: KbSub[] }> {
  type Side = { i: number | string; n: string }[];
  const r = await call<{
    t1?: string; t2?: string; t1lp?: Side; t2lp?: Side;
    events?: { pi?: string; pn?: string; tid?: string; ke?: number; mt?: number; pim?: string; rev?: { pn?: string; ke?: number } }[];
  }>(fetchFn, `/v4/matches/${encodeURIComponent(matchId)}/details`, { token });
  const starters: Record<string, string[]> = {};
  if (r.t1) starters[String(r.t1)] = (r.t1lp ?? []).map((p) => p.n);
  if (r.t2) starters[String(r.t2)] = (r.t2lp ?? []).map((p) => p.n);
  // Event 8 is "came on", its reverse (9) "went off".
  const subs = (r.events ?? []).flatMap((e) =>
    e.ke === 8 && e.pi && e.pn && e.rev?.pn && e.tid
      ? [{ teamId: String(e.tid), minute: e.mt ?? 0, inId: String(e.pi), inName: e.pn, outName: e.rev.pn, ...(e.pim ? { inPhoto: `https://kickbase.b-cdn.net/${e.pim}` } : {}) }]
      : [],
  );
  return { starters, subs: subs.sort((a, b) => a.minute - b.minute) };
}

// ---------- A league's managers (lib/leagueMoney.ts) ----------

/**
 * The league's managers with their team values, and the matchday Kickbase is on. points and place: the season's
 * table; lineup: the players of the eleven he fielded on that matchday (Kickbase ids) — the last one, not the one
 * he has set up for the next: Kickbase shows nobody another manager's coming eleven (your own: myEleven).
 */
export type KbRanking = { name: string; day: number; managers: { id: string; name: string; teamValue: number; picture?: string; points?: number; place?: number; lineup?: string[] }[] };

export async function ranking(fetchFn: Fetch, token: string, leagueId: string): Promise<KbRanking> {
  const r = await call<{ ti?: string; day?: number; us?: { i: string; n: string; tv?: number; uim?: string; sp?: number; spl?: number; lp?: (string | number)[] }[] }>(
    fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/ranking`, { token },
  );
  return { name: r.ti ?? "", day: r.day ?? 0, managers: (r.us ?? []).map((u) => ({
    id: String(u.i), name: u.n.trim(), teamValue: u.tv ?? 0,
    ...(u.uim ? { picture: `https://kickbase.b-cdn.net/${u.uim}` } : {}),
    ...(typeof u.sp === "number" ? { points: u.sp } : {}),
    ...(typeof u.spl === "number" ? { place: u.spl } : {}),
    ...(u.lp?.length ? { lineup: u.lp.map(String) } : {}),
  })) };
}

/** What everyone started with, and since when the logged-in manager is in the league. */
export async function leagueStart(fetchFn: Fetch, token: string, leagueId: string): Promise<{ startBudget: number; joined: string }> {
  const r = await call<{ b?: number; dt?: string }>(fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/overview?includeManagersAndBattles=true`, { token });
  if (typeof r.b !== "number" || !r.dt) throw new KickbaseUnavailableError("overview without budget");
  return { startBudget: r.b, joined: r.dt };
}

/** The logged-in manager's own balance. */
export async function myBalance(fetchFn: Fetch, token: string, leagueId: string): Promise<number | undefined> {
  const r = await call<{ b?: number }>(fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/me`, { token });
  return typeof r.b === "number" ? r.b : undefined;
}

export const TRANSFER_PAGE = 25;
/** One buy (tty 1) or sale of a manager; other: the manager on the other side (none: Kickbase itself). */
export type KbTransfer = { player: string; name?: string; buy: boolean; price: number; at: string; other?: string };

/** A manager's transfers, newest first, 25 from `start` on. */
export async function managerTransfers(fetchFn: Fetch, token: string, leagueId: string, managerId: string, start: number): Promise<KbTransfer[]> {
  const r = await call<{ it?: { pi: string; pn?: string; tty: number; trp: number; dt: string; othnm?: string }[] }>(
    fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/managers/${encodeURIComponent(managerId)}/transfer?start=${start}`, { token },
  );
  return (r.it ?? []).map((t) => ({ player: String(t.pi), ...(t.pn ? { name: t.pn } : {}), buy: t.tty === 1, price: t.trp, at: t.dt, ...(t.othnm ? { other: t.othnm } : {}) }));
}

/** Kickbase's mark for a goal among a lineup player's events (k). */
const GOAL = 1;

/**
 * A manager's eleven on a matchday with each player's points and goals. over: every one of them has played his
 * match (false for an empty eleven).
 */
export async function managerLineup(fetchFn: Fetch, token: string, leagueId: string, managerId: string, day: number): Promise<{ players: { id: string; points: number; goals: number }[]; over: boolean }> {
  const r = await call<{ lp?: { i: string; p?: number; k?: number[]; mst?: number }[] }>(
    fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/users/${encodeURIComponent(managerId)}/teamcenter?dayNumber=${day}`, { token },
  );
  const lp = r.lp ?? [];
  return {
    players: lp.map((p) => ({ id: String(p.i), points: p.p ?? 0, goals: (p.k ?? []).filter((k) => k === GOAL).length })),
    over: lp.length > 0 && lp.every((p) => p.mst === 2),
  };
}

/**
 * Another manager's squad. average: his points per game this season; fitness: Kickbase's own status of him
 * (0 fit, 1 injured, 2 knocked, 4 rebuilding, 8 and above suspended or away).
 */
export type KbSquadPlayer = KbPlayer & { average: number; fitness: number };

export async function managerSquad(fetchFn: Fetch, token: string, leagueId: string, managerId: string): Promise<KbSquadPlayer[]> {
  const r = await call<{ it?: { pi: string; pn: string; tid: string; pos: number; pim?: string; ap?: number; st?: number }[] }>(
    fetchFn, `/v4/leagues/${encodeURIComponent(leagueId)}/managers/${encodeURIComponent(managerId)}/squad`, { token },
  );
  return (r.it ?? []).map((p) => ({ ...toPlayer({ i: p.pi, n: p.pn, tid: p.tid, pos: p.pos, pim: p.pim }), average: p.ap ?? 0, fitness: p.st ?? 0 }));
}

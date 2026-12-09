// Reads what lib/leagueMoney.ts reckons with from Kickbase, a little per request: a league's whole history is a few
// hundred calls (every manager's transfers, 25 at a time, and his eleven of every matchday), more than one Worker
// request may make. What was read is kept (D1, league_money): past matchdays and old transfers never change, so
// after the first time a look costs one call per manager for his new transfers, and the running matchday's elevens.
import { TRANSFER_PAGE, type KbRanking, type KbTransfer } from "./kickbase.ts";
import { bidPattern, tradeLine, tradeStats, type BidPattern } from "./leagueBids.ts";
import { bestOfDays, ghostBuys, leagueMoney, mio, withBonuses, type LineupPlayer, type ManagerBalance, type Transfer } from "./leagueMoney.ts";

/** 2: transfers carry the player's name. */
export const STATE_VERSION = 2;

export type LeagueState = {
  version: typeof STATE_VERSION;
  startBudget: number;
  /** Since when the manager who read the league first is in it (a league has no founding date to read). */
  created: string;
  managers: Record<string, { transfers: Transfer[]; complete: boolean; days: Record<number, LineupPlayer[]> }>;
};

export type LeagueApi = {
  ranking(): Promise<KbRanking>;
  start(): Promise<{ startBudget: number; joined: string }>;
  transfers(manager: string, start: number): Promise<KbTransfer[]>;
  lineup(manager: string, day: number): Promise<{ players: LineupPlayer[]; over: boolean }>;
};

export type Advance = {
  state: LeagueState; changed: boolean; ranking: KbRanking;
  /** Everything is read: the balances can be reckoned. Else: call again (progress, 0–1, says how far it is). */
  done: boolean; progress: number;
  /** The running matchday's elevens, once all of them have played (it is paid then, but may still be corrected). */
  current?: Record<string, LineupPlayer[]>;
};

const key = (t: { at: string; player: string; buy: boolean }) => `${t.at}|${t.player}|${t.buy ? 1 : 0}`;
const toTransfer = (t: KbTransfer): Transfer => ({ player: t.player, buy: t.buy, price: t.price, at: t.at, market: !t.other, ...(t.name ? { name: t.name } : {}) });

/** At most this many calls to Kickbase at once. */
const AT_ONCE = 4;

async function pooled(jobs: (() => Promise<void>)[]): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, async () => {
    while (next < jobs.length) await jobs[next++]();
  }));
}

/**
 * One step: reads on with at most `budget` calls (besides the ranking). First what is missing of the past, then,
 * with everything there, what may be new: each manager's latest transfers and the running matchday.
 */
export async function advance(prev: LeagueState | undefined, api: LeagueApi, budget: number): Promise<Advance> {
  const ranking = await api.ranking();
  let left = budget, changed = false;
  const take = () => left > 0 && (left--, true);

  let state = prev;
  if (!state) {
    take();
    const { startBudget, joined } = await api.start();
    state = { version: STATE_VERSION, startBudget, created: joined, managers: {} };
    changed = true;
  }
  const managers = state.managers;
  for (const m of ranking.managers) managers[m.id] ??= { transfers: [], complete: false, days: {} };
  const ids = ranking.managers.map((m) => m.id);
  const pastDays = Array.from({ length: Math.max(0, ranking.day - 1) }, (_, i) => i + 1);

  /** Adds a page's transfers; how many of them were new. */
  const add = (id: string, page: KbTransfer[]) => {
    const known = new Set(managers[id].transfers.map(key));
    const fresh = page.filter((t) => !known.has(key(t)));
    if (fresh.length) { managers[id].transfers.push(...fresh.map(toTransfer)); changed = true; }
    return fresh.length;
  };

  // The past: managers whose transfers aren't all read (from where the last step stopped), and missing elevens.
  const wasComplete = new Set(ids.filter((id) => managers[id].complete));
  await pooled([
    ...ids.filter((id) => !managers[id].complete).map((id) => async () => {
      for (let start = managers[id].transfers.length; take(); ) {
        const page = await api.transfers(id, start);
        add(id, page);
        start += page.length;
        if (page.length < TRANSFER_PAGE) { managers[id].complete = true; changed = true; break; }
      }
    }),
    ...ids.flatMap((id) => pastDays.filter((day) => !managers[id].days[day]).map((day) => async () => {
      if (!take()) return;
      managers[id].days[day] = (await api.lineup(id, day)).players;
      changed = true;
    })),
  ]);
  const total = ids.length * (pastDays.length + 1);
  const have = ids.reduce((n, id) => n + (managers[id].complete ? 1 : 0) + pastDays.filter((day) => managers[id].days[day]).length, 0);
  const waiting = { state, changed, ranking, done: false, progress: total ? have / total : 1 };
  if (have < total) return waiting;

  // The present: new transfers (newest first, until a page holds a known one) and the running matchday's elevens.
  if (left < wasComplete.size + (ranking.day > 0 ? ids.length : 0)) return waiting;
  let short = false;
  const current: Record<string, { players: LineupPlayer[]; over: boolean }> = {};
  await pooled([
    ...[...wasComplete].map((id) => async () => {
      for (let start = 0; ; start += TRANSFER_PAGE) {
        if (!take()) { short = true; return; }
        const page = await api.transfers(id, start);
        if (add(id, page) < page.length || page.length < TRANSFER_PAGE) return;
      }
    }),
    ...(ranking.day > 0 ? ids : []).map((id) => async () => {
      if (!take()) { short = true; return; }
      current[id] = await api.lineup(id, ranking.day);
    }),
  ]);
  if (short) return { ...waiting, changed };
  const playing = Object.values(current).filter((l) => l.players.length);
  const over = playing.length > 0 && playing.every((l) => l.over);
  return {
    state, changed, ranking, done: true, progress: 1,
    ...(over ? { current: Object.fromEntries(Object.entries(current).map(([id, l]) => [id, l.players])) } : {}),
  };
}

/**
 * active: he has a team or has fielded one (a league's idle founder account has neither). seasonPoints and
 * place: the season's table. bids: the habit in what he pays (lib/leagueBids.ts); trade: what his trading comes to;
 * dearest: his most expensive buy.
 */
export type LeagueManager = ManagerBalance & {
  me: boolean; active: boolean; picture?: string; seasonPoints?: number; place?: number;
  bids?: BidPattern; trade?: string; dearest?: string;
};

export type LeagueView = {
  name: string;
  /** The last matchday that is reckoned with. */
  day: number;
  /** The active managers richest first, then the idle ones. */
  managers: LeagueManager[];
  /** What stands out, in sentences. */
  notes: string[];
};

const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} und ${names.at(-1)}`);

/** What stands out among the active managers: who is below zero, who can outbid you, who has the least room. */
export function leagueNotes(managers: LeagueManager[]): string[] {
  const active = managers.filter((m) => m.active);
  const others = active.filter((m) => !m.me), me = active.find((m) => m.me);
  const notes: string[] = [];
  const minus = [...active].filter((m) => m.cash < 0).sort((a, b) => a.cash - b.cash);
  if (minus.length) {
    notes.push(`Im Minus: ${listed(minus.map((m) => `${m.me ? "du" : m.name} (${mio(m.cash)})`))}. Wer zum Anpfiff im Minus ist, bekommt keine Punkte.`);
  }
  if (me && others.length) {
    const more = others.filter((m) => m.room > me.room).sort((a, b) => b.room - a.room);
    notes.push(more.length
      ? `Mehr als du (${mio(me.room)}) ${more.length === 1 ? "kann" : "können"} bieten: ${listed(more.map((m) => `${m.name} (${mio(m.room)})`))}.`
      : `Niemand kann mehr bieten als du (${mio(me.room)}).`);
  }
  const tight = [...others].sort((a, b) => a.room - b.room)[0];
  if (tight && others.length > 1) notes.push(`Den kleinsten Spielraum hat ${tight.name} (${tight.room > 0 ? `noch ${mio(tight.room)}` : "nichts mehr"}).`);
  return notes;
}

/** The balances from a league read to its end, richest first. me: the logged-in manager and Kickbase's balance of him. */
export function leagueView(
  step: Pick<Advance, "state" | "ranking" | "current">, me: { id: string; cash?: number },
  history: Record<string, { games: { day: number; points: number }[] }> | undefined, now: number,
  /** Every manager's players now (Kickbase ids), where they could be read. */
  squads: Record<string, string[]> = {},
): LeagueView {
  const { state, ranking, current } = step;
  const firsts = Object.values(state.managers).flatMap((m) => m.transfers.map((t) => t.at));
  const rows = leagueMoney({
    startBudget: state.startBudget,
    created: [state.created, ...firsts].sort()[0],
    managers: ranking.managers.map((m) => ({
      id: m.id, name: m.name, teamValue: m.teamValue,
      transfers: state.managers[m.id]?.transfers ?? [],
      days: { ...state.managers[m.id]?.days, ...(current?.[m.id] ? { [ranking.day]: current[m.id] } : {}) },
      ...(squads[m.id] ? { squad: squads[m.id] } : {}),
    })),
    bestOfDay: history ? bestOfDays(history) : undefined,
    now,
  });
  const balances = withBonuses(rows, me.cash === undefined ? undefined : { id: me.id, cash: me.cash });
  const ranked = new Map(ranking.managers.map((m) => [m.id, m]));
  const habits = (id: string): Pick<LeagueManager, "bids" | "trade" | "dearest"> => {
    const all = state.managers[id]?.transfers ?? [];
    // Without the buys that can't have stood: a 50 M "bid" for a 500k keeper is no habit.
    const ghosts = new Set(squads[id] ? ghostBuys(all, squads[id]) : []);
    const real = all.filter((t) => !ghosts.has(t));
    const stats = tradeStats(real);
    const bids = bidPattern(real.filter((t) => t.buy && t.market).map((t) => t.price));
    const trade = tradeLine(stats);
    return { ...(bids ? { bids } : {}), ...(trade ? { trade } : {}), ...(stats.dearest?.name ? { dearest: `${stats.dearest.name}, ${mio(stats.dearest.price)}` } : {}) };
  };
  const managers = balances
    .map((b) => ({ ...b, ...habits(b.id), me: b.id === me.id, picture: ranked.get(b.id)?.picture, seasonPoints: ranked.get(b.id)?.points, place: ranked.get(b.id)?.place, active: b.teamValue > 0 || Object.values(state.managers[b.id]?.days ?? {}).some((xi) => xi.length > 0) }))
    .sort((a, b) => Number(b.active) - Number(a.active) || b.cash - a.cash);
  return { name: ranking.name, day: current ? ranking.day : Math.max(0, ranking.day - 1), managers, notes: leagueNotes(managers) };
}

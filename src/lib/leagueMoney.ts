// What every manager of a Kickbase league has in the bank, replayed from what the league shows of him: his transfers
// since the league began, his lineups' points and the rewards Kickbase pays for achievements. Kickbase tells a
// manager only his own balance; the others' follow from the same rules (checked against one real account, 12/2026:
// start + transfers + points + achievements + login bonuses gave the real balance).

/** One buy or sale. market: with Kickbase itself (not with another manager). name: the player's. */
export type Transfer = { player: string; buy: boolean; price: number; at: string; market: boolean; name?: string };
/** A player of a manager's eleven on one matchday. goals: how many he scored. */
export type LineupPlayer = { id: string; points: number; goals: number };

export type ManagerInput = {
  id: string; name: string;
  /** His squad's market value now. */
  teamValue: number;
  transfers: Transfer[];
  /** His eleven on each matchday that is over. */
  days: Record<number, LineupPlayer[]>;
  /** The players he has now (Kickbase ids), where known: what his transfers are checked against. */
  squad?: string[];
};

export type LeagueInput = {
  startBudget: number;
  /** When the league began (bonuses count from a manager's first transfer, else from here). */
  created: string;
  managers: ManagerInput[];
  /** The Bundesliga's best player(s) of each matchday (Kickbase ids), where known. */
  bestOfDay?: Record<number, string[]>;
  now: number;
};

/** One kind of reward: how often it was earned and what that paid in all. */
export type Reward = { label: string; count: number; amount: number };

export type ManagerMoney = {
  id: string; name: string; teamValue: number;
  start: number;
  /** Sales minus buys. */
  transfers: number;
  /** Buys that can't have stood (ghostBuys), taken back. */
  undone: number;
  /** 1,000 per point of his elevens. */
  points: number;
  rewards: Reward[];
  /** Days he could have collected the daily bonus. */
  bonusDays: number;
  /** Everything above but the bonuses. */
  base: number;
};

export const PER_POINT = 1000;
export const DAILY_BONUS = 100_000;
/** Kickbase lets a balance go this far below zero, as a share of the team's value. */
export const OVERDRAFT = 0.33;

const M = 1_000_000;
/** [threshold, reward]: every step reached pays (1,500 points pay the 1,000 step too). */
const DAY_POINTS: [number, number][] = [[1000, 250_000], [1500, M], [2000, 2 * M]];
const DAY_PLAYER: [number, number][] = [[200, 100_000], [300, 500_000], [400, M], [500, 2 * M]];
const PROFIT: [number, number][] = [[3 * M, 250_000], [5 * M, 500_000], [10 * M, M], [25 * M, 2 * M]];
// Paid once each.
const WINS_ONCE: [number, number][] = [[3, 500_000], [5, M], [10, 1.5 * M], [25, 2 * M]];
const SEASON_POINTS: [number, number][] = [[1000, 100_000], [5000, 250_000], [15_000, 500_000], [30_000, M], [40_000, 2 * M]];
const TEAM_VALUE: [number, number][] = [[125 * M, 100_000], [150 * M, 250_000], [200 * M, 500_000], [250 * M, M], [350 * M, 2 * M]];
const TRANSFER_COUNT: [number, number][] = [[1, 100_000], [50, 250_000], [250, 500_000], [500, M], [1000, 2 * M]];
const LEAGUE_SIZE: [number, number][] = [[3, M], [6, M], [12, M], [18, M]];
/** "Meiste Tore am Spieltag" is paid from this matchday of 2026/27 on (leading on 5 and 9 paid nothing, on 12 it did). */
export const GOALS_FROM_DAY = 10;
// Not reckoned: the rewards for a profile or background picture (paid once per account, often seasons ago).

const steps = (table: [number, number][], value: number) => table.filter(([at]) => value >= at);
const paid = (table: [number, number][], value: number) => steps(table, value).reduce((s, [, r]) => s + r, 0);
const sum = (list: number[]) => list.reduce((s, n) => s + n, 0);
const dayPoints = (xi: LineupPlayer[]) => sum(xi.map((p) => p.points));

/**
 * Buys that can't have stood: the player was never sold and isn't in the squad. Kickbase lists them all the same
 * (a league's first morning had a 500k keeper bought for 50 M, the whole start budget, who then was nowhere), so
 * their money is taken to have come back.
 */
export function ghostBuys(transfers: Transfer[], squad: string[]): Transfer[] {
  const held = new Map<string, Transfer>();
  for (const t of [...transfers].sort((a, b) => a.at.localeCompare(b.at) || Number(b.buy) - Number(a.buy))) {
    if (t.buy) held.set(t.player, t);
    else held.delete(t.player);
  }
  return [...held.values()].filter((t) => !squad.includes(t.player));
}

/** A player bought from Kickbase and sold back to it: what each such round trip made. */
export function marketProfits(transfers: Transfer[]): number[] {
  const bought = new Map<string, { price: number; market: boolean }>();
  const profits: number[] = [];
  for (const t of [...transfers].sort((a, b) => a.at.localeCompare(b.at) || Number(b.buy) - Number(a.buy))) {
    if (t.buy) bought.set(t.player, { price: t.price, market: t.market });
    else {
      const b = bought.get(t.player);
      if (b?.market && t.market) profits.push(t.price - b.price);
      bought.delete(t.player);
    }
  }
  return profits;
}

/** Per matchday: who won it (the most points; a tie counts for both) and whose players scored the most goals. */
function dayLeaders(managers: ManagerInput[]): { wins: Map<string, number>; goals: Map<string, number> } {
  const wins = new Map<string, number>(), goals = new Map<string, number>();
  const days = new Set(managers.flatMap((m) => Object.keys(m.days).map(Number)));
  const lead = (tally: Map<string, number>, values: [string, number][]) => {
    const top = Math.max(0, ...values.map(([, v]) => v));
    if (top > 0) for (const [id, v] of values) if (v === top) tally.set(id, (tally.get(id) ?? 0) + 1);
  };
  for (const day of days) {
    const played = managers.filter((m) => m.days[day]?.length);
    lead(wins, played.map((m) => [m.id, dayPoints(m.days[day])]));
    if (day >= GOALS_FROM_DAY) lead(goals, played.map((m) => [m.id, sum(m.days[day].map((p) => p.goals))]));
  }
  return { wins, goals };
}

export function leagueMoney(league: LeagueInput): ManagerMoney[] {
  const { wins, goals } = dayLeaders(league.managers);
  return league.managers.map((m) => {
    const days = Object.entries(m.days).map(([day, xi]) => ({ day: Number(day), xi, points: dayPoints(xi) }));
    const total = sum(days.map((d) => d.points));
    const rewards: Reward[] = [];
    const add = (label: string, count: number, amount: number) => { if (amount > 0) rewards.push({ label, count, amount }); };

    const won = wins.get(m.id) ?? 0;
    add("Spieltagssiege", won, won * M + paid(WINS_ONCE, won));
    const strong = days.filter((d) => d.points >= DAY_POINTS[0][0]);
    add("Starke Spieltage (ab 1.000 Punkten)", strong.length,
      sum(days.map((d) => paid(DAY_POINTS, d.points))) + (days.some((d) => d.points >= 500) ? 100_000 : 0));
    // Once per matchday, however many of his players got there.
    const top = days.map((d) => Math.max(0, ...d.xi.map((p) => p.points)));
    add("Spieler ab 200 Punkten", top.filter((p) => p >= DAY_PLAYER[0][0]).length, sum(top.map((p) => paid(DAY_PLAYER, p))));
    const mvp = days.filter((d) => league.bestOfDay?.[d.day]?.some((id) => d.xi.some((p) => p.id === id))).length;
    add("Bester Spieler des Spieltags", mvp, mvp * M);
    const most = goals.get(m.id) ?? 0;
    add("Meiste Tore am Spieltag", most, most * 250_000);
    const profits = marketProfits(m.transfers);
    add("Transfergewinne ab 3 Mio.", profits.filter((p) => p >= PROFIT[0][0]).length,
      sum(profits.map((p) => paid(PROFIT, p))) + (profits.some((p) => p >= M) ? 100_000 : 0));
    add("Saisonpunkte", steps(SEASON_POINTS, total).length, paid(SEASON_POINTS, total));
    add("Teamwert", steps(TEAM_VALUE, m.teamValue).length, paid(TEAM_VALUE, m.teamValue));
    add("Anzahl Transfers", steps(TRANSFER_COUNT, m.transfers.length).length, paid(TRANSFER_COUNT, m.transfers.length));
    add("Größe der Liga", steps(LEAGUE_SIZE, league.managers.length).length, paid(LEAGUE_SIZE, league.managers.length));

    const transfers = sum(m.transfers.map((t) => (t.buy ? -t.price : t.price)));
    const undone = m.squad ? sum(ghostBuys(m.transfers, m.squad).map((t) => t.price)) : 0;
    const points = total * PER_POINT;
    const since = Date.parse(m.transfers.map((t) => t.at).sort()[0] ?? league.created);
    const bonusDays = Math.max(0, Math.floor((league.now - since) / 86_400_000) + 1);
    return {
      id: m.id, name: m.name, teamValue: m.teamValue, start: league.startBudget, transfers, undone, points, rewards, bonusDays,
      base: league.startBudget + transfers + undone + points + sum(rewards.map((r) => r.amount)),
    };
  });
}

export type ManagerBalance = ManagerMoney & {
  /** What he has in the bank. exact: Kickbase's own number (your own), else reckoned. */
  cash: number; exact: boolean;
  bonus: number;
  /** How far below zero Kickbase lets him go (a negative number). */
  limit: number;
  /** How much he can still spend: his balance down to that limit. */
  room: number;
};

/**
 * The balances with the daily bonuses. Nobody's bonuses are shown but your own, so the others are taken to collect
 * as often as you did: your real balance minus everything else of yours, per day (never more than the full bonus).
 * Without your balance: a bonus every day.
 */
export function withBonuses(rows: ManagerMoney[], me?: { id: string; cash: number }): ManagerBalance[] {
  const mine = rows.find((r) => r.id === me?.id);
  const rate = mine && me && mine.bonusDays > 0 ? Math.min(DAILY_BONUS, Math.max(0, (me.cash - mine.base) / mine.bonusDays)) : DAILY_BONUS;
  return rows.map((r) => {
    const exact = r === mine;
    const cash = exact ? me!.cash : Math.round(r.base + rate * r.bonusDays);
    const limit = -Math.round(OVERDRAFT * r.teamValue);
    return { ...r, cash, exact, bonus: cash - r.base, limit, room: cash - limit };
  });
}

/** The best player(s) of each matchday from every Bundesliga player's games (scraper/kbHistory.ts). */
export function bestOfDays(players: Record<string, { games: { day: number; points: number }[] }>): Record<number, string[]> {
  const best: Record<number, { points: number; ids: string[] }> = {};
  for (const [id, p] of Object.entries(players)) {
    for (const g of p.games) {
      const b = (best[g.day] ??= { points: -Infinity, ids: [] });
      if (g.points > b.points) best[g.day] = { points: g.points, ids: [id] };
      else if (g.points === b.points) b.ids.push(id);
    }
  }
  return Object.fromEntries(Object.entries(best).map(([day, b]) => [day, b.ids]));
}

/** "12,3 Mio." / "−2,2 Mio." / "350 Tsd." (with a real minus sign). */
export function mio(amount: number): string {
  const abs = Math.abs(amount), sign = amount < 0 ? "−" : "";
  if (abs < 950_000) return `${sign}${Math.round(abs / 1000)} Tsd.`;
  return `${sign}${(abs / 1_000_000).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mio.`;
}

// The managers you are really playing against, by points and not by place (a leader far ahead is no rival, two
// close behind are), and what their teams are missing before the next matchday: which of a rival's best players
// are injured, suspended, doubtful, or not in the eleven LigaInsider expects.
import { expectedEleven } from "./expectedPoints.ts";
import type { KbSquadPlayer } from "./kickbase.ts";
import type { MyPlayer } from "./match.ts";

/** record: how LigaInsider's prediction did with him so far, where it came differently (lib/predictionScore.ts playerRecord). */
export type RivalPlayer = { name: string; reason: string; record?: string };
/**
 * How an eleven's games look by the bookmakers: the average chance that a player's club wins, how many play for a
 * favourite, and of how many players a game with odds was found.
 */
export type Matchups = { win: number; favourites: number; players: number };
import { FAVOURITE } from "./odds.ts";
export { FAVOURITE };
export type Rival = {
  id: string; name: string; picture?: string; place?: number;
  /** His season points minus yours. */
  gap: number;
  /** Of his best players: who is out (injured, suspended), and who is in doubt (knocked, or not expected to start). */
  out: RivalPlayer[]; doubtful: RivalPlayer[];
  /** How many of his players were looked at. */
  looked: number;
  matchups?: Matchups;
  /** About how many points his eleven is expected to get on the matchday (lib/expectedPoints.ts), to the nearest ten. */
  expected?: number;
  /** His games against yours: "leichter", "schwerer" or "ähnlich" (within three points of win chance). */
  versus?: "leichter" | "schwerer" | "ähnlich";
};

/** "Spiele: Ø 44 % Siegchance, 3 von 11 bei Favoriten, schwerer als deine." (mine: "Deine Spiele: …") */
export function matchupLine(m: Matchups, vs?: Rival["versus"], mine = false): string {
  const tail = vs ? `, ${vs === "ähnlich" ? "ähnlich wie deine" : `${vs} als deine`}` : "";
  return `${mine ? "Deine Spiele" : "Spiele"}: Ø ${m.win} % Siegchance, ${m.favourites} von ${m.players} bei Favoriten${tail}.`;
}

/** An eleven's games against yours. */
export function versus(his: Matchups | undefined, mine: Matchups | undefined): Rival["versus"] {
  if (!his || !mine) return undefined;
  return his.win - mine.win >= 3 ? "leichter" : mine.win - his.win >= 3 ? "schwerer" : "ähnlich";
}

type Ranked = { id: string; name: string; place?: number; seasonPoints?: number; active: boolean; me: boolean };

/** Within this share of one of your average matchdays a manager is in reach: one good weekend turns it. */
export const REACH = 0.75;
export const MAX_RIVALS = 4;

/**
 * Who is in reach of you in the table, the closest first picked (at most four), listed from the top. Nobody in
 * reach: the nearest on each side. far: what to say about the one right above you when he isn't among them.
 */
export function contenders<T extends Ranked>(managers: T[], playedDays: number): { rivals: T[]; far?: string } {
  const table = managers.filter((m) => m.active && m.seasonPoints !== undefined).sort((a, b) => b.seasonPoints! - a.seasonPoints!);
  const i = table.findIndex((m) => m.me);
  if (i < 0) return { rivals: [] };
  const me = table[i];
  const gap = (m: T) => Math.abs(m.seasonPoints! - me.seasonPoints!);
  const reach = playedDays > 0 ? (me.seasonPoints! / playedDays) * REACH : 0;
  const others = table.filter((m) => m !== me).sort((a, b) => gap(a) - gap(b));
  let rivals = others.filter((m) => gap(m) <= reach).slice(0, MAX_RIVALS);
  if (!rivals.length) rivals = [table[i - 1], table[i + 1]].filter((m): m is T => !!m);
  rivals.sort((a, b) => b.seasonPoints! - a.seasonPoints!);
  const above = table[i - 1];
  const far = above && !rivals.includes(above)
    ? `${above.name}${above.place ? ` auf Platz ${above.place}` : ""} ist ${gap(above).toLocaleString("de-DE")} Punkte weg.`
    : undefined;
  return { rivals, ...(far ? { far } : {}) };
}

/** A rival's players that count: his eleven as it stands, else his eleven best by points per game. */
export const KEY_PLAYERS = 11;
/** An eleven's expected points are given from this many players with an expectation. */
const MIN_EXPECTED = 9;

const FITNESS: Record<number, string> = { 1: "verletzt", 4: "im Aufbautraining", 8: "gesperrt", 16: "gesperrt", 32: "gesperrt" };

/**
 * What a rival's team is missing. squad: his players matched to LigaInsider's expected elevens (lib/match.ts),
 * in the same order as `players`; lineup: the Kickbase ids of his eleven, where known; win: the chance that each
 * player's club wins its next game (percent), where there are odds.
 */
export function rivalGaps(players: KbSquadPlayer[], squad: MyPlayer[], lineup: string[] | undefined, win: (number | undefined)[] = [],
  recordOf: (p: MyPlayer) => string | undefined = () => undefined,
  ifStarting?: (p: KbSquadPlayer, li: MyPlayer | undefined) => number | undefined): Pick<Rival, "out" | "doubtful" | "looked" | "matchups" | "expected"> {
  const rows = players.map((p, i) => ({ p, li: squad[i], win: win[i] }));
  const fielded = lineup?.length ? rows.filter((r) => lineup.includes(r.p.id)) : [];
  const best = [...rows].sort((a, b) => b.p.average - a.p.average);
  // `lineup` is the eleven he last fielded (your own: the one set up now). Whoever of it he has sold since is
  // replaced by the best player he has left who is fit and expected to start (he wouldn't field another); with too few of it left, his
  // eleven best.
  const key = (fielded.length >= 7 ? [...fielded, ...best.filter((r) => !fielded.includes(r) && r.p.fitness === 0 && r.li?.status !== "bench" && r.li?.status !== "alternative")].slice(0, Math.max(fielded.length, KEY_PLAYERS)) : best.slice(0, KEY_PLAYERS))
    .sort((a, b) => b.p.average - a.p.average);
  const out: RivalPlayer[] = [], raw: { player: RivalPlayer; li?: MyPlayer }[] = [];
  const doubtful = { push: (player: RivalPlayer, li?: MyPlayer) => raw.push({ player, li }) };
  // What each is expected to get if he starts, and how sure his start is (1 set, 0.5 in doubt, 0 out).
  const points: { ifStarting: number; chance: number }[] = [];
  for (const { p, li } of key) {
    const before = out.length + raw.length;
    const gone = FITNESS[p.fitness] ?? (p.fitness > 2 ? "fällt aus" : undefined);
    if (gone) out.push({ name: p.name, reason: gone });
    else if (p.fitness === 2 || li?.status === "doubtful") doubtful.push({ name: p.name, reason: li?.statusLabel?.trim() || (p.fitness === 2 ? "angeschlagen" : "fraglich") }, li);
    // Not predicted to start is a doubt, not an absence (he may be rotated, or spelled differently there).
    else if (li?.status === "bench") doubtful.push({ name: p.name, reason: "nicht in der erwarteten Startelf" }, li);
    else if (li?.status === "alternative") doubtful.push({ name: p.name, reason: "nur Alternative" }, li);
    const worth = ifStarting?.(p, li);
    if (worth !== undefined) points.push({ ifStarting: worth, chance: gone ? 0 : out.length + raw.length > before ? 0.5 : 1 });
  }
  // Only for (nearly) a whole eleven: a sum over half of it would say nothing.
  // Scaled to the players looked at, so an eleven with one unknown isn't a tenth weaker than one without.
  const expected = points.length >= MIN_EXPECTED ? Math.round((expectedEleven(points) * key.length) / points.length / 10) * 10 : undefined;
  const chances = key.flatMap((r) => (r.win === undefined ? [] : [r.win]));
  const matchups = chances.length >= 7
    ? { win: Math.round(chances.reduce((s, c) => s + c, 0) / chances.length), favourites: chances.filter((c) => c >= FAVOURITE).length, players: chances.length }
    : undefined;
  // Where he is in doubt, how the prediction did with him so far says which way it tends to go.
  const withRecord = raw.map(({ player, li }) => {
    const record = li && recordOf(li);
    return record ? { ...player, record } : player;
  });
  return { out, doubtful: withRecord, looked: key.length, ...(expected !== undefined ? { expected } : {}), ...(matchups ? { matchups } : {}) };
}

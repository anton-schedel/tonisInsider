// A rough expectation of the points a player gets on the coming matchday, from data alone: his own average when he
// starts, moved by how his club's game is likely to go (the bookmakers' odds), where "moved" is measured from this
// season's games (how much more a defender got in a win to nil, how much less a forward in a loss), not assumed.
// A single matchday swings far more than this can see (own goals, cards, a keeper's errors): replayed on matchdays
// 5–11 it named the better of two managers in 57 % of the pairs. It says where the data points, no more.
import type { KbHistory } from "../../scraper/kbHistory.ts";

/** How a game went for a club: won, drawn or lost, and whether it kept a clean sheet (a loss never has one). */
export type GameKind = "W0" | "W" | "D0" | "D" | "L";
/** What a kind of game adds to a starter's own average, per Kickbase position (1 keeper … 4 forward). */
export type GameEffects = Record<number, Partial<Record<GameKind, number>>>;
export type PointsModel = {
  effects: GameEffects;
  /** The average of all starters of a position: what a player with few starts is pulled towards. */
  positionMean: Record<number, number>;
  /** Per Kickbase player id: his points per start (pulled towards his position's mean), and how often he started. */
  players: Record<string, { perStart: number; position: number }>;
};

/** A player counts for the effects from this many starts; an effect from this many games; a player's own average weighs like his starts plus this many average ones. */
const MIN_STARTS = 3, MIN_GAMES = 8, PRIOR_STARTS = 3;
/** Coming on as a substitute is worth about this share of a start. */
export const SUB_SHARE = 0.25;

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

export function pointsModel(history: KbHistory): PointsModel {
  const starts = Object.entries(history.players).map(([id, p]) => ({ id, p, games: p.games.filter((g) => g.start) }));
  const positionMean: Record<number, number> = {};
  for (const position of [1, 2, 3, 4]) {
    const points = starts.filter((s) => s.p.position === position).flatMap((s) => s.games.map((g) => g.points));
    if (points.length) positionMean[position] = mean(points);
  }
  const seen: Record<string, number[]> = {};
  for (const { p, games } of starts) {
    if (games.length < MIN_STARTS) continue;
    const own = mean(games.map((g) => g.points));
    for (const g of games) {
      const match = history.matches[g.matchId];
      if (match?.homeGoals === undefined || match.awayGoals === undefined) continue;
      const home = match.home === (g.team ?? p.team);
      const scored = home ? match.homeGoals : match.awayGoals, conceded = home ? match.awayGoals : match.homeGoals;
      const kind: GameKind = scored > conceded ? (conceded === 0 ? "W0" : "W") : scored === conceded ? (conceded === 0 ? "D0" : "D") : "L";
      (seen[`${p.position}:${kind}`] ??= []).push(g.points - own);
    }
  }
  const effects: GameEffects = {};
  for (const [key, list] of Object.entries(seen)) {
    if (list.length < MIN_GAMES) continue;
    const [position, kind] = key.split(":");
    (effects[Number(position)] ??= {})[kind as GameKind] = mean(list);
  }
  const players: PointsModel["players"] = {};
  for (const { id, p, games } of starts) {
    const prior = positionMean[p.position];
    if (prior === undefined) continue;
    players[id] = { position: p.position, perStart: (games.reduce((s, g) => s + g.points, 0) + PRIOR_STARTS * prior) / (games.length + PRIOR_STARTS) };
  }
  return { effects, positionMean, players };
}

/** A club's chances in its game, in percent: to win, draw and lose, and to keep a clean sheet (its own and the opponent's). */
export type GameOdds = { win: number; draw: number; loss: number; cleanSheet: number; opponentCleanSheet: number };

/** How likely each kind of game is (0–1). 0:0 is taken as both sides keeping a clean sheet independently. */
export function gameKinds(o: GameOdds): Record<GameKind, number> {
  const nilNil = Math.min(o.draw, (o.cleanSheet * o.opponentCleanSheet) / 100) / 100;
  const winToNil = Math.max(0, Math.min(o.win / 100, o.cleanSheet / 100 - nilNil));
  return { W0: winToNil, W: o.win / 100 - winToNil, D0: nilNil, D: o.draw / 100 - nilNil, L: o.loss / 100 };
}

/** What a player is expected to get if he starts; undefined for a player the season's history doesn't know. */
export function expectedIfStarting(model: PointsModel, playerId: string, odds?: GameOdds): number | undefined {
  const player = model.players[playerId];
  if (!player) return undefined;
  if (!odds) return player.perStart;
  const effects = model.effects[player.position] ?? {};
  const kinds = gameKinds(odds);
  return player.perStart + (Object.keys(kinds) as GameKind[]).reduce((sum, k) => sum + kinds[k] * (effects[k] ?? 0), 0);
}

/** An eleven's expectation: each player's, weighted by how sure his start is (1 set, 0.5 in doubt, 0 out). */
export function expectedEleven(players: { ifStarting: number; chance: number }[]): number {
  return players.reduce((sum, p) => sum + (p.chance > 0 ? p.chance * p.ifStarting + (1 - p.chance) * SUB_SHARE * p.ifStarting : 0), 0);
}

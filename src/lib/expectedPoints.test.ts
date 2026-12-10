import { describe, expect, it } from "vitest";
import { expectedEleven, expectedIfStarting, gameKinds, pointsModel } from "./expectedPoints.ts";
import type { KbHistory } from "../../scraper/kbHistory.ts";

// Ten defenders of club 1: 150 points in each of four wins to nil, 50 in each of four losses.
const matches = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`m${i}`, { day: i + 1, date: "", home: "1", away: "2", homeGoals: i < 4 ? 2 : 0, awayGoals: i < 4 ? 0 : 1 }]));
const games = Array.from({ length: 8 }, (_, i) => ({ day: i + 1, matchId: `m${i}`, team: "1", minutes: 90, start: true, points: i < 4 ? 150 : 50 }));
const history = { teams: {}, queue: [], matches, players: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, { name: `P${i}`, team: "1", position: 2, games }])) } as unknown as KbHistory;

describe("pointsModel", () => {
  it("measures what a kind of game adds to a starter's own average", () => {
    const model = pointsModel(history);
    expect(model.positionMean[2]).toBe(100);
    expect(model.effects[2]).toEqual({ W0: 50, L: -50 });
    expect(model.players.p0).toEqual({ position: 2, perStart: 100 });
  });
});

describe("gameKinds", () => {
  it("splits the odds into the five kinds of game, summing to one", () => {
    const kinds = gameKinds({ win: 50, draw: 25, loss: 25, cleanSheet: 30, opponentCleanSheet: 20 });
    expect(kinds.D0).toBeCloseTo(0.06);
    expect(kinds.W0).toBeCloseTo(0.24);
    expect(kinds.W).toBeCloseTo(0.26);
    expect(Object.values(kinds).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });
});

describe("expectedIfStarting", () => {
  const model = pointsModel(history);
  it("moves a player's average by how his club's game is likely to go", () => {
    expect(expectedIfStarting(model, "p0")).toBe(100);
    expect(expectedIfStarting(model, "p0", { win: 100, draw: 0, loss: 0, cleanSheet: 100, opponentCleanSheet: 0 })).toBe(150);
    expect(expectedIfStarting(model, "p0", { win: 0, draw: 0, loss: 100, cleanSheet: 0, opponentCleanSheet: 50 })).toBe(50);
    expect(expectedIfStarting(model, "nobody")).toBeUndefined();
  });
});

describe("expectedEleven", () => {
  it("counts a player in doubt half (and as a substitute otherwise), one who is out not at all", () => {
    expect(expectedEleven([{ ifStarting: 100, chance: 1 }, { ifStarting: 100, chance: 0.5 }, { ifStarting: 100, chance: 0 }])).toBe(162.5);
  });
});

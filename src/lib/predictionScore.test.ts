import { describe, expect, it } from "vitest";
import { confirmedNames, isOwn, oneDecimal, playerRecord, predictionScore } from "./predictionScore.ts";
import type { SavedPrediction } from "../../scraper/predictions.ts";

const eleven = ["Kobel", "Ryerson", "Anton", "Schlotterbeck", "Bensebaini", "Can", "Nmecha", "Brandt", "Adeyemi", "Beier", "Guirassy"];
const text = (names: string[]) => `${names[0]} – ${names.slice(1, 5).join(", ")} – ${names.slice(5, 8).join(", ")} – ${names.slice(8).join(", ")}`;
const xi = (names: string[]) => names.map((name, id) => ({ id, name }));
const saved = (matchday: number, clubs: SavedPrediction["clubs"]): SavedPrediction => ({ matchday, firstKickoff: "", savedAt: "", clubs });

describe("confirmedNames", () => {
  it("reads the eleven names, and nothing from a text that isn't a whole eleven", () => {
    expect(confirmedNames(text(eleven))).toEqual(eleven);
    expect(confirmedNames("Kobel – Ryerson, Anton")).toBeUndefined();
  });
});

describe("predictionScore", () => {
  it("counts who of the predicted eleven started, names the misses and who played instead", () => {
    const predicted = xi([...eleven.slice(0, 9), "Sabitzer", "Gittens"]);
    predicted[9] = { ...predicted[9], alternative: { id: 99, name: "Beier" } } as never;
    predicted[0] = { ...predicted[0], alternative: { id: 98, name: "Meyer" } } as never;
    const score = predictionScore([
      saved(11, { bvb: { xi: xi(eleven), confirmed: text(eleven), opponent: "FC Augsburg" }, open: { xi: xi(eleven) } }),
      saved(12, { bvb: { xi: predicted, confirmed: text(eleven) } }),
    ]);
    expect(score.lineups).toHaveLength(2);
    expect(score.average).toBe(10);
    expect(score.perfect).toBe(1);
    expect(score.days).toEqual([{ matchday: 12, lineups: 1, average: 9 }, { matchday: 11, lineups: 1, average: 11 }]);
    expect(score.clubs[0].lineups[0]).toEqual({ matchday: 12, slug: "bvb", hits: 9, missed: ["Sabitzer", "Gittens"], instead: ["Beier", "Guirassy"] });
    expect(score.alternatives).toEqual({ named: 2, first: 1, alternative: 1, neither: 0 });
    expect(oneDecimal(score.average)).toBe("10,0");
    const of = (name: string) => score.players.find((p) => p.name === name)!;
    expect(of("Kobel")).toEqual({ slug: "bvb", id: 0, name: "Kobel", expected: 2, started: 2, surprise: 0, doubted: 1, doubtedStarted: 1, backup: 0, backupStarted: 0 });
    expect(of("Beier")).toMatchObject({ expected: 1, started: 1, surprise: 1, backup: 1, backupStarted: 1 });
    // Only where it came differently than predicted is there something to say about a player.
    expect(of("Meyer")).toMatchObject({ backup: 1, backupStarted: 0 });
    expect(playerRecord(of("Kobel"))).toBeUndefined();
    expect(playerRecord(of("Ryerson"))).toBeUndefined();
    expect(playerRecord(of("Meyer"))).toBeUndefined();
    expect(playerRecord(of("Gittens"))).toBe("Bisher: fest erwartet 1 mal nicht gespielt");
    expect(playerRecord(of("Guirassy"))).toBe("Bisher: ungenannt 1 mal gespielt");
    expect(playerRecord(of("Beier"))).toBe("Bisher: als Alternative 1 von 1 mal gespielt");
    expect(playerRecord(of("Sabitzer"))).toBe("Bisher: mit Alternative erwartet 1 von 1 mal nicht gespielt");
  });

  it("names the players it keeps getting wrong, and knows your own among them", () => {
    const wrong = xi([...eleven.slice(0, 10), "Gittens"]);
    const score = predictionScore([saved(11, { bvb: { xi: wrong, confirmed: text(eleven) } }), saved(12, { bvb: { xi: wrong, confirmed: text(eleven) } })]);
    expect(score.missed).toMatchObject([{ slug: "bvb", id: 10, name: "Gittens", expected: 2, started: 0, surprise: 0 }]);
    expect(score.surprises).toMatchObject([{ slug: "bvb", name: "Guirassy", expected: 0, started: 0, surprise: 2 }]);
    expect(isOwn(score.missed[0], [{ club: "bvb", name: "Bynoe-Gittens", id: 10 }])).toBe(true);
    expect(isOwn(score.surprises[0], [{ club: "bvb", name: "Guirassy" }])).toBe(true);
    expect(isOwn(score.surprises[0], [{ club: "fcb", name: "Guirassy" }])).toBe(false);
    expect(isOwn({ slug: "koe", name: "S. El Mala" }, [{ club: "koe", name: "El Mala" }])).toBe(true);
    expect(isOwn({ slug: "hsv", name: "Fernandes" }, [{ club: "hsv", name: "Heuer Fernandes" }])).toBe(true);
    expect(isOwn({ slug: "hsv", name: "Sambi" }, [{ club: "hsv", name: "Sambi Lokonga" }])).toBe(true);
    expect(isOwn({ slug: "fcu", name: "Rønnow" }, [{ club: "fcu", name: "Rönnow" }])).toBe(true);
  });

  it("is empty without confirmed elevens", () => {
    expect(predictionScore([saved(1, { bvb: { xi: xi(eleven) } })])).toMatchObject({ lineups: [], average: 0, clubs: [] });
  });
});

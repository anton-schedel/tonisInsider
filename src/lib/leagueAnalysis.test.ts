import { describe, expect, it } from "vitest";
import { analysisPrompt, analysisText, outlookStep } from "./leagueAnalysis.ts";
import type { LeagueManager } from "./leagueMoneyLoad.ts";

const m = (id: string, over: Partial<LeagueManager> = {}) =>
  ({ id, name: id, cash: 1_000_000, room: 50_000_000, me: false, active: true, ...over }) as LeagueManager;

describe("analysisPrompt", () => {
  it("gives the model you, your rivals with their gaps and habits, and the other bidders", () => {
    const { system, user } = analysisPrompt({
      day: 13,
      managers: [
        m("me", { me: true, place: 2, seasonPoints: 12832, cash: -2_164_339, room: 92_960_000 }),
        m("David", { cash: -2_380_000, room: 77_020_000, bids: { text: "Glatte Gebote.", tip: "Ein paar Euro mehr." } }),
        m("Paule", { room: 105_040_000 }), m("Idle", { active: false }),
      ],
      rivals: [{ id: "David", name: "David", place: 3, gap: -430, out: [{ name: "Minjae", reason: "verletzt" }], doubtful: [], looked: 11 }],
      far: "Kev auf Platz 1 ist 1.677 Punkte weg.",
      mine: { out: [], doubtful: [{ name: "Anton", reason: "fraglich" }] },
    });
    expect(system).toContain("keine Namen, Zahlen oder Gründe");
    // It ends with a verdict for the matchday, as an estimate.
    expect(system).toContain("Schließe mit einem Urteil für diesen Spieltag");
    expect(system).toContain("keine Punktzahlen vorhersagen");
    expect(JSON.parse(user)).toEqual({
      spieltag: 13,
      du: { platz: 2, punkte: 12832, punkteSchnitt: 1069, kontoMio: -2.2, kannBietenMio: 93, fehlen: [], fraglich: [{ name: "Anton", reason: "fraglich" }] },
      konkurrenten: [{ name: "David", platz: 3, punkteAbstand: -430, fehlen: [{ name: "Minjae", reason: "verletzt" }], fraglich: [], kontoMio: -2.4, kannBietenMio: 77, gebote: "Glatte Gebote.", tipp: "Ein paar Euro mehr." }],
      ausserReichweite: "Kev auf Platz 1 ist 1.677 Punkte weg.",
      andereBieter: [{ name: "Paule", kontoMio: 1, kannBietenMio: 105 }],
    });
  });
});

describe("outlookStep", () => {
  // Friday 20:30 to Sunday 17:30 (CET): the outlook from Thursday 14:30 on.
  const kickoffs = ["2026-12-13T16:30:00Z", "2026-12-11T19:30:00Z", "2026-12-12T14:30:00Z"];
  const at = (iso: string) => Date.parse(iso);

  it("has none early in the week, even where one was written then, and says from when", () => {
    expect(outlookStep(undefined, kickoffs, at("2026-12-08T09:00:00Z"))).toEqual({ step: "wait", from: "2026-12-10T13:30:00.000Z" });
    expect(outlookStep("2026-12-08T09:00:00Z", kickoffs, at("2026-12-09T20:00:00Z"))).toEqual({ step: "wait", from: "2026-12-10T13:30:00.000Z" });
  });

  it("writes one when the matchday is near, once, and keeps it", () => {
    expect(outlookStep(undefined, kickoffs, at("2026-12-10T14:00:00Z"))).toEqual({ step: "write" });
    expect(outlookStep("2026-12-08T09:00:00Z", kickoffs, at("2026-12-10T14:00:00Z"))).toEqual({ step: "write" });
    expect(outlookStep("2026-12-10T14:00:00Z", kickoffs, at("2026-12-11T18:00:00Z"))).toEqual({ step: "show" });
    expect(outlookStep("2026-12-10T14:00:00Z", kickoffs, at("2026-12-14T12:00:00Z"))).toEqual({ step: "show" });
  });

  it("writes none once the matchday's games are over, nor without a kickoff", () => {
    expect(outlookStep(undefined, kickoffs, at("2026-12-13T19:00:00Z"))).toEqual({ step: "write" });
    expect(outlookStep(undefined, kickoffs, at("2026-12-14T09:00:00Z"))).toEqual({ step: "wait" });
    expect(outlookStep("2026-12-10T14:00:00Z", [], at("2026-12-20T09:00:00Z"))).toEqual({ step: "wait" });
  });
});

describe("analysisText", () => {
  it("splits the answer into paragraphs and drops markdown", () => {
    expect(analysisText("**David** ist geschwächt:\nMinjae fehlt.\n\n\n- Auf dem Markt reicht eine runde Zahl.\n")).toEqual(["David ist geschwächt: Minjae fehlt.", "Auf dem Markt reicht eine runde Zahl."]);
  });
});

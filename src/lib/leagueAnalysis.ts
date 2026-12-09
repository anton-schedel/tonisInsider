// The written outlook on top of the Liga tab: a model reads what the page already knows (who is in reach, whose
// eleven is weakened, who can outbid whom and how they bid) and says in a few sentences what follows for you.
// It gets only our own numbers, as JSON, and is told to stay with them.
import type { LeagueManager } from "./leagueMoneyLoad.ts";
import type { Rival } from "./leagueRivals.ts";

/**
 * One outlook per manager and matchday. Written at the first look after the last matchday, it would be about
 * Monday's guesses, so it is written once more from this long before the matchday's first kickoff, when the
 * expected elevens and the odds are the real ones. After that it stays.
 */
export const FINAL_FROM_MS = 30 * 3600_000;

/** Whether the kept outlook stays: it is the final one, or it isn't time for the final one yet (or no kickoff is known). */
export function keepsOutlook(writtenAt: string, firstKickoff: string | undefined, now: number): boolean {
  const kickoff = Date.parse(firstKickoff ?? "");
  if (Number.isNaN(kickoff)) return true;
  const finalFrom = kickoff - FINAL_FROM_MS;
  return now < finalFrom || Date.parse(writtenAt) >= finalFrom;
}

export type AnalysisInput = {
  /** The matchday that comes next. */
  day: number;
  managers: LeagueManager[];
  rivals: Rival[];
  /** What is said about the one right above you when he is out of reach. */
  far?: string;
  /** Your own eleven's gaps and games, reckoned like a rival's. */
  mine?: Pick<Rival, "out" | "doubtful" | "matchups">;
};

const SYSTEM = [
  "Du schreibst für einen Manager einer privaten Kickbase-Liga die Einschätzung vor dem nächsten Spieltag.",
  "Du bekommst JSON mit geprüften Daten. Halte dich strikt daran: keine Namen, Zahlen oder Gründe, die dort nicht stehen.",
  "Regeln:",
  "- Seine Konkurrenten sind nur die Manager unter \"konkurrenten\" (in Reichweite nach Punkten).",
  "- \"punkteAbstand\" ist aus seiner Sicht. Positiv: der Konkurrent liegt vor ihm, den will er einholen. Negativ: er liegt hinter ihm und will ihn einholen. Schreib entsprechend \"vor dir\" oder \"hinter dir\"; wer vor ihm liegt, ist ein Ziel und nie eine \"Gefahr\".",
  "- \"ausserReichweite\" nennt den Manager direkt vor ihm, wenn der Rückstand für einen Spieltag zu groß ist. Das bleibt sein Ziel: höchstens ein Halbsatz, dass dieser Rückstand nicht an einem Spieltag aufzuholen ist. Nie \"keine Gefahr\".",
  "- \"spiele\" beschreibt die Gegner am Spieltag nach Wettquoten: \"siegchance\" ist die durchschnittliche Siegchance der Vereine seiner Startelf-Spieler in Prozent, \"beiFavoriten\" wie viele davon bei einem Favoriten spielen; \"gegenDich\" sagt, ob die Spiele des Konkurrenten leichter, schwerer oder ähnlich sind wie seine. Nenne in einem Satz, wer die leichteren Spiele hat, wenn es einen Unterschied gibt.",
  "- Eine Elf ist nur dann \"komplett\" oder \"nicht geschwächt\", wenn bei ihr \"fehlen\" und \"fraglich\" beide leer sind. Stehen Spieler unter \"fraglich\", nenne sie beim Namen mit ihrem Grund; fasse sie nie zu \"nicht geschwächt\" oder \"nur fragliche Kandidaten\" zusammen.",
  "- Sag zuerst, bei welchem Konkurrenten die Elf geschwächt ist. \"fehlen\" sind sichere Ausfälle; \"fraglich\" ist offen (auch \"nicht in der erwarteten Startelf\" heißt nur: nicht eingeplant) und darf nie als Ausfall dargestellt werden. Keine Vorhersage, wie sich der Abstand entwickelt.",
  "- Dann der Transfermarkt: wer mehr bieten kann als er, wer kaum noch, und wie man die Konkurrenten überbietet (\"gebote\" beschreibt ihre Gewohnheit, \"tipp\" was dagegen hilft).",
  "- Zum Schluss, was er selbst tun muss: ist sein Kontostand negativ, muss er bis zum Anpfiff ins Plus, sonst gibt es keine Punkte; fehlen ihm selbst Spieler, nenne sie.",
  "- Geldbeträge in Mio. mit einer Nachkommastelle (\"57,4 Mio.\"). Geschätzte Kontostände der anderen sind ungefähr: schreib \"rund\".",
  "Form: Deutsch, per Du, 5 bis 7 Sätze in zwei oder drei kurzen Absätzen, nüchtern und konkret. Kein Markdown, keine Aufzählung, keine Überschrift, keine Anrede, kein Fazit.",
].join("\n");

const millions = (n: number) => Math.round(n / 100_000) / 10;
const games = (m: NonNullable<Rival["matchups"]>) => ({ siegchance: m.win, beiFavoriten: m.favourites, spieler: m.players });

/** What the model is asked. */
export function analysisPrompt(input: AnalysisInput): { system: string; user: string } {
  const me = input.managers.find((m) => m.me);
  const byId = new Map(input.managers.map((m) => [m.id, m]));
  const money = (m: LeagueManager) => ({ kontoMio: millions(m.cash), kannBietenMio: millions(m.room) });
  const data = {
    spieltag: input.day,
    du: me && { platz: me.place, punkte: me.seasonPoints, ...money(me), fehlen: input.mine?.out ?? [], fraglich: input.mine?.doubtful ?? [], ...(input.mine?.matchups ? { spiele: games(input.mine.matchups) } : {}) },
    konkurrenten: input.rivals.map((r) => {
      const m = byId.get(r.id);
      return {
        name: r.name, platz: r.place, punkteAbstand: r.gap, fehlen: r.out, fraglich: r.doubtful,
        ...(r.matchups ? { spiele: { ...games(r.matchups), gegenDich: r.versus } } : {}),
        ...(m ? { ...money(m), gebote: m.bids?.text, tipp: m.bids?.tip } : {}),
      };
    }),
    ausserReichweite: input.far,
    // The others, for the market only.
    andereBieter: input.managers
      .filter((m) => m.active && !m.me && !input.rivals.some((r) => r.id === m.id))
      .map((m) => ({ name: m.name, ...money(m), gebote: m.bids?.text })),
  };
  return { system: SYSTEM, user: JSON.stringify(data) };
}

/** The model's answer as paragraphs of plain text (whatever markdown it still used, gone). */
export function analysisText(raw: string): string[] {
  return raw
    .split(/\n{2,}/)
    .map((p) => p.replace(/\*\*|__|^#+\s*|^[-*•]\s+/gm, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

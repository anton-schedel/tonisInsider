// The written outlook on top of the Liga tab: a model reads what the page already knows (who is in reach, whose
// eleven is weakened, who can outbid whom and how they bid) and says in a few sentences what follows for you.
// It gets only our own numbers, as JSON, and is told to stay with them.
import type { LeagueManager } from "./leagueMoneyLoad.ts";
import type { Rival } from "./leagueRivals.ts";

/**
 * One outlook per manager and matchday, written from this long before the matchday's first kickoff: only then are
 * the expected elevens and the odds the real ones. Earlier in the week there is none (it would be days behind by
 * the weekend).
 */
export const OUTLOOK_FROM_MS = 30 * 3600_000;
/** After the matchday's last kickoff no new one is written for this long past it: the games are as good as over. */
const OUTLOOK_UNTIL_MS = 3 * 3600_000;

export type OutlookStep =
  /** The kept one is shown. */
  | { step: "show" }
  /** It is time and there is none (or only one from before the time): it is written now. */
  | { step: "write" }
  /** None for now; `from` is when the next one comes, where that is known and ahead. */
  | { step: "wait"; from?: string };

/** What happens with the outlook now, given when the kept one was written and the matchday's kickoffs. */
export function outlookStep(writtenAt: string | undefined, kickoffs: string[], now: number): OutlookStep {
  const times = kickoffs.map((k) => Date.parse(k)).filter((t) => !Number.isNaN(t)).sort((a, b) => a - b);
  if (!times.length) return { step: "wait" };
  const from = times[0] - OUTLOOK_FROM_MS;
  if (now < from) return { step: "wait", from: new Date(from).toISOString() };
  if (writtenAt && Date.parse(writtenAt) >= from) return { step: "show" };
  return now <= times[times.length - 1] + OUTLOOK_UNTIL_MS ? { step: "write" } : { step: "wait" };
}

export type AnalysisInput = {
  /** The matchday that comes next. */
  day: number;
  managers: LeagueManager[];
  rivals: Rival[];
  /** What is said about the one right above you when he is out of reach. */
  far?: string;
  /** Your own eleven's gaps and games, reckoned like a rival's. */
  mine?: Pick<Rival, "out" | "doubtful" | "matchups" | "expected">;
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
  "- Sag zuerst, bei welchem Konkurrenten die Elf geschwächt ist. \"fehlen\" sind sichere Ausfälle; \"fraglich\" ist offen (auch \"nicht in der erwarteten Startelf\" heißt nur: nicht eingeplant) und darf nie als Ausfall dargestellt werden.",
  "- Dann der Transfermarkt: wer mehr bieten kann als er, wer kaum noch, und wie man die Konkurrenten überbietet (\"gebote\" beschreibt ihre Gewohnheit, \"tipp\" was dagegen hilft).",
  "- Danach, was er selbst tun muss: ist sein Kontostand negativ, muss er bis zum Anpfiff ins Plus, sonst gibt es keine Punkte; fehlen ihm selbst Spieler, nenne sie.",
  "- Schließe mit einem Urteil für diesen Spieltag in einem eigenen kurzen Absatz: Wer dürfte mehr Punkte holen, er oder seine Konkurrenten? Maßgeblich ist \"erwartetePunkte\": die aus den Daten gerechnete Erwartung für die Startelf (Punkteschnitt jedes Spielers, Wettquoten seines Spiels, Ausfälle und fragliche Spieler sind darin schon berücksichtigt). Nenne die Werte als \"etwa 1.040 Punkte\". Liegen zwei weniger als 50 Punkte auseinander, ist es offen. Fehlt der Wert, wäge selbst ab: sichere Ausfälle (wiegen am schwersten), fragliche Spieler (wiegen halb), die Spiele nach Siegchance und \"punkteSchnitt\" (Punkte je Spieltag bisher). Sprich die Lage klar aus, etwa \"Nach diesen Daten solltest du David an diesem Spieltag hinter dir lassen\" oder \"Pass auf: AlexG dürfte diesmal mehr holen als du\", und nenne in einem Halbsatz den Hauptgrund. Sprechen die Daten für keine Seite, sag das so. Es bleibt eine Einschätzung: keine Punktzahlen vorhersagen, kein \"sicher\" oder \"garantiert\".",
  "- Geldbeträge in Mio. mit einer Nachkommastelle (\"57,4 Mio.\"). Geschätzte Kontostände der anderen sind ungefähr: schreib \"rund\".",
  "Form: Deutsch, per Du, 6 bis 8 Sätze in drei oder vier kurzen Absätzen, nüchtern und konkret; das Urteil ist der letzte Absatz. Kein Markdown, keine Aufzählung, keine Überschrift, keine Anrede.",
].join("\n");

/** Name and reason only: the model gets no track records. */
const plain = (players: Rival["doubtful"]) => players.map(({ name, reason }) => ({ name, reason }));
const millions = (n: number) => Math.round(n / 100_000) / 10;
const games = (m: NonNullable<Rival["matchups"]>) => ({ siegchance: m.win, beiFavoriten: m.favourites, spieler: m.players });

/** What the model is asked. */
export function analysisPrompt(input: AnalysisInput): { system: string; user: string } {
  const me = input.managers.find((m) => m.me);
  const byId = new Map(input.managers.map((m) => [m.id, m]));
  // Points per matchday so far (the matchdays before the one that comes next).
  const average = (m: LeagueManager | undefined) =>
    m?.seasonPoints !== undefined && input.day > 1 ? { punkteSchnitt: Math.round(m.seasonPoints / (input.day - 1)) } : {};
  const money = (m: LeagueManager) => ({ kontoMio: millions(m.cash), kannBietenMio: millions(m.room) });
  const data = {
    spieltag: input.day,
    du: me && { platz: me.place, punkte: me.seasonPoints, ...average(me), ...money(me), fehlen: input.mine?.out ?? [], fraglich: plain(input.mine?.doubtful ?? []), ...(input.mine?.matchups ? { spiele: games(input.mine.matchups) } : {}), ...(input.mine?.expected ? { erwartetePunkte: input.mine.expected } : {}) },
    konkurrenten: input.rivals.map((r) => {
      const m = byId.get(r.id);
      return {
        name: r.name, platz: r.place, punkteAbstand: r.gap, ...average(m), fehlen: r.out, fraglich: plain(r.doubtful),
        ...(r.matchups ? { spiele: { ...games(r.matchups), gegenDich: r.versus } } : {}),
        ...(r.expected ? { erwartetePunkte: r.expected } : {}),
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

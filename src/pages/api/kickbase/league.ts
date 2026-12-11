import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { clubTable, leagues, leagueStart, login, myEleven, managerLineup, managerSquad, managerTransfers, myBalance, ranking, type KbSquadPlayer } from "../../../lib/kickbase.ts";
import { toFixtures } from "../../../lib/fixtures.ts";
import { contenders, rivalGaps, versus, type Rival } from "../../../lib/leagueRivals.ts";
import { confirmStarters, mapClubs, matchSquad, type MyPlayer } from "../../../lib/match.ts";
import { confirmedClubs } from "../../../lib/lineupNews.ts";
import { chancesFor } from "../../../lib/odds.ts";
import { loadSnapshot } from "../../../lib/snapshotServer.ts";
import { askClaude } from "../../../lib/claude.ts";
import { askModel, modelFromEnv } from "../../../lib/coachBots.ts";
import { analysisPrompt, analysisText, outlookStep } from "../../../lib/leagueAnalysis.ts";
import { expectedIfStarting, pointsModel, type GameOdds } from "../../../lib/expectedPoints.ts";
import { matchInsights } from "../../../lib/scorers.ts";
import { isOwn, playerRecord, predictionScore } from "../../../lib/predictionScore.ts";
import { advance, leagueView, STATE_VERSION, type LeagueState } from "../../../lib/leagueMoneyLoad.ts";
import { loadKbHistory } from "../../../lib/kbHistoryServer.ts";
import { KB_USER_ID_COOKIE, LEAGUE_COOKIE, withKickbase } from "../../../lib/session.ts";
import { json, later } from "../../../lib/http.ts";

export const prerender = false;

/**
 * Calls to Kickbase per request for reading a league on. A Worker request may make 50 calls in all, and the last
 * step adds one per manager (his squad) and a few more.
 */
const BUDGET = 30;
/** How long a claim on the outlook holds (see below): longer than a model takes to write it. */
const CLAIM_MS = 3 * 60_000;

/**
 * GET /api/kickbase/league/[?league=<id>]: what every manager of the logged-in manager's league has in the bank
 * (lib/leagueMoney.ts); without an id the league Mein Team last showed, else his first. A league is read over
 * several requests: {done: false, progress} means "ask again".
 * Kickbase itself decides who may see a league: every request asks it for the ranking with the caller's token.
 */
export const GET: APIRoute = async ({ url, cookies, locals }) => {
  const wanted = url.searchParams.get("league") ?? cookies.get(LEAGUE_COOKIE)?.value;
  if (wanted && !/^\d{1,12}$/.test(wanted)) return json({ error: "league fehlt" }, 400);
  const db = env.COMMENTS;
  if (!db) return json({ error: "Nicht verfügbar." }, 503);
  const doLogin = (email: string, password: string) => login(fetch, email, password);
  const read = async (token: string) => {
    // Only a league he is in (as Mein Team picks it): a cookie from a league he has left falls back to his first.
    const member = await leagues(fetch, token);
    const league = (member.find((l) => l.id === wanted) ?? member[0])?.id;
    if (!league) return { done: true, name: "", day: 0, managers: [], notes: [], rivals: [] };
    const row = await db.prepare("SELECT data FROM league_money WHERE league = ?").bind(league).first<{ data: string }>();
    const stored = row ? (JSON.parse(row.data) as LeagueState) : undefined;
    // A league kept in an older form is read afresh.
    const step = await advance(stored?.version === STATE_VERSION ? stored : undefined, {
      ranking: () => ranking(fetch, token, league),
      start: () => leagueStart(fetch, token, league),
      transfers: (manager, start) => managerTransfers(fetch, token, league, manager, start),
      lineup: (manager, day) => managerLineup(fetch, token, league, manager, day),
    }, BUDGET);
    if (step.changed) {
      await db.prepare("INSERT INTO league_money (league, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(league) DO UPDATE SET data = ?2, updated_at = ?3")
        .bind(league, JSON.stringify(step.state), new Date().toISOString()).run();
    }
    if (!step.done) return { done: false, progress: step.progress };
    // Everyone's squad as it is now: what the transfers are checked against, and the neighbours' players.
    const squads: Record<string, KbSquadPlayer[]> = {};
    const [cash, eleven, history, snapshot, table] = await Promise.all([
      myBalance(fetch, token, league).catch(() => undefined), myEleven(fetch, token, league).catch(() => undefined), loadKbHistory(url).catch(() => undefined),
      loadSnapshot(url).catch(() => undefined), clubTable(fetch, token).catch(() => []),
      ...step.ranking.managers.map((m) => managerSquad(fetch, token, league, m.id).then((s) => void (squads[m.id] = s)).catch(() => undefined)),
    ]);
    const view = leagueView(step, { id: cookies.get(KB_USER_ID_COOKIE)?.value ?? "", cash }, history?.players, Date.now(),
      Object.fromEntries(Object.entries(squads).map(([id, s]) => [id, s.map((p) => p.id)])));
    const me = view.managers.find((m) => m.me);
    const clubs = mapClubs(table, snapshot?.lineups ?? []);
    // Clubs whose eleven is out: their starters are certain, as on Mein Team.
    const confirmed = confirmedClubs(snapshot?.articles ?? [], snapshot?.lineups ?? []);
    // The chance that a player's club wins its next game, by the bookmakers (as on Mein Team).
    const fixtures = toFixtures(snapshot?.lineups ?? []);
    const winOf = (p: MyPlayer) => {
      const fixture = p.lineup && fixtures.find((f) => f.home === p.lineup || f.away === p.lineup);
      const chances = fixture && chancesFor(fixture, snapshot?.state.odds);
      return chances && (fixture.home === p.lineup ? chances.home : chances.away);
    };
    // How LigaInsider's prediction did so far with a player in doubt (lib/predictionScore.ts).
    const scored = predictionScore(snapshot?.state.predictions ?? []).players;
    const recordOf = (p: MyPlayer) => {
      const club = p.lineup?.club.slug ?? p.club?.slug;
      const one = club && scored.find((s) => isOwn(s, [{ club, name: p.kickbase.name, ...(p.ligainsider ? { id: p.ligainsider.id } : {}) }]));
      return one ? playerRecord(one) : undefined;
    };
    // About how many points a player gets if he starts (lib/expectedPoints.ts): his average, moved by his club's odds.
    const points = history ? pointsModel(history) : undefined;
    const oddsOf = (p: MyPlayer): GameOdds | undefined => {
      const fixture = p.lineup && fixtures.find((f) => f.home === p.lineup || f.away === p.lineup);
      const chances = fixture && chancesFor(fixture, snapshot?.state.odds);
      const sheets = fixture && matchInsights(fixture, snapshot?.state.odds, snapshot?.state.scorers)?.cleanSheet;
      if (!fixture || !chances || !sheets) return undefined;
      const home = fixture.home === p.lineup;
      return {
        win: home ? chances.home : chances.away, draw: chances.draw, loss: home ? chances.away : chances.home,
        cleanSheet: home ? sheets.home : sheets.away, opponentCleanSheet: home ? sheets.away : sheets.home,
      };
    };
    // A player the season's history doesn't know: Kickbase's own average for him, else his position's (a new
    // signing counts like an average player, not as nothing: elevens are compared by their sums).
    const ifStarting = (p: KbSquadPlayer, li: MyPlayer | undefined) =>
      (points && expectedIfStarting(points, p.id, li && oddsOf(li))) ?? (p.average > 0 ? p.average : points?.positionMean[p.position]);
    /** A manager's eleven: what it is missing and how its games look. */
    const gapsOf = (id: string) => {
      const squad = squads[id];
      if (!squad) return undefined;
      const matched = confirmStarters(matchSquad(squad, clubs), confirmed);
      // The ranking has everyone's eleven of the last matchday; your own is the one you have set up now.
      const fielded = id === me?.id && eleven?.starters.length ? eleven.starters.map((p) => p.id) : step.ranking.managers.find((r) => r.id === id)?.lineup;
      return rivalGaps(squad, matched, fielded, matched.map(winOf), recordOf, ifStarting);
    };
    const mine = me && gapsOf(me.id);
    // Your own squad, for marking your players on the accuracy page (lib/predictionScore.ts isOwn).
    const own = me && squads[me.id] ? matchSquad(squads[me.id], clubs).flatMap((p) => {
      const club = p.lineup?.club.slug ?? p.club?.slug;
      return club ? [{ club, name: p.kickbase.name, ...(p.ligainsider ? { id: p.ligainsider.id } : {}) }] : [];
    }) : [];
    const close = contenders(view.managers, view.day);
    const rivals: Rival[] = close.rivals.flatMap((m) => {
      const gaps = gapsOf(m.id);
      if (!gaps || !me) return [];
      const vs = versus(gaps.matchups, mine?.matchups);
      return [{ id: m.id, name: m.name, picture: m.picture, place: m.place, gap: (m.seasonPoints ?? 0) - (me.seasonPoints ?? 0), ...gaps, ...(vs ? { versus: vs } : {}) }];
    });
    // The written outlook (lib/leagueAnalysis.ts): the kept one of this matchday; when it is due and missing, it is written after this
    // answer is out (analysis: "pending" — the page asks again), where a model is set up.
    let analysis: string[] | "pending" | undefined;
    /** When the shown outlook was written; when the next one comes, while there is none. */
    let analysisAt: string | undefined, analysisFrom: string | undefined;
    // Claude where the Worker has Anthropic's key, else the model the bot comments use.
    const claudeKey = env.ANTHROPIC_API_KEY;
    const model = modelFromEnv(env);
    if (me && (claudeKey || model)) {
      const day = view.day + 1;
      const kept = await db.prepare("SELECT text, created_at FROM league_analysis WHERE league = ? AND manager = ? AND day = ?")
        .bind(league, me.id, day).first<{ text: string; created_at: string }>();
      // Written only when the matchday is near (lib/leagueAnalysis.ts outlookStep), from the clubs' next games.
      // A row without text is a claim: someone is having it written right now (a model takes about 20 s, and
      // the page asks again every 5). A claim that old was lost, and is taken over.
      const claimed = kept?.text === "";
      const beingWritten = claimed && Date.now() - Date.parse(kept!.created_at) < CLAIM_MS;
      const next = outlookStep(claimed ? undefined : kept?.created_at, (snapshot?.lineups ?? []).flatMap((l) => (l.kickoff ? [l.kickoff] : [])), Date.now());
      if (next.step === "wait") analysisFrom = next.from;
      else if (next.step === "show") {
        analysis = JSON.parse(kept!.text) as string[];
        analysisAt = kept!.created_at;
      } else if (beingWritten) analysis = "pending";
      else {
        analysis = "pending";
        const upsert = "INSERT INTO league_analysis (league, manager, day, text, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(league, manager, day) DO UPDATE SET text = ?4, created_at = ?5";
        await db.prepare(upsert).bind(league, me.id, day, "", new Date().toISOString()).run();
        const prompt = analysisPrompt({ day, managers: view.managers, rivals, far: close.far, mine });
        const written = claudeKey
          ? askClaude(claudeKey, prompt).then((answer) => (console.log(`league analysis: claude, ${answer.inputTokens} in, ${answer.outputTokens} out`), answer.text))
          : askModel(model!, prompt, fetch, 60_000);
        later(locals)(written.then(async (raw) => {
          const text = analysisText(raw);
          if (!text.length) throw new Error("empty answer");
          await db.prepare(upsert).bind(league, me.id, day, JSON.stringify(text), new Date().toISOString()).run();
        }).catch(async (err: Error) => {
          console.error(`league analysis: ${err.message}`);
          // The claim goes, so the next look tries again.
          await db.prepare("DELETE FROM league_analysis WHERE league = ? AND manager = ? AND day = ? AND text = ''").bind(league, me.id, day).run().catch(() => undefined);
        }));
      }
    }
    // you: your own eleven, shown above your rivals'.
    const you = me && mine ? { id: me.id, name: me.name, picture: me.picture, gap: 0, ...mine } : undefined;
    return { done: true, ...view, rivals, own, ...(you ? { you } : {}), ...(mine?.matchups ? { matchups: mine.matchups } : {}), ...(close.far ? { far: close.far } : {}), ...(analysis ? { analysis } : {}), ...(analysisAt ? { analysisAt } : {}), ...(analysisFrom ? { analysisFrom } : {}) };
  };
  return withKickbase(cookies, env.CREDENTIALS_KEY, doLogin, read);
};

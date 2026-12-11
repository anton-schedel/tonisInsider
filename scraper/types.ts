import type { CupGame } from "./cupGames.ts";
import type { SavedPrediction } from "./predictions.ts";
import type { OddsEvent } from "./odds.ts";
import type { ScorerMatch } from "./scorers.ts";

export type Ref = { id: number; slug: string; name: string };

export type NewsType = "verletzung" | "angeschlagen" | "aufbautraining" | "fit" | "sonstiges";

export type Category = "bundesliga" | "testspiele";

export type ArticleRef = {
  id: number;
  url: string;
  headline: string;
  newsType: NewsType;
  playerPhotoUrl?: string;
  /** The player in the overview photo's caption ("Sebastiaan Bornauw"). */
  playerName?: string;
  /** "Vor 46 Min." / "Vor 2 Std." in the overview, in minutes; reveals republished articles. */
  listedAgoMinutes?: number;
};

export type Article = {
  id: number;
  url: string;
  headline: string;
  listHeadline: string; // headline as shown in the overview; a change triggers a re-fetch
  category: Category;
  newsType: NewsType;
  player?: Ref & { photo?: string };
  club?: Ref & { crest?: string };
  author?: string;
  source?: { name: string; url?: string };
  publishedAt: string;
  bodyHtml: string;
  /** Match reports: each team's grades (shown as pitches instead of the text LigaInsider's markup leaves). */
  ratings?: TeamRatings[];
  /**
   * Banner photo above the text: the parser sets LigaInsider's URL, the run replaces it with the local path.
   * null = the article has none. Missing = stored before banners existed (looked up once while listed).
   */
  banner?: string | null;
  /** When LigaInsider's list last showed it as new (from "Vor 46 Min."); detects republishing. */
  listedAt?: string;
  /** Our own post (content/posts/), not LigaInsider's: no comments there, no link to the original. */
  own?: boolean;
  /** Own posts: the banner's own size, so it's shown whole instead of cropped to 16:9. */
  bannerSize?: { width: number; height: number };
  /** Own posts: pinned on top of the news until then. */
  pinnedUntil?: string;
  fetchedAt: string;
};

export type ClubRef = Ref & { crestUrl: string };

/** What a player did in a rated match (LigaInsider's icons beside the grade). */
export type RatingMark = "goal" | "ownGoal" | "assist" | "yellow" | "yellowRed" | "red" | "error";
/** A player in a match report's grades: grade 1 (best) to 6, missing when he played too briefly. */
export type RatedPlayer = Ref & { photoUrl?: string; photo?: string; grade?: number; marks: RatingMark[] };
/** One spot of the starting XI; sub came on for player in minute. */
export type RatedSpot = { player: RatedPlayer; sub?: RatedPlayer; minute?: number };
/** One team's grades in a match report: average grade and the XI line by line, goalkeeper first. */
export type TeamRatings = { team: string; crestUrl?: string; crest?: string; average?: number; lines: RatedSpot[][] };

export type LineupAlternative = Ref & { photo?: string; photoUrl?: string };
export type LineupPlayer = Ref & {
  photo?: string;
  photoUrl?: string;
  status: "set" | "doubtful";
  statusLabel?: string;
  /** The first alternative LigaInsider names for the spot. */
  alternative?: LineupAlternative;
  /** Every further one: LigaInsider names up to three for one spot. Read them all with `alternativesOf`. */
  moreAlternatives?: LineupAlternative[];
};

/** Everyone LigaInsider names as an alternative for a spot, in its order. */
export function alternativesOf<A>(p: { alternative?: A; moreAlternatives?: A[] }): A[] {
  return p.alternative ? [p.alternative, ...(p.moreAlternatives ?? [])] : [];
}

/** "Moffi", "Moffi oder Daka", "Zeitler, Vidović oder Ulrich": a spot's alternatives by name. */
export function alternativeNames(p: { alternative?: { name: string }; moreAlternatives?: { name: string }[] }): string {
  const names = alternativesOf(p).map((a) => a.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} oder ${names[names.length - 1]}` : names[0] ?? "";
}

export type Lineup = {
  club: Ref & { crest?: string };
  opponent?: { name: string; home: boolean };
  matchday?: number;
  kickoff?: string;
  formation: string;
  lines: LineupPlayer[][];
  /** The whole squad, full names ("Waldemar Anton"), for the player search. */
  squad?: (Ref & { photo?: string })[];
  /** Where the page's comments hang (LigaInsider's match and team ids); changes with each match. */
  comments?: { tmid: number; optauuid: string; teamid: number };
  updatedAt: string;
};

export type State = {
  lineupsFetchedAt?: string;
  lastChangeAt?: string;
  /** Articles that are listed but 404 on LigaInsider: id → list headline. Read again for an hour, then skipped until the headline changes. */
  unavailable?: Record<string, string>;
  /** The news list (first page, in its order) at the last read: an overview sharing almost nothing with it and bringing nothing new is an old copy (scraper/run.ts oldCopy). */
  firstPage?: number[];
  /** Every article id linked on the overview when it was last read (scraper/text.ts articleIdsIn): what the Worker's minute check compares with. */
  listedIds?: number[];
  /** When each of them first answered 404 (scraper/run.ts UNAVAILABLE_RETRY_MIN). */
  unavailableSince?: Record<string, string>;
  /** Articles that failed validation: id → list headline. Reported once, skipped until the headline or code changes. */
  invalid?: Record<string, string>;
  /** Git SHA of the code that last ran; a change forces a rebuild and retries invalid articles. */
  codeVersion?: string;
  /** Match reports waiting for their grades: article id → when it was last read for them (ISO). */
  gradesTriedAt?: Record<string, string>;
  /** Articles whose page was read once for the crest of their club (one outside the Bundesliga), not read again. */
  crestChecked?: number[];
  /** Comment counts from the overviews: id → count. Updating them alone doesn't trigger a rebuild. */
  commentCounts?: Record<string, number>;
  /** Win chances from bookmaker odds (The Odds API), refreshed every 3 hours. */
  odds?: OddsEvent[];
  oddsFetchedAt?: string;
  /** Articles LigaInsider pins on top of its news list, in its order. */
  pinned?: number[];
  /** Anytime-goalscorer odds per match id, fetched per matchday. */
  scorers?: Record<string, ScorerMatch>;
  /** Problems of the last runs: key → runs in a row (see problems.ts). */
  problemStreaks?: Record<string, number>;
  /** Our own posts (content/posts/) that are out, i.e. whose publishedAt has passed; a new one triggers a rebuild. */
  ownPostsOut?: number[];
  /** The coach's posts the build includes (due within the lead time); one entering means a rebuild. */
  coachDue?: number[];
  /** LigaInsider's predicted XI per matchday as saved before its first kickoff, with the confirmed XI (predictions.ts). */
  predictions?: SavedPrediction[];
  /** The Bundesliga clubs' European and DFB-Pokal games, kept from when first listed (cupGames.ts). */
  cupGames?: CupGame[];
  cupGamesFetchedAt?: string;
};

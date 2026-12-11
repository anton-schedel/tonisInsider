import * as cheerio from "cheerio";
import type { Cheerio } from "cheerio";
import type { Element } from "domhandler";
import type { ClubRef, Lineup, LineupPlayer, Ref } from "../types.ts";
import { cleanText, parseGermanDateTime, parsePlayerHref } from "../text.ts";

type PlayerBits = Ref & { photoUrl?: string; statusLabel?: string };

function readPlayer(box: Cheerio<Element>): PlayerBits | undefined {
  const link = box.find(".player_name a").first();
  const ref = parsePlayerHref(link.attr("href") ?? "");
  if (!ref) return undefined;
  const statusLabel = box.find(".bottom_icon img[alt]").first().attr("alt")?.trim();
  return {
    ...ref,
    name: cleanText(link.text()),
    photoUrl: box.find(".player_position_photo img").first().attr("src") || undefined,
    statusLabel: statusLabel || undefined,
  };
}

/** Parses the predicted XI ("Voraussichtliche Aufstellung") from a club page. */
export function parseClubPage(html: string, club: ClubRef, now: Date): Lineup {
  const $ = cheerio.load(html);
  const lines: LineupPlayer[][] = [];

  $(".stadium_container_bg .player_position_row").each((_, row) => {
    const line: LineupPlayer[] = [];
    $(row).children(".player_position_column").each((_, col) => {
      const subs = $(col).children(".sub_child");
      const main = readPlayer(subs.length ? subs.eq(0) : $(col));
      if (!main) return;
      // Everyone after the first is an alternative: LigaInsider names up to three for one spot.
      const alts = subs.slice(1).map((_, sub) => readPlayer($(sub))).get().filter((a): a is PlayerBits => !!a && a.id !== main.id)
        .map((a) => ({ id: a.id, slug: a.slug, name: a.name, photoUrl: a.photoUrl }));
      line.push({
        id: main.id, slug: main.slug, name: main.name,
        photoUrl: main.photoUrl,
        status: main.statusLabel ? "doubtful" : "set",
        statusLabel: main.statusLabel,
        alternative: alts[0],
        ...(alts.length > 1 ? { moreAlternatives: alts.slice(1) } : {}),
      });
    });
    if (line.length) lines.push(line);
  });

  // Before the match: "Heimspiel gegen <strong>Opponent</strong> · Fr 20:30" in the box on the right.
  let matchText = cleanText($(".team_box_right p").first().text());
  let opponentName = cleanText($(".team_box_right p strong").first().text());
  let home = /Heimspiel/i.test(matchText);
  // From kickoff the page shows the match: "Home 0:0 Away" as the heading, the kickoff on the pitch.
  const sides = $(".team_title_area h1 > span").not(".score").map((_, el) => cleanText($(el).text())).get();
  if (!opponentName && sides.length === 2) {
    // Our side: the home team's crest links to its club page.
    const own = ($(".team_title_area .team_one a").attr("href") ?? "").includes(`/${club.slug}/`) ? 0 : 1;
    opponentName = sides[1 - own];
    home = own === 0;
    matchText = cleanText($(".stadium_right_text p").first().text());
  }
  const matchdayText = cleanText($("select.day_select option[selected]").first().text());
  const matchday = Number(matchdayText.replace(/\D/g, "")) || undefined;

  // The squad ("Kader") table: every player, first name plus <strong>surname</strong>.
  const squad = new Map<number, Ref>();
  $(".transfer_balance_table .middle_info span a").each((_, a) => {
    const ref = parsePlayerHref($(a).attr("href") ?? "");
    const name = cleanText($(a).text());
    if (ref && name && !squad.has(ref.id)) squad.set(ref.id, { id: ref.id, slug: ref.slug, name });
  });

  // The comments under the lineup load from teamcomments/?tmid=…&optauuid=…&teamid=… (an ESI include).
  const esi = html.match(/teamcomments\/\?[^"' ]*/)?.[0].replace(/&amp;/g, "&") ?? "";
  const q = new URLSearchParams(esi.slice(esi.indexOf("?") + 1));
  const tmid = Number(q.get("tmid")), teamid = Number(q.get("teamid")), optauuid = q.get("optauuid") ?? "";
  const comments = tmid > 0 && teamid > 0 && /^[a-z0-9]{8,40}$/.test(optauuid) ? { tmid, optauuid, teamid } : undefined;

  return {
    club: { id: club.id, slug: club.slug, name: cleanText($("h2[itemprop=name]").first().text()) || club.name },
    opponent: opponentName ? { name: opponentName, home } : undefined,
    matchday,
    kickoff: parseGermanDateTime(matchText, now),
    formation: lines.slice(1).map((l) => l.length).join("-"),
    lines,
    squad: squad.size ? [...squad.values()] : undefined,
    comments,
    updatedAt: now.toISOString(),
  };
}

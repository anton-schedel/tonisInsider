import SwiftUI

/// How good LigaInsider's predicted elevens have been (/data/prediction-score.json, src/lib/predictionScore.ts):
/// each as saved 90 minutes before the matchday's first kickoff, against who started.
struct PredictionScore: Decodable, Equatable {
    /// How many elevens were scored; starters right per eleven on average; elevens with all eleven right.
    var lineups: Int
    var average: Double
    var perfect: Int
    /// Newest first.
    var days: [Day]
    /// Best predicted first.
    var clubs: [Club]
    var alternatives: Alternatives
    /// Everyone who was predicted or started.
    var players: [Player]?

    /// One player over the scored matchdays (src/lib/predictionScore.ts PlayerScore), with his club's name.
    struct Player: Decodable, Equatable, Identifiable {
        var slug: String
        var id: String { "\(slug):\(name)" }
        var ligainsider: Int?
        var name: String
        var club: String
        /// How often he was in the predicted eleven, and how often he then started; how often he started unpredicted.
        var expected: Int
        var started: Int
        var surprise: Int
        /// How often he was predicted with an alternative named for his place, and then started; how often he was
        /// the alternative named, and then started.
        var doubted: Int
        var doubtedStarted: Int
        var backup: Int
        var backupStarted: Int
        var missed: Int { expected - started }

        enum CodingKeys: String, CodingKey { case slug, ligainsider = "id", name, club, expected, started, surprise, doubted, doubtedStarted, backup, backupStarted }

        /// Whether he is one of your own: same club; LigaInsider's id, or the Kickbase name is his name or surname (isOwn).
        func isOwn(_ own: [Own]) -> Bool {
            let mine = name.folded
            return own.contains { o in
                guard o.club == slug else { return false }
                if let id = o.id, id == ligainsider { return true }
                let theirs = o.name.folded
                return theirs == mine || mine.hasSuffix(" \(theirs)") || theirs.hasSuffix(" \(mine)") || theirs.hasPrefix("\(mine) ")
            }
        }
    }

    /// A player of your Kickbase squad: his club's slug, his Kickbase name, LigaInsider's id where it is known.
    struct Own: Decodable, Equatable { var club: String; var name: String; var id: Int? }

    /// From this many times on a player is named as one the prediction keeps getting wrong.
    static let notable = 2
    var missed: [Player] { (players ?? []).filter { $0.missed >= Self.notable }.sorted { $0.missed != $1.missed ? $0.missed > $1.missed : $0.name.localizedStandardCompare($1.name) == .orderedAscending } }
    var surprises: [Player] { (players ?? []).filter { $0.surprise >= Self.notable }.sorted { $0.surprise != $1.surprise ? $0.surprise > $1.surprise : $0.name.localizedStandardCompare($1.name) == .orderedAscending } }

    struct Day: Decodable, Equatable, Identifiable {
        var matchday: Int
        var lineups: Int
        var average: Double
        var id: Int { matchday }
    }

    struct Club: Decodable, Equatable, Identifiable {
        var slug: String
        var name: String
        var crest: String?
        var average: Double
        /// Newest first.
        var lineups: [Lineup]
        var id: String { slug }
        /// "11 · 8 · 11 · 9", oldest first.
        var run: String { lineups.reversed().map { String($0.hits) }.joined(separator: " · ") }
    }

    struct Lineup: Decodable, Equatable, Identifiable {
        var matchday: Int
        var opponent: String?
        var hits: Int
        /// Predicted, but not in the eleven; and who started in their place.
        var missed: [String]
        var instead: [String]
        var id: Int { matchday }

        var head: String { "\(matchday). Spieltag\(opponent.map { ", \($0)" } ?? ""): " }
        var result: String {
            hits == 11 ? "alle elf richtig." : "\(hits) von 11. Nicht dabei: \(missed.joined(separator: ", ")). Dafür: \(instead.joined(separator: ", "))."
        }
    }

    /// Predicted starters with an alternative named: who started.
    struct Alternatives: Decodable, Equatable {
        var named: Int
        var first: Int
        var alternative: Int
        var neither: Int
    }

    /// "9,8"
    static func decimal(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(1)).rounded(rule: .toNearestOrAwayFromZero).locale(Locale(identifier: "de_DE")))
    }

    var summary: String { "Im Schnitt \(Self.decimal(average)) von 11 richtig, \(lineups) ausgewertet" }
    var span: String {
        let all = days.map(\.matchday)
        guard let first = all.min(), let last = all.max() else { return "" }
        return first == last ? "Spieltag \(first)" : "Spieltag \(first) bis \(last)"
    }
    /// How full each of the eleven dots is (0–1): 9,8 fills nine and four fifths of the tenth.
    var dots: [Double] { (0..<11).map { min(1, max(0, average - Double($0))) } }
}

private extension String {
    /// Lowercase without accents, ß as ss, only letters, digits and single spaces (src/lib/match.ts normalize).
    var folded: String {
        var plain = folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "de_DE")).lowercased()
        // Folding leaves these alone (src/lib/format.ts fold maps them the same way).
        for (letter, plainer) in ["ß": "ss", "ø": "o", "æ": "ae", "œ": "oe", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ı": "i"] { plain = plain.replacing(letter, with: plainer) }
        return plain.split { !($0.isLetter || $0.isNumber) }.joined(separator: " ")
    }
}

/// The way to the accuracy page from Liga, with the answer in short.
struct PredictionScoreLink: View {
    let score: PredictionScore
    var own: [PredictionScore.Own] = []

    var body: some View {
        NavigationLink { PredictionScoreView(score: score, own: own) } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Wie gut sind LigaInsiders Aufstellungen?").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.tiForeground)
                    Text(score.summary).font(.system(size: 13)).foregroundStyle(Color.tiMuted)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.tiMuted)
            }
            .padding(.vertical, 14)
            .overlay(alignment: .top) { Divider().overlay(Color.tiHairline) }
            .overlay(alignment: .bottom) { Divider().overlay(Color.tiHairline) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.press)
    }
}

/// Liga's accuracy page (src/pages/liga/trefferquote.astro): the average as an eleven of dots, what happens when
/// an alternative is named, each matchday, and each club (opened: who was missing and who played instead).
struct PredictionScoreView: View {
    let score: PredictionScore
    /// Your Kickbase squad as Liga read it: your players are marked.
    var own: [PredictionScore.Own] = []
    @State private var open: Set<String> = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("Von 11 Spielern, die LigaInsider in der Startelf erwartet, spielen im Schnitt \(PredictionScore.decimal(score.average)) von Beginn an.")
                    .font(.system(size: 22, weight: .bold)).tracking(-0.4)
                HStack(spacing: 6) {
                    ForEach(Array(score.dots.enumerated()), id: \.offset) { _, fill in
                        Circle().fill(Color.tiSurface)
                            .overlay(alignment: .leading) { GeometryReader { box in Color.tiForeground.frame(width: box.size.width * fill) } }
                            .clipShape(Circle())
                            .frame(maxWidth: 28)
                            .aspectRatio(1, contentMode: .fit)
                    }
                }
                .padding(.top, 20)
                .accessibilityElement()
                .accessibilityLabel("\(PredictionScore.decimal(score.average)) von 11")
                Text("\(score.lineups) Aufstellungen, \(score.span). Gewertet wird die Vorhersage, wie sie 90 Minuten vor dem ersten Anpfiff des Spieltags stand: Danach sperrt Kickbase deine Aufstellung. In \(score.perfect) von \(score.lineups) Fällen stimmten alle elf.")
                    .font(.system(size: 14)).foregroundStyle(Color.tiMuted).padding(.top, 20)

                let alt = score.alternatives
                if alt.named > 0 {
                    SectionTitle(title: "Wenn eine Alternative dabeisteht").padding(.top, 36).padding(.bottom, 4)
                    row("Erwarteter Spieler beginnt", "\(alt.first) von \(alt.named)", share(alt.first))
                    Divider().overlay(Color.tiHairline)
                    row("Alternative beginnt", "\(alt.alternative) von \(alt.named)", share(alt.alternative))
                    Divider().overlay(Color.tiHairline)
                    row("Keiner von beiden", "\(alt.neither) von \(alt.named)", share(alt.neither))
                }

                if !score.missed.isEmpty || !score.surprises.isEmpty {
                    SectionTitle(title: "Hier lag LigaInsider öfter daneben").padding(.top, 36).padding(.bottom, 8)
                    if !score.missed.isEmpty {
                        Text("Erwartet, dann nicht dabei").font(.system(size: 14)).foregroundStyle(Color.tiMuted)
                        players(score.missed, marked: true) { Text("\($0.missed) mal bei \($0.expected) Vorhersagen").foregroundStyle(Color.tiMuted) }
                    }
                    if !score.surprises.isEmpty {
                        Text("Nicht erwartet, dann in der Startelf").font(.system(size: 14)).foregroundStyle(Color.tiMuted)
                            .padding(.top, score.missed.isEmpty ? 0 : 20)
                        players(score.surprises, marked: true) { Text("\($0.surprise) mal").foregroundStyle(Color.tiMuted) }
                    }
                }

                SectionTitle(title: "Je Spieltag").padding(.top, 36).padding(.bottom, 4)
                ForEach(Array(score.days.enumerated()), id: \.element.id) { index, day in
                    row("\(day.matchday). Spieltag", "\(day.lineups) Aufstellungen", PredictionScore.decimal(day.average))
                    if index < score.days.count - 1 { Divider().overlay(Color.tiHairline) }
                }

                SectionTitle(title: "Je Verein", detail: "von 11").padding(.top, 36)
                ForEach(Array(score.clubs.enumerated()), id: \.element.id) { index, club in
                    clubRow(club)
                    if index < score.clubs.count - 1 { Divider().overlay(Color.tiHairline) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .background(Color.tiBackground)
        .navigationTitle("Trefferquote")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Players with their club under the name and a note on the right; marked: "Dein Spieler" beside your own.
    private func players<Note: View>(_ list: [PredictionScore.Player], marked: Bool = false, @ViewBuilder note: @escaping (PredictionScore.Player) -> Note) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(list.enumerated()), id: \.element.id) { index, player in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(player.name).font(.system(size: 15, weight: .semibold))
                            if marked && player.isOwn(own) {
                                Text("Dein Spieler").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.tiBackground)
                                    .padding(.horizontal, 8).padding(.vertical, 2).background(Color.tiForeground, in: Capsule())
                            }
                        }
                        Text(player.club).font(.system(size: 13)).foregroundStyle(Color.tiMuted)
                    }
                    Spacer(minLength: 0)
                    note(player).font(.system(size: 15)).monospacedDigit()
                }
                .padding(.vertical, 10)
                if index < list.count - 1 { Divider().overlay(Color.tiHairline) }
            }
        }
    }

    private func share(_ count: Int) -> String { "\(Int((Double(count) / Double(score.alternatives.named) * 100).rounded()))\u{a0}%" }

    private func row(_ label: String, _ detail: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label)
            Spacer(minLength: 0)
            Text(detail).foregroundStyle(Color.tiMuted)
            Text(value).fontWeight(.semibold).frame(width: 48, alignment: .trailing)
        }
        .font(.system(size: 15)).monospacedDigit()
        .padding(.vertical, 10)
    }

    private func clubRow(_ club: PredictionScore.Club) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.28)) {
                    if open.contains(club.id) { open.remove(club.id) } else { open.insert(club.id) }
                }
            } label: {
                HStack(spacing: 12) {
                    Crest(url: siteURL(club.crest), size: 28)
                    Text(club.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(club.run).font(.system(size: 13)).foregroundStyle(Color.tiMuted).monospacedDigit().lineLimit(1).layoutPriority(1)
                    Text(PredictionScore.decimal(club.average)).font(.system(size: 16, weight: .semibold)).monospacedDigit()
                        .frame(width: 40, alignment: .trailing).layoutPriority(1)
                }
                .foregroundStyle(Color.tiForeground)
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressRow)
            .accessibilityHint(open.contains(club.id) ? "Schließt die Spieltage." : "Zeigt jeden Spieltag.")
            if open.contains(club.id) {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(club.lineups) { lineup in
                        Text("\(Text(lineup.head).foregroundStyle(Color.tiMuted))\(lineup.result)").font(.system(size: 14))
                    }
                }
                .padding(.leading, 40)
                .padding(.bottom, 12)
                .transition(.opacity)
            }
        }
    }
}

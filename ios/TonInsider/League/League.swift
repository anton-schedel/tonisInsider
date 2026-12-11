import Foundation

/// The Liga tab's answer (GET /api/kickbase/league/, src/pages/api/kickbase/league.ts). A league is read over
/// several requests the first time: until `done`, only `progress` (0–1) comes, and the app asks again.
struct League: Decodable, Equatable {
    var done: Bool
    var progress: Double?
    var name: String?
    /// The last matchday that is reckoned with.
    var day: Int?
    /// The active managers richest first, then the idle ones.
    var managers: [Manager]?
    /// What stands out about the balances, in sentences.
    var notes: [String]?
    /// Who is in reach of you in the table, and what their elevens are missing.
    var rivals: [Rival]?
    /// What is said about the one right above you when he is out of reach.
    var far: String?
    /// How your own eleven's games look by the odds.
    var matchups: Matchups?
    var analysis: Analysis?
    /// When the shown outlook was written; while there is none, when the next one comes (if that is known).
    var analysisAt: Date?
    var analysisFrom: Date?
    /// Your own squad, for marking your players on the accuracy page.
    var own: [PredictionScore.Own]?
    /// Your own eleven, shown above your rivals'.
    var you: Rival?

    /// The average chance that a player's club wins, how many play for a favourite, of how many players.
    struct Matchups: Decodable, Equatable {
        var win: Int
        var favourites: Int
        var players: Int

        /// "Spiele: Ø 44 % Siegchance, 3 von 11 bei Favoriten, schwerer als deine." (src/lib/leagueRivals.ts matchupLine)
        func line(versus: String? = nil, mine: Bool = false) -> String {
            let tail = versus.map { ", \($0 == "ähnlich" ? "ähnlich wie deine" : "\($0) als deine")" } ?? ""
            return "\(mine ? "Deine Spiele" : "Spiele"): Ø \(win)\u{a0}% Siegchance, \(favourites) von \(players) bei Favoriten\(tail)."
        }
    }

    /// The written outlook: its paragraphs, or "pending" while the site has it written.
    enum Analysis: Decodable, Equatable {
        case pending
        case text([String])

        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            if let paragraphs = try? value.decode([String].self) { self = .text(paragraphs) } else { self = .pending }
        }
    }

    struct Manager: Decodable, Equatable, Identifiable {
        var id: String
        var name: String
        var picture: String?
        var me: Bool
        /// He has a team or has fielded one (a league's idle founder account has neither).
        var active: Bool
        /// What he has in the bank. exact: Kickbase's own number (your own), else reckoned.
        var cash: Double
        var exact: Bool
        /// How far below zero Kickbase lets him go (negative), and how much he can still spend down to there.
        var limit: Double
        var room: Double
        var teamValue: Double
        var start: Double
        var transfers: Double
        /// Buys that can't have stood, taken back.
        var undone: Double?
        var points: Double
        var rewards: [Reward]
        var bonus: Double
        var bids: Bids?
        var trade: String?
        var dearest: String?
    }

    struct Reward: Decodable, Equatable { var label: String; var count: Int; var amount: Double }
    /// The habit in what he pays, and what beats it.
    struct Bids: Decodable, Equatable { var text: String; var tip: String? }

    struct Rival: Decodable, Equatable, Identifiable {
        var id: String
        var name: String
        var picture: String?
        /// His season points minus yours.
        var gap: Int
        var out: [Player]
        var doubtful: [Player]
        /// How many of his players were looked at.
        var looked: Int
        /// How his eleven's games look, and against yours: "leichter", "schwerer" or "ähnlich".
        var matchups: League.Matchups?
        var versus: String?
        /// About how many points the data expects of his eleven on the matchday, to the nearest ten.
        var expected: Int?

        /// record: how LigaInsider's prediction did with him so far, where it came differently.
        struct Player: Decodable, Equatable { var name: String; var reason: String; var record: String? }
    }
}

extension League.Rival {
    var gapText: String {
        if gap == 0 { return "gleichauf" }
        return "\(abs(gap).formatted(.number.locale(Locale(identifier: "de_DE")))) Pkt. \(gap > 0 ? "vor" : "hinter") dir"
    }
}

extension League {
    /// "Do., 10.12., 14:41 Uhr"
    static func moment(_ date: Date) -> String {
        "\(Berlin.shortDay(date).replacing(". ", with: "., ", maxReplacements: 1)), \(Berlin.time(date)) Uhr"
    }

    /// Under the outlook: which matchday it is about and when it was written.
    var writtenLine: String {
        let written = analysisAt.map { ", geschrieben am \(Self.moment($0))" } ?? ""
        return "Vor Spieltag \((day ?? 0) + 1)\(written). Die Listen nebenan sind immer aktuell."
    }

    /// In the outlook's place while there is none: "Ausblick in 2 Tagen" (days by the calendar, in Germany), and when exactly.
    func wait(now: Date = .now) -> (title: String, text: String) {
        guard let from = analysisFrom else {
            return ("Noch kein Ausblick", "Er wird am Tag vor dem nächsten Spieltag geschrieben, wenn die erwarteten Aufstellungen stehen.")
        }
        let calendar = Berlin.calendar
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: from)).day ?? 0
        let when = days <= 0 ? "heute" : days == 1 ? "morgen" : "in \(days) Tagen"
        return ("Ausblick \(when)", "Er wird am \(Self.moment(from)) für Spieltag \((day ?? 0) + 1) geschrieben, wenn die erwarteten Aufstellungen stehen.")
    }

    /// The most any active manager can still bid: the full width of the bars under the balances.
    var mostRoom: Double { (managers ?? []).filter(\.active).map(\.room).max() ?? 0 }
}

extension League.Rival {
    /// What his eleven is missing and how its games look, each under its own word; a player with his reason.
    struct Fact: Equatable, Identifiable {
        var label: String
        var players: [Player] = []
        var text: String?
        /// A quieter line under the text.
        var note: String?
        var id: String { label }
    }

    var facts: [Fact] {
        var facts: [Fact] = []
        if !out.isEmpty { facts.append(Fact(label: out.count == 1 ? "Fehlt" : "Fehlen", players: out)) }
        if !doubtful.isEmpty { facts.append(Fact(label: "Fraglich", players: doubtful)) }
        if facts.isEmpty { facts.append(Fact(label: "Elf", text: looked > 0 ? "komplett" : "nicht zu sehen")) }
        if let expected, expected > 0 {
            facts.append(Fact(label: "Erwartet", text: "etwa \(expected.formatted(.number.locale(Locale(identifier: "de_DE")))) Punkte"))
        }
        if let matchups {
            // Each part on a line of its own: on a phone the one sentence broke wherever it happened to.
            facts.append(Fact(label: "Spiele", text: "Ø \(matchups.win)\u{a0}% Siegchance\n\(matchups.favourites) von \(matchups.players) bei Favoriten",
                              note: versus.map { $0 == "ähnlich" ? "ähnlich wie deine" : "\($0) als deine" }))
        }
        return facts
    }
}

/// "12,3 Mio." / "−2,2 Mio." / "350 Tsd.", with a real minus sign (src/lib/leagueMoney.ts mio).
func mio(_ amount: Double) -> String {
    let value = abs(amount), sign = amount < 0 ? "−" : ""
    if value < 950_000 { return "\(sign)\(Int((value / 1000).rounded())) Tsd." }
    // An exact half goes up, as on the site (Foundation's default is to the even digit).
    let millions = (value / 1_000_000).formatted(.number.precision(.fractionLength(1)).rounded(rule: .toNearestOrAwayFromZero).locale(Locale(identifier: "de_DE")))
    return "\(sign)\(millions) Mio."
}

/// With a plus for what came in.
func signedMio(_ amount: Double) -> String { amount > 0 ? "+\(mio(amount))" : mio(amount) }

/// Seven quick taps on the build number (Einstellungen) unlock the Liga tab: none more than 1.5 s after the last.
struct SecretTaps {
    static let needed = 7
    static let within: TimeInterval = 1.5
    private var count = 0
    private var last = Date.distantPast

    /// True at the seventh tap in a row (the count starts over then).
    mutating func tap(at now: Date = .now) -> Bool {
        count = now.timeIntervalSince(last) > Self.within ? 1 : count + 1
        last = now
        guard count >= Self.needed else { return false }
        count = 0
        return true
    }
}

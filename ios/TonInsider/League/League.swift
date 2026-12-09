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

        struct Player: Decodable, Equatable { var name: String; var reason: String }
    }
}

extension League.Rival {
    var gapText: String {
        if gap == 0 { return "gleichauf" }
        return "\(abs(gap).formatted(.number.locale(Locale(identifier: "de_DE")))) Pkt. \(gap > 0 ? "vor" : "hinter") dir"
    }

    /// "Fehlen: …", "Fraglich: …", or that his eleven is whole.
    var lines: [String] {
        let named = { (list: [Player]) in list.map { "\($0.name) (\($0.reason))" }.joined(separator: ", ") }
        let lines = [out.isEmpty ? nil : "Fehlen: \(named(out)).", doubtful.isEmpty ? nil : "Fraglich: \(named(doubtful))."].compactMap { $0 }
        return lines.isEmpty ? [looked > 0 ? "Seine Elf ist komplett." : "Kein Team zu sehen."] : lines
    }
}

/// "12,3 Mio." / "−2,2 Mio." / "350 Tsd.", with a real minus sign (src/lib/leagueMoney.ts mio).
func mio(_ amount: Double) -> String {
    let value = abs(amount), sign = amount < 0 ? "−" : ""
    if value < 950_000 { return "\(sign)\(Int((value / 1000).rounded())) Tsd." }
    let millions = (value / 1_000_000).formatted(.number.precision(.fractionLength(1)).locale(Locale(identifier: "de_DE")))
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

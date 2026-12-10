import Foundation
import Testing
@testable import TonInsider

extension NetworkTests {
    @Suite(.serialized) @MainActor
    struct LeagueTests {
        private static let done = #"""
        {"done":true,"name":"Liga","day":12,"notes":["Im Minus: du (−2,2 Mio.)."],"far":"Kev auf Platz 1 ist 1.677 Punkte weg.","analysis":ANALYSIS,
         "rivals":[{"id":"2","name":"David","picture":"https://kickbase.b-cdn.net/user/x.jpe","place":3,"gap":-430,"out":[{"name":"Kane","reason":"verletzt"}],"doubtful":[],"looked":11,"matchups":{"win":41,"favourites":3,"players":11},"versus":"schwerer"}],"matchups":{"win":48,"favourites":5,"players":11},
         "managers":[
          {"id":"1","name":"Anton","me":true,"active":true,"cash":-2164339,"exact":true,"limit":-95123000,"room":92958661,"teamValue":288250000,"start":50000000,"transfers":-89796339,"undone":0,"points":12832000,"rewards":[{"label":"Spieltagssiege","count":2,"amount":2000000}],"bonus":10150000,"bonusDays":121,"base":-12314339,"seasonPoints":12832,"place":2},
          {"id":"2","name":"David","me":false,"active":true,"cash":-3400000.5,"exact":false,"limit":-79400000,"room":76000000,"teamValue":240600000,"start":50000000,"transfers":-136070000,"undone":50000000,"points":12402000,"rewards":[],"bonus":10200000,"bids":{"text":"Glatte Gebote, auf 1.000 genau (122 von 148 Käufen).","tip":"Ein paar Euro über der glatten Zahl reichen."},"trade":"58 % mit Gewinn, +74,3 Mio. · meist 5 Tage gehalten","dearest":"Kane, 76,6 Mio."}]}
        """#

        private func answer(_ analysis: String) -> Data { Data(Self.done.replacingOccurrences(of: "ANALYSIS", with: analysis).utf8) }
        private func model() -> LeagueModel { LeagueModel(api: API(session: StubProtocol.session(), tokens: MemoryTokenStore()), pause: .milliseconds(1)) }

        @Test func decodesTheLeague() throws {
            let league = try JSONDecoder.site.decode(League.self, from: answer(#"["Erster Absatz.","Zweiter."]"#))
            #expect(league.analysis == .text(["Erster Absatz.", "Zweiter."]))
            #expect(league.managers?.map(\.name) == ["Anton", "David"])
            #expect(league.managers?[1].bids?.tip == "Ein paar Euro über der glatten Zahl reichen.")
            #expect(league.managers?[1].undone == 50_000_000)
            let rival = try #require(league.rivals?.first)
            #expect(rival.gapText == "430 Pkt. hinter dir")
            #expect(rival.facts.map(\.label) == ["Fehlt", "Spiele"])
            #expect(rival.facts.last?.text == "Ø 41\u{a0}% Siegchance, 3 von 11 bei Favoriten, schwerer als deine")
            #expect(rival.matchups?.line(versus: rival.versus) == "Spiele: Ø 41\u{a0}% Siegchance, 3 von 11 bei Favoriten, schwerer als deine.")
            #expect(league.matchups?.line(mine: true) == "Deine Spiele: Ø 48\u{a0}% Siegchance, 5 von 11 bei Favoriten.")
            #expect(try JSONDecoder.site.decode(League.self, from: answer(#""pending""#)).analysis == .pending)
            #expect(try JSONDecoder.site.decode(League.self, from: Data(#"{"done":false,"progress":0.25}"#.utf8)) == League(done: false, progress: 0.25))
        }

        @Test func datesTheOutlookAndSaysWhenTheNextOneComes() throws {
            let at = try Date("2026-12-10T13:41:00Z", strategy: .iso8601)
            var league = League(done: true, day: 13, analysis: .text(["Absatz."]), analysisAt: at)
            #expect(league.writtenLine == "Vor Spieltag 14, geschrieben am Do., 10.12., 14:41 Uhr. Die Listen nebenan sind immer aktuell.")
            league = League(done: true, day: 13, analysisFrom: at)
            let monday = try Date("2026-12-07T22:30:00Z", strategy: .iso8601)
            #expect(league.wait(now: monday).title == "Ausblick in 3 Tagen")
            #expect(league.wait(now: monday).text == "Er wird am Do., 10.12., 14:41 Uhr für Spieltag 14 geschrieben, wenn die erwarteten Aufstellungen stehen.")
            #expect(league.wait(now: at.addingTimeInterval(-20 * 3600)).title == "Ausblick morgen")
            #expect(league.wait(now: at.addingTimeInterval(-3600)).title == "Ausblick heute")
            #expect(League(done: true).wait().title == "Noch kein Ausblick")
        }

        @Test func saysWhenARivalsElevenIsWhole() {
            var rival = League.Rival(id: "1", name: "A", gap: 12, out: [], doubtful: [.init(name: "Bah", reason: "nur Alternative")], looked: 11)
            #expect(rival.gapText == "12 Pkt. vor dir")
            #expect(rival.facts == [.init(label: "Fraglich", players: [.init(name: "Bah", reason: "nur Alternative")])])
            rival.doubtful = []
            #expect(rival.facts == [.init(label: "Elf", text: "komplett")])
            rival.gap = 0
            #expect(rival.gapText == "gleichauf")
        }

        @Test func writesMoneyLikeTheSite() {
            #expect([12_345_678, -2_164_339, 350_000, -40_400, 999_999].map(mio) == ["12,3 Mio.", "−2,2 Mio.", "350 Tsd.", "−40 Tsd.", "1,0 Mio."])
            #expect(signedMio(2_000_000) == "+2,0 Mio.")
            #expect(signedMio(-89_796_339) == "−89,8 Mio.")
        }

        @Test func unlocksAtTheSeventhQuickTap() {
            var taps = SecretTaps()
            let start = Date(timeIntervalSince1970: 1000)
            let firstSix = (0..<6).map { taps.tap(at: start.addingTimeInterval(Double($0) * 0.3)) }
            let seventh = taps.tap(at: start.addingTimeInterval(1.9))
            #expect(firstSix == Array(repeating: false, count: 6))
            #expect(seventh)
            // A pause starts the count over.
            var slow = SecretTaps()
            let slowTaps = (0..<7).map { slow.tap(at: start.addingTimeInterval(Double($0) * 2)) }
            #expect(!slowTaps.contains(true))
        }

        @Test func asksUntilTheLeagueIsReadAndThenForTheOutlook() async throws {
            let answers = Locked([Data(#"{"done":false,"progress":0.4}"#.utf8), answer(#""pending""#), answer(#"["Fertig."]"#)])
            let asked = Locked(0)
            StubProtocol.handler = { request in
                #expect(request.url?.path() == "/api/kickbase/league/")
                asked.value += 1
                var left = answers.value
                let next = left.count > 1 ? left.removeFirst() : left[0]
                answers.value = left
                return (response(200), next)
            }
            let model = model()
            await model.load()
            #expect(asked.value == 3)
            #expect(model.league?.analysis == .text(["Fertig."]))
            #expect(model.league?.managers?.count == 2)
            #expect(model.progress == nil && !model.loading && !model.signedOut)
        }

        @Test func showsTheLoginWithoutAKickbaseSession() async {
            StubProtocol.handler = { _ in (response(401), Data(#"{"error":"Nicht angemeldet."}"#.utf8)) }
            let model = model()
            await model.load()
            #expect(model.signedOut && model.league == nil)
        }
    }
}

import Foundation
import Testing
import UserNotifications
@testable import TonInsider

/// iOS's side of the notifications, played: what the reader answers, and whether a token was asked for.
@MainActor
final class FakePushSystem: PushSystem {
    var allows: Bool
    var asked = 0
    var registered = 0
    init(allows: Bool) { self.allows = allows }
    func status() async -> UNAuthorizationStatus { allows ? .authorized : .denied }
    func ask() async -> Bool { asked += 1; return allows }
    func register() { registered += 1 }
}

extension NetworkTests {
    @Suite(.serialized) @MainActor
    struct PushTests {
        private func model(allows: Bool, defaults: UserDefaults = UserDefaults(suiteName: UUID().uuidString)!) -> (PushModel, FakePushSystem, UserDefaults) {
            let system = FakePushSystem(allows: allows)
            let api = API(session: StubProtocol.session(), tokens: MemoryTokenStore())
            return (PushModel(api: api, defaults: defaults, system: system), system, defaults)
        }

        private nonisolated static func body(_ request: URLRequest) -> String {
            guard let s = request.httpBodyStream else { return "" }
            s.open(); defer { s.close() }
            var buf = [UInt8](repeating: 0, count: 1024); let n = s.read(&buf, maxLength: 1024)
            return String(decoding: buf.prefix(max(0, n)), as: UTF8.self)
        }

        @Test func nothingIsAskedUntilASwitchIsTurnedOn() async {
            let calls = Box(0)
            StubProtocol.handler = { _ in calls.value += 1; return (response(200), Data(#"{"news":false,"lineups":false}"#.utf8)) }
            let (push, system, _) = model(allows: true)
            await push.start()
            #expect(!push.wanted && system.asked == 0 && system.registered == 0 && calls.value == 0)
        }

        @Test func turningOneOnAsksIOSAndTellsTheSiteOnceTheTokenIsThere() async {
            let posted = Box<[String]>([])
            StubProtocol.handler = { request in
                if request.url?.absoluteString.contains("api/push") == true { posted.value.append(Self.body(request)) }
                return (response(200), Data(#"{"news":true,"lineups":false}"#.utf8))
            }
            let (push, system, defaults) = model(allows: true)
            await push.set(news: true)
            #expect(push.news && !push.lineups && system.asked == 1 && system.registered == 1)
            // No token yet: nothing to tell.
            #expect(posted.value.isEmpty)
            await push.received(token: Data([0xAB, 0x01, 0xFF]))
            #expect(posted.value.count == 1)
            #expect(posted.value[0].contains(#""token":"ab01ff""#) && posted.value[0].contains(#""news":true"#) && posted.value[0].contains(#""lineups":false"#))
            #expect(push.registration == PushModel.Registration(token: "ab01ff", sandbox: PushModel.sandbox, news: true, lineups: false, results: false))
            // Kept across a restart; the next start asks for the token again.
            let (again, system2, _) = model(allows: true, defaults: defaults)
            #expect(again.news && !again.lineups)
            await again.start()
            #expect(system2.registered == 1 && system2.asked == 0)
        }

        @Test func aNoFromIOSLeavesBothOff() async {
            StubProtocol.handler = { _ in (response(200), Data(#"{"news":false,"lineups":false}"#.utf8)) }
            let (push, system, _) = model(allows: false)
            await push.set(lineups: true)
            #expect(!push.wanted && push.denied && system.registered == 0)
            await push.start()
            #expect(push.denied)
        }

        @Test func turningTheLastOneOffTellsTheSiteToo() async {
            let posted = Box<[String]>([])
            StubProtocol.handler = { request in
                if request.url?.absoluteString.contains("api/push") == true { posted.value.append(Self.body(request)) }
                return (response(200), Data(#"{"news":false,"lineups":false}"#.utf8))
            }
            let (push, system, _) = model(allows: true)
            await push.set(news: true)
            await push.received(token: Data([0x01]))
            await push.set(news: false)
            #expect(!push.wanted && system.asked == 1)
            #expect(posted.value.last?.contains(#""news":false"#) == true)
        }

        @Test func resultsAreAKindOfTheirOwn() async {
            let posted = Box<[String]>([])
            StubProtocol.handler = { request in
                if request.url?.absoluteString.contains("api/push") == true { posted.value.append(Self.body(request)) }
                return (response(200), Data(#"{"news":false,"lineups":false,"results":true}"#.utf8))
            }
            let (push, system, defaults) = model(allows: true)
            await push.set(results: true)
            await push.received(token: Data([0x02]))
            #expect(push.results && !push.news && push.wanted && system.asked == 1)
            #expect(posted.value.last?.contains(#""results":true"#) == true)
            #expect(model(allows: true, defaults: defaults).0.results)
        }

        @Test func aNotificationsPostIsReadFromItsPayload() {
            #expect(AppDelegate.article(in: ["aps": ["alert": "x"], "article": 421121]) == 421121)
            #expect(AppDelegate.article(in: ["article": NSNumber(value: 7)]) == 7)
            #expect(AppDelegate.article(in: ["article": "12"]) == 12)
            #expect(AppDelegate.article(in: ["aps": [:]]) == nil)
        }
    }
}

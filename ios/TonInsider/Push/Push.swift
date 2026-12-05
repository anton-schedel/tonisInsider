import Observation
import SwiftUI
import UIKit
import UserNotifications

/// Push notifications (src/lib/push.ts on the site): news about your players (the Kickbase squad and the scout list),
/// which of them start when a club's lineup is confirmed, and after the final whistle the result with their points.
/// Three switches in Einstellungen; iOS is only asked
/// for its permission when the first one is turned on. They belong to the signed-in account: the site knows the
/// scout list, and keeps the squad whenever Mein Team loads.
@Observable @MainActor
final class PushModel {
    static let shared = PushModel()

    /// What the reader chose (kept on the phone; the site is told with the phone's token).
    private(set) var news: Bool
    private(set) var lineups: Bool
    private(set) var results: Bool
    /// iOS said no (now or earlier): the switches can't do anything until that is changed in the system's settings.
    private(set) var denied = false
    /// The post of a tapped notification, until the News tab has opened it.
    var openArticle: Int?

    private var token: String?
    private let api: API
    private let defaults: UserDefaults
    private let system: PushSystem

    var wanted: Bool { news || lineups || results }

    init(api: API = .shared, defaults: UserDefaults = .standard, system: PushSystem = LivePushSystem()) {
        self.api = api
        self.defaults = defaults
        self.system = system
        news = defaults.bool(forKey: "pushNews")
        lineups = defaults.bool(forKey: "pushLineups")
        results = defaults.bool(forKey: "pushResults")
    }

    /// What the site is told (POST /api/push/).
    struct Registration: Encodable, Equatable { var token: String; var sandbox: Bool; var news: Bool; var lineups: Bool; var results: Bool }
    private struct Kept: Decodable { var news: Bool; var lineups: Bool }

    /// A development build's token is one of Apple's sandbox; TestFlight's and the App Store's are not.
    static var sandbox: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    /// At launch and whenever the app comes to the front: a phone that wants notifications asks for its token
    /// again (it can change) and learns whether iOS still allows them.
    func start() async {
        denied = await system.status() == .denied
        if wanted && !denied { system.register() }
    }

    /// A switch was moved. Turning the first one on asks iOS; a no leaves all of them off.
    func set(news: Bool? = nil, lineups: Bool? = nil, results: Bool? = nil) async {
        let wantsNews = news ?? self.news, wantsLineups = lineups ?? self.lineups, wantsResults = results ?? self.results
        if wantsNews || wantsLineups || wantsResults {
            guard await system.ask() else {
                denied = true
                keep(news: false, lineups: false, results: false)
                return
            }
            denied = false
        }
        keep(news: wantsNews, lineups: wantsLineups, results: wantsResults)
        if wanted { system.register() }
        await sync()
    }

    /// iOS handed out the phone's token (or a new one).
    func received(token data: Data) async {
        token = data.map { String(format: "%02x", $0) }.joined()
        await sync()
    }

    /// Tells the site what this phone wants; also after a login or logout (the notifications are the account's).
    /// Without a token yet there is nothing to tell: it comes with `received`.
    func sync() async {
        guard let registration else { return }
        let _: Kept? = try? await api.post("api/push/", json: registration)
        // The site keeps the squad when Mein Team loads: once now, so the news start without opening that tab.
        if wanted && api.isSignedIn { let _: AppTeam? = try? await api.get("api/app/my-team/") }
    }

    var registration: Registration? {
        token.map { Registration(token: $0, sandbox: Self.sandbox, news: news, lineups: lineups, results: results) }
    }

    private func keep(news: Bool, lineups: Bool, results: Bool) {
        self.news = news
        self.lineups = lineups
        self.results = results
        defaults.set(news, forKey: "pushNews")
        defaults.set(lineups, forKey: "pushLineups")
        defaults.set(results, forKey: "pushResults")
    }
}

/// iOS's side of it, apart so the model can be tested.
@MainActor
protocol PushSystem: Sendable {
    func status() async -> UNAuthorizationStatus
    /// Asks the reader (once; later it only answers what was said). True when notifications are allowed.
    func ask() async -> Bool
    /// Asks Apple for the phone's token; it arrives at the app delegate.
    func register()
}

struct LivePushSystem: PushSystem {
    func status() async -> UNAuthorizationStatus { await UNUserNotificationCenter.current().notificationSettings().authorizationStatus }
    func ask() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false }
    func register() { UIApplication.shared.registerForRemoteNotifications() }
}

/// What SwiftUI's app can't receive itself: the phone's token, and the tap on a notification.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { await PushModel.shared.received(token: deviceToken) }
    }

    /// No token (no network, or a build without the entitlement): nothing to tell the site; the next start tries again.
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}

    /// A notification while the app is open is shown too: it is news either way.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// A tap opens the post it is about.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let article = Self.article(in: response.notification.request.content.userInfo)
        await MainActor.run { PushModel.shared.openArticle = article }
    }

    /// The post's id from a notification's payload ({"aps": …, "article": 421121}).
    nonisolated static func article(in userInfo: [AnyHashable: Any]) -> Int? {
        (userInfo["article"] as? Int) ?? (userInfo["article"] as? NSNumber)?.intValue ?? (userInfo["article"] as? String).flatMap(Int.init)
    }
}

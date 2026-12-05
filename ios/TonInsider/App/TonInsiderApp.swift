import SwiftUI

@main
struct TonInsiderApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var push = PushModel.shared
    @State private var feed = FeedStore()
    @State private var account: Account
    @State private var scout: ScoutStore
    @State private var chats: ChatsModel
    @AppStorage("appearance") private var appearance: Appearance?

    init() {
        Analytics.start()
        let account = Account()
        _account = State(initialValue: account)
        // The account's list once signed in to Kickbase or LigaInsider (the website's kbin/liin).
        _scout = State(initialValue: ScoutStore { account.kickbase || account.ligaInsider })
        // "Deine Chats" belong to the LigaInsider login.
        _chats = State(initialValue: ChatsModel { account.ligaInsider })
    }
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(feed)
                .environment(account)
                .environment(scout)
                .environment(chats)
                .environment(push)
                // A phone that wants notifications asks for its token at every start (it can change).
                .task { await push.start() }
                // Either login coming or going can change whose list it is (the Kickbase account's if there is one).
                // The notifications are the account's too: the site is told whose phone this is now.
                .onChange(of: [account.kickbase, account.ligaInsider]) { Task { await scout.load(); await push.sync() } }
                .onChange(of: account.ligaInsider) { Task { await chats.check(force: true) } }
                .task {
                    // The bubble's red number: a look every few minutes while the app is open (ChatsModel.checkEvery).
                    // The first one after the news have had their turn, so the start stays quick.
                    try? await Task.sleep(for: .seconds(4))
                    while !Task.isCancelled {
                        await chats.check()
                        try? await Task.sleep(for: .seconds(60))
                    }
                }
                .preferredColorScheme((appearance ?? .light).scheme)
                .tint(Color.tiForeground)
                .task { await scout.load() }
                .task {
                    await feed.loadCached()
                    // While the app is open: a look every 30 s. Unchanged, the site answers 304 without the feed
                    // (ETag); new articles reach the site within about a minute (the Worker's news check).
                    while !Task.isCancelled {
                        await feed.refresh()
                        try? await Task.sleep(for: .seconds(30))
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await feed.refresh(); await chats.check(); await push.start() } }
                }
        }
    }
}

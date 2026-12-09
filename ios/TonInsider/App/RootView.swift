import SwiftUI

/// The selected tab, shared so a screen can send the reader elsewhere (e.g. to the logins).
@Observable @MainActor
final class Tabs {
    enum Tab: String { case news, lineups, myTeam, scouting, settings }
    var selected: Tab = .news
    /// Liga is open on top of Mein Team (the button there, or "Zur Liga" after unlocking it).
    var league = false

    init() {
        #if DEBUG
        // Screenshots: launch with -TITab lineups
        if let raw = UserDefaults.standard.string(forKey: "TITab"), let tab = Tab(rawValue: raw) { selected = tab }
        // -TILeague YES: Liga open on Mein Team.
        if UserDefaults.standard.bool(forKey: "TILeague") { selected = .myTeam; league = true }
        #endif
    }
}

/// The website's five tabs, each with its own navigation stack (so every tab keeps its place). The site's sixth,
/// Liga, is a button on Mein Team here (an iPhone's tab bar holds five; a sixth would push two under "More").
struct RootView: View {
    typealias Tab = Tabs.Tab
    @State private var tabs = Tabs()
    @Environment(FeedStore.self) private var feed
    @Environment(ScoutStore.self) private var scout
    @Environment(PushModel.self) private var push

    /// Scouted players with news since the list was last looked at.
    private var unseen: Int { feed.feed.map { scout.state.unseen(in: $0, now: .now).count } ?? 0 }

    var body: some View {
        @Bindable var tabs = tabs
        TabView(selection: $tabs.selected) {
            SwiftUI.Tab("News", systemImage: "newspaper", value: Tab.news) {
                NewsStack()
            }
            SwiftUI.Tab("Aufstellungen", systemImage: "sportscourt", value: Tab.lineups) {
                LineupsStack()
            }
            SwiftUI.Tab("Mein Team", systemImage: "person.crop.circle", value: Tab.myTeam) {
                NavigationStack { MyTeamView() }
            }
            SwiftUI.Tab("Scouting", systemImage: "magnifyingglass", value: Tab.scouting) {
                NavigationStack { ScoutingView() }
            }
            .badge(unseen)
            SwiftUI.Tab("Einstellungen", systemImage: "gearshape", value: Tab.settings) {
                NavigationStack { SettingsView() }
            }
        }
        .environment(tabs)
        // A tapped notification: its post opens in News (NewsStack takes it from there).
        .onChange(of: push.openArticle, initial: true) { _, article in if article != nil { tabs.selected = .news } }
        .onChange(of: tabs.selected, initial: true) { _, tab in Analytics.screen(tab.rawValue) }
    }
}

/// The lineups tab's stack; in DEBUG, -TIClub <slug> opens a club right away (screenshots).
private struct LineupsStack: View {
    // A club's page pushes its news' articles, an article its club: every route of withSiteRoutes, not only clubs
    // (a path typed [ClubRoute] takes nothing else, and the links to articles did nothing).
    @State private var path: NavigationPath = {
        var path = NavigationPath()
        #if DEBUG
        if let slug = UserDefaults.standard.string(forKey: "TIClub") {
            path.append(ClubRoute(slug: slug))
            // -TIClubArticle <id>: an article on top of the club, as a tap on one of its news.
            let article = UserDefaults.standard.integer(forKey: "TIClubArticle")
            if article > 0 { path.append(ArticleRoute(id: article)) }
        }
        #endif
        return path
    }()

    var body: some View {
        NavigationStack(path: $path) { LineupsView() }
    }
}

/// The news tab's stack; in DEBUG, -TIArticle <id> opens an article right away (screenshots).
private struct NewsStack: View {
    // Articles, club pages and "Deine Chats" all push onto it.
    @State private var path: NavigationPath = {
        var path = NavigationPath()
        #if DEBUG
        let id = UserDefaults.standard.integer(forKey: "TIArticle")
        // -TIFocus <comment id>: opened at that conversation, as from "Deine Chats".
        let focus = UserDefaults.standard.integer(forKey: "TIFocus")
        let chat = UserDefaults.standard.integer(forKey: "TIChat")
        if id > 0 { path.append(ArticleRoute(id: id, comment: focus > 0 ? focus : nil, chat: chat > 0 ? chat : nil)) }
        if UserDefaults.standard.bool(forKey: "TIChats") { path.append(ChatsRoute()) }
        #endif
        return path
    }()

    @Environment(PushModel.self) private var push
    @Environment(FeedStore.self) private var feed

    var body: some View {
        NavigationStack(path: $path) { NewsView() }
            // A tapped notification's post, on top of whatever is open. The feed is asked first: the post can be
            // newer than what the phone has.
            .task(id: push.openArticle) {
                guard let id = push.openArticle else { return }
                if feed.feed?.articles.contains(where: { $0.id == id }) != true { await feed.refresh() }
                push.openArticle = nil
                path.append(ArticleRoute(id: id))
            }
    }
}

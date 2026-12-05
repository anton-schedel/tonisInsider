import SwiftUI

/// What a player's card shows (src/lib/card.ts CardData): from a club's pitch or Mein Team.
struct PlayerCardData: Codable, Hashable, Identifiable, Sendable {
    /// LigaInsider player id (lets the card put him on the scout list).
    var id: Int?
    var name: String
    var photo: String?
    var crest: String?
    /// "vs Bayern · Sa. 07.11. 15:30"
    var match: String?
    var status: String?
    var tone: String?
    var pos: String?
    var goal: Int?
    var scorer: Int?
    var card: Int?
    var cleanSheet: Int?
    var win: Int?
    var news: [CardNews]?
    /// His club's page ("/vereine/<slug>/") for "Zum Verein": Mein Team and Scouting (a club's own page has none).
    var href: String?
    /// From kickoff on (set by the screen that opens the card): his Kickbase id, for "Punkte am Spieltag".
    var kickbaseId: String?
    /// From kickoff on: his points, the card's big number then.
    var points: PointsLabel?

    var clubSlug: String? {
        href.flatMap { $0.split(separator: "/").last.map(String.init) }
    }

    struct CardNews: Codable, Hashable, Sendable { var id: Int; var title: String; var type: NewsType; var at: Date }

    var statusTone: Tone {
        switch tone { case "green": .green; case "yellow": .yellow; case "red": .red; default: .grey }
    }
}

extension PlayerCardData {
    /// A predicted starter (or his alternative) on a club's pitch.
    /// `news`: his articles when already looked up (the scouting list does it once for everyone).
    init(_ p: PlayerRef, lineup: Lineup, feed: AppFeed, pos: String?, status: (String, Tone), news: [Article]? = nil) {
        let fixture = feed.fixtures.first { $0.home == lineup.club.slug || $0.away == lineup.club.slug }
        let home = fixture?.home == lineup.club.slug
        let insight = feed.insights[String(p.id)]
        self.init(
            id: p.id, name: p.name, photo: p.photo, crest: lineup.club.crest, match: lineup.matchLine, status: status.0,
            tone: "\(status.1)", pos: pos, goal: insight?.goal, scorer: insight?.scorer, card: insight?.card,
            cleanSheet: fixture?.cleanSheet.map { home ? $0.home : $0.away },
            win: fixture?.chances.map { home ? $0.home : $0.away },
            news: (news ?? feed.newsOf(player: p.id)).prefix(PlayerCardView.newsAtFullSize).map { CardNews(id: $0.id, title: $0.headline, type: $0.newsType, at: $0.publishedAt) }
        )
    }
}

/// The card as a sheet, laid out like the website's (PlayerCard.astro, a FIFA card): the telling chance big at the
/// top, who it is at the bottom of that column, the photo in its window beside it; the other chances in one row,
/// then his news; Scouten and Schließen stay at the bottom.
struct PlayerCardView: View {
    let data: PlayerCardData
    var openArticle: ((Int) -> Void)?
    var openClub: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss

    /// "Punkte am Spieltag" (from kickoff on, data.kickbaseId set): nil until the first load starts.
    private enum Breakdown { case loading, loaded(PlayerPoints), failed }
    @State private var breakdown: Breakdown?
    @State private var allLines = false
    /// How far the card is pulled up: at full size there is room, so it shows all of his actions and more of his news.
    @State private var detent: PresentationDetent = .medium
    /// His latest news at half size, and how many the card holds for full size.
    static let newsShown = 3
    static let newsAtFullSize = 8

    /// Whether the card is a half sheet that can be pulled up to full size and scrolls: with the actions behind his
    /// points (from kickoff on), or when what it holds doesn't fit the screen. Else it is exactly as tall as its
    /// content, two news or eight, with nothing to scroll and nothing to pull.
    static func scrolls(points: Bool, fits: Bool) -> Bool { points || !fits }

    /// His points' breakdown is shown or on its way (the six lines' placeholders): the card is the half sheet then.
    private var pointsMode: Bool {
        switch breakdown {
        case .loaded(let p): p.live.state != 0 && !p.lines.isEmpty
        case .failed: false
        // Not answered yet: on its way if he has points to ask for.
        case .loading, nil: data.kickbaseId != nil
        }
    }

    /// The content's and the buttons' height as laid out, and the most a fitted card may take of the screen.
    @State private var contentHeight: CGFloat = 0
    @State private var barHeight: CGFloat = 0
    private static let fittedShare = 0.86
    private var fitted: CGFloat { (contentHeight + barHeight).rounded(.up) }
    private var screenHeight: CGFloat {
        (UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive } as? UIWindowScene)?.screen.bounds.height ?? 800
    }
    private var scrolls: Bool { Self.scrolls(points: pointsMode, fits: fitted <= screenHeight * Self.fittedShare) }
    /// Not measured yet (the first frame): the half sheet, as before.
    private var detents: Set<PresentationDetent> {
        scrolls || fitted == 0 ? [.medium, .large] : [.height(fitted)]
    }

    @Environment(ScoutStore.self) private var scout

    /// The sheet's way in: what arrives during it waits for its end.
    private static let opening = Duration.milliseconds(500)

    init(data: PlayerCardData, openArticle: ((Int) -> Void)? = nil, openClub: ((String) -> Void)? = nil) {
        self.data = data
        self.openArticle = openArticle
        self.openClub = openClub
        // A breakdown already loaded (he was tapped before, or the press brought it in time) is there at once.
        _breakdown = State(initialValue: data.kickbaseId.flatMap { PointsBreakdown.shared.fresh($0) }.map(Breakdown.loaded))
    }

    /// A card chance from this much on is shown as a warning (PlayerCard.astro CARD_WARN).
    private static let cardWarn = 30

    private var hero: (key: String, value: Int?, label: String) {
        if let v = data.scorer { return ("scorer", v, "Scorer") }
        if let v = data.goal { return ("goal", v, "Tor") }
        if let v = data.cleanSheet { return ("cleanSheet", v, "Zu Null") }
        if let v = data.win { return ("win", v, "Sieg") }
        return ("", nil, "Scorer")
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    top
                    if let match = data.match {
                        Text(match).font(.system(size: 14)).foregroundStyle(Color.tiMuted).padding(.top, 12)
                    }
                    pointsOrStats
                    news
                }
                .padding(.horizontal, 24)
                .padding(.top, 28)
                .padding(.bottom, 16)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
            }
            // A fitted card has nothing to scroll: it doesn't give under the finger either.
            .scrollBounceBehavior(.basedOnSize)
            // A star that couldn't be saved says why right above it; the card stays for that.
            ScoutProblem().padding(.horizontal, 22).padding(.top, 10)
            HStack(spacing: 10) {
                // The star changes for a blink, then the card goes (PlayerCard.astro).
                if let id = data.id { ScoutButton(playerId: id) { dismiss() } }
                if let slug = data.clubSlug, let openClub { Button("Zum Verein") { openClub(slug) }.buttonStyle(.quiet) }
                Button("Schließen") { dismiss() }.buttonStyle(.primary)
            }
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 8)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
        }
        .task(id: data.kickbaseId) {
            guard let id = data.kickbaseId, breakdown == nil else { return }
            // Lines that come in while the card is still sliding in would change it under way: they wait until it
            // stands, then fade in (so does the way back to the odds when Kickbase fails).
            async let settled: Void? = try? Task.sleep(for: Self.opening)
            let loaded = try? await PointsBreakdown.shared.load(id)
            _ = await settled
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.18)) { breakdown = loaded.map(Breakdown.loaded) ?? .failed }
        }
        // A message nobody read doesn't wait for the next card.
        .onDisappear { scout.message = nil }
        .presentationDetents(detents, selection: $detent)
        // The card follows its content: a fitted one takes its height as soon as it is known, and when the content
        // changes (the points' lines arrive, or give way to his chances).
        .onChange(of: detents, initial: true) { _, now in
            if !now.contains(detent) { detent = now.contains(.medium) ? .medium : now.first ?? .medium }
        }
        // Pulled up to full size: every action behind his points, without the tap on "Alle N Aktionen".
        .onChange(of: detent) { _, now in
            if now == .large { withAnimation(.easeOut(duration: 0.2)) { allLines = true } }
        }
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        // A solid sheet: through iOS's glass the pitch's green ran behind the text.
        .presentationBackground(Color.tiBackground)
    }

    private var top: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 0) {
                // From kickoff on the big number is his points, not the odds before the match (PlayerCard.astro).
                if let points = data.points {
                    Text(points.text)
                        .font(.system(size: 52, weight: .heavy)).tracking(-2.2).monospacedDigit()
                        .foregroundStyle(points.tier?.ink ?? Color.tiForeground)
                        .minimumScaleFactor(0.7).lineLimit(1)
                    HStack(spacing: 6) {
                        Text("Punkte")
                        if points.live { LiveDot(color: .tiLive) }
                    }
                    .font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.top, 5)
                } else {
                    Text(hero.value.map { "\($0)\u{a0}%" } ?? "–")
                        .font(.system(size: 52, weight: .heavy)).tracking(-2.2).monospacedDigit()
                        .minimumScaleFactor(0.7).lineLimit(1)
                    Text(hero.label).font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.top, 5)
                }
                Spacer(minLength: 12)
                Text(data.name).font(.system(size: 24, weight: .heavy)).tracking(-0.6).lineLimit(3).minimumScaleFactor(0.8)
                HStack(spacing: 6) {
                    if let crest = data.crest { Crest(url: siteURL(crest), size: 20) }
                    if let pos = data.pos { Text(pos).font(.system(size: 14, weight: .bold)) }
                    if let status = data.status { Pill(text: status, tone: data.statusTone, large: true) }
                }
                .padding(.top, 7)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // The picture window of a trading card: the photo whole, from the top.
            ZStack {
                Color.tiSurface
                if data.photo == nil {
                    Text(initials(data.name)).font(.system(size: 40, weight: .bold)).foregroundStyle(Color.tiMuted)
                } else {
                    RemoteImage(url: siteURL(data.photo)).frame(width: 148, height: 151, alignment: .top)
                }
            }
            .frame(width: 148, height: 151)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// From kickoff on, instead of the odds: what he did and what it was worth; the odds again if Kickbase fails.
    @ViewBuilder private var pointsOrStats: some View {
        switch breakdown ?? (data.kickbaseId != nil ? .loading : .failed) {
        case .loading:
            pointsBox {
                // As tall as the six lines that replace them, so the card keeps its height.
                ForEach([0.62, 0.48, 0.55, 0.4, 0.5, 0.36], id: \.self) { w in
                    HStack {
                        Capsule().fill(Color.tiSurface).frame(width: 240 * w, height: 12)
                        Spacer()
                        Capsule().fill(Color.tiSurface).frame(width: 28, height: 12)
                    }
                    .frame(height: 37)
                }
            }
            .transition(.opacity)
        case .loaded(let p) where p.live.state != 0 && !p.lines.isEmpty:
            let visible = PointsBreakdown.visible(p.lines, all: allLines)
            pointsBox {
                ForEach(Array(visible.shown.enumerated()), id: \.offset) { index, line in
                    if index > 0 { Divider().overlay(Color.tiHairline) }
                    HStack(spacing: 8) {
                        Text(line.name).font(.system(size: 15)).lineLimit(1)
                        Spacer(minLength: 8)
                        if line.count > 1 { Text("\(line.count)×").font(.system(size: 15)).foregroundStyle(Color.tiMuted).monospacedDigit() }
                        Text(line.points > 0 ? "+\(line.points)" : "\(line.points)")
                            .font(.system(size: 15, weight: .bold)).monospacedDigit()
                            .foregroundStyle(PointsTier.action(line.points).ink)
                    }
                    .frame(minHeight: 36)
                }
                if visible.hidden > 0 {
                    Button("Alle \(p.lines.count) Aktionen") { withAnimation(.easeOut(duration: 0.2)) { allLines = true } }
                        .font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.tiForeground)
                        .buttonStyle(.plain).padding(.top, 8)
                }
            }
            .transition(.opacity)
        default:
            stats.transition(.opacity)
        }
    }

    private func pointsBox(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Punkte am Spieltag").font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.bottom, 2)
            content()
        }
        .padding(.top, 12)
        .overlay(alignment: .top) { Rectangle().fill(Color.tiForeground.opacity(0.12)).frame(height: 1) }
        .padding(.top, 16)
    }

    /// The other chances in one row of equal columns, value over label.
    @ViewBuilder private var stats: some View {
        let all: [(key: String, value: Int?, label: String)] = [("goal", data.goal, "Tor"), ("win", data.win, "Sieg"), ("cleanSheet", data.cleanSheet, "Zu Null"), ("card", data.card, "Karte")]
        let shown = all.filter { $0.value != nil && $0.key != hero.key }
        if !shown.isEmpty {
            HStack(alignment: .top, spacing: 12) {
                ForEach(shown, id: \.key) { s in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(s.value!)\u{a0}%")
                            .font(.system(size: 26, weight: .heavy)).tracking(-0.8).monospacedDigit()
                            .foregroundStyle(s.key == "card" && s.value! >= Self.cardWarn ? Color.tiYellow : Color.tiForeground)
                        Text(s.label).font(.system(size: 13)).foregroundStyle(Color.tiMuted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.top, 14)
            .overlay(alignment: .top) { Rectangle().fill(Color.tiForeground.opacity(0.12)).frame(height: 1) }
            .padding(.top, 14)
        }
    }

    @ViewBuilder private var news: some View {
        // Posts scheduled for later appear from their minute, as everywhere else.
        if let out = data.news?.filter({ $0.at <= .now }), !out.isEmpty {
            // Beside his points the three latest (pulled up to full size, the ones before them too); a card without
            // them shows what it has, and is as tall as that.
            let news = Array(out.prefix(!pointsMode || detent == .large ? Self.newsAtFullSize : Self.newsShown))
            VStack(alignment: .leading, spacing: 0) {
                Text("News").font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.bottom, 2)
                ForEach(Array(news.enumerated()), id: \.element.id) { index, n in
                    if index > 0 { Divider().overlay(Color.tiHairline) }
                    Button { openArticle?(n.id) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(n.title).font(.system(size: 15, weight: .semibold)).lineLimit(2).multilineTextAlignment(.leading)
                            HStack(spacing: 6) {
                                if let pill = n.type.pill { Pill(text: pill.label, tone: pill.tone) }
                                Text(Berlin.when(n.at)).font(.system(size: 12)).foregroundStyle(Color.tiMuted).monospacedDigit()
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.pressRow)
                    .disabled(openArticle == nil)
                }
            }
            .padding(.top, 12)
            .overlay(alignment: .top) { Rectangle().fill(Color.tiForeground.opacity(0.12)).frame(height: 1) }
            .padding(.top, 16)
        }
    }
}

extension View {
    /// Shows a player's card as a sheet; his news open the article, "Zum Verein" the club, once the sheet is down.
    func playerCard(_ card: Binding<PlayerCardData?>) -> some View {
        modifier(PlayerCardPresenter(card: card))
    }
}

private struct PlayerCardPresenter: ViewModifier {
    @Binding var card: PlayerCardData?
    @State private var next: AnyHashable?
    @State private var article: ArticleRoute?
    @State private var club: ClubRoute?

    func body(content: Content) -> some View {
        content
            .sheet(item: $card, onDismiss: {
                // Pushed only once the sheet is gone, so the two animations don't collide.
                if let route = next as? ArticleRoute { article = route }
                if let route = next as? ClubRoute { club = route }
                next = nil
            }) { data in
                PlayerCardView(data: data,
                               openArticle: { next = ArticleRoute(id: $0); card = nil },
                               openClub: { next = ClubRoute(slug: $0); card = nil })
            }
            // His points' breakdown is asked for as soon as he is tapped, before the sheet is on its way.
            .onChange(of: card?.kickbaseId, initial: true) { _, id in
                if let id { PointsBreakdown.shared.warm(id) }
            }
            .navigationDestination(item: $article) { ArticleDestination(id: $0.id) }
            .navigationDestination(item: $club) { ClubDestination(slug: $0.slug) }
    }
}

extension Berlin {
    /// "vor 3 Std." within a day, else the day ("Mi. 07.10."): when a news item came (player card, scout list;
    /// src/lib/format.ts when).
    static func when(_ date: Date, now: Date = .now) -> String {
        now.timeIntervalSince(date) < 86400 ? ago(date, now: now) : shortDay(date)
    }
}

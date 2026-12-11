import SwiftUI

/// The way to Liga from Mein Team's header, like "Chats" on News.
struct LeagueButton: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Image(systemName: "chart.bar").font(.system(size: 15, weight: .semibold))
                Text("Liga").font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(Color.tiForeground)
            .padding(.horizontal, 13)
            .frame(height: 36)
            .background(Color.tiSurface, in: Capsule())
        }
        .buttonStyle(.press)
    }
}

/// Liga (src/pages/liga.astro), which seven taps on the build number unlock; opened from Mein Team: the written
/// outlook before the matchday, who is in reach of you and what their elevens are missing, how the others bid, and what everyone has
/// in the bank. Tapping a manager opens how his balance comes about.
struct LeagueView: View {
    @State private var model = LeagueModel()
    @Environment(Account.self) private var account
    @Environment(Tabs.self) private var tabs
    @State private var open: Set<String> = []
    /// Which of the outlook and the three lists is shown; none picked yet: the first there is.
    @State private var list: Panel?
    /// How good LigaInsider's predicted elevens have been: the link above "Liga ausblenden", once it is read.
    @State private var score: PredictionScore?
    @AppStorage(SettingsView.premiumKey) private var premium = false
    @Environment(\.dismiss) private var dismiss

    enum Panel: String, CaseIterable, Identifiable {
        case outlook = "Ausblick", rivals = "Rivalen", bids = "Gebote", money = "Konten"
        var id: String { rawValue }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.signedOut {
                    prompt
                } else if let league = model.league, let managers = league.managers, !managers.isEmpty {
                    content(league, managers)
                } else if model.league != nil {
                    EmptyNote(text: "Du bist in keiner Kickbase-Liga.")
                } else if let message = model.message {
                    EmptyNote(text: message)
                } else {
                    reading
                }
                // The way out of Liga also where there is no league to show (signed out, none, not reachable).
                if model.signedOut || model.league?.managers?.isEmpty != false, model.league != nil || model.signedOut || model.message != nil { hide }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .background(Color.tiBackground)
        .navigationTitle("Liga")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable { await model.load() }
        .task { await model.load() }
        .task { score = try? await API.shared.get("data/prediction-score.json") }
        .onChange(of: account.kickbase) { _, _ in Task { await model.accountChanged() } }
    }

    private var prompt: some View {
        VStack(spacing: 8) {
            Text("Mit Kickbase anmelden").font(.system(size: 17, weight: .semibold))
            Text("Die Kontostände gehören zu deiner Kickbase-Liga.")
                .font(.system(size: 15)).foregroundStyle(Color.tiMuted).multilineTextAlignment(.center)
            Button { tabs.selected = .settings } label: {
                Text("Anmelden").font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.tiBackground)
                    .padding(.horizontal, 24).frame(height: 44).background(Color.tiForeground, in: Capsule())
            }
            .buttonStyle(.press)
            .padding(.top, 12)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 56)
    }

    /// The first read of a league takes a few seconds: how far it is.
    private var reading: some View {
        VStack(spacing: 12) {
            ProgressView()
            if let progress = model.progress {
                Text("Die Liga wird zum ersten Mal gelesen … \(Int((progress * 100).rounded())) %")
                    .font(.system(size: 15)).foregroundStyle(Color.tiMuted).monospacedDigit()
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 80)
    }

    @ViewBuilder private func content(_ league: League, _ managers: [League.Manager]) -> some View {
        // The outlook and the three lists, one at a time; one with nothing in it has no place in the switch.
        let rivals = league.rivals ?? []
        let habits = managers.filter { !$0.me && $0.active && $0.bids != nil }
        let panels = Panel.allCases.filter { panel in
            switch panel {
            case .outlook: true
            case .rivals: !rivals.isEmpty || league.you != nil
            case .bids: !habits.isEmpty
            case .money: true
            }
        }
        // Nothing picked yet: the outlook where there is one, else the first list.
        let shown = list.flatMap { panels.contains($0) ? $0 : nil } ?? (league.analysis != nil ? .outlook : panels[1])
        if panels.count > 1 {
            Picker("Ansicht", selection: Binding(get: { shown }, set: { list = $0 })) {
                ForEach(panels) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.bottom, 16)
        }
        switch shown {
        case .outlook:
            switch league.analysis {
            case .text(let paragraphs):
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(paragraphs, id: \.self) { Text($0).font(.system(size: 16)).lineSpacing(2) }
                    Text(league.writtenLine).font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.top, 4)
                }
            case nil:
                // Before the matchday is near there is none: when it comes.
                let wait = league.wait()
                VStack(spacing: 6) {
                    Text(wait.title).font(.system(size: 19, weight: .semibold)).tracking(-0.3)
                    Text(wait.text).font(.system(size: 15)).foregroundStyle(Color.tiMuted).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 24)
                .padding(.top, 48)
            case .pending:
                VStack(alignment: .leading, spacing: 9) {
                    ForEach([1.0, 0.92, 0.8, 0.66], id: \.self) { width in
                        RoundedRectangle(cornerRadius: 4).fill(Color.tiSurface).frame(height: 14)
                            .containerRelativeFrame(.horizontal, alignment: .leading) { length, _ in (length - 32) * width }
                    }
                }
                .padding(.top, 4)
                .accessibilityLabel("Der Ausblick wird geschrieben.")
            }
        case .rivals:
            // Your own games stand in your row; without one, here.
            let intro = [league.far, league.you == nil ? league.matchups?.line(mine: true) : nil].compactMap { $0 }.joined(separator: " ")
            if !intro.isEmpty { Text(intro).font(.system(size: 15)).padding(.bottom, 4) }
            rows((league.you.map { [$0] } ?? []) + rivals) { rival in
                HStack(alignment: .top, spacing: 12) {
                    Avatar(url: siteURL(rival.picture), name: rival.name, size: 40)
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(rival.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(rival.id == league.you?.id ? "Du" : rival.gapText).font(.system(size: 13)).foregroundStyle(Color.tiMuted).monospacedDigit()
                        }
                        Grid(alignment: .topLeading, horizontalSpacing: 12, verticalSpacing: 4) {
                            ForEach(rival.facts) { fact in
                                GridRow {
                                    Text(fact.label).foregroundStyle(Color.tiMuted).gridColumnAlignment(.leading)
                                    VStack(alignment: .leading, spacing: 2) {
                                        ForEach(fact.players, id: \.name) { player in
                                            Text("\(player.name)\(Text(", \(player.reason)").foregroundStyle(Color.tiMuted))")
                                            if let record = player.record { Text(record).font(.system(size: 13)).foregroundStyle(Color.tiMuted) }
                                        }
                                        if let text = fact.text { Text(text) }
                                        if let note = fact.note { Text(note).foregroundStyle(Color.tiMuted) }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                        .font(.system(size: 14))
                    }
                }
                .padding(.vertical, 14)
            }
            if ((league.you.map { [$0] } ?? []) + rivals).contains(where: { ($0.expected ?? 0) > 0 }) {
                Text("„Erwartet“ ist gerechnet, nicht geraten: der Punkteschnitt jedes Spielers, wenn er beginnt, verschoben um die Wettquoten seines Spiels (Sieg, zu null), fragliche Spieler halb, Ausfälle gar nicht. Ein einzelner Spieltag schwankt um einige hundert Punkte: Es zeigt, wohin die Daten zeigen, mehr nicht. Bei dir zählt die Elf, die du gerade aufgestellt hast; bei den anderen die vom letzten Spieltag (ihre neue zeigt Kickbase erst zum Anpfiff).")
                    .font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.top, 16)
            }
        case .bids:
            rows(habits) { manager in
                HStack(alignment: .top, spacing: 12) {
                    Avatar(url: siteURL(manager.picture), name: manager.name, size: 40)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(manager.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                        Text(manager.bids?.text ?? "").font(.system(size: 14))
                        if let tip = manager.bids?.tip { Text(tip).font(.system(size: 14)).foregroundStyle(Color.tiMuted) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 12)
            }
        case .money:
            if let notes = league.notes, !notes.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(notes, id: \.self) { Text($0).font(.system(size: 15)) }
                }
                .padding(.bottom, 8)
            }
            rows(managers) { manager in
                ManagerRow(manager: manager, most: league.mostRoom, open: open.contains(manager.id)) {
                    withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.28)) {
                        if open.contains(manager.id) { open.remove(manager.id) } else { open.insert(manager.id) }
                    }
                }
            }
            Text("\(league.day.flatMap { $0 > 0 ? "Stand nach Spieltag \($0). " : nil } ?? "")Der Balken zeigt, wie viel jeder noch bieten kann. Dein Kontostand kommt von Kickbase. Die der anderen sind gerechnet: das Startgeld, alle Transfers, 1.000 pro Punkt und die Prämien für Erfolge. Nur den Tagesbonus zeigt Kickbase nicht: Er ist so angesetzt, wie du ihn abholst. Rechne mit 1 bis 2 Mio. Abweichung. Ins Minus lässt Kickbase bis zu 33 % des Teamwerts.")
                .font(.system(size: 13)).foregroundStyle(Color.tiMuted).padding(.top, 20)
        }
        // How good LigaInsider's predictions have been, as the lists' last row; then, apart, the way out.
        if let score, score.lineups > 0 { PredictionScoreLink(score: score, own: league.own ?? []).padding(.top, 32) }
        hide
    }

    /// Liga goes away again; the build number in Einstellungen brings it back.
    private var hide: some View {
        VStack(spacing: 10) {
            Button("Liga ausblenden") {
                premium = false
                dismiss()
            }
            .buttonStyle(.quiet)
            Text("Tippst du in den Einstellungen sieben Mal auf die Build-Nummer, ist sie wieder da.")
                .font(.system(size: 13)).foregroundStyle(Color.tiMuted).multilineTextAlignment(.center)
        }
        .padding(.top, 48)
    }

    /// Rows with a hairline between them.
    private func rows<Item: Identifiable, Row: View>(_ items: [Item], @ViewBuilder row: @escaping (Item) -> Row) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                row(item)
                if index < items.count - 1 { Divider().overlay(Color.tiHairline) }
            }
        }
    }
}

/// A manager with his balance; opened, how it comes about and how he trades.
private struct ManagerRow: View {
    let manager: League.Manager
    /// The most anyone can still bid: his bar's full width.
    let most: Double
    let open: Bool
    let toggle: () -> Void

    private var under: String {
        guard manager.active else { return "ohne Team" }
        let room = manager.room > 0 ? "kann bis \(mio(manager.room)) bieten" : "kann nichts mehr bieten"
        return "\(room) · darf bis \(mio(manager.limit))"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: toggle) {
                HStack(alignment: .center, spacing: 12) {
                    Avatar(url: siteURL(manager.picture), name: manager.name, size: 40)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text("\(manager.name)\(Text(manager.me ? " · Du" : "").fontWeight(.regular).foregroundStyle(Color.tiMuted))")
                                .font(.system(size: 16, weight: .semibold)).lineLimit(1)
                            Spacer(minLength: 0)
                            Text("\(manager.exact ? "" : "≈ ")\(mio(manager.cash))").font(.system(size: 16, weight: .semibold)).monospacedDigit()
                        }
                        Text(under).font(.system(size: 13)).foregroundStyle(Color.tiMuted).monospacedDigit()
                            .multilineTextAlignment(.leading)
                        if manager.active {
                            GeometryReader { box in
                                Capsule().fill(Color.tiSurface)
                                Capsule().fill(Color.tiForeground.opacity(0.55))
                                    .frame(width: box.size.width * (most > 0 ? min(1, max(0, manager.room / most)) : 0))
                            }
                            .frame(height: 3)
                                .padding(.top, 5)
                                .accessibilityHidden(true)
                        }
                    }
                }
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressRow)
            .accessibilityHint(open ? "Schließt die Aufstellung seines Kontostands." : "Zeigt, wie sein Kontostand zustande kommt.")
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    line("Teamwert", mio(manager.teamValue))
                    line("Startgeld", mio(manager.start))
                    line("Transfers", signedMio(manager.transfers))
                    // A buy whose player he neither has nor sold.
                    if let undone = manager.undone, undone != 0 { line("Kauf ohne Spieler, zurückgerechnet", signedMio(undone)) }
                    line("Punkte", signedMio(manager.points))
                    ForEach(manager.rewards, id: \.label) { reward in
                        line(reward.count > 1 ? "\(reward.label) · \(reward.count)×" : reward.label, signedMio(reward.amount))
                    }
                    line(manager.exact ? "Tagesbonus und Rest" : "Tagesbonus (geschätzt)", signedMio(manager.bonus))
                    if let trade = manager.trade { words("Handel", trade).padding(.top, 2) }
                    if let dearest = manager.dearest { words("Teuerster Kauf", dearest) }
                }
                .padding(.leading, 52)
                .padding(.bottom, 12)
                .transition(.opacity)
            }
        }
    }

    private func line(_ label: String, _ amount: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label).foregroundStyle(Color.tiMuted)
            Spacer(minLength: 0)
            Text(amount).monospacedDigit()
        }
        .font(.system(size: 14))
    }

    private func words(_ label: String, _ text: String) -> some View {
        Text("\(Text("\(label): ").foregroundStyle(Color.tiMuted))\(text)").font(.system(size: 14))
    }
}

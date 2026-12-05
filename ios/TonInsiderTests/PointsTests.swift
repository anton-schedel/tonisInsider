import Testing
@testable import TonInsider

/// The points chip's label and colour step (src/lib/livePoints.ts pointsLabel, pointsTier).
struct PointsTests {
    @Test func noChipBeforeKickoff() {
        #expect(PointsLabel(state: 0, points: nil) == nil)
        #expect(PointsLabel(state: 0, points: 12) == nil)
    }

    @Test func runningShowsPointsOrZero() {
        #expect(PointsLabel(state: 1, points: 31) == PointsLabel(text: "31", live: true, tier: .low))
        #expect(PointsLabel(state: 1, points: nil) == PointsLabel(text: "0", live: true, tier: nil))
    }

    @Test func overShowsPointsOrADash() {
        #expect(PointsLabel(state: 2, points: 245) == PointsLabel(text: "245", live: false, tier: .high))
        #expect(PointsLabel(state: 2, points: nil) == PointsLabel(text: "–", live: false, tier: nil))
    }

    @Test func tiers() {
        #expect([-5, 0, 99, 100, 199, 200, 399, 400].map { PointsTier(points: $0) } == [.neg, .low, .low, .mid, .mid, .high, .high, .gold])
        #expect(PointsTier(points: nil) == nil)
    }

    @Test func spokenLabel() {
        #expect(PointsLabel(text: "31", live: true, tier: .low).spoken == "31 Kickbase-Punkte, live")
        #expect(PointsLabel(text: "–", live: false, tier: nil).spoken == "– Kickbase-Punkte")
    }
}

@MainActor
struct LiveDotAndCardSizeTests {
    @Test func theLiveDotOnlyFadesByTheClock() {
        // Full at the start of a pulse, 30 % in its middle, full again after 1.6 s: the website's kb-live.
        #expect(abs(LiveDot.opacity(at: 0) - 1) < 0.0001)
        #expect(abs(LiveDot.opacity(at: LiveDot.period / 2) - 0.3) < 0.0001)
        #expect(abs(LiveDot.opacity(at: LiveDot.period) - 1) < 0.0001)
        // Every dot reads the same clock: two chips never pulse apart.
        #expect(LiveDot.opacity(at: 1234.5) == LiveDot.opacity(at: 1234.5))
        for t in stride(from: 0.0, to: 3.2, by: 0.05) { #expect((0.3 - 0.0001...1.0001).contains(LiveDot.opacity(at: t))) }
    }

    @Test func theCardGrowsToFullSizeOnlyWithMoreToShow() {
        // Just his chances and up to three news: nothing more up there.
        #expect(!PlayerCardView.canGrow(pointLines: 0, news: 0))
        #expect(!PlayerCardView.canGrow(pointLines: 0, news: PlayerCardView.newsShown))
        // The actions behind his points, or more news than the three.
        #expect(PlayerCardView.canGrow(pointLines: 1, news: 0))
        #expect(PlayerCardView.canGrow(pointLines: 0, news: PlayerCardView.newsShown + 1))
    }
}

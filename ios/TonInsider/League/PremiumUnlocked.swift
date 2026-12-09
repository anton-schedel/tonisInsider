import SwiftUI

/// "Premium unlocked" (the site's .premium-sheet): a white screen in either theme, as the picture is drawn on
/// white. One picture shown as four cuts that arrive one after the other: the mark drops in from large and lands,
/// "PREMIUM" flies in from the left and "UNLOCKED" from the right, the green line under them draws itself from
/// the middle, a glint crosses the picture; then the words and the button rise.
struct PremiumUnlocked: View {
    /// "Zur Liga".
    let go: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var step = 0

    /// The picture is 1000 × 817. Its cuts, top to bottom, as shares of its height.
    private enum Cut {
        static let mark = 0.0...0.649
        static let premium = 0.649...0.787
        static let unlocked = 0.787...0.927
        static let line = 0.927...1.0
    }
    private static let glide = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.62)

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                cut(Cut.mark)
                    .scaleEffect(step >= 1 ? 1 : 2.4, anchor: UnitPoint(x: 0.5, y: 0.34))
                    .blur(radius: step >= 1 ? 0 : 14)
                    .opacity(step >= 1 ? 1 : 0)
                    .animation(.spring(response: 0.6, dampingFraction: 0.68), value: step >= 1)
                cut(Cut.premium)
                    .offset(x: step >= 2 ? 0 : -420)
                    .opacity(step >= 2 ? 1 : 0)
                    .animation(Self.glide, value: step >= 2)
                cut(Cut.unlocked)
                    .offset(x: step >= 3 ? 0 : 420)
                    .opacity(step >= 3 ? 1 : 0)
                    .animation(Self.glide, value: step >= 3)
                cut(Cut.line, widthShare: step >= 4 ? 1 : 0)
                    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.7), value: step >= 4)
                // A band of light, only over the picture's own colours.
                LinearGradient(stops: [.init(color: .clear, location: 0.42), .init(color: .white.opacity(0.95), location: 0.5), .init(color: .clear, location: 0.58)],
                               startPoint: UnitPoint(x: step >= 5 ? 1.0 : -1.6, y: 0.2), endPoint: UnitPoint(x: step >= 5 ? 2.6 : 0, y: 0.8))
                    .blendMode(.softLight)
                    .opacity(step >= 1 ? 1 : 0)
                    .animation(.easeInOut(duration: 1.1), value: step >= 5)
                    .allowsHitTesting(false)
            }
            .aspectRatio(1000.0 / 817.0, contentMode: .fit)
            .frame(maxWidth: 380)
            .padding(.horizontal, 24)
            .accessibilityElement()
            .accessibilityLabel("Premium unlocked")

            VStack(spacing: 24) {
                Text("Die Kontostände deiner Liga, wer wie weit ins Minus darf und wer noch bieten kann.")
                    .font(.system(size: 15)).multilineTextAlignment(.center).frame(maxWidth: 280)
                Button(action: go) {
                    Text("Zur Liga").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                        .padding(.horizontal, 28).frame(height: 44).background(Color(red: 0.114, green: 0.114, blue: 0.122), in: Capsule())
                }
                .buttonStyle(.press)
            }
            .padding(.top, 24)
            .offset(y: step >= 6 ? 0 : 10)
            .opacity(step >= 6 ? 1 : 0)
            .animation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.6), value: step >= 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(Color(red: 0.114, green: 0.114, blue: 0.122))
        .background(Color.white.ignoresSafeArea())
        .sensoryFeedback(.success, trigger: step >= 1)
        .task {
            if reduceMotion { step = 6; return }
            // When each part starts, in milliseconds after the screen is there.
            for (index, at) in [200, 950, 1130, 1650, 2100, 2500].enumerated() {
                try? await Task.sleep(for: .milliseconds(at - (index == 0 ? 0 : [200, 950, 1130, 1650, 2100, 2500][index - 1])))
                step = index + 1
            }
        }
    }

    /// The part of the picture between two heights; `widthShare` below 1 shows only its middle (the line drawing itself).
    private func cut(_ rows: ClosedRange<Double>, widthShare: Double = 1) -> some View {
        Image("Premium").resizable().scaledToFit()
            .mask {
                GeometryReader { geo in
                    Rectangle()
                        .frame(width: geo.size.width * widthShare, height: geo.size.height * (rows.upperBound - rows.lowerBound))
                        .position(x: geo.size.width / 2, y: geo.size.height * (rows.lowerBound + rows.upperBound) / 2)
                }
            }
    }
}

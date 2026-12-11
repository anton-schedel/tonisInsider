import Foundation
import Observation

/// The Liga tab's data: asked for until the site has read the league to its end, then once more now and then
/// while the written outlook is still being written.
@Observable @MainActor
final class LeagueModel {
    private(set) var league: League?
    /// How far the first read of a league is (0–1), while it runs.
    private(set) var progress: Double?
    private(set) var loading = false
    private(set) var message: String?
    private(set) var signedOut = false

    private let api: API
    private let pause: Duration
    /// Only the newest load may show its answer.
    private var request = 0

    /// A league not read before takes a few requests; more than this many means something is stuck.
    static let maxSteps = 40
    /// While the outlook is being written: asked again this often.
    static let outlookTries = 8

    init(api: API = .shared, pause: Duration = .seconds(5)) {
        self.api = api
        self.pause = pause
    }

    func load() async {
        request += 1
        let mine = request
        loading = true
        // Whatever ends the asking (an error, another load): the outlook's grey lines don't stay.
        defer { if mine == request { loading = false; progress = nil; if league?.analysis == .pending { league?.analysis = nil } } }
        do {
            guard let fresh = try await read(mine) else { return }
            signedOut = false
            message = nil
            league = fresh
            // The outlook follows a few seconds later: only it is swapped in, the lists stay as they are.
            for _ in 0..<Self.outlookTries where league?.analysis == .pending {
                try await Task.sleep(for: pause)
                guard mine == request, let again = try await read(mine) else { return }
                league?.analysis = again.analysis
            }
            if league?.analysis == .pending { league?.analysis = nil }
        } catch let error as APIError {
            guard mine == request else { return }
            if case .unauthorized = error { signedOut = true; league = nil } else { message = error.message }
        } catch {}
    }

    /// The league once it is read to its end; nil when another load has taken over.
    private func read(_ mine: Int) async throws -> League? {
        for _ in 0..<Self.maxSteps {
            let answer: League = try await api.get("api/kickbase/league/")
            guard mine == request else { return nil }
            if answer.done { return answer }
            progress = answer.progress
        }
        throw APIError.server("Die Liga konnte nicht gelesen werden.")
    }

    /// The Kickbase login came or went.
    func accountChanged() async {
        league = nil
        await load()
    }
}

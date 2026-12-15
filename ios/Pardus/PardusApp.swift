import SwiftUI

@main
struct PardusApp: App {
    @StateObject private var bridge = Bridge()
    @State private var serverReady = false

    var body: some Scene {
        WindowGroup {
            ZStack {
                Color.coat0.ignoresSafeArea()
                if serverReady {
                    WebContainer(bridge: bridge).ignoresSafeArea()
                }
            }
            .preferredColorScheme(.dark)
            .statusBarHidden(true)          // a camera: the top band belongs to the controls round the Dynamic Island
            .fullScreenCover(item: $bridge.sky) { mode in
                SkyView(mode: mode) { developURL in bridge.skyFinished(developURL: developURL) }
            }
            .onAppear {
                LocalServer.shared.start { serverReady = true }
            }
        }
    }
}

extension Color {
    // the panther coat: the same warm near-blacks and amber as the web app (app.css :root)
    static let coat0 = Color(red: 9 / 255, green: 8 / 255, blue: 7 / 255)
    static let coat2 = Color(red: 27 / 255, green: 24 / 255, blue: 21 / 255)
    static let coat3 = Color(red: 38 / 255, green: 34 / 255, blue: 30 / 255)
    static let ink = Color(red: 244 / 255, green: 239 / 255, blue: 232 / 255)
    static let ink2 = Color(red: 244 / 255, green: 239 / 255, blue: 232 / 255).opacity(0.66)
    static let amber = Color(red: 242 / 255, green: 162 / 255, blue: 58 / 255)
}

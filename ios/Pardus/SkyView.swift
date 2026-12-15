import AVFoundation
import SwiftUI

/// Native Moon and Stars screens, styled like the rest of Pardus: coat blacks, one amber tint, plain words first.
struct SkyView: View {
    let mode: SkyMode
    let onClose: (String?) -> Void      // a page URL to develop on film, or nil
    @StateObject private var cam: SkyCamera
    @State private var frameChoice = 120
    @State private var showStack = true
    @State private var pinchStart: Double?

    init(mode: SkyMode, onClose: @escaping (String?) -> Void) {
        self.mode = mode
        self.onClose = onClose
        _cam = StateObject(wrappedValue: SkyCamera(mode: mode))
    }

    var body: some View {
        ZStack {
            Color.coat0.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                ZStack {
                    CameraPreview(session: cam.session)
                    if mode == .stars, showStack, let img = cam.stackPreview {
                        Image(uiImage: img).resizable().scaledToFit().background(Color.black)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .contentShape(Rectangle())
                .gesture(MagnificationGesture()
                    .onChanged { v in
                        guard mode == .moon else { return }
                        let z0 = pinchStart ?? cam.zoom; if pinchStart == nil { pinchStart = z0 }
                        cam.zoom = min(max(z0 * Double(v), 1), 25)
                    }
                    .onEnded { _ in pinchStart = nil })
                .overlay(alignment: .bottom) { if mode == .moon { zoomChips.padding(.bottom, 34) } }
                .padding(.horizontal, 12)
                .overlay(alignment: .bottomLeading) {
                    Text(cam.exposureText)
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundColor(.ink)
                        .padding(.horizontal, 24).padding(.bottom, 10)
                }
                panel
            }
        }
        .preferredColorScheme(.dark)
        .onAppear { cam.start() }
        .onDisappear { cam.stop() }
    }

    private var header: some View {
        HStack {
            Button("Done") { close(develop: false) }
                .font(.system(size: 17, weight: .semibold)).foregroundColor(.amber)
                .frame(minWidth: 44, minHeight: 44)
            Spacer()
            Text(mode == .moon ? "Moon" : "Stars").font(.system(size: 17, weight: .semibold)).foregroundColor(.ink)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, 12)
    }

    @ViewBuilder private var panel: some View {
        VStack(alignment: .leading, spacing: 14) {
            if mode == .moon { moonControls } else { starControls }
            if !cam.message.isEmpty {
                Text(cam.message).font(.subheadline).foregroundColor(.ink2).fixedSize(horizontal: false, vertical: true)
            }
            if cam.lastPhoto != nil {
                Button { close(develop: true) } label: {
                    Text("Develop on film").font(.headline).frame(maxWidth: .infinity, minHeight: 50)
                        .background(Color.coat3).foregroundColor(.ink).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
        }
        .padding(16)
        .background(Color.coat2.ignoresSafeArea(edges: .bottom))
    }

    /// The Moon's lenses, as the Camera app shows them: the current one in amber with its exact value.
    private var zoomChips: some View {
        HStack(spacing: 6) {
            ForEach(SkyCamera.moonZooms, id: \.self) { z in
                let active = SkyCamera.moonZooms.last(where: { cam.zoom >= $0 - 0.01 }) == z
                Button { cam.zoom = z } label: {
                    Text(active ? String(format: cam.zoom < 10 ? "%.1f×" : "%.0f×", cam.zoom) : String(format: "%.0f", z))
                        .font(.system(size: 12, weight: .semibold)).monospacedDigit()
                        .foregroundColor(active ? .amber : .ink)
                        .frame(minWidth: 36, minHeight: 36)
                        .background(Circle().fill(Color.black.opacity(0.45)))
                }
            }
        }
        .padding(4)
        .background(Capsule().fill(Color.black.opacity(0.25)))
    }

    private var moonControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Aim at the Moon. The exposure is set for sunlight on its surface, so the craters keep their detail.")
                .font(.subheadline).foregroundColor(.ink2).fixedSize(horizontal: false, vertical: true)
            HStack {
                Text("Darker").font(.caption).foregroundColor(.ink2)
                Slider(value: $cam.moonBias, in: -2...2, step: 1.0 / 3.0).tint(.amber)
                Text("Brighter").font(.caption).foregroundColor(.ink2)
            }
            Text("Use Brighter for a thin crescent, Darker if the full Moon looks washed out.")
                .font(.caption).foregroundColor(.ink2)
            shutter(label: cam.hasRAW ? "Take photo (with RAW)" : "Take photo") { cam.shootMoon() }
        }
    }

    private var starControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Put the phone on a tripod or rest it still, pointing at the sky away from lights.")
                .font(.subheadline).foregroundColor(.ink2).fixedSize(horizontal: false, vertical: true)
            HStack {
                Text("Sensitivity").font(.subheadline).foregroundColor(.ink)
                Spacer()
                Picker("Sensitivity", selection: $cam.iso) {
                    Text("ISO 800").tag(Float(800)); Text("1600").tag(Float(1600)); Text("3200").tag(Float(3200))
                }.pickerStyle(.segmented).frame(maxWidth: 230)
            }
            HStack {
                Text("Length").font(.subheadline).foregroundColor(.ink)
                Spacer()
                Picker("Length", selection: $frameChoice) {
                    Text("1 min").tag(60); Text("2 min").tag(120); Text("5 min").tag(300)
                }.pickerStyle(.segmented).frame(maxWidth: 230)
            }
            HStack {
                Text("Focus").font(.subheadline).foregroundColor(.ink)
                Slider(value: $cam.focus, in: 0.7...1.0).tint(.amber)
            }
            switch cam.phase {
            case .stacking:
                Text("\(cam.frames) of \(frameChoice) frames" + (cam.skipped > 0 ? " · \(cam.skipped) skipped" : ""))
                    .font(.system(.subheadline, design: .monospaced)).foregroundColor(.ink)
                shutter(label: "Stop and save") { cam.stopStack() }
            case .darks:
                Text("Dark frames \(cam.darks) of \(cam.darkTarget)").font(.system(.subheadline, design: .monospaced)).foregroundColor(.ink)
            default:
                HStack(spacing: 10) {
                    Button { cam.takeDarks() } label: {
                        Text(cam.darks >= cam.darkTarget ? "Noise measured ✓" : "Cover lens: measure noise")
                            .font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 50)
                            .background(Color.coat3).foregroundColor(.ink).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    shutter(label: "Start") { cam.startStack(frames: frameChoice) }
                }
                if cam.stackPreview != nil {
                    Toggle("Show the stack", isOn: $showStack).tint(.amber).font(.subheadline)
                }
            }
        }
    }

    private func shutter(label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).font(.headline).frame(maxWidth: .infinity, minHeight: 50)
                .background(Color.amber).foregroundColor(Color(red: 26 / 255, green: 15 / 255, blue: 2 / 255))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func close(develop: Bool) {
        cam.stop()
        if develop, let data = cam.lastPhoto, let url = try? LocalServer.shared.publish(data, ext: "jpg") { onClose(url) }
        else { onClose(nil) }
    }
}

/// Live camera preview for the sky screens.
struct CameraPreview: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewView {
        let v = PreviewView()
        v.preview.session = session
        v.preview.videoGravity = .resizeAspect
        v.backgroundColor = .black
        if let c = v.preview.connection { Orientation.portrait(c) }
        return v
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {}
}

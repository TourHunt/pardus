import AVFoundation
import UIKit

/// Manual camera control for the night sky, which the web can't do.
///
/// Moon: the Moon is a sunlit rock, so it needs a daylight exposure (the "Looney 11" rule: f/11 at 1/ISO,
/// EV100 ≈ 13.6). On the iPhone 15's f/1.6 main lens at ISO 50 that is about 1/2400 s. The 2× setting uses the
/// 48 MP sensor's native central crop, and the shot is saved with its RAW (DNG) alongside.
///
/// Stars: the iPhone holds the shutter open for at most about one second, so Pardus takes many 1 s frames
/// (video at 1 fps, exposure locked, focus locked near infinity) and stacks them with `Stacker`.
final class SkyCamera: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate {
    enum Phase { case idle, darks, stacking, done }

    let mode: SkyMode
    let session = AVCaptureSession()
    private let photoOut = AVCapturePhotoOutput()
    private let videoOut = AVCaptureVideoDataOutput()
    private let queue = DispatchQueue(label: "pardus.sky")
    private var device: AVCaptureDevice?
    private var stacker: Stacker?
    private var rawData: Data?, photoData: Data?

    // UI state (main thread)
    @Published var phase: Phase = .idle
    @Published var message = ""
    @Published var exposureText = ""
    @Published var frames = 0
    @Published var skipped = 0
    @Published var darks = 0
    @Published var stackPreview: UIImage?
    @Published var lastPhoto: Data?       // processed JPEG of the latest result, for "Develop on film"
    @Published var hasRAW = false

    // settings
    @Published var moonBias: Double = 0 { didSet { queue.async { self.applyMoonExposure() } } }
    @Published var iso: Float = 1600 { didSet { queue.async { self.applyStarExposure() } } }
    @Published var focus: Float = 1.0 { didSet { queue.async { self.applyFocus() } } }
    /// Moon zoom, 1×–25× of the main camera. Up to 2× is a native crop of the 48 MP sensor; beyond that it is a
    /// digital enlargement (useful to frame the Moon; it adds no detail). The RAW, if kept, is always the full frame.
    @Published var zoom: Double = 2 { didSet { queue.async { self.applyZoom() } } }
    static let moonZooms: [Double] = [1, 2, 5, 10, 25]
    var targetFrames = 120
    let darkTarget = 10

    init(mode: SkyMode) {
        self.mode = mode
        super.init()
    }

    func start() {
        queue.async {
            do { try self.configure(); self.session.startRunning() }
            catch { self.ui { self.message = error.localizedDescription } }
        }
    }

    func stop() {
        queue.async { self.session.stopRunning() }
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func ui(_ f: @escaping () -> Void) { DispatchQueue.main.async(execute: f) }

    // MARK: setup

    private func configure() throws {
        guard let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw PardusError.noCamera }
        device = dev
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        let input = try AVCaptureDeviceInput(device: dev)
        guard session.canAddInput(input) else { throw PardusError.cannotConfigure }
        session.addInput(input)

        func pixels(_ f: AVCaptureDevice.Format) -> Int { let d = CMVideoFormatDescriptionGetDimensions(f.formatDescription); return Int(d.width) * Int(d.height) }
        try dev.lockForConfiguration()
        defer { dev.unlockForConfiguration() }

        if mode == .moon {
            session.sessionPreset = .photo
            guard session.canAddOutput(photoOut) else { throw PardusError.cannotConfigure }
            session.addOutput(photoOut)
            // the format whose stills reach the sensor's full 48 MP, so 2× is a native crop rather than an upscale
            let best = dev.formats.max { a, b in
                let ma = a.supportedMaxPhotoDimensions.map { Int($0.width) * Int($0.height) }.max() ?? 0
                let mb = b.supportedMaxPhotoDimensions.map { Int($0.width) * Int($0.height) }.max() ?? 0
                return ma < mb
            }
            if let best { dev.activeFormat = best }
            dev.videoZoomFactor = CGFloat(min(zoom, Double(dev.activeFormat.videoMaxZoomFactor)))
            if dev.isFocusPointOfInterestSupported { dev.focusPointOfInterest = CGPoint(x: 0.5, y: 0.5) }
            if dev.isFocusModeSupported(.continuousAutoFocus) { dev.focusMode = .continuousAutoFocus }
            ui { self.hasRAW = !self.photoOut.availableRawPhotoPixelFormatTypes.filter { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }.isEmpty }
            applyMoonExposure(locked: true)
        } else {
            videoOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            videoOut.alwaysDiscardsLateVideoFrames = true
            videoOut.setSampleBufferDelegate(self, queue: queue)
            guard session.canAddOutput(videoOut) else { throw PardusError.cannotConfigure }
            session.addOutput(videoOut)
            // the largest frame (up to ~3 MP, to keep the stack in memory) that allows ~1 s exposures
            let candidates = dev.formats.filter { $0.maxExposureDuration.seconds >= 0.5 && pixels($0) <= 3_200_000 }
            if let best = candidates.max(by: { a, b in
                pixels(a) != pixels(b) ? pixels(a) < pixels(b) : a.maxExposureDuration.seconds < b.maxExposureDuration.seconds
            }) { dev.activeFormat = best }
            if let c = videoOut.connection(with: .video) { Orientation.portrait(c) }
            applyStarExposure(locked: true)
            applyFocus(locked: true)
        }
        // daylight white balance: the Moon is sunlit, and a fixed balance keeps the sky's colour honest
        if dev.isWhiteBalanceModeSupported(.locked) {
            var g = dev.deviceWhiteBalanceGains(for: AVCaptureDevice.WhiteBalanceTemperatureAndTintValues(temperature: 5500, tint: 0))
            let m = dev.maxWhiteBalanceGain
            g.redGain = min(max(g.redGain, 1), m); g.greenGain = min(max(g.greenGain, 1), m); g.blueGain = min(max(g.blueGain, 1), m)
            dev.setWhiteBalanceModeLocked(with: g, completionHandler: nil)
        }
    }

    /// `locked`: called from inside `configure`, where the device is already locked for configuration.
    private func withDevice(locked: Bool, _ f: (AVCaptureDevice) -> Void) {
        guard let d = device else { return }
        if locked { f(d); return }
        guard (try? d.lockForConfiguration()) != nil else { return }
        f(d); d.unlockForConfiguration()
    }

    private func applyZoom() {
        guard mode == .moon else { return }
        withDevice(locked: false) { d in
            let z = CGFloat(min(max(zoom, 1), Double(d.activeFormat.videoMaxZoomFactor)))
            if abs(d.videoZoomFactor - z) > 0.01 { d.ramp(toVideoZoomFactor: z, withRate: 12) }
        }
    }

    private func applyMoonExposure(locked: Bool = false) {
        guard mode == .moon else { return }
        withDevice(locked: locked) { d in
            let fmt = d.activeFormat
            let n = Double(d.lensAperture)                           // f-number (1.6 on the iPhone 15 main camera)
            let ev100 = 13.56 - moonBias                             // Looney 11; + bias = brighter
            let iso = Double(min(max(fmt.minISO, 50), fmt.maxISO))
            let t = min(max(n * n / (pow(2, ev100) * iso / 100), fmt.minExposureDuration.seconds), fmt.maxExposureDuration.seconds)
            d.setExposureModeCustom(duration: CMTime(seconds: t, preferredTimescale: 1_000_000), iso: Float(iso), completionHandler: nil)
            let text = "1/\(Int((1 / t).rounded())) s · ISO \(Int(iso)) · f/\(String(format: "%.1f", n))"
            ui { self.exposureText = text }
        }
    }

    private func applyStarExposure(locked: Bool = false) {
        guard mode == .stars else { return }
        withDevice(locked: locked) { d in
            let fmt = d.activeFormat
            let maxFrame = fmt.videoSupportedFrameRateRanges.map { $0.maxFrameDuration.seconds }.max() ?? 1
            let t = min(1.0, fmt.maxExposureDuration.seconds, maxFrame)
            let time = CMTime(seconds: t, preferredTimescale: 1_000_000)
            d.activeVideoMaxFrameDuration = time
            d.activeVideoMinFrameDuration = time
            let isoValue = min(max(self.iso, fmt.minISO), fmt.maxISO)
            d.setExposureModeCustom(duration: time, iso: isoValue, completionHandler: nil)
            let text = String(format: "%.1f s · ISO %d · f/%.1f", t, Int(isoValue), Double(d.lensAperture))
            ui { self.exposureText = text }
        }
    }

    private func applyFocus(locked: Bool = false) {
        guard mode == .stars else { return }
        withDevice(locked: locked) { d in
            if d.isLockingFocusWithCustomLensPositionSupported { d.setFocusModeLocked(lensPosition: focus, completionHandler: nil) }
        }
    }

    // MARK: moon capture

    func shootMoon() {
        queue.async {
            self.rawData = nil; self.photoData = nil
            let raw = self.photoOut.availableRawPhotoPixelFormatTypes.first { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
            let settings = raw.map { AVCapturePhotoSettings(rawPixelFormatType: $0, processedFormat: [AVVideoCodecKey: AVVideoCodecType.jpeg]) }
                ?? AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
            self.photoOut.capturePhoto(with: settings, delegate: self)
        }
        ui { self.message = "Taking the shot…" }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        guard error == nil, let d = photo.fileDataRepresentation() else { return }
        if photo.isRawPhoto { rawData = d } else { photoData = d }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        guard let photo = photoData else { ui { self.message = error?.localizedDescription ?? "The shot didn’t come through. Try again." }; return }
        let raw = rawData
        Task {
            do {
                try await PhotoLibrary.save(photo: photo, raw: raw)
                ui { self.lastPhoto = photo; self.message = raw != nil ? "Saved to Photos, with the RAW kept alongside." : "Saved to Photos." }
            } catch { ui { self.message = error.localizedDescription } }
        }
    }

    // MARK: star stacking

    // `work` is the capture queue's own copy of the phase; `phase` is the UI's. Only the queue touches `work`,
    // `stacker` and the frame counters it reads, so frames and button taps never race.
    private var work: Phase = .idle

    func takeDarks() {
        queue.async { self.stacker = nil; self.work = .darks }
        ui { self.darks = 0; self.phase = .darks; self.message = "Lens covered: measuring the sensor’s own noise…"; UIApplication.shared.isIdleTimerDisabled = true }
    }

    func startStack(frames: Int) {
        queue.async { self.targetFrames = frames; self.stacker?.reset(); self.work = .stacking }
        ui { self.frames = 0; self.skipped = 0; self.stackPreview = nil; self.lastPhoto = nil; self.phase = .stacking
             self.message = "Stacking. Keep the phone perfectly still."; UIApplication.shared.isIdleTimerDisabled = true }
    }

    func stopStack() { queue.async { self.finish() } }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard work == .darks || work == .stacking, let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        // one stacker carries the measured dark into every later stack (reset() keeps it)
        if stacker == nil || stacker!.w != CVPixelBufferGetWidth(pb) || stacker!.h != CVPixelBufferGetHeight(pb) {
            stacker = Stacker(width: CVPixelBufferGetWidth(pb), height: CVPixelBufferGetHeight(pb))
        }
        let s = stacker!
        if work == .darks {
            s.addDark(pb)
            let n = s.darkFrames, done = n >= darkTarget
            if done { work = .idle }
            ui {
                self.darks = n
                if done { self.phase = .idle; self.message = "Noise measured. Uncover the lens, aim, then start."; UIApplication.shared.isIdleTimerDisabled = false }
            }
        } else {
            s.add(pb)
            let f = s.frames, k = s.skipped
            let preview = f % 5 == 1 ? s.image(scale: 3).map { UIImage(cgImage: $0) } : nil
            ui { self.frames = f; self.skipped = k; if let preview { self.stackPreview = preview } }
            if f >= targetFrames { finish() }
        }
    }

    /// Ends the stack, saves the full-resolution result and keeps it for "Develop on film".
    private func finish() {
        guard work == .stacking else { return }
        work = .done
        guard let s = stacker, s.frames > 0, let cg = s.image() else {
            ui { self.phase = .idle; self.message = "No frames were stacked."; UIApplication.shared.isIdleTimerDisabled = false }
            return
        }
        let img = UIImage(cgImage: cg)
        guard let jpeg = img.jpegData(compressionQuality: 0.95) else { return }
        let n = s.frames
        ui { self.phase = .done; self.stackPreview = img; self.lastPhoto = jpeg; UIApplication.shared.isIdleTimerDisabled = false
             self.message = "\(n) frames stacked. Saving…" }
        Task {
            do { try await PhotoLibrary.save(photo: jpeg); ui { self.message = "\(n) frames stacked and saved to Photos." } }
            catch { ui { self.message = error.localizedDescription } }
        }
    }
}

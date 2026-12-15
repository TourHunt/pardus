import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import Metal
import UIKit

/// The live camera, shown natively behind the transparent web view. Its own layer *is* the capture preview layer,
/// so frame and corner-radius changes animate with UIKit like any other view (no separately animated sublayer).
final class CameraPreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        isUserInteractionEnabled = false      // the page above handles every touch
        clipsToBounds = true
        layer.cornerCurve = .continuous       // Apple's squircle corners
        previewLayer.videoGravity = .resizeAspectFill
        isHidden = true
        alpha = 0
    }

    required init?(coder: NSCoder) { fatalError("not used") }
}

/// Behind the preview, full screen: the scene itself, tiny and blurred, under a dark veil, as the iOS 26 Camera app
/// shows it through its translucent top and bottom bars. The page's camera chrome is transparent over it.
final class CameraBackdropView: UIView {
    /// Holds the frames; a plain sublayer, so changing its contents cross-fades (a view's own layer would not).
    let scene = CALayer()
    private let veil = CALayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        isUserInteractionEnabled = false
        clipsToBounds = true
        scene.contentsGravity = .resizeAspectFill
        scene.magnificationFilter = .linear
        scene.minificationFilter = .linear
        veil.backgroundColor = UIColor(white: 0, alpha: 0.55).cgColor
        layer.addSublayer(scene)
        layer.addSublayer(veil)
        isHidden = true
        alpha = 0
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        scene.frame = bounds
        veil.frame = bounds
        CATransaction.commit()
    }

    /// Main thread. A short cross-fade, so the 8 fps updates read as smooth motion.
    func show(_ image: CGImage) {
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.14)
        scene.contents = image
        CATransaction.commit()
    }
}

/// The app's camera: one long-lived AVCaptureSession that drives the native preview, takes photos without ever
/// stopping (so the viewfinder never freezes), and hands small JPEG frames to the page's WebGL film renderer.
///
/// Threading: every session and device change runs on `sessionQueue`; frames arrive on `videoQueue`; the preview
/// view is only touched on main. The few values shared between them (`limits`, pending zoom/EV, frame switches)
/// sit behind `lock`.
final class CameraEngine: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    enum Facing: String { case back, front }

    /// One Metal-backed Core Image context for frames, photos and night merges (contexts are thread-safe and costly).
    static let ci: CIContext = {
        if let dev = MTLCreateSystemDefaultDevice() { return CIContext(mtlDevice: dev, options: [.cacheIntermediates: false]) }
        return CIContext(options: [.cacheIntermediates: false])
    }()
    static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

    let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let sessionQueue = DispatchQueue(label: "pardus.camera.session")
    private let videoQueue = DispatchQueue(label: "pardus.camera.video", qos: .userInitiated)
    private let processQueue = DispatchQueue(label: "pardus.camera.process", qos: .userInitiated)

    /// Events for the page (`pardus-camera`); always called on main.
    var onEvent: (([String: Any]) -> Void)?

    /// Set once by the host view; main thread only.
    private(set) weak var previewView: CameraPreviewView?
    private(set) weak var backdropView: CameraBackdropView?

    // MARK: session-queue state
    private var device: AVCaptureDevice?
    private var input: AVCaptureDeviceInput?
    private var facing: Facing = .back
    private var outputsAdded = false
    private var wanted = false               // the page asked for the camera (cam.start) and hasn't stopped it
    private var interrupted = false
    private var aeafLocked = false
    private var focusToken = 0
    private var zoomObservation: NSKeyValueObservation?
    private var subjectObserver: NSObjectProtocol?
    private var captures: [Int64: PhotoCaptureProcessor] = [:]

    // MARK: shared state (lock)
    private struct Limits {
        var facing: Facing = .back
        var wideFactor: Double = 1        // device zoom factor the page calls "1×" (the wide lens)
        var minZoom: Double = 1, maxZoom: Double = 1
        var zooms: [Double] = [1]
        var flash = false
        var evMin: Double = -2, evMax: Double = 2
    }
    private let lock = NSLock()
    private var limits = Limits()
    private var pendingZoom: (z: Double, animated: Bool)?
    private var pendingEV: Double?
    private var framesOn = false
    private var frameLong = 720
    private var nightActive = false
    private var backdropOn = false           // the preview is on screen, so the backdrop wants frames

    // MARK: video-queue state
    private var lastFrameTime: CFTimeInterval = 0
    private var lastBackdropTime: CFTimeInterval = 0
    private var nightJob: NightJob?

    // MARK: main-thread state (zoom event throttle)
    private var zoomEmitScheduled = false
    private var lastZoomEmit: CFTimeInterval = 0
    private var latestZoom: Double = 1

    override init() {
        super.init()
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(appDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(appWillEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(sessionInterrupted), name: AVCaptureSession.wasInterruptedNotification, object: session)
        nc.addObserver(self, selector: #selector(sessionInterruptionEnded), name: AVCaptureSession.interruptionEndedNotification, object: session)
        nc.addObserver(self, selector: #selector(sessionRuntimeError(_:)), name: AVCaptureSession.runtimeErrorNotification, object: session)
        nc.addObserver(self, selector: #selector(sessionRunningChanged), name: AVCaptureSession.didStartRunningNotification, object: session)
        nc.addObserver(self, selector: #selector(sessionRunningChanged), name: AVCaptureSession.didStopRunningNotification, object: session)
    }

    private func locked<T>(_ f: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }

    private func emit(_ event: [String: Any]) {
        DispatchQueue.main.async { self.onEvent?(event) }
    }

    /// Runs `work` on the session queue and returns its result.
    private func onSession<T>(_ work: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { (k: CheckedContinuation<T, Error>) in
            sessionQueue.async { do { k.resume(returning: try work()) } catch { k.resume(throwing: error) } }
        }
    }

    // MARK: - Preview (main thread)

    /// Called by the host view when it creates the preview; the layer shows the session from then on.
    func attach(_ view: CameraPreviewView, backdrop: CameraBackdropView? = nil) {
        previewView = view
        backdropView = backdrop
        view.previewLayer.session = session
        if let c = view.previewLayer.connection { Orientation.portrait(c) }
    }

    /// Places the preview at a rect in web-view points. `duration` > 0 animates like a UIKit spring without bounce.
    func layout(x: Double, y: Double, w: Double, h: Double, radius: Double, visible: Bool, duration: Double) {
        DispatchQueue.main.async {
            guard let v = self.previewView else { return }
            let b = self.backdropView
            self.locked { self.backdropOn = visible && b != nil }
            self.sessionQueue.async { self.updateVideoConnection() }
            let frame = CGRect(x: x, y: y, width: max(0, w), height: max(0, h))
            if visible && v.isHidden {
                // appearing: take the new place at once and only fade in (don't grow out of the old rect)
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                v.frame = frame
                v.layer.cornerRadius = CGFloat(max(0, radius))
                CATransaction.commit()
                v.isHidden = false
            }
            if visible { b?.isHidden = false }
            let apply = {
                v.frame = frame
                v.layer.cornerRadius = CGFloat(max(0, radius))
                v.alpha = visible ? 1 : 0
                b?.alpha = visible ? 1 : 0
            }
            if duration > 0 {
                UIView.animate(withDuration: duration, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                               options: [.beginFromCurrentState, .allowUserInteraction], animations: apply) { _ in
                    if !visible && v.alpha == 0 { v.isHidden = true }
                    if !visible && (b?.alpha ?? 1) == 0 { b?.isHidden = true }
                }
            } else {
                v.layer.removeAllAnimations()
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                apply()
                v.isHidden = !visible
                b?.isHidden = !visible
                CATransaction.commit()
            }
        }
    }

    // MARK: - Start / stop

    /// Starts (or keeps) the session on the requested camera. Idempotent; returns the lens description for the page.
    func start(facing f: Facing) async throws -> [String: Any] {
        guard await AVCaptureDevice.requestAccess(for: .video) else { throw PardusError.cameraDenied }
        return try await onSession {
            self.wanted = true
            try self.configure(facing: f)
            if !self.session.isRunning { self.session.startRunning() }
            return self.describe()
        }
    }

    /// Stops the session (the sky screens and a backgrounded app need the camera free). `done` runs on main.
    func stop(_ done: (() -> Void)? = nil) {
        locked { backdropOn = false }
        sessionQueue.async {
            self.wanted = false
            self.updateVideoConnection()
            if self.session.isRunning { self.session.stopRunning() }
            DispatchQueue.main.async { done?() }
        }
    }

    private func describe() -> [String: Any] {
        let l = locked { limits }
        let z = device.map { Double($0.videoZoomFactor) / l.wideFactor } ?? 1
        return ["facing": l.facing.rawValue, "zooms": l.zooms, "minZoom": l.minZoom, "maxZoom": l.maxZoom,
                "flash": l.flash, "z": Self.round3(z), "ev": Double(device?.exposureTargetBias ?? 0),
                "evMin": l.evMin, "evMax": l.evMax, "running": session.isRunning]
    }

    private static func round3(_ v: Double) -> Double { (v * 1000).rounded() / 1000 }

    // MARK: - Configuration (session queue)

    private static func pickDevice(_ f: Facing) -> AVCaptureDevice? {
        if f == .front { return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) }
        // a virtual camera switches lenses by zoom factor, exactly as the Camera app does
        return AVCaptureDevice.default(.builtInTripleCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(.builtInDualWideCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(.builtInDualCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
    }

    /// The 4:3 format with the largest still up to ~25 MP (24 MP from the iPhone 15's 48 MP sensor). Among equals:
    /// plain 8-bit 4:2:0 (not 10-bit HDR/log), full range, 30 fps, and a video size near 1920×1440 — sharp on the
    /// 3× screen while keeping frames for the film renderer and night mode light.
    static func bestFormat(_ dev: AVCaptureDevice) -> (format: AVCaptureDevice.Format, photo: CMVideoDimensions)? {
        func area(_ d: CMVideoDimensions) -> Int { Int(d.width) * Int(d.height) }
        let full = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange, video = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        var best: (format: AVCaptureDevice.Format, photo: CMVideoDimensions, key: (Int, Int, Int, Int, Int))?
        for f in dev.formats {
            let vd = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
            guard vd.height > 0, abs(Double(vd.width) / Double(vd.height) - 4.0 / 3.0) < 0.02 else { continue }
            guard let photo = f.supportedMaxPhotoDimensions.filter({ area($0) <= 25_500_000 }).max(by: { area($0) < area($1) }) else { continue }
            let sub = CMFormatDescriptionGetMediaSubType(f.formatDescription)
            let key = (area(photo),
                       sub == full || sub == video ? 1 : 0,
                       sub == full ? 1 : 0,
                       f.videoSupportedFrameRateRanges.contains(where: { $0.maxFrameRate >= 29.9 }) ? 1 : 0,
                       -abs(Int(vd.width) - 1920))
            if best == nil || key > best!.key { best = (f, photo, key) }
        }
        return best.map { ($0.format, $0.photo) }
    }

    private func configure(facing f: Facing) throws {
        if device != nil && f == facing && input != nil { return }
        guard let dev = Self.pickDevice(f) else { throw PardusError.noCamera }
        let newInput = try AVCaptureDeviceInput(device: dev)

        session.beginConfiguration()
        var committed = false
        defer { if !committed { session.commitConfiguration() } }

        if let old = input { session.removeInput(old); input = nil; device = nil }
        if session.canSetSessionPreset(.photo) { session.sessionPreset = .photo }   // a clean slate before choosing the format
        guard session.canAddInput(newInput) else { throw PardusError.cannotConfigure }
        session.addInput(newInput)
        input = newInput
        if !outputsAdded {
            guard session.canAddOutput(photoOutput), session.canAddOutput(videoOutput) else { throw PardusError.cannotConfigure }
            session.addOutput(photoOutput)
            videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            videoOutput.alwaysDiscardsLateVideoFrames = true
            videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
            session.addOutput(videoOutput)
            outputsAdded = true
        }
        // balanced: Smart HDR without the second-long Deep Fusion wait, so the shutter is ready again at once
        photoOutput.maxPhotoQualityPrioritization = .balanced

        let best = Self.bestFormat(dev)
        let hasUltraWide = dev.deviceType == .builtInTripleCamera || dev.deviceType == .builtInDualWideCamera
        let switchOvers = dev.virtualDeviceSwitchOverVideoZoomFactors.map { $0.doubleValue }
        let wide = hasUltraWide ? (switchOvers.first ?? 1) : 1
        try dev.lockForConfiguration()
        if let best { dev.activeFormat = best.format }
        if dev.isFocusModeSupported(.continuousAutoFocus) {
            if dev.isFocusPointOfInterestSupported { dev.focusPointOfInterest = CGPoint(x: 0.5, y: 0.5) }
            dev.focusMode = .continuousAutoFocus
        }
        if dev.isExposureModeSupported(.continuousAutoExposure) {
            if dev.isExposurePointOfInterestSupported { dev.exposurePointOfInterest = CGPoint(x: 0.5, y: 0.5) }
            dev.exposureMode = .continuousAutoExposure
        }
        if dev.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { dev.whiteBalanceMode = .continuousAutoWhiteBalance }
        if dev.isLowLightBoostSupported { dev.automaticallyEnablesLowLightBoostWhenAvailable = true }
        dev.isSubjectAreaChangeMonitoringEnabled = false
        dev.setExposureTargetBias(0, completionHandler: nil)
        dev.videoZoomFactor = min(max(CGFloat(wide), dev.minAvailableVideoZoomFactor), dev.maxAvailableVideoZoomFactor)
        dev.unlockForConfiguration()

        // Photos: upright via metadata, never mirrored here (the page asks for mirroring per shot).
        if let c = photoOutput.connection(with: .video) {
            Orientation.portrait(c)
            if c.isVideoMirroringSupported { c.automaticallyAdjustsVideoMirroring = false; c.isVideoMirrored = false }
        }
        // Frames: physically upright and, for the selfie camera, mirrored like the preview.
        if let c = videoOutput.connection(with: .video) {
            Orientation.portrait(c)
            if c.isVideoMirroringSupported { c.automaticallyAdjustsVideoMirroring = false; c.isVideoMirrored = f == .front }
            c.isEnabled = locked { framesOn || nightActive || backdropOn }
        }
        session.commitConfiguration()
        committed = true

        // The still size must be one the now-active format supports, so it is set after the commit.
        if let dims = best?.photo, dev.activeFormat.supportedMaxPhotoDimensions.contains(where: { $0.width == dims.width && $0.height == dims.height }) {
            photoOutput.maxPhotoDimensions = dims
        }
        // iOS 17: shutter lag ~0 (frames from before the press), overlapping captures, and quick bursts.
        if #available(iOS 17.0, *) {
            session.beginConfiguration()
            if photoOutput.isZeroShutterLagSupported { photoOutput.isZeroShutterLagEnabled = true }
            if photoOutput.isResponsiveCaptureSupported { photoOutput.isResponsiveCaptureEnabled = true }
            if photoOutput.isFastCapturePrioritizationSupported { photoOutput.isFastCapturePrioritizationEnabled = true }
            session.commitConfiguration()
        }

        device = dev
        input = newInput
        facing = f
        aeafLocked = false
        focusToken += 1
        observe(dev)

        // Lens chips in UI units (1 = wide). 2 is the 48 MP sensor's centre crop; a telephoto adds its own chip.
        let maxUI = f == .back ? min(10, Double(dev.maxAvailableVideoZoomFactor) / wide) : min(2, Double(dev.maxAvailableVideoZoomFactor))
        let minUI = max(Double(dev.minAvailableVideoZoomFactor) / wide, f == .back && hasUltraWide ? 0.5 : 1)
        var chips: [Double] = []
        if f == .back {
            if hasUltraWide { chips.append(0.5) }
            chips.append(1)
            if maxUI >= 2 { chips.append(2) }
            for s in switchOvers.dropFirst(hasUltraWide ? 1 : 0) {
                let z = (s / wide * 10).rounded() / 10
                if z <= maxUI, !chips.contains(where: { abs($0 - z) < 0.05 }) { chips.append(z) }
            }
            chips.sort()
        } else {
            chips = [1]
        }
        let flash = dev.hasFlash || photoOutput.supportedFlashModes.contains(.on)
        let lim = Limits(facing: f, wideFactor: wide, minZoom: minUI, maxZoom: max(minUI, maxUI), zooms: chips, flash: flash,
                         evMin: Double(dev.minExposureTargetBias), evMax: Double(dev.maxExposureTargetBias))
        locked { limits = lim; pendingZoom = nil; pendingEV = nil }

        // the preview layer's connection is rebuilt with each input
        DispatchQueue.main.async {
            if let c = self.previewView?.previewLayer.connection { Orientation.portrait(c) }
        }
    }

    /// Watches zoom (lens-chip ramps, the virtual device's own lens switches) and subject-area changes.
    private func observe(_ dev: AVCaptureDevice) {
        zoomObservation?.invalidate()
        zoomObservation = dev.observe(\.videoZoomFactor, options: [.new]) { [weak self] d, _ in
            let factor = Double(d.videoZoomFactor)
            DispatchQueue.main.async { self?.zoomChanged(factor) }
        }
        if let o = subjectObserver { NotificationCenter.default.removeObserver(o) }
        subjectObserver = NotificationCenter.default.addObserver(forName: AVCaptureDevice.subjectAreaDidChangeNotification,
                                                                 object: dev, queue: nil) { [weak self] _ in
            self?.sessionQueue.async { self?.subjectAreaChanged() }
        }
    }

    // MARK: - Zoom, EV, focus

    /// Page zoom in UI units. Pinches arrive ~60 times a second, so only the latest value is applied.
    func setZoom(_ z: Double, animated: Bool) -> Double {
        let (clamped, schedule) = locked { () -> (Double, Bool) in
            let c = min(max(z, limits.minZoom), limits.maxZoom)
            let s = pendingZoom == nil
            pendingZoom = (c, animated)
            return (c, s)
        }
        if schedule {
            sessionQueue.async {
                let p = self.locked { () -> (z: Double, animated: Bool)? in defer { self.pendingZoom = nil }; return self.pendingZoom }
                if let p { self.applyZoom(p.z, animated: p.animated) }
            }
        }
        return clamped
    }

    private func applyZoom(_ z: Double, animated: Bool) {
        guard let d = device, (try? d.lockForConfiguration()) != nil else { return }
        defer { d.unlockForConfiguration() }
        let wide = locked { limits.wideFactor }
        let f = min(max(CGFloat(z * wide), d.minAvailableVideoZoomFactor), d.maxAvailableVideoZoomFactor)
        if animated {
            // rate is in doublings per second: 1× → 2× takes 0.25 s, and no jump takes longer than ~0.3 s
            let doublings = abs(log2(Double(f / max(d.videoZoomFactor, 0.01))))
            d.ramp(toVideoZoomFactor: f, withRate: Float(max(4, doublings / 0.3)))
        } else {
            if d.isRampingVideoZoom { d.cancelVideoZoomRamp() }
            d.videoZoomFactor = f
        }
    }

    /// Exposure compensation in stops, applied live (and coalesced like zoom).
    func setEV(_ ev: Double) -> Double {
        let (clamped, schedule) = locked { () -> (Double, Bool) in
            let c = min(max(ev, limits.evMin), limits.evMax)
            let s = pendingEV == nil
            pendingEV = c
            return (c, s)
        }
        if schedule {
            sessionQueue.async {
                let v = self.locked { () -> Double? in defer { self.pendingEV = nil }; return self.pendingEV }
                guard let v, let d = self.device, (try? d.lockForConfiguration()) != nil else { return }
                let b = min(max(Float(v), d.minExposureTargetBias), d.maxExposureTargetBias)
                d.setExposureTargetBias(b, completionHandler: nil)
                d.unlockForConfiguration()
            }
        }
        return clamped
    }

    /// Tap to focus at (x, y), 0…1 within the preview rect. `lock`: Apple's AE/AF LOCK (long press).
    func focus(x: Double, y: Double, lock: Bool) {
        DispatchQueue.main.async {
            var point = CGPoint(x: y, y: 1 - x)    // portrait → sensor space, if the preview has no size yet
            if let v = self.previewView, v.bounds.width > 0, v.bounds.height > 0, v.previewLayer.connection != nil {
                point = v.previewLayer.captureDevicePointConverted(fromLayerPoint: CGPoint(x: x * v.bounds.width, y: y * v.bounds.height))
            }
            point.x = min(max(point.x, 0), 1); point.y = min(max(point.y, 0), 1)
            self.sessionQueue.async { self.applyFocus(at: point, lock: lock) }
        }
    }

    private func applyFocus(at p: CGPoint, lock: Bool) {
        guard let d = device, (try? d.lockForConfiguration()) != nil else { return }
        focusToken += 1
        let token = focusToken
        if d.isFocusPointOfInterestSupported { d.focusPointOfInterest = p }
        if d.isFocusModeSupported(.autoFocus) { d.focusMode = .autoFocus }
        else if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        // the point of interest only takes effect when the mode is (re)set after it
        if d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = p }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        d.isSubjectAreaChangeMonitoringEnabled = !lock
        d.unlockForConfiguration()
        aeafLocked = lock
        if lock { lockWhenSettled(token: token, tries: 0) }
    }

    /// AE/AF lock: once focus and exposure have settled on the point, hold both.
    private func lockWhenSettled(token: Int, tries: Int) {
        sessionQueue.asyncAfter(deadline: .now() + 0.12) {
            guard token == self.focusToken, let d = self.device else { return }
            if (d.isAdjustingFocus || d.isAdjustingExposure) && tries < 15 { return self.lockWhenSettled(token: token, tries: tries + 1) }
            guard (try? d.lockForConfiguration()) != nil else { return }
            if d.isFocusModeSupported(.locked) { d.focusMode = .locked }
            if d.isExposureModeSupported(.locked) { d.exposureMode = .locked }
            d.unlockForConfiguration()
        }
    }

    /// The scene changed after a tap: back to continuous focus and exposure on the centre, like the Camera app.
    private func subjectAreaChanged() {
        guard !aeafLocked, let d = device, (try? d.lockForConfiguration()) != nil else { return }
        focusToken += 1
        if d.isFocusPointOfInterestSupported { d.focusPointOfInterest = CGPoint(x: 0.5, y: 0.5) }
        if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = CGPoint(x: 0.5, y: 0.5) }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        d.isSubjectAreaChangeMonitoringEnabled = false
        d.unlockForConfiguration()
        emit(["type": "focusReset"])
    }

    /// Zoom events at most ~10 a second, always ending on the final value.
    private func zoomChanged(_ factor: Double) {
        let wide = locked { limits.wideFactor }
        latestZoom = factor / wide
        guard !zoomEmitScheduled else { return }
        zoomEmitScheduled = true
        let wait = max(0, 0.1 - (CACurrentMediaTime() - lastZoomEmit))
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
            self.zoomEmitScheduled = false
            self.lastZoomEmit = CACurrentMediaTime()
            self.onEvent?(["type": "zoom", "z": Self.round3(self.latestZoom)])
        }
    }

    // MARK: - Frames for the film renderer

    /// Turns the JPEG frame feed (GET /native/frame.jpg) on or off. `long`: the long edge in pixels.
    func setFrames(on: Bool, long: Int) {
        locked { framesOn = on; frameLong = min(max(long, 64), 4096) }
        if !on { LocalServer.shared.setFrame(nil) }
        sessionQueue.async { self.updateVideoConnection() }
    }

    /// Frames flow only while someone needs them (the film preview, a night capture, or the backdrop).
    private func updateVideoConnection() {
        let on = locked { framesOn || nightActive || backdropOn }
        if let c = videoOutput.connection(with: .video), c.isEnabled != on { c.isEnabled = on }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let pb = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        if let job = nightJob {
            let t = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
            if !job.after.isValid || CMTimeCompare(t, job.after) >= 0 {
                if job.stacker.add(pb) { emit(["type": "night", "p": Double(job.stacker.accepted) / Double(job.stacker.target)]) }
                if job.stacker.accepted >= job.stacker.target { finishNight(job) }
            }
        }
        let (on, long, back) = locked { (framesOn, frameLong, backdropOn) }
        let now = CACurrentMediaTime()
        if back, now - lastBackdropTime >= 1.0 / 8, let view = backdropView {
            lastBackdropTime = now
            if let cg = Self.backdropImage(pb) { DispatchQueue.main.async { view.show(cg) } }
        }
        guard on else { return }
        guard now - lastFrameTime >= 1.0 / 31 else { return }
        lastFrameTime = now
        if let jpeg = Self.encodeFrame(pb, long: long) { LocalServer.shared.setFrame(jpeg) }
    }

    /// The backdrop's frame: about 64 px on the long edge, blurred, so scaling it to the screen stays soft.
    private static func backdropImage(_ pb: CVPixelBuffer) -> CGImage? {
        let img = CIImage(cvPixelBuffer: pb)
        let e = img.extent
        guard e.width > 0, e.height > 0 else { return nil }
        let scale = 64.0 / Double(max(e.width, e.height))
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = img
        f.scale = Float(scale)
        f.aspectRatio = 1
        guard let small = f.outputImage else { return nil }
        let box = CGRect(x: 0, y: 0, width: (e.width * scale).rounded(.down), height: (e.height * scale).rounded(.down))
        let blur = CIFilter.gaussianBlur()
        blur.inputImage = small.clampedToExtent()
        blur.radius = 3
        guard let out = blur.outputImage?.cropped(to: box) else { return nil }
        return ci.createCGImage(out, from: box, format: .RGBA8, colorSpace: sRGB)
    }

    /// Downscale (Lanczos, on the GPU) and JPEG-encode one upright frame.
    private static func encodeFrame(_ pb: CVPixelBuffer, long: Int) -> Data? {
        var img = CIImage(cvPixelBuffer: pb)
        let e = img.extent
        let scale = Double(long) / Double(max(e.width, e.height))
        if scale < 1 {
            let f = CIFilter.lanczosScaleTransform()
            f.inputImage = img
            f.scale = Float(scale)
            f.aspectRatio = 1
            guard let out = f.outputImage else { return nil }
            img = out.cropped(to: CGRect(x: 0, y: 0, width: (e.width * scale).rounded(.down), height: (e.height * scale).rounded(.down)))
        }
        return ci.jpegRepresentation(of: img, colorSpace: sRGB, options: [Self.quality: 0.8])
    }

    static let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)

    // MARK: - Photos

    /// Makes sure the session is running; old pages that never call cam.start still get a photo.
    private func ensureRunning(zoom: Double? = nil, ev: Double? = nil) async throws {
        let (running, f) = try await onSession { (self.session.isRunning && self.device != nil, self.facing) }
        if running { return }
        _ = try await start(facing: f)
        if let zoom { _ = setZoom(zoom, animated: false) }
        if let ev { _ = setEV(ev) }
        await settle()
    }

    /// Lets auto exposure, focus and white balance converge after a cold start (up to ~1.5 s).
    private func settle() async {
        try? await Task.sleep(nanoseconds: 350_000_000)
        for _ in 0..<12 {
            let busy = (try? await onSession { () -> Bool in
                guard let d = self.device else { return false }
                return d.isAdjustingExposure || d.isAdjustingFocus || d.isAdjustingWhiteBalance
            }) ?? false
            if !busy { return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }

    /// A still from the running session: Apple's full processing (Deep Fusion / Smart HDR), cropped to the page's
    /// aspect, mirrored if asked, published as JPEG for the page and optionally saved (HEIC) to Photos.
    func capture(flash: String, save: Bool, aspect: String, mirror: Bool, zoom: Double?, ev: Double?) async throws -> [String: Any] {
        try await ensureRunning(zoom: zoom, ev: ev)
        let shot = try await shoot(flash: flash)
        let dev: Developed = try await withCheckedThrowingContinuation { k in
            processQueue.async {
                do { k.resume(returning: try autoreleasepool { try Self.develop(shot.data, aspect: aspect, mirror: mirror && shot.front) }) }
                catch { k.resume(throwing: error) }
            }
        }
        let url = try LocalServer.shared.publish(dev.jpeg, ext: "jpg")
        if save {
            // the library save can take a moment; the page doesn't wait for it
            let library = dev.library
            Task.detached {
                do { try await PhotoLibrary.save(photo: library) } catch { print("Pardus: save to Photos failed: \(error)") }
            }
        }
        var reply: [String: Any] = ["url": url, "saved": save, "w": dev.w, "h": dev.h]
        if let t = dev.thumb { reply["thumb"] = t.base64EncodedString() }
        return reply
    }

    private func shoot(flash: String) async throws -> (data: Data, front: Bool) {
        try await withCheckedThrowingContinuation { (k: CheckedContinuation<(data: Data, front: Bool), Error>) in
            sessionQueue.async {
                guard self.session.isRunning, let c = self.photoOutput.connection(with: .video), c.isEnabled, c.isActive else {
                    return k.resume(throwing: PardusError.noCamera)
                }
                let out = self.photoOutput
                let settings = out.availablePhotoCodecTypes.contains(.hevc)
                    ? AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.hevc])
                    : AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
                settings.maxPhotoDimensions = out.maxPhotoDimensions
                settings.photoQualityPrioritization = .balanced
                let mode: AVCaptureDevice.FlashMode = flash == "on" ? .on : flash == "auto" ? .auto : .off
                if out.supportedFlashModes.contains(mode) { settings.flashMode = mode }
                let front = self.facing == .front
                let id = settings.uniqueID
                let proc = PhotoCaptureProcessor(onShutter: { [weak self] in self?.emit(["type": "shutter"]) }) { [weak self] result in
                    self?.sessionQueue.async { self?.captures[id] = nil }
                    k.resume(with: result.map { (data: $0, front: front) })
                }
                self.captures[id] = proc        // the output holds its delegate weakly
                out.capturePhoto(with: settings, delegate: proc)
            }
        }
    }

    struct Developed { let jpeg: Data; let library: Data; let w: Int; let h: Int; let thumb: Data? }

    /// A small JPEG (long edge ~360 px) for the page to show at once, before the full photo has crossed over.
    static func thumbnail(_ img: CIImage, space: CGColorSpace) -> Data? {
        let e = img.extent
        guard e.width > 0, e.height > 0 else { return nil }
        let scale = min(1, 360.0 / Double(max(e.width, e.height)))
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = img
        f.scale = Float(scale)
        f.aspectRatio = 1
        guard let out = f.outputImage else { return nil }
        let box = CGRect(x: out.extent.minX, y: out.extent.minY, width: (e.width * scale).rounded(.down), height: (e.height * scale).rounded(.down))
        return ci.jpegRepresentation(of: out.cropped(to: box), colorSpace: space, options: [quality: 0.7])
    }

    /// Upright pixels (orientation 1), centre crop, optional mirror, metadata kept.
    static func develop(_ data: Data, aspect: String, mirror: Bool) throws -> Developed {
        guard let src = CIImage(data: data, options: [.applyOrientationProperty: true]) else { throw PardusError.noPhotoData }
        let space = src.colorSpace ?? CGColorSpace(name: CGColorSpace.displayP3)!
        var img = cropToAspect(src, aspect)
        let cropped = img.extent.size != src.extent.size
        if mirror { img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1)) }
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        let w = Int(img.extent.width.rounded()), h = Int(img.extent.height.rounded())
        img = img.settingProperties(uprightMetadata(src.properties, w: w, h: h))
        guard let jpeg = ci.jpegRepresentation(of: img, colorSpace: space, options: [quality: 0.9]) else { throw PardusError.noPhotoData }
        // the library keeps the camera's own HEIC when nothing changed; otherwise a re-encoded HEIC (JPEG if that fails)
        var library = data
        if cropped || mirror {
            library = ci.heifRepresentation(of: img, format: .RGBA8, colorSpace: space, options: [quality: 0.9]) ?? jpeg
        }
        return Developed(jpeg: jpeg, library: library, w: w, h: h, thumb: thumbnail(img, space: space))
    }

    /// Centre crop to a portrait aspect: "3:4" (none for a 4:3 sensor), "1:1" or "9:16".
    static func cropToAspect(_ img: CIImage, _ aspect: String?) -> CIImage {
        let e = img.extent
        var r: CGFloat
        switch aspect {
        case "1:1": r = 1
        case "9:16": r = 9.0 / 16.0
        case "3:4": r = 3.0 / 4.0
        default: return img
        }
        if e.width > e.height { r = 1 / r }     // a landscape frame keeps the same shape turned sideways
        var cw = e.width, ch = e.height
        if cw / ch > r { cw = (ch * r).rounded(.down) } else { ch = (cw / r).rounded(.down) }
        cw -= cw.truncatingRemainder(dividingBy: 2); ch -= ch.truncatingRemainder(dividingBy: 2)
        if cw >= e.width - 1 && ch >= e.height - 1 { return img }
        return img.cropped(to: CGRect(x: e.minX + ((e.width - cw) / 2).rounded(.down), y: e.minY + ((e.height - ch) / 2).rounded(.down),
                                      width: cw, height: ch))
    }

    /// The camera's metadata with the orientation reset (the pixels are already upright) and the new size.
    static func uprightMetadata(_ props: [String: Any], w: Int, h: Int) -> [String: Any] {
        var p = props
        p[kCGImagePropertyOrientation as String] = 1
        p.removeValue(forKey: kCGImagePropertyPixelWidth as String)
        p.removeValue(forKey: kCGImagePropertyPixelHeight as String)
        if var tiff = p[kCGImagePropertyTIFFDictionary as String] as? [String: Any] {
            tiff[kCGImagePropertyTIFFOrientation as String] = 1
            p[kCGImagePropertyTIFFDictionary as String] = tiff
        }
        if var exif = p[kCGImagePropertyExifDictionary as String] as? [String: Any] {
            exif[kCGImagePropertyExifPixelXDimension as String] = w
            exif[kCGImagePropertyExifPixelYDimension as String] = h
            p[kCGImagePropertyExifDictionary as String] = exif
        }
        return p
    }

    // MARK: - Night

    private final class NightJob {
        let stacker: NightStacker
        let after: CMTime
        let done: (NightStacker) -> Void
        init(stacker: NightStacker, after: CMTime, done: @escaping (NightStacker) -> Void) {
            self.stacker = stacker; self.after = after; self.done = done
        }
    }

    private struct SavedModes {
        let exposure: AVCaptureDevice.ExposureMode, focus: AVCaptureDevice.FocusMode, wb: AVCaptureDevice.WhiteBalanceMode
    }

    /// Handheld low light: a burst of long-ish video frames (up to 1/8 s, ISO set for the same brightness the
    /// camera chose, a little brighter), aligned and merged with a ghost-rejecting average, then lightly toned.
    func night(frames: Int, aspect: String?) async throws -> [String: Any] {
        try await ensureRunning()
        let n = min(max(frames, 2), 30)
        let (saved, sync, space): (SavedModes?, CMTime, CGColorSpace) = await withCheckedContinuation { k in
            sessionQueue.async {
                let space = self.device?.activeColorSpace == .P3_D65 ? CGColorSpace(name: CGColorSpace.displayP3)! : Self.sRGB
                var savedModes: SavedModes?
                savedModes = self.beginNightExposure { sync in k.resume(returning: (savedModes, sync, space)) }
            }
        }
        // collect on the video queue until enough frames are merged or time runs out
        let stacker: NightStacker = await withCheckedContinuation { k in
            let job = NightJob(stacker: NightStacker(target: n), after: sync) { k.resume(returning: $0) }
            videoQueue.async {
                self.nightJob = job
                self.locked { self.nightActive = true }
                self.sessionQueue.async { self.updateVideoConnection() }
            }
            videoQueue.asyncAfter(deadline: .now() + 2.5 + Double(n) * 0.3) { self.finishNight(job) }
        }
        sessionQueue.async { self.endNightExposure(saved) }
        guard stacker.accepted > 0 else { throw PardusError.nightFailed }

        let out: (jpeg: Data, w: Int, h: Int, thumb: Data?) = try await withCheckedThrowingContinuation { k in
            processQueue.async {
                do { k.resume(returning: try autoreleasepool { try Self.developNight(stacker, space: space, aspect: aspect) }) }
                catch { k.resume(throwing: error) }
            }
        }
        let url = try LocalServer.shared.publish(out.jpeg, ext: "jpg")
        var reply: [String: Any] = ["url": url, "w": out.w, "h": out.h, "frames": stacker.accepted]
        if let t = out.thumb { reply["thumb"] = t.base64EncodedString() }
        return reply
    }

    /// Video queue. Ends a night job once (when full or on timeout).
    private func finishNight(_ job: NightJob) {
        guard nightJob === job else { return }
        nightJob = nil
        locked { nightActive = false }
        sessionQueue.async { self.updateVideoConnection() }
        job.done(job.stacker)
    }

    /// Session queue. Sets the long exposure; `ready` gets the timestamp of the first frame shot with it.
    /// `ready` runs exactly once, always later on the session queue (so after this has returned).
    private func beginNightExposure(_ readyNow: @escaping (CMTime) -> Void) -> SavedModes? {
        let ready: (CMTime) -> Void = { t in self.sessionQueue.async { readyNow(t) } }
        guard let d = device, (try? d.lockForConfiguration()) != nil else {
            ready(.invalid)
            return nil
        }
        defer { d.unlockForConfiguration() }
        let saved = SavedModes(exposure: d.exposureMode, focus: d.focusMode, wb: d.whiteBalanceMode)
        if d.isFocusModeSupported(.locked) { d.focusMode = .locked }
        if d.isWhiteBalanceModeSupported(.locked) { d.whiteBalanceMode = .locked }
        let fmt = d.activeFormat
        let t0 = d.exposureDuration.seconds, i0 = Double(d.iso)
        guard d.isExposureModeSupported(.custom), t0.isFinite, t0 > 0, i0 > 0 else {
            ready(.invalid)
            return saved
        }
        let target = t0 * i0 * 1.3                       // same brightness the camera chose, +⅓ stop: night reads brighter
        let minISO = Double(fmt.minISO), maxISO = Double(fmt.maxISO)
        var maxT = min(1.0 / 8, fmt.maxExposureDuration.seconds)
        var t = min(maxT, max(fmt.minExposureDuration.seconds, target / minISO))
        let frame = CMTime(seconds: max(t, 1.0 / 30), preferredTimescale: 1_000_000)
        if fmt.videoSupportedFrameRateRanges.contains(where: { CMTimeCompare($0.minFrameDuration, frame) <= 0 && CMTimeCompare(frame, $0.maxFrameDuration) <= 0 }) {
            d.activeVideoMaxFrameDuration = frame      // lengthen the max first so min ≤ max holds throughout
            d.activeVideoMinFrameDuration = frame
        } else {
            maxT = min(maxT, d.activeVideoMaxFrameDuration.seconds)
            t = min(t, maxT)
        }
        let iso = Float(min(max(target / t, minISO), maxISO))
        d.setExposureModeCustom(duration: CMTime(seconds: t, preferredTimescale: 1_000_000), iso: iso) { sync in ready(sync) }
        return saved
    }

    /// Session queue. Back to the normal frame rate and the modes from before the night shot.
    private func endNightExposure(_ saved: SavedModes?) {
        guard let d = device, (try? d.lockForConfiguration()) != nil else { return }
        defer { d.unlockForConfiguration() }
        d.activeVideoMinFrameDuration = .invalid       // shorten min first so min ≤ max holds throughout
        d.activeVideoMaxFrameDuration = .invalid
        // exposure goes back to auto (re-locking it straight away would hold the night exposure)
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        if let s = saved {
            if d.isFocusModeSupported(s.focus) { d.focusMode = s.focus }
            if d.isWhiteBalanceModeSupported(s.wb) { d.whiteBalanceMode = s.wb }
        }
        // with AE/AF LOCK on, lock exposure again once auto exposure has found the normal level
        if aeafLocked { focusToken += 1; lockWhenSettled(token: focusToken, tries: 0) }
    }

    private static func developNight(_ stacker: NightStacker, space: CGColorSpace, aspect: String?) throws -> (jpeg: Data, w: Int, h: Int, thumb: Data?) {
        guard let cg = stacker.image(colorSpace: space) else { throw PardusError.nightFailed }
        var img = CIImage(cgImage: cg)
        // lift the shadows a touch and smooth what noise the merge left, without smearing detail
        let shadows = CIFilter.highlightShadowAdjust()
        shadows.inputImage = img
        shadows.shadowAmount = 0.25
        shadows.highlightAmount = 1
        if let o = shadows.outputImage { img = o }
        let nr = CIFilter.noiseReduction()
        nr.inputImage = img
        nr.noiseLevel = 0.012
        nr.sharpness = 0.5
        if let o = nr.outputImage { img = o.cropped(to: CGRect(x: 0, y: 0, width: cg.width, height: cg.height)) }
        img = cropToAspect(img, aspect)
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        guard let jpeg = ci.jpegRepresentation(of: img, colorSpace: space, options: [quality: 0.9]) else { throw PardusError.nightFailed }
        return (jpeg, Int(img.extent.width.rounded()), Int(img.extent.height.rounded()), thumbnail(img, space: space))
    }

    // MARK: - Lifecycle

    @objc private func appDidEnterBackground() {
        sessionQueue.async { if self.session.isRunning { self.session.stopRunning() } }
    }

    @objc private func appWillEnterForeground() {
        sessionQueue.async { if self.wanted && self.device != nil && !self.session.isRunning { self.session.startRunning() } }
    }

    @objc private func sessionInterrupted() {
        sessionQueue.async { self.interrupted = true; self.emitState() }
    }

    @objc private func sessionInterruptionEnded() {
        sessionQueue.async { self.interrupted = false; self.emitState() }
    }

    @objc private func sessionRuntimeError(_ note: Notification) {
        let err = note.userInfo?[AVCaptureSessionErrorKey] as? AVError
        sessionQueue.async {
            // media services restart under us now and then; pick up where we were
            if err?.code == .mediaServicesWereReset, self.wanted, !self.session.isRunning { self.session.startRunning() }
            self.emitState()
        }
    }

    @objc private func sessionRunningChanged() {
        sessionQueue.async { self.emitState() }
    }

    private func emitState() {
        emit(["type": "state", "running": session.isRunning, "interrupted": interrupted])
    }
}

/// One photo in flight. Responsive capture lets shots overlap, so each has its own delegate.
final class PhotoCaptureProcessor: NSObject, AVCapturePhotoCaptureDelegate {
    private let onShutter: () -> Void
    private let done: (Result<Data, Error>) -> Void
    private var data: Data?
    private var error: Error?

    init(onShutter: @escaping () -> Void, done: @escaping (Result<Data, Error>) -> Void) {
        self.onShutter = onShutter
        self.done = done
    }

    // the moment the Camera app blinks its viewfinder
    func photoOutput(_ output: AVCapturePhotoOutput, willCapturePhotoFor resolvedSettings: AVCaptureResolvedPhotoSettings) {
        onShutter()
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        if let error { self.error = error } else if let d = photo.fileDataRepresentation() { data = d }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        if let data { done(.success(data)) } else { done(.failure(self.error ?? error ?? PardusError.noPhotoData)) }
    }
}

enum Orientation {
    /// Photos and frames come out upright for a phone held in portrait.
    static func portrait(_ c: AVCaptureConnection) {
        if #available(iOS 17.0, *) {
            if c.isVideoRotationAngleSupported(90) { c.videoRotationAngle = 90 }
        } else if c.isVideoOrientationSupported {
            c.videoOrientation = .portrait
        }
    }
}

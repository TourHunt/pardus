import AVFoundation
import UIKit

/// Full-quality stills for the film camera. The page's live preview owns the camera while you compose; on the
/// shutter the page stops its preview, this session takes one full-resolution photo (24 MP on iPhone 15, the
/// sensor's high-resolution mode, more than the engine's 4096 px output so it oversamples), then stops.
final class PhotoCamera: NSObject, AVCapturePhotoCaptureDelegate {
    private let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private let queue = DispatchQueue(label: "pardus.photo")
    private var device: AVCaptureDevice?
    private var configured = false
    private var pending: CheckedContinuation<Data, Error>?

    /// One still at the camera's best quality (Apple's multi-frame processing: Deep Fusion / Smart HDR).
    /// `flash`: "off", "on" or "auto". `zoom`: the lens as the page labels it (0.5 ultra wide, 1, 2).
    /// `ev`: exposure bias in stops. Returns the JPEG and the local URL the page can fetch it from.
    func capture(flash: String = "off", zoom: Double = 1, ev: Double = 0) async throws -> (url: String, data: Data) {
        guard await AVCaptureDevice.requestAccess(for: .video) else { throw PardusError.noCamera }
        try await run { try self.configure(); self.apply(zoom: zoom, ev: ev); self.session.startRunning() }
        await settle()
        let data: Data = try await withCheckedThrowingContinuation { k in
            queue.async {
                self.pending = k
                let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
                settings.maxPhotoDimensions = self.output.maxPhotoDimensions
                settings.photoQualityPrioritization = .quality
                let mode: AVCaptureDevice.FlashMode = flash == "on" ? .on : flash == "auto" ? .auto : .off
                if self.output.supportedFlashModes.contains(mode) { settings.flashMode = mode }
                self.output.capturePhoto(with: settings, delegate: self)
            }
        }
        try await run { self.session.stopRunning() }
        return (try LocalServer.shared.publish(data, ext: "jpg"), data)
    }

    private func run(_ work: @escaping () throws -> Void) async throws {
        try await withCheckedThrowingContinuation { (k: CheckedContinuation<Void, Error>) in
            queue.async { do { try work(); k.resume() } catch { k.resume(throwing: error) } }
        }
    }

    /// Lets auto exposure, focus and white balance converge after the session starts (up to ~1.5 s).
    private func settle() async {
        try? await Task.sleep(nanoseconds: 350_000_000)
        for _ in 0..<12 {
            guard let d = device, d.isAdjustingExposure || d.isAdjustingFocus || d.isAdjustingWhiteBalance else { return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }

    /// Zoom factor of the device that the page calls "1×" (the wide lens). 1 when there is no ultra wide.
    private var wideFactor: CGFloat = 1

    private func apply(zoom: Double, ev: Double) {
        guard let d = device, (try? d.lockForConfiguration()) != nil else { return }
        let z = CGFloat(zoom) * wideFactor
        d.videoZoomFactor = min(max(z, d.minAvailableVideoZoomFactor), min(d.maxAvailableVideoZoomFactor, 10 * wideFactor))
        d.setExposureTargetBias(min(max(Float(ev), d.minExposureTargetBias), d.maxExposureTargetBias), completionHandler: nil)
        d.unlockForConfiguration()
    }

    private func configure() throws {
        if configured { return }
        // a virtual camera with the ultra wide switches lenses by zoom factor, as the Camera app does
        let virtual = AVCaptureDevice.default(.builtInTripleCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(.builtInDualWideCamera, for: .video, position: .back)
        guard let dev = virtual ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw PardusError.noCamera }
        device = dev
        if virtual != nil, let first = dev.virtualDeviceSwitchOverVideoZoomFactors.first { wideFactor = CGFloat(first.doubleValue) }
        session.beginConfiguration()
        session.sessionPreset = .photo
        let input = try AVCaptureDeviceInput(device: dev)
        guard session.canAddInput(input), session.canAddOutput(output) else { session.commitConfiguration(); throw PardusError.cannotConfigure }
        session.addInput(input)
        session.addOutput(output)
        output.maxPhotoQualityPrioritization = .quality

        // Pick the 4:3 format with the largest still size up to ~25 MP (24 MP on the 48 MP sensor).
        func area(_ d: CMVideoDimensions) -> Int { Int(d.width) * Int(d.height) }
        var best: (AVCaptureDevice.Format, CMVideoDimensions)?
        for f in dev.formats {
            let vd = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
            guard abs(Double(vd.width) / Double(vd.height) - 4.0 / 3.0) < 0.02 else { continue }
            for d in f.supportedMaxPhotoDimensions where area(d) <= 25_500_000 {
                if best == nil || area(d) > area(best!.1) { best = (f, d) }
            }
        }
        if let best, (try? dev.lockForConfiguration()) != nil {
            dev.activeFormat = best.0
            dev.unlockForConfiguration()
        }
        if let c = output.connection(with: .video) { Orientation.portrait(c) }
        session.commitConfiguration()
        // the still size must be one the now-active format supports, so it is set after the commit
        if let dims = best?.1, dev.activeFormat.supportedMaxPhotoDimensions.contains(where: { $0.width == dims.width && $0.height == dims.height }) {
            output.maxPhotoDimensions = dims
        }
        configured = true
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let k = pending; pending = nil
        if let error { k?.resume(throwing: error) }
        else if let d = photo.fileDataRepresentation() { k?.resume(returning: d) }
        else { k?.resume(throwing: PardusError.noPhotoData) }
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

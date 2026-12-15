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

    func capture() async throws -> String {
        guard await AVCaptureDevice.requestAccess(for: .video) else { throw PardusError.noCamera }
        try await run { try self.configure(); self.session.startRunning() }
        await settle()
        let data: Data = try await withCheckedThrowingContinuation { k in
            queue.async {
                self.pending = k
                let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
                settings.maxPhotoDimensions = self.output.maxPhotoDimensions
                settings.photoQualityPrioritization = .quality
                self.output.capturePhoto(with: settings, delegate: self)
            }
        }
        try await run { self.session.stopRunning() }
        return try LocalServer.shared.publish(data, ext: "jpg")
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

    private func configure() throws {
        if configured { return }
        guard let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw PardusError.noCamera }
        device = dev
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

import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system photo picker, for bringing photos already in the library into the darkroom. It runs out of process,
/// so Pardus needs no library permission to use it.
@MainActor
final class PhotoPicker: NSObject, PHPickerViewControllerDelegate {
    private var continuation: CheckedContinuation<[PHPickerResult], Never>?
    private var keepAlive: PhotoPicker?          // the picker holds its delegate weakly

    /// Shows the picker; returns the chosen items in the order they were picked ([] if cancelled). `limit` 0 = any number.
    static func pick(limit: Int) async -> [PHPickerResult] {
        await PhotoPicker().run(limit: limit)
    }

    private func run(limit: Int) async -> [PHPickerResult] {
        var cfg = PHPickerConfiguration()
        cfg.filter = .images
        cfg.selectionLimit = max(0, limit)
        cfg.selection = .ordered
        cfg.preferredAssetRepresentationMode = .current
        let vc = PHPickerViewController(configuration: cfg)
        vc.delegate = self
        guard let top = Self.topViewController() else { return [] }
        keepAlive = self
        return await withCheckedContinuation { k in
            continuation = k
            top.present(vc, animated: true)
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        continuation?.resume(returning: results)
        continuation = nil
        keepAlive = nil
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? scenes.first?.windows.first
        var top = window?.rootViewController
        while let p = top?.presentedViewController, !p.isBeingDismissed { top = p }
        return top
    }
}

/// Turns a picked item into a JPEG the page can fetch: orientation applied, full resolution (long edge ≤ 6048).
enum PickedImage {
    static func load(_ result: PHPickerResult, index: Int) async -> [String: Any]? {
        let provider = result.itemProvider
        guard provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) else { return nil }
        let name = provider.suggestedName ?? "Photo \(index + 1)"
        return await withCheckedContinuation { k in
            provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                // the file is deleted when this handler returns, so it is decoded here and now
                let item = url.flatMap { u in autoreleasepool { encode(u) } }
                k.resume(returning: item.map { ["url": $0.url, "name": name, "w": $0.w, "h": $0.h] })
            }
        }
    }

    private static func encode(_ url: URL) -> (url: String, w: Int, h: Int)? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] else { return nil }
        let pw = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
        let ph = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
        let long = min(6048, max(pw, ph, 1))
        // the "thumbnail" call at full size is ImageIO's way to decode with the EXIF orientation applied
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: long,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        guard CGImageDestinationFinalize(dest), let path = try? LocalServer.shared.publish(out as Data, ext: "jpg") else { return nil }
        return (path, cg.width, cg.height)
    }
}

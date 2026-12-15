import Accelerate
import CoreGraphics
import CoreVideo
import Foundation

/// Merges a short handheld burst of low-light frames into one cleaner picture, in the spirit of the Camera app's
/// Night mode (much simpler): noise falls with √N as frames are averaged.
///
/// Alignment: the hand drifts a little between frames, so each frame is matched to the first by a global
/// translation, found coarse-to-fine on luminance (1/8 size over ±96 px, then 1/4, then full size on a central
/// window). Merge: a per-pixel weight 1 / (1 + (d/k)²), where d is the luminance difference from the reference and
/// k scales with the measured noise, so static detail averages while anything that moved (people, cars, leaves)
/// keeps the reference frame instead of ghosting. Unlike `Stacker` (stars on black), this works on any scene.
final class NightStacker {
    let target: Int
    private(set) var accepted = 0
    private(set) var w = 0, h = 0

    private var accR: Plane?, accG: Plane?, accB: Plane?, weight: Plane?
    private var refL: Plane?, refL4: Plane?, refL8: Plane?
    private var curL: Plane?, curL4: Plane?, curL8: Plane?
    private var row: Plane?

    /// A raw float buffer (frames are ~2.8 M pixels; arrays plus closures would only add copies and noise).
    final class Plane {
        let count: Int
        let p: UnsafeMutablePointer<Float>
        init(_ n: Int) { count = n; p = .allocate(capacity: n); p.initialize(repeating: 0, count: n) }
        deinit { p.deallocate() }
    }

    init(target: Int) { self.target = target }

    /// Adds one BGRA frame. Returns false if it was skipped (wrong size or too different to align).
    @discardableResult
    func add(_ pb: CVPixelBuffer) -> Bool {
        guard CVPixelBufferGetPixelFormatType(pb) == kCVPixelFormatType_32BGRA else { return false }
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard let raw = CVPixelBufferGetBaseAddress(pb) else { return false }
        let base = raw.assumingMemoryBound(to: UInt8.self)
        let pw = CVPixelBufferGetWidth(pb), ph = CVPixelBufferGetHeight(pb), stride = CVPixelBufferGetBytesPerRow(pb)

        if accepted == 0 {
            guard pw >= 256, ph >= 256 else { return false }
            setup(pw, ph)
            luma(base, stride, into: refL!)
            pyramid(refL!, refL4!, refL8!)
            seed(base, stride)
            accepted = 1
            return true
        }
        guard pw == w, ph == h else { return false }
        luma(base, stride, into: curL!)
        pyramid(curL!, curL4!, curL8!)
        let (dx, dy, mad) = align()
        guard mad < 40 else { return false }            // a blurred or bumped frame: better left out
        merge(base, stride, dx: dx, dy: dy, k: max(6, 2.5 * mad))
        accepted += 1
        return true
    }

    private func setup(_ pw: Int, _ ph: Int) {
        w = pw; h = ph
        let n = w * h, n4 = (w / 4) * (h / 4), n8 = (w / 8) * (h / 8)
        accR = Plane(n); accG = Plane(n); accB = Plane(n); weight = Plane(n)
        refL = Plane(n); curL = Plane(n)
        refL4 = Plane(n4); curL4 = Plane(n4)
        refL8 = Plane(n8); curL8 = Plane(n8)
        row = Plane(w)
    }

    // MARK: luminance and pyramid

    private func luma(_ base: UnsafeMutablePointer<UInt8>, _ stride: Int, into out: Plane) {
        let o = out.p
        for y in 0..<h {
            let r = base + y * stride, dst = o + y * w
            for x in 0..<w {
                let p = r + x * 4
                dst[x] = 0.114 * Float(p[0]) + 0.587 * Float(p[1]) + 0.299 * Float(p[2])
            }
        }
    }

    /// Box-averaged 1/4 and 1/8 sizes.
    private func pyramid(_ full: Plane, _ q: Plane, _ e: Plane) {
        let w4 = w / 4, h4 = h / 4
        for y in 0..<h4 {
            for x in 0..<w4 {
                var s: Float = 0
                for j in 0..<4 { let r = full.p + (y * 4 + j) * w + x * 4; s += r[0] + r[1] + r[2] + r[3] }
                q.p[y * w4 + x] = s / 16
            }
        }
        let w8 = w4 / 2, h8 = h4 / 2
        for y in 0..<h8 {
            for x in 0..<w8 {
                let a = q.p + (y * 2) * w4 + x * 2, b = a + w4
                e.p[y * w8 + x] = (a[0] + a[1] + b[0] + b[1]) / 4
            }
        }
    }

    private func seed(_ base: UnsafeMutablePointer<UInt8>, _ stride: Int) {
        let r = accR!.p, g = accG!.p, b = accB!.p, wt = weight!.p
        for y in 0..<h {
            let src = base + y * stride, o = y * w
            for x in 0..<w {
                let p = src + x * 4
                b[o + x] = Float(p[0]); g[o + x] = Float(p[1]); r[o + x] = Float(p[2]); wt[o + x] = 1
            }
        }
    }

    // MARK: alignment

    /// Mean absolute luminance difference between ref(x, y) and cur(x + dx, y + dy) over a window that stays in bounds.
    private func sad(_ a: Plane, _ b: Plane, width: Int, dx: Int, dy: Int, x0: Int, x1: Int, y0: Int, y1: Int, step: Int) -> Float {
        let n = x1 - x0
        guard n > 0, y1 > y0 else { return .infinity }
        let tmp = row!.p
        var total: Float = 0, rows = 0
        var y = y0
        while y < y1 {
            vDSP_vsub(b.p + (y + dy) * width + x0 + dx, 1, a.p + y * width + x0, 1, tmp, 1, vDSP_Length(n))
            var s: Float = 0
            vDSP_svemg(tmp, 1, &s, vDSP_Length(n))
            total += s
            rows += 1
            y += step
        }
        return total / Float(rows * n)
    }

    /// Best integer shift (cur = ref shifted by dx, dy) and the residual mean difference there.
    private func align() -> (Int, Int, Float) {
        let w4 = w / 4, h4 = h / 4, w8 = w4 / 2, h8 = h4 / 2
        // 1/8 size, ±12 (±96 px at full size)
        let r8 = 12, m8 = r8 + 1
        var bx = 0, by = 0, best = Float.infinity
        for dy in -r8...r8 {
            for dx in -r8...r8 {
                let s = sad(refL8!, curL8!, width: w8, dx: dx, dy: dy, x0: m8, x1: w8 - m8, y0: m8, y1: h8 - m8, step: 1)
                if s < best { best = s; bx = dx; by = dy }
            }
        }
        // 1/4 size, ±2 round the doubled estimate
        let m4 = 2 * r8 + 4
        var cx = bx * 2, cy = by * 2
        best = .infinity
        for dy in (cy - 2)...(cy + 2) {
            for dx in (cx - 2)...(cx + 2) {
                let s = sad(refL4!, curL4!, width: w4, dx: dx, dy: dy, x0: m4, x1: w4 - m4, y0: m4, y1: h4 - m4, step: 1)
                if s < best { best = s; bx = dx; by = dy }
            }
        }
        // full size, ±3 round the estimate, on a central window (every other row)
        let m1 = 4 * m4 + 4
        let x0 = max(m1, w / 2 - 400), x1 = min(w - m1, w / 2 + 400)
        let y0 = max(m1, h / 2 - 500), y1 = min(h - m1, h / 2 + 500)
        cx = bx * 4; cy = by * 4
        best = .infinity
        for dy in (cy - 3)...(cy + 3) {
            for dx in (cx - 3)...(cx + 3) {
                let s = sad(refL!, curL!, width: w, dx: dx, dy: dy, x0: x0, x1: x1, y0: y0, y1: y1, step: 2)
                if s < best { best = s; bx = dx; by = dy }
            }
        }
        return (bx, by, best)
    }

    // MARK: merge

    private func merge(_ base: UnsafeMutablePointer<UInt8>, _ stride: Int, dx: Int, dy: Int, k: Float) {
        let r = accR!.p, g = accG!.p, b = accB!.p, wt = weight!.p, ref = refL!.p, cur = curL!.p
        let inv = 1 / k
        let xa = max(0, -dx), xb = min(w, w - dx), ya = max(0, -dy), yb = min(h, h - dy)
        guard xb > xa, yb > ya else { return }
        for y in ya..<yb {
            let sy = y + dy
            let src = base + sy * stride, o = y * w, so = sy * w
            for x in xa..<xb {
                let sx = x + dx
                let d = (ref[o + x] - cur[so + sx]) * inv
                let f = 1 / (1 + d * d)
                let p = src + sx * 4
                b[o + x] += f * Float(p[0]); g[o + x] += f * Float(p[1]); r[o + x] += f * Float(p[2])
                wt[o + x] += f
            }
        }
    }

    // MARK: output

    /// The merged picture (8-bit, in the frames' own colour space).
    func image(colorSpace: CGColorSpace) -> CGImage? {
        guard accepted > 0, let r = accR?.p, let g = accG?.p, let b = accB?.p, let wt = weight?.p else { return nil }
        let n = w * h
        var out = [UInt8](repeating: 255, count: n * 4)
        out.withUnsafeMutableBufferPointer { o in
            for i in 0..<n {
                let inv = 1 / max(wt[i], 1e-6)
                o[i * 4] = UInt8(min(max(r[i] * inv + 0.5, 0), 255))
                o[i * 4 + 1] = UInt8(min(max(g[i] * inv + 0.5, 0), 255))
                o[i * 4 + 2] = UInt8(min(max(b[i] * inv + 0.5, 0), 255))
            }
        }
        guard let provider = CGDataProvider(data: Data(out) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: colorSpace,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider,
                       decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}

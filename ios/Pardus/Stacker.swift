import Accelerate
import CoreGraphics
import CoreVideo
import Foundation
import simd

/// Stacks many short exposures of the night sky into one clean image.
///
/// Each frame: subtract the master dark (hot pixels and amp glow, measured with the lens covered), find the
/// brightest stars, work out how far the sky has drifted since the first frame by matching star positions,
/// and add the frame into the accumulator shifted back into line. Noise falls with √N while stars add up.
/// Translation-only alignment: fine for the 1–5 minute stacks the iPhone's 1 s limit allows (field rotation is
/// under ~1° there). Frames with too few matched stars (cloud, a passing plane, a bumped tripod) are skipped.
final class Stacker {
    let w: Int, h: Int
    private(set) var frames = 0, skipped = 0, darkFrames = 0
    private var acc: [Float]          // planar RGB, 3·w·h
    private var dark: [Float]?        // planar RGB mean dark
    private var darkAcc: [Float]?
    private var refStars: [SIMD2<Float>] = []
    private var shiftMin = SIMD2<Int>(0, 0), shiftMax = SIMD2<Int>(0, 0)
    private var scratch: [Float]

    init(width: Int, height: Int) {
        w = width; h = height
        acc = [Float](repeating: 0, count: 3 * width * height)
        scratch = [Float](repeating: 0, count: 3 * width * height)
    }

    /// Clears the stacked light frames but keeps the measured dark, for a new stack with the same settings.
    func reset() {
        vDSP.fill(&acc, with: 0)
        frames = 0; skipped = 0; refStars = []
        shiftMin = SIMD2(0, 0); shiftMax = SIMD2(0, 0)
    }

    // MARK: input

    /// BGRA pixel buffer → planar float RGB in `scratch` (0…255).
    private func load(_ pb: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard CVPixelBufferGetWidth(pb) == w, CVPixelBufferGetHeight(pb) == h,
              let base = CVPixelBufferGetBaseAddress(pb)?.assumingMemoryBound(to: UInt8.self) else { return false }
        let stride = CVPixelBufferGetBytesPerRow(pb), plane = w * h
        scratch.withUnsafeMutableBufferPointer { s in
            for y in 0..<h {
                let row = base + y * stride, o = y * w
                for x in 0..<w {
                    let p = row + x * 4
                    s[o + x] = Float(p[2]); s[plane + o + x] = Float(p[1]); s[2 * plane + o + x] = Float(p[0])
                }
            }
        }
        return true
    }

    func addDark(_ pb: CVPixelBuffer) {
        guard load(pb) else { return }
        var sum = darkAcc ?? [Float](repeating: 0, count: 3 * w * h)
        sum.withUnsafeMutableBufferPointer { s in
            scratch.withUnsafeBufferPointer { f in vDSP_vadd(s.baseAddress!, 1, f.baseAddress!, 1, s.baseAddress!, 1, vDSP_Length(s.count)) }
        }
        darkAcc = sum
        darkFrames += 1
        dark = vDSP.multiply(1 / Float(darkFrames), sum)
    }

    /// Adds one light frame. Returns false if it was skipped (could not be aligned).
    @discardableResult
    func add(_ pb: CVPixelBuffer) -> Bool {
        guard load(pb) else { return false }
        if let dark {
            scratch.withUnsafeMutableBufferPointer { s in
                dark.withUnsafeBufferPointer { d in vDSP_vsub(d.baseAddress!, 1, s.baseAddress!, 1, s.baseAddress!, 1, vDSP_Length(s.count)) }  // s = s − d
            }
        }
        let stars = findStars()
        var shift = SIMD2<Int>(0, 0)
        if frames == 0 {
            refStars = stars
        } else {
            guard let s = match(stars) else { skipped += 1; return false }
            shift = s
        }
        accumulate(shift: shift)
        shiftMin = SIMD2(min(shiftMin.x, shift.x), min(shiftMin.y, shift.y))
        shiftMax = SIMD2(max(shiftMax.x, shift.x), max(shiftMax.y, shift.y))
        frames += 1
        return true
    }

    // MARK: alignment

    /// Star centroids (full-resolution pixels) from a 4× downsampled luminance image.
    private func findStars(limit: Int = 40) -> [SIMD2<Float>] {
        let f = 4, sw = w / f, sh = h / f, plane = w * h
        var lum = [Float](repeating: 0, count: sw * sh)
        scratch.withUnsafeBufferPointer { s in
            for y in 0..<sh { for x in 0..<sw {
                var v: Float = 0
                for j in 0..<f { let o = (y * f + j) * w + x * f
                    for i in 0..<f { v += s[o + i] + s[plane + o + i] + s[2 * plane + o + i] } }
                lum[y * sw + x] = v
            } }
        }
        let mean = vDSP.mean(lum)
        let sd = sqrt(max(vDSP.meanSquare(lum) - mean * mean, 1e-6))
        let thr = mean + 6 * sd
        var peaks: [(Float, Int, Int)] = []
        for y in 2..<(sh - 2) { for x in 2..<(sw - 2) {
            let v = lum[y * sw + x]; guard v > thr else { continue }
            var isMax = true
            for j in -1...1 { for i in -1...1 where (i != 0 || j != 0) && lum[(y + j) * sw + x + i] > v { isMax = false } }
            if isMax { peaks.append((v, x, y)) }
        } }
        peaks.sort { $0.0 > $1.0 }
        return peaks.prefix(limit).map { p in
            let x = p.1, y = p.2
            var sx: Float = 0, sy: Float = 0, sv: Float = 0
            for j in -2...2 { for i in -2...2 {
                let v = max(0, lum[(y + j) * sw + x + i] - mean); sx += v * Float(x + i); sy += v * Float(y + j); sv += v
            } }
            return SIMD2((sx / sv + 0.5) * Float(f), (sy / sv + 0.5) * Float(f))
        }
    }

    /// Integer shift that maps this frame's stars onto the reference stars, by voting over all pair offsets.
    private func match(_ stars: [SIMD2<Float>]) -> SIMD2<Int>? {
        let ref = refStars.prefix(25), cur = stars.prefix(25)
        guard ref.count >= 4, cur.count >= 4 else { return nil }
        var votes: [SIMD2<Int>: Int] = [:]
        for r in ref { for c in cur { let d = r - c; votes[SIMD2(Int((d.x / 6).rounded()), Int((d.y / 6).rounded())), default: 0] += 1 } }
        guard let top = votes.max(by: { $0.value < $1.value }), top.value >= 4 else { return nil }
        let bin = top.key
        let guess = SIMD2(Float(bin.x * 6), Float(bin.y * 6))
        var sum = SIMD2<Float>(0, 0), k: Float = 0
        for r in ref { for c in cur { let d = r - c; if simd_length(d - guess) < 9 { sum += d; k += 1 } } }
        let s = sum / max(k, 1)
        return SIMD2(Int(s.x.rounded()), Int(s.y.rounded()))
    }

    private func accumulate(shift: SIMD2<Int>) {
        let plane = w * h, dx = shift.x, dy = shift.y
        let x0 = max(0, -dx), x1 = min(w, w - dx), y0 = max(0, -dy), y1 = min(h, h - dy)
        guard x1 > x0, y1 > y0 else { return }
        let n = vDSP_Length(x1 - x0)
        acc.withUnsafeMutableBufferPointer { a in
            scratch.withUnsafeBufferPointer { s in
                for c in 0..<3 { for y in y0..<y1 {
                    let src = s.baseAddress! + c * plane + y * w + x0
                    let dst = a.baseAddress! + c * plane + (y + dy) * w + x0 + dx
                    vDSP_vadd(src, 1, dst, 1, dst, 1, n)
                } }
            }
        }
    }

    // MARK: output

    /// The stack so far, background-subtracted and stretched for display. `scale` < 1 gives a quick preview.
    func image(scale: Int = 1) -> CGImage? {
        guard frames > 0 else { return nil }
        // only the area every frame covered
        let cx0 = shiftMax.x, cy0 = shiftMax.y, cx1 = w + shiftMin.x, cy1 = h + shiftMin.y
        let cw = (cx1 - cx0) / scale, ch = (cy1 - cy0) / scale
        guard cw > 8, ch > 8 else { return nil }
        let plane = w * h, inv = 1 / Float(frames)
        var out = [UInt8](repeating: 255, count: cw * ch * 4)
        var lo = [Float](repeating: 0, count: 3), hi = [Float](repeating: 1, count: 3)
        for c in 0..<3 {
            var sample: [Float] = []; sample.reserveCapacity(20000)
            let step = max(1, (cw * ch) / 20000)
            var i = 0
            while i < cw * ch { let x = cx0 + (i % cw) * scale, y = cy0 + (i / cw) * scale; sample.append(acc[c * plane + y * w + x] * inv); i += step }
            sample.sort()
            lo[c] = sample[sample.count / 2]                                        // sky background
            hi[c] = max(sample[min(sample.count - 1, Int(Float(sample.count) * 0.9995))] - lo[c], 1)
        }
        let k: Float = 40, norm = asinh(k)
        for y in 0..<ch { for x in 0..<cw {
            let sx = cx0 + x * scale, sy = cy0 + y * scale, o = (y * cw + x) * 4
            for c in 0..<3 {
                let v = max(0, (acc[c * plane + sy * w + sx] * inv - lo[c]) / hi[c])
                out[o + c] = UInt8(max(0, min(255, asinh(k * v) / norm * 255)))
            }
        } }
        let cs = CGColorSpaceCreateDeviceRGB()
        guard let provider = CGDataProvider(data: Data(out) as CFData) else { return nil }
        return CGImage(width: cw, height: ch, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: cw * 4, space: cs,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider,
                       decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}

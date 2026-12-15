# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Stack

Delegated: a no-build web app (plain HTML/CSS/ES modules) with a WebGL2 film engine, served from the laptop over Tailscale (`tailscale serve` → 127.0.0.1:8775) and used on an iPhone 15. A native SwiftUI/AVFoundation shell follows (built free on GitHub Actions, installed with SideStore) and reuses the same engine and the same interface layout. No paid services: the owner's requirement is that it costs nothing.

## Users

The owner, on their own iPhone 15. They are new to photography: the app has to teach as it goes, with plain-language labels and good defaults, while still exposing the real controls (ISO, shutter, EV, white balance, focus) for when they want them. It may be shared more widely later, so first-run and labels should hold up for a stranger.

## Product Purpose

A camera that takes the best photo the iPhone 15 can produce and then develops it as a real film stock would: not a colour filter, but a physical simulation of exposure, film layers, development, grain, halation and printing or projection. Super 8 / 8mm is the headline look; Kodachrome, Ektachrome, Vision3, Portra, Velvia, CineStill and black-and-white stocks are also offered. A dedicated night-sky mode photographs the Moon and stars/the Milky Way as accurately as the hardware allows.

Success: photos that someone who shot real Super 8 or slide film would recognise, and night-sky shots that beat the stock Camera app.

## Positioning

The look is computed, not painted: each stock's datasheet (spectral sensitivity, characteristic curves, dye spectra, RMS granularity, MTF, halation) drives a spectral model, and the film frame's real size sets how large grain and halation appear. Changing the format from 135 to Super 8 changes grain and softness because the frame is 6× smaller, exactly as on film.

## Operating Context

- Shooting in the moment, one-handed, outdoors in sun or at night; the viewfinder is the primary screen.
- A darkroom flow for re-developing photos already in the library on a different stock.
- Night sessions on a tripod for Moon and stars: dark-adapted eyes (dim, red-safe UI), long waits while frames stack.
- The web version works only while the laptop and Tailscale are reachable; the native version is fully on-device.

## Capabilities and Constraints

- iPhone 15 (base): 48 MP main sensor (26 mm, f/1.6), 12 MP ultrawide, 2× crop. Third-party apps get 48/24/12 MP processed HEIF; RAW (DNG) only at 12 MP; no ProRAW, no Apple Log; shutter tops out near 1 s; manual ISO/shutter only without Apple's multi-frame fusion.
- Web version: live preview from video, full-resolution stills via the system camera/import; no manual exposure, no RAW, no long exposures. Night-sky stacking and manual controls arrive with the native app.
- Terminology to use consistently: stock (the film), format (frame size: Super 8, 16mm, 35mm, medium format), develop, push/pull, halation, grain, latitude.
- Undecided: video recording (Super 8 motion) is not in scope yet.

## Brand Commitments

- Name: **Pardus** (the leopard's species name; a black panther is a melanistic leopard).
- Idea: a black panther's rosettes are still there, hidden in the dark coat, revealed only when light rakes across it, like film's latent image that exists before it is developed. Halation is film's own eyeshine.
- Logo (2026-12-15 redesign): an anatomically correct leopard silhouette (CC0, PhyloPic, Margot Michaud) on black, with the "PARDUS" wordmark set in Jost. It is minimalist, with no eye or rosette ornament. The bar is a polished first-party app from a Fortune 500 company.
- Logo (superseded): black rounded camera tile with ghost rosettes revealed by a sweep of light; the lens is an amber panther eye.
- Owner wants it polished and professional, explicitly not corny, not "vibe-coded", not generic retro.
- Owner's own reference: their OrBit app's ASCII-character art style and its intro (a film that plays, the wordmark settles, the tagline types in, a `( launch )` capsule with a bit circling its edge). Pardus gets an intro in that spirit, made its own. Update 2026-12-15: the owner dropped the ASCII theme ("scratch the ascii theme") and asked for a cool loading screen and a better logo; the intro and coats are now drawn as vector shapes, and the mark is a panther eye built as a camera aperture.

## Evidence on Hand

- Datasheet-derived stock data and sources in `app/engine/stocks.js`; research notes from Kodak/filmkorn/SMPTE sources.
- No sample photos from the owner yet; test images in `tools/samples/` are Wikimedia Commons featured pictures for local testing only and must not ship.
- No testimonials, users or press exist; none may be invented.

## Product Principles

1. Physics first: every look is a consequence of a stock's measured properties, never a hand-tuned filter.
2. Teach while shooting: every control says what it does in plain words and shows its effect live.
3. The shot comes first: the viewfinder is never covered; controls stay reachable one-handed.
4. Honest limits: when the phone can't do something (a 30-second exposure), say so and show what it does instead (stacking).
5. Free and private: no accounts, no uploads, no cost.

## Accessibility & Inclusion

Large touch targets for outdoor and gloved use; respect Reduce Motion (the intro is skippable and replaced by a still); night mode keeps luminance low without dropping text contrast below legibility.

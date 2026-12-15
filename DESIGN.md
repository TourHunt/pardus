---
name: Pardus
description: An iPhone camera that develops every photo on a real film stock. A camera-first, near-black interface with one warm accent.
colors:
  bg: "#000000"
  s1: "#0f0f10"
  s2: "#1a1a1c"
  s3: "#262628"
  s4: "#333336"
  line: "rgba(255, 255, 255, .09)"
  ink: "#f5f3ef"
  ink-2: "rgba(245, 243, 239, .64)"
  ink-3: "rgba(245, 243, 239, .40)"
  ink-4: "rgba(245, 243, 239, .18)"
  amber: "#f2a23a"
  amber-ink: "#1a1206"
  red: "#ff5a4f"
  glass: "rgba(18, 18, 18, .55)"
typography:
  ui:
    fontFamily: "-apple-system, SF Pro Text, system-ui, sans-serif"
  display:
    fontFamily: "-apple-system, SF Pro Display, system-ui, sans-serif"
  wordmark:
    fontFamily: "Jost, sans-serif"
motion:
  ease: "cubic-bezier(.23, 1, .32, 1)"
  ease-io: "cubic-bezier(.65, 0, .35, 1)"
  sheet: "cubic-bezier(.32, .72, 0, 1)"
---

# Pardus design system

Source of truth: `app/app.css` and `app/index.html`. This file records what shipped in the 2026-12-15 redesign. It replaces the earlier "Latent Coat" eye-and-rosette system and the ASCII theme before that. Neither comes back.

## North star

**A first-party camera, quietly.** Pardus should feel like the camera Apple would ship if it shot film. The viewfinder is the largest thing on screen. The chrome is black, system-typed and sparse. One warm accent, amber, means "this one" or "do this". Brand appears in exactly two places: the launch screen and the icon.

## Brand

- **Mark:** a leopard silhouette, in profile and walking. The source is CC0 PhyloPic 9f33e613 by Margot Michaud, inlined as a path in `app/brand/panther.js`, so it is anatomically real and not hand-drawn. On icons it sits in ink on black. There is no eye, rosette or aperture ornament.
- **Wordmark:** "PARDUS" in Jost, wide-tracked caps. Jost is self-hosted in `app/fonts/jost-latin.woff2` (OFL). It sets only the wordmark, never UI text.
- **Launch:** the panther and the wordmark settle in on black.
  - First run continues to a short welcome. Later launches go straight to the camera.
  - Reduced Motion shows a still.
- **Developing:** a frame that is still developing shows a latent image (`app/brand/latent.js`): a grain field the photo resolves out of, with a thin progress bar. The thumbnail ring shows the same progress.

## Colour

- Surfaces step up from true black: `bg` for the camera, `s1` for screens, `s2` for sheets and grouped cells, `s3`/`s4` for raised and pressed controls. Hairlines use `line`.
- Ink is a warm off-white at four strengths.
- **Amber is the only hue**, used for:
  - the selected mode, the film-mode shutter, the selected stock and sliders that are filled from their default
  - primary text actions such as Done
  - the active flash and night state
- Red is used only for destructive actions in action sheets.
- Film pixels always sit on pure black, so letterboxing reads as unexposed film.

## Type

- UI uses SF (system), at 17px body. Large titles use SF Display at 34/700.
- Numbers use tabular figures (`.num`).
- Inputs are 16px or larger, so iOS never zooms.

## Layout and the Dynamic Island

Native pushes the real safe areas as `--sat/--sab/--sal/--sar` and fires `pardus-insets`. CSS falls back to `env()`. The camera top bar sits *beside* the island, vertically centred on it:

```
rowTop = top >= 44 ? round(top/2 - 18) : 8
```

There are two buttons on each side:
- left: flash, night mode
- right: exposure, settings

The viewfinder starts below the island row. Its height fits its aspect (3:4 for photo, the format's frame for film), and it is biased toward the top of the space left above the control panel.

## Camera

- **Modes:** Photo · Film · Night sky, on a swipeable strip directly under the picture (the viewfinder takes swipes too). The Darkroom is not a mode: it is where your photos live, opened from the thumbnail.
- **Top row:** sits just under the Dynamic Island (not beside it). Flash and night mode left, the aspect capsule in the middle, exposure and settings right. The exposure button shows the value once it isn't 0.
- **Panel:** the mode names sit right under a full-width 4:3 picture and the shutter row under them; spare height goes below the shutter. Film adds its stock row above the names, so the shutter never moves.
- **Photo:** the best plain camera.
  - Native (`camera: 2`): one persistent AVCaptureSession (`ios/Pardus/CameraEngine.swift`). Its preview layer sits *behind* a transparent web view, at the rect the page sends with `cam.layout`. Shots come from that running session, so the preview never freezes. The full contract is in `app/camera.js` and the Swift files.
  - Safari falls back to getUserMedia (`WebCamera` in `app/camera.js`).
  - It saves straight to Photos.
- **Aspect:** the "4:3" capsule in the top row; each tap steps 4:3 → 16:9 → 1:1. 1:1 is centred in the 3:4 box. 16:9 runs full width from below the island and overlaps the panel (`.cam.tall`, `--overlap`), and the panel goes to a gradient. Native crops in Swift (3:4, 1:1 or 9:16).
- **Zoom, like the Camera app:** lens chips (.5 / 1 / 2, plus 3 on Pro models). The active chip reads the exact value ("1.5×"). Pinch anywhere on the viewfinder. Long-press or drag on the chips to open the zoom wheel, an arc on a log scale. Crossing a lens gives a haptic tick.
- **Focus and exposure:** tap to focus (yellow box with a sun). Dragging vertically after a tap sets EV. Long press (600ms) gives AE/AF Lock with a badge.
- **Composition settings:** aspect, rule-of-thirds grid, level. The level line comes from `devicemotion`, shows only within 20° of level, and turns amber with a haptic within 1°.
- **Capture feedback:** a shot never blocks the shutter. The thumbnail shows a ring until its image is decoded, then crossfades. A "Developing" pill counts film renders still in progress.
- **Film:** a live film preview.
  - A stock pill opens the Film sheet.
  - A small glass chip on the viewfinder reads, for example, "ISO 40 · Slide film / Made for indoor light".
- **Night mode** (the small moon, top-left) stacks frames for low light. **Night sky** is a separate mode, for the Moon and stars.
- **Shutter:** white, and amber in film mode. The roll thumbnail sits left and the flip button right. Haptics run through the native bridge.

## Sheets, screens and viewer

- **Sheets** use a detent, a grab handle and a drag to dismiss. The viewfinder lifts and scales above a half sheet.
- **Film sheet:** each stock row shows an example photo rendered on that stock, with a "Your view" toggle for the live feed. It also shows a two-line description.
- **Screens** (Darkroom, Sky) slide in from the right, with a large title and an edge swipe back.
- **Viewer:** full bleed. Swipe to page and swipe down to close. The footer has Share, Save to Photos and Delete, and destructive actions confirm in an action sheet.

## Darkroom

- **The Darkroom works with no shots taken.** "Add from iPhone" uses the system photo picker in the app and a file input in Safari. It appears in the Photos empty state, the "+" menu and the photo chooser.
- **Projects** group photos under one shared look (film plus colour and light), applied to all of them in one step. Individual photos can still diverge.
  - New Project: an iOS alert asks for the name, then the full-screen chooser opens. Its first row is "From iPhone", then a numbered, ordered selection of Pardus photos.
  - Photos added to a project take on its look.
- **Photos** is a grid. Select mode adds a toolbar with these actions: Project, Paste, Post, Export, Delete.
- **Presets:** "Save as Preset" in the editor's ⋯ menu. Presets appear as chips in the Film tool and are stored in localStorage `pardus.presets`.
- **Film strength:** a 0–100 slider in the Film tool that mixes the film render with the developed original.
- **Color grading:** Lightroom-style zones (Shadows, Midtones, Highlights, Global), each with a hue/saturation wheel and luminance, plus Blending and Balance. The shader works in Oklab.
- **Editor**, modelled on Lightroom:
  - Tools: Film · Light · Color · Effects · Detail · Crop.
  - Film is a strip of real stock renders.
  - Light has Auto, a tone curve with a histogram, and sliders.
  - Color has white balance and an HSL mixer.
  - Crop has aspect presets, a film-frame preset, straighten, rotate and flip.
  - Sliders follow relative drag, and a double-tap resets one.
  - Hold the image to compare against the original.
  - Undo and redo. The overflow menu has Copy, Paste, Save and Reset.
- The engine (`app/engine/develop.js`) is WebGL2. A tiled full render matches the preview exactly.

## Studio (carousel posts, after Scrl)

- Open it from the Studio card in Darkroom › Projects, or with "Post" on a selection or project. `app/studio.js` is loaded lazily, and posts live in the IndexedDB `posts` store (v3).
- **Formats:** 1:1, 4:5 (default), 3:4, 9:16, 16:9, up to 10 slides at 1080 px wide.
- **Slides:** one horizontally scrolling row with dashed seams.
- **Layouts:** per-slide layouts (Single, Halves, Grid…) and spanning layouts (Panorama, Wide, Bridge…), so one photo or frame runs continuously across seams.
- **Placing photos:** photos pan and zoom inside frames, and frames can be swapped. Floating photos and text move, scale and rotate, with seam and centre snap guides and a haptic.
- **Style:** background, border, spacing and corners.
- **Output:** Preview is a full-screen snapping carousel. Export saves the slides to Photos, shares them, or saves one strip image. Darkroom edits are included.

## Corners

Rounded rectangles use continuous (superellipse) corners like iOS: `icons/squircle.svg` nine-sliced with `-webkit-mask-box-image`, the mask's corner running 1.53 × the radius. Circles and capsules keep circular ends. The native preview uses `cornerCurve = .continuous`.

## Interaction rules

- Press feedback is `:active` scale (0.92–0.97) at 100–160ms with `--ease`.
- Hover lives only under `(hover:hover) and (pointer:fine)`.
- Hit targets are 44pt or larger. 36px visual buttons extend their target with `::before`.
- Reduced Motion removes travel and keeps fades.
- No tap highlight. `overscroll-behavior: none` on the root, `contain` in scrollers.
- Page zoom is off in the native app only, because pinch belongs to the camera. Safari keeps it, and the viewfinder cancels `gesturestart` itself.
- Horizontal controls (sliders) commit only once a drag is clearly sideways; a vertical swipe scrolls the panel.
- Photos: tap the editor's photo to hide the tools, double-tap to zoom, and hold to see the original. In the viewer, swipe to page and swipe down to close.

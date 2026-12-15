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

- **Modes:** Darkroom · Photo · Film · Sky. They sit on a swipeable carousel under the control row, and the viewfinder also takes swipes.
- **Photo:** the best plain camera.
  - Native uses the triple or dual-wide virtual device, with real zoom (.5/1/2), exposure bias and flash.
  - It saves straight to Photos.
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

- **Projects** group photos under one shared look (film plus colour and light), applied to all of them in one step. Individual photos can still diverge.
- **All Photos** is a grid. Select mode adds a toolbar with these actions: Apply look, Add to project, Paste edits, Export, Delete.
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

## Interaction rules

- Press feedback is `:active` scale (0.92–0.97) at 100–160ms with `--ease`.
- Hover lives only under `(hover:hover) and (pointer:fine)`.
- Hit targets are 44pt or larger. 36px visual buttons extend their target with `::before`.
- Reduced Motion removes travel and keeps fades.
- No tap highlight. `overscroll-behavior: none` on the root, `contain` in scrollers.
- Zoom is never disabled.

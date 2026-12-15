---
name: Pardus
description: An iPhone camera that develops every photo on a real film stock; panther-coat dark, one amber eye.
colors:
  coat-0: "#090807"
  coat-1: "#12100e"
  coat-2: "#1b1815"
  coat-3: "#26221e"
  ink: "#f4efe8"
  ink-2: "rgba(244, 239, 232, .66)"
  ink-3: "rgba(244, 239, 232, .56)"
  hair: "rgba(255, 238, 214, .10)"
  hair-2: "rgba(255, 238, 214, .18)"
  amber: "#f2a23a"
  amber-ink: "#1a0f02"
  amber-soft: "rgba(242, 162, 58, .16)"
typography:
  wordmark:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontWeight: 800
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "1.6471rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "1.2941rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  nav-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.35
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.9412rem"
    fontWeight: 600
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.7647rem"
    fontWeight: 400
    lineHeight: 1.35
  group-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.7647rem"
    fontWeight: 600
    letterSpacing: "0.06em"
  mode-word:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    letterSpacing: "0.06em"
  chip-label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  hint:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.3
  mono-value:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.8824rem"
    fontWeight: 400
    letterSpacing: "-0.01em"
    fontFeature: "\"tnum\""
  gate-meta:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "0.02em"
rounded:
  thumb: "8px"
  inset: "10px"
  tile: "12px"
  card: "14px"
  pill: "18px"
  sheet: "22px"
  round: "50%"
spacing:
  hairline: "2px"
  tight: "4px"
  sm: "8px"
  gutter: "12px"
  md: "16px"
  lg: "20px"
  xl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.amber}"
    textColor: "{colors.amber-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.card}"
    height: "50px"
    width: "100%"
  button-secondary:
    backgroundColor: "{colors.coat-2}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.card}"
    height: "50px"
    width: "100%"
  text-button:
    textColor: "{colors.amber}"
    height: "44px"
    padding: "0 4px"
  shutter:
    backgroundColor: "{colors.ink}"
    rounded: "{rounded.round}"
    size: "78px"
  shutter-busy:
    backgroundColor: "{colors.amber}"
  icon-button:
    textColor: "{colors.ink}"
    rounded: "22px"
    size: "44px"
  icon-button-pressed:
    textColor: "{colors.amber}"
  stock-pill:
    backgroundColor: "{colors.coat-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "7px 14px 7px 12px"
    height: "36px"
  chip:
    backgroundColor: "{colors.coat-2}"
    textColor: "{colors.ink}"
    typography: "{typography.chip-label}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "36px"
  chip-active:
    backgroundColor: "{colors.amber-soft}"
    textColor: "{colors.amber}"
  mode-word:
    textColor: "{colors.ink-3}"
    typography: "{typography.mode-word}"
    padding: "0 14px"
    height: "44px"
  mode-word-current:
    textColor: "{colors.amber}"
  segmented:
    backgroundColor: "{colors.coat-0}"
    rounded: "{rounded.inset}"
    padding: "2px"
  segmented-option:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.thumb}"
    height: "40px"
    padding: "0 12px"
  segmented-option-selected:
    backgroundColor: "{colors.coat-3}"
    textColor: "{colors.ink}"
  sheet:
    backgroundColor: "{colors.coat-1}"
    rounded: "{rounded.sheet}"
  settings-card:
    backgroundColor: "{colors.coat-2}"
    rounded: "{rounded.card}"
    padding: "14px 16px"
  stock-row:
    backgroundColor: "{colors.coat-2}"
    textColor: "{colors.ink}"
    padding: "10px 14px 10px 10px"
    height: "84px"
  stock-row-pressed:
    backgroundColor: "{colors.coat-3}"
  back-link:
    textColor: "{colors.amber}"
    typography: "{typography.body}"
    height: "44px"
  toast:
    backgroundColor: "{colors.coat-3}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "10px 16px"
  gate:
    backgroundColor: "#000000"
    rounded: "{rounded.card}"
---

# Design System: Pardus

## Overview

**Creative North Star: "The Latent Coat"**

A black panther's rosettes are always there, hidden in the dark coat, and only show where light rakes across it. Film works the same way: the image is in the emulsion before anyone develops it. Pardus is built on that one idea. The ground is the coat, a warm near-black that never goes cold or blue. The ghost rosettes are black shapes on black fur, invisible until light passes over them: the raking sweep in the intro, the light under the exposure dial's index, the slow light across the empty Darkroom. The one colour is the panther's eye. Amber is the iris in the mark, the current selection and the primary action, and nothing else is tinted.

Everything that is not an identity moment is plain native iOS: SF type, sheets with grab handles, segmented controls, edge-swipe back, 44pt targets. The lit coat is kept for the intro, the dial and empty states, and the amber safelight for the photo while it develops. Neither appears on a working control. (The earlier ASCII-character medium was dropped at the owner's request on 2026-12-15.) The viewfinder is the loudest thing on screen, and the chrome around it stays quiet and dark so the film's colour is judged against neutral warmth.

Rejected outright: the skeuomorphic retro camera (leatherette, chrome dials, fake film-can art), a filter grid of identical sample photos, generic "vintage" styling, and anything corny or vibe-coded.

**Key Characteristics:**
- Warm near-black coat surfaces in four steps; no pure greys, no blue-blacks.
- One tint, panther-eye amber, for the lens, the current selection and primary actions only.
- SF system UI for everything readable, mono for numbers, Bricolage Grotesque 800 only for the wordmark.
- Ghost rosettes, black on black, revealed by light, for identity moments only.
- Native iOS shapes and gestures; camera chrome fixed like the system Camera app, reading surfaces follow Dynamic Type.
- Plain words first, the real term after in grey.

## Colors

A panther's coat and its eye: four warm near-blacks, a warm off-white ink at three strengths, and a single amber.

### Primary
- **Panther-Eye Amber** (#f2a23a): the only tint. It marks the lens of the mark, the current choice (mode word, pressed zoom, selected stock check, open chip, range fill, dial needle, selected Darkroom strip frame), the primary action (`Choose a photo`, `Save`, `Turn on camera`), navigation text actions (`Done`, `‹ Camera`, `Choose`), numeric setting readouts and the focus ring. It also fills the shutter while a frame is being taken.
- **Amber Ink** (#1a0f02): text on an amber fill. Never use white on amber.
- **Amber Glow** (amber at 16%): the wash behind an open or pressed chip, always paired with an amber border and amber text.

### Neutral
- **Coat 0, Night Coat** (#090807): the page, the full screens, the developing overlay at 96%, the segmented-control well, `theme-color` and the manifest background.
- **Coat 1, Sheet Coat** (#12100e): sheets (Film, Settings).
- **Coat 2, Raised Coat** (#1b1815): everything that sits on a surface: chips, the stock pill, the flip button, the roll thumbnail, settings cards, stock rows, Night sky cards, secondary buttons.
- **Coat 3, Pressed Coat** (#26221e): pressed states, the selected segment, the toast, the unfilled range track.
- **Ink** (#f4efe8): warm off-white for primary text, icons and the shutter ring.
- **Ink 2** (ink at 66%): secondary text: settings explanations, stock blurbs, hints, empty-state copy, unselected segments.
- **Ink 3** (ink at 56%): the quietest text: grey technical terms after a plain label, group titles, idle mode words, spec labels.
- **Hair** (warm white at 10%) and **Hair 2** (at 18%): 1px borders and dividers: the gate outline, pill border, stock-list gaps, roll border, sheet grab handle.

### Named Rules
**The One Eye Rule.** Amber is the only hue in the interface, and it means "this one" or "do this". If something is amber, a user can tap it or it is the current choice; decoration is never amber.

**The Warm Coat Rule.** Every dark surface is a coat step. Pure #000 appears only behind film pixels (the gate, thumbnails, Darkroom strip canvases) so letterboxing reads as unexposed film, not as UI.

## Typography

**UI font:** SF via the system stack (-apple-system, BlinkMacSystemFont, "SF Pro Text", then Segoe UI and system-ui as desktop fallbacks). It is what iOS users read all day, which keeps the camera feeling native.
**Numeric font:** ui-monospace / SF Mono with tabular figures, for every number a user compares: EV, multipliers, ISO and the gate readout, spec values on the Night sky screen, dial scale numbers.
**Wordmark font:** Bricolage Grotesque at 800, self-hosted (`app/fonts/bricolage-grotesque-latin.woff2`, preloaded, `font-display: swap`). It is used only to set "Pardus" on the intro canvas. It never sets UI text.

**Dynamic Type.** `html` takes `font: -apple-system-body` (17px fallback), so 1rem follows the iPhone's text-size setting. Reading surfaces (sheets, full screens, the viewer, toasts) are sized in rem and grow with it. Camera chrome (top bar, chips, hint line, mode words, dock, gate readout) is fixed px, like the system Camera app, so the viewfinder never gets squeezed. The rem values below are 17px-based: 0.7647rem is 13pt and 1.2941rem is 22pt.

### Hierarchy
- **Wordmark** (Bricolage Grotesque 800, up to 60px, tracking settling from 0.15em to -0.01em): "Pardus" in the intro only.
- **Headline** (700, 1.6471rem, 1.15, -0.01em): the Night sky screen's "Moon and stars".
- **Title** (700, 1.2941rem, 1.2, -0.01em): sheet titles ("Film", "Settings"). Empty-state headings use the same size at 600 with balanced wrapping.
- **Nav title** (600, 1rem, 1): centred title in a pushed screen's bar.
- **Body** (400, 1rem, 1.35): default text and the `Done` / back actions.
- **Label** (600, 0.9412rem): settings row names and stock names. Wide buttons use body size at 600.
- **Caption** (400, 0.7647rem, 1.3 to 1.35): explanations, blurbs and the grey real term beside a label.
- **Group title** (600, 0.7647rem, uppercase, 0.06em): "8MM AND CINE FILM" and the other stock groups.
- **Camera chrome:** mode words 600 13px uppercase 0.06em; chip labels 500 14px; hint line 13px/1.3; gate readout mono 500 12px, 0.02em, with a 1px shadow over a bottom gradient.
- **Mono value** (mono, 0.8824rem, tabular, amber): setting readouts such as `±0`, `1.0×` and `2 decades`.

### Named Rules
**The Plain Word First Rule.** Every control leads with what it does in plain words, followed by the real term in Ink 3: "Brightness · exposure, EV", "Frame size · format", "Glow · halation", "Development · push / pull". Teach the term; never lead with it.

**The Clean Overlay Rule.** The camera overlay carries no lab jargon. The gate readout says "ISO 40 · slide film" and "made for indoor light", not "3400K" or "E-6". Real terms live in Settings, in grey.

## Layout

A single portrait column for iPhone (`orientation: portrait`, `viewport-fit=cover`), with safe-area insets on every edge. There are no breakpoints. The only adaptation is to text size (Dynamic Type) and Reduce Motion.

- **Camera:** a five-row grid: top bar (44 / 1fr / 44 columns, 14px sides), the stage (1fr), the hint line (40px reserved), controls, and the dock (1fr / auto / 1fr, 28px sides). The gate is sized in JavaScript to the film frame's exact aspect (Super 8 is about 0.73 upright), contain-fit inside the stage with 12px margins.
- **Reserved rows:** the exposure dial's 54px row and the hint line are always reserved, so opening the dial or showing a hint never moves the viewfinder.
- **Film list:** a medium-detent sheet at 52% height. The scrim goes clear and the gate lifts (scaling down if needed) into the space above the sheet, still live. Tapping the grab handle or dragging up expands it to full height (screen minus the top inset and 28px). Dragging down drops it back to half, then dismisses.
- **Full screens** (Darkroom, Night sky, Your roll): a bar (52px min) / content / footer grid that pushes in from the right.
- **Rhythm:** 2px for hairline gaps in grouped lists and segmented wells, 4px tight, 8px between chips, 12px gutters and card spacing, 16px sheet and card padding, 20px Night sky sides, 28px dock sides and sheet top clearance. Roll grid: three columns, 3px gaps.
- **Line length:** explanatory paragraphs cap at 30ch in empty states and 60ch on the Night sky screen.

## Elevation & Depth

Mostly flat, with tonal layering. Depth comes from stepping up the coat (0 to 3) plus hairline borders. Real shadows are reserved for things that float over the camera.

**Shadow Vocabulary:**
- **Sheet lift** (`0 -12px 40px rgba(0,0,0,.5)`): sheets rising over the camera.
- **Toast float** (`0 8px 24px rgba(0,0,0,.45)`): the toast below the top bar.
- **Selected segment** (`0 1px 3px rgba(0,0,0,.4)`): the chosen segment in its well.
- **Range thumb** (`0 2px 6px rgba(0,0,0,.5)`): the slider knob.
- **Gate hairline** (`0 0 0 1px` Hair): the viewfinder's edge; a ring, not a shadow.
- **Readout scrim:** a bottom gradient to 65% black under the gate readout, with a `0 1px 1px` text shadow.
- **Frosted zoom pill:** Coat 0 at 55% with a 12px backdrop blur, the only blur in the system.

### Named Rules
**The Coat Step Rule.** To raise something, move it one coat step lighter. Add a shadow only when it physically floats over live content (sheet, toast).

## Shapes

Continuous iOS rounding, scaled to the object: 8px for thumbnails and segments, 10px for insets, images and the focus ring, 12px for the roll tile, 14px for cards, the gate, wide buttons, stock groups and toasts, 18px pills for chips and the stock pill, 22px for the sheet's top corners, full circles for the shutter, flip button and slider thumb. The 44px icon buttons are circles (22px radius). Grouped lists clip their rows to one 14px container with 2px Hair gaps between rows, as in iOS inset lists.

The mark is a squircle tile (corner 22.5% of its size) cut from the coat, with a circular amber lens and a small amber viewfinder dot. App icons are square and unrounded because iOS applies its own mask; only `preview-512.png` carries the rounded corner.

Icons are inline SVG symbols on a 24px grid: 1.7 stroke, round caps and joins, no fill, drawn in `currentColor`.

## Components

### Buttons
*Calm slabs; amber only when it is the action.*
- **Primary** (`.wide-btn.primary`): amber fill, amber-ink text, 600 weight, 50px min height, full width, 14px radius, optional leading icon at 8px gap. Pressed: scales to 0.985. Used for `Choose a photo`, `Save`, `Save or share` and `Turn on camera`.
- **Secondary** (`.wide-btn`): the same shape on Coat 2 with ink text: `Keep shooting`, `Hold to compare`, `Reset this film`, `Delete`. There is no red destructive style; Delete is secondary and appears only in the roll viewer.
- **Text button / Done / Back:** amber text, 600 weight (back at 400 with a chevron), 44px min height, no fill.
- **Disabled:** there is no disabled style. Controls that can't work are hidden (zoom pills when the browser has no zoom) or explained in the gate message.

### Shutter (signature)
*The one white thing.* A 78px ring (4px ink border) around a 62px ink disc. Pressed: the disc scales to 0.88 (120ms, out curve). Busy: the disc turns amber and shrinks to 0.7 while the frame is taken. A black flash in the gate (320ms) stands in for the mirror slap.

### Chips
*36pt to the eye, 44pt to the thumb.* Pill, Coat 2, 14px/500 label, 16px icon at 6px gap, 1px transparent border. A `::after` hit area extends 4px on every side, so the 36px chip has a 44px target. Pressed: scale 0.96. Open or on (`aria-expanded`, `aria-pressed`): amber border, amber text, Amber Glow fill. The Brightness chip shows its value in mono (`±0`, `+1.0`). The Light chip opens Settings at the Light row and flashes an amber ring there (1.2s); chips never cycle values silently.

### Stock pill
Centred in the top bar: amber dot (8px), stock name at 600, format in Ink 2, chevron in Ink 3. 36px min height with the same 4px hit-area extension as chips. Pressed: scale 0.97 and Coat 3.

### Navigation
- **Mode words:** DARKROOM · FILM · NIGHT SKY. Uppercase, 13px/600, Ink 3, 44px tall. The current mode is amber (`aria-current="page"`).
- **Stage swipe:** a horizontal swipe across the viewfinder (at least 70px, mostly horizontal) moves along the mode row: swipe right for Darkroom, left for Night sky.
- **Pushed screens:** slide in from the right (450ms spring). Edge-swipe back from the left 20px: the screen follows the finger and goes back past 35% of the width or on a quick flick (over 0.5px/ms and 40px).
- **Icon buttons:** 44px circles, ink icon. Pressed: scale 0.92 on Coat 3. The Night sky button is amber while that mode is current.

### Sheets
Coat 1, 22px top corners, Sheet-lift shadow, a 36×5px Hair 2 grab handle, a 22pt title, and an amber `Done`. They rise on the spring (450ms) over a 50% black scrim. Drag the header or grab handle down to dismiss (past 110px). The Film sheet is the medium-detent variant described in Layout, with a clear scrim so the lifted viewfinder stays visible.

### Stock rows (signature)
*Your own scene on every film.* Each row is a 92×64 canvas, then the name (600), a plain "best for" line in ink, and a three-line blurb in Ink 2, then an amber check when selected (`role="radio"`). Rows sit in a 14px grouped container per family. While the sheet is open, the visible rows' thumbnails re-develop the live viewfinder about once a second (900ms between passes, off-screen rows skipped). Tapping a row tries the stock on the live viewfinder above; `Done` or a swipe puts the list away.

### Settings cards and controls
A Coat 2 card (14px radius, 14×16 padding, 12px apart). The header row has a plain label, the grey real term and an amber mono value on the right. Below it sits a one-line caption in Ink 2, then the control.
- **Segmented control:** a Coat 0 well (10px radius, 2px padding). 40px options on an 8px radius in Ink 2; the selected option is Coat 3 in ink with the Selected-segment shadow. Scrolls sideways if needed.
- **Slider:** 32px hit height, a 4px track filled amber to the value over Coat 3, and a 26px ink thumb.

### Exposure dial (signature)
A ruler you scrub. It is 54px tall and fades out at both ends (mask 12% / 88%), with a 2px amber centre needle. Ticks every third of a stop (major ticks brighter, numbered in 11px mono above), 64px per stop. The coat's rosettes show in the tick band only where the thumb's light falls (a Gaussian around the centre over a 7% ghost floor). Exposed as `role="slider"` with arrow-key steps.

### Gate (viewfinder)
Pure black, 14px radius, Hair ring, the film's exact aspect. A mono readout sits along the bottom edge over the readout scrim. When the camera is off or blocked, a centred message takes its place (20px/600 title, 15px Ink 2 text at 30ch, primary button).

### Developing overlay (signature)
Coat 0 at 96% over everything. While the stock renders, the shot is a latent image under amber safelight (`drawLatent` in `app/brand/coat.js`): desaturated, multiplied by amber, dimmed and grained, redrawn every 70ms with detail rising as development proceeds. It then develops into the photo over 1100ms (brightness 0.15 and contrast 1.4 rising to normal, out curve) while the grain fades over 900ms. The status line reads "Developing…" and then "Stock · Format". Actions: `Keep shooting` / `Done` and `Save or share`. The first save shows a one-time toast explaining "Save Image".

### Empty states
An idle coat (220×150, black rosettes cut from warm fur sheen) with a slow diagonal light sweep (4.2s) and a soft oval fade, a 22pt balanced heading, one or two plain sentences (30ch) and a primary button.

### Toasts and hints
- **Toast:** Coat 3, 14px radius, 0.8235rem, Toast-float shadow, 58px below the safe top. It drops in on the spring and leaves after about 2.4s.
- **Hint line:** under the gate, 13px Ink 2, `aria-live`. It appears only while a control is being adjusted, explains the effect in plain words ("Brightness +1.0 stop: the film gets 2× the light.") and clears after about 3.8s.

### Intro and mark (signature)
- **Intro** (`app/brand/intro.js`, canvas): live film grain over Coat 0; a raking band of fur sheen crosses the screen corner to corner and shows the black rosettes (0.4–3.0s), then settles into a soft pool round the eye. The eye's amber comes up as the light reaches it and the pupil narrows from wide to a slit while the blades turn (1.7–2.9s). The wordmark settles in (2.7s), "see it on film." follows (3.4s), and an `Open camera` capsule (50px, hairline border) appears at 3.9s with an amber point travelling its edge. Opening dilates the pupil round, then past the screen edges into the live viewfinder. First run plays the full film (a tap skips to its end); later launches show only the eye on the coat for about 0.7s while the camera starts, then open by themselves.
- **Mark** (`app/brand/mark.js`): a panther's eye built as a camera aperture. An amber iris of seven aperture blades (spiral seams, each blade shaded from its leading seam) round a vertical slit pupil, a limbal ring, a catch-light, set in a black lens barrel with a hairline rim. On the icon tile, black rosettes lie on the coat under a diagonal band of fur sheen. `eye()` is the single geometry: `markSVG` writes it as SVG for the icons and `paintEye` paints it on canvas for the intro, so every rendering is the same drawing. `rosettes()` feeds the icon, the intro and the in-app coats (`app/brand/coat.js`, seamless tiles).
- **Icon provenance:** every icon file is drawn procedurally by `markSVG`, with no generated, traced or stock imagery. `tools/make-icons.mjs` writes `app/icons/pardus.svg` (tiled) and `pardus-glyph.svg` (no tile) directly. It then renders the PNGs in headless Microsoft Edge via playwright-core with a transparent background: `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png` (all square, corner 0), and `preview-512.png` (corner 0.225). Regenerate by running that script; don't hand-edit the PNGs.

### Motion
- **Spring** (`cubic-bezier(.32,.72,0,1)`): sheets, screens and the gate lift (450ms), the detent height change (400ms), the toast drop (350ms) and the flip button's turn (300ms).
- **Out** (`cubic-bezier(.23,1,.32,1)`): press feedback (120 to 150ms scales), the scrim (300ms), the dial fade (200ms), the developing overlay (250ms), the shutter flash and the develop reveal.
- **Reduce Motion:** sheets and screens move in 0.01s and the flash is instant. The first-run intro shows its finished frame as a still and waits for a tap, then fades out over 0.2s. Later launches skip the intro entirely. The capsule's travelling point stays still and the intro's grain is not drawn. The develop animation is replaced by an instant swap.

## Do's and Don'ts

### Do:
- **Do** use Panther-Eye Amber (#f2a23a) only for the current selection, primary actions, text actions, numeric readouts and focus.
- **Do** put amber-ink (#1a0f02) text on every amber fill.
- **Do** raise surfaces by one coat step (coat-0 → coat-1 → coat-2 → coat-3) before reaching for a shadow.
- **Do** size reading surfaces (sheets, screens, viewer, toasts) in rem so they follow Dynamic Type, and keep camera chrome in fixed px.
- **Do** keep every target at 44pt or more; a 36pt visual chip gets a `::after` hit area with `inset: -4px`.
- **Do** write labels as plain words first, then the real term in Ink 3 ("Brightness · exposure, EV").
- **Do** set numbers in mono with tabular figures.
- **Do** keep the viewfinder visible: reserve the dial and hint rows, and lift the gate above the half-height Film sheet.
- **Do** use the spring curve for anything that travels and the out curve for press feedback and fades.
- **Do** honour Reduce Motion with a still intro on first run and no develop animation.
- **Do** generate any new brand raster from `app/brand/mark.js` through `tools/make-icons.mjs`, so it carries its provenance.

### Don't:
- **Don't** introduce a second hue, a gradient accent or coloured category tags; amber is the only tint.
- **Don't** use pure #000 or cool greys for UI surfaces; black is only for film pixels inside the gate and thumbnails.
- **Don't** set any UI text in Bricolage Grotesque; it exists only for the wordmark.
- **Don't** put the coat or rosettes on working controls or behind reading text; they belong to identity moments (intro, dial, empty states).
- **Don't** bring back ASCII-character art; the owner dropped it.
- **Don't** put lab jargon (Kelvin, process names, D-max) in the camera overlay.
- **Don't** use skeuomorphic camera styling: leatherette, chrome dials, film-can art, sprocket borders.
- **Don't** let a chip cycle values silently; open the explained setting instead.
- **Don't** show controls the device can't honour (zoom without browser support); hide them or explain in plain words.

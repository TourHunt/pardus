---
version: 1
slug: "app-index-html"
primary_target: "app/index.html"
related_targets: []
---

# Camera app (Pardus) — surface brief

Scope: the whole iPhone app shell: intro, camera (viewfinder + controls), stock picker sheet, darkroom (import + develop + export), night-sky screen. Visitor mode: **Operate**. Build path: code-led (app screens).

Audience & job: the owner, new to photography, shooting one-handed in sun or at night; wants the best possible photo developed as a real film stock and to learn what the controls do while using them.

Constraints: native iOS conventions (safe areas, sheets, segmented controls, 44 pt targets, SF system type, one tint, Reduce Motion honoured); viewfinder never covered; web build has no manual exposure/RAW, said honestly.

## Direction contract

THESIS: A camera whose interface is drawn the way film records light, in grain, and whose picker proves the physics: every stock is shown developing *your* scene live. Refuses the category default of a skeuomorphic retro camera with fake leatherette, dials and a filter grid of identical sample photos.

OWN-WORLD: Panther-coat near-black ground (warm 0.10 neutral), warm off-white ink, one tint: panther-eye amber. Vector identity moments only: intro film, wordmark, the safelit latent image while a capture develops, empty states; ghost rosettes, black on black fur, appear where light (the intro sweep, the dial, a slow pass) falls. The mark is a panther eye built as a camera aperture (amber blades, slit pupil). Controls are iOS-native shapes in SF; numeric readouts in SF Mono.

STORY: The visitor opens Pardus, watches the coat's hidden rosettes surface in a sweep of light and the amber eye open, taps open; the aperture irises into a live viewfinder already developed as Kodachrome 40 Super 8; they swipe a mode, tap the stock name, see their own scene on every film, pick one, shoot, and watch the frame develop out of grain.

FIRST VIEWPORT: Full-bleed dark; the live viewfinder in the format's gate (Super 8 1.36:1, portrait when held upright) fills the middle; top: stock pill centered ("Kodachrome 40 · Super 8"), night-sky and format buttons at corners; under the gate: zoom chips (.5 / 1 / 2), mode words (DARKROOM · FILM · NIGHT SKY); bottom: last frame thumbnail, white shutter ring (primary action, centred, thumb-reach), flip. One plain-language hint line appears only while a control is adjusted.

FORM: Brief-pinned world (native iOS feel, Pardus panther brand, an OrBit-spirited intro). seed: none (pinned) — "Native iOS feel"; 2026-12-15 the owner replaced the earlier ASCII pin: "scratch the ascii theme make a cool laoding screen and make the logo better".

Signature interaction: the stock sheet's live per-stock renders of the current viewfinder; motion grammar: grain-to-image development (the shot forms under amber safelight) for capture, light-reveals-the-coat and pupil-dilates-into-viewfinder for the intro, iOS springs everywhere else.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

# Pardus

A film camera for iPhone that simulates film physically instead of applying a filter. Each pixel is turned
into a light spectrum, exposed onto three dye layers with the stock's measured sensitivities and
characteristic curves, developed (interlayer effects, grain sized to the frame, halation, lens softness),
printed where the stock was printed, and projected. Super 8 and other cine stocks come first, with colour
negative, slide and black-and-white film alongside.

- `app/`: the camera, darkroom and film engine (`app/engine/`), plain JavaScript and WebGL2. Runs in Safari.
- `ios/`: the iPhone app. It hosts the same engine, and adds full-resolution capture, saving straight to
  Photos, and native Moon (sunlit exposure, 2×, RAW) and Star (stacked 1 s frames) modes.
- `.github/workflows/ios.yml`: builds the app on GitHub's free macOS runners and attaches `Pardus.ipa` to a
  Release.

## Install on iPhone (free)

1. Install [SideStore](https://sidestore.io) once, following its guide. It signs apps with a free Apple ID
   and refreshes them on the phone, so there is no weekly reinstall from a computer.
2. On the phone, download `Pardus.ipa` from the latest Release of this repository.
3. In SideStore, go to My Apps › + and pick `Pardus.ipa`.

SideStore's refresh uses the iPhone's VPN slot, the same slot Tailscale uses. Turn Tailscale off for a
moment when SideStore refreshes.

## Develop

```
npm install
node server.mjs                          # http://127.0.0.1:8775
node tools/test-model.mjs                # film model checks
node tools/shot.mjs phone skip stock     # phone screenshots (needs local sample photos)
node tools/native-check.mjs out.png feed # app-only paths with a fake native bridge
node tools/make-icons.mjs                # icons from app/brand/mark.js
```

The wordmark face is Bricolage Grotesque (SIL Open Font License, `app/fonts/OFL.txt`).

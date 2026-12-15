// Film stock and format data for the Pardus film engine.
//
// Sources: Kodak technical datasheets (VISION3 500T H-1-5219t, EKTACHROME 100D H-1-7294t, TRI-X Reversal 7266),
// filmkorn.org Super 8 database, SMPTE ST 157, NFSA format glossary; curve values read off datasheet charts (±10%).
// Values marked `est` in comments are informed estimates where no datasheet number was available; they follow
// the stock's published character (contrast, saturation, grain class) and the generic chromogenic dye set.
//
// Units
//   sens: spectral sensitivity bands per layer [blue, green, red]: {peak nm, w FWHM nm (or wl/wr for skew), amp}
//   curve: per layer {gamma, span (dmax-dmin net), dmin (fog), grey (net density of an 18% grey at box speed),
//          toe, shoulder (softness, density units)} — for reversal stocks density falls with exposure.
//   dyes: per layer [yellow, magenta, cyan] spectral density bands, main absorption normalised to 1.
//   base: flat base + fog density; mask: true for coloured masking couplers (colour negatives).
//   rms: diffuse RMS granularity x1000 at net density 1.0, 48 um aperture, per layer [b, g, r].
//   mtf50: frequency (cycles/mm) where layer MTF falls to 50%, per layer [b, g, r].
//   halation: {amount, radius um}; dir: interimage saturation coupling; edge: DIR adjacency (acutance) strength.
//   fade: relative dye loss per "decade of ageing" for [yellow, magenta, cyan]; stain: base yellowing per decade.

const G = (peak, w, amp = 1, extra = {}) => ({ peak, w, amp, ...extra });

// Generic chromogenic dye sets.
const DYES_E6 = [
  [G(445, 100), G(540, 60, 0.07)],
  [G(552, 85), G(435, 60, 0.18), G(640, 50, 0.03)],
  [G(655, 115), G(540, 80, 0.10), G(430, 60, 0.05)],
];
const DYES_K14 = [ // Kodachrome dyes are notably purer, with a slightly shorter-wave cyan
  [G(440, 90), G(530, 50, 0.04)],
  [G(545, 78), G(430, 55, 0.12)],
  [G(650, 105), G(545, 70, 0.07), G(430, 60, 0.03)],
];
const DYES_NEG = [ // ECN-2 / C-41 image dyes: cyan sits further into the red (about 690 nm)
  [G(450, 100), G(545, 60, 0.08)],
  [G(548, 85), G(440, 60, 0.20), G(650, 50, 0.03)],
  [G(690, 125), G(545, 80, 0.12), G(440, 60, 0.07)],
];
const DYES_PRINT = [ // Kodak 2383 / RA-4 paper style print dyes
  [G(446, 95), G(540, 60, 0.06)],
  [G(550, 80), G(440, 60, 0.15)],
  [G(665, 110), G(545, 80, 0.10), G(440, 60, 0.05)],
];
const DYES_SILVER = [[G(550, 2000)], [G(550, 2000)], [G(550, 2000)]]; // developed silver: spectrally neutral

const SENS_E6 = [[G(450, 70, 1, { wl: 55, wr: 60 })], [G(552, 62)], [G(648, 46, 1, { wl: 55, wr: 36 })]];
const SENS_K14 = [[G(442, 62)], [G(550, 55)], [G(645, 44, 1, { wl: 50, wr: 34 })]];
const SENS_NEG = [[G(455, 70, 1, { wl: 60, wr: 50 })], [G(548, 60)], [G(640, 50, 1, { wl: 55, wr: 36 })]];
const SENS_VELVIA = [[G(445, 58)], [G(548, 48)], [G(645, 38, 1, { wl: 44, wr: 30 })]];
const SENS_PAN = [G(530, 210, 1, { wl: 200, wr: 130 }), G(430, 50, 0.25)]; // panchromatic, cuts off ~660 nm
const SENS_PAN_EXT = [G(545, 230, 1, { wl: 200, wr: 150 }), G(430, 50, 0.25)]; // a little more red (HP5 reaches ~650-660)

const rev = (gamma, span, grey, extra = {}) => ({ gamma, span, grey, dmin: 0.04, toe: 0.22, shoulder: 0.35, ...extra });
const neg = (gamma, span, grey, extra = {}) => ({ gamma, span, grey, dmin: 0.08, toe: 0.10, shoulder: 0.35, ...extra });
const tri = c => [c, c, c];

export const STOCKS = [
  // ---------------- 8mm / cine reversal -------------------------------------------------------
  {
    id: 'k40', name: 'Kodachrome 40', sub: 'Type A · Super 8', maker: 'Kodak', era: '1974–2006', kind: 'reversal', process: 'K-14',
    iso: 40, balance: 3400, sens: SENS_K14, dyes: DYES_K14, base: 0.06,
    curves: [rev(1.85, 3.5, 0.92), rev(1.85, 3.5, 0.92), rev(1.8, 3.4, 0.92)],
    rms: [10, 9, 9], mtf50: [72, 65, 52], halation: { amount: 0.004, radius: 200 }, dir: 0.13, edge: 0.45,
    fade: [0.05, 0.02, 0.03], stain: 0.01, formats: ['super8', 'regular8', '16mm'], defaultFormat: 'super8',
    blurb: 'Dense, neutral blacks, saturated reds, warm skin. Remarkably sharp for 8mm, with about half a stop of latitude.',
  },
  {
    id: 'e100d', name: 'Ektachrome 100D', sub: '7294 · Super 8', maker: 'Kodak', era: '2018–', kind: 'reversal', process: 'E-6',
    iso: 100, balance: 5500, sens: SENS_E6, dyes: DYES_E6, base: 0.07,
    curves: [rev(1.9, 3.3, 0.9), rev(1.9, 3.3, 0.9), rev(1.85, 3.3, 0.9)],
    rms: [13, 10, 10], mtf50: [60, 50, 36], halation: { amount: 0.03, radius: 220 }, dir: 0.10, edge: 0.35,
    fade: [0.12, 0.08, 0.10], stain: 0.02, formats: ['super8', '16mm', '135'], defaultFormat: 'super8',
    blurb: 'Modern Super 8 reversal. Clean greys, crisp colour, cooler than Kodachrome. No remjet backing, so it glows a little around lights.',
  },
  {
    id: 'e160a', name: 'Ektachrome 160', sub: 'Type A · Super 8', maker: 'Kodak', era: '1970s–80s', kind: 'reversal', process: 'E-4/EM-26',
    iso: 160, balance: 3400, sens: SENS_E6, dyes: DYES_E6, base: 0.09,
    curves: [rev(1.6, 2.9, 0.85, { shoulder: 0.45 }), rev(1.6, 2.9, 0.85, { shoulder: 0.45 }), rev(1.55, 2.8, 0.85, { shoulder: 0.45 })],
    rms: [17, 15, 14], mtf50: [45, 40, 30], halation: { amount: 0.035, radius: 220 }, dir: 0.06, edge: 0.3,
    fade: [0.06, 0.02, 0.09], stain: 0.03, formats: ['super8'], defaultFormat: 'super8', defaultAge: 4,
    blurb: 'The 1970s home-movie look: fast, coarse grain, softer blacks. Aged prints drift toward magenta as cyan and yellow fade.',
  },
  {
    id: 'trix7266', name: 'Tri-X Reversal', sub: '7266 · Super 8', maker: 'Kodak', era: '1955–', kind: 'reversal', process: 'B&W reversal', bw: true,
    iso: 200, balance: 5500, sens: tri(SENS_PAN), dyes: DYES_SILVER, base: 0.05,
    curves: tri(rev(1.55, 3.0, 0.88, { toe: 0.18 })),
    rms: tri(18), mtf50: tri(48), halation: { amount: 0.015, radius: 180 }, dir: 0, edge: 0.55,
    fade: [0, 0, 0], stain: 0.02, formats: ['super8', '16mm'], defaultFormat: 'super8',
    blurb: 'Punchy black-and-white reversal with crisp, visible grain and deep blacks. Grey base for anti-halation.',
  },
  {
    id: 'plusx7265', name: 'Plus-X Reversal', sub: '7265 · Super 8', maker: 'Kodak', era: '1956–2011', kind: 'reversal', process: 'B&W reversal', bw: true,
    iso: 100, balance: 5500, sens: tri(SENS_PAN), dyes: DYES_SILVER, base: 0.05,
    curves: tri(rev(1.45, 3.2, 0.85, { toe: 0.2, shoulder: 0.45 })),
    rms: tri(11), mtf50: tri(60), halation: { amount: 0.012, radius: 180 }, dir: 0, edge: 0.45,
    fade: [0, 0, 0], stain: 0.02, formats: ['super8', '16mm'], defaultFormat: 'super8',
    blurb: 'Finer, smoother black-and-white reversal with long, gentle midtones.',
  },
  // ---------------- cine negative (printed on 2383) --------------------------------------------
  {
    id: 'v50d', name: 'Vision3 50D', sub: '7203', maker: 'Kodak', era: '2007–', kind: 'negative', process: 'ECN-2', print: 'k2383',
    iso: 50, balance: 5500, sens: SENS_NEG, dyes: DYES_NEG, base: 0.12, mask: true, remjet: true,
    curves: [neg(0.6, 2.6, 0.66), neg(0.58, 2.7, 0.64), neg(0.56, 2.6, 0.62)],
    rms: [6, 4, 4], mtf50: [80, 70, 50], halation: { amount: 0.004, radius: 200 }, dir: 0.09, edge: 0.4,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['super8', '16mm', 'super35'], defaultFormat: 'super8',
    blurb: 'The finest-grained colour negative Kodak makes. Neutral, enormous latitude, gentle highlight roll-off.',
  },
  {
    id: 'v200t', name: 'Vision3 200T', sub: '7213', maker: 'Kodak', era: '2002–', kind: 'negative', process: 'ECN-2', print: 'k2383',
    iso: 200, balance: 3200, sens: SENS_NEG, dyes: DYES_NEG, base: 0.12, mask: true, remjet: true,
    curves: [neg(0.6, 2.6, 0.66), neg(0.58, 2.7, 0.64), neg(0.56, 2.6, 0.62)],
    rms: [9, 6, 6], mtf50: [70, 60, 45], halation: { amount: 0.004, radius: 200 }, dir: 0.09, edge: 0.4,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['super8', '16mm', 'super35'], defaultFormat: 'super8',
    blurb: 'Tungsten-balanced cine negative between 50D and 500T in grain and speed.',
  },
  {
    id: 'v500t', name: 'Vision3 500T', sub: '7219', maker: 'Kodak', era: '2007–', kind: 'negative', process: 'ECN-2', print: 'k2383',
    iso: 500, balance: 3200, sens: SENS_NEG, dyes: DYES_NEG, base: 0.12, mask: true, remjet: true,
    curves: [neg(0.58, 2.5, 0.64), neg(0.56, 2.6, 0.62), neg(0.54, 2.5, 0.60)],
    rms: [16, 9, 8], mtf50: [60, 50, 35], halation: { amount: 0.005, radius: 200 }, dir: 0.08, edge: 0.4,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['super8', '16mm', 'super35'], defaultFormat: 'super8',
    blurb: 'Fast tungsten cine negative. Soft contrast, coarse blue-layer grain, teal shadows once printed.',
  },
  // ---------------- still: colour negative (printed on RA-4 paper) -----------------------------
  {
    id: 'portra400', name: 'Portra 400', sub: '135 · 120', maker: 'Kodak', era: '2010–', kind: 'negative', process: 'C-41', print: 'endura',
    iso: 400, balance: 5500, sens: SENS_NEG, dyes: DYES_NEG, base: 0.12, mask: true,
    curves: [neg(0.6, 2.4, 0.66, { shoulder: 0.45 }), neg(0.6, 2.5, 0.64, { shoulder: 0.45 }), neg(0.58, 2.4, 0.62, { shoulder: 0.45 })],
    rms: [12, 9, 9], mtf50: [60, 50, 36], halation: { amount: 0.008, radius: 230 }, dir: 0.04, edge: 0.3,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['135', '120', 'super8'], defaultFormat: '135',
    blurb: 'Low saturation, warm and accurate skin, pastel highlights that never clip.',
  },
  {
    id: 'gold200', name: 'Gold 200', sub: '135', maker: 'Kodak', era: '1988–', kind: 'negative', process: 'C-41', print: 'endura',
    iso: 200, balance: 5200, sens: [[G(458, 66, 1, { wl: 60, wr: 48 })], [G(552, 60)], [G(636, 52, 1, { wl: 55, wr: 38 })]], dyes: DYES_NEG, base: 0.12, mask: true,
    curves: [neg(0.62, 2.4, 0.6), neg(0.66, 2.5, 0.66), neg(0.68, 2.5, 0.68)],
    rms: [13, 11, 11], mtf50: [55, 48, 34], halation: { amount: 0.01, radius: 230 }, dir: 0.1, edge: 0.35,
    fade: [0.05, 0.03, 0.06], stain: 0.03, formats: ['135', 'super8'], defaultFormat: '135',
    blurb: 'Consumer film warmth: golden highlights, saturated reds, a little more contrast.',
  },
  {
    id: 'ektar100', name: 'Ektar 100', sub: '135 · 120', maker: 'Kodak', era: '2008–', kind: 'negative', process: 'C-41', print: 'endura',
    iso: 100, balance: 5500, sens: [[G(450, 60)], [G(548, 52)], [G(642, 42, 1, { wl: 48, wr: 32 })]], dyes: DYES_NEG, base: 0.12, mask: true,
    curves: [neg(0.72, 2.6, 0.7), neg(0.72, 2.7, 0.7), neg(0.7, 2.6, 0.7)],
    rms: [7, 5, 5], mtf50: [75, 65, 48], halation: { amount: 0.008, radius: 230 }, dir: 0.16, edge: 0.45,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['135', '120'], defaultFormat: '120',
    blurb: 'Very saturated, high contrast, fine grain. Blue-cyan skies, reddish skin.',
  },
  {
    id: 'superia400', name: 'Superia X-TRA 400', sub: '135', maker: 'Fujifilm', era: '1998–', kind: 'negative', process: 'C-41', print: 'endura',
    iso: 400, balance: 5500,
    // Fuji's fourth (cyan-sensitive) layer inhibits the red record for blue-green light: a negative lobe at ~500 nm.
    sens: [[G(450, 64)], [G(545, 56)], [G(640, 48, 1, { wl: 52, wr: 34 }), G(500, 40, -0.12)]], dyes: DYES_NEG, base: 0.12, mask: true,
    curves: [neg(0.64, 2.4, 0.64), neg(0.64, 2.5, 0.66), neg(0.62, 2.4, 0.62)],
    rms: [13, 10, 10], mtf50: [58, 50, 36], halation: { amount: 0.01, radius: 230 }, dir: 0.11, edge: 0.35,
    fade: [0.05, 0.04, 0.06], stain: 0.03, formats: ['135'], defaultFormat: '135',
    blurb: 'Fuji greens: cooler shadows, a green-cyan bias and punchy colour.',
  },
  {
    id: 'cinestill800t', name: 'CineStill 800T', sub: '135', maker: 'CineStill', era: '2013–', kind: 'negative', process: 'C-41', print: 'endura',
    iso: 800, balance: 3200, sens: SENS_NEG, dyes: DYES_NEG, base: 0.12, mask: true,
    curves: [neg(0.64, 2.4, 0.62), neg(0.62, 2.5, 0.62), neg(0.6, 2.4, 0.6)],
    rms: [18, 11, 10], mtf50: [55, 45, 30], halation: { amount: 0.22, radius: 260, warm: true }, dir: 0.08, edge: 0.35,
    fade: [0.04, 0.03, 0.05], stain: 0.02, formats: ['135', 'super8'], defaultFormat: '135',
    blurb: 'Vision3 500T with the remjet removed, so bright lights bloom with red halation halos.',
  },
  // ---------------- still: reversal -----------------------------------------------------------
  {
    id: 'k64', name: 'Kodachrome 64', sub: '135', maker: 'Kodak', era: '1974–2009', kind: 'reversal', process: 'K-14',
    iso: 64, balance: 5500, sens: SENS_K14, dyes: DYES_K14, base: 0.06,
    curves: [rev(1.95, 3.6, 0.95), rev(1.95, 3.6, 0.95), rev(1.9, 3.5, 0.95)],
    rms: [11, 10, 10], mtf50: [70, 63, 50], halation: { amount: 0.003, radius: 200 }, dir: 0.14, edge: 0.45,
    fade: [0.05, 0.02, 0.03], stain: 0.01, formats: ['135'], defaultFormat: '135',
    blurb: 'The National Geographic look: deep contrast, rich reds, a faint magenta-red bias.',
  },
  {
    id: 'velvia50', name: 'Velvia 50', sub: '135 · 120', maker: 'Fujifilm', era: '1990–', kind: 'reversal', process: 'E-6',
    iso: 50, balance: 5500, sens: SENS_VELVIA, dyes: DYES_E6, base: 0.06,
    curves: [rev(2.2, 3.7, 0.98, { shoulder: 0.28 }), rev(2.25, 3.7, 0.98, { shoulder: 0.28 }), rev(2.2, 3.6, 0.98, { shoulder: 0.28 })],
    rms: [10, 9, 9], mtf50: [80, 70, 52], halation: { amount: 0.006, radius: 220 }, dir: 0.22, edge: 0.5,
    fade: [0.06, 0.04, 0.05], stain: 0.01, formats: ['135', '120'], defaultFormat: '120',
    blurb: 'Extreme saturation and contrast, vivid greens, magenta-leaning shadows. About four stops of latitude.',
  },
  {
    id: 'provia100f', name: 'Provia 100F', sub: '135 · 120', maker: 'Fujifilm', era: '2000–', kind: 'reversal', process: 'E-6',
    iso: 100, balance: 5500, sens: SENS_E6, dyes: DYES_E6, base: 0.06,
    curves: [rev(1.8, 3.5, 0.92), rev(1.82, 3.5, 0.92), rev(1.8, 3.45, 0.92)],
    rms: [9, 8, 8], mtf50: [75, 65, 48], halation: { amount: 0.006, radius: 220 }, dir: 0.11, edge: 0.4,
    fade: [0.06, 0.04, 0.05], stain: 0.01, formats: ['135', '120'], defaultFormat: '135',
    blurb: 'Neutral, slightly cool reference slide film with moderate saturation.',
  },
  // ---------------- still: black & white negative (printed on paper) ---------------------------
  {
    id: 'hp5', name: 'HP5 Plus', sub: '135 · 120', maker: 'Ilford', era: '1989–', kind: 'negative', process: 'B&W', print: 'bwpaper', bw: true,
    iso: 400, balance: 5500, sens: tri(SENS_PAN_EXT), dyes: DYES_SILVER, base: 0.22,
    curves: tri(neg(0.62, 2.3, 0.62, { shoulder: 0.5, dmin: 0.08 })),
    rms: tri(16), mtf50: tri(55), halation: { amount: 0.01, radius: 220 }, dir: 0, edge: 0.4,
    fade: [0, 0, 0], stain: 0.02, formats: ['135', '120'], defaultFormat: '135',
    blurb: 'Soft-shouldered black and white with medium, even grain.',
  },
  {
    id: 'trix400', name: 'Tri-X 400', sub: '135 · 120', maker: 'Kodak', era: '1954–', kind: 'negative', process: 'B&W', print: 'bwpaper', bw: true,
    iso: 400, balance: 5500, sens: tri(SENS_PAN), dyes: DYES_SILVER, base: 0.24,
    curves: tri(neg(0.6, 2.5, 0.62, { shoulder: 0.4, dmin: 0.08 })),
    rms: tri(17), mtf50: tri(58), halation: { amount: 0.01, radius: 220 }, dir: 0, edge: 0.6,
    fade: [0, 0, 0], stain: 0.02, formats: ['135', '120', 'super8'], defaultFormat: '135',
    blurb: 'Gritty, sharp grain and strong midtone contrast. The photojournalist\'s film.',
  },
];

// Print stages for negatives.
export const PRINTS = {
  k2383: { name: 'Kodak 2383 print', sens: [[G(450, 55)], [G(545, 45)], [G(690, 45, 1, { wl: 55, wr: 35 })]], dyes: DYES_PRINT, base: 0.05,
    curves: tri({ gamma: 2.9, span: 3.9, grey: 1.0, dmin: 0.02, toe: 0.28, shoulder: 0.3 }), lamp: { type: 'blackbody', cct: 5400 } },
  endura: { name: 'Portra Endura paper', sens: [[G(455, 55)], [G(545, 45)], [G(690, 45, 1, { wl: 55, wr: 35 })]], dyes: DYES_PRINT, base: 0.08,
    curves: tri({ gamma: 2.1, span: 2.25, grey: 0.85, dmin: 0.02, toe: 0.25, shoulder: 0.35 }), lamp: { type: 'daylight', cct: 5000 }, reflection: true },
  bwpaper: { name: 'Fibre paper, grade 2', sens: tri([G(440, 70)]), dyes: DYES_SILVER, base: 0.06,
    curves: tri({ gamma: 1.9, span: 2.1, grey: 0.8, dmin: 0.02, toe: 0.22, shoulder: 0.3 }), lamp: { type: 'daylight', cct: 5000 }, reflection: true, bw: true },
};

// Formats. frame: image area in mm (camera aperture); proj: projected/printed area; lens: camera system character.
export const FORMATS = {
  regular8: { name: 'Regular 8', frame: [4.88, 3.68], proj: [4.37, 3.28], fps: 16, gauge: 8, perf: 'regular8',
    lens: { blurUm: 5.0, edgeBlur: 2.2, vignette: 1.0, ca: 0.0018 } },
  super8: { name: 'Super 8', frame: [5.79, 4.01], proj: [5.46, 4.01], fps: 18, gauge: 8, perf: 'super8',
    lens: { blurUm: 4.2, edgeBlur: 2.0, vignette: 0.9, ca: 0.0015 } },
  '16mm': { name: '16mm', frame: [10.26, 7.49], proj: [9.6, 7.01], fps: 24, gauge: 16, perf: '16mm',
    lens: { blurUm: 4.0, edgeBlur: 1.6, vignette: 0.6, ca: 0.0008 } },
  super16: { name: 'Super 16', frame: [12.52, 7.41], proj: [12.52, 7.41], fps: 24, gauge: 16, perf: '16mm',
    lens: { blurUm: 4.0, edgeBlur: 1.5, vignette: 0.6, ca: 0.0008 } },
  super35: { name: 'Super 35', frame: [24.89, 18.66], proj: [24.89, 13.99], fps: 24, gauge: 35, perf: '35mm',
    lens: { blurUm: 5.0, edgeBlur: 1.3, vignette: 0.4, ca: 0.0004 } },
  '135': { name: '35mm still', frame: [36, 24], proj: [36, 24], gauge: 35, perf: '135',
    lens: { blurUm: 6.0, edgeBlur: 1.3, vignette: 0.45, ca: 0.0003 } },
  '120': { name: 'Medium format 6×6', frame: [56, 56], proj: [56, 56], gauge: 62, perf: null,
    lens: { blurUm: 8.0, edgeBlur: 1.2, vignette: 0.35, ca: 0.0002 } },
};

export const stockById = id => STOCKS.find(s => s.id === id);

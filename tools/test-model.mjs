// Sanity checks on the reference film model: grey neutrality, monotone tone scale, sensible colours.
import { build, pixel, STOCKS } from '../app/engine/model.js';
import * as S from '../app/engine/spectral.js';

const enc = v => { v = Math.max(0, v); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); };
const fmt = rgb => rgb.map(enc).map(v => String(v).padStart(3)).join(' ');
let fail = 0;
const t0 = Date.now();
const { basis } = S.upsamplingBasis(S.PRIMARIES.p3, S.daylight(6504));
const sum = S.WL.map((_, i) => basis[0][i] + basis[1][i] + basis[2][i]);
console.log('basis sum range', Math.min(...sum).toFixed(4), Math.max(...sum).toFixed(4), 'min', Math.min(...basis.flat()).toFixed(4), `(${Date.now() - t0} ms)`);

for (const st of STOCKS) {
  const t = Date.now();
  const P = build({ stock: st.id, age: 0 });
  const ms = Date.now() - t;
  const ramp = [-6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6].map(ev => pixel(P, [0.18 * 2 ** ev, 0.18 * 2 ** ev, 0.18 * 2 ** ev]));
  const grey = ramp[5];
  const chroma = Math.max(...grey) - Math.min(...grey);
  const ys = ramp.map(r => 0.2627 * r[0] + 0.678 * r[1] + 0.0593 * r[2]); // P3-ish luminance
  const mono = ys.every((y, i) => i === 0 || y >= ys[i - 1] - 1e-6);
  const ok = chroma < 0.01 && mono;
  if (!ok) fail++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${st.id.padEnd(14)} ${ms}ms grey ${fmt(grey)}  ramp ${ys.map(y => enc(y)).join(',')}`);
  const cols = { red: [0.5, 0.05, 0.04], green: [0.08, 0.35, 0.06], blue: [0.04, 0.08, 0.45], skin: [0.45, 0.28, 0.2], sky: [0.2, 0.35, 0.6], white: [1.5, 1.5, 1.5] };
  console.log('     ' + Object.entries(cols).map(([k, v]) => `${k}:${fmt(pixel(P, v))}`).join(' | '));
}
// cross-light check: daylight film under tungsten without filter should go warm; tungsten film in daylight w/o filter goes blue
const warm = pixel(build({ stock: 'e100d', light: 'tungsten' }), [0.18, 0.18, 0.18]);
const cool = pixel(build({ stock: 'k40', light: 'daylight', filter: 'none' }), [0.18, 0.18, 0.18]);
const k85 = pixel(build({ stock: 'k40', light: 'daylight' }), [0.18, 0.18, 0.18]);
console.log('E100D under tungsten', fmt(warm), warm[0] > warm[2] ? 'warm ok' : 'NOT WARM');
console.log('K40 daylight no 85  ', fmt(cool), cool[2] > cool[0] ? 'cool ok' : 'NOT COOL');
console.log('K40 daylight + 85   ', fmt(k85));
if (!(warm[0] > warm[2]) || !(cool[2] > cool[0])) fail++;
process.exitCode = fail ? 1 : 0;
console.log(fail ? `${fail} FAILED` : 'all ok');

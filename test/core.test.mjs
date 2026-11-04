// Unit tests for the DSP helpers, CSI sanitisation and the UDP hardware parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandPeak, fft, mulberry32, powerSpectrum } from '../core/dsp.mjs';
import { alignTo } from '../core/sensing/sanitize.mjs';
import { parseDatagram } from '../server/sources/udp-csi-source.mjs';

test('fft → inverse fft round-trips a signal', () => {
  const rand = mulberry32(1);
  const re = Float64Array.from({ length: 64 }, () => rand() - 0.5), im = new Float64Array(64);
  const orig = Float64Array.from(re);
  fft(re, im); fft(re, im, true);
  re.forEach((v, i) => assert.ok(Math.abs(v / 64 - orig[i]) < 1e-9));
});

test('bandPeak finds a 0.25 Hz tone sampled at 20 Hz', () => {
  const x = Float64Array.from({ length: 320 }, (_, i) => Math.sin((2 * Math.PI * 0.25 * i) / 20));
  const p = powerSpectrum(x, 2048), pk = bandPeak(p, 20, 2048, 0.1, 0.6);
  assert.ok(Math.abs(pk.freq - 0.25) < 0.01, `got ${pk.freq}`);
  assert.ok(pk.snr > 10);
});

test('alignTo removes a common phase offset and a linear phase slope', () => {
  const n = 128, rand = mulberry32(2);
  const sRe = Float64Array.from({ length: n }, () => rand() + 0.5), sIm = Float64Array.from({ length: n }, () => rand() - 0.5);
  const phi0 = 2.1, slope = 0.037, re = new Float64Array(n), im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const c = Math.cos(phi0 + slope * k), s = Math.sin(phi0 + slope * k);
    re[k] = sRe[k] * c - sIm[k] * s; im[k] = sRe[k] * s + sIm[k] * c;
  }
  const a = alignTo(re, im, sRe, sIm);
  for (let k = 0; k < n; k++) {
    assert.ok(Math.abs(a.re[k] - sRe[k]) < 1e-9 && Math.abs(a.im[k] - sIm[k]) < 1e-9);
  }
});

test('parseDatagram reads the JSON format', () => {
  const r = parseDatagram('{"link":"AP-N1","csi":[1,2,3,4]}');
  assert.deepEqual(r, { link: 'AP-N1', re: [1, 3], im: [2, 4] });
});

test('parseDatagram reads esp-csi lines (comma-separated, imag then real)', () => {
  const line = 'link=ROUTER-R1;CSI_DATA,1,aa:bb:cc:dd:ee:ff,-40,11,1,7,0,1,0,0,0,0,0,-95,0,6,0,123456,0,52,0,8,0,"[3,-4,5,2]"';
  assert.deepEqual(parseDatagram(line), { link: 'ROUTER-R1', re: [-4, 2], im: [3, 5] });
});

test('parseDatagram reads space-separated ESP32-CSI-Tool lines', () => {
  const r = parseDatagram('link=AP-N2;CSI_DATA,STA,aa:bb,-40,11,"[3 -4 5 2]"');
  assert.deepEqual(r, { link: 'AP-N2', re: [-4, 2], im: [3, 5] });
});

test('parseDatagram rejects unrelated text', () => {
  assert.equal(parseDatagram('hello'), null);
});

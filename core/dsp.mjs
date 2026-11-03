// Small, dependency-free DSP toolkit: seeded RNG, FFT, detrending, peak search.

// Deterministic PRNG (mulberry32) so simulations and tests are reproducible.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Standard normal sample (Box–Muller) from a uniform generator.
export function gauss(rand) {
  const u = Math.max(rand(), 1e-12), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// In-place iterative radix-2 complex FFT. `inverse` computes the unscaled inverse.
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// Remove the least-squares straight line from a signal (copy).
export function detrend(x) {
  const n = x.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += x[i]; sxx += i * i; sxy += i * x[i]; }
  const den = n * sxx - sx * sx || 1;
  const b = (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;
  return Float64Array.from(x, (v, i) => v - a - b * i);
}

export const hann = (n) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1 || 1)));

// Power spectrum of a real signal: detrend, Hann window, zero-pad to `size`.
export function powerSpectrum(x, size) {
  const d = detrend(x), w = hann(d.length);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < d.length && i < size; i++) re[i] = d[i] * w[i];
  fft(re, im);
  const p = new Float64Array(size / 2);
  for (let i = 0; i < p.length; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return p;
}

// Zero-phase band-pass by FFT masking. Returns a signal of the input length.
export function bandpass(x, fs, lo, hi, size) {
  const d = detrend(x), re = new Float64Array(size), im = new Float64Array(size);
  re.set(d.subarray(0, Math.min(d.length, size)));
  fft(re, im);
  for (let i = 0; i < size; i++) {
    const f = (Math.min(i, size - i) * fs) / size;
    if (f < lo || f > hi) { re[i] = 0; im[i] = 0; }
  }
  fft(re, im, true);
  return Float64Array.from({ length: d.length }, (_, i) => re[i] / size);
}

/**
 * Strongest spectral peak within [lo, hi] Hz, optionally skipping excluded bins.
 * Returns { freq, power, snr } with parabolic interpolation; snr = peak / band median.
 */
export function bandPeak(p, fs, size, lo, hi, exclude = () => false) {
  const i0 = Math.max(1, Math.ceil((lo * size) / fs)), i1 = Math.min(p.length - 2, Math.floor((hi * size) / fs));
  let best = -1;
  const vals = [];
  for (let i = i0; i <= i1; i++) {
    vals.push(p[i]);
    if (exclude((i * fs) / size)) continue;
    if (best < 0 || p[i] > p[best]) best = i;
  }
  if (best < 0) return { freq: 0, power: 0, snr: 0 };
  vals.sort((a, b) => a - b);
  const med = vals[vals.length >> 1] || 1e-30;
  const [a, b, c] = [p[best - 1], p[best], p[best + 1]];
  const den = a - 2 * b + c, off = den !== 0 ? (0.5 * (a - c)) / den : 0;
  return { freq: ((best + Math.max(-0.5, Math.min(0.5, off))) * fs) / size, power: b, snr: b / med };
}

export const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0));

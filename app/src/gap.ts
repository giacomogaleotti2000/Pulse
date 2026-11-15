// Grade-adjusted speed and efficiency along a run, same method as engine/features.py prepare().
type S = Record<string, any>; // t_s, distance_m, speed_mps, hr, altitude_m

/** Minetti 2002 energy cost of running (J/kg/m) at a grade (rise/run), clipped to ±30%. */
export function minettiCost(grade: number): number {
  const i = Math.max(-0.3, Math.min(0.3, grade));
  return 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6;
}

/** Centred rolling mean over samples within ±halfS seconds, ignoring nulls. */
function rollT(s: S[], v: (number | null)[], halfS: number): (number | null)[] {
  const out: (number | null)[] = new Array(s.length).fill(null);
  let lo = 0, hi = -1, sum = 0, n = 0;
  for (let i = 0; i < s.length; i++) {
    while (hi + 1 < s.length && s[hi + 1].t_s <= s[i].t_s + halfS) { hi++; if (v[hi] != null) { sum += v[hi]!; n++; } }
    while (s[lo].t_s < s[i].t_s - halfS) { if (v[lo] != null) { sum -= v[lo]!; n--; } lo++; }
    out[i] = n ? sum / n : null;
  }
  return out;
}

/** GAP speed (m/s) per sample: altitude smoothed over 15 s, grade over ~30 s where the run covers > 20 m. */
export function gapSpeeds(s: S[]): (number | null)[] {
  const hasAlt = s.filter((p) => p.altitude_m != null).length > 20 && s.filter((p) => p.distance_m != null).length > 20;
  const alt = hasAlt ? rollT(s, s.map((p) => p.altitude_m ?? null), 7.5) : [];
  const gradeRaw: number[] = s.map((p, i) => {
    if (!hasAlt) return 0;
    let a = i, b = i;
    while (a > 0 && s[i].t_s - s[a - 1].t_s <= 15) a--;
    while (b < s.length - 1 && s[b + 1].t_s - s[i].t_s <= 15) b++;
    const dz = (alt[b] ?? NaN) - (alt[a] ?? NaN), dx = (s[b].distance_m ?? NaN) - (s[a].distance_m ?? NaN);
    return dx > 20 && Number.isFinite(dz) ? dz / dx : 0;
  });
  const grade = hasAlt ? rollT(s, gradeRaw, 7.5) : gradeRaw;
  return s.map((p, i) => (p.speed_mps != null && p.speed_mps < 9 ? (p.speed_mps * minettiCost(grade[i] ?? 0)) / 3.6 : null));
}

const moving = (g: number | null, hr: number | null | undefined) => g != null && g > 1.8 && hr != null && hr >= 80 && hr <= 220;

/** EF (m/min per bpm) along the run: 2-min rolling mean GAP / 2-min rolling mean HR on moving samples. */
export function efSeries(s: S[], gap: (number | null)[]): (number | null)[] {
  const g = gap.map((v, i) => (moving(v, s[i].hr) ? v : null));
  const h = s.map((p, i) => (moving(gap[i], p.hr) ? p.hr! : null));
  const gm = rollT(s, g, 60), hm = rollT(s, h, 60);
  const t0 = s[0]?.t_s ?? 0;
  return s.map((p, i) => (g[i] != null && p.t_s - t0 >= 120 && gm[i] && hm[i] ? (gm[i]! * 60) / hm[i]! : null));
}

/** First-half / second-half EF after the 10-min warm-up (the decoupling split), with the km range of each half. */
export function efHalves(s: S[], gap: (number | null)[]) {
  const t0 = s[0]?.t_s ?? 0;
  const idx = s.map((_, i) => i).filter((i) => s[i].t_s - t0 >= 600 && moving(gap[i], s[i].hr));
  if (idx.length < 60) return null;
  const half = (ii: number[]) => {
    const gs = ii.reduce((a, i) => a + gap[i]!, 0) / ii.length, hs = ii.reduce((a, i) => a + s[i].hr!, 0) / ii.length;
    return { ef: (gs * 60) / hs, km0: (s[ii[0]].distance_m ?? 0) / 1000, km1: (s[ii[ii.length - 1]].distance_m ?? 0) / 1000 };
  };
  const h = idx.length >> 1;
  const a = half(idx.slice(0, h)), b = half(idx.slice(h));
  return { a, b, decoupling: ((a.ef - b.ef) / a.ef) * 100 };
}

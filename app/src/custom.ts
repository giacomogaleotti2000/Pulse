// Custom charts: a user-configurable chart builder (any per-activity or daily metric, activity filters,
// grouping, moving averages, trend lines, year-vs-year / month-vs-month overlays) saved into dashboard tabs.
// Everything is computed client-side from one `chart_data` call; dashboards are stored per profile.
import * as echarts from "echarts";
import { call, canSync } from "./api";
import { C } from "./charts";
import { getLang, t } from "./i18n";
import { WTYPES, WTYPE_ORDER, sportLabel, wLabel } from "./workouts";

type Row = Record<string, any>;
type Agg = "avg" | "sum" | "max" | "min" | "count";
type Fmt = "num" | "pace" | "dur";

interface Metric {
  id: string;
  src: "act" | "day";
  label: string; // English key, translated with t()
  unit: string;
  get: (r: Row) => number | null | undefined;
  fmt?: Fmt; // pace = decimal min/km (axis inverted), dur = decimal minutes shown as h:mm / m:ss
  dec?: number;
  agg: Agg; // default aggregation when grouping
  group: string; // section in the metric picker
}

const v = (x: any) => (x == null || Number.isNaN(Number(x)) ? null : Number(x));
const per = (k: string, d: number) => (r: Row) => (r[k] == null ? null : r[k] / d);
const paceOf = (mps: any) => (mps && mps > 0.3 ? 1000 / mps / 60 : null);

const M: Metric[] = [
  // ---- per activity
  { id: "count", src: "act", label: "Activities", unit: "", get: () => 1, agg: "count", group: "Volume" },
  { id: "distance", src: "act", label: "Distance", unit: "km", get: per("distance_m", 1000), dec: 1, agg: "sum", group: "Volume" },
  { id: "moving", src: "act", label: "Moving time", unit: "", get: per("moving_s", 60), fmt: "dur", agg: "sum", group: "Volume" },
  { id: "elev", src: "act", label: "Elevation gain", unit: "m", get: (r) => v(r.elev_gain_m), agg: "sum", group: "Volume" },
  { id: "calories", src: "act", label: "Calories", unit: "kcal", get: (r) => v(r.calories), agg: "sum", group: "Volume" },
  { id: "pace", src: "act", label: "Pace", unit: "/km", get: (r) => paceOf(r.avg_speed_mps), fmt: "pace", agg: "avg", group: "Pace & heart rate" },
  { id: "gap", src: "act", label: "GAP pace", unit: "/km", get: (r) => paceOf(r.gap_mps ?? r.avg_gap_speed_mps), fmt: "pace", agg: "avg", group: "Pace & heart rate" },
  { id: "avg_hr", src: "act", label: "Average HR", unit: "bpm", get: (r) => v(r.avg_hr), agg: "avg", group: "Pace & heart rate" },
  { id: "max_hr", src: "act", label: "Max HR", unit: "bpm", get: (r) => v(r.max_hr), agg: "max", group: "Pace & heart rate" },
  { id: "ef", src: "act", label: "Efficiency factor", unit: "", get: (r) => v(r.ef), dec: 3, agg: "avg", group: "Pace & heart rate" },
  { id: "decoupling", src: "act", label: "Decoupling", unit: "%", get: (r) => v(r.decoupling_pct), dec: 1, agg: "avg", group: "Pace & heart rate" },
  { id: "hr_drift", src: "act", label: "HR drift", unit: "%", get: (r) => v(r.hr_drift_pct), dec: 1, agg: "avg", group: "Pace & heart rate" },
  { id: "drift_onset", src: "act", label: "Drift onset", unit: "km", get: (r) => v(r.drift_onset_km), dec: 1, agg: "avg", group: "Pace & heart rate" },
  { id: "fast1k", src: "act", label: "Fastest 1 km", unit: "", get: per("fastest_1k_s", 60), fmt: "dur", agg: "min", group: "Pace & heart rate" },
  { id: "fast5k", src: "act", label: "Fastest 5 km", unit: "", get: per("fastest_5k_s", 60), fmt: "dur", agg: "min", group: "Pace & heart rate" },
  { id: "fast10k", src: "act", label: "Fastest 10 km", unit: "", get: per("fastest_10k_s", 60), fmt: "dur", agg: "min", group: "Pace & heart rate" },
  { id: "z1", src: "act", label: "Time in HR zone 1", unit: "", get: per("hr_z1_s", 60), fmt: "dur", agg: "sum", group: "Heart-rate zones" },
  { id: "z2", src: "act", label: "Time in HR zone 2", unit: "", get: per("hr_z2_s", 60), fmt: "dur", agg: "sum", group: "Heart-rate zones" },
  { id: "z3", src: "act", label: "Time in HR zone 3", unit: "", get: per("hr_z3_s", 60), fmt: "dur", agg: "sum", group: "Heart-rate zones" },
  { id: "z4", src: "act", label: "Time in HR zone 4", unit: "", get: per("hr_z4_s", 60), fmt: "dur", agg: "sum", group: "Heart-rate zones" },
  { id: "z5", src: "act", label: "Time in HR zone 5", unit: "", get: per("hr_z5_s", 60), fmt: "dur", agg: "sum", group: "Heart-rate zones" },
  { id: "pulse_load", src: "act", label: "Load (Pulse)", unit: "", get: (r) => v(r.pulse_load), agg: "sum", group: "Load" },
  { id: "garmin_load", src: "act", label: "Training load (Garmin)", unit: "", get: (r) => v(r.training_load), agg: "sum", group: "Load" },
  { id: "aer_te", src: "act", label: "Aerobic TE", unit: "", get: (r) => v(r.aerobic_te), dec: 1, agg: "avg", group: "Load" },
  { id: "ana_te", src: "act", label: "Anaerobic TE", unit: "", get: (r) => v(r.anaerobic_te), dec: 1, agg: "avg", group: "Load" },
  { id: "rpe", src: "act", label: "RPE", unit: "", get: (r) => v(r.rpe), dec: 1, agg: "avg", group: "Load" },
  { id: "feel", src: "act", label: "Feel", unit: "", get: (r) => v(r.feel), agg: "avg", group: "Load" },
  { id: "cadence", src: "act", label: "Cadence", unit: "spm", get: (r) => v(r.avg_cadence_spm), agg: "avg", group: "Running dynamics" },
  { id: "power", src: "act", label: "Power", unit: "W", get: (r) => v(r.avg_power_w), agg: "avg", group: "Running dynamics" },
  { id: "np", src: "act", label: "Normalized power", unit: "W", get: (r) => v(r.norm_power_w), agg: "avg", group: "Running dynamics" },
  { id: "stride", src: "act", label: "Stride length", unit: "m", get: (r) => v(r.avg_stride_m), dec: 2, agg: "avg", group: "Running dynamics" },
  { id: "gct", src: "act", label: "Ground contact time", unit: "ms", get: (r) => v(r.avg_gct_ms), agg: "avg", group: "Running dynamics" },
  { id: "vosc", src: "act", label: "Vertical oscillation", unit: "cm", get: (r) => v(r.avg_vert_osc_cm), dec: 1, agg: "avg", group: "Running dynamics" },
  { id: "vratio", src: "act", label: "Vertical ratio", unit: "%", get: (r) => v(r.avg_vert_ratio), dec: 1, agg: "avg", group: "Running dynamics" },
  { id: "act_vo2", src: "act", label: "VO2max (activity)", unit: "", get: (r) => v(r.vo2max), dec: 1, agg: "avg", group: "Running dynamics" },
  { id: "act_resp", src: "act", label: "Breathing rate", unit: "brpm", get: (r) => v(r.avg_resp_rate), dec: 1, agg: "avg", group: "Running dynamics" },
  { id: "temp", src: "act", label: "Temperature", unit: "°C", get: (r) => v(r.temp_c), dec: 1, agg: "avg", group: "Conditions" },
  { id: "humidity", src: "act", label: "Humidity", unit: "%", get: (r) => v(r.humidity), agg: "avg", group: "Conditions" },
  // ---- daily
  { id: "rhr", src: "day", label: "Resting HR", unit: "bpm", get: (r) => v(r.resting_hr), agg: "avg", group: "Wellness" },
  { id: "hrv", src: "day", label: "HRV (overnight)", unit: "ms", get: (r) => v(r.hrv_last_night), agg: "avg", group: "Wellness" },
  { id: "hrv7", src: "day", label: "HRV 7-day average", unit: "ms", get: (r) => v(r.hrv_weekly_avg), agg: "avg", group: "Wellness" },
  { id: "hrv_z", src: "day", label: "HRV z-score (Pulse)", unit: "", get: (r) => v(r.B_hrv_z), dec: 2, agg: "avg", group: "Wellness" },
  { id: "readiness_p", src: "day", label: "Readiness (Pulse)", unit: "", get: (r) => v(r.B_readiness), agg: "avg", group: "Wellness" },
  { id: "readiness_g", src: "day", label: "Training readiness (Garmin)", unit: "", get: (r) => v(r.readiness_score), agg: "avg", group: "Wellness" },
  { id: "stress", src: "day", label: "Stress (daily average)", unit: "", get: (r) => v(r.stress_avg), agg: "avg", group: "Wellness" },
  { id: "bb_high", src: "day", label: "Body battery peak", unit: "", get: (r) => v(r.bb_high), agg: "avg", group: "Wellness" },
  { id: "bb_gain", src: "day", label: "Body battery overnight gain", unit: "", get: (r) => v(r.bb_overnight_gain), agg: "avg", group: "Wellness" },
  { id: "steps", src: "day", label: "Steps", unit: "", get: (r) => v(r.steps), agg: "avg", group: "Wellness" },
  { id: "weight", src: "day", label: "Weight", unit: "kg", get: (r) => v(r.weight_kg), dec: 1, agg: "avg", group: "Wellness" },
  { id: "vo2", src: "day", label: "VO2max (Garmin)", unit: "", get: (r) => v(r.vo2max_run), dec: 1, agg: "avg", group: "Wellness" },
  { id: "spo2", src: "day", label: "SpO2", unit: "%", get: (r) => v(r.spo2_avg), agg: "avg", group: "Wellness" },
  { id: "recovery_h", src: "day", label: "Recovery time (Garmin)", unit: "h", get: (r) => v(r.recovery_time_h), agg: "avg", group: "Wellness" },
  { id: "sleep", src: "day", label: "Sleep", unit: "h", get: per("sleep_s", 3600), dec: 1, agg: "avg", group: "Sleep" },
  { id: "sleep_deep", src: "day", label: "Deep sleep", unit: "h", get: per("sleep_deep_s", 3600), dec: 1, agg: "avg", group: "Sleep" },
  { id: "sleep_rem", src: "day", label: "REM sleep", unit: "h", get: per("sleep_rem_s", 3600), dec: 1, agg: "avg", group: "Sleep" },
  { id: "sleep_score", src: "day", label: "Sleep score", unit: "", get: (r) => v(r.sleep_score), agg: "avg", group: "Sleep" },
  { id: "sleep_hr", src: "day", label: "Sleep average HR", unit: "bpm", get: (r) => v(r.sleep_avg_hr), agg: "avg", group: "Sleep" },
  { id: "sleep_resp", src: "day", label: "Sleep breathing rate", unit: "brpm", get: (r) => v(r.sleep_resp_avg), dec: 1, agg: "avg", group: "Sleep" },
  { id: "sleep_debt", src: "day", label: "Sleep debt (Pulse)", unit: "h", get: (r) => v(r.B_sleep_debt_h), dec: 1, agg: "avg", group: "Sleep" },
  { id: "ctl", src: "day", label: "Fitness (CTL)", unit: "", get: (r) => v(r.L_ctl), dec: 1, agg: "avg", group: "Daily load" },
  { id: "atl", src: "day", label: "Fatigue (ATL)", unit: "", get: (r) => v(r.L_atl), dec: 1, agg: "avg", group: "Daily load" },
  { id: "tsb", src: "day", label: "Form (TSB)", unit: "", get: (r) => v(r.L_tsb), dec: 1, agg: "avg", group: "Daily load" },
  { id: "day_load", src: "day", label: "Daily load (Pulse)", unit: "", get: (r) => v(r.L_load), agg: "sum", group: "Daily load" },
  { id: "acwr", src: "day", label: "ACWR (Pulse)", unit: "", get: (r) => v(r.L_acwr), dec: 2, agg: "avg", group: "Daily load" },
  { id: "monotony", src: "day", label: "Monotony", unit: "", get: (r) => v(r.L_monotony), dec: 2, agg: "avg", group: "Daily load" },
  { id: "strain", src: "day", label: "Strain", unit: "", get: (r) => v(r.L_strain), agg: "avg", group: "Daily load" },
  { id: "g_acute", src: "day", label: "Acute load (Garmin)", unit: "", get: (r) => v(r.acute_load), agg: "avg", group: "Daily load" },
  { id: "g_chronic", src: "day", label: "Chronic load (Garmin)", unit: "", get: (r) => v(r.chronic_load), agg: "avg", group: "Daily load" },
];
const MI: Record<string, Metric> = Object.fromEntries(M.map((m) => [m.id, m]));

// ---------------------------------------------------------------- config
interface SeriesCfg { metric: string; agg: Agg; color: string; axis: 0 | 1 }
interface Cond { metric: string; op: ">=" | "<=" | "=" ; value: number }
interface ChartCfg {
  id: string;
  title: string;
  kind: "scatter" | "line" | "bar";
  x: string; // "date" or a metric id
  series: SeriesCfg[];
  sport: string; // "run" | "all" | activity type
  wtypes: string[];
  conds: Cond[];
  days: number; // 0 = all history
  group: "none" | "week" | "month" | "year";
  ma: number; // moving-average window in days, 0 = off
  trend: boolean;
  compare: "none" | "year" | "month";
  cumulative: boolean;
  wide: boolean;
}
interface Tab { id: string; name: string; charts: ChartCfg[] }
interface Store { tabs: Tab[]; active: string }

const PALETTE = [C.cyan, C.violet, C.amber, C.green, C.coral, "#ff8fb1", "#6b8cff", C.red];
const uid = () => Math.random().toString(36).slice(2, 10);
const newChart = (): ChartCfg => ({
  id: uid(), title: "", kind: "scatter", x: "date", series: [{ metric: "ef", agg: "avg", color: PALETTE[0], axis: 0 }],
  sport: "run", wtypes: [], conds: [], days: 365, group: "none", ma: 0, trend: false, compare: "none", cumulative: false, wide: false,
});

let store: Store = { tabs: [], active: "" };
let data: { acts: Row[]; days: Row[]; byDate: Map<string, Row>; types: string[] } | null = null;
const LS = "pulse.customCharts";

async function loadStore() {
  let s: any = null;
  try { s = canSync() ? await call("charts_get") : JSON.parse(localStorage.getItem(LS) || "null"); } catch { s = null; }
  if (!s || !Array.isArray(s.tabs) || !s.tabs.length) s = { tabs: [{ id: uid(), name: t("Dashboard"), charts: [] }], active: "" };
  s.tabs.forEach((tb: Tab) => (tb.charts = (tb.charts ?? []).map((c) => ({ ...newChart(), ...c }))));
  if (!s.tabs.some((tb: Tab) => tb.id === s.active)) s.active = s.tabs[0].id;
  store = s;
}
async function saveStore() {
  const json = JSON.stringify(store);
  try { localStorage.setItem(LS, json); } catch {}
  if (canSync()) {
    try { await call("charts_save", { data: json }); } catch (e) { console.error("charts_save", e); }
  }
}

async function loadData() {
  const d = await call<Row>("chart_data");
  const byDate = new Map<string, Row>();
  const put = (rows: Row[], prefix: string) => rows.forEach((r) => {
    const o = byDate.get(r.date) ?? { date: r.date };
    for (const k in r) if (k !== "date") o[prefix + k] = r[k];
    byDate.set(r.date, o);
  });
  put(d.daily ?? [], "");
  put(d.load ?? [], "L_");
  put(d.body ?? [], "B_");
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const acts: Row[] = d.activities ?? [];
  const types = [...new Set(acts.map((a) => a.type).filter(Boolean))].sort() as string[];
  data = { acts, days, byDate, types };
}

// ---------------------------------------------------------------- formatting
const mmss = (min: number) => {
  const s = Math.round(min * 60);
  return `${Math.floor(s / 60)}:${String(Math.abs(s % 60)).padStart(2, "0")}`;
};
const hmm = (min: number) => {
  if (Math.abs(min) < 60) return mmss(min);
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};
function fmtVal(m: Metric | undefined, x: number | null | undefined, agg?: Agg): string {
  if (x == null || Number.isNaN(x)) return "–";
  if (!m) return String(x);
  if (agg === "count") return String(Math.round(x));
  if (m.fmt === "pace") return mmss(x) + " /km";
  if (m.fmt === "dur") return hmm(x);
  return x.toFixed(m.dec ?? 0) + (m.unit ? " " + m.unit : "");
}
const mLabel = (m?: Metric) => (m ? t(m.label) : "");
const AGG_LABEL: Record<Agg, string> = { avg: "Average", sum: "Total", max: "Max", min: "Min", count: "Count" };
const seriesName = (s: SeriesCfg, grouped: boolean) => {
  const m = MI[s.metric];
  if (!m) return s.metric;
  if (s.metric === "count") return t("Activities");
  return grouped ? `${mLabel(m)} (${t(AGG_LABEL[s.agg]).toLowerCase()})` : mLabel(m);
};
/** Parse a condition value typed in display units ("4:45" for paces and durations). */
function parseVal(s: string): number {
  const p = s.trim().split(":").map(Number);
  if (p.length === 2 && p.every((n) => !Number.isNaN(n))) return p[0] + p[1] / 60;
  if (p.length === 3 && p.every((n) => !Number.isNaN(n))) return p[0] * 60 + p[1] + p[2] / 60;
  return Number(s.replace(",", "."));
}
const showVal = (m: Metric | undefined, x: number) => (m && (m.fmt === "pace" || m.fmt === "dur") ? (m.fmt === "dur" ? hmm(x) : mmss(x)) : String(x));

// ---------------------------------------------------------------- computation
const DAY = 86400000;
const ms = (d: string) => Date.parse(d + "T00:00:00Z");
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
function bucket(d: string, g: ChartCfg["group"]): string {
  if (g === "month") return d.slice(0, 7) + "-01";
  if (g === "year") return d.slice(0, 4) + "-01-01";
  if (g === "week") {
    const t0 = ms(d), dow = (new Date(t0).getUTCDay() + 6) % 7; // Monday = 0
    return iso(t0 - dow * DAY);
  }
  return d;
}
function nextBucket(d: string, g: ChartCfg["group"]): string {
  const dt = new Date(ms(d));
  if (g === "week") return iso(ms(d) + 7 * DAY);
  if (g === "month") { dt.setUTCMonth(dt.getUTCMonth() + 1); return iso(dt.getTime()); }
  if (g === "year") { dt.setUTCFullYear(dt.getUTCFullYear() + 1); return iso(dt.getTime()); }
  return iso(ms(d) + DAY);
}
function aggregate(vals: number[], agg: Agg): number | null {
  if (agg === "count") return vals.length;
  if (!vals.length) return null;
  if (agg === "sum") return vals.reduce((a, b) => a + b, 0);
  if (agg === "max") return Math.max(...vals);
  if (agg === "min") return Math.min(...vals);
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}
function since(cfg: ChartCfg): string {
  return cfg.days ? iso(Date.now() - cfg.days * DAY) : "0000-00-00";
}
function filteredActs(cfg: ChartCfg): Row[] {
  const from = since(cfg);
  return data!.acts.filter((a) => {
    if (a.date < from) return false;
    if (cfg.sport === "run" ? !(a.type ?? "").includes("run") : cfg.sport !== "all" && a.type !== cfg.sport) return false;
    if (cfg.wtypes.length && !cfg.wtypes.includes(a.wtype ?? "unknown")) return false;
    for (const c of cfg.conds) {
      const m = MI[c.metric];
      if (!m || Number.isNaN(c.value)) continue;
      const x = m.src === "act" ? m.get(a) : m.get(data!.byDate.get(a.date) ?? {});
      if (x == null) return false;
      if (c.op === ">=" && !(x >= c.value)) return false;
      if (c.op === "<=" && !(x <= c.value)) return false;
      if (c.op === "=" && Math.abs(x - c.value) > 1e-9 && Math.round(x) !== Math.round(c.value)) return false;
    }
    return true;
  });
}
interface Pt { d: string; x?: number; y: number; r?: Row }
/** Raw points of one series on a date axis. */
function rawPoints(cfg: ChartCfg, m: Metric, acts: Row[]): Pt[] {
  if (m.src === "act") return acts.map((a) => ({ d: a.date, y: m.get(a) as number, r: a })).filter((p) => p.y != null && !Number.isNaN(p.y));
  const from = since(cfg);
  return data!.days.filter((r) => r.date >= from).map((r) => ({ d: r.date, y: m.get(r) as number })).filter((p) => p.y != null && !Number.isNaN(p.y));
}
function grouped(cfg: ChartCfg, pts: Pt[], agg: Agg): Pt[] {
  if (cfg.group === "none") return pts;
  const by = new Map<string, number[]>();
  pts.forEach((p) => { const k = bucket(p.d, cfg.group); (by.get(k) ?? by.set(k, []).get(k)!).push(p.y); });
  // sums and counts: empty buckets are real zeros (a week without runs), averages stay gaps
  if ((agg === "sum" || agg === "count") && by.size) {
    const first = cfg.days ? bucket(since(cfg), cfg.group) : [...by.keys()].sort()[0];
    const last = bucket(iso(Date.now()), cfg.group);
    for (let k = first; k <= last; k = nextBucket(k, cfg.group)) if (!by.has(k)) by.set(k, []);
  }
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, vals]) => ({ d, y: aggregate(vals, agg) as number })).filter((p) => p.y != null);
}
function cumulate(pts: Pt[]): Pt[] {
  let s = 0;
  return pts.map((p) => ({ ...p, y: (s += p.y) }));
}
/** Time-based moving average: mean of the points in the trailing `days` window. */
function movingAvg(pts: Pt[], days: number): Pt[] {
  const out: Pt[] = [];
  let lo = 0, sum = 0;
  const ts = pts.map((p) => ms(p.d));
  for (let i = 0; i < pts.length; i++) {
    sum += pts[i].y;
    while (ts[i] - ts[lo] >= days * DAY) sum -= pts[lo++].y;
    if (i + 1 < pts.length && pts[i + 1].d === pts[i].d) continue; // one value per day
    out.push({ d: pts[i].d, y: sum / (i - lo + 1) });
  }
  return out;
}
function linreg(xy: [number, number][]): { a: number; b: number; r2: number } | null {
  const n = xy.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  xy.forEach(([x, y]) => { sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; });
  const den = n * sxx - sx * sx;
  if (!den) return null;
  const b = (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;
  const r = (n * sxy - sx * sy) / Math.sqrt(den * (n * syy - sy * sy) || 1);
  return { a, b, r2: r * r };
}

// ---------------------------------------------------------------- option builder
const ref = (d: string, mode: "year" | "month") => (mode === "year" ? ms("2000" + d.slice(4)) : Number(d.slice(8, 10)));
function segKey(d: string, mode: "year" | "month") {
  return mode === "year" ? d.slice(0, 4) : d.slice(0, 7);
}
function monthName(key: string) {
  const [y, mo] = key.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString(getLang() === "it" ? "it-IT" : "en-GB", { month: "short", year: "numeric" });
}

function axisFor(cfg: ChartCfg, side: 0 | 1): any {
  const ss = cfg.series.filter((s) => (s.axis ?? 0) === side);
  if (!ss.length) return null;
  const m = MI[ss[0].metric];
  const count = ss[0].agg === "count" && cfg.group !== "none";
  const pace = !count && ss.every((s) => MI[s.metric]?.fmt === "pace");
  const dur = !count && ss.every((s) => MI[s.metric]?.fmt === "dur");
  return {
    type: "value", scale: !(cfg.kind === "bar" || cfg.cumulative), inverse: pace, position: side ? "right" : "left",
    name: ss.length === 1 ? (count ? t("Count") : m?.unit && !pace && !dur ? m.unit : "") : "",
    nameTextStyle: { color: C.text3 },
    splitLine: side ? { show: false } : undefined,
    axisLabel: { formatter: (x: number) => (pace ? mmss(x) : dur ? hmm(x) : Math.abs(x) >= 1000 ? (x / 1000).toFixed(x % 1000 ? 1 : 0) + "k" : String(+x.toFixed(3))) },
  };
}

function buildOption(cfg: ChartCfg): { option: any; note: string } {
  const acts = filteredActs(cfg);
  const xy = cfg.x !== "date" && MI[cfg.x];
  const series: any[] = [];
  const notes: string[] = [];
  const mode = cfg.compare !== "none" && !xy ? cfg.compare : null;
  const isGrouped = cfg.group !== "none" && !xy;
  const yAxes = [axisFor(cfg, 0), axisFor(cfg, 1)].filter(Boolean);
  const axisIndex = (s: SeriesCfg) => (yAxes.length > 1 ? s.axis ?? 0 : 0);
  const type = cfg.kind === "bar" ? "bar" : cfg.kind === "line" ? "line" : "scatter";
  const nAct = new Set<number>();

  cfg.series.forEach((s, si) => {
    const m = MI[s.metric];
    if (!m) return;
    const color = s.color || PALETTE[si % PALETTE.length];
    const name = seriesName(s, isGrouped);
    // ---------- metric vs metric scatter
    if (xy) {
      const xm = xy as Metric;
      const basis = m.src === "act" || xm.src === "act" ? acts.map((a) => ({ d: a.date, r: a, day: data!.byDate.get(a.date) ?? {} })) :
        data!.days.filter((r) => r.date >= since(cfg)).map((r) => ({ d: r.date, r: undefined as Row | undefined, day: r }));
      const pts = basis.map((b) => ({
        d: b.d, r: b.r,
        x: xm.src === "act" ? xm.get(b.r!) : xm.get(b.day),
        y: m.src === "act" ? m.get(b.r!) : m.get(b.day),
      })).filter((p) => p.x != null && p.y != null) as Pt[];
      pts.forEach((p) => p.r && nAct.add(p.r.activity_id));
      // newer points are brighter so trends over time are visible in an x–y cloud
      const t0 = pts.length ? ms(pts[0].d) : 0, t1 = pts.length ? ms(pts[pts.length - 1].d) : 1;
      series.push({
        name, type: "scatter", yAxisIndex: axisIndex(s), symbolSize: 8,
        data: pts.map((p) => ({ value: [p.x, p.y], d: p.d, r: p.r, itemStyle: { color, opacity: 0.25 + 0.75 * ((ms(p.d) - t0) / (t1 - t0 || 1)) } })),
        itemStyle: { color },
      });
      if (cfg.trend) {
        const lr = linreg(pts.map((p) => [p.x!, p.y]));
        if (lr) {
          const xs = pts.map((p) => p.x!), x0 = Math.min(...xs), x1 = Math.max(...xs);
          series.push({ name: `${name} · ${t("trend")}`, type: "line", yAxisIndex: axisIndex(s), showSymbol: false, data: [[x0, lr.a + lr.b * x0], [x1, lr.a + lr.b * x1]],
            lineStyle: { color, type: "dashed", width: 2 }, itemStyle: { color }, tooltip: { show: false } });
          notes.push(`${name}: R² ${lr.r2.toFixed(2)}`);
        }
      }
      return;
    }
    // ---------- date axis
    let pts = grouped(cfg, rawPoints(cfg, m, acts), isGrouped ? s.agg : "avg");
    if (m.src === "act" && !isGrouped) pts.forEach((p) => p.r && nAct.add(p.r.activity_id));
    if (m.src === "act" && isGrouped) acts.forEach((a) => nAct.add(a.activity_id));
    const segs: [string, Pt[]][] = mode
      ? (() => {
          const by = new Map<string, Pt[]>();
          pts.forEach((p) => { const k = segKey(p.d, mode); (by.get(k) ?? by.set(k, []).get(k)!).push(p); });
          let e = [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
          if (mode === "month") e = e.slice(-6);
          return e;
        })()
      : [["", pts]];
    segs.forEach(([key, sp], k) => {
      if (cfg.cumulative) sp = cumulate(sp);
      const last = k === segs.length - 1;
      const sName = mode ? `${cfg.series.length > 1 ? name + " · " : ""}${mode === "month" ? monthName(key) : key}` : name;
      // in overlays the latest period is bright, older ones fade
      const segColor = mode ? (cfg.series.length > 1 ? color : PALETTE[(segs.length - 1 - k) % PALETTE.length]) : color;
      const op = mode ? (last ? 1 : Math.max(0.35, 1 - (segs.length - 1 - k) * 0.18)) : 1;
      const X = (d: string) => (mode ? ref(d, mode) : d);
      const pd = sp.map((p) => ({ value: [X(p.d), p.y], d: p.d, r: p.r }));
      const showRaw = !(cfg.ma && type === "line");
      const common = { name: sName, yAxisIndex: axisIndex(s), itemStyle: { color: segColor, opacity: op } };
      if (type === "scatter") series.push({ ...common, type, data: pd, symbolSize: cfg.ma ? 6 : 8, itemStyle: { color: segColor, opacity: cfg.ma ? 0.45 * op : 0.85 * op } });
      else if (type === "bar") series.push({ ...common, type, data: pd, barMaxWidth: 18, barGap: mode ? "10%" : "20%", itemStyle: { color: segColor, opacity: op, borderRadius: [3, 3, 0, 0] } });
      else if (showRaw) series.push({ ...common, type, data: pd, showSymbol: pd.length < 60, symbolSize: 5, smooth: 0.2, connectNulls: true,
        lineStyle: { color: segColor, width: last || !mode ? 2 : 1.5, opacity: op, shadowColor: segColor, shadowBlur: last ? 8 : 0 } });
      if (cfg.ma && !cfg.cumulative) {
        const mv = movingAvg(sp, cfg.ma);
        series.push({ name: showRaw ? `${sName} · ${t("moving avg")} ${cfg.ma} ${t("days")}` : sName, type: "line", yAxisIndex: axisIndex(s), showSymbol: false, smooth: 0.3,
          data: mv.map((p) => ({ value: [X(p.d), p.y], d: p.d })), lineStyle: { color: segColor, width: 2.5, opacity: op, shadowColor: segColor, shadowBlur: 10 }, itemStyle: { color: segColor } });
        if (!showRaw && type === "line") series.push({ ...common, name: `${sName} ·`, type: "line", data: pd, showSymbol: false, lineStyle: { color: segColor, width: 1, opacity: 0.25 }, tooltip: { show: false } });
      }
      if (cfg.trend && sp.length >= 3) {
        const lr = linreg(sp.map((p) => [mode ? (ref(p.d, mode) as number) : ms(p.d), p.y]));
        if (lr) {
          const xs = sp.map((p) => (mode ? (ref(p.d, mode) as number) : ms(p.d))), x0 = Math.min(...xs), x1 = Math.max(...xs);
          series.push({ name: `${sName} · ${t("trend")}`, type: "line", yAxisIndex: axisIndex(s), showSymbol: false, data: [[x0, lr.a + lr.b * x0], [x1, lr.a + lr.b * x1]],
            lineStyle: { color: segColor, type: "dashed", width: 1.5, opacity: op }, itemStyle: { color: segColor }, tooltip: { show: false } });
          if (!mode) {
            const perMonth = lr.b * 30.44 * DAY;
            notes.push(`${name}: ${perMonth >= 0 ? "+" : ""}${m.fmt === "pace" || m.fmt === "dur" ? (perMonth < 0 ? "-" : "") + mmss(Math.abs(perMonth)) : (+Math.abs(perMonth).toPrecision(2) === 0 ? "0" : Number(perMonth.toPrecision(2)).toString())} / ${t("month")}`);
          }
        }
      }
    });
  });

  if (nAct.size) notes.unshift(`${nAct.size} ${t("activities")}`);
  const xm = xy ? (xy as Metric) : null;
  const xAxis: any = xm
    ? { type: "value", scale: true, inverse: xm.fmt === "pace", name: mLabel(xm) + (xm.unit && xm.fmt !== "pace" ? ` (${xm.unit})` : ""), nameLocation: "middle", nameGap: 26, nameTextStyle: { color: C.text3 },
        splitLine: { lineStyle: { color: C.grid } }, axisLabel: { formatter: (x: number) => (xm.fmt === "pace" ? mmss(x) : xm.fmt === "dur" ? hmm(x) : String(+x.toFixed(3))) } }
    : mode === "month"
      ? { type: "value", min: 1, max: 31, interval: 5, name: t("day of month"), nameLocation: "middle", nameGap: 26, nameTextStyle: { color: C.text3 }, splitLine: { show: false } }
      : mode === "year"
        ? { type: "time", min: ms("2000-01-01"), max: ms("2000-12-31"), axisLabel: { formatter: (x: number) => new Date(x).toLocaleDateString(getLang() === "it" ? "it-IT" : "en-GB", { month: "short", timeZone: "UTC" }) } }
        : { type: "time" };

  const metricOfSeries = (sname: string) => {
    const s = cfg.series.find((c) => sname === seriesName(c, isGrouped) || sname.startsWith(seriesName(c, isGrouped) + " ·")) ?? (cfg.series.length === 1 ? cfg.series[0] : undefined);
    return s ? { m: MI[s.metric], agg: isGrouped ? s.agg : undefined } : { m: undefined, agg: undefined };
  };
  const dateLabel = (d: string) => {
    const loc = getLang() === "it" ? "it-IT" : "en-GB";
    const dt = new Date(ms(d));
    if (isGrouped && cfg.group === "week") return `${t("week of")} ${dt.toLocaleDateString(loc, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
    if (isGrouped && cfg.group === "month") return dt.toLocaleDateString(loc, { month: "long", year: "numeric", timeZone: "UTC" });
    if (isGrouped && cfg.group === "year") return d.slice(0, 4);
    return dt.toLocaleDateString(loc, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  };
  const tooltip: any = type === "scatter" || xm
    ? {
        trigger: "item",
        formatter: (p: any) => {
          const dd = p.data?.d, r = p.data?.r;
          const head = `${dd ? dateLabel(dd) : ""}${r?.name ? `<br/><b>${r.name}</b>` : ""}`;
          if (xm) {
            const { m } = metricOfSeries(p.seriesName);
            return `${head}<br/>${mLabel(xm)}: ${fmtVal(xm, p.value[0])}<br/>${mLabel(m)}: ${fmtVal(m, p.value[1])}`;
          }
          const { m, agg } = metricOfSeries(p.seriesName);
          return `${head}<br/>${p.marker}${p.seriesName}: <b>${fmtVal(m, p.value[1], agg)}</b>`;
        },
      }
    : {
        trigger: "axis",
        formatter: (ps: any[]) => {
          const items = ps.filter((p) => p.value && p.value[1] != null && !String(p.seriesName).endsWith(" ·"));
          if (!items.length) return "";
          const d0 = items[0].data?.d;
          const head = mode ? (mode === "year" ? new Date(items[0].value[0]).toLocaleDateString(getLang() === "it" ? "it-IT" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : `${t("day")} ${items[0].value[0]}`) : d0 ? dateLabel(d0) : "";
          return `${head}<br/>${items.map((p) => { const { m, agg } = metricOfSeries(p.seriesName); return `${p.marker}${p.seriesName}: <b>${fmtVal(m, p.value[1], agg)}</b>`; }).join("<br/>")}`;
        },
      };

  // single metric without overlays: the card title already names it, so no legend
  const legendNames = cfg.series.length > 1 || mode ? series.map((s) => s.name).filter((n) => n && !String(n).endsWith(" ·") && !String(n).endsWith(t("trend"))) : [];
  return {
    option: {
      animationDuration: 500,
      grid: { left: 56, right: yAxes.length > 1 ? 56 : 20, top: legendNames.length > 1 ? 38 : 22, bottom: xm || mode === "month" ? 44 : 30 },
      legend: legendNames.length > 1 ? { data: legendNames, top: 0, type: "scroll" } : undefined,
      tooltip, xAxis, yAxis: yAxes.length ? yAxes : [{ type: "value" }], series,
      dataZoom: !mode && !xm && !isGrouped ? [{ type: "inside", filterMode: "none" }] : undefined,
    },
    note: notes.join(" · "),
  };
}

// ---------------------------------------------------------------- rendering
const inst = new Map<string, echarts.ECharts>();
function disposeAllMine() {
  inst.forEach((c) => c.dispose());
  inst.clear();
}
window.addEventListener("resize", () => inst.forEach((c) => c.resize()));

let openActivity: (id: number) => void = () => {};
function draw(el: HTMLElement, cfg: ChartCfg, key: string, noteEl?: HTMLElement | null) {
  inst.get(key)?.dispose();
  const c = echarts.init(el, "pulse", { renderer: "canvas" });
  inst.set(key, c);
  if (!cfg.series.length) {
    if (noteEl) noteEl.textContent = t("Add at least one metric.");
    return;
  }
  const { option, note } = buildOption(cfg);
  if (!option.series.length || option.series.every((s: any) => !s.data?.length)) {
    c.setOption({ graphic: { type: "text", left: "center", top: "middle", style: { text: t("No data for these filters"), fill: C.text3, fontSize: 13 } } });
  } else c.setOption(option);
  if (noteEl) noteEl.textContent = note;
  c.on("click", (p: any) => { const id = p.data?.r?.activity_id; if (id) openActivity(id); });
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));
function autoTitle(cfg: ChartCfg) {
  const ys = cfg.series.map((s) => mLabel(MI[s.metric])).join(", ");
  const base = cfg.x !== "date" && MI[cfg.x] ? `${ys} vs ${mLabel(MI[cfg.x])}` : ys;
  const cmp = cfg.compare === "year" ? ` · ${t("year vs year")}` : cfg.compare === "month" ? ` · ${t("month vs month")}` : "";
  return base + cmp;
}
function filterSummary(cfg: ChartCfg) {
  const anyAct = cfg.series.some((s) => MI[s.metric]?.src === "act") || MI[cfg.x]?.src === "act";
  const parts: string[] = [PERIODS.find((p) => p[0] === cfg.days)?.[1] ? t(PERIODS.find((p) => p[0] === cfg.days)![1]) : `${cfg.days} ${t("days")}`];
  if (anyAct) {
    parts.push(cfg.sport === "run" ? t("Runs") : cfg.sport === "all" ? t("All activities") : sportLabel(cfg.sport));
    if (cfg.wtypes.length) parts.push(cfg.wtypes.map(wLabel).join(", "));
    cfg.conds.forEach((c) => { const m = MI[c.metric]; if (m) parts.push(`${mLabel(m)} ${c.op === ">=" ? "≥" : c.op === "<=" ? "≤" : "="} ${showVal(m, c.value)}${m.unit && m.fmt !== "pace" ? " " + m.unit : ""}`); });
  }
  if (cfg.group !== "none" && cfg.x === "date") parts.push(t(GROUPS.find((g) => g[0] === cfg.group)![1]));
  if (cfg.ma) parts.push(`${t("moving avg")} ${cfg.ma} ${t("days")}`);
  if (cfg.cumulative) parts.push(t("cumulative"));
  return parts.join(" · ");
}

const PERIODS: [number, string][] = [[30, "Last 30 days"], [90, "Last 90 days"], [182, "Last 6 months"], [365, "Last year"], [730, "Last 2 years"], [1095, "Last 3 years"], [0, "All history"]];
const GROUPS: [ChartCfg["group"], string][] = [["none", "Each activity / day"], ["week", "By week"], ["month", "By month"], ["year", "By year"]];
const MAS: [number, string][] = [[0, "Off"], [7, "7 days"], [14, "14 days"], [28, "28 days"], [42, "42 days"], [90, "90 days"]];

let root: HTMLElement;
let headerHtml = "";
let afterRender: (el: HTMLElement) => void = () => {};

export async function customChartsView(el: HTMLElement, opts: { header: string; openActivity: (id: number) => void; afterRender?: (el: HTMLElement) => void }) {
  root = el;
  headerHtml = opts.header;
  openActivity = opts.openActivity;
  afterRender = opts.afterRender ?? (() => {});
  disposeAllMine();
  await Promise.all([loadData(), loadStore()]);
  renderPage();
}

function activeTab(): Tab {
  return store.tabs.find((x) => x.id === store.active) ?? store.tabs[0];
}

let confirmDel = "";
function renderPage() {
  disposeAllMine();
  const tab = activeTab();
  root.innerHTML = `${headerHtml}
    <div class="cc-bar">
      <div class="cc-tabs">
        ${store.tabs.map((tb) => `<span class="cc-tab ${tb.id === tab.id ? "on" : ""}" data-tab="${tb.id}">${esc(tb.name)}</span>`).join("")}
        <span class="cc-tab add" id="cc-addtab" title="${t("New tab")}">+</span>
      </div>
      <div class="cc-tools">
        <button class="btn ghost sm" id="cc-rename">${t("Rename tab")}</button>
        ${store.tabs.length > 1 ? `<button class="btn ghost sm ${confirmDel === tab.id ? "danger" : ""}" id="cc-deltab">${confirmDel === tab.id ? t("Click again to delete") : t("Delete tab")}</button>` : ""}
        <button class="btn sm" id="cc-new">+ ${t("New chart")}</button>
      </div>
    </div>
    ${tab.charts.length ? `<div class="cc-grid">${tab.charts.map((c, i) => `
      <div class="card cc-card ${c.wide ? "wide" : ""}" data-i="${i}">
        <div class="cc-head"><div><h3>${esc(c.title || autoTitle(c))}</h3><div class="cc-sum">${esc(filterSummary(c))}</div></div>
          <div class="cc-icons">
            <span data-act="left" title="${t("Move left")}">←</span><span data-act="right" title="${t("Move right")}">→</span>
            <span data-act="edit" title="${t("Edit")}">✎</span><span data-act="dup" title="${t("Duplicate")}">⧉</span>
            <span data-act="move" title="${t("Move to tab")}">⇄</span><span data-act="del" title="${t("Delete")}" class="${confirmDel === c.id ? "danger" : ""}">${confirmDel === c.id ? t("Delete?") : "✕"}</span>
          </div></div>
        <div class="chart" id="cc-c-${c.id}"></div>
        <div class="cc-note" id="cc-n-${c.id}"></div>
      </div>`).join("")}</div>`
      : `<div class="card cc-empty"><h3>${t("No charts in this tab yet")}</h3>
         <p>${t("Build your own chart: pick one or more metrics (per activity or daily wellness), filter the activities (e.g. runs of 15 km or more), choose scatter, line or bars, group by week or month, add a moving average or a trend line, and compare years or months on top of each other.")}</p>
         <button class="btn" id="cc-new2">+ ${t("New chart")}</button></div>`}`;
  afterRender(root);
  tab.charts.forEach((c) => draw(document.getElementById(`cc-c-${c.id}`)!, c, c.id, document.getElementById(`cc-n-${c.id}`)));

  root.querySelectorAll<HTMLElement>("[data-tab]").forEach((b) => b.addEventListener("click", () => { store.active = b.dataset.tab!; confirmDel = ""; saveStore(); renderPage(); }));
  root.querySelector("#cc-addtab")?.addEventListener("click", () => {
    const tb: Tab = { id: uid(), name: `${t("Tab")} ${store.tabs.length + 1}`, charts: [] };
    store.tabs.push(tb);
    store.active = tb.id;
    saveStore();
    renderPage();
    renameTab();
  });
  root.querySelector("#cc-rename")?.addEventListener("click", renameTab);
  root.querySelector("#cc-deltab")?.addEventListener("click", () => {
    if (confirmDel !== tab.id) { confirmDel = tab.id; renderPage(); return; }
    store.tabs = store.tabs.filter((x) => x.id !== tab.id);
    store.active = store.tabs[0].id;
    confirmDel = "";
    saveStore();
    renderPage();
  });
  const newC = () => openEditor(newChart(), (c) => { activeTab().charts.push(c); saveStore(); renderPage(); });
  root.querySelector("#cc-new")?.addEventListener("click", newC);
  root.querySelector("#cc-new2")?.addEventListener("click", newC);
  root.querySelectorAll<HTMLElement>(".cc-card").forEach((card) => {
    const i = Number(card.dataset.i);
    card.querySelectorAll<HTMLElement>("[data-act]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const list = activeTab().charts, c = list[i];
      const act = b.dataset.act;
      if (act !== "del") confirmDel = "";
      if (act === "left" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      else if (act === "right" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      else if (act === "dup") list.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(c)), id: uid() });
      else if (act === "edit") return openEditor(JSON.parse(JSON.stringify(c)), (n) => { list[i] = n; saveStore(); renderPage(); });
      else if (act === "move") return openMove(i);
      else if (act === "del") {
        if (confirmDel !== c.id) { confirmDel = c.id; return renderPage(); }
        list.splice(i, 1);
        confirmDel = "";
      }
      saveStore();
      renderPage();
    }));
  });
}

function renameTab() {
  const tab = activeTab();
  const pill = root.querySelector<HTMLElement>(`[data-tab="${tab.id}"]`);
  if (!pill) return;
  const inp = document.createElement("input");
  inp.className = "cc-tabname";
  inp.value = tab.name;
  pill.replaceWith(inp);
  inp.focus();
  inp.select();
  let done = false;
  const commit = () => {
    if (done) return;
    done = true;
    tab.name = inp.value.trim() || tab.name;
    saveStore();
    renderPage();
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { done = true; renderPage(); } });
  inp.addEventListener("blur", commit);
}

const modal = () => document.getElementById("modal")!;
const modalBg = () => document.getElementById("modal-bg")!;
function closeModal() {
  inst.get("__preview")?.dispose();
  inst.delete("__preview");
  modalBg().classList.remove("open");
  modal().className = "modal";
}

function openMove(i: number) {
  const tab = activeTab();
  modal().className = "modal";
  modal().innerHTML = `<h2>${t("Move to tab")}</h2>
    <div class="cc-movelist">${store.tabs.filter((x) => x.id !== tab.id).map((x) => `<div class="cc-moveto" data-to="${x.id}">${esc(x.name)}</div>`).join("") || `<div class="muted">${t("Create another tab first.")}</div>`}</div>
    <div class="modal-actions"><button class="btn ghost" id="cc-mcancel">${t("Cancel")}</button></div>`;
  modalBg().classList.add("open");
  modal().querySelector("#cc-mcancel")!.addEventListener("click", closeModal);
  modal().querySelectorAll<HTMLElement>("[data-to]").forEach((b) => b.addEventListener("click", () => {
    const [c] = tab.charts.splice(i, 1);
    store.tabs.find((x) => x.id === b.dataset.to)!.charts.push(c);
    saveStore();
    closeModal();
    renderPage();
  }));
}

// ---------------------------------------------------------------- editor
function metricOptions(sel: string, filter: (m: Metric) => boolean = () => true, extra = "") {
  const groups = new Map<string, Metric[]>();
  M.filter(filter).forEach((m) => (groups.get(`${m.src}|${m.group}`) ?? groups.set(`${m.src}|${m.group}`, []).get(`${m.src}|${m.group}`)!).push(m));
  return extra + [...groups.entries()].map(([k, ms]) => {
    const [src, g] = k.split("|");
    return `<optgroup label="${t(src === "act" ? "Per activity" : "Daily")} · ${t(g)}">${ms.map((m) => `<option value="${m.id}" ${m.id === sel ? "selected" : ""}>${t(m.label)}</option>`).join("")}</optgroup>`;
  }).join("");
}
const opts = <T extends string | number>(list: [T, string][], sel: T) => list.map(([k, l]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${t(l)}</option>`).join("");
const seg = <T extends string>(name: string, list: [T, string][], sel: T) =>
  `<div class="ranges cc-seg" data-seg="${name}">${list.map(([k, l]) => `<span data-v="${k}" class="${k === sel ? "on" : ""}">${t(l)}</span>`).join("")}</div>`;

function openEditor(cfg: ChartCfg, onSave: (c: ChartCfg) => void) {
  modal().className = "modal cc-modal";
  modalBg().classList.add("open");

  const render = () => {
    const xy = cfg.x !== "date";
    const anyAct = cfg.series.some((s) => MI[s.metric]?.src === "act") || MI[cfg.x]?.src === "act";
    const grouped = cfg.group !== "none" && !xy;
    const keepScroll = modal().querySelector(".cc-form")?.scrollTop ?? 0;
    modal().innerHTML = `
      <div class="cc-ed">
        <div class="cc-form">
          <h2>${t("Chart")}</h2>
          <label>${t("Title")}<input id="ed-title" value="${esc(cfg.title)}" placeholder="${esc(autoTitle(cfg))}"/></label>
          <label>${t("Chart type")}</label>${seg("kind", [["scatter", "Scatter"], ["line", "Line"], ["bar", "Bars"]], cfg.kind)}
          <label>${t("X axis")}<select id="ed-x">${metricOptions(cfg.x, () => true, `<option value="date" ${cfg.x === "date" ? "selected" : ""}>${t("Date")}</option>`)}</select></label>

          <div class="cc-sec">${t("Metrics")}</div>
          ${cfg.series.map((s, i) => `
            <div class="cc-row" data-s="${i}">
              <input type="color" class="cc-color" value="${s.color}"/>
              <select class="cc-metric">${metricOptions(s.metric)}</select>
              ${grouped ? `<select class="cc-agg">${opts([["avg", "Average"], ["sum", "Total"], ["max", "Max"], ["min", "Min"], ["count", "Count"]] as [Agg, string][], s.agg)}</select>` : ""}
              ${cfg.series.length > 1 ? `<select class="cc-axis">${opts([[0, "Left axis"], [1, "Right axis"]] as [number, string][], s.axis ?? 0)}</select>` : ""}
              <span class="cc-x" data-rm="${i}">✕</span>
            </div>`).join("")}
          ${cfg.series.length < 6 ? `<span class="cc-link" id="ed-adds">+ ${t("Add metric")}</span>` : ""}

          <div class="cc-sec">${t("Time")}</div>
          <div class="cc-2">
            <label>${t("Period")}<select id="ed-days">${opts(PERIODS, cfg.days)}</select></label>
            ${xy ? "" : `<label>${t("Group")}<select id="ed-group">${opts(GROUPS, cfg.group)}</select></label>`}
            ${xy ? "" : `<label>${t("Compare")}<select id="ed-compare">${opts([["none", "No comparison"], ["year", "Year vs year"], ["month", "Month vs month"]] as [ChartCfg["compare"], string][], cfg.compare)}</select></label>`}
            ${xy ? "" : `<label>${t("Moving average")}<select id="ed-ma">${opts(MAS, cfg.ma)}</select></label>`}
          </div>
          <div class="cc-checks">
            <label class="cc-check"><input type="checkbox" id="ed-trend" ${cfg.trend ? "checked" : ""}/>${t("Trend line")}</label>
            ${xy ? "" : `<label class="cc-check"><input type="checkbox" id="ed-cum" ${cfg.cumulative ? "checked" : ""}/>${t("Cumulative")}</label>`}
            <label class="cc-check"><input type="checkbox" id="ed-wide" ${cfg.wide ? "checked" : ""}/>${t("Full width")}</label>
          </div>

          ${anyAct ? `
          <div class="cc-sec">${t("Activity filters")}</div>
          <label>${t("Sport")}<select id="ed-sport">
            <option value="run" ${cfg.sport === "run" ? "selected" : ""}>${t("Runs")}</option>
            <option value="all" ${cfg.sport === "all" ? "selected" : ""}>${t("All activities")}</option>
            ${data!.types.map((ty) => `<option value="${ty}" ${cfg.sport === ty ? "selected" : ""}>${esc(sportLabel(ty))}</option>`).join("")}
          </select></label>
          <label>${t("Workout type")} <span class="cc-hint">${cfg.wtypes.length ? "" : t("(all)")}</span></label>
          <div class="cc-wtypes">${WTYPE_ORDER.map((k) => `<span class="cc-wt ${cfg.wtypes.includes(k) ? "on" : ""}" data-wt="${k}" style="--wc:${WTYPES[k].color}">${wLabel(k)}</span>`).join("")}</div>
          <label>${t("Conditions")}</label>
          ${cfg.conds.map((c, i) => `
            <div class="cc-row" data-c="${i}">
              <select class="cc-cmetric">${metricOptions(c.metric)}</select>
              <select class="cc-op">${opts([[">=", "≥"], ["<=", "≤"], ["=", "="]] as [Cond["op"], string][], c.op)}</select>
              <input class="cc-val" value="${Number.isNaN(c.value) ? "" : showVal(MI[c.metric], c.value)}" placeholder="${MI[c.metric]?.fmt ? "m:ss" : MI[c.metric]?.unit ?? ""}"/>
              <span class="cc-unit">${MI[c.metric]?.fmt === "pace" ? "/km" : MI[c.metric]?.fmt ? "" : MI[c.metric]?.unit ?? ""}</span>
              <span class="cc-x" data-rmc="${i}">✕</span>
            </div>`).join("")}
          <span class="cc-link" id="ed-addc">+ ${t("Add condition")}</span>` : ""}
        </div>
        <div class="cc-prev">
          <h3>${esc(cfg.title || autoTitle(cfg))}</h3>
          <div class="cc-sum">${esc(filterSummary(cfg))}</div>
          <div class="chart" id="ed-chart"></div>
          <div class="cc-note" id="ed-note"></div>
          <div class="modal-actions"><button class="btn ghost" id="ed-cancel">${t("Cancel")}</button><button class="btn" id="ed-save">${t("Save chart")}</button></div>
        </div>
      </div>`;
    modal().querySelector(".cc-form")!.scrollTop = keepScroll;
    draw(modal().querySelector<HTMLElement>("#ed-chart")!, cfg, "__preview", modal().querySelector<HTMLElement>("#ed-note"));
    bind();
  };

  const q = <T extends HTMLElement = HTMLInputElement>(s: string) => modal().querySelector<T>(s);
  const bind = () => {
    q("#ed-title")!.addEventListener("input", (e) => {
      cfg.title = (e.target as HTMLInputElement).value;
      modal().querySelector(".cc-prev h3")!.textContent = cfg.title || autoTitle(cfg);
    });
    modal().querySelectorAll<HTMLElement>("[data-seg] span").forEach((b) => b.addEventListener("click", () => {
      (cfg as any)[b.parentElement!.dataset.seg!] = b.dataset.v;
      render();
    }));
    const onSel = (sel: string, f: (v: string) => void) => q<HTMLSelectElement>(sel)?.addEventListener("change", (e) => { f((e.target as HTMLSelectElement).value); render(); });
    onSel("#ed-x", (x) => { cfg.x = x; if (x !== "date") { cfg.kind = "scatter"; cfg.compare = "none"; cfg.cumulative = false; } });
    onSel("#ed-days", (x) => (cfg.days = Number(x)));
    onSel("#ed-group", (x) => {
      cfg.group = x as ChartCfg["group"];
      if (cfg.group !== "none") cfg.series.forEach((s) => (s.agg = MI[s.metric]?.agg ?? "avg"));
      if (cfg.group !== "none" && cfg.kind === "scatter") cfg.kind = "bar";
    });
    onSel("#ed-compare", (x) => {
      cfg.compare = x as ChartCfg["compare"];
      if (cfg.compare !== "none" && cfg.kind === "scatter") cfg.kind = "line";
      if (cfg.compare === "year" && cfg.days && cfg.days < 730) cfg.days = 0;
      if (cfg.compare === "month" && cfg.days && cfg.days < 182) cfg.days = 182;
    });
    onSel("#ed-ma", (x) => (cfg.ma = Number(x)));
    onSel("#ed-sport", (x) => (cfg.sport = x));
    const chk = (sel: string, f: (b: boolean) => void) => q(sel)?.addEventListener("change", (e) => { f((e.target as HTMLInputElement).checked); render(); });
    chk("#ed-trend", (b) => (cfg.trend = b));
    chk("#ed-cum", (b) => (cfg.cumulative = b));
    chk("#ed-wide", (b) => (cfg.wide = b));
    modal().querySelectorAll<HTMLElement>("[data-s]").forEach((row) => {
      const s = cfg.series[Number(row.dataset.s)];
      row.querySelector(".cc-color")!.addEventListener("change", (e) => { s.color = (e.target as HTMLInputElement).value; render(); });
      row.querySelector(".cc-metric")!.addEventListener("change", (e) => { s.metric = (e.target as HTMLSelectElement).value; s.agg = MI[s.metric]?.agg ?? "avg"; render(); });
      row.querySelector(".cc-agg")?.addEventListener("change", (e) => { s.agg = (e.target as HTMLSelectElement).value as Agg; render(); });
      row.querySelector(".cc-axis")?.addEventListener("change", (e) => { s.axis = Number((e.target as HTMLSelectElement).value) as 0 | 1; render(); });
    });
    modal().querySelectorAll<HTMLElement>("[data-rm]").forEach((b) => b.addEventListener("click", () => { cfg.series.splice(Number(b.dataset.rm), 1); render(); }));
    q("#ed-adds")?.addEventListener("click", () => {
      const used = new Set(cfg.series.map((s) => s.metric));
      const m = M.find((x) => !used.has(x.id) && x.id !== "count")!;
      cfg.series.push({ metric: m.id, agg: m.agg, color: PALETTE[cfg.series.length % PALETTE.length], axis: cfg.series.length ? 1 : 0 });
      render();
    });
    modal().querySelectorAll<HTMLElement>("[data-wt]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.wt!;
      cfg.wtypes = cfg.wtypes.includes(k) ? cfg.wtypes.filter((x) => x !== k) : [...cfg.wtypes, k];
      render();
    }));
    modal().querySelectorAll<HTMLElement>("[data-c]").forEach((row) => {
      const c = cfg.conds[Number(row.dataset.c)];
      row.querySelector(".cc-cmetric")!.addEventListener("change", (e) => { c.metric = (e.target as HTMLSelectElement).value; c.value = NaN; render(); });
      row.querySelector(".cc-op")!.addEventListener("change", (e) => { c.op = (e.target as HTMLSelectElement).value as Cond["op"]; render(); });
      row.querySelector(".cc-val")!.addEventListener("change", (e) => { c.value = parseVal((e.target as HTMLInputElement).value); render(); });
    });
    modal().querySelectorAll<HTMLElement>("[data-rmc]").forEach((b) => b.addEventListener("click", () => { cfg.conds.splice(Number(b.dataset.rmc), 1); render(); }));
    q("#ed-addc")?.addEventListener("click", () => { cfg.conds.push({ metric: "distance", op: ">=", value: NaN }); render(); });
    q("#ed-cancel")!.addEventListener("click", closeModal);
    q("#ed-save")!.addEventListener("click", () => {
      cfg.conds = cfg.conds.filter((c) => !Number.isNaN(c.value));
      closeModal();
      onSave(cfg);
    });
  };
  render();
}

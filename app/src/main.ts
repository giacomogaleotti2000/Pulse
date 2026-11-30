import "./style.css";
import { call, canSync, onEvent } from "./api";
import { band, C, chart, disposeAll, glowLine, ZONE_COLORS } from "./charts";
import { getLang, setLang, t, translateDom } from "./i18n";
import { DOCS, type MetricDoc } from "./metrics";
import { fundamentals } from "./guide";
import { customChartsView } from "./custom";
import { DOCS_IT } from "./metrics_it";
import { efHalves, efSeries, gapSpeeds } from "./gap";
import { WTYPES, WTYPE_ORDER, isRun, sportLabel, wChip, wColor, wLabel } from "./workouts";

const doc = (id: string): MetricDoc | undefined => (DOCS[id] ? (getLang() === "it" ? ({ ...DOCS[id], ...DOCS_IT[id] } as MetricDoc) : DOCS[id]) : undefined);

type Row = Record<string, any>;

// ---------------------------------------------------------------- formatting
const pace = (mps?: number | null) => {
  if (!mps || mps <= 0) return "–";
  const s = Math.round(1000 / mps);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const paceS = (s?: number | null) => (s ? pace(1000 / s) : "–");
const minkm = (mps?: number | null) => (mps ? 1000 / mps / 60 : null);
const hms = (s?: number | null) => {
  if (!s) return "–";
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
};
const num = (v: any, d = 0) => (v == null || Number.isNaN(v) ? "–" : Number(v).toFixed(d));
const km = (m?: number) => (m ? (m / 1000).toFixed(1) : "–");
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const minLabel = (v: number) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, "0")}`;

// ---------------------------------------------------------------- shell
const ICONS: Record<string, string> = {
  overview: '<path d="M3 13h4l3-8 4 16 3-8h4"/>',
  thresholds: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  zones: '<rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="13" height="4" rx="1"/><rect x="3" y="16" width="8" height="4" rx="1"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  activities: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  load: '<path d="M3 17l5-6 4 3 5-8 4 5"/><path d="M3 21h18"/>',
  trainings: '<path d="M6 4v16M18 4v16M3 8h3M3 16h3M18 8h3M18 16h3M6 12h12"/>',
  predictions: '<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="3"/>',
  body: '<path d="M12 21s-7-4.5-9-9.5C1.5 7 5 3 8.5 4.5 10.5 5.3 12 7 12 7s1.5-1.7 3.5-2.5C19 3 22.5 7 21 11.5 19 16.5 12 21 12 21z"/>',
  custom: '<path d="M4 20V4M4 20h16"/><path d="M7 15l4-5 3 3 5-6"/><circle cx="19" cy="7" r="1.2"/>',
  lab: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  methods: '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/>',
};
const PAGES: [string, string][] = [
  ["overview", "Overview"], ["predictions", "Predictions"], ["thresholds", "Thresholds"], ["zones", "Zones"], ["load", "Load"], ["trainings", "Trainings"], ["calendar", "Calendar"], ["activities", "Activities"],
  ["body", "Body"], ["custom", "Custom charts"], ["lab", "Lab"], ["methods", "Methods"],
];

document.querySelector("#app")!.innerHTML = `
  <aside class="side">
    <div class="brand"><span class="dot"></span>PULSE</div>
    <div class="who" id="who"><div class="avatar" id="who-av">·</div><div class="who-name" id="who-name">…</div><span class="chev">▾</span></div>
    <div class="who-menu" id="who-menu"></div>
    ${PAGES.map(([id, label]) => `<div class="nav" data-page="${id}"><svg viewBox="0 0 24 24">${ICONS[id]}</svg>${label}</div>`).join("")}
    <div class="spacer"></div>
    <div class="lang"><span data-lang="en" class="${getLang() === "en" ? "on" : ""}">EN</span><span data-lang="it" class="${getLang() === "it" ? "on" : ""}">IT</span></div>

  </aside>
  <main class="main" id="main"></main>
  <div class="drawer-bg" id="drawer-bg"></div>
  <aside class="drawer" id="drawer"></aside>
  <div class="console" id="console"></div>
  <div class="modal-bg" id="modal-bg"><div class="modal" id="modal"></div></div>`;

document.querySelectorAll<HTMLElement>(".nav").forEach((n) => n.addEventListener("click", () => go(n.dataset.page!)));
document.querySelectorAll<HTMLElement>("[data-lang]").forEach((b) => b.addEventListener("click", () => { setLang(b.dataset.lang as "en" | "it"); location.reload(); }));
translateDom(document.querySelector(".side") as HTMLElement);
$("#drawer-bg")!.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeDrawer(); closeModal(); }
  if ((e.metaKey && e.key === "[") || (e.altKey && e.key === "ArrowLeft")) goBack();
});
$("#modal-bg")!.addEventListener("mousedown", (e) => { if (e.target === $("#modal-bg")) closeModal(); });

// ---------------------------------------------------------------- profiles
const initials = (n: string) => n.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
async function renderProfiles() {
  let reg: Row;
  try { reg = await call<Row>("profiles"); } catch { return; }
  const list: Row[] = reg.profiles ?? [];
  const cur = list.find((p) => p.slug === reg.active) ?? list[0];
  if (cur) { $("#who-name")!.textContent = cur.name; $("#who-av")!.textContent = initials(cur.name); }
  $("#who-menu")!.innerHTML = `${list.map((p) => `<div class="who-item ${p.slug === reg.active ? "on" : ""}" data-slug="${p.slug}"><div class="avatar sm">${initials(p.name)}</div>${p.name}${p.has_data ? "" : ` <span class="flag warn">${t("no data yet")}</span>`}</div>`).join("")}
    ${canSync() ? `<div class="who-item add" id="add-athlete">+ ${t("Add athlete")}</div>` : ""}`;
  document.querySelectorAll<HTMLElement>(".who-item[data-slug]").forEach((el) => el.addEventListener("click", async () => {
    await call("set_profile", { slug: el.dataset.slug! });
    $("#who-menu")!.classList.remove("open");
    await renderProfiles();
    go(current === "activity" ? "overview" : current);
  }));
  $("#add-athlete")?.addEventListener("click", () => { $("#who-menu")!.classList.remove("open"); openAddAthlete(); });
}
$("#who")!.addEventListener("click", () => $("#who-menu")!.classList.toggle("open"));

function openAddAthlete() {
  $("#modal")!.innerHTML = `
    <h2>${t("Add athlete")}</h2>
    <p class="muted">${t("Each athlete needs their own Garmin Personal API key, created from their Garmin Connect account. The key is stored only in your system credential store (macOS Keychain or Windows Credential Manager), never on disk.")}</p>
    <ol class="muted small">
      <li>${t("Sign in to Garmin Connect (web) with the athlete's account")}</li>
      <li>${t("Open the Personal API Key page, choose Create Key, accept the terms and an expiry (1 year is easiest)")}</li>
      <li>${t("Copy the key (it is shown once) and paste it below")}</li>
    </ol>
    <label>${t("Name")}<input id="ath-name" placeholder="${t("e.g. Marta")}" autocomplete="off"></label>
    <label>${t("Garmin Personal API key")}<input id="ath-key" type="password" autocomplete="off" spellcheck="false"></label>
    <div class="modal-err" id="ath-err"></div>
    <div class="modal-actions"><button class="btn ghost" id="ath-cancel">${t("Cancel")}</button><button class="btn" id="ath-save">${t("Save and download data")}</button></div>`;
  $("#modal-bg")!.classList.add("open");
  ($("#ath-name") as HTMLInputElement).focus();
  $("#ath-cancel")!.addEventListener("click", () => $("#modal-bg")!.classList.remove("open"));
  $("#ath-save")!.addEventListener("click", async () => {
    const name = ($("#ath-name") as HTMLInputElement).value.trim();
    const keyEl = $("#ath-key") as HTMLInputElement;
    try {
      await call<string>("add_profile", { name, apiKey: keyEl.value });
      keyEl.value = "";
      $("#modal-bg")!.classList.remove("open");
      await renderProfiles();
      renderProfiles().then(() => go("overview"));
      runSync();
    } catch (e) {
      $("#ath-err")!.textContent = String(e);
    }
  });
}


// ---------------------------------------------------------------- history panel (click any KPI)
type HistSpec = { title: string; src: "est" | "daily" | "body_daily" | "load_daily"; key: string; fmt: (v: number) => string;
  unit?: string; inverse?: boolean; scale?: (v: number) => number; ref?: string; refName?: string; page?: string; doc?: string };
const fPace = (v: number) => minLabel(v) + " /km";
const HIST: Record<string, HistSpec> = {
  cs: { title: "Critical speed", src: "est", key: "cs_mps", scale: (v) => 1000 / v / 60, fmt: fPace, inverse: true, page: "thresholds", doc: "cs" },
  lt2_hr: { title: "LT2 heart rate", src: "est", key: "lt2_hr", fmt: (v) => v.toFixed(0) + " bpm", ref: "garmin_lthr", refName: "Garmin LTHR", page: "thresholds", doc: "lt2_hr" },
  lt1_hr: { title: "LT1 heart rate", src: "est", key: "lt1_hr", fmt: (v) => v.toFixed(0) + " bpm", page: "thresholds", doc: "lt1" },
  hrvt: { title: "HRV thresholds", src: "est", key: "hrvt1_hr", fmt: (v) => v.toFixed(0) + " bpm", page: "thresholds", doc: "hrvt" },
  cp: { title: "Critical power", src: "est", key: "cp_w", fmt: (v) => v.toFixed(0) + " W", ref: "garmin_ftp_w", refName: "Garmin FTP", page: "thresholds", doc: "cp" },
  dprime: { title: "D′ reserve", src: "est", key: "dprime_m", fmt: (v) => v.toFixed(0) + " m", page: "lab", doc: "dprime" },
  ref_pace: { title: "Pace at your reference heart rate", src: "est", key: "speed_at_ref_hr", scale: (v) => 1000 / v / 60, fmt: fPace, inverse: true, page: "thresholds", doc: "pace145" },
  ef: { title: "Efficiency (28d)", src: "est", key: "ef_28d", scale: (v) => v * 60, fmt: (v) => v.toFixed(2) + " m/min/bpm", page: "lab", doc: "ef" },
  hrv: { title: "Overnight HRV", src: "daily", key: "hrv_last_night", fmt: (v) => v.toFixed(0) + " ms", page: "body", doc: "hrv_night" },
  rhr: { title: "Resting HR", src: "daily", key: "resting_hr", fmt: (v) => v.toFixed(0) + " bpm", page: "body", doc: "rhr" },
  vo2: { title: "VO2max (Garmin)", src: "daily", key: "vo2max_run", fmt: (v) => v.toFixed(1), page: "thresholds" },
  sleep_score: { title: "Sleep score", src: "daily", key: "sleep_score", fmt: (v) => v.toFixed(0), page: "body" },
  sleep: { title: "Sleep", src: "daily", key: "sleep_s", scale: (v) => v / 3600, fmt: (v) => v.toFixed(1) + " h", page: "body" },
  sleep_min_hr: { title: "Lowest sleep HR", src: "daily", key: "sleep_min_hr", fmt: (v) => v.toFixed(0) + " bpm", page: "body" },
  bb_gain: { title: "Body battery recharged", src: "daily", key: "bb_overnight_gain", fmt: (v) => "+" + v.toFixed(0), page: "body" },
  resp: { title: "Breathing · SpO2", src: "daily", key: "sleep_resp_avg", fmt: (v) => v.toFixed(1) + " brpm", page: "body" },
  stress: { title: "Stress (daily average)", src: "daily", key: "stress_avg", fmt: (v) => v.toFixed(0), page: "body" },
  bb: { title: "Body battery", src: "daily", key: "bb_high", fmt: (v) => v.toFixed(0), page: "body" },
  steps: { title: "Steps", src: "daily", key: "steps", fmt: (v) => Math.round(v).toLocaleString(), page: "body" },
  recovery: { title: "Overnight recovery", src: "body_daily", key: "readiness", fmt: (v) => v.toFixed(0), page: "body", doc: "readiness" },
  ctl: { title: "Fitness (CTL)", src: "load_daily", key: "ctl", fmt: (v) => v.toFixed(0), page: "load", doc: "load_model" },
  atl: { title: "Fatigue (ATL)", src: "load_daily", key: "atl", fmt: (v) => v.toFixed(0), page: "load", doc: "load_model" },
  tsb: { title: "Form (TSB)", src: "load_daily", key: "tsb", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(0), page: "load", doc: "load_model" },
  acwr: { title: "ACWR", src: "load_daily", key: "acwr", fmt: (v) => v.toFixed(2), page: "load", doc: "load_model" },
  monotony: { title: "Monotony", src: "load_daily", key: "monotony", fmt: (v) => v.toFixed(2), page: "load", doc: "load_model" },
};
const HIST_BY_LABEL: Record<string, string> = {
  "Critical speed": "cs", "Critical speed · LT2": "cs", "LT2 heart rate": "lt2_hr", "LT1 heart rate": "lt1_hr", "HRV thresholds": "hrvt",
  "Critical power": "cp", "D′ reserve": "dprime", "Efficiency (28d)": "ef", "HRV last night": "hrv", "Overnight HRV": "hrv",
  "Resting HR": "rhr", "VO2max (Garmin)": "vo2", "Sleep score": "sleep_score", Sleep: "sleep", "Lowest sleep HR": "sleep_min_hr",
  "Body battery recharged": "bb_gain", "Breathing · SpO2": "resp", "Stress (daily average)": "stress", "Body battery": "bb", Steps: "steps",
  "Fitness (CTL)": "ctl", "Fatigue (ATL)": "atl", "Form (TSB)": "tsb", ACWR: "acwr", Monotony: "monotony",
};

let histEst: Row[] = [];
let CONF: Record<string, Row> = {};
const CONF_OF: Record<string, string> = { cs: "cs", lt2_hr: "lt2_hr", lt1_hr: "lt1", hrvt: "hrvt", recovery: "recovery" };
const tr = (x: any) => (x && typeof x === "object" ? x[getLang()] ?? x.en : x ?? "");
function confBadge(metric: string) {
  const c = CONF[metric];
  if (!c) return "";
  const cls = c.level === "high" ? "good" : c.level === "medium" ? "warn" : "bad";
  return `<span class="flag ${cls} conf" data-conf="${metric}" title="${t("Open trainings that improve this estimate")}">${t(c.level === "high" ? "accurate" : c.level === "medium" ? "medium confidence" : "low confidence")} ›</span>`;
}

// ---------------------------------------------------------------- smoothing (calendar-day rolling windows)
type Smooth = { raw: boolean; m7: boolean; m30: boolean; sd: boolean };
let SM: Smooth = (() => { try { return { raw: true, m7: true, m30: false, sd: false, ...JSON.parse(localStorage.getItem("pulse.smooth") || "{}") }; } catch { return { raw: true, m7: true, m30: false, sd: false }; } })();
function saveSmooth() { try { localStorage.setItem("pulse.smooth", JSON.stringify(SM)); } catch {} }
const DAY = 86400000;
/** Rolling mean (and SD) over the previous `days` calendar days, at each point. Needs >= half the window filled. */
function rolling(pts: [string, number | null][], days: number): { mean: [string, number | null][]; sd: [string, number | null][] } {
  const xs = pts.filter((p): p is [string, number] => p[1] != null && !Number.isNaN(p[1])).map(([d, v]) => [Date.parse(d), v] as [number, number]);
  const mean: [string, number | null][] = [], sd: [string, number | null][] = [];
  let lo = 0;
  for (let i = 0; i < xs.length; i++) {
    while (xs[lo][0] <= xs[i][0] - days * DAY) lo++;
    const w = xs.slice(lo, i + 1).map((x) => x[1]);
    const ok = days <= 1 || w.length >= Math.max(2, Math.floor(days * 0.5 * Math.min(1, xs.length / Math.max(1, (xs.at(-1)![0] - xs[0][0]) / DAY))));
    const m = w.reduce((a, b) => a + b, 0) / w.length;
    const v = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, w.length - 1));
    const d = new Date(xs[i][0]).toISOString().slice(0, 10);
    mean.push([d, ok ? m : null]);
    sd.push([d, ok && w.length > 2 ? v : null]);
  }
  return { mean, sd };
}
function smoothBar(onChange: () => void, id: string, weekly = false) {
  const opts: [keyof Smooth, string][] = [["raw", "Raw"], ...(weekly ? [] : [["m7", "7-day avg"]] as [keyof Smooth, string][]), ["m30", "30-day avg"], ["sd", "Variability ±1 SD (30 d)"]];
  setTimeout(() => {
    document.querySelectorAll<HTMLElement>(`#${id} [data-sm]`).forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.sm as keyof Smooth;
      SM = { ...SM, [k]: !SM[k] };
      if (!SM.raw && !SM.m7 && !SM.m30) SM.raw = true;
      saveSmooth();
      onChange();
    }));
  });
  return `<div class="ranges smooth" id="${id}">${opts.map(([k, l]) => `<span data-sm="${k}" class="${SM[k] ? "on" : ""}">${t(l)}</span>`).join("")}</div>`;
}
/** Series set for one daily metric with the active smoothing options (category or time x-axis). */
function smoothSeries(name: string, pts: [string, number | null][], color: string, extra: any = {}, weekly = false) {
  const out: any[] = [];
  const r30 = rolling(pts, 30);
  if (SM.sd) {
    const lo = r30.mean.map(([d, m], i) => [d, m == null || r30.sd[i][1] == null ? null : m - r30.sd[i][1]!]);
    const hi = r30.mean.map(([d, m], i) => [d, m == null || r30.sd[i][1] == null ? null : m + r30.sd[i][1]!]);
    out.push(...band("sd_" + name, lo, hi, color).map((x: any) => ({ ...x, ...extra, tooltip: { show: false } })));
  }
  if (SM.raw) out.push(SM.m7 || SM.m30 ? { name, type: "scatter", symbolSize: 4, data: pts, itemStyle: { color, opacity: 0.45 }, ...extra }
    : glowLine(name, pts, color, false, { ...extra, showSymbol: pts.length < 60, symbolSize: 4 }));
  if (SM.m7 && !weekly) out.push(glowLine(`${name} · ${t("7 d")}`, rolling(pts, 7).mean, color, false, { ...extra, smooth: 0.3 }));
  if (SM.m30) out.push(glowLine(`${name} · ${t("30 d")}`, r30.mean, C.violet, false, { ...extra, smooth: 0.3, lineStyle: { width: 2.5, color: C.violet } }));
  return out;
}

async function openHistory(key: string, range = 365) {
  const h = HIST[key];
  if (!h) return;
  let pts: { d: string; v: number; lo?: number | null; hi?: number | null }[];
  const sc = h.scale ?? ((v: number) => v);
  let ref: [string, number][] = [];
  if (h.src === "est") {
    pts = histEst.filter((e) => e.metric === h.key).map((e) => ({ d: e.date, v: sc(e.value), lo: e.lo != null ? sc(e.lo) : null, hi: e.hi != null ? sc(e.hi) : null }));
    if (h.ref) ref = histEst.filter((e) => e.metric === h.ref).map((e) => [e.date, sc(e.value)]);
  } else {
    const r = await call<Row[]>("history", { table: h.src, col: h.key });
    pts = r.map((x) => ({ d: x.date, v: sc(x.value) }));
  }
  const cut = range ? new Date(Date.now() - range * 86400000).toISOString().slice(0, 10) : "";
  const shown = pts.filter((p) => p.d >= cut);
  const vals = shown.map((p) => p.v);
  const last = pts.at(-1);
  const first = shown[0];
  const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
  const d = h.doc ? (getLang() === "it" ? { ...DOCS[h.doc], ...DOCS_IT[h.doc] } : DOCS[h.doc]) : null;
  const R = [[90, "3M"], [180, "6M"], [365, "1Y"], [0, t("All")]] as [number, string][];
  const weekly = h.src === "est";  // model estimates are weekly: a 7-day average adds nothing
  const sdv = vals.length > 2 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1)) : null;
  const cv = sdv != null && mean ? Math.abs(sdv / mean) * 100 : null;
  $("#modal")!.className = "modal wide";
  $("#modal")!.innerHTML = `
    <div class="hist-head"><div><h2>${t(h.title)}</h2>${d ? `<div class="muted">${d.short}</div>` : ""}</div>
      <div class="hist-now">${last ? h.fmt(last.v) : "–"}<span>${last?.d ?? ""}</span></div></div>
    <div class="hist-ctl"><div class="ranges" style="margin:0">${R.map(([n, l]) => `<span data-range="${n}" class="${n === range ? "on" : ""}">${l}</span>`).join("")}</div>
      ${smoothBar(() => openHistory(key, range), "sm-hist", weekly)}</div>
    <div class="chart" id="c-hist" style="height:320px"></div>
    <div class="chips">
      <span class="chip">${t("min")} <b>${vals.length ? h.fmt(Math.min(...vals)) : "–"}</b></span>
      <span class="chip">${t("max")} <b>${vals.length ? h.fmt(Math.max(...vals)) : "–"}</b></span>
      <span class="chip">${t("average")} <b>${vals.length ? h.fmt(mean) : "–"}</b></span>
      <span class="chip" title="${t("Coefficient of variation: standard deviation / mean")}">${t("variability (CV)")} <b>${cv != null ? cv.toFixed(1) + "%" : "–"}</b></span>
      <span class="chip">${t("change in period")} <b>${first && last ? (last.v - first.v > 0 ? "+" : "") + (h.fmt(Math.abs(last.v - first.v)).replace(/^\\+/, "")) : "–"}</b>${first && last && last.v < first.v ? " ↓" : first && last && last.v > first.v ? " ↑" : ""}</span>
    </div>
    <div class="modal-actions">
      ${h.doc ? `<button class="btn ghost" id="h-doc">${t("How it is computed")}</button>` : ""}
      ${h.page ? `<button class="btn ghost" id="h-page">${t("Open page")} →</button>` : ""}
      <button class="btn" id="h-close">${t("Close")}</button></div>`;
  $("#modal-bg")!.classList.add("open");
  const hasBand = shown.some((p) => p.lo != null && p.hi != null);
  chart($("#c-hist"), {
    tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "–" : h.fmt(v)) },
    legend: { top: 0, right: 0, data: [t(h.title), `${t(h.title)} · ${t("7 d")}`, `${t(h.title)} · ${t("30 d")}`, ...(ref.length ? [h.refName] : [])] }, grid: { top: 30, left: 64 },
    xAxis: { type: "time" },
    yAxis: { type: "value", scale: true, inverse: !!h.inverse, axisLabel: { formatter: (v: number) => h.fmt(v).split(" ")[0] } },
    series: [
      ...(hasBand ? band("band", shown.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.min(p.lo, p.hi)]), shown.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.max(p.lo, p.hi)]), C.cyan) : []),
      ...(() => {
        // rolling windows are computed on the full history, then cut to the shown range
        const all = smoothSeries(t(h.title), pts.map((p) => [p.d, p.v] as [string, number]), C.cyan, {}, weekly);
        return all.map((ser: any) => ({ ...ser, data: (ser.data as any[]).filter((x) => x[0] >= cut) }));
      })(),
      ...(ref.length ? [glowLine(h.refName!, ref.filter((r) => r[0] >= cut), C.amber, false, { lineStyle: { width: 1.5, type: "dashed", color: C.amber } })] : []),
    ],
  });
  document.querySelectorAll<HTMLElement>("[data-range]").forEach((b) => b.addEventListener("click", () => openHistory(key, Number(b.dataset.range))));
  const close = closeModal;
  $("#h-close")!.addEventListener("click", close);
  $("#h-doc")?.addEventListener("click", () => openDrawer(h.doc!, nowText(h.doc!)));
  $("#h-page")?.addEventListener("click", () => { close(); go(h.page!); });
}
function bindHistory(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("[data-conf]").forEach((el) => el.addEventListener("click", (ev) => { ev.stopPropagation(); go("trainings", { metric: el.dataset.conf }); }));
  root.querySelectorAll<HTMLElement>("[data-hist]").forEach((el) => el.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest("[data-info],[data-conf]")) return;
    openHistory(el.dataset.hist!);
  }));
}

// ---------------------------------------------------------------- info drawer
let latest: Record<string, Row> = {};

function info(id: string) {
  return `<span class="info" data-info="${id}" title="${t("What is this and how is it computed?")}">i</span>`;
}

function openDrawer(id: string, now?: string) {
  const d = doc(id);
  if (!d) return;
  $("#drawer")!.innerHTML = `
    <button class="btn ghost close" id="drawer-close">${t("Close")}</button>
    <h2>${d.name}</h2><div class="short">${d.short}</div>
    ${now ? `<h4>${t("Your current value")}</h4><div class="now">${now}</div>` : ""}
    <h4>${t("What it represents")}</h4><p>${d.represents}</p>
    <h4>${t("How Pulse computes it")}</h4><ol>${d.computed.map((c) => `<li>${c}</li>`).join("")}</ol>
    ${d.formula ? `<h4>${t("Formula")}</h4><div class="formula">${d.formula}</div>` : ""}
    <h4>${t("Confidence")}</h4><p>${d.confidence}</p>
    ${d.garmin ? `<h4>${t("Versus Garmin")}</h4><p>${d.garmin}</p>` : ""}
    ${d.refs ? `<h4>${t("References")}</h4><p>${d.refs.join(" · ")}</p>` : ""}`;
  $("#drawer")!.classList.add("open");
  $("#drawer-bg")!.classList.add("open");
  $("#drawer-close")!.addEventListener("click", closeDrawer);
}
function closeDrawer() {
  $("#drawer")?.classList.remove("open");
  $("#drawer-bg")?.classList.remove("open");
}
function nowText(id: string): string | undefined {
  const e = (m: string) => latest[m];
  const line = (m: string, f: (v: number) => string) => {
    const r = e(m);
    if (!r) return "";
    const b = r.lo != null && r.hi != null ? `  [${f(r.lo)} to ${f(r.hi)}]` : "";
    return `${m}: ${f(r.value)}${b}  n=${r.n ?? "–"}\n${r.method}`;
  };
  const map: Record<string, string> = {
    cs: line("cs_mps", (v) => pace(v) + " /km"),
    dprime: line("dprime_m", (v) => num(v) + " m"),
    cp: [line("cp_w", (v) => num(v) + " W"), line("garmin_ftp_w", (v) => num(v) + " W")].join("\n\n"),
    lt2_hr: [line("lt2_hr", (v) => num(v) + " bpm"), line("lt2_hr_fit", (v) => num(v) + " bpm"), line("garmin_lthr", (v) => num(v) + " bpm")].join("\n\n"),
    lt1: line("lt1_hr", (v) => num(v) + " bpm"),
    hrvt: [line("hrvt1_hr", (v) => num(v) + " bpm"), line("hrvt2_hr", (v) => num(v) + " bpm")].filter(Boolean).join("\n\n") || "No beat-to-beat data yet.",
    pace145: [line("speed_at_ref_hr", (v) => pace(v) + " /km"), line("ref_hr", (v) => num(v) + " bpm")].join("\n\n"),
    ef: line("ef_28d", (v) => (v * 60).toFixed(2) + " m/min per bpm"),
    race: ["5k", "10k", "half", "marathon"].map((k) => [line(`pred_${k}_s`, (v) => hms(v)), line(`pred_cs_${k}_s`, (v) => hms(v)), line(`pred_hr_${k}_s`, (v) => hms(v))].join("\n")).join("\n\n"),
  };
  const t = map[id];
  return t ? t.replace(/\n/g, "<br>") : undefined;
}
function bindInfo(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("[data-info]").forEach((el) =>
    el.addEventListener("click", (ev) => { ev.stopPropagation(); openDrawer(el.dataset.info!, nowText(el.dataset.info!)); }));
}

// ---------------------------------------------------------------- sync
let syncing = false;
async function runSync() {
  if (syncing || !canSync()) return;
  syncing = true;
  const btn = $("#sync-btn") as HTMLButtonElement | null;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spin"></span>${t("Syncing…")}`; }
  const con = $("#console")!;
  con.textContent = "";
  con.classList.add("open");
  try {
    const code = await call<number>("run_sync");
    con.textContent += code === 0 ? "\n✓ Sync complete." : `\n✗ Sync exited with code ${code}.`;
    setTimeout(() => con.classList.remove("open"), 6000);
    go(current, currentArg, true);
  } catch (e) {
    con.textContent += `\n✗ ${e}`;
  } finally {
    syncing = false;
  }
}
onEvent("sync-log", (line: string) => {
  const con = $("#console")!;
  con.textContent += line + "\n";
  con.scrollTop = con.scrollHeight;
});

function header(title: string, sub: string, lastSync?: number) {
  const when = lastSync ? new Date(lastSync * 1000).toLocaleString(getLang() === "it" ? "it-IT" : "en-GB", { dateStyle: "medium", timeStyle: "short" }) : "";
  return `<div class="top"><div><h1>${title}</h1><div class="sub">${sub}</div></div>
    <div class="actions">${when ? `<span class="sync-meta">${t("data")} ${when}</span>` : ""}
    ${canSync() ? `<button class="btn" id="sync-btn">${syncing ? `<span class="spin"></span>${t("Syncing…")}` : t("Update data")}</button>` : ""}</div></div>`;
}

// ---------------------------------------------------------------- router
let current = "overview";
let currentArg: any = undefined;
// Navigation history so "back" returns to where you came from (Predictions, Activities, Trainings…).
const navStack: { page: string; arg: any }[] = [];
const PAGE_LABEL: Record<string, string> = Object.fromEntries(PAGES);
function goBack() {
  const prev = navStack.pop();
  if (prev) go(prev.page, prev.arg, true);
  else go("activities", undefined, true);
}
function backLabel() {
  const prev = navStack.at(-1);
  return `← ${t(PAGE_LABEL[prev?.page ?? "activities"] ?? "Back")}`;
}
async function go(page: string, arg?: any, isBack = false) {
  if (!isBack && (page !== current || JSON.stringify(arg) !== JSON.stringify(currentArg))) {
    navStack.push({ page: current, arg: currentArg });
    if (navStack.length > 30) navStack.shift();
  }
  current = page;
  currentArg = arg;
  document.querySelectorAll<HTMLElement>(".nav").forEach((n) => n.classList.toggle("active", n.dataset.page === page || (page === "activity" && n.dataset.page === (navStack.at(-1)?.page === "calendar" ? "calendar" : "activities"))));
  disposeAll();
  const main = $("#main")!;
  main.innerHTML = `<div class="empty">Loading…</div>`;
  try {
    const est = await call<Row[]>("estimates");
    latest = {};
    est.forEach((r) => (latest[r.metric] = r));
    histEst = est;
    try { CONF = Object.fromEntries((await call<Row>("trainings")).confidence.map((c: Row) => [c.metric, c])); } catch { CONF = {}; }
    await (VIEWS[page] ?? VIEWS.overview)(main, est, arg);
  } catch (e) {
    main.innerHTML = `<div class="empty">Could not load data: ${e}</div>`;
  }
  $("#sync-btn")?.addEventListener("click", runSync);
  translateDom(main);
  bindInfo(main);
  bindHistory(main);
}

function kpi(label: string, value: string, unit: string, meta: string, id?: string, accent = false, delta?: string) {
  const hk = HIST_BY_LABEL[label] ?? (label.startsWith(t("Pace @")) ? "ref_pace" : undefined);
  const cb = hk && CONF_OF[hk] ? confBadge(CONF_OF[hk]) : "";
  return `<div class="card kpi ${accent ? "accent" : ""} ${hk ? "clickable" : ""}" ${hk ? `data-hist="${hk}"` : ""}><div class="label">${label}${id ? info(id) : ""}</div>
    <div class="value">${value}<small>${unit}</small></div><div class="meta">${meta}</div>${delta ? `<div class="delta">${delta}</div>` : ""}${cb ? `<div class="confrow">${cb}</div>` : ""}</div>`;
}
const series = (est: Row[], m: string, f: (v: number) => number | null = (v) => v) =>
  est.filter((r) => r.metric === m).map((r) => ({ d: r.date, v: f(r.value), lo: r.lo != null ? f(r.lo) : null, hi: r.hi != null ? f(r.hi) : null }));
const bandOf = (s: ReturnType<typeof series>) => {
  const lo = s.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.min(p.lo, p.hi)]);
  const hi = s.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.max(p.lo, p.hi)]);
  return { lo, hi };
};

// ---------------------------------------------------------------- views
let calWeeks = 12;
const VIEWS: Record<string, (el: HTMLElement, est: Row[], arg?: any) => Promise<void>> = {
  async overview(el, est) {
    const ov = await call<Row>("overview");
    const L = (m: string) => latest[m]?.value;
    const dly: Row[] = ov.daily_recent;
    const lastHrv = dly.find((d) => d.hrv_last_night != null);
    const lastRhr = dly.find((d) => d.resting_hr != null);
    const vo2 = dly.find((d) => d.vo2max_run != null);
    el.innerHTML = `${header("Overview", t("Everything below is computed by Pulse unless marked Garmin"), ov.last_sync_epoch)}
      <div class="grid g-5">
        ${kpi("Critical speed", pace(L("cs_mps")), "/km", latest.cs_mps ? `band ${pace(latest.cs_mps.lo)}–${pace(latest.cs_mps.hi)}` : "", "cs", true)}
        ${kpi("LT2 heart rate", num(L("lt2_hr")), "bpm", `Garmin LTHR ${num(L("garmin_lthr"))}`, "lt2_hr", false, L("lt2_hr") && L("garmin_lthr") ? `${L("lt2_hr") - L("garmin_lthr") > 0 ? "+" : ""}${num(L("lt2_hr") - L("garmin_lthr"))} vs Garmin` : undefined)}
        ${kpi("Critical power", num(L("cp_w")), "W", `Garmin FTP ${num(L("garmin_ftp_w"))} W`, "cp")}
        ${kpi(`${t("Pace @")} ${num(L("ref_hr"))} bpm`, pace(L("speed_at_ref_hr")), "/km", "aerobic efficiency", "pace145")}
        ${kpi("D′ reserve", num(L("dprime_m")), "m", "distance above CS", "dprime")}
      </div>
      <div class="grid g-4" style="margin-top:16px">
        ${kpi("HRV last night", num(lastHrv?.hrv_last_night), "ms", lastHrv ? `7d ${num(lastHrv.hrv_weekly_avg)} · ${lastHrv.hrv_status ?? ""}` : "no data yet", "hrv_night")}
        ${kpi("Resting HR", num(lastRhr?.resting_hr), "bpm", lastRhr?.date ?? "no data yet", "rhr")}
        ${kpi("VO2max (Garmin)", num(vo2?.vo2max_run, 1), "", vo2?.date ?? "no data yet")}
        ${kpi("Efficiency (28d)", latest.ef_28d ? (latest.ef_28d.value * 60).toFixed(2) : "–", "m/min/bpm", "median of steady runs", "ef")}
      </div>
      <div class="section-title">Training</div>
      <div class="grid g-21">
        <div class="card"><h3>Weekly running volume ${info("load")}</h3><div class="chart" id="c-weekly"></div></div>
        <div class="card"><h3>Intensity distribution, last 8 weeks</h3><div class="chart" id="c-zones"></div></div>
      </div>
      <div class="section-title">Recent runs</div>
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Date</th><th>Run</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace</th><th class="num">GAP</th><th class="num">HR</th><th class="num">Load</th><th class="num">EF ${info("ef")}</th><th class="num">Decoupling ${info("decoupling")}</th></tr></thead>
        <tbody>${(ov.recent_runs as Row[]).map((r) => `<tr class="click" data-act="${r.activity_id}"><td>${r.date}</td><td>${r.name ?? ""}</td><td class="num">${km(r.distance_m)}</td><td class="num">${hms(r.moving_s)}</td><td class="num">${paceS(r.avg_pace_s_per_km)}</td><td class="num">${pace(r.gap_mps)}</td><td class="num">${num(r.avg_hr)}</td><td class="num">${num(r.training_load)}</td><td class="num">${r.ef ? (r.ef * 60).toFixed(2) : "–"}</td><td class="num">${decoFlag(r.decoupling_pct)}</td></tr>`).join("")}</tbody></table></div></div>`;
    el.querySelectorAll<HTMLElement>("[data-act]").forEach((tr) => tr.addEventListener("click", () => go("activity", Number(tr.dataset.act))));

    const wk: Row[] = ov.weekly;
    chart($("#c-weekly"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v?.toFixed(1)} km` },
      xAxis: { type: "category", data: wk.map((w) => w.week.slice(5)) },
      yAxis: { type: "value", name: "km", nameTextStyle: { color: C.text3 } },
      series: [{ type: "bar", name: "km", data: wk.map((w) => +w.km.toFixed(1)), barMaxWidth: 14,
        itemStyle: { borderRadius: [4, 4, 0, 0], color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: C.cyan }, { offset: 1, color: "rgba(56,232,255,0.15)" }] } } }],
    });
    const last8 = wk.slice(-8);
    const tot = [1, 2, 3, 4, 5].map((z) => last8.reduce((a, w) => a + (w["z" + z] || 0), 0));
    const sum = tot.reduce((a, b) => a + b, 0) || 1;
    chart($("#c-zones"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${p.name}: ${p.value.toFixed(1)}%` },
      legend: { bottom: 0, left: "center" },
      series: [{ type: "pie", radius: ["52%", "74%"], center: ["50%", "44%"], itemStyle: { borderColor: "#070b14", borderWidth: 3 },
        label: { show: false },
        data: tot.map((t, i) => ({ name: `Garmin Z${i + 1}`, value: (t / sum) * 100, itemStyle: { color: ZONE_COLORS[i] } })) }],
    });
  },

  async thresholds(el, est) {
    const seg = await call<Row[]>("segments", { days: 60 });
    const rf = await call<Row[]>("run_features");
    const dfa = await call<Row[]>("dfa", { days: 30 });
    const L = (m: string) => latest[m];
    const lt1 = L("lt1_hr");
    el.innerHTML = `${header("Thresholds", "Our estimates of your physiological boundaries, with 95% bands, next to Garmin's")}
      <div class="grid g-4">
        ${kpi("Critical speed · LT2", pace(L("cs_mps")?.value), "/km", L("cs_mps")?.method ?? "", "cs", true)}
        ${kpi("LT2 heart rate", num(L("lt2_hr")?.value), "bpm", `fit ${num(L("lt2_hr_fit")?.value)} · Garmin ${num(L("garmin_lthr")?.value)}`, "lt2_hr")}
        ${kpi("LT1 heart rate", lt1 ? (String(lt1.method).includes("lower bound") ? "≥ " : "") + num(lt1.value) : "–", "bpm", lt1 && String(lt1.method).includes("low confidence") ? '<span class="flag warn">low confidence</span>' : lt1?.method ?? "not identified", "lt1")}
        ${kpi("HRV thresholds", L("hrvt1_hr") ? `${num(L("hrvt1_hr").value)} / ${num(L("hrvt2_hr")?.value)}` : "–", L("hrvt1_hr") ? "bpm" : "", L("hrvt1_hr") ? "HRVT1 / HRVT2 (DFA-α1)" : dfa.length ? t("HRV recorded: needs runs covering easy and hard intensities") : t("enable Log HRV on the watch"), "hrvt")}
      </div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>Critical speed over time ${info("cs")}</h3><div class="chart" id="c-cs"></div></div>
        <div class="card"><h3>LT2 heart rate vs Garmin LTHR ${info("lt2_hr")}</h3><div class="chart" id="c-lt2"></div></div>
        <div class="card"><h3>Critical power vs Garmin FTP ${info("cp")}</h3><div class="chart" id="c-cp"></div></div>
        <div class="card"><h3>${t("Pace at")} ${num(L("ref_hr")?.value)} bpm ${info("pace145")}</h3><div class="chart" id="c-p145"></div></div>
      </div>
      <div class="section-title">Evidence</div>
      <div class="grid g-2">
        <div class="card"><h3>HR vs GAP pace · steady segments, 60 days ${info("lt2_hr")}</h3><div class="chart tall" id="c-hrpace"></div></div>
        <div class="card"><h3>Long runs · decoupling vs HR ${info("lt1")}</h3><div class="chart tall" id="c-dec"></div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>DFA-α1 vs HR · last 30 days ${info("hrvt")}</h3>${dfa.length ? `<div class="chart tall" id="c-dfa"></div>${L("hrvt1_hr") ? "" : `<p class="note">${t("The thresholds appear when your HRV-recorded runs together span easy and hard intensities (α1 both above 0.9 and below 0.6, over at least 20 bpm). The quickest way: the 'HRV ramp' session in Trainings.")}</p>`}` : `<div class="empty">No beat-to-beat data yet. On the watch: Sensors &amp; Accessories → your HRM → Log HRV → On. Thresholds appear after a few runs.</div>`}</div>`;

    const tsChart = (id: string, s: ReturnType<typeof series>, color: string, opts: { inverse?: boolean; ref?: ReturnType<typeof series>; refName?: string; fmt?: (v: number) => string } = {}) => {
      const b = bandOf(s);
      chart($(id), {
        tooltip: { trigger: "axis", valueFormatter: (v: number) => (v == null ? "–" : opts.fmt ? opts.fmt(v) : v.toFixed(1)) },
        legend: { top: 0, right: 0, data: [t("Pulse"), ...(opts.ref ? [opts.refName!] : [])] },
        grid: { top: 36 },
        xAxis: { type: "time" },
        yAxis: { type: "value", scale: true, inverse: !!opts.inverse, axisLabel: opts.fmt ? { formatter: opts.fmt } : undefined },
        series: [
          ...band("band", b.lo, b.hi, color),
          glowLine(t("Pulse"), s.map((p) => [p.d, p.v]), color),
          ...(opts.ref ? [glowLine(opts.refName!, opts.ref.map((p) => [p.d, p.v]), C.amber, false, { lineStyle: { width: 1.5, type: "dashed", color: C.amber } })] : []),
        ],
      });
    };
    tsChart("#c-cs", series(est, "cs_mps", minkm), C.cyan, { inverse: true, fmt: minLabel });
    tsChart("#c-lt2", series(est, "lt2_hr"), C.violet, { ref: series(est, "garmin_lthr"), refName: "Garmin LTHR" });
    tsChart("#c-cp", series(est, "cp_w"), C.green, { ref: series(est, "garmin_ftp_w"), refName: "Garmin FTP" });
    tsChart("#c-p145", series(est, "speed_at_ref_hr", minkm), C.cyan, { inverse: true, fmt: minLabel });

    const cs = L("cs_mps")?.value;
    chart($("#c-hrpace"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${minLabel(p.value[0])} /km · ${p.value[1].toFixed(0)} bpm` },
      xAxis: { type: "value", scale: true, inverse: true, name: "GAP min/km", nameLocation: "middle", nameGap: 26, axisLabel: { formatter: minLabel } },
      yAxis: { type: "value", scale: true, name: "HR" },
      series: [{ type: "scatter", symbolSize: 6, data: seg.map((s) => [minkm(s.gap_mps), s.hr]), itemStyle: { color: C.cyan, opacity: 0.55 },
        markLine: cs ? { symbol: "none", lineStyle: { color: C.violet, type: "dashed" }, label: { color: C.violet, formatter: "CS" }, data: [{ xAxis: minkm(cs) }] } : undefined }],
    });
    const lr = rf.filter((r) => r.decoupling_pct != null && r.dec_dur_s >= 2700 && r.gap_cv < 0.1);
    chart($("#c-dec"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${p.data[2]}<br>${p.data[3] ?? ""}<br>HR ${p.data[0].toFixed(0)} · ${p.data[1].toFixed(1)}%` },
      xAxis: { type: "value", scale: true, name: "avg HR", nameLocation: "middle", nameGap: 26 },
      yAxis: { type: "value", name: "decoupling %" },
      series: [{ type: "scatter", symbolSize: 9, data: lr.map((r) => [r.dec_hr, r.decoupling_pct, r.date, r.name]),
        itemStyle: { color: (p: any) => (p.data[1] > 5 ? C.coral : C.cyan), opacity: 0.8 },
        markLine: { symbol: "none", lineStyle: { color: C.amber, type: "dashed" }, label: { color: C.amber, formatter: "5%" }, data: [{ yAxis: 5 }] } }],
    });
    if (dfa.length) {
      const t1 = L("hrvt1_hr")?.value, t2 = L("hrvt2_hr")?.value;
      chart($("#c-dfa"), {
        xAxis: { type: "value", scale: true, name: "HR", nameLocation: "middle", nameGap: 26 },
        yAxis: { type: "value", min: 0.2, max: 1.5, name: "α1" },
        series: [{ type: "scatter", symbolSize: 3, large: true, data: dfa.map((d) => [d.hr, d.alpha1]), itemStyle: { color: C.cyan, opacity: 0.3 },
          markLine: { symbol: "none", data: [
            { yAxis: 0.75, lineStyle: { color: C.green, type: "dashed" }, label: { formatter: "0.75 · HRVT1", color: C.green } },
            { yAxis: 0.5, lineStyle: { color: C.coral, type: "dashed" }, label: { formatter: "0.50 · HRVT2", color: C.coral } },
            ...(t1 ? [{ xAxis: t1, lineStyle: { color: C.green } }] : []), ...(t2 ? [{ xAxis: t2, lineStyle: { color: C.coral } }] : []),
          ] } }],
      });
    }
  },

  async zones(el, est) {
    const zones = await call<Row[]>("zones");
    const zd = await call<Row>("zones_detail");
    const seg = await call<Row[]>("segments", { days: 60 });
    const L = (m: string) => latest[m]?.value;
    const cs = L("cs_mps");
    const FR = [0, 0.75, 0.85, 0.93, 1.02];
    const NAMES = zones.map((z) => z.zone);
    const DESC = [
      "Recovery jogs, warm-ups. Restores without adding fatigue.",
      "The bulk of your volume. Builds mitochondria and fat oxidation.",
      "Steady to marathon effort. Specific endurance, but costly in volume.",
      "Threshold: tempo, cruise intervals. Raises CS directly.",
      "Above CS: VO2max intervals and race surges. Spends D′.",
    ];
    const DOMAIN = ["moderate", "moderate", "heavy", "heavy → CS", "severe"];
    el.innerHTML = `${header("Zones", "Anchored to your critical speed and mapped to your own HR-pace relation, not % of max HR")}
      <div class="card"><h3>Personal zones ${info("zones")} ${confBadge("zones")}</h3>
        ${zones.length ? `<div class="ladder">${zones.slice().reverse().map((z, ri) => {
          const i = zones.length - 1 - ri;
          const hr = `${z.hr_lo ? Math.round(z.hr_lo) : "…"}–${z.hr_hi ? Math.round(z.hr_hi) : "…"} bpm`;
          return `<div class="rung"><div class="bar" style="width:${30 + i * 17}%;background:linear-gradient(90deg, ${ZONE_COLORS[i]}, transparent)"></div>
            <div class="name">${z.zone}</div><div class="desc">${DESC[i]}</div><div class="pace">${z.pace_slow || "…"} → ${z.pace_fast || "…"} /km</div><div class="hr">${hr}</div></div>`;
        }).join("")}</div>` : `<div class="empty">Zones appear after the models run.</div>`}
      </div>

      <div class="section-title">${t("Rationale")}</div>
      <div class="grid g-3">
        <div class="card step"><div class="n">1</div><h3>${t("Anchor: critical speed")}</h3><p>${t("Your critical speed is measured from your own all-out efforts (3–20 min). It is the boundary between the heavy and severe domains, the most reproducible physiological landmark you can get from training data.")}</p>
          <div class="chips"><span class="chip">CS <b>${pace(cs)} /km</b></span><span class="chip">LT2 HR <b>${num(L("lt2_hr"))}</b></span></div></div>
        <div class="card step"><div class="n">2</div><h3>${t("Zones as fractions of CS")}</h3><p>${t("Exercise physiology has three intensity domains: moderate (below LT1), heavy (between LT1 and CS) and severe (above CS). The five zones split them: Z1–Z2 moderate, Z3–Z4 heavy, Z5 severe. Fractions of CS place LT1 around 80–88% of CS, as typical for trained runners.")}</p>
          <div class="chips">${FR.slice(1).map((f, i) => `<span class="chip">Z${i + 1}/Z${i + 2} <b>${Math.round(f * 100)}%</b></span>`).join("")}</div></div>
        <div class="card step"><div class="n">3</div><h3>${t("From pace to heart rate")}</h3><p>${t("Each pace boundary is converted to HR with your personal HR–pace relation, fitted on steady segments of the last 60 days (excluding the first 10 minutes and hills). So HR zones follow your physiology, not a % of max HR.")}</p>
          <div class="chips"><span class="chip">${t("segments")} <b>${seg.length}</b></span><span class="chip">${t("slope")} <b>${num(L("hr_speed_slope"), 1)} bpm per m/s</b></span></div></div>
      </div>

      <div class="grid g-21" style="margin-top:16px">
        <div class="card"><h3>${t("Zone map: your HR–pace relation")} ${info("zones")}</h3><div class="chart tall" id="c-zmap"></div>
          <p class="note">${t("Each dot is a steady segment. Coloured bands are the pace zones; dashed lines are the HR bounds derived from the fit.")}</p></div>
        <div class="card"><h3>${t("Pulse vs Garmin HR zones")}</h3><div class="chart tall" id="c-zcmp"></div>
          <p class="note">${zd.garmin[0] ? `${t("Garmin zones from your watch")} (${String(zd.garmin[0].hr_calc_type ?? "").replace(/_/g, " ")}, max ${num(zd.garmin[0].garmin_max_hr)}).` : ""}</p></div>
      </div>

      <div class="card" style="margin-top:16px"><h3>${t("Where your race paces sit")}</h3><div class="chart" id="c-zrace" style="height:180px"></div></div>

      <div class="section-title">${t("Your training in these zones")}</div>
      <div class="grid g-21">
        <div class="card"><h3>${t("Time in zone per week (by pace)")}</h3><div class="chart" id="c-ztime"></div></div>
        <div class="card"><h3>${t("Intensity distribution, last 4 weeks")}</h3><div class="chart" id="c-zdist"></div>
          <p class="note" id="z-polar"></p></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>${t("Zone boundaries over time")}</h3><div class="chart" id="c-zevo"></div>
        <p class="note">${t("Zones move with your critical speed: as CS improves, every zone gets faster.")}</p></div>`;

    if (!zones.length || !cs) return;
    const pk = (mps: number) => 1000 / mps / 60;
    const fit = zd.hr_fit[0]?.detail ? JSON.parse(zd.hr_fit[0].detail) : null;
    // zone map
    const bands = zones.map((z, i) => [{ xAxis: z.speed_lo > 0 ? pk(z.speed_lo) : 9, itemStyle: { color: ZONE_COLORS[i] + "22" }, name: `Z${i + 1}` }, { xAxis: z.speed_hi ? pk(z.speed_hi) : 2.5 }]);
    const xsP = seg.map((x) => pk(x.gap_mps));
    chart($("#c-zmap"), {
      tooltip: { trigger: "item", formatter: (p: any) => p.value ? `${minLabel(p.value[0])} /km · ${Math.round(p.value[1])} bpm` : "" },
      xAxis: { type: "value", inverse: true, min: Math.min(...xsP, 3.6) - 0.1, max: Math.max(...xsP, 6.0) + 0.2, name: "GAP min/km", nameLocation: "middle", nameGap: 26, axisLabel: { formatter: minLabel } },
      yAxis: { type: "value", scale: true, name: "HR" },
      series: [
        { type: "scatter", symbolSize: 5, data: seg.map((x) => [pk(x.gap_mps), x.hr]), itemStyle: { color: C.text2, opacity: 0.45 },
          markArea: { silent: true, label: { color: C.text2, position: "insideTop" }, data: bands },
          markLine: { symbol: "none", silent: true, lineStyle: { type: "dashed", color: C.text3 }, label: { show: false }, data: zones.filter((z) => z.hr_hi).map((z) => ({ yAxis: z.hr_hi })) } },
        ...(fit ? [{ type: "line", showSymbol: false, data: [Math.max(...xsP, 6.0) + 0.2, Math.min(...xsP, 3.6) - 0.1].map((x) => [x, fit.a + fit.b * (1000 / (x * 60))]), lineStyle: { color: C.cyan, width: 2, shadowBlur: 8, shadowColor: C.cyan } }] : []),
      ],
    });
    // Pulse vs Garmin HR bounds
    const gb: number[] = zd.garmin[0]?.hr_zone_bounds ? JSON.parse(zd.garmin[0].hr_zone_bounds).filter((x: any) => x != null) : [];
    const pulseB = zones.map((z) => [z.hr_lo ?? 90, z.hr_hi ?? (zd.garmin[0]?.garmin_max_hr ?? 190)]);
    const garminB = gb.length >= 6 ? [0, 1, 2, 3, 4].map((i) => [gb[i], gb[i + 1]]) : [];
    const rangeSeries = (data: number[][], name: string, offset: number) => ({
      type: "custom", name, data: data.map((r, i) => [i, r[0], r[1]]),
      renderItem: (_p: any, api: any) => {
        const a0 = api.coord([api.value(1), api.value(0)]), a1 = api.coord([api.value(2), api.value(0)]);
        const h = api.size([0, 1])[1] * 0.3;
        return { type: "rect", shape: { x: a0[0], y: a0[1] - h / 2 + offset * h * 1.1, width: a1[0] - a0[0], height: h, r: 4 },
          style: { fill: offset < 0 ? ZONE_COLORS[api.value(0)] : "transparent", stroke: offset < 0 ? undefined : C.amber, lineWidth: 1.5 } };
      },
      label: { show: true },
    });
    chart($("#c-zcmp"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${p.seriesName} Z${p.value[0] + 1}: ${Math.round(p.value[1])}–${Math.round(p.value[2])} bpm` },
      legend: { top: 0, right: 0, data: ["Pulse", "Garmin"] }, grid: { top: 30, left: 40, right: 16 },
      xAxis: { type: "value", min: 90, max: Math.max(195, ...(gb.length ? gb : [0])) },
      yAxis: { type: "category", data: zones.map((_z, i) => `Z${i + 1}`), inverse: true },
      series: [rangeSeries(pulseB, "Pulse", -0.5), ...(garminB.length ? [rangeSeries(garminB, "Garmin", 0.5)] : [])],
    });
    // race paces on the zone axis
    const marks: [string, number | undefined, string][] = [
      ["5K", latest.pred_5k_s ? 5000 / latest.pred_5k_s.value : undefined, C.coral], ["10K", latest.pred_10k_s ? 10000 / latest.pred_10k_s.value : undefined, C.amber],
      [t("Half"), latest.pred_half_s ? 21097.5 / latest.pred_half_s.value : undefined, C.green], [t("Marathon"), latest.pred_marathon_s ? 42195 / latest.pred_marathon_s.value : undefined, C.cyan],
      ["CS", cs, C.violet], [`${num(L("ref_hr"))} bpm`, L("speed_at_ref_hr"), C.text2],
    ];
    chart($("#c-zrace"), {
      grid: { left: 20, right: 20, top: 40, bottom: 30 },
      xAxis: { type: "value", inverse: true, min: 3.3, max: 6.2, axisLabel: { formatter: minLabel } }, yAxis: { type: "value", show: false, min: 0, max: 1 },
      series: [{ type: "line", data: [], markArea: { silent: true, label: { color: C.text2, position: "insideTop" },
          data: zones.map((z, i) => [{ xAxis: z.speed_lo > 0 ? Math.min(pk(z.speed_lo), 6.2) : 6.2, name: `Z${i + 1}`, itemStyle: { color: ZONE_COLORS[i] + "33" } }, { xAxis: z.speed_hi ? Math.max(pk(z.speed_hi), 3.3) : 3.3 }]) } },
        { type: "scatter", symbol: "diamond", symbolSize: 14, data: marks.filter((m) => m[1]).map((m, i) => ({ value: [pk(m[1]!), 0.12 + (i % 3) * 0.24], name: m[0], itemStyle: { color: m[2], shadowBlur: 10, shadowColor: m[2] } })),
          label: { show: true, position: "top", color: C.text, formatter: (p: any) => `${p.name} ${minLabel(p.value[0])}` } }],
    });
    // time in zone per week
    const zt: Row[] = zd.zone_time;
    const weeks = Array.from(new Set(zt.map((x) => x.week))).sort().slice(-12);
    chart($("#c-ztime"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${Math.round(v)} min` }, legend: { top: 0, right: 0 }, grid: { top: 36 },
      xAxis: { type: "category", data: weeks.map((w) => w.slice(5)) }, yAxis: { type: "value", name: "min" },
      series: NAMES.map((n, i) => ({ name: `Z${i + 1}`, type: "bar", stack: "z", barMaxWidth: 22, itemStyle: { color: ZONE_COLORS[i] },
        data: weeks.map((w) => (zt.find((x) => x.week === w && x.zone === n)?.by_pace_s ?? 0) / 60) })),
    });
    const last4 = weeks.slice(-4);
    const tot = (key: string) => NAMES.map((n) => zt.filter((x) => last4.includes(x.week) && x.zone === n).reduce((a2, x) => a2 + (x[key] ?? 0), 0));
    const byP = tot("by_pace_s"), byH = tot("by_hr_s");
    const pct = (arr: number[]) => { const s2 = arr.reduce((a2, b2) => a2 + b2, 0) || 1; return arr.map((x) => (x / s2) * 100); };
    const pP = pct(byP), pH = pct(byH);
    chart($("#c-zdist"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v.toFixed(0)}%` }, legend: { top: 0, right: 0 }, grid: { top: 36, left: 70 },
      xAxis: { type: "value", max: 100, axisLabel: { formatter: "{value}%" } }, yAxis: { type: "category", data: [t("by pace"), t("by HR")] },
      series: NAMES.map((_n, i) => ({ name: `Z${i + 1}`, type: "bar", stack: "d", barWidth: "45%", itemStyle: { color: ZONE_COLORS[i] }, data: [pP[i], pH[i]] })),
    });
    const easy = pP[0] + pP[1], mid = pP[2] + pP[3], hard = pP[4];
    $("#z-polar")!.textContent = `${t("By pace")}: ${easy.toFixed(0)}% ${t("easy")} (Z1–Z2) · ${mid.toFixed(0)}% ${t("heavy")} (Z3–Z4) · ${hard.toFixed(0)}% ${t("severe")} (Z5). ${t("A typical endurance distribution is ~75–80% easy.")}`;
    // boundaries over time
    const csS = est.filter((e) => e.metric === "cs_mps");
    chart($("#c-zevo"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => minLabel(v) + " /km" }, legend: { top: 0, right: 0 }, grid: { top: 36, left: 56 },
      xAxis: { type: "time" }, yAxis: { type: "value", inverse: true, scale: true, axisLabel: { formatter: minLabel } },
      series: FR.slice(1).map((f, i) => glowLine(`Z${i + 1}/Z${i + 2}`, csS.map((e) => [e.date, pk(e.value * f)]), ZONE_COLORS[i + 1], false, { lineStyle: { width: 1.5, color: ZONE_COLORS[i + 1] } })),
    });
    void DOMAIN;
  },

  async calendar(el, _est, arg?: { weeks?: number }) {
    const weeks = arg?.weeks ?? calWeeks;
    calWeeks = weeks;
    const L = (en: string, it: string) => (getLang() === "it" ? it : en);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const addD = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const now = new Date();
    const monday = addD(now, -((now.getDay() + 6) % 7));
    const from = addD(monday, -7 * (weeks - 1));
    const d = await call<Row>("calendar", { from: iso(from), to: iso(addD(monday, 6)) });
    const acts: Row[] = d.activities;
    const byDay: Record<string, Row[]> = {};
    acts.forEach((a) => (byDay[a.date] ??= []).push(a));
    const loadBy: Record<string, Row> = Object.fromEntries((d.load as Row[]).map((r) => [r.date, r]));
    const first: string | undefined = d.first?.[0]?.first;
    const todayS = iso(now);
    const esc = (x: any) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    const hm = (x?: number | null) => { if (!x) return "–"; const m = Math.round(x / 60); return m < 60 ? `${m}′` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`; };
    const det = (a: Row) => { try { return a.wdetail ? JSON.parse(a.wdetail) : {}; } catch { return {}; } };
    const zoneOf = (x: number, b: number[]) => (x < b[0] ? 0 : x < b[1] ? 1 : x < b[2] ? 2 : x < b[3] ? 3 : 4);
    const zbar = (z: number[] | undefined) => {
      const tot = (z ?? []).reduce((p, c) => p + c, 0);
      return tot > 0 ? `<div class="czb">${z!.map((v, i) => `<i style="flex:${v};background:${ZONE_COLORS[i]}"></i>`).join("")}</div>` : "";
    };
    // intensity profile: one bar per time bucket, height = GAP as a fraction of CS, colour = Pulse zone
    const profile = (x: Row) => {
      const p: number[] = x.profile ?? [], b: number[] = x.bounds;
      if (!p.length || !b) return "";
      const h = (v: number) => Math.max(0, Math.min(1, (v - 0.45) / 0.75)) * 22;
      return `<svg class="cprof" viewBox="0 0 ${p.length} 22" preserveAspectRatio="none">${p.map((v, i) => v > 0.2 ? `<rect x="${i}" y="${(22 - h(v)).toFixed(1)}" width="1.02" height="${h(v).toFixed(1)}" fill="${ZONE_COLORS[zoneOf(v, b)]}"/>` : "").join("")}</svg>`;
    };
    const box = (a: Row) => {
      if (!isRun(a.type)) {
        const dur = a.moving_s || a.duration_s || a.elapsed_s;
        return `<div class="cbox other" data-act="${a.activity_id}" title="${esc(a.name)}"><div class="cb-top"><span class="cb-sport">${sportLabel(a.type)}</span></div>
          <div class="cb-main">${hm(dur)}</div><div class="cb-sub">${a.calories ? `${num(a.calories)} kcal` : ""}${a.avg_hr ? ` · ${num(a.avg_hr)} bpm` : ""}</div></div>`;
      }
      const x = det(a);
      const sum = (getLang() === "it" ? a.summary_it : a.summary_en) || "";
      const showSum = a.wtype && !["easy", "recovery", "long", "unknown", "easy_strides"].includes(a.wtype) && sum;
      return `<div class="cbox" data-act="${a.activity_id}" style="--wc:${wColor(a.wtype)}" title="${esc(a.name)}${sum ? " · " + esc(sum) : ""}">
        <div class="cb-top">${a.wtype ? wChip(a.wtype, a.wconf, a.wsource === "manual") : `<span class="cb-sport">${sportLabel(a.type)}</span>`}${a.training_load ? `<span class="cb-load" title="${L("Training load", "Carico")}">${num(a.training_load)}</span>` : ""}</div>
        <div class="cb-main">${km(a.distance_m)} km · ${hm(a.moving_s)}</div>
        <div class="cb-sub">${paceS(a.avg_pace_s_per_km)}/km · ${num(a.avg_hr)} bpm</div>
        ${showSum ? `<div class="cb-sum">${esc(sum)}</div>` : ""}
        ${profile(x)}${zbar(x.zones_s)}</div>`;
    };
    const names = getLang() === "it" ? ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const months = (m: number) => new Date(2000, m, 1).toLocaleString(getLang() === "it" ? "it-IT" : "en-GB", { month: "short" });
    const present = new Set<string>();
    let rowsH = "";
    for (let w = 0; w < weeks; w++) {
      const ws = addD(from, 7 * w);
      let cells = "", kmT = 0, runT = 0, allT = 0, load = 0, nRun = 0, nQ = 0;
      const zw = [0, 0, 0, 0, 0];
      for (let i = 0; i < 7; i++) {
        const day = addD(ws, i), ds = iso(day);
        const list = byDay[ds] ?? [];
        list.forEach((a) => {
          allT += a.moving_s || a.duration_s || 0;
          load += a.training_load || 0;
          if (isRun(a.type)) {
            kmT += (a.distance_m || 0) / 1000; runT += a.moving_s || 0; nRun++;
            if (a.wtype) { present.add(a.wtype); if (WTYPES[a.wtype]?.quality) nQ++; }
            (det(a).zones_s ?? []).forEach((v: number, k: number) => (zw[k] += v));
          }
        });
        const lab = day.getDate() === 1 || (w === 0 && i === 0) ? `${day.getDate()} ${months(day.getMonth())}` : `${day.getDate()}`;
        cells += `<div class="cday${ds === todayS ? " today" : ""}${ds > todayS ? " future" : ""}"><div class="cdate">${lab}</div>${list.map(box).join("")}</div>`;
      }
      const sun = iso(addD(ws, 6));
      const cur = iso(ws) === iso(monday);
      const ld = loadBy[sun] ?? (cur ? loadBy[todayS] : undefined);
      cells += `<div class="cweek${cur ? " current" : ""}">
        <div class="cw-km">${kmT.toFixed(1)}<small> km</small></div>
        <div class="cw-row">${hm(runT)} ${L("running", "corsa")}${allT > runT + 60 ? ` · ${hm(allT)} ${L("total", "totale")}` : ""}</div>
        <div class="cw-row">${nRun} ${L(nRun === 1 ? "run" : "runs", nRun === 1 ? "corsa" : "corse")} · ${nQ} ${L("quality", "qualità")} · ${L("load", "carico")} ${num(load)}</div>
        ${zbar(zw)}
        ${ld ? `<div class="cw-row dim">${L("Fitness", "Forma")} ${num(ld.ctl)} · ${L("Fatigue", "Fatica")} ${num(ld.atl)} · ${L("Form", "Freschezza")} ${ld.tsb > 0 ? "+" : ""}${num(ld.tsb)}</div>` : ""}</div>`;
      // newest week first: the current week is always the top row
      rowsH = `<div class="cweekrow${cur ? " cur" : ""}">${cells}</div>` + rowsH;
    }
    const legend = WTYPE_ORDER.filter((k) => present.has(k)).map((k) => wChip(k)).join(" ");
    const more = !!first && first < iso(from);
    el.innerHTML = `${header("Calendar", L("Every session in its week, with the type Pulse recognises from its structure and your own zones", "Ogni allenamento nella sua settimana, con il tipo che Pulse riconosce dalla struttura e dalle tue zone"))}
      <div class="clegend">${legend} ${info("workout_type")}</div>
      <div class="cal">
        <div class="cweekrow head">${names.map((n) => `<div>${n}</div>`).join("")}<div>${L("Week", "Settimana")}</div></div>
        ${rowsH}
      </div>
      ${more ? `<div style="text-align:center;margin:14px 0 8px"><button class="btn ghost" id="cal-more">${L("Show 12 earlier weeks", "Mostra 12 settimane precedenti")}</button></div>` : ""}`;
    $("#cal-more")?.addEventListener("click", () => go("calendar", { weeks: weeks + 12 }));
    el.querySelectorAll<HTMLElement>("[data-act]").forEach((b) => b.addEventListener("click", () => go("activity", Number(b.dataset.act))));
  },
  async activities(el) {
    const acts = await call<Row[]>("activities");
    el.innerHTML = `${header("Activities", `${acts.length} ${t("activities · click a row for streams, laps and model features")}`)}
      <div class="card"><div class="table-wrap" style="max-height:calc(100vh - 200px)"><table><thead><tr><th>Date</th><th>Name</th><th>Type</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace</th><th class="num">HR</th><th class="num">Load</th><th class="num">TE</th><th class="num">RPE</th><th class="num">Decoupling</th></tr></thead>
      <tbody>${acts.map((a) => `<tr class="click" data-act="${a.activity_id}"><td>${a.date}</td><td>${a.name ?? ""} ${a.wtype ? wChip(a.wtype, a.wconf) : a.event ? `<span class="tag ${a.event === "race" ? "build" : "calibrate"}">${t(a.event === "race" ? "race" : "test")}</span>` : ""}</td><td style="color:var(--text-3)">${(a.type ?? "").replace("_", " ")}</td><td class="num">${km(a.distance_m)}</td><td class="num">${hms(a.moving_s)}</td><td class="num">${a.type?.includes("run") ? paceS(a.avg_pace_s_per_km) : "–"}</td><td class="num">${num(a.avg_hr)}</td><td class="num">${num(a.training_load)}</td><td class="num">${num(a.aerobic_te, 1)}</td><td class="num">${a.rpe ? num(a.rpe / 10) : "–"}</td><td class="num">${decoFlag(a.decoupling_pct)}</td></tr>`).join("")}</tbody></table></div></div>`;
    el.querySelectorAll<HTMLElement>("[data-act]").forEach((tr) => tr.addEventListener("click", () => go("activity", Number(tr.dataset.act))));
  },

  async activity(el, _est, id: number) {
    const d = await call<Row>("activity", { id });
    const a: Row = d.summary[0] ?? {};
    const f: Row = d.features[0] ?? {};
    const s: Row[] = d.samples;
    const ev: Row | undefined = d.event?.[0];
    const evNow = ev ? (ev.source === "manual" ? ev.kind : "auto") : "auto";
    const wt: Row | undefined = d.wtype?.[0];
    // Strength and other non-run sports: no pace, GAP, workout type or physiology estimates, only time, kcal and HR.
    if (!isRun(a.type)) {
      const hrS = s.filter((p) => p.hr != null);
      el.innerHTML = `<span class="back" id="back">${backLabel()}</span>${header(a.name ?? "Activity", `${a.start_local ?? ""} · ${sportLabel(a.type)}`)}
        <div class="grid g-3">
          ${kpi("Duration", hms(a.moving_s || a.duration_s || a.elapsed_s), "", a.elapsed_s ? `elapsed ${hms(a.elapsed_s)}` : "")}
          ${kpi("Calories", num(a.calories), "kcal", "")}
          ${kpi("Heart rate", num(a.avg_hr), "bpm", `max ${num(a.max_hr)}`)}
        </div>
        <div class="card" style="margin-top:16px"><h3>Heart rate over time</h3>${hrS.length ? `<div class="chart" id="c-hr"></div>` : `<div class="empty">No heart rate data in this file.</div>`}</div>`;
      $("#back")!.addEventListener("click", goBack);
      if (hrS.length) chart($("#c-hr"), {
        tooltip: { trigger: "axis" },
        grid: { top: 16, left: 50, right: 16, bottom: 30 },
        xAxis: { type: "value", min: 0, max: Math.ceil(hrS[hrS.length - 1].t_s / 60), axisLabel: { formatter: "{value}′" } },
        yAxis: { type: "value", scale: true },
        series: [glowLine("HR", hrS.map((p) => [p.t_s / 60, p.hr]), C.coral, true, { smooth: false })],
      });
      return;
    }
    const evLabel = ev ? `${t(ev.kind === "race" ? "Recognised as race" : "Recognised as test")} (${t(ev.source === "manual" ? "set by you" : ev.source === "garmin" ? "Garmin tag" : "automatic")})` : t("Not a race or test");
    el.innerHTML = `<span class="back" id="back">${backLabel()}</span>${header(a.name ?? "Activity", `${a.start_local ?? ""} · ${(a.type ?? "").replace("_", " ")}${a.temp_c != null ? ` · ${Math.round(a.temp_c)}°C, ${t("dew point")} ${Math.round(a.dew_c)}°C` : ""}`)}
      ${(a.type ?? "").includes("run") ? `<div class="evbar"><span>${evLabel}</span>
        <div class="ranges" style="margin:0">${[["auto", "Automatic"], ["race", "Race"], ["test", "Test"], ["none", "Not a race"]].map(([k, l]) => `<span data-ev="${k}" class="${evNow === k ? "on" : ""}">${t(l)}</span>`).join("")}</div></div>` : ""}
      ${wt ? `<div class="evbar"><span>${wChip(wt.type, wt.confidence, wt.source === "manual")} <span style="margin-left:8px">${(getLang() === "it" ? wt.summary_it : wt.summary_en) || ""}</span>
        <span style="color:var(--text-3);margin-left:8px">${wt.source === "manual" ? t("set by you") : `${t("automatic")} · ${Math.round(wt.confidence * 100)}%`}</span>${info("workout_type")}</span>
        <select class="wsel" id="wsel"><option value="auto">${t("Automatic")}</option>${WTYPE_ORDER.filter((k) => k !== "unknown").map((k) => `<option value="${k}" ${wt.source === "manual" && wt.type === k ? "selected" : ""}>${wLabel(k)}</option>`).join("")}</select></div>` : ""}
      <div class="grid g-5">
        ${kpi("Distance", km(a.distance_m), "km", `${num(a.elev_gain_m)} m gain`)}
        ${kpi("Moving time", hms(a.moving_s), "", `elapsed ${hms(a.elapsed_s)}`)}
        ${kpi("Pace / GAP", paceS(a.avg_pace_s_per_km), "/km", `GAP ${pace(f.gap_mps)} /km`, "gap")}
        ${kpi("Heart rate", num(a.avg_hr), "bpm", `max ${num(a.max_hr)}`)}
        ${kpi("Decoupling", f.decoupling_pct != null ? num(f.decoupling_pct, 1) : "–", "%", f.ef ? `EF ${(f.ef * 60).toFixed(2)}` : "", "decoupling")}
      </div>
      <div class="grid g-21" style="margin-top:16px">
        <div class="card"><h3>Pace · heart rate · elevation</h3><div class="chart tall" id="c-streams"></div></div>
        <div class="card"><h3>Route</h3><div class="chart tall" id="c-route"></div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Efficiency (EF) · GAP / HR ${info("ef")}</h3><div class="chart" id="c-ef"></div><div id="ef-note"></div></div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>Cadence · power</h3><div class="chart" id="c-dyn"></div></div>
        <div class="card"><h3>DFA-α1 during the run ${info("hrvt")}</h3>${d.dfa.length ? `<div class="chart" id="c-adfa"></div><div id="dfa-sum"></div>` : `<div class="empty">No beat-to-beat data in this file.</div>`}</div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Laps</h3><div class="table-wrap"><table><thead><tr><th>#</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace</th><th class="num">HR</th><th class="num">Max HR</th><th class="num">Cadence</th><th class="num">Power</th><th class="num">Gain</th></tr></thead>
        <tbody>${(d.laps as Row[]).map((l) => `<tr><td>${l.lap_index + 1}</td><td class="num">${km(l.distance_m)}</td><td class="num">${hms(l.duration_s)}</td><td class="num">${pace(l.avg_speed_mps)}</td><td class="num">${num(l.avg_hr)}</td><td class="num">${num(l.max_hr)}</td><td class="num">${num(l.avg_cadence_spm)}</td><td class="num">${num(l.avg_power_w)}</td><td class="num">${num(l.elev_gain_m)}</td></tr>`).join("")}</tbody></table></div></div>`;
    $("#back")!.addEventListener("click", goBack);
    $("#wsel")?.addEventListener("change", async (e) => {
      if (!canSync()) return;
      await call("set_workout_type", { activityId: id, kind: (e.target as HTMLSelectElement).value });
      const con = $("#console")!;
      con.textContent = t("Recomputing models…") + "\n";
      con.classList.add("open");
      await call("run_models");
      con.textContent += "✓";
      setTimeout(() => con.classList.remove("open"), 2500);
      go("activity", id, true);
    });
    el.querySelectorAll<HTMLElement>("[data-ev]").forEach((b) => b.addEventListener("click", async () => {
      if (!canSync()) return;
      await call("set_event", { activityId: id, kind: b.dataset.ev! });
      const con = $("#console")!;
      con.textContent = t("Recomputing models…") + "\n";
      con.classList.add("open");
      await call("run_models");
      con.textContent += "✓";
      setTimeout(() => con.classList.remove("open"), 2500);
      go("activity", id, true);
    }));
    if (!s.length) return;
    const x = s.map((p) => (p.distance_m ?? 0) / 1000);
    const smooth = (arr: (number | null)[], k = 5) => arr.map((_, i) => {
      const w = arr.slice(Math.max(0, i - k), i + k + 1).filter((v): v is number => v != null);
      return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
    });
    const pz = smooth(s.map((p) => (p.speed_mps > 0.8 ? 1000 / p.speed_mps / 60 : null)));
    // Robust pace range: stops and GPS glitches should not flatten the trace.
    const sorted = pz.filter((v): v is number => v != null).sort((a, b) => a - b);
    const q = (f: number) => sorted[Math.floor(f * (sorted.length - 1))];
    const pMin = Math.floor((q(0.01) - 0.25) * 4) / 4, pMax = Math.ceil((q(0.97) + 0.25) * 4) / 4;
    const axisX = { type: "value", min: 0, max: Math.ceil(x[x.length - 1] || 1), axisLabel: { formatter: "{value} km" } };
    chart($("#c-streams"), {
      tooltip: { trigger: "axis" },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      grid: [{ top: 10, height: "36%", left: 50, right: 16 }, { top: "47%", height: "24%", left: 50, right: 16 }, { top: "77%", height: "15%", left: 50, right: 16 }],
      xAxis: [{ ...axisX, gridIndex: 0, axisLabel: { show: false } }, { ...axisX, gridIndex: 1, axisLabel: { show: false } }, { ...axisX, gridIndex: 2 }],
      yAxis: [{ gridIndex: 0, inverse: true, min: pMin, max: pMax, axisLabel: { formatter: minLabel } }, { gridIndex: 1, scale: true }, { gridIndex: 2, scale: true }],
      series: [
        glowLine(t("Pace"), x.map((v, i) => [v, pz[i]]), C.cyan, false, { xAxisIndex: 0, yAxisIndex: 0, smooth: false, tooltip: { valueFormatter: (v: number) => minLabel(v) } }),
        glowLine("HR", x.map((v, i) => [v, s[i].hr]), C.coral, false, { xAxisIndex: 1, yAxisIndex: 1, smooth: false }),
        glowLine(t("Elevation"), x.map((v, i) => [v, s[i].altitude_m]), C.violet, true, { xAxisIndex: 2, yAxisIndex: 2 }),
      ],
    });
    // EF along the run: 2-min GAP / 2-min HR, with the decoupling halves and the 28-day median as references
    const gapS = gapSpeeds(s), efS = efSeries(s, gapS), halves = efHalves(s, gapS);
    const ef28 = latest.ef_28d?.value ? latest.ef_28d.value * 60 : null;
    const efVals = efS.filter((v): v is number => v != null).sort((a2, b2) => a2 - b2);
    if (efVals.length) {
      const eq = (f: number) => efVals[Math.floor(f * (efVals.length - 1))];
      const refs = [halves?.a.ef, halves?.b.ef, ef28].filter((v): v is number => v != null);
      const yMin = Math.floor(Math.min(eq(0.02), ...refs) * 20 - 1) / 20, yMax = Math.ceil(Math.max(eq(0.98), ...refs) * 20 + 1) / 20;
      const hl = (y: number, k0: number, k1: number, name: string, color: string) =>
        [{ coord: [k0, y], name, lineStyle: { color, type: "solid", width: 2 }, label: { color, formatter: name, position: "insideStartTop" } }, { coord: [k1, y] }];
      const lines: any[] = [];
      if (halves) {
        lines.push(hl(halves.a.ef, halves.a.km0, halves.a.km1, t("1st half"), C.green));
        lines.push(hl(halves.b.ef, halves.b.km0, halves.b.km1, t("2nd half"), C.amber));
      }
      chart($("#c-ef"), {
        tooltip: { trigger: "axis", formatter: (ps: any[]) => {
          const i = ps[0]?.dataIndex; if (i == null || efS[i] == null) return "";
          return `${x[i].toFixed(2)} km<br>EF <b>${efS[i]!.toFixed(2)}</b><br>GAP ${minLabel(1000 / gapS[i]! / 60)} /km<br>${t("HR")} ${num(s[i].hr)} bpm`;
        } },
        grid: { top: 16, left: 50, right: 16, bottom: 30 },
        xAxis: axisX,
        yAxis: { type: "value", min: yMin, max: yMax, axisLabel: { formatter: (v: number) => v.toFixed(2) } },
        series: [glowLine("EF", x.map((v, i) => [v, efS[i]]), C.cyan, false, { smooth: false, connectNulls: false,
          markLine: { symbol: "none", silent: true, data: [...lines,
            ...(ef28 ? [{ yAxis: ef28, name: t("your 28-day median"), lineStyle: { color: C.text3, type: "dashed" }, label: { formatter: t("28-day median"), color: C.text3, position: "insideEndTop" } }] : [])] } })],
      });
      const iv = ["threshold_intervals", "vo2_intervals", "short_intervals", "hills", "fartlek"].includes(wt?.type);
      $("#ef-note")!.innerHTML = `<div class="chips" style="margin-top:10px">
          ${halves ? `<span class="chip" style="color:var(--green)">${t("1st half")} <b>${halves.a.ef.toFixed(2)}</b></span>
          <span class="chip" style="color:var(--amber)">${t("2nd half")} <b>${halves.b.ef.toFixed(2)}</b></span>
          <span class="chip">${t("decoupling")} <b>${halves.decoupling.toFixed(1)}%</b></span>` : ""}
          ${ef28 ? `<span class="chip">${t("your 28-day median")} <b>${ef28.toFixed(2)}</b></span>` : ""}</div><p class="note">${t("EF in m/min per bpm, from 2-minute averages of GAP and heart rate. Higher means more speed per heartbeat. The gap between the two halves is the decoupling.")}${iv ? " " + t("In intervals EF swings with heart-rate lag: HR stays high while you jog the recoveries and lags behind at the start of each rep. Compare reps with reps, not the two halves.") : ""}</p>`;
    } else $("#c-ef")!.outerHTML = `<div class="empty">${t("Not enough moving data with heart rate.")}</div>`;
    const gps = s.filter((p) => p.lat != null);
    if (gps.length) {
      const lat0 = gps.reduce((a, p) => a + p.lat, 0) / gps.length;
      const k = Math.cos((lat0 * Math.PI) / 180);
      const xsR = gps.map((p) => p.lon * k), ysR = gps.map((p) => p.lat);
      const [x0, x1, y0, y1] = [Math.min(...xsR), Math.max(...xsR), Math.min(...ysR), Math.max(...ysR)];
      const box = $("#c-route")!.getBoundingClientRect();
      const span = Math.max((x1 - x0) / box.width, (y1 - y0) / box.height) * 1.08;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      chart($("#c-route"), {
        grid: { left: 0, right: 0, top: 0, bottom: 0 },
        xAxis: { type: "value", show: false, min: cx - (span * box.width) / 2, max: cx + (span * box.width) / 2 },
        yAxis: { type: "value", show: false, min: cy - (span * box.height) / 2, max: cy + (span * box.height) / 2 },
        visualMap: { show: false, dimension: 2, min: 110, max: 180, inRange: { color: [C.cyan, C.green, C.amber, C.coral] } },
        series: [{ type: "line", showSymbol: false, data: gps.map((p) => [p.lon * k, p.lat, p.hr ?? 140]), lineStyle: { width: 3, shadowBlur: 12, shadowColor: "rgba(56,232,255,0.6)" } }],
      });
    }
    chart($("#c-dyn"), {
      tooltip: { trigger: "axis" },
      grid: [{ top: 10, height: "38%", left: 50, right: 16 }, { top: "58%", height: "32%", left: 50, right: 16 }],
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      xAxis: [{ ...axisX, gridIndex: 0, axisLabel: { show: false } }, { ...axisX, gridIndex: 1 }],
      yAxis: [{ gridIndex: 0, scale: true }, { gridIndex: 1, scale: true }],
      series: [
        glowLine(t("Cadence"), x.map((v, i) => [v, s[i].cadence_spm]), C.green, false, { xAxisIndex: 0, yAxisIndex: 0, smooth: false }),
        glowLine(t("Power"), x.map((v, i) => [v, s[i].power_w]), C.amber, false, { xAxisIndex: 1, yAxisIndex: 1, smooth: false }),
      ],
    });
    if (d.dfa.length) {
      const dw: Row[] = d.dfa;
      chart($("#c-adfa"), {
        tooltip: { trigger: "axis", valueFormatter: (v: number) => v?.toFixed(2) },
        grid: { top: 20, left: 44, right: 120 },
        xAxis: { type: "value", axisLabel: { formatter: (v: number) => `${Math.round(v / 60)}′` } },
        yAxis: { type: "value", min: 0.2, max: 1.5 },
        series: [glowLine("α1", dw.map((w) => [w.t_mid_s, w.alpha1]), C.cyan, false, {
          markArea: { silent: true, label: { position: "right", fontSize: 11, distance: 8 }, data: [
            [{ yAxis: 0.75, name: t("below LT1 · easy"), itemStyle: { color: "rgba(74,222,128,0.08)" }, label: { color: C.green } }, { yAxis: 1.5 }],
            [{ yAxis: 0.5, name: t("between LT1 and LT2"), itemStyle: { color: "rgba(255,181,71,0.08)" }, label: { color: C.amber } }, { yAxis: 0.75 }],
            [{ yAxis: 0.2, name: t("above LT2 · hard"), itemStyle: { color: "rgba(255,93,115,0.08)" }, label: { color: C.red } }, { yAxis: 0.5 }]] } })],
      });
      // skip the first 10 minutes: alpha1 needs a steady state to be meaningful
      const body = dw.filter((w) => w.t_mid_s > 600);
      const share = (f: (a: number) => boolean) => body.length ? Math.round((body.filter((w) => f(w.alpha1)).length / body.length) * 100) : 0;
      const avg = body.reduce((a2, w) => a2 + w.alpha1, 0) / (body.length || 1);
      const avgHr = body.reduce((a2, w) => a2 + (w.hr ?? 0), 0) / (body.length || 1);
      const easyRun = (a.avg_hr ?? 999) < (latest.lt2_hr?.value ?? 165) * 0.88;
      $("#dfa-sum")!.innerHTML = `<div class="chips" style="margin-top:10px">
          <span class="chip">${t("mean α1")} <b>${avg.toFixed(2)}</b> ${t("at")} ${num(avgHr)} bpm</span>
          <span class="chip" style="color:var(--green)">${t("below LT1")} <b>${share((x) => x >= 0.75)}%</b></span>
          <span class="chip" style="color:var(--amber)">${t("between")} <b>${share((x) => x < 0.75 && x >= 0.5)}%</b></span>
          <span class="chip" style="color:var(--red)">${t("above LT2")} <b>${share((x) => x < 0.5)}%</b></span></div>
        ${easyRun && avg < 0.75 ? `<p class="note">${t("α1 stayed below 0.75 on an easy run. Typical causes: fatigue from recent hard sessions (α1 drops when you're tired), heat, poor sleep, or a very high vagal tone. One run is not enough to set thresholds: Pulse waits for runs that also include harder efforts.")}</p>` : ""}`;
    }
  },

  async body(el, _est, dateArg?: string) {
    const days = await call<string[]>("days_with_detail");
    const dly = await call<Row[]>("daily", { days: 180 });
    const all = Array.from(new Set([...dly.map((d) => d.date), ...days])).sort();
    const date = dateArg ?? days[days.length - 1] ?? all[all.length - 1];
    if (!date) {
      el.innerHTML = `${header("Body", "")}<div class="empty">Daily wellness data is still syncing.</div>`;
      return;
    }
    const d = await call<Row>("day", { date });
    const sum: Row = d.summary[0] ?? {};
    const base: Row = d.baseline[0] ?? {};
    const sl = d.sleep, dto: Row = sl.dto ?? {};
    const idx = all.indexOf(date);
    const loc = getLang() === "it" ? "it-IT" : "en-GB";
    const nice = new Date(date + "T12:00:00").toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" });
    const delta = (v: any, b: any, unit = "", dec = 0, invert = false) => {
      if (v == null || b == null) return "";
      const x = v - b, good = invert ? x < 0 : x > 0;
      return `<span class="flag ${Math.abs(x) < 0.5 * Math.pow(10, -dec) ? "" : good ? "good" : "warn"}">${x > 0 ? "+" : ""}${x.toFixed(dec)}${unit} ${t("vs 30-day avg")}</span>`;
    };
    const cap = (k: string) => k.charAt(0) + k.slice(1).toLowerCase();
    const qual = (k?: string) => (k ? `<span class="flag ${k === "EXCELLENT" || k === "GOOD" ? "good" : k === "FAIR" ? "warn" : "bad"}">${t(cap(k))}</span>` : "");
    const FACTORS: Record<string, string> = { totalDuration: "Duration", stress: "Stress", awakeCount: "Awakenings", restlessness: "Restlessness", deepPercentage: "Deep sleep", remPercentage: "REM sleep", lightPercentage: "Light sleep" };
    const scores: Row = dto.sleepScores ?? {};
    const hasNight = (sl.levels as any[]).length > 0;
    const hasDay = Array.isArray(d.day.hr) && d.day.hr.length > 0;

    el.innerHTML = `${header("Body", "Your night and your day, judged against your own 30-day baseline")}
      <div class="daynav">
        <button class="btn ghost" id="prev" ${idx <= 0 ? "disabled" : ""}>‹</button>
        <div class="dayname">${nice}</div>
        <button class="btn ghost" id="next" ${idx >= all.length - 1 ? "disabled" : ""}>›</button>
        <input type="date" id="pick" value="${date}" min="${all[0]}" max="${all[all.length - 1]}">
      </div>

      ${await readinessCard(date)}
      <div class="section-title">${t("Night")}</div>
      <div class="grid g-3">
        ${kpi("Sleep score", num(sum.sleep_score ?? scores.overall?.value), "", "", undefined, true, scores.overall?.qualifierKey ? t(cap(scores.overall.qualifierKey)) : undefined)}
        ${kpi("Sleep", hms(sum.sleep_s).replace(/:\d\d$/, ""), "h", `${t("in bed")} ${dto.sleepStartTimestampLocal ? new Date(dto.sleepStartTimestampLocal - 0).toISOString().slice(11, 16) : "–"} → ${dto.sleepEndTimestampLocal ? new Date(dto.sleepEndTimestampLocal - 0).toISOString().slice(11, 16) : "–"}`, undefined, false, base.sleep_s && sum.sleep_s ? `${sum.sleep_s - base.sleep_s > 0 ? "+" : ""}${Math.round((sum.sleep_s - base.sleep_s) / 60)} min ${t("vs 30-day avg")}` : undefined)}
        ${kpi("Overnight HRV", num(sl.avg_hrv ?? sum.hrv_last_night), "ms", `${t("status")}: ${t(cap(String(sl.hrv_status ?? sum.hrv_status ?? "–")))}`, "hrv_night", false, base.hrv && (sl.avg_hrv ?? sum.hrv_last_night) ? `${(sl.avg_hrv ?? sum.hrv_last_night) - base.hrv > 0 ? "+" : ""}${((sl.avg_hrv ?? sum.hrv_last_night) - base.hrv).toFixed(0)} ms ${t("vs 30-day avg")}` : undefined)}
        ${kpi("Lowest sleep HR", num(sum.sleep_min_hr), "bpm", `${t("average")} ${num(sum.sleep_avg_hr)} · ${t("resting")} ${num(sl.resting_hr ?? sum.resting_hr)}`, "rhr", false, base.min_hr && sum.sleep_min_hr ? `${sum.sleep_min_hr - base.min_hr > 0 ? "+" : ""}${(sum.sleep_min_hr - base.min_hr).toFixed(1)} bpm ${t("vs 30-day avg")}` : undefined)}
        ${kpi("Body battery recharged", sl.bb_change != null ? "+" + sl.bb_change : num(sum.bb_overnight_gain), "", `${t("morning")} ${num(sum.bb_high)}`, undefined, false, base.bb_gain && sl.bb_change != null ? `${sl.bb_change - base.bb_gain > 0 ? "+" : ""}${(sl.bb_change - base.bb_gain).toFixed(0)} ${t("vs 30-day avg")}` : undefined)}
        ${kpi("Breathing · SpO2", num(sum.sleep_resp_avg ?? dto.averageRespirationValue), "brpm", `SpO2 ${num(dto.averageSpO2Value)}% · min ${num(dto.lowestSpO2Value)}%`)}
      </div>
      <div class="grid g-21" style="margin-top:16px">
        <div class="card"><h3>${t("Night timeline")}</h3>${hasNight ? `<div class="chart" id="c-night" style="height:560px"></div>` : `<div class="empty">${t("No minute-level sleep data for this night.")}</div>`}</div>
        <div class="card"><h3>${t("Sleep architecture vs optimal range")}</h3><div class="chart" id="c-arch" style="height:260px"></div>
          <h3 style="margin-top:12px">${t("Sleep score factors")}</h3><div class="factors">${["totalDuration", "stress", "awakeCount", "restlessness", "deepPercentage", "remPercentage", "lightPercentage"].filter((k) => scores[k]).map((k) => `<div class="factor"><span>${t(FACTORS[k])}</span>${qual(scores[k].qualifierKey)}</div>`).join("")}</div>
          <p class="note">${dto.sleepScoreFeedback ? t("Garmin feedback") + ": " + String(dto.sleepScoreFeedback).toLowerCase().replace(/_/g, " ") : ""}</p></div>
      </div>

      <div class="section-title">${t("Day")}</div>
      <div class="grid g-4">
        ${kpi("Resting HR", num(sum.resting_hr), "bpm", "", "rhr", false, base.rhr && sum.resting_hr ? `${sum.resting_hr - base.rhr > 0 ? "+" : ""}${(sum.resting_hr - base.rhr).toFixed(1)} bpm ${t("vs 30-day avg")}` : undefined)}
        ${kpi("Stress (daily average)", num(sum.stress_avg), "", `max ${num(sum.stress_max)}`)}
        ${kpi("Body battery", `${num(sum.bb_high)} → ${num(sum.bb_low)}`, "", `${t("charged")} +${num(sum.bb_charged)} · ${t("drained")} −${num(sum.bb_drained)}`)}
        ${kpi("Steps", sum.steps ? Number(sum.steps).toLocaleString(loc) : "–", "", `${num(sum.active_kcal)} kcal ${t("active")}`)}
      </div>
      <div class="card" style="margin-top:16px"><h3>${t("24-hour timeline")}</h3>${hasDay ? `<div class="chart" id="c-day" style="height:420px"></div>` : `<div class="empty">${t("No intraday data for this day.")}</div>`}</div>

      <div class="section-title">${t("Trends")}</div>
      <div style="margin:-6px 0 12px">${smoothBar(() => go("body", date), "sm-body")}</div>
      <div class="grid g-2">
        <div class="card"><h3>Overnight HRV ${info("hrv_night")}</h3><div class="chart" id="c-hrv"></div></div>
        <div class="card"><h3>${t("Sleeping heart rate")}</h3><div class="chart" id="c-shr"></div></div>
        <div class="card"><h3>Sleep stages</h3><div class="chart" id="c-sleep"></div></div>
        <div class="card"><h3>${t("Sleep score")}</h3><div class="chart" id="c-score"></div></div>
        <div class="card"><h3>${t("Overnight recovery")} ${info("readiness")}</h3><div class="chart" id="c-rec"></div></div>
        <div class="card"><h3>${t("Resting heart rate")} ${info("rhr")}</h3><div class="chart" id="c-rhr2"></div></div>
      </div>`;

    $("#prev")?.addEventListener("click", () => go("body", all[idx - 1]));
    $("#next")?.addEventListener("click", () => go("body", all[idx + 1]));
    ($("#pick") as HTMLInputElement)?.addEventListener("change", (e) => go("body", (e.target as HTMLInputElement).value));

    const STAGE = [
      { name: t("Deep"), y: 0, color: "#4b6fa8" }, { name: t("Light"), y: 1, color: C.cyan },
      { name: t("REM"), y: 2, color: C.violet }, { name: t("Awake"), y: 3, color: C.amber },
    ];
    const hhmm = (v: number) => new Date(v).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });

    if (hasNight) {
      const lv = sl.levels as [number, number, number][];
      const x0 = lv[0][0], x1 = lv[lv.length - 1][1];
      const n = 5, top = 8, gap = 14, H = 560 - top - 30;
      const hts = [0.3, 0.19, 0.19, 0.16, 0.16].map((f) => f * (H - gap * (n - 1)));
      const grids = hts.map((h, i) => ({ left: 64, right: 16, top: top + hts.slice(0, i).reduce((a, b) => a + b, 0) + gap * i, height: h }));
      const xa = (i: number) => ({ type: "time", gridIndex: i, min: x0, max: x1, axisLabel: { show: i === n - 1, formatter: hhmm }, splitLine: { show: true, lineStyle: { color: C.grid } } });
      const ya = (i: number, name: string, extra: any = {}) => ({ type: "value", gridIndex: i, name, nameLocation: "middle", nameGap: 44, nameTextStyle: { color: C.text3, fontSize: 11 }, scale: true, splitNumber: 2, ...extra });
      chart($("#c-night"), {
        tooltip: { trigger: "axis", axisPointer: { type: "line" } },
        axisPointer: { link: [{ xAxisIndex: "all" }] },
        grid: grids, xAxis: [0, 1, 2, 3, 4].map(xa),
        yAxis: [
          { type: "category", gridIndex: 0, data: STAGE.map((x) => x.name), axisLine: { show: false }, axisLabel: { color: C.text2 }, splitLine: { show: false } },
          ya(1, t("HR")), ya(2, "HRV"), ya(3, t("Breath")), ya(4, "SpO2", { max: 100 }),
        ],
        series: [
          { type: "custom", xAxisIndex: 0, yAxisIndex: 0, data: lv.map(([a, b, l]) => [a, b, Math.round(l)]), tooltip: { show: false },
            renderItem: (_p: any, api: any) => {
              const s0 = api.coord([api.value(0), api.value(2)]), s1 = api.coord([api.value(1), api.value(2)]);
              const st = STAGE[api.value(2)] ?? STAGE[1];
              const h = api.size([0, 1])[1] * 0.7;
              return { type: "rect", shape: { x: s0[0], y: s0[1] - h / 2, width: Math.max(1, s1[0] - s0[0]), height: h, r: 3 },
                style: { fill: st.color, shadowBlur: 10, shadowColor: st.color + "88" } };
            } },
          { type: "scatter", xAxisIndex: 0, yAxisIndex: 0, data: (sl.restless as any[]).map(([ts]) => [ts, 3]), symbol: "rect", symbolSize: [2, 6], symbolOffset: [0, -18], itemStyle: { color: C.text3 }, tooltip: { show: false } },
          glowLine(t("HR"), sl.hr, C.coral, true, { xAxisIndex: 1, yAxisIndex: 1, smooth: 0.3 }),
          { name: "HRV", type: "bar", xAxisIndex: 2, yAxisIndex: 2, data: sl.hrv, barWidth: 4, itemStyle: { color: C.green, borderRadius: [2, 2, 0, 0] } },
          glowLine(t("Breath"), sl.resp, C.cyan, false, { xAxisIndex: 3, yAxisIndex: 3, smooth: 0.4 }),
          glowLine("SpO2", sl.spo2, C.violet, false, { xAxisIndex: 4, yAxisIndex: 4, smooth: 0.4 }),
        ],
      });
    }

    const pctOpt = ["deepPercentage", "lightPercentage", "remPercentage"].map((k, i) => ({ k, s: scores[k], color: [STAGE[0].color, STAGE[1].color, STAGE[2].color][i], name: [STAGE[0].name, STAGE[1].name, STAGE[2].name][i] }));
    chart($("#c-arch"), {
      grid: { left: 70, right: 24, top: 10, bottom: 30 },
      xAxis: { type: "value", min: 0, max: 70, axisLabel: { formatter: "{value}%" } },
      yAxis: { type: "category", data: pctOpt.map((p) => p.name), inverse: true },
      tooltip: { trigger: "item" },
      series: [
        { type: "custom", data: pctOpt.map((p, i) => [i, p.s?.optimalStart ?? null, p.s?.optimalEnd ?? null]), tooltip: { show: false }, z: 1,
          renderItem: (_p: any, api: any) => {
            if (api.value(1) == null) return;
            const a = api.coord([api.value(1), api.value(0)]), b = api.coord([api.value(2), api.value(0)]);
            const h = api.size([0, 1])[1] * 0.62;
            return { type: "rect", shape: { x: a[0], y: a[1] - h / 2, width: b[0] - a[0], height: h, r: 6 }, style: { fill: "rgba(74,222,128,0.12)", stroke: "rgba(74,222,128,0.4)", lineDash: [3, 3] } };
          } },
        { type: "bar", data: pctOpt.map((p) => ({ value: p.s?.value ?? null, itemStyle: { color: p.color, borderRadius: 6, shadowBlur: 10, shadowColor: p.color + "88" } })), barWidth: "34%", z: 2,
          label: { show: true, position: "right", color: C.text, formatter: "{c}%" } },
      ],
    });

    if (hasDay) {
      const hr = (d.day.hr as any[]).filter((p) => p[1] != null);
      const stress = (d.day.stress as any[]).filter((p) => p[1] != null && p[1] >= 0);
      const bb = (d.day.bb as any[]).filter((p) => p[1] != null);
      const x0 = new Date(date + "T00:00:00").getTime(), x1 = x0 + 86400000;
      const acts = (d.activities as Row[]).filter((a) => a.start_gmt).map((a) => {
        const s0 = new Date(String(a.start_gmt).replace(" ", "T") + "Z").getTime();
        return [{ xAxis: s0, name: a.name, itemStyle: { color: "rgba(56,232,255,0.10)" } }, { xAxis: s0 + (a.duration_s ?? 0) * 1000 }];
      });
      const n = 3, top = 8, gap = 14, H = 420 - top - 30;
      const hts = [0.45, 0.27, 0.28].map((f) => f * (H - gap * (n - 1)));
      const grids = hts.map((h, i) => ({ left: 64, right: 16, top: top + hts.slice(0, i).reduce((a, b) => a + b, 0) + gap * i, height: h }));
      const stressColor = (v: number) => (v <= 25 ? "#4b6fa8" : v <= 50 ? C.amber : v <= 75 ? C.coral : C.red);
      chart($("#c-day"), {
        tooltip: { trigger: "axis" },
        axisPointer: { link: [{ xAxisIndex: "all" }] },
        grid: grids,
        xAxis: [0, 1, 2].map((i) => ({ type: "time", gridIndex: i, min: x0, max: x1, axisLabel: { show: i === n - 1, formatter: hhmm }, splitLine: { show: true, lineStyle: { color: C.grid } } })),
        yAxis: [[t("HR"), {}], [t("Stress"), { min: 0, max: 100 }], ["Body battery", { min: 0, max: 100 }]].map(([name, ex], i) => ({
          type: "value", gridIndex: i, name, nameLocation: "middle", nameGap: 44, nameTextStyle: { color: C.text3, fontSize: 11 }, scale: true, splitNumber: 2, ...(ex as any) })),
        series: [
          glowLine(t("HR"), hr, C.coral, true, { xAxisIndex: 0, yAxisIndex: 0, smooth: 0.2, markArea: acts.length ? { silent: true, label: { color: C.text, fontSize: 11, position: "insideTop", distance: 6, backgroundColor: "rgba(11,17,32,0.85)", borderColor: "rgba(56,232,255,0.35)", borderWidth: 1, borderRadius: 6, padding: [3, 6], overflow: "truncate", width: 140 }, data: acts } : undefined }),
          { name: t("Stress"), type: "bar", xAxisIndex: 1, yAxisIndex: 1, barWidth: 2, data: stress.map(([x, v]) => ({ value: [x, v], itemStyle: { color: stressColor(v) } })) },
          glowLine("Body battery", bb, C.green, true, { xAxisIndex: 2, yAxisIndex: 2, smooth: 0.3 }),
        ],
      });
    }

    // trends
    const dd = dly.map((x) => x.date);
    const xs = { type: "category", data: dd, axisLabel: { formatter: (v: string) => v.slice(5) } };
    const mark = { symbol: "none", lineStyle: { color: "rgba(56,232,255,0.45)", type: "dashed" }, label: { show: false }, data: [{ xAxis: date }] };
    const P = (k: string) => dly.map((x) => [x.date, x[k] ?? null] as [string, number | null]);
    const lg = { top: 0, right: 0, type: "scroll" as const, width: "70%" };
    chart($("#c-hrv"), {
      tooltip: { trigger: "axis" }, legend: lg, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: [
        { type: "line", data: dly.map((x) => x.hrv_baseline_low), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false } },
        { type: "line", data: dly.map((x) => (x.hrv_baseline_high != null && x.hrv_baseline_low != null ? x.hrv_baseline_high - x.hrv_baseline_low : null)), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, areaStyle: { color: "rgba(74,222,128,0.10)" }, tooltip: { show: false } },
        ...smoothSeries("HRV", P("hrv_last_night"), C.cyan, { markLine: mark }),
      ],
    });
    chart($("#c-shr"), { tooltip: { trigger: "axis" }, legend: lg, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: [...smoothSeries(t("lowest"), P("sleep_min_hr"), C.coral, { markLine: mark }), glowLine(t("resting"), P("resting_hr"), C.amber, false, { lineStyle: { width: 1, color: C.amber, opacity: 0.6 } })] });
    chart($("#c-sleep"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v?.toFixed(1)} h` }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value" },
      series: [["Deep", "sleep_deep_s", "#4b6fa8"], ["Light", "sleep_light_s", C.cyan], ["REM", "sleep_rem_s", C.violet], ["Awake", "sleep_awake_s", C.amber]].map(([nm, k, c]) => ({
        name: t(nm), type: "bar", stack: "s", barMaxWidth: 8, data: dly.map((x) => (x[k] != null ? x[k] / 3600 : null)), itemStyle: { color: c } })),
    });
    chart($("#c-score"), { tooltip: { trigger: "axis" }, legend: lg, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", min: 0, max: 100 },
      series: smoothSeries(t("Sleep score"), P("sleep_score"), C.cyan, { markLine: mark }) });
    const bd: Row[] = (bodyCache?.daily as Row[] | undefined) ?? [];
    const bmap = new Map(bd.map((x) => [x.date, x]));
    chart($("#c-rec"), { tooltip: { trigger: "axis" }, legend: lg, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", min: 0, max: 100 },
      series: smoothSeries(t("Overnight recovery"), dd.map((x) => [x, bmap.get(x)?.readiness ?? null] as [string, number | null]), C.green, { markLine: mark }) });
    chart($("#c-rhr2"), { tooltip: { trigger: "axis" }, legend: lg, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: smoothSeries(t("Resting HR"), P("resting_hr"), C.amber, { markLine: mark }) });
  },

  async custom(el) {
    await customChartsView(el, {
      header: header("Custom charts", t("Build your own charts from any metric, filter and period")),
      openActivity: (id) => go("activity", id),
      afterRender: (root) => root.querySelector("#sync-btn")?.addEventListener("click", runSync),
    });
  },
  async lab(el, est) {
    const mm = await call<Row[]>("mean_max");
    const rf = await call<Row[]>("run_features");
    const cs = latest.cs_mps?.value, dp = latest.dprime_m?.value;
    el.innerHTML = `${header("Lab", "Pace-duration profile, the critical speed model and efficiency trends")}
      <div class="card"><h3>Best-effort curve with the CS model ${info("meanmax")}</h3><div class="chart tall" id="c-mm"></div></div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>Efficiency factor per steady run ${info("ef")}</h3><div class="chart" id="c-ef"></div></div>
        <div class="card"><h3>Decoupling of long runs over time ${info("decoupling")}</h3><div class="chart" id="c-decot"></div></div>
      </div>
      <div class="grid g-21" style="margin-top:16px">
        <div class="card"><h3>${t("Heat effect on your heart rate")} ${info("heat")}</h3><div class="chart" id="c-heat"></div></div>
        <div class="card"><h3>${t("Your heat model")}</h3><div id="heat-txt" class="muted" style="font-size:14px;line-height:1.6"></div></div>
      </div>`;
    const acc = await call<Row>("accuracy");
    const hrow: Row | undefined = acc.heat[0];
    if (hrow) {
      const hd = JSON.parse(hrow.detail || "{}");
      $("#heat-txt")!.innerHTML = `<p><b style="color:var(--cyan);font-size:22px">+${hrow.value.toFixed(2)} bpm/°C</b><br>${t("above")} ${hd.t0}°C (${t(hd.var === "dew_c" ? "dew point" : "air temperature")}), ${t("95% band")} ${hrow.lo.toFixed(2)}–${hrow.hi.toFixed(2)}, ${hrow.n} ${t("segments")}.</p>
        <p>${t("At 25°C your HR is about")} <b>+${(hrow.value * Math.max(0, 25 - hd.t0)).toFixed(0)} bpm</b> ${t("higher than at the same effort in cool weather; at 30°C about")} <b>+${(hrow.value * Math.max(0, 30 - hd.t0)).toFixed(0)} bpm</b>.</p>
        <p>${t("HR-based estimates (efficiency, LT2 HR, zones, physiological predictions) now use HR corrected to cool conditions, so summer runs no longer look worse than they were.")}</p>`;
      const bins: Row[] = hd.by_temp ?? [];
      chart($("#c-heat"), {
        tooltip: { trigger: "axis", valueFormatter: (v: number) => (v > 0 ? "+" : "") + v.toFixed(1) + " bpm" },
        xAxis: { type: "category", data: bins.map((b) => b.bin.replace(/[(\]]/g, "").replace(", ", "–") + "°C") }, yAxis: { type: "value", name: "bpm" },
        series: [{ type: "bar", barMaxWidth: 34, data: bins.map((b) => ({ value: b.mean, itemStyle: { color: b.mean > 0 ? C.coral : C.cyan, borderRadius: 4 } })),
          label: { show: true, position: "top", color: C.text2, formatter: (p: any) => `n=${bins[p.dataIndex].n}` } }],
      });
    } else {
      $("#heat-txt")!.textContent = t("Not enough runs with weather data yet.");
    }
    const model = cs ? mm.filter((r) => r.duration_s >= 120 && r.duration_s <= 3600).map((r) => [r.duration_s, minkm(cs + dp / r.duration_s)]) : [];
    const fmtDur = (v: number) => (v < 60 ? `${v}s` : v < 3600 ? `${Math.round(v / 60)}m` : `${(v / 3600).toFixed(1)}h`);
    chart($("#c-mm"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => (v ? minLabel(v) + " /km" : "–") },
      legend: { top: 0, right: 0 }, grid: { top: 36, left: 56 },
      xAxis: { type: "log", min: 5, max: 12000, axisLabel: { formatter: fmtDur } },
      yAxis: { type: "value", inverse: true, scale: true, axisLabel: { formatter: minLabel } },
      series: [
        glowLine(t("Last 90 days"), mm.map((r) => [r.duration_s, minkm(r.recent)]), C.cyan, false, { showSymbol: true, symbolSize: 5 }),
        glowLine(t("Previous 9 months"), mm.map((r) => [r.duration_s, minkm(r.prior)]), C.violet, false, { lineStyle: { width: 1.5, color: C.violet, opacity: 0.7 } }),
        glowLine(t("CS model: v = CS + D′/t"), model, C.amber, false, { lineStyle: { width: 1.5, type: "dashed", color: C.amber } }),
      ],
    });
    const steady = rf.filter((r) => r.ef && r.gap_cv < 0.1 && r.dur_s > 1800);
    chart($("#c-ef"), { tooltip: { trigger: "item", formatter: (p: any) => `${p.data[0]} · ${p.data[1].toFixed(2)}` }, xAxis: { type: "time" }, yAxis: { type: "value", scale: true, name: "m/min per bpm" },
      series: [{ type: "scatter", symbolSize: 7, data: steady.map((r) => [r.date, r.ef * 60]), itemStyle: { color: C.cyan, opacity: 0.7 } }] });
    const lr = rf.filter((r) => r.decoupling_pct != null && r.dec_dur_s >= 2700 && r.gap_cv < 0.1);
    chart($("#c-decot"), { tooltip: { trigger: "item", formatter: (p: any) => `${p.data[0]} · ${p.data[1].toFixed(1)}%` }, xAxis: { type: "time" }, yAxis: { type: "value", name: "%" },
      series: [{ type: "scatter", symbolSize: 8, data: lr.map((r) => [r.date, r.decoupling_pct]), itemStyle: { color: (p: any) => (p.data[1] > 5 ? C.coral : C.green), opacity: 0.8 },
        markLine: { symbol: "none", lineStyle: { color: C.amber, type: "dashed" }, data: [{ yAxis: 5 }] } }] });
  },

  async predictions(el, est, sel?: string) {
    const RACES: [string, string, number][] = [["5k", "5K", 5000], ["10k", "10K", 10000], ["half", "Half marathon", 21097.5], ["marathon", "Marathon", 42195]];
    const k = sel ?? "marathon";
    const [, label, dist] = RACES.find((r) => r[0] === k)!;
    const pd = await call<Row>("predictions");
    const mmRows = await call<Row[]>("mean_max");
    const seg = await call<Row[]>("segments", { days: 60 });
    const ld = await call<Row>("load");
    const acc = await call<Row>("accuracy");
    const G = (key: string) => (pd.garmin as Row[]).filter((g) => g.metric === `race_pred_${key}_s`);
    const L = (m: string) => latest[m];
    const r = L(`pred_${k}_s`), a = L(`pred_cs_${k}_s`), b = L(`pred_hr_${k}_s`);
    const gl = G(k).at(-1);
    const pdet: Row = (() => { try { return JSON.parse((pd.pred_detail as Row[]).find((x) => x.metric === `pred_${k}_s`)?.detail ?? "{}"); } catch { return {}; } })();
    const ests: Row[] = pdet.estimators ?? [];
    const pctS = (x?: number | null) => (x == null ? "–" : `${(x * 100).toFixed(1)}%`);
    const estInputs = (e: Row): string => {
      const i = e.inputs ?? {};
      if (e.id === "race_eq") {
        const top = (i.races ?? [])[0];
        return `${t("Riegel exponent")} ${i.k} (${i.k_pairs} ${t("own race pairs")})` + (top ? `; ${t("main race")}: ${top.date}, ${(top.dist_m / 1000).toFixed(1)} km ${t("in")} ${hms(top.time_s)}` +
          (top.fitness_adj_pct != null ? `, ${t("fitness since then")} ${top.fitness_adj_pct > 0 ? "+" : ""}${top.fitness_adj_pct}%` : "") + (top.hot ? `, ${t("hot day")}` : "") : "");
      }
      if (e.id === "cs") return `CS ${pace(i.cs_mps)} /km` + (i.pct_cs ? `, ${t("race at")} ${i.pct_cs}% CS, ${i.own_marathons} ${t("own marathons")}` : i.dprime_m ? `, D′ ${i.dprime_m} m` : "");
      if (e.id === "hr") return `${t("race HR")} ${i.race_hr ?? "–"} bpm (${i.own_races} ${t("own races at this distance")})`;
      if (e.id === "tanda") return `${i.km_week} km/${t("week")}, ${t("mean pace")} ${paceS(i.mean_pace_s_km)} /km (${t("8 weeks")})`;
      if (e.id === "long_run") return `${i.long_runs} ${t("long runs ≥24 km")}, ${t("longest")} ${i.longest_km} km, ${t("race HR")} ${i.race_hr} bpm`;
      return "";
    };
    const v = r ? dist / r.value : null; // predicted speed
    const csd = pd.cs_detail[0]?.detail ? JSON.parse(pd.cs_detail[0].detail) : null;
    const fit = pd.hr_fit[0]?.detail ? JSON.parse(pd.hr_fit[0].detail) : null;
    const env: Row[] = csd?.envelope ?? [];
    const longest = env.length ? Math.max(...env.map((e) => e.duration_s)) : 0;

    // race-pace laps: within ±10 s/km of predicted pace
    const tgt = v ? 1000 / v : null;
    const atPace = (pd.laps as Row[]).filter((l) => tgt && l.avg_speed_mps > 0 && l.distance_m > 500 && Math.abs(1000 / l.avg_speed_mps - tgt) <= 10);
    const byRun = new Map<number, Row[]>();
    atPace.forEach((l) => byRun.set(l.activity_id, [...(byRun.get(l.activity_id) ?? []), l]));
    const sessions = [...byRun.values()].map((ls) => ({
      date: ls[0].date, name: ls[0].name, km: ls.reduce((s2, l) => s2 + l.distance_m, 0) / 1000,
      pace: ls.reduce((s2, l) => s2 + l.duration_s, 0) / (ls.reduce((s2, l) => s2 + l.distance_m, 0) / 1000),
      hr0: ls[0].avg_hr, hr1: ls[ls.length - 1].avg_hr, from: ls[0].start_m / 1000,
      hr: ls.reduce((s2, l) => s2 + (l.avg_hr ?? 0) * l.distance_m, 0) / ls.reduce((s2, l) => s2 + l.distance_m, 0),
    })).filter((x) => x.km >= (k === "5k" ? 1 : k === "10k" ? 2 : 3)).reverse();

    el.innerHTML = `${header("Predictions", "Race-time estimates from several published methods, weighted by how recent and specific their data are and by how well they predicted your races")}
      <div class="grid g-4">${RACES.map(([kk, lab, d]) => {
        const rr = L(`pred_${kk}_s`), gg = G(kk).at(-1);
        return `<div class="card kpi pick ${kk === k ? "accent" : ""}" data-race="${kk}"><div class="label">${t(lab)}${info("race")}</div>
          <div class="value">${hms(rr?.value)}</div><div class="meta">${rr ? `${paceS(rr.value / (d / 1000))} /km · ${hms(rr.lo)}–${hms(rr.hi)}` : ""}</div>
          ${gg ? `<div class="delta">Garmin ${hms(gg.value)}</div>` : ""}</div>`;
      }).join("")}</div>

      <div class="confrow" style="margin-top:12px">${t("Prediction confidence")}: ${confBadge("predictions")}</div>
      <div class="section-title">${t(label)} · ${t("How the estimate is built")}</div>
      <div class="grid g-21">
        <div class="card"><h3>${t("Models compared")} ${info("race")}</h3><div class="chart" id="c-models" style="height:${Math.max(240, 46 * (ests.length + 2))}px"></div>
          <p class="note">${pdet.sigma != null ? `${t("Uncertainty")} ±${pctS(pdet.sigma)} (${t("about 1 race in 3 lands outside this")})` +
            (pdet.conservative > 0 ? `. ${t("Shown")} ${Math.round(pdet.conservative * 100)}% ${t("of the way to the slow end of the band, because the methods have not yet proven they are not optimistic for you")}: ${t("central value")} ${hms(pdet.central_s)}.` : `. ${t("No shift towards the slow end: the methods have a good track record on your races.")}`) : ""}</p></div>
        <div class="card"><h3>${t("Race plan at this estimate")}</h3>
          <div class="plan">
            <div><span>${t("Target pace")}</span><b>${paceS(r ? r.value / (dist / 1000) : null)} /km</b></div>
            <div><span>${t("Finish time")}</span><b>${hms(r?.value)}</b></div>
            <div><span>${t("HR at the start")}</span><b>${num(L(`pace_${k}_hr_start`)?.value)} bpm</b></div>
            <div><span>${t("HR late in the race")}</span><b>${num(L(`pace_${k}_hr_late`)?.value)} bpm</b></div>
            <div><span>${t("Your LT2 HR")}</span><b>${num(L("lt2_hr")?.value)} bpm</b></div>
            <div><span>${t("Pace vs critical speed")}</span><b>${v && L("cs_mps") ? Math.round((v / L("cs_mps").value) * 100) + "%" : "–"}</b></div>
          </div></div>
      </div>
      ${ests.length ? `<div class="card" style="margin-top:16px"><h3>${t("Methods behind the estimate")} ${info("race")}</h3>
        <div class="table-wrap"><table><thead><tr><th>${t("Method")}</th><th class="num">${t("Estimate")}</th><th class="num">±</th><th class="num">${t("Weight")}</th><th>${t("Data used")}</th><th>${t("Scientific basis")}</th></tr></thead>
        <tbody>${ests.map((e) => `<tr class="${e.excluded ? "muted" : ""}"><td><b>${t(e.label)}</b></td>
          <td class="num">${hms(e.t)}${e.bias_pct ? `<div class="meta">${t("raw")} ${hms(e.raw_s)}, ${t("slowed")} ${e.bias_pct}% ${t("after optimistic misses")}</div>` : ""}</td>
          <td class="num">${pctS(e.sigma)}${e.n_cal ? `<div class="meta">${t("checked on")} ${e.n_cal} ${t("races")}</div>` : `<div class="meta">${t("literature prior")}</div>`}</td>
          <td class="num">${e.excluded ? `<span class="flag warn">${t("excluded")}</span>` : `${Math.round((e.weight ?? 0) * 100)}%`}</td>
          <td>${estInputs(e)}${e.excluded ? `<div class="meta">${t(e.excluded)}</div>` : ""}${e.capped ? `<div class="meta">${t("held at the physiological ceiling")}</div>` : ""}</td>
          <td class="meta">${e.ref}</td></tr>`).join("")}</tbody></table></div>
        <p class="note">${t("Each method gives a time and an uncertainty. The uncertainty starts from the published error of the method, grows when the data are old or far from the race (distance, pace), and is then corrected by the method's real error on your past races, predicted without looking ahead. Weights are inverse to the uncertainty, so the most recent and most specific evidence counts most.")}</p></div>` : ""}
      <div class="card" style="margin-top:16px"><h3>${t("Estimate over time")}</h3><div class="chart" id="c-ptime"></div></div>

      <div class="section-title">${t("Evidence: performance model")} ${info("cs")}</div>
      <div class="grid g-21">
        <div class="card"><h3>${t("Best-effort curve with the CS model")}</h3><div class="chart tall" id="c-pmm"></div></div>
        <div class="card"><h3>${t("Maximal efforts used for critical speed")}</h3>
          <div class="table-wrap"><table><thead><tr><th>${t("Duration")}</th><th class="num">${t("Pace")}</th><th>${t("Date")}</th></tr></thead>
          <tbody>${env.map((e) => `<tr><td>${e.duration_s / 60} min</td><td class="num">${pace(e.value)}</td><td>${e.date}</td></tr>`).join("")}</tbody></table></div>
          <p class="note">${t("The curve shows all your best efforts; the dots are only those run at near-maximal heart rate, which the model accepts as all-out.")}</p>
          <p class="note">${t("Critical speed")} ${pace(L("cs_mps")?.value)} /km · D′ ${num(L("dprime_m")?.value)} m · ${t("longest maximal effort")}: ${longest / 60} min</p></div>
      </div>

      <div class="section-title">${t("Evidence: physiological model")} ${info("pace145")}</div>
      <div class="card"><h3>${t("Your HR–pace relation and the race point")}</h3><div class="chart tall" id="c-phys"></div>
        <p class="note">${t("Steady segments from the last 60 days. The line is your personal HR–pace fit; the marker is the predicted race pace with the HR expected at the start and late in the race.")}</p></div>

      <div class="section-title">${t("Track record: past predictions vs your races")} ${info("backtest")}</div>
      <div class="card">${(acc.backtest as Row[]).length ? `
        <div class="chips" style="margin-bottom:12px">
          <span class="chip">${t("races")} <b>${acc.backtest.length}</b></span>
          <span class="chip">${t("inside the band")} <b>${acc.backtest.filter((b: Row) => b.inside).length}/${acc.backtest.length}</b></span>
          <span class="chip">${t("median error")} <b>${median(acc.backtest.map((b: Row) => Math.abs(b.err_pct))).toFixed(1)}%</b></span>
          ${acc.backtest.filter((b: Row) => b.dist_key === k).length ? `<span class="chip">${t(label)}: ${t("bias")} <b>${(acc.backtest.filter((b: Row) => b.dist_key === k).reduce((s2: number, b: Row) => s2 + b.err_pct, 0) / acc.backtest.filter((b: Row) => b.dist_key === k).length).toFixed(1)}%</b></span>` : ""}
        </div>
        <div class="grid g-21"><div class="chart" id="c-bt"></div>
        <div class="table-wrap"><table><thead><tr><th>${t("Date")}</th><th>${t("Race")}</th><th class="num">${t("Actual")}</th><th class="num">Pulse</th><th class="num">${t("error")}</th><th class="num">Garmin</th></tr></thead>
          <tbody>${(acc.backtest as Row[]).slice().reverse().map((b) => `<tr class="click" data-act="${b.activity_id}"><td>${b.date}</td><td>${t(RACES.find((r) => r[0] === b.dist_key)?.[1] ?? b.dist_key)}</td><td class="num">${hms(b.actual_s)}</td><td class="num">${hms(b.pred_s)}</td><td class="num"><span class="flag ${b.inside ? "good" : "warn"}">${b.err_pct > 0 ? "+" : ""}${b.err_pct.toFixed(1)}%</span></td><td class="num">${hms(b.garmin_s)}</td></tr>`).join("")}</tbody></table></div></div>
        <p class="note">${t("Negative error = the prediction was faster than the race. The prediction shown is the one Pulse would have displayed the week before. A race that wasn't all-out (e.g. run for fun or right after another race) can be marked 'Not a race' on its activity page.")}</p>`
      : `<div class="empty">${t("No recognised races yet. Mark one on its activity page.")}</div>`}</div>

      <div class="section-title">${t("Race-pace work in training")}</div>
      <div class="card"><h3>${t("Laps within ±10 s/km of")} ${paceS(tgt)} /km · ${t("last 120 days")}</h3>
        ${sessions.length ? `<div class="table-wrap"><table><thead><tr><th>${t("Date")}</th><th>${t("Run")}</th><th class="num">${t("km at pace")}</th><th class="num">${t("Pace")}</th><th class="num">${t("from km")}</th><th class="num">${t("Avg HR")}</th><th class="num">${t("HR first → last lap")}</th></tr></thead>
          <tbody>${sessions.map((x) => `<tr><td>${x.date}</td><td>${x.name ?? ""}</td><td class="num">${x.km.toFixed(1)}</td><td class="num">${paceS(x.pace)}</td><td class="num">${x.from.toFixed(0)}</td><td class="num">${num(x.hr)}</td><td class="num">${num(x.hr0)} → ${num(x.hr1)}</td></tr>`).join("")}</tbody></table></div>`
          : `<div class="empty">${t("No laps at this pace recently.")}</div>`}
      </div>
      ${k === "half" || k === "marathon" ? `<div class="section-title">${t("Durability")} ${info("durability")}</div>
      <div class="card"><div class="chips" style="margin-bottom:12px">
          <span class="chip">${t("drift point")} <b>${L("dur_onset_km") ? num(L("dur_onset_km").value, 1) + " km" : "–"}</b></span>
          <span class="chip">${t("long runs without drift")} <b>${L("dur_held_frac") ? Math.round(L("dur_held_frac").value * 100) + "%" : "–"}</b></span>
          <span class="chip">${t("longest without drift")} <b>${L("dur_longest_held_km") ? num(L("dur_longest_held_km").value, 1) + " km" : "–"}</b></span>
          <span class="chip">${t("median decoupling")} <b>${L("dur_decoupling_pct") ? num(L("dur_decoupling_pct").value, 1) + "%" : "–"}</b></span>
        </div><div class="chart short" id="c-pdur"></div></div>` : ""}`;

    el.querySelectorAll<HTMLElement>("[data-race]").forEach((c) => c.addEventListener("click", () => go("predictions", c.dataset.race)));
    el.querySelectorAll<HTMLElement>("tr[data-act]").forEach((tr2) => tr2.addEventListener("click", () => go("activity", Number(tr2.dataset.act))));
    if ((acc.backtest as Row[]).length) {
      const bt: Row[] = acc.backtest;
      chart($("#c-bt"), {
        tooltip: { trigger: "item", formatter: (p: any) => `${p.data[2]} · ${p.data[3]}<br>${p.seriesName}: ${p.data[1] > 0 ? "+" : ""}${p.data[1].toFixed(1)}%` },
        legend: { top: 0, right: 0 }, grid: { top: 36, left: 50 },
        xAxis: { type: "time" }, yAxis: { type: "value", name: t("error") + " %", axisLabel: { formatter: "{value}%" } },
        series: [
          { name: "Pulse", type: "scatter", symbolSize: 14, data: bt.map((b) => [b.date, b.err_pct, b.date, b.dist_key]), itemStyle: { color: C.cyan, shadowBlur: 10, shadowColor: C.cyan },
            markArea: { silent: true, data: [[{ yAxis: -3, itemStyle: { color: "rgba(74,222,128,0.07)" } }, { yAxis: 3 }]] },
            markLine: { symbol: "none", silent: true, lineStyle: { color: C.text3 }, data: [{ yAxis: 0 }] } },
          { name: "Garmin", type: "scatter", symbolSize: 9, data: bt.filter((b) => b.garmin_s).map((b) => [b.date, (b.garmin_s - b.actual_s) / b.actual_s * 100, b.date, b.dist_key]), itemStyle: { color: C.amber } },
        ],
      });
    }

    // models compared: dot + whisker per model
    const ECOL: Record<string, string> = { race_eq: C.coral, cs: C.violet, hr: C.green, tanda: C.amber, long_run: C.text2 };
    const Z = 1.2816;
    const mrows = [
      ...(ests.length ? ests.map((e) => [t(e.label), { value: e.t, lo: e.t * Math.exp(-Z * e.sigma), hi: e.t * Math.exp(Z * e.sigma) }, e.excluded ? C.text3 : ECOL[e.id] ?? C.text2])
        : [[t("Performance (CS/D′)"), a, C.violet], [t("Physiological (HR)"), b, C.green]]),
      [t("Pulse blend"), r, C.cyan],
      ...(gl ? [["Garmin", { value: gl.value, lo: null, hi: null }, C.amber]] : []),
    ] as [string, Row | undefined, string][];
    const allT = mrows.flatMap((m) => [m[1]?.value, m[1]?.lo, m[1]?.hi]).filter((x): x is number => x != null);
    const span = Math.max(...allT) - Math.min(...allT) || 60;
    chart($("#c-models"), {
      grid: { left: 150, right: 70, top: 10, bottom: 30 },
      tooltip: { trigger: "item", formatter: (p: any) => `${p.name}: ${hms(p.value[0])}` },
      xAxis: { type: "value", min: Math.floor(Math.min(...allT) - span * 0.08), max: Math.ceil(Math.max(...allT) + span * 0.08), splitNumber: 4, axisLabel: { formatter: (x: number) => hms(x) } },
      yAxis: { type: "category", data: mrows.map((m) => m[0]), inverse: true },
      series: [
        { type: "custom", data: mrows.map((m, i) => [i, m[1]?.lo, m[1]?.hi]), tooltip: { show: false },
          renderItem: (_p: any, api: any) => {
            if (api.value(1) == null) return;
            const p0 = api.coord([api.value(1), api.value(0)]), p1 = api.coord([api.value(2), api.value(0)]);
            return { type: "group", children: [
              { type: "line", shape: { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1] }, style: { stroke: C.text3, lineWidth: 2 } },
              { type: "line", shape: { x1: p0[0], y1: p0[1] - 6, x2: p0[0], y2: p0[1] + 6 }, style: { stroke: C.text3, lineWidth: 2 } },
              { type: "line", shape: { x1: p1[0], y1: p1[1] - 6, x2: p1[0], y2: p1[1] + 6 }, style: { stroke: C.text3, lineWidth: 2 } }] };
          } },
        { type: "scatter", symbolSize: 14, data: mrows.map((m) => ({ name: m[0], value: [m[1]?.value ?? null, m[0]], itemStyle: { color: m[2], shadowBlur: 12, shadowColor: m[2] } })),
          label: { show: true, position: "right", color: C.text, formatter: (p: any) => hms(p.value[0]) } },
      ],
    });

    // over time
    const ser = (m: string) => est.filter((e) => e.metric === m).map((e) => [e.date, e.value]);
    const blend = est.filter((e) => e.metric === `pred_${k}_s`);
    chart($("#c-ptime"), {
      tooltip: { trigger: "axis", valueFormatter: (x: number) => hms(x) }, legend: { top: 0, right: 0, data: [t("Pulse blend"), t("Performance (CS/D′)"), t("Physiological (HR)"), t("Recent races"), ...(k === "marathon" ? [t("Training volume & pace")] : []), "Garmin"] }, grid: { top: 36, left: 64 },
      xAxis: { type: "time" }, yAxis: { type: "value", scale: true, inverse: true, axisLabel: { formatter: (x: number) => hms(x) } },
      series: [
        ...band("band", blend.map((e) => [e.date, e.lo]), blend.map((e) => [e.date, e.hi]), C.cyan),
        glowLine(t("Pulse blend"), blend.map((e) => [e.date, e.value]), C.cyan),
        glowLine(t("Performance (CS/D′)"), ser(`pred_cs_${k}_s`), C.violet, false, { lineStyle: { width: 1, color: C.violet, opacity: 0.6 } }),
        glowLine(t("Physiological (HR)"), ser(`pred_hr_${k}_s`), C.green, false, { lineStyle: { width: 1, color: C.green, opacity: 0.6 } }),
        glowLine(t("Recent races"), ser(`pred_eq_${k}_s`), C.coral, false, { lineStyle: { width: 1, color: C.coral, opacity: 0.6 } }),
        ...(k === "marathon" ? [glowLine(t("Training volume & pace"), ser("pred_tanda_marathon_s"), C.amber, false, { lineStyle: { width: 1, color: C.amber, opacity: 0.6 } })] : []),
        glowLine("Garmin", G(k).map((g) => [g.date, g.value]), C.amber, false, { lineStyle: { width: 1.5, type: "dashed", color: C.amber } }),
      ],
    });

    // performance evidence
    const cs = L("cs_mps")?.value, dp = L("dprime_m")?.value;
    const fmtDur = (x: number) => (x < 60 ? `${x}s` : x < 3600 ? `${Math.round(x / 60)}m` : `${(x / 3600).toFixed(1)}h`);
    chart($("#c-pmm"), {
      tooltip: { trigger: "axis", valueFormatter: (x: number) => (x ? minLabel(x) + " /km" : "–") }, legend: { top: 0, right: 0 }, grid: { top: 36, left: 56 },
      xAxis: { type: "log", min: 60, max: 12000, axisLabel: { formatter: fmtDur } },
      yAxis: { type: "value", inverse: true, scale: true, axisLabel: { formatter: minLabel } },
      series: [
        glowLine(t("Last 90 days"), mmRows.filter((x) => x.duration_s >= 60).map((x) => [x.duration_s, minkm(x.recent)]), C.cyan),
        { name: t("Maximal efforts used for critical speed"), type: "scatter", symbolSize: 11, data: env.map((e) => [e.duration_s, minkm(e.value)]), itemStyle: { color: C.violet } },
        glowLine("CS + D′/t", cs ? mmRows.filter((x) => x.duration_s >= 120 && x.duration_s <= 3600).map((x) => [x.duration_s, minkm(cs + dp / x.duration_s)]) : [], C.amber, false, { lineStyle: { width: 1.5, type: "dashed", color: C.amber } }),
        ...(r ? [{ name: t(label), type: "scatter", symbol: "diamond", symbolSize: 16, data: [[r.value, minkm(v)]], itemStyle: { color: C.text, shadowBlur: 14, shadowColor: C.cyan } }] : []),
      ],
    });

    // physiological evidence
    const xs = seg.map((x) => minkm(x.gap_mps)!).filter(Boolean);
    const lineX = xs.length ? [Math.min(...xs), Math.max(...xs, v ? minkm(v)! : 0)] : [];
    const hrOf = (mk: number) => (fit ? fit.a + fit.b * (1000 / (mk * 60)) : null);
    chart($("#c-phys"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${minLabel(p.value[0])} /km · ${Math.round(p.value[1])} bpm` },
      xAxis: { type: "value", scale: true, inverse: true, name: "GAP min/km", nameLocation: "middle", nameGap: 26, axisLabel: { formatter: minLabel } },
      yAxis: { type: "value", scale: true, name: "HR" },
      series: [
        { type: "scatter", symbolSize: 5, data: seg.map((x) => [minkm(x.gap_mps), x.hr]), itemStyle: { color: C.cyan, opacity: 0.4 } },
        ...(fit ? [{ type: "line", showSymbol: false, data: lineX.map((x) => [x, hrOf(x)]), lineStyle: { color: C.violet, width: 2 } }] : []),
        ...(v ? [{ type: "scatter", symbol: "diamond", symbolSize: 18, data: [[minkm(v), L(`pace_${k}_hr_start`)?.value]], itemStyle: { color: C.text, shadowBlur: 14, shadowColor: C.cyan },
          markLine: { symbol: "none", lineStyle: { color: C.coral, type: "dashed" }, label: { color: C.coral, position: "insideStartTop", formatter: (p: any) => p.name }, data: [
            { yAxis: L(`pace_${k}_hr_late`)?.value, name: t("HR late in the race") }, { yAxis: L("lt2_hr")?.value, name: "LT2", lineStyle: { color: C.violet } }] } }] : []),
      ],
    });

    if (k === "half" || k === "marathon") {
      const dur: Row[] = ld.durability;
      chart($("#c-pdur"), {
        tooltip: { trigger: "item", formatter: (p: any) => `${p.data[2]} · ${p.data[3] ?? ""}<br>${p.data[4] ? t("drift from km") + " " + p.data[1].toFixed(1) : t("no drift over") + " " + p.data[1].toFixed(1) + " km"}` },
        xAxis: { type: "time" }, yAxis: { type: "value", name: "km" },
        series: [{ type: "scatter", symbolSize: 9, data: dur.map((x) => [x.date, x.drift_onset_km ?? x.distance_km, x.date, x.name, x.drift_onset_km != null]),
          itemStyle: { color: (p: any) => (p.data[4] ? C.amber : C.green) },
          markLine: { symbol: "none", lineStyle: { color: C.cyan, type: "dashed" }, label: { color: C.cyan, formatter: t(label) }, data: [{ yAxis: dist / 1000 }] } }],
      });
    }
  },

  async trainings(el, _est, arg?: { metric?: string; goal?: string }) {
    const d = await call<Row>("trainings");
    const conf: Row[] = d.confidence;
    const st: Record<string, number> = Object.fromEntries((d.state as Row[]).map((x) => [x.key, x.value]));
    const W: Row[] = (d.workouts as Row[]).map((w) => ({ ...JSON.parse(w.data), rank: w }));
    const goal = arg?.goal ?? (arg?.metric ? "accuracy" : "accuracy");
    const metric = arg?.metric;
    const GOALS: [string, string][] = [["accuracy", "Refine the estimates"], ["build", "Build performance"], ["maintain", "Maintain"], ["reduce", "Reduce load"]];
    const CONF_NAME: Record<string, string> = { cs: "Critical speed", lt2_hr: "LT2 heart rate", lt1: "LT1 heart rate", hrvt: "HRV thresholds",
      predictions: "Race predictions", durability: "Durability", zones: "Personal zones", recovery: "Recovery baselines" };
    const legs = st.load_prev != null && st.ctl ? st.load_prev > 1.5 * st.ctl : false;
    const fatigued = (st.recovery ?? 60) < 45 || (st.tsb ?? 0) < -25 || (st.acwr ?? 1) > 1.4 || legs;
    const list = W.filter((w) => !metric || (w.targets ?? []).includes(metric)).sort((a, b) => b.rank[`rank_${goal}`] - a.rank[`rank_${goal}`]);
    const intenLabel: Record<string, string> = { max: "maximal", hard: "hard", moderate: "moderate", easy: "easy", rest: "rest" };
    const okToday = (w: Row) => !(fatigued && (w.intensity === "max" || w.intensity === "hard" || w.intensity === "moderate"));
    const gapRow = (d.state as Row[]).find((x) => x.key === "gaps");
    let GAPS: Row[] = [];
    try { GAPS = gapRow?.detail ? JSON.parse(gapRow.detail) : []; } catch { GAPS = []; }
    const SEV: Record<string, [string, string]> = { high: ["important", "bad"], medium: ["useful", "warn"], low: ["optional", "good"] };
    const wName = (id: string) => { const w = W.find((x) => x.id === id); return w ? tr(w.name) : id; };
    const gapsCard = `<div class="section-title">${t("What is missing for reliable estimates")}</div>
      <div class="card gaps">${GAPS.length ? `<div class="gap-note">${t("Until these gaps are filled, predictions lean to the slow side on purpose.")}</div>` +
        GAPS.map((g) => `<div class="gap">
          <div class="gap-head"><span class="flag ${SEV[g.severity]?.[1] ?? "warn"}">${t(SEV[g.severity]?.[0] ?? g.severity)}</span><b>${tr(g.title)}</b></div>
          <div class="gap-why">${tr(g.why)}</div>
          ${(g.actions ?? []).length ? `<div class="gap-act">${t("Fill it with")}: ${(g.actions as string[]).filter((a) => W.some((x) => x.id === a)).map((a) => `<span class="chip click" data-w="${a}">${wName(a)} ›</span>`).join(" ")}</div>` : ""}
          <div class="gap-verify">${t("How to verify")}: ${tr(g.verify)}</div></div>`).join("")
        : `<div class="gap-note">${t("Nothing important is missing: your estimates rest on enough data.")}</div>`}</div>`;
    el.innerHTML = `${header("Trainings", "Workouts personalised from your models: to refine the estimates, or to move load and performance where you want")}
      <div class="card today ${fatigued ? "warn" : "good"}">
        <div><b>${t("Today")}</b> · ${t("recovery")} ${num(st.recovery)} · ${t("yesterday's load")} ${num(st.load_prev)} · ${t("Form (TSB)")} ${st.tsb > 0 ? "+" : ""}${num(st.tsb)} · ACWR ${num(st.acwr, 2)}</div>
        <div class="today-msg">${fatigued ? t("Body or legs still carrying load: hard and calibration sessions are ranked down today. Pick an easy option, then come back for the tests.") : t("Recovered: a good day for a calibration test or a quality session.")}</div>
      </div>
      ${metric ? "" : gapsCard}
      <div class="goals">${GOALS.map(([g, l]) => `<span data-goal="${g}" class="${g === goal && !metric ? "on" : ""}">${t(l)}</span>`).join("")}
        ${metric ? `<span class="on">${t("For")}: ${t(CONF_NAME[metric] ?? metric)} ✕</span>` : ""}</div>

      <div class="grid g-21" style="margin-top:8px">
        <div>
          <div class="section-title" style="margin-top:6px">${metric ? t("Workouts that refine this estimate") : t("Recommended, in order")}</div>
          <div class="wlist">${list.map((w, i) => `<div class="card wcard ${i === 0 ? "best" : ""}" data-w="${w.id}">
            <div class="wtop"><span class="tag ${w.category}">${t(w.category)}</span><span class="tag inten-${w.intensity}">${t(intenLabel[w.intensity])}</span>
              ${okToday(w) ? `<span class="flag good">${t("fits today")}</span>` : `<span class="flag warn">${t("better when recovered")}</span>`}</div>
            <h3 class="wname">${tr(w.name)}</h3><p class="wpurpose">${tr(w.purpose)}</p>
            ${(w.fills ?? []).length ? `<div class="wfills">${t("fills")}: ${(w.fills as string[]).map((id) => tr(GAPS.find((g) => g.id === id)?.title ?? id)).join(" · ")}</div>` : ""}
            <div class="chips"><span class="chip">${hms(w.dur_s)}</span><span class="chip">${(w.dist_m / 1000).toFixed(1)} km</span>
              <span class="chip">${t("load")} <b>${num(w.load)}</b></span><span class="chip">${t("form tomorrow")} <b>${w.tsb_tomorrow > 0 ? "+" : ""}${num(w.tsb_tomorrow)}</b></span>
              ${(w.targets ?? []).filter((m: string) => CONF[m]).map((m: string) => `<span class="chip">${t(CONF_NAME[m] ?? m)} ${confBadge(m).replace(/ ›/, "")}</span>`).join("")}</div>
          </div>`).join("")}</div>
        </div>
        <div>
          <div class="section-title" style="margin-top:6px">${t("How reliable are your estimates")}</div>
          <div class="card">${conf.sort((a, b) => a.score - b.score).map((c) => `<div class="confline" data-goto="${c.metric}">
              <div class="cl-head"><span>${t(CONF_NAME[c.metric] ?? c.metric)}</span>${confBadge(c.metric)}</div>
              <div class="cl-bar"><div style="width:${c.score}%;background:${c.level === "high" ? C.green : c.level === "medium" ? C.amber : C.red}"></div></div>
              <div class="cl-why">${(JSON.parse(c.reasons) as any[]).map(tr).join(" · ")}</div></div>`).join("")}</div>
        </div>
      </div>`;
    el.querySelectorAll<HTMLElement>("[data-goal]").forEach((g) => g.addEventListener("click", () => go("trainings", { goal: g.dataset.goal })));
    el.querySelectorAll<HTMLElement>(".goals span.on:not([data-goal])").forEach((g) => g.addEventListener("click", () => go("trainings", {})));
    el.querySelectorAll<HTMLElement>("[data-goto]").forEach((g) => g.addEventListener("click", (ev) => { ev.stopPropagation(); go("trainings", { metric: g.dataset.goto }); }));
    el.querySelectorAll<HTMLElement>("[data-w]").forEach((c) => c.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement).closest("[data-conf]")) return;
      openWorkout(W.find((w) => w.id === c.dataset.w)!, CONF_NAME);
    }));
  },

  async load(el) {
    const d = await call<Row>("load");
    const daily: Row[] = d.daily;
    if (!daily.length) {
      el.innerHTML = `${header("Load", "")}<div class="empty">${t("Load appears after the models run.")}</div>`;
      return;
    }
    const last = daily[daily.length - 1];
    const form = (tsb: number) => (tsb > 15 ? [t("Fresh"), "good"] : tsb > 5 ? [t("Ready to race"), "good"] : tsb > -10 ? [t("Neutral"), ""] : tsb > -30 ? [t("Productive fatigue"), "warn"] : [t("High fatigue"), "bad"]);
    const [fl, fc] = form(last.tsb ?? 0);
    const L = (m: string) => latest[m]?.value;
    el.innerHTML = `${header("Load", "Training stress from Pulse's own model: 100 points = one hour at critical speed")}
      <div class="grid g-5">
        ${kpi("Fitness (CTL)", num(last.ctl), "", t("42-day average load"), "load_model", true)}
        ${kpi("Fatigue (ATL)", num(last.atl), "", t("7-day average load"), "load_model")}
        ${kpi("Form (TSB)", (last.tsb > 0 ? "+" : "") + num(last.tsb), "", `<span class="flag ${fc}">${fl}</span>`, "load_model")}
        ${kpi("ACWR", num(last.acwr, 2), "", last.acwr > 1.5 ? `<span class="flag bad">${t("load spike")}</span>` : last.acwr < 0.8 ? t("detraining range") : t("0.8–1.3 is the sweet spot"), "load_model")}
        ${kpi("Monotony", num(last.monotony, 2), "", `${t("strain")} ${num(last.strain)}`, "load_model")}
      </div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>${t("Fitness, fatigue and daily load")} ${info("load_model")}</h3><div class="chart tall" id="c-pmc"></div></div>
        <div class="card"><h3>${t("Form (TSB)")} ${info("load_model")}</h3><div class="chart tall" id="c-tsb"></div></div>
      </div>
      <div class="grid g-21" style="margin-top:16px">
        <div class="card"><h3>${t("Form projection, next 28 days")} ${info("load_model")}</h3><div class="chart" id="c-proj"></div>
          <p class="note">${t("Rest = no training · Taper = half of your last 4 weeks' daily load · Maintain = same load. Race-day form between +5 and +20 is the usual target.")}</p></div>
        <div class="card"><h3>${t("Durability")} ${info("durability")}</h3>
          <div class="chips" style="margin-bottom:12px">
            <span class="chip">${t("drift point")} <b>${L("dur_onset_km") ? num(L("dur_onset_km"), 1) + " km" : "–"}</b></span>
            <span class="chip">${t("long runs without drift")} <b>${L("dur_held_frac") != null ? Math.round(L("dur_held_frac") * 100) + "%" : "–"}</b></span>
            <span class="chip">${t("longest without drift")} <b>${L("dur_longest_held_km") ? num(L("dur_longest_held_km"), 1) + " km" : "–"}</b></span>
            <span class="chip">${t("median decoupling")} <b>${L("dur_decoupling_pct") != null ? num(L("dur_decoupling_pct"), 1) + "%" : "–"}</b></span>
          </div><div class="chart short" id="c-dur"></div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>${t("Recent activities")}</h3><div class="table-wrap"><table><thead><tr><th>Date</th><th>Name</th><th>Type</th><th class="num">${t("Pulse load")}</th><th class="num">${t("method")}</th></tr></thead>
        <tbody>${(d.recent as Row[]).map((a) => `<tr><td>${a.date}</td><td>${a.name ?? ""}</td><td style="color:var(--text-3)">${(a.type ?? "").replace("_", " ")}</td><td class="num">${num(a.load)}</td><td class="num">${a.method}</td></tr>`).join("")}</tbody></table></div></div>`;
    const dd = daily.map((x) => x.date);
    const recent = daily.slice(-180);
    chart($("#c-pmc"), {
      tooltip: { trigger: "axis" }, legend: { top: 0, right: 0 }, axisPointer: { link: [{ xAxisIndex: "all" }] },
      grid: [{ top: 36, height: "52%", left: 48, right: 16 }, { top: "74%", height: "18%", left: 48, right: 16 }],
      xAxis: [{ type: "category", data: recent.map((x) => x.date), gridIndex: 0, axisLabel: { show: false } }, { type: "category", data: recent.map((x) => x.date), gridIndex: 1, axisLabel: { formatter: (v: string) => v.slice(5) } }],
      yAxis: [{ type: "value", gridIndex: 0 }, { type: "value", gridIndex: 1, splitNumber: 2 }],
      series: [
        glowLine(t("Fitness (CTL)"), recent.map((x) => x.ctl), C.cyan, true, { xAxisIndex: 0, yAxisIndex: 0 }),
        glowLine(t("Fatigue (ATL)"), recent.map((x) => x.atl), C.coral, false, { xAxisIndex: 0, yAxisIndex: 0 }),
        { name: t("Daily load"), type: "bar", xAxisIndex: 1, yAxisIndex: 1, data: recent.map((x) => x.load), barMaxWidth: 4, itemStyle: { color: C.violet, borderRadius: [2, 2, 0, 0] } },
      ],
    });
    chart($("#c-tsb"), {
      tooltip: { trigger: "axis" }, xAxis: { type: "category", data: recent.map((x) => x.date), axisLabel: { formatter: (v: string) => v.slice(5) } }, yAxis: { type: "value" },
      visualMap: { show: false, dimension: 1, pieces: [{ lt: -30, color: C.red }, { gte: -30, lt: -10, color: C.amber }, { gte: -10, lt: 5, color: C.text2 }, { gte: 5, color: C.green }] },
      series: [{ type: "bar", data: recent.map((x) => x.tsb), barMaxWidth: 4,
        markArea: { silent: true, data: [[{ yAxis: 5, itemStyle: { color: "rgba(74,222,128,0.07)" } }, { yAxis: 20 }], [{ yAxis: -30, itemStyle: { color: "rgba(255,181,71,0.06)" } }, { yAxis: -10 }]] } }],
    });
    const proj: Row[] = d.projection;
    const sc = ["rest", "taper", "maintain"];
    chart($("#c-proj"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => (v > 0 ? "+" : "") + v?.toFixed(0) }, legend: { top: 0, right: 0 }, grid: { top: 36 },
      xAxis: { type: "category", data: Array.from(new Set(proj.map((x) => x.date))), axisLabel: { formatter: (v: string) => v.slice(5) } }, yAxis: { type: "value" },
      series: sc.map((name, i) => glowLine(t(name.charAt(0).toUpperCase() + name.slice(1)), proj.filter((x) => x.scenario === name).map((x) => x.tsb), [C.green, C.cyan, C.coral][i], false,
        i === 1 ? { markArea: { silent: true, data: [[{ yAxis: 5, itemStyle: { color: "rgba(74,222,128,0.07)" } }, { yAxis: 20 }]] } } : {})),
    });
    const dur: Row[] = d.durability;
    chart($("#c-dur"), {
      tooltip: { trigger: "item", formatter: (p: any) => `${p.data[2]} · ${p.data[3] ?? ""}<br>${p.data[4] ? t("drift from km") + " " + p.data[1].toFixed(1) : t("no drift over") + " " + p.data[1].toFixed(1) + " km"}` },
      xAxis: { type: "time" }, yAxis: { type: "value", name: "km" },
      series: [{ type: "scatter", symbolSize: 9, data: dur.map((x) => [x.date, x.drift_onset_km ?? x.distance_km, x.date, x.name, x.drift_onset_km != null]),
        itemStyle: { color: (p: any) => (p.data[4] ? C.amber : C.green) } }],
    });
    void dd;
  },

  async methods(el) {
    const guide = await fundamentals().catch(() => "");
    el.innerHTML = `${header("Methods", "What every number represents and exactly how Pulse computes it")}
      ${guide}
      <div class="methods">${Object.keys(DOCS).map((id) => doc(id)!).map((d) => `<div class="card" data-info="${d.id}"><h3>${d.name}</h3><p>${d.short}</p></div>`).join("")}</div>`;
    el.querySelectorAll<HTMLElement>("[data-gtoc]").forEach((a) => a.addEventListener("click", (ev) => {
      ev.preventDefault();
      const sec = el.querySelector<HTMLDetailsElement>(`#g-${a.dataset.gtoc}`);
      if (sec) { sec.open = true; sec.scrollIntoView({ behavior: "smooth", block: "start" }); }
    }));
  },
};


let wMode: "time" | "km" = (() => { try { return (localStorage.getItem("pulse.wmode") as "time" | "km") || "km"; } catch { return "km"; } })();
function openWorkout(w: Row, CONF_NAME: Record<string, string>) {
  const steps: Row[] = w.steps ?? [];
  let d0 = 0;
  steps.forEach((x) => { x.d0 = d0; d0 += x.dist_m; });
  const fkm = (m: number) => (m / 1000).toFixed(m < 1000 ? 2 : 1);
  const table = wMode === "km"
    ? `<thead><tr><th>${t("Step")}</th><th class="num">${t("Distance")}</th><th class="num">${t("from km")}</th><th class="num">${t("Pace")}</th><th class="num">${t("Expected HR")}</th><th class="num">${t("Time")}</th><th>${t("Note")}</th></tr></thead>
       <tbody>${steps.map((x) => `<tr><td>${tr(x.label)}</td><td class="num"><b>${fkm(x.dist_m)} km</b></td><td class="num">${fkm(x.d0)}</td><td class="num">${x.all_out ? "≥ " : ""}${x.pace_hi}–${x.pace_lo}</td><td class="num">${x.hr ? Math.round(x.hr) + " bpm" : "–"}</td><td class="num" style="color:var(--text-3)">≈ ${hms(x.dur_s)}</td><td style="color:var(--text-2)">${tr(x.note)}</td></tr>`).join("")}</tbody>`
    : `<thead><tr><th>${t("Step")}</th><th class="num">${t("Time")}</th><th class="num">${t("Pace")}</th><th class="num">${t("Expected HR")}</th><th class="num">${t("Distance")}</th><th>${t("Note")}</th></tr></thead>
       <tbody>${steps.map((x) => `<tr><td>${tr(x.label)}</td><td class="num"><b>${hms(x.dur_s)}</b></td><td class="num">${x.all_out ? "≥ " : ""}${x.pace_hi}–${x.pace_lo}</td><td class="num">${x.hr ? Math.round(x.hr) + " bpm" : "–"}</td><td class="num" style="color:var(--text-3)">≈ ${fkm(x.dist_m)} km</td><td style="color:var(--text-2)">${tr(x.note)}</td></tr>`).join("")}</tbody>`;
  $("#modal")!.className = "modal wide";
  $("#modal")!.innerHTML = `
    <div class="hist-head"><div><div class="wtop"><span class="tag ${w.category}">${t(w.category)}</span></div><h2>${tr(w.name)}</h2><div class="muted">${tr(w.purpose)}</div></div></div>
    <div class="plan" style="grid-template-columns:repeat(4,1fr);margin-top:14px">
      <div><span>${t("Duration")}</span><b>${hms(w.dur_s)}</b></div><div><span>${t("Distance")}</span><b>${(w.dist_m / 1000).toFixed(1)} km</b></div>
      <div><span>${t("Expected load")}</span><b>${num(w.load)}</b></div><div><span>${t("Form tomorrow")}</span><b>${w.tsb_tomorrow > 0 ? "+" : ""}${num(w.tsb_tomorrow)}</b></div>
    </div>
    ${steps.length ? `<div class="prof-head"><h3 class="sub">${t("Planned profile: pace and expected heart rate")}</h3>
      <div class="ranges" style="margin:0"><span data-wmode="km" class="${wMode === "km" ? "on" : ""}">km</span><span data-wmode="time" class="${wMode === "time" ? "on" : ""}">${t("time")}</span></div></div>
    <div class="chart" id="c-wprof" style="height:240px"></div>
    <div class="table-wrap" style="max-height:260px"><table>${table}</table></div>` : ""}
    <div class="grid g-2" style="margin-top:14px">
      <div><h3 class="sub">${t("What to expect")}</h3><ul class="wl">${(w.expect ?? []).map((x: any) => `<li>${tr(x)}</li>`).join("")}</ul>
        ${(w.targets ?? []).length ? `<h3 class="sub">${t("Refines")}</h3><div class="chips">${w.targets.map((m: string) => `<span class="chip">${t(CONF_NAME[m] ?? m)} ${CONF[m] ? confBadge(m).replace(/ ›/, "") : ""}</span>`).join("")}</div>` : ""}</div>
      <div>${(w.read ?? []).length ? `<h3 class="sub">${t("How Pulse reads it")}</h3><ul class="wl">${w.read.map((x: any) => `<li>${tr(x)}</li>`).join("")}</ul>` : ""}
        ${(w.cautions ?? []).length ? `<h3 class="sub">${t("Before you go")}</h3><ul class="wl">${w.cautions.map((x: any) => `<li>${tr(x)}</li>`).join("")}</ul>` : ""}</div>
    </div>
    <div class="modal-actions"><button class="btn" id="w-close">${t("Close")}</button></div>`;
  $("#modal-bg")!.classList.add("open");
  $("#w-close")!.addEventListener("click", closeModal);
  document.querySelectorAll<HTMLElement>("[data-wmode]").forEach((b2) => b2.addEventListener("click", () => {
    wMode = b2.dataset.wmode as "time" | "km";
    try { localStorage.setItem("pulse.wmode", wMode); } catch {}
    openWorkout(w, CONF_NAME);
  }));
  if (!steps.length) return;
  // Dense, regular samples so the hover moves smoothly along the whole profile.
  const byKm = wMode === "km";
  const total = byKm ? d0 / 1000 : (steps.at(-1)!.t0 + steps.at(-1)!.dur_s) / 60;
  const dx = total / 400;
  const at = (x: number) => steps.find((st) => (byKm ? x * 1000 < st.d0 + st.dist_m : x * 60 < st.t0 + st.dur_s)) ?? steps.at(-1)!;
  const pts: number[][] = [], hr: (number | null)[][] = [];
  for (let x = 0; x <= total + 1e-9; x += dx) {
    const st = at(x);
    pts.push([+x.toFixed(3), minkm(st.v)!]);
    hr.push([+x.toFixed(3), st.hr ?? null]);
  }
  chart($("#c-wprof"), {
    tooltip: { trigger: "axis", formatter: (ps: any[]) => {
      const x = ps[0].value[0], st = at(x);
      return `${byKm ? x.toFixed(2) + " km" : minLabel(x) + " min"}<br><b>${tr(st.label)}</b><br>${t("Pace")} ${minLabel(minkm(st.v)!)} /km${st.hr ? `<br>${t("Expected HR")} ${Math.round(st.hr)} bpm` : ""}`;
    } },
    legend: { top: 0, right: 0 }, axisPointer: { link: [{ xAxisIndex: "all" }] },
    grid: [{ top: 30, height: "38%", left: 56, right: 16 }, { top: "62%", height: "26%", left: 56, right: 16 }],
    xAxis: [{ type: "value", gridIndex: 0, axisLabel: { show: false }, max: Math.ceil(total) },
            { type: "value", gridIndex: 1, axisLabel: { formatter: (v: number) => (byKm ? `${+v.toFixed(1)} km` : `${Math.round(v)}′`) }, max: Math.ceil(total) }],
    yAxis: [{ type: "value", gridIndex: 0, inverse: true, scale: true, axisLabel: { formatter: minLabel } }, { type: "value", gridIndex: 1, scale: true }],
    series: [
      glowLine(t("Pace"), pts, C.cyan, true, { xAxisIndex: 0, yAxisIndex: 0, smooth: false, step: "end" }),
      glowLine(t("Expected HR"), hr, C.coral, false, { xAxisIndex: 1, yAxisIndex: 1, smooth: false, step: "end", connectNulls: false }),
    ],
  });
}

function closeModal() {
  $("#modal-bg")!.classList.remove("open");
  $("#modal")!.className = "modal";
}

const FLAG_TEXT: Record<string, string> = {
  hrv_suppressed: "HRV below your normal band for 3+ days",
  illness_or_overreach: "HRV low and resting HR high together: possible illness or overreaching",
  sleep_debt: "Sleep debt above 5 hours this week",
  load_spike: "Acute load spike (ACWR > 1.5)",
};
let bodyCache: Row | null = null;
function calibChip() {
  const c = (bodyCache?.stats as Row[] | undefined)?.find((x) => x.key === "recovery_calibration");
  if (!c?.detail) return "";
  const d = JSON.parse(c.detail);
  return d.used ? `<div class="note">${t("Weights calibrated on")} ${d.n} ${t("of your runs")} (r = ${d.r.toFixed(2)}): ${t("resting HR weighs most, then sleep, then HRV.")}</div>`
    : `<div class="note">${t("Default weights")} (${d.reason ?? ""}).</div>`;
}
async function readinessCard(date: string): Promise<string> {
  try { bodyCache = await call<Row>("body"); } catch { return ""; }
  const r: Row | undefined = (bodyCache!.daily as Row[]).find((x) => x.date === date);
  if (!r || r.readiness == null) return "";
  const flags: string[] = JSON.parse(r.flags || "[]");
  const col = r.readiness >= 70 ? C.green : r.readiness >= 45 ? C.amber : C.red;
  const comp = (label: string, v: number | null) => `<div class="comp"><span>${t(label)}</span><b style="color:${v == null ? C.text3 : v >= 0 ? C.green : C.coral}">${v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(0)}</b></div>`;
  const heavy = r.load_prev != null && r.ctl ? r.load_prev / r.ctl : null;
  const legs = (heavy != null && heavy > 1.5) || (r.tsb != null && r.tsb < -15);
  const advice = r.readiness < 45 ? t("Overnight recovery is below your norm: prefer an easy day or rest.")
    : legs ? t("Your body recovered well overnight, but recent load is still in your legs: keep today easy.")
    : t("Recovered and not carrying excess load: train as planned.");
  const tsbLabel = (x: number) => (x > 15 ? t("Fresh") : x > 5 ? t("Ready to race") : x > -10 ? t("Neutral") : x > -30 ? t("Productive fatigue") : t("High fatigue"));
  return `<div class="card ready clickable" data-hist="recovery" style="margin-top:12px">
    <div class="ring" style="--p:${r.readiness};--c:${col}"><div><b>${Math.round(r.readiness)}</b><span>${t("recovery")}</span></div></div>
    <div class="ready-body"><h3 style="margin:0 0 6px">${t("Overnight recovery")} ${info("readiness")}</h3>
      <div class="comps" style="grid-template-columns:repeat(3,1fr)">${comp("HRV", r.r_hrv)}${comp("Resting HR", r.r_rhr)}${comp("Sleep", r.r_sleep)}</div>
      <div class="chips" style="margin-top:10px">
        <span class="chip">HRV 7d <b>${num(r.hrv_ln7)}</b> ms · ${t("normal")} ${num(r.hrv_band_lo)}–${num(r.hrv_band_hi)}</span>
        <span class="chip">${t("sleep debt")} <b>${num(r.sleep_debt_h, 1)} h</b></span>
        <span class="chip">${t("yesterday's load")} <b>${num(r.load_prev)}</b>${heavy != null ? ` (${heavy.toFixed(1)}× ${t("your daily average")})` : ""}</span>
        <span class="chip">${t("Form (TSB)")} <b>${r.tsb != null ? (r.tsb > 0 ? "+" : "") + num(r.tsb) : "–"}</b> ${r.tsb != null ? tsbLabel(r.tsb) : ""}</span>
      </div>
      ${calibChip()}
      <div class="advice ${legs || r.readiness < 45 ? "warn" : "good"}">${advice}</div>
      ${flags.length ? `<div class="flags">${flags.map((f) => `<div class="flag bad">⚠ ${t(FLAG_TEXT[f] ?? f)}</div>`).join("")}</div>` : ""}
    </div></div>`;
}

function median(a: number[]) {
  const s2 = [...a].sort((x, y) => x - y);
  return s2.length ? (s2.length % 2 ? s2[(s2.length - 1) / 2] : (s2[s2.length / 2 - 1] + s2[s2.length / 2]) / 2) : 0;
}

function decoFlag(v?: number | null) {
  if (v == null) return "–";
  const cls = v < 5 ? "good" : v < 8 ? "warn" : "bad";
  return `<span class="flag ${cls}">${v.toFixed(1)}%</span>`;
}

renderProfiles().then(() => go("overview"));

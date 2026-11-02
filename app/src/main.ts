import "./style.css";
import { call, canSync, onEvent } from "./api";
import { band, C, chart, disposeAll, glowLine, ZONE_COLORS } from "./charts";
import { getLang, setLang, t, translateDom } from "./i18n";
import { DOCS, type MetricDoc } from "./metrics";
import { DOCS_IT } from "./metrics_it";

const doc = (id: string): MetricDoc | undefined => (DOCS[id] ? (getLang() === "it" ? ({ ...DOCS[id], ...DOCS_IT[id] } as MetricDoc) : DOCS[id]) : undefined);

const RACE = new Date("2026-11-27T09:00:00");
type Row = Record<string, any>;

// ---------------------------------------------------------------- formatting
const pace = (mps?: number | null) => {
  if (!mps || mps <= 0) return "–";
  const s = 1000 / mps;
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
};
const paceS = (s?: number | null) => (s ? pace(1000 / s) : "–");
const minkm = (mps?: number | null) => (mps ? 1000 / mps / 60 : null);
const hms = (s?: number | null) => {
  if (!s) return "–";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.round(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
};
const num = (v: any, d = 0) => (v == null || Number.isNaN(v) ? "–" : Number(v).toFixed(d));
const km = (m?: number) => (m ? (m / 1000).toFixed(1) : "–");
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const daysLeft = () => Math.ceil((RACE.getTime() - Date.now()) / 86400000);
const minLabel = (v: number) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, "0")}`;

// ---------------------------------------------------------------- shell
const ICONS: Record<string, string> = {
  overview: '<path d="M3 13h4l3-8 4 16 3-8h4"/>',
  thresholds: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  zones: '<rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="13" height="4" rx="1"/><rect x="3" y="16" width="8" height="4" rx="1"/>',
  activities: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  body: '<path d="M12 21s-7-4.5-9-9.5C1.5 7 5 3 8.5 4.5 10.5 5.3 12 7 12 7s1.5-1.7 3.5-2.5C19 3 22.5 7 21 11.5 19 16.5 12 21 12 21z"/>',
  lab: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  methods: '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/>',
};
const PAGES: [string, string][] = [
  ["overview", "Overview"], ["thresholds", "Thresholds"], ["zones", "Zones"], ["activities", "Activities"],
  ["body", "Body"], ["lab", "Lab"], ["methods", "Methods"],
];

document.querySelector("#app")!.innerHTML = `
  <aside class="side">
    <div class="brand"><span class="dot"></span>PULSE</div>
    ${PAGES.map(([id, label]) => `<div class="nav" data-page="${id}"><svg viewBox="0 0 24 24">${ICONS[id]}</svg>${label}</div>`).join("")}
    <div class="spacer"></div>
    <div class="lang"><span data-lang="en" class="${getLang() === "en" ? "on" : ""}">EN</span><span data-lang="it" class="${getLang() === "it" ? "on" : ""}">IT</span></div>
    <div class="race"><div class="label">${t("Marathon")}</div><div class="days">${daysLeft()} ${t("days")}</div><div class="date">${RACE.toLocaleDateString(getLang() === "it" ? "it-IT" : "en-GB", { day: "numeric", month: "short", year: "numeric" })}</div></div>
  </aside>
  <main class="main" id="main"></main>
  <div class="drawer-bg" id="drawer-bg"></div>
  <aside class="drawer" id="drawer"></aside>
  <div class="console" id="console"></div>`;

document.querySelectorAll<HTMLElement>(".nav").forEach((n) => n.addEventListener("click", () => go(n.dataset.page!)));
document.querySelectorAll<HTMLElement>("[data-lang]").forEach((b) => b.addEventListener("click", () => { setLang(b.dataset.lang as "en" | "it"); location.reload(); }));
translateDom(document.querySelector(".side") as HTMLElement);
$("#drawer-bg")!.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());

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
    pace145: line("speed_at_145", (v) => pace(v) + " /km"),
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
    go(current);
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
async function go(page: string, arg?: any) {
  current = page;
  document.querySelectorAll<HTMLElement>(".nav").forEach((n) => n.classList.toggle("active", n.dataset.page === page || (page === "activity" && n.dataset.page === "activities")));
  disposeAll();
  const main = $("#main")!;
  main.innerHTML = `<div class="empty">Loading…</div>`;
  try {
    const est = await call<Row[]>("estimates");
    latest = {};
    est.forEach((r) => (latest[r.metric] = r));
    await (VIEWS[page] ?? VIEWS.overview)(main, est, arg);
  } catch (e) {
    main.innerHTML = `<div class="empty">Could not load data: ${e}</div>`;
  }
  $("#sync-btn")?.addEventListener("click", runSync);
  translateDom(main);
  bindInfo(main);
}

function kpi(label: string, value: string, unit: string, meta: string, id?: string, accent = false, delta?: string) {
  return `<div class="card kpi ${accent ? "accent" : ""}"><div class="label">${label}${id ? info(id) : ""}</div>
    <div class="value">${value}<small>${unit}</small></div><div class="meta">${meta}</div>${delta ? `<div class="delta">${delta}</div>` : ""}</div>`;
}
const series = (est: Row[], m: string, f: (v: number) => number | null = (v) => v) =>
  est.filter((r) => r.metric === m).map((r) => ({ d: r.date, v: f(r.value), lo: r.lo != null ? f(r.lo) : null, hi: r.hi != null ? f(r.hi) : null }));
const bandOf = (s: ReturnType<typeof series>) => {
  const lo = s.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.min(p.lo, p.hi)]);
  const hi = s.map((p) => [p.d, p.lo == null || p.hi == null ? null : Math.max(p.lo, p.hi)]);
  return { lo, hi };
};

// ---------------------------------------------------------------- views
const VIEWS: Record<string, (el: HTMLElement, est: Row[], arg?: any) => Promise<void>> = {
  async overview(el, est) {
    const ov = await call<Row>("overview");
    const L = (m: string) => latest[m]?.value;
    const dly: Row[] = ov.daily_recent;
    const lastHrv = dly.find((d) => d.hrv_last_night != null);
    const lastRhr = dly.find((d) => d.resting_hr != null);
    const vo2 = dly.find((d) => d.vo2max_run != null);
    el.innerHTML = `${header("Overview", `${daysLeft()} ${t("days to the marathon · everything below is computed by Pulse unless marked Garmin")}`, ov.last_sync_epoch)}
      <div class="grid g-5">
        ${kpi("Critical speed", pace(L("cs_mps")), "/km", latest.cs_mps ? `band ${pace(latest.cs_mps.lo)}–${pace(latest.cs_mps.hi)}` : "", "cs", true)}
        ${kpi("LT2 heart rate", num(L("lt2_hr")), "bpm", `Garmin LTHR ${num(L("garmin_lthr"))}`, "lt2_hr", false, L("lt2_hr") && L("garmin_lthr") ? `${L("lt2_hr") - L("garmin_lthr") > 0 ? "+" : ""}${num(L("lt2_hr") - L("garmin_lthr"))} vs Garmin` : undefined)}
        ${kpi("Critical power", num(L("cp_w")), "W", `Garmin FTP ${num(L("garmin_ftp_w"))} W`, "cp")}
        ${kpi("Pace @ 145 bpm", pace(L("speed_at_145")), "/km", "aerobic efficiency", "pace145")}
        ${kpi("D′ reserve", num(L("dprime_m")), "m", "distance above CS", "dprime")}
      </div>
      <div class="grid g-4" style="margin-top:16px">
        ${kpi("HRV last night", num(lastHrv?.hrv_last_night), "ms", lastHrv ? `7d ${num(lastHrv.hrv_weekly_avg)} · ${lastHrv.hrv_status ?? ""}` : "no data yet", "hrv_night")}
        ${kpi("Resting HR", num(lastRhr?.resting_hr), "bpm", lastRhr?.date ?? "no data yet", "rhr")}
        ${kpi("VO2max (Garmin)", num(vo2?.vo2max_run, 1), "", vo2?.date ?? "no data yet")}
        ${kpi("Efficiency (28d)", latest.ef_28d ? (latest.ef_28d.value * 60).toFixed(2) : "–", "m/min/bpm", "median of steady runs", "ef")}
      </div>
      <div class="section-title">Race predictions ${info("race")}</div>
      <div class="grid g-4">${[["5k", "5K", 5000], ["10k", "10K", 10000], ["half", "Half marathon", 21097.5], ["marathon", "Marathon", 42195]].map(([k, label, dist]) => {
        const r = latest[`pred_${k}_s`], a = latest[`pred_cs_${k}_s`], b = latest[`pred_hr_${k}_s`];
        const g = (ov.garmin_preds as Row[]).find((x) => x.metric === `race_pred_${k}_s`);
        const meta = r ? `${paceS(r.value / (Number(dist) / 1000))} /km · ${hms(r.lo)}–${hms(r.hi)}<br>${t("performance")} ${hms(a?.value)} · ${t("physiological")} ${hms(b?.value)}` : "";
        return kpi(t(String(label)), hms(r?.value), "", meta, "race", k === "marathon", g ? `Garmin ${hms(g.value)}` : undefined);
      }).join("")}</div>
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
        ${kpi("HRV thresholds", L("hrvt1_hr") ? `${num(L("hrvt1_hr").value)} / ${num(L("hrvt2_hr")?.value)}` : "–", L("hrvt1_hr") ? "bpm" : "", L("hrvt1_hr") ? "HRVT1 / HRVT2 (DFA-α1)" : "enable Log HRV on the watch", "hrvt")}
      </div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>Critical speed over time ${info("cs")}</h3><div class="chart" id="c-cs"></div></div>
        <div class="card"><h3>LT2 heart rate vs Garmin LTHR ${info("lt2_hr")}</h3><div class="chart" id="c-lt2"></div></div>
        <div class="card"><h3>Critical power vs Garmin FTP ${info("cp")}</h3><div class="chart" id="c-cp"></div></div>
        <div class="card"><h3>Pace at 145 bpm ${info("pace145")}</h3><div class="chart" id="c-p145"></div></div>
      </div>
      <div class="section-title">Evidence</div>
      <div class="grid g-2">
        <div class="card"><h3>HR vs GAP pace · steady segments, 60 days ${info("lt2_hr")}</h3><div class="chart tall" id="c-hrpace"></div></div>
        <div class="card"><h3>Long runs · decoupling vs HR ${info("lt1")}</h3><div class="chart tall" id="c-dec"></div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>DFA-α1 vs HR · last 30 days ${info("hrvt")}</h3>${dfa.length ? `<div class="chart tall" id="c-dfa"></div>` : `<div class="empty">No beat-to-beat data yet. On the watch: Sensors &amp; Accessories → your HRM → Log HRV → On. Thresholds appear after a few runs.</div>`}</div>`;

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
    tsChart("#c-p145", series(est, "speed_at_145", minkm), C.cyan, { inverse: true, fmt: minLabel });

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

  async zones(el) {
    const zones = await call<Row[]>("zones");
    const DESC = [
      "Recovery jogs, warm-ups. Restores without adding fatigue.",
      "The bulk of your volume. Builds mitochondria and fat oxidation.",
      "Steady to marathon effort. Specific endurance, but costly in volume.",
      "Threshold: tempo, cruise intervals. Raises CS directly.",
      "Above CS: VO2max intervals and race surges. Spends D′.",
    ];
    el.innerHTML = `${header("Zones", "Anchored to your critical speed and mapped to your own HR-pace relation, not % of max HR")}
      <div class="card"><h3>Personal zones ${info("zones")}</h3>
        ${zones.length ? `<div class="ladder">${zones.slice().reverse().map((z, ri) => {
          const i = zones.length - 1 - ri;
          const hr = `${z.hr_lo ? Math.round(z.hr_lo) : "…"}–${z.hr_hi ? Math.round(z.hr_hi) : "…"} bpm`;
          return `<div class="rung"><div class="bar" style="width:${30 + i * 17}%;background:linear-gradient(90deg, ${ZONE_COLORS[i]}, transparent)"></div>
            <div class="name">${z.zone}</div><div class="desc">${DESC[i]}</div><div class="pace">${z.pace_slow || "…"} → ${z.pace_fast || "…"} /km</div><div class="hr">${hr}</div></div>`;
        }).join("")}</div>` : `<div class="empty">Zones appear after the models run.</div>`}
      </div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>How these differ from Garmin's</h3><p style="color:var(--text-2);line-height:1.6;font-size:14px;margin:0">Your watch uses % of max HR (zone tops 93/111/130/148/167 bpm). Pulse anchors zones to critical speed, the physiological boundary measured from your own maximal efforts, then converts pace to HR with your personal HR-pace relation. For threshold work, that difference can put a session in the wrong domain.</p></div>
        <div class="card"><h3>Marathon pacing context</h3><p style="color:var(--text-2);line-height:1.6;font-size:14px;margin:0">Well-trained marathoners typically race at about 85–93% of critical speed (Z3 here), drifting lower with less durability. Phase 2 adds a personal marathon pace band from CS, D′ and your long-run decoupling.</p></div>
      </div>`;
  },

  async activities(el) {
    const acts = await call<Row[]>("activities");
    el.innerHTML = `${header("Activities", `${acts.length} ${t("activities · click a row for streams, laps and model features")}`)}
      <div class="card"><div class="table-wrap" style="max-height:calc(100vh - 200px)"><table><thead><tr><th>Date</th><th>Name</th><th>Type</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace</th><th class="num">HR</th><th class="num">Load</th><th class="num">TE</th><th class="num">RPE</th><th class="num">Decoupling</th></tr></thead>
      <tbody>${acts.map((a) => `<tr class="click" data-act="${a.activity_id}"><td>${a.date}</td><td>${a.name ?? ""}</td><td style="color:var(--text-3)">${(a.type ?? "").replace("_", " ")}</td><td class="num">${km(a.distance_m)}</td><td class="num">${hms(a.moving_s)}</td><td class="num">${a.type?.includes("run") ? paceS(a.avg_pace_s_per_km) : "–"}</td><td class="num">${num(a.avg_hr)}</td><td class="num">${num(a.training_load)}</td><td class="num">${num(a.aerobic_te, 1)}</td><td class="num">${a.rpe ? num(a.rpe / 10) : "–"}</td><td class="num">${decoFlag(a.decoupling_pct)}</td></tr>`).join("")}</tbody></table></div></div>`;
    el.querySelectorAll<HTMLElement>("[data-act]").forEach((tr) => tr.addEventListener("click", () => go("activity", Number(tr.dataset.act))));
  },

  async activity(el, _est, id: number) {
    const d = await call<Row>("activity", { id });
    const a: Row = d.summary[0] ?? {};
    const f: Row = d.features[0] ?? {};
    const s: Row[] = d.samples;
    el.innerHTML = `<span class="back" id="back">← Activities</span>${header(a.name ?? "Activity", `${a.start_local ?? ""} · ${(a.type ?? "").replace("_", " ")}`)}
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
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><h3>Cadence · power</h3><div class="chart" id="c-dyn"></div></div>
        <div class="card"><h3>DFA-α1 during the run ${info("hrvt")}</h3>${d.dfa.length ? `<div class="chart" id="c-adfa"></div>` : `<div class="empty">No beat-to-beat data in this file.</div>`}</div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Laps</h3><div class="table-wrap"><table><thead><tr><th>#</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace</th><th class="num">HR</th><th class="num">Max HR</th><th class="num">Cadence</th><th class="num">Power</th><th class="num">Gain</th></tr></thead>
        <tbody>${(d.laps as Row[]).map((l) => `<tr><td>${l.lap_index + 1}</td><td class="num">${km(l.distance_m)}</td><td class="num">${hms(l.duration_s)}</td><td class="num">${pace(l.avg_speed_mps)}</td><td class="num">${num(l.avg_hr)}</td><td class="num">${num(l.max_hr)}</td><td class="num">${num(l.avg_cadence_spm)}</td><td class="num">${num(l.avg_power_w)}</td><td class="num">${num(l.elev_gain_m)}</td></tr>`).join("")}</tbody></table></div></div>`;
    $("#back")!.addEventListener("click", () => go("activities"));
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
      chart($("#c-adfa"), {
        tooltip: { trigger: "axis" },
        xAxis: { type: "value", axisLabel: { formatter: (v: number) => `${Math.round(v / 60)}′` } },
        yAxis: { type: "value", min: 0.2, max: 1.5 },
        series: [glowLine("α1", (d.dfa as Row[]).map((w) => [w.t_mid_s, w.alpha1]), C.cyan, false, {
          markLine: { symbol: "none", data: [{ yAxis: 0.75, lineStyle: { color: C.green, type: "dashed" } }, { yAxis: 0.5, lineStyle: { color: C.coral, type: "dashed" } }] } })],
      });
    }
  },

  async body(el) {
    const dly = await call<Row[]>("daily", { days: 180 });
    el.innerHTML = `${header("Body", "Recovery signals judged against your own baseline · Phase 3 adds Pulse readiness and warning flags")}
      ${dly.length ? `<div class="grid g-2">
        <div class="card"><h3>Overnight HRV ${info("hrv_night")}</h3><div class="chart" id="c-hrv"></div></div>
        <div class="card"><h3>Resting heart rate ${info("rhr")}</h3><div class="chart" id="c-rhr"></div></div>
        <div class="card"><h3>Sleep stages</h3><div class="chart" id="c-sleep"></div></div>
        <div class="card"><h3>Sleep score · body battery peak</h3><div class="chart" id="c-score"></div></div>
        <div class="card"><h3>Stress (daily average)</h3><div class="chart" id="c-stress"></div></div>
        <div class="card"><h3>Training readiness (Garmin)</h3><div class="chart" id="c-ready"></div></div>
      </div>` : `<div class="empty">Daily wellness data is still syncing.</div>`}`;
    if (!dly.length) return;
    const dd = dly.map((d) => d.date);
    const xs = { type: "category", data: dd, axisLabel: { formatter: (v: string) => v.slice(5) } };
    chart($("#c-hrv"), {
      tooltip: { trigger: "axis" }, legend: { top: 0, right: 0, data: [t("Last night"), t("7-day")] }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: [
        { type: "line", data: dly.map((d) => d.hrv_baseline_low), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false } },
        { type: "line", data: dly.map((d) => (d.hrv_baseline_high != null && d.hrv_baseline_low != null ? d.hrv_baseline_high - d.hrv_baseline_low : null)), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, areaStyle: { color: "rgba(74,222,128,0.10)" }, tooltip: { show: false } },
        { name: t("Last night"), type: "scatter", symbolSize: 5, data: dly.map((d) => d.hrv_last_night), itemStyle: { color: C.cyan } },
        glowLine(t("7-day"), dly.map((d) => d.hrv_weekly_avg), C.violet),
      ],
    });
    chart($("#c-rhr"), { tooltip: { trigger: "axis" }, xAxis: xs, yAxis: { type: "value", scale: true }, series: [glowLine("RHR", dly.map((d) => d.resting_hr), C.coral, true)] });
    chart($("#c-sleep"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v?.toFixed(1)} h` }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value" },
      series: [["Deep", "sleep_deep_s", "#4b6fa8"], ["Light", "sleep_light_s", C.cyan], ["REM", "sleep_rem_s", C.violet], ["Awake", "sleep_awake_s", C.amber]].map(([n, k, c]) => ({
        name: t(n), type: "bar", stack: "s", barMaxWidth: 8, data: dly.map((d) => (d[k] != null ? d[k] / 3600 : null)), itemStyle: { color: c } })),
    });
    chart($("#c-score"), { tooltip: { trigger: "axis" }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", min: 0, max: 100 },
      series: [glowLine(t("Sleep score"), dly.map((d) => d.sleep_score), C.cyan), glowLine(t("Body battery peak"), dly.map((d) => d.bb_high), C.green)] });
    chart($("#c-stress"), { tooltip: { trigger: "axis" }, xAxis: xs, yAxis: { type: "value", scale: true }, series: [glowLine(t("Stress"), dly.map((d) => d.stress_avg), C.amber, true)] });
    chart($("#c-ready"), { tooltip: { trigger: "axis" }, xAxis: xs, yAxis: { type: "value", min: 0, max: 100 }, series: [glowLine(t("Readiness"), dly.map((d) => d.readiness_score), C.violet, true)] });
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
      </div>`;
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

  async methods(el) {
    el.innerHTML = `${header("Methods", "What every number represents and exactly how Pulse computes it")}
      <div class="methods">${Object.keys(DOCS).map((id) => doc(id)!).map((d) => `<div class="card" data-info="${d.id}"><h3>${d.name}</h3><p>${d.short}</p></div>`).join("")}</div>`;
  },
};

function decoFlag(v?: number | null) {
  if (v == null) return "–";
  const cls = v < 5 ? "good" : v < 8 ? "warn" : "bad";
  return `<span class="flag ${cls}">${v.toFixed(1)}%</span>`;
}

go("overview");

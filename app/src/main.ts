import "./style.css";
import { call, canSync, onEvent } from "./api";
import { band, C, chart, disposeAll, glowLine, ZONE_COLORS } from "./charts";
import { getLang, setLang, t, translateDom } from "./i18n";
import { DOCS, type MetricDoc } from "./metrics";
import { DOCS_IT } from "./metrics_it";

const doc = (id: string): MetricDoc | undefined => (DOCS[id] ? (getLang() === "it" ? ({ ...DOCS[id], ...DOCS_IT[id] } as MetricDoc) : DOCS[id]) : undefined);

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
const minLabel = (v: number) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, "0")}`;

// ---------------------------------------------------------------- shell
const ICONS: Record<string, string> = {
  overview: '<path d="M3 13h4l3-8 4 16 3-8h4"/>',
  thresholds: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  zones: '<rect x="3" y="4" width="18" height="4" rx="1"/><rect x="3" y="10" width="13" height="4" rx="1"/><rect x="3" y="16" width="8" height="4" rx="1"/>',
  activities: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  load: '<path d="M3 17l5-6 4 3 5-8 4 5"/><path d="M3 21h18"/>',
  predictions: '<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="3"/>',
  body: '<path d="M12 21s-7-4.5-9-9.5C1.5 7 5 3 8.5 4.5 10.5 5.3 12 7 12 7s1.5-1.7 3.5-2.5C19 3 22.5 7 21 11.5 19 16.5 12 21 12 21z"/>',
  lab: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  methods: '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/>',
};
const PAGES: [string, string][] = [
  ["overview", "Overview"], ["predictions", "Predictions"], ["thresholds", "Thresholds"], ["zones", "Zones"], ["load", "Load"], ["activities", "Activities"],
  ["body", "Body"], ["lab", "Lab"], ["methods", "Methods"],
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
document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());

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
    <p class="muted">${t("Each athlete needs their own Garmin Personal API key, created from their Garmin Connect account. The key is stored only in the macOS Keychain, never on disk.")}</p>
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
        ${kpi("HRV thresholds", L("hrvt1_hr") ? `${num(L("hrvt1_hr").value)} / ${num(L("hrvt2_hr")?.value)}` : "–", L("hrvt1_hr") ? "bpm" : "", L("hrvt1_hr") ? "HRVT1 / HRVT2 (DFA-α1)" : "enable Log HRV on the watch", "hrvt")}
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
        <div class="card"><h3>How these differ from Garmin's</h3><p style="color:var(--text-2);line-height:1.6;font-size:14px;margin:0">Garmin watches usually set zones as % of max HR. Pulse anchors zones to critical speed, the physiological boundary measured from your own maximal efforts, then converts pace to HR with your personal HR-pace relation. For threshold work, that difference can put a session in the wrong domain.</p></div>
        <div class="card"><h3>Race pacing context</h3><p style="color:var(--text-2);line-height:1.6;font-size:14px;margin:0">As a rule of thumb, 5K is raced above CS (Z5), 10K close to CS (Z4), the half marathon around 93–96% of CS and the marathon around 85–93% (Z3), lower with less durability. Your race predictions on Overview turn this into times.</p></div>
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
      <div class="grid g-2">
        <div class="card"><h3>Overnight HRV ${info("hrv_night")}</h3><div class="chart" id="c-hrv"></div></div>
        <div class="card"><h3>${t("Sleeping heart rate")}</h3><div class="chart" id="c-shr"></div></div>
        <div class="card"><h3>Sleep stages</h3><div class="chart" id="c-sleep"></div></div>
        <div class="card"><h3>Sleep score · body battery peak</h3><div class="chart" id="c-score"></div></div>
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
          glowLine(t("HR"), hr, C.coral, true, { xAxisIndex: 0, yAxisIndex: 0, smooth: 0.2, markArea: acts.length ? { silent: true, label: { color: C.cyan, fontSize: 11 }, data: acts } : undefined }),
          { name: t("Stress"), type: "bar", xAxisIndex: 1, yAxisIndex: 1, barWidth: 2, data: stress.map(([x, v]) => ({ value: [x, v], itemStyle: { color: stressColor(v) } })) },
          glowLine("Body battery", bb, C.green, true, { xAxisIndex: 2, yAxisIndex: 2, smooth: 0.3 }),
        ],
      });
    }

    // trends
    const dd = dly.map((x) => x.date);
    const xs = { type: "category", data: dd, axisLabel: { formatter: (v: string) => v.slice(5) } };
    const mark = { symbol: "none", lineStyle: { color: "rgba(56,232,255,0.45)", type: "dashed" }, label: { show: false }, data: [{ xAxis: date }] };
    chart($("#c-hrv"), {
      tooltip: { trigger: "axis" }, legend: { top: 0, right: 0, data: [t("Last night"), t("7-day")] }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: [
        { type: "line", data: dly.map((x) => x.hrv_baseline_low), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false } },
        { type: "line", data: dly.map((x) => (x.hrv_baseline_high != null && x.hrv_baseline_low != null ? x.hrv_baseline_high - x.hrv_baseline_low : null)), stack: "b", symbol: "none", lineStyle: { opacity: 0 }, areaStyle: { color: "rgba(74,222,128,0.10)" }, tooltip: { show: false } },
        { name: t("Last night"), type: "scatter", symbolSize: 5, data: dly.map((x) => x.hrv_last_night), itemStyle: { color: C.cyan }, markLine: mark },
        glowLine(t("7-day"), dly.map((x) => x.hrv_weekly_avg), C.violet),
      ],
    });
    chart($("#c-shr"), { tooltip: { trigger: "axis" }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", scale: true },
      series: [glowLine(t("lowest"), dly.map((x) => x.sleep_min_hr), C.coral, false, { markLine: mark }), glowLine(t("average"), dly.map((x) => x.sleep_avg_hr), C.amber), glowLine(t("resting"), dly.map((x) => x.resting_hr), C.violet)] });
    chart($("#c-sleep"), {
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${v?.toFixed(1)} h` }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value" },
      series: [["Deep", "sleep_deep_s", "#4b6fa8"], ["Light", "sleep_light_s", C.cyan], ["REM", "sleep_rem_s", C.violet], ["Awake", "sleep_awake_s", C.amber]].map(([nm, k, c]) => ({
        name: t(nm), type: "bar", stack: "s", barMaxWidth: 8, data: dly.map((x) => (x[k] != null ? x[k] / 3600 : null)), itemStyle: { color: c } })),
    });
    chart($("#c-score"), { tooltip: { trigger: "axis" }, legend: { top: 0, right: 0 }, grid: { top: 36 }, xAxis: xs, yAxis: { type: "value", min: 0, max: 100 },
      series: [glowLine(t("Sleep score"), dly.map((x) => x.sleep_score), C.cyan, false, { markLine: mark }), glowLine(t("Body battery peak"), dly.map((x) => x.bb_high), C.green)] });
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

  async predictions(el, est, sel?: string) {
    const RACES: [string, string, number][] = [["5k", "5K", 5000], ["10k", "10K", 10000], ["half", "Half marathon", 21097.5], ["marathon", "Marathon", 42195]];
    const k = sel ?? "marathon";
    const [, label, dist] = RACES.find((r) => r[0] === k)!;
    const pd = await call<Row>("predictions");
    const mmRows = await call<Row[]>("mean_max");
    const seg = await call<Row[]>("segments", { days: 60 });
    const ld = await call<Row>("load");
    const G = (key: string) => (pd.garmin as Row[]).filter((g) => g.metric === `race_pred_${key}_s`);
    const L = (m: string) => latest[m];
    const r = L(`pred_${k}_s`), a = L(`pred_cs_${k}_s`), b = L(`pred_hr_${k}_s`);
    const gl = G(k).at(-1);
    const v = r ? dist / r.value : null; // predicted speed
    const csd = pd.cs_detail[0]?.detail ? JSON.parse(pd.cs_detail[0].detail) : null;
    const fit = pd.hr_fit[0]?.detail ? JSON.parse(pd.hr_fit[0].detail) : null;
    const env: Row[] = csd?.envelope ?? [];
    const longest = env.length ? Math.max(...env.map((e) => e.duration_s)) : 0;
    const wPerf = longest >= 900 ? 50 : 25;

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

    el.innerHTML = `${header("Predictions", "Race-time estimates from Pulse's two models, and the evidence behind them")}
      <div class="grid g-4">${RACES.map(([kk, lab, d]) => {
        const rr = L(`pred_${kk}_s`), gg = G(kk).at(-1);
        return `<div class="card kpi pick ${kk === k ? "accent" : ""}" data-race="${kk}"><div class="label">${t(lab)}${info("race")}</div>
          <div class="value">${hms(rr?.value)}</div><div class="meta">${rr ? `${paceS(rr.value / (d / 1000))} /km · ${hms(rr.lo)}–${hms(rr.hi)}` : ""}</div>
          ${gg ? `<div class="delta">Garmin ${hms(gg.value)}</div>` : ""}</div>`;
      }).join("")}</div>

      <div class="section-title">${t(label)} · ${t("How the estimate is built")}</div>
      <div class="grid g-21">
        <div class="card"><h3>${t("Models compared")} ${info("race")}</h3><div class="chart" id="c-models" style="height:240px"></div>
          <p class="note">${t("Pulse blend")} = ${wPerf}% ${t("performance")} + ${100 - wPerf}% ${t("physiological")}. ${longest < 900 ? t("The performance model gets less weight because your longest recent all-out effort is under 15 minutes.") : t("Both models weigh equally because you have a recent all-out effort of 15+ minutes.")}</p></div>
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

    // models compared: dot + whisker per model
    const mrows = [
      [t("Performance (CS/D′)"), a, C.violet], [t("Physiological (HR)"), b, C.green], [t("Pulse blend"), r, C.cyan],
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
      tooltip: { trigger: "axis", valueFormatter: (x: number) => hms(x) }, legend: { top: 0, right: 0, data: [t("Pulse blend"), t("Performance (CS/D′)"), t("Physiological (HR)"), "Garmin"] }, grid: { top: 36, left: 64 },
      xAxis: { type: "time" }, yAxis: { type: "value", scale: true, inverse: true, axisLabel: { formatter: (x: number) => hms(x) } },
      series: [
        ...band("band", blend.map((e) => [e.date, e.lo]), blend.map((e) => [e.date, e.hi]), C.cyan),
        glowLine(t("Pulse blend"), blend.map((e) => [e.date, e.value]), C.cyan),
        glowLine(t("Performance (CS/D′)"), ser(`pred_cs_${k}_s`), C.violet, false, { lineStyle: { width: 1, color: C.violet, opacity: 0.6 } }),
        glowLine(t("Physiological (HR)"), ser(`pred_hr_${k}_s`), C.green, false, { lineStyle: { width: 1, color: C.green, opacity: 0.6 } }),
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
    el.innerHTML = `${header("Methods", "What every number represents and exactly how Pulse computes it")}
      <div class="methods">${Object.keys(DOCS).map((id) => doc(id)!).map((d) => `<div class="card" data-info="${d.id}"><h3>${d.name}</h3><p>${d.short}</p></div>`).join("")}</div>`;
  },
};

const FLAG_TEXT: Record<string, string> = {
  hrv_suppressed: "HRV below your normal band for 3+ days",
  illness_or_overreach: "HRV low and resting HR high together: possible illness or overreaching",
  sleep_debt: "Sleep debt above 5 hours this week",
  load_spike: "Acute load spike (ACWR > 1.5)",
};
let bodyCache: Row | null = null;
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
  return `<div class="card ready" style="margin-top:12px">
    <div class="ring" style="--p:${r.readiness};--c:${col}"><div><b>${Math.round(r.readiness)}</b><span>${t("recovery")}</span></div></div>
    <div class="ready-body"><h3 style="margin:0 0 6px">${t("Overnight recovery")} ${info("readiness")}</h3>
      <div class="comps" style="grid-template-columns:repeat(3,1fr)">${comp("HRV", r.r_hrv)}${comp("Resting HR", r.r_rhr)}${comp("Sleep", r.r_sleep)}</div>
      <div class="chips" style="margin-top:10px">
        <span class="chip">HRV 7d <b>${num(r.hrv_ln7)}</b> ms · ${t("normal")} ${num(r.hrv_band_lo)}–${num(r.hrv_band_hi)}</span>
        <span class="chip">${t("sleep debt")} <b>${num(r.sleep_debt_h, 1)} h</b></span>
        <span class="chip">${t("yesterday's load")} <b>${num(r.load_prev)}</b>${heavy != null ? ` (${heavy.toFixed(1)}× ${t("your daily average")})` : ""}</span>
        <span class="chip">${t("Form (TSB)")} <b>${r.tsb != null ? (r.tsb > 0 ? "+" : "") + num(r.tsb) : "–"}</b> ${r.tsb != null ? tsbLabel(r.tsb) : ""}</span>
      </div>
      <div class="advice ${legs || r.readiness < 45 ? "warn" : "good"}">${advice}</div>
      ${flags.length ? `<div class="flags">${flags.map((f) => `<div class="flag bad">⚠ ${t(FLAG_TEXT[f] ?? f)}</div>`).join("")}</div>` : ""}
    </div></div>`;
}

function decoFlag(v?: number | null) {
  if (v == null) return "–";
  const cls = v < 5 ? "good" : v < 8 ? "warn" : "bad";
  return `<span class="flag ${cls}">${v.toFixed(1)}%</span>`;
}

renderProfiles().then(() => go("overview"));

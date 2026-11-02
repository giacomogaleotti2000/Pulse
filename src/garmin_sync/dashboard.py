"""Streamlit dashboard over data/garmin.db. Run: uv run garmin-sync dashboard"""

from __future__ import annotations

import sqlite3
from datetime import date

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from garmin_sync.export import RACE_DATE, _hms, _pace, runs_of, weekly
from garmin_sync.paths import DB_PATH

BLUE, ORANGE, AQUA, YELLOW, MAGENTA = "#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4"
ZONES = ["#9ec5f0", BLUE, AQUA, YELLOW, ORANGE]

st.set_page_config(page_title="Running dashboard", page_icon="🏃", layout="wide")


@st.cache_data(ttl=60)
def load():
    con = sqlite3.connect(DB_PATH)
    acts = pd.read_sql("SELECT * FROM activities ORDER BY start_local", con)
    daily = pd.read_sql("SELECT * FROM daily ORDER BY date", con)
    metrics = pd.read_sql("SELECT * FROM metrics ORDER BY date", con)
    con.close()
    return acts, daily, metrics


@st.cache_data(ttl=60)
def load_engine():
    con = sqlite3.connect(DB_PATH)
    try:
        est = pd.read_sql("SELECT * FROM estimates ORDER BY date", con)
        zones = pd.read_sql("SELECT * FROM zones_current", con)
        mm = pd.read_sql("SELECT * FROM run_mean_max", con)
        seg = pd.read_sql("SELECT * FROM run_segments", con)
        rf = pd.read_sql("SELECT f.*, a.name FROM run_features f JOIN activities a USING(activity_id)", con)
        dw = pd.read_sql("SELECT * FROM dfa_windows", con)
    except Exception:
        est = zones = mm = seg = rf = dw = pd.DataFrame()
    con.close()
    return est, zones, mm, seg, rf, dw


@st.cache_data(ttl=60)
def load_activity(aid: int):
    con = sqlite3.connect(DB_PATH)
    s = pd.read_sql("SELECT * FROM samples WHERE activity_id=? ORDER BY t_s", con, params=(aid,))
    l = pd.read_sql("SELECT * FROM laps WHERE activity_id=? ORDER BY lap_index", con, params=(aid,))
    con.close()
    return s, l


def line(df, x, y, title, color=BLUE, yaxis=None):
    fig = px.line(df, x=x, y=y, title=title)
    fig.update_traces(line=dict(width=2, color=color))
    fig.update_layout(height=280, margin=dict(l=10, r=10, t=40, b=10), xaxis_title=None, yaxis_title=yaxis, hovermode="x unified")
    return fig


if not DB_PATH.exists():
    st.error("No database yet. Run `uv run garmin-sync sync` first.")
    st.stop()

acts, daily, metrics = load()
runs = runs_of(acts)
wk = weekly(acts, daily)
days_left = (RACE_DATE - date.today()).days

st.title("Marathon build")
c = st.columns(5)
c[0].metric("Days to race", days_left, help=f"Race day {RACE_DATE}")
if not wk.empty:
    last4 = wk.tail(4)["run_km"].mean()
    c[1].metric("Avg km/week (last 4)", f"{last4:.0f}")
    c[2].metric("This week km", f"{wk.iloc[-1]['run_km']:.0f}")
if daily["vo2max_run"].notna().any():
    c[3].metric("VO2max", f"{daily['vo2max_run'].dropna().iloc[-1]:.1f}")
mp = metrics[metrics.metric == "race_pred_marathon_s"]
if not mp.empty:
    c[4].metric("Garmin marathon prediction", _hms(mp.iloc[-1]["value"]))

tab_ours, tab_over, tab_runs, tab_act, tab_rec, tab_fit = st.tabs(["Our estimates", "Training load", "Runs", "Activity", "Recovery", "Garmin metrics"])

with tab_ours:
    est, zones, mm, seg, rf, dw = load_engine()
    if est.empty:
        st.info("No model estimates yet. Run `uv run garmin-sync models`.")
    else:
        def series(m):
            return est[est.metric == m]

        def band_chart(df, title, transform=lambda v: v, color=BLUE, reverse=False, ref=None, ref_name=None, yaxis=None):
            fig = go.Figure()
            if df["lo"].notna().any():
                fig.add_scatter(x=df["date"], y=transform(df["hi"]), line=dict(width=0), showlegend=False, hoverinfo="skip")
                fig.add_scatter(x=df["date"], y=transform(df["lo"]), fill="tonexty", fillcolor="rgba(42,120,214,0.15)", line=dict(width=0), name="95% band", hoverinfo="skip")
            fig.add_scatter(x=df["date"], y=transform(df["value"]), line=dict(width=2, color=color), name="Ours")
            if ref is not None and not ref.empty:
                fig.add_scatter(x=ref["date"], y=transform(ref["value"]), line=dict(width=2, color=ORANGE, dash="dot"), name=ref_name)
            fig.update_layout(title=title, height=300, margin=dict(l=10, r=10, t=40, b=10), hovermode="x unified", yaxis_title=yaxis)
            if reverse:
                fig.update_yaxes(autorange="reversed")
            return fig

        last = est[est.date == est.date.max()].set_index("metric")
        k = st.columns(5)
        def val(m):
            return last.loc[m, "value"] if m in last.index else None
        if val("cs_mps"):
            k[0].metric("Critical speed", f"{_pace(1000 / val('cs_mps'))} /km", help=last.loc["cs_mps", "method"])
        if val("lt2_hr"):
            k[1].metric("LT2 HR (ours)", f"{val('lt2_hr'):.0f}", delta=f"{val('lt2_hr') - val('garmin_lthr'):+.0f} vs Garmin" if val("garmin_lthr") else None, delta_color="off")
        if val("cp_w"):
            k[2].metric("Critical power", f"{val('cp_w'):.0f} W", delta=f"{val('cp_w') - val('garmin_ftp_w'):+.0f} vs Garmin FTP" if val("garmin_ftp_w") else None, delta_color="off")
        if val("dprime_m"):
            k[3].metric("D′", f"{val('dprime_m'):.0f} m", help="Distance you can cover above CS before exhaustion")
        if val("speed_at_145"):
            k[4].metric("Pace @145 bpm", f"{_pace(1000 / val('speed_at_145'))} /km", help="Efficiency: GAP pace at a fixed HR")

        pace_min = lambda v: 1000 / v / 60
        a, b = st.columns(2)
        a.plotly_chart(band_chart(series("cs_mps"), "Critical speed (min/km, GAP)", pace_min, reverse=True), use_container_width=True)
        b.plotly_chart(band_chart(series("lt2_hr"), "LT2 heart rate", ref=series("garmin_lthr"), ref_name="Garmin LTHR"), use_container_width=True)
        a.plotly_chart(band_chart(series("speed_at_145"), "Pace at 145 bpm (efficiency)", pace_min, color=AQUA, reverse=True), use_container_width=True)
        b.plotly_chart(band_chart(series("cp_w"), "Critical power (W)", ref=series("garmin_ftp_w"), ref_name="Garmin FTP"), use_container_width=True)

        st.subheader("Personal zones")
        if not zones.empty:
            b = lambda v: "…" if v is None or pd.isna(v) or v == "" else (f"{v:.0f}" if isinstance(v, float) else v)
            z = zones.assign(pace=[f"{b(a)} → {b(c)}" for a, c in zip(zones["pace_slow"], zones["pace_fast"])],
                             hr=[f"{b(a)} → {b(c)}" for a, c in zip(zones["hr_lo"], zones["hr_hi"])])
            st.dataframe(z[["zone", "pace", "hr"]], hide_index=True, use_container_width=True)
            st.caption("Anchored to critical speed (pace) and mapped to HR through your own HR-speed relation from steady segments.")

        c1, c2 = st.columns(2)
        if not mm.empty:
            cutoff = (pd.Timestamp.today() - pd.Timedelta(days=90)).date().isoformat()
            year = (pd.Timestamp.today() - pd.Timedelta(days=365)).date().isoformat()
            cur = mm[mm.date > cutoff].groupby("duration_s")["gap_mps"].max().reset_index().assign(period="last 90 days")
            prev = mm[(mm.date > year) & (mm.date <= cutoff)].groupby("duration_s")["gap_mps"].max().reset_index().assign(period="previous 9 months")
            curve = pd.concat([cur, prev])
            curve["pace"] = 1000 / curve["gap_mps"] / 60
            fig = px.line(curve, x="duration_s", y="pace", color="period", log_x=True, markers=True, title="Best-effort curve (GAP pace)", color_discrete_sequence=[BLUE, "#9ec5f0"])
            fig.update_yaxes(autorange="reversed", title="min/km")
            fig.update_xaxes(title="duration (s)")
            fig.update_layout(height=340, margin=dict(l=10, r=10, t=40, b=10))
            c1.plotly_chart(fig, use_container_width=True)
        if not seg.empty:
            s60 = seg[(seg.date > (pd.Timestamp.today() - pd.Timedelta(days=60)).date().isoformat()) & (seg.grade.abs() < 0.04)]
            s60 = s60.assign(pace=1000 / s60["gap_mps"] / 60)
            fig = px.scatter(s60, x="pace", y="hr", title="HR vs pace, steady segments (60 d)", opacity=0.6, color_discrete_sequence=[BLUE])
            fig.update_xaxes(autorange="reversed", title="GAP pace (min/km)")
            fig.update_layout(height=340, margin=dict(l=10, r=10, t=40, b=10))
            c2.plotly_chart(fig, use_container_width=True)
        if not rf.empty:
            lr = rf.dropna(subset=["decoupling_pct"]).query("dec_dur_s >= 2700 and gap_cv < 0.10").sort_values("date")
            fig = px.scatter(lr, x="dec_hr", y="decoupling_pct", hover_data=["date", "name"], title="Long steady runs: decoupling vs average HR",
                             color=pd.to_datetime(lr["date"]).dt.year.astype(str), color_discrete_sequence=[BLUE, ORANGE, AQUA])
            fig.add_hline(y=5, line_dash="dot", line_color="#888")
            fig.update_layout(height=340, margin=dict(l=10, r=10, t=40, b=10), xaxis_title="avg HR", yaxis_title="Pa:HR decoupling %")
            st.plotly_chart(fig, use_container_width=True)
        st.subheader("HRV thresholds (DFA-α1)")
        if dw.empty:
            st.info("No beat-to-beat data yet. Enable 'Log HRV' on the watch (chest strap) and DFA-α1 thresholds appear here after a few runs.")
        else:
            recent = dw[dw.date > (pd.Timestamp.today() - pd.Timedelta(days=30)).date().isoformat()]
            fig = px.scatter(recent, x="hr", y="alpha1", opacity=0.25, title="DFA-α1 vs HR, last 30 days (2-min windows)", color_discrete_sequence=[BLUE])
            fig.add_hline(y=0.75, line_dash="dot", line_color=AQUA, annotation_text="HRVT1 (LT1) 0.75")
            fig.add_hline(y=0.50, line_dash="dot", line_color=ORANGE, annotation_text="HRVT2 (LT2) 0.50")
            for m, c in (("hrvt1_hr", AQUA), ("hrvt2_hr", ORANGE)):
                if val(m):
                    fig.add_vline(x=val(m), line_color=c)
            fig.update_layout(height=360, margin=dict(l=10, r=10, t=40, b=10), xaxis_title="HR", yaxis_title="α1")
            st.plotly_chart(fig, use_container_width=True)
            cols = st.columns(4)
            for i, (m, lab, f) in enumerate((("hrvt1_hr", "HRVT1 HR", "{:.0f}"), ("hrvt2_hr", "HRVT2 HR", "{:.0f}"))):
                if val(m):
                    cols[i].metric(lab, f.format(val(m)), help=last.loc[m, "method"])
            for i, (m, lab) in enumerate((("hrvt1_mps", "HRVT1 pace"), ("hrvt2_mps", "HRVT2 pace"))):
                if val(m):
                    cols[2 + i].metric(lab, f"{_pace(1000 / val(m))} /km", help=last.loc[m, "method"])
        with st.expander("All estimates (latest) and methods"):
            st.dataframe(last.reset_index()[["metric", "value", "lo", "hi", "n", "method"]], hide_index=True, use_container_width=True)

with tab_over:
    if wk.empty:
        st.info("No runs yet.")
    else:
        n = st.slider("Weeks shown", 8, max(9, len(wk)), min(26, len(wk)))
        w = wk.tail(n)
        fig = go.Figure(go.Bar(x=w["week"], y=w["run_km"], marker_color=BLUE, name="Run km",
                               hovertemplate="%{x}<br>%{y:.1f} km<extra></extra>"))
        fig.update_layout(title="Weekly running volume (km)", height=320, margin=dict(l=10, r=10, t=40, b=10))
        st.plotly_chart(fig, use_container_width=True)
        a, b = st.columns(2)
        a.plotly_chart(line(w, "week", "long_run_km", "Long run (km)", ORANGE), use_container_width=True)
        zcols = [f"z{z}_pct" for z in range(1, 6)]
        zl = w.melt(id_vars="week", value_vars=zcols, var_name="zone", value_name="pct")
        zl["zone"] = zl["zone"].str[1]
        fig = px.bar(zl, x="week", y="pct", color="zone", title="Time in HR zone (%)", color_discrete_sequence=ZONES)
        fig.update_layout(height=280, margin=dict(l=10, r=10, t=40, b=10), xaxis_title=None, yaxis_title=None, bargap=0.15)
        b.plotly_chart(fig, use_container_width=True)
        d = daily.dropna(subset=["acute_load"]).tail(n * 7)
        if not d.empty:
            fig = go.Figure()
            fig.add_scatter(x=d["date"], y=d["acute_load"], name="Acute (7d)", line=dict(color=ORANGE, width=2))
            fig.add_scatter(x=d["date"], y=d["chronic_load"], name="Chronic (28d)", line=dict(color=BLUE, width=2))
            fig.update_layout(title="Garmin training load", height=300, margin=dict(l=10, r=10, t=40, b=10), hovermode="x unified")
            st.plotly_chart(fig, use_container_width=True)
            st.plotly_chart(line(d, "date", "acwr", "Acute:chronic ratio", AQUA), use_container_width=True)

with tab_runs:
    r = runs.sort_values("start_local", ascending=False).copy()
    r["km"] = (r["distance_m"] / 1000).round(2)
    r["pace"] = r["avg_pace_s_per_km"].map(_pace)
    r["time"] = r["moving_s"].map(_hms)
    st.dataframe(r[["date", "name", "km", "time", "pace", "avg_hr", "max_hr", "avg_cadence_spm", "elev_gain_m", "training_load", "aerobic_te", "anaerobic_te", "te_label"]],
                 use_container_width=True, hide_index=True, height=520)
    if not r.empty:
        sc = r.dropna(subset=["avg_hr", "avg_pace_s_per_km"]).query("km > 3")
        sc = sc.assign(pace_min=sc["avg_pace_s_per_km"] / 60)
        fig = px.scatter(sc, x="pace_min", y="avg_hr", color=pd.to_datetime(sc["date"]).dt.year.astype(str), hover_data=["date", "name", "km"],
                         title="Pace vs average HR (runs > 3 km)", color_discrete_sequence=[BLUE, ORANGE, AQUA])
        fig.update_traces(marker=dict(size=8, line=dict(width=1, color="white")))
        fig.update_layout(xaxis_title="pace (min/km)", yaxis_title="avg HR", xaxis_autorange="reversed", height=380)
        st.plotly_chart(fig, use_container_width=True)

with tab_act:
    choices = acts.sort_values("start_local", ascending=False)
    if choices.empty:
        st.info("No activities.")
    else:
        labels = {row.activity_id: f"{row.date} · {row.name} · {(row.distance_m or 0)/1000:.1f} km" for row in choices.itertuples()}
        aid = st.selectbox("Activity", list(labels), format_func=labels.get)
        s, l = load_activity(int(aid))
        if s.empty:
            st.warning("No per-second data for this activity (no FIT file).")
        else:
            s["km"] = s["distance_m"] / 1000
            s["pace_min"] = (1000 / s["speed_mps"] / 60).where(s["speed_mps"] > 0.5)
            s["pace_min"] = s["pace_min"].rolling(15, min_periods=1, center=True).median()
            gps = s.dropna(subset=["lat", "lon"])
            if not gps.empty:
                fig = px.line_map(gps, lat="lat", lon="lon", zoom=12, height=380)
                fig.update_traces(line=dict(width=3, color=ORANGE))
                fig.update_layout(map_style="open-street-map", margin=dict(l=0, r=0, t=0, b=0))
                st.plotly_chart(fig, use_container_width=True)
            a, b = st.columns(2)
            fig = line(s, "km", "pace_min", "Pace (min/km, 15s median)", BLUE)
            fig.update_yaxes(autorange="reversed")
            a.plotly_chart(fig, use_container_width=True)
            b.plotly_chart(line(s, "km", "hr", "Heart rate", ORANGE), use_container_width=True)
            a.plotly_chart(line(s, "km", "altitude_m", "Elevation (m)", AQUA), use_container_width=True)
            b.plotly_chart(line(s, "km", "cadence_spm", "Cadence (spm)", MAGENTA), use_container_width=True)
            if s["power_w"].notna().any():
                a.plotly_chart(line(s, "km", "power_w", "Power (W)", YELLOW), use_container_width=True)
        if not l.empty:
            l = l.assign(km=(l["distance_m"] / 1000).round(2), pace=(1000 / l["avg_speed_mps"]).map(_pace), time=l["duration_s"].map(_hms))
            st.subheader("Laps")
            st.dataframe(l[["lap_index", "km", "time", "pace", "avg_hr", "max_hr", "avg_cadence_spm", "avg_power_w", "elev_gain_m", "intensity"]], hide_index=True, use_container_width=True)

with tab_rec:
    n = st.slider("Days shown", 14, max(15, len(daily)), min(120, max(15, len(daily))))
    d = daily.tail(n).copy()
    d["sleep_h"] = d["sleep_s"] / 3600
    a, b = st.columns(2)
    if d["hrv_last_night"].notna().any():
        fig = go.Figure()
        fig.add_scatter(x=d["date"], y=d["hrv_baseline_high"], line=dict(width=0), showlegend=False, hoverinfo="skip")
        fig.add_scatter(x=d["date"], y=d["hrv_baseline_low"], fill="tonexty", fillcolor="rgba(42,120,214,0.12)", line=dict(width=0), name="Baseline", hoverinfo="skip")
        fig.add_scatter(x=d["date"], y=d["hrv_last_night"], mode="markers", marker=dict(size=6, color=BLUE), name="Last night")
        fig.add_scatter(x=d["date"], y=d["hrv_weekly_avg"], line=dict(width=2, color=ORANGE), name="7-day avg")
        fig.update_layout(title="HRV (ms)", height=300, margin=dict(l=10, r=10, t=40, b=10), hovermode="x unified")
        a.plotly_chart(fig, use_container_width=True)
    b.plotly_chart(line(d, "date", "resting_hr", "Resting HR", ORANGE), use_container_width=True)
    stages = d.melt(id_vars="date", value_vars=["sleep_deep_s", "sleep_light_s", "sleep_rem_s", "sleep_awake_s"], var_name="stage", value_name="s")
    stages["hours"] = stages["s"] / 3600
    stages["stage"] = stages["stage"].str.replace("sleep_", "").str.replace("_s", "")
    fig = px.bar(stages, x="date", y="hours", color="stage", title="Sleep stages (h)", color_discrete_sequence=[BLUE, "#9ec5f0", AQUA, YELLOW])
    fig.update_layout(height=300, margin=dict(l=10, r=10, t=40, b=10), xaxis_title=None, bargap=0.1)
    a.plotly_chart(fig, use_container_width=True)
    b.plotly_chart(line(d, "date", "sleep_score", "Sleep score", AQUA), use_container_width=True)
    a.plotly_chart(line(d, "date", "readiness_score", "Training readiness", BLUE), use_container_width=True)
    b.plotly_chart(line(d, "date", "bb_high", "Body battery (daily high)", YELLOW), use_container_width=True)

with tab_fit:
    a, b = st.columns(2)
    v = daily.dropna(subset=["vo2max_run"])
    if not v.empty:
        a.plotly_chart(line(v, "date", "vo2max_run", "VO2max (running)", BLUE), use_container_width=True)
    preds = metrics[metrics.metric.str.startswith("race_pred")]
    if not preds.empty:
        m = preds[preds.metric == "race_pred_marathon_s"].assign(h=lambda x: x["value"] / 3600)
        fig = line(m, "date", "h", "Garmin marathon prediction (hours)", ORANGE)
        b.plotly_chart(fig, use_container_width=True)
    for i, (metric, title, color) in enumerate([("endurance_score", "Endurance score", AQUA), ("hill_score", "Hill score", MAGENTA), ("lt_hr", "Lactate threshold HR", ORANGE)]):
        mm = metrics[metrics.metric == metric]
        if not mm.empty:
            (a if i % 2 == 0 else b).plotly_chart(line(mm, "date", "value", title, color), use_container_width=True)
    lt = metrics[metrics.metric == "lt_speed_mps"]
    if not lt.empty:
        lt = lt.assign(pace_min=1000 / lt["value"] / 60)
        fig = line(lt, "date", "pace_min", "Lactate threshold pace (min/km)", BLUE)
        fig.update_yaxes(autorange="reversed")
        b.plotly_chart(fig, use_container_width=True)
    if preds.empty and v.empty:
        st.info("No fitness metrics synced yet.")

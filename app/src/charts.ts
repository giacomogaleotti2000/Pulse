import * as echarts from "echarts";

export const C = {
  cyan: "#38e8ff",
  violet: "#8b7cff",
  amber: "#ffb547",
  coral: "#ff7a59",
  green: "#4ade80",
  red: "#ff5d73",
  text: "#e8f0ff",
  text2: "#9fb0cc",
  text3: "#64748f",
  grid: "rgba(120,200,255,0.07)",
  axis: "rgba(120,200,255,0.18)",
};
export const ZONE_COLORS = ["#4b6fa8", C.cyan, C.green, C.amber, C.coral];

echarts.registerTheme("pulse", {
  backgroundColor: "transparent",
  textStyle: { fontFamily: "Space Grotesk, system-ui", color: C.text2 },
  color: [C.cyan, C.violet, C.amber, C.green, C.coral],
  grid: { left: 48, right: 18, top: 28, bottom: 36 },
  categoryAxis: { axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false }, axisLabel: { color: C.text3 }, splitLine: { show: false } },
  valueAxis: { axisLine: { show: false }, axisLabel: { color: C.text3 }, splitLine: { lineStyle: { color: C.grid } } },
  timeAxis: { axisLine: { lineStyle: { color: C.axis } }, axisLabel: { color: C.text3 }, splitLine: { show: false } },
  logAxis: { axisLabel: { color: C.text3 }, splitLine: { lineStyle: { color: C.grid } } },
  legend: { textStyle: { color: C.text2 }, icon: "roundRect", itemWidth: 12, itemHeight: 4 },
  tooltip: {
    backgroundColor: "rgba(11,17,32,0.95)",
    borderColor: "rgba(56,232,255,0.35)",
    textStyle: { color: C.text, fontFamily: "JetBrains Mono, monospace", fontSize: 12 },
    axisPointer: { lineStyle: { color: "rgba(56,232,255,0.5)" }, crossStyle: { color: "rgba(56,232,255,0.5)" } },
  },
});

const live: echarts.ECharts[] = [];

export function chart(el: HTMLElement | null, option: echarts.EChartsCoreOption): echarts.ECharts | null {
  if (!el) return null;
  const c = echarts.init(el, "pulse", { renderer: "canvas" });
  // keep helper series (confidence/variability bands) out of legends
  const o: any = option;
  if (o.legend && !Array.isArray(o.legend) && !o.legend.data && Array.isArray(o.series)) {
    o.legend = { ...o.legend, data: o.series.map((x: any) => x.name).filter((n: any) => n && !String(n).startsWith("sd_") && !String(n).startsWith("band")) };
  }
  c.setOption({ animationDuration: 700, animationEasing: "cubicOut", ...option });
  live.push(c);
  return c;
}

export function disposeAll() {
  while (live.length) live.pop()!.dispose();
}

window.addEventListener("resize", () => live.forEach((c) => c.resize()));

/** Glowing line series with optional soft area. */
export function glowLine(name: string, data: any[], color: string, area = false, extra: any = {}) {
  return {
    name, type: "line", data, showSymbol: false, smooth: 0.25,
    lineStyle: { width: 2, color, shadowColor: color, shadowBlur: 10 },
    itemStyle: { color },
    areaStyle: area ? { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: color + "55" }, { offset: 1, color: color + "00" }]) } : undefined,
    ...extra,
  };
}

/** Confidence band as two stacked invisible-bottom series. */
export function band(name: string, lo: any[], hi: any[], color: string) {
  return [
    { name: name + "_lo", type: "line", data: lo, stack: name, symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false } },
    {
      name, type: "line", stack: name, symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false },
      data: hi.map((h, i) => [h[0], h[1] == null || lo[i][1] == null ? null : h[1] - lo[i][1]]),
      areaStyle: { color: color + "26" },
    },
  ];
}

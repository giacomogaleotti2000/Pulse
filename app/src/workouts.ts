// Workout types recognised by the engine (engine/sessions.py): labels, colours, and helpers shared by
// the Calendar, Activities and Activity pages.
import { getLang } from "./i18n";

export interface WType { en: string; it: string; short: string; color: string; quality: boolean }

export const WTYPES: Record<string, WType> = {
  race: { en: "Race", it: "Gara", short: "RACE", color: "#ff5d73", quality: true },
  test: { en: "Test", it: "Test", short: "TEST", color: "#ff5d73", quality: true },
  vo2_intervals: { en: "VO2max intervals", it: "Ripetute VO2max", short: "VO2", color: "#ff7a59", quality: true },
  short_intervals: { en: "Short reps / speed", it: "Ripetute brevi", short: "SPD", color: "#ff8fb1", quality: true },
  threshold_intervals: { en: "Threshold intervals", it: "Ripetute alla soglia", short: "THR", color: "#ffb547", quality: true },
  tempo: { en: "Tempo (continuous threshold)", it: "Tempo run (soglia continua)", short: "TMP", color: "#ffb547", quality: true },
  hills: { en: "Hill repeats", it: "Ripetute in salita", short: "HILL", color: "#d08cff", quality: true },
  fartlek: { en: "Fartlek", it: "Fartlek", short: "FRT", color: "#c4a0ff", quality: true },
  steady: { en: "Steady / marathon pace", it: "Medio / ritmo maratona", short: "STD", color: "#4ade80", quality: true },
  progression: { en: "Progression run", it: "Progressivo", short: "PRG", color: "#7be3a6", quality: true },
  long_pace: { en: "Long run with pace work", it: "Lungo con ritmo gara", short: "LNG+", color: "#8b7cff", quality: true },
  long_progressive: { en: "Progressive long run", it: "Lungo progressivo", short: "LNG↗", color: "#8b7cff", quality: true },
  long: { en: "Long run", it: "Lungo lento", short: "LNG", color: "#6b8cff", quality: false },
  easy_strides: { en: "Easy + strides", it: "Facile + allunghi", short: "E+S", color: "#38e8ff", quality: false },
  easy: { en: "Easy", it: "Facile", short: "EASY", color: "#38e8ff", quality: false },
  recovery: { en: "Recovery", it: "Rigenerativo", short: "REC", color: "#4b6fa8", quality: false },
  unknown: { en: "Unclassified", it: "Non classificato", short: "?", color: "#64748f", quality: false },
};
export const WTYPE_ORDER = Object.keys(WTYPES);

export const wLabel = (k?: string | null) => (k && WTYPES[k] ? WTYPES[k][getLang()] : "");
export const wColor = (k?: string | null) => (k && WTYPES[k] ? WTYPES[k].color : "#64748f");

/** Chip for a workout type; low-confidence guesses are shown with a dashed border and a "?". */
export function wChip(k?: string | null, conf?: number | null, manual = false) {
  if (!k) return "";
  const c = wColor(k);
  const unsure = !manual && conf != null && conf < 0.6;
  return `<span class="wchip${unsure ? " unsure" : ""}" style="--wc:${c}" title="${wLabel(k)}${conf != null ? ` · ${Math.round(conf * 100)}%` : ""}">${wLabel(k)}${unsure ? " ?" : ""}</span>`;
}

const NON_RUN: Record<string, [string, string]> = {
  strength_training: ["Strength", "Forza"], lap_swimming: ["Swim", "Nuoto"], open_water_swimming: ["Open water", "Acque libere"],
  cycling: ["Ride", "Bici"], road_biking: ["Ride", "Bici"], indoor_cycling: ["Indoor ride", "Bici indoor"], walking: ["Walk", "Camminata"],
  hiking: ["Hike", "Escursione"], yoga: ["Yoga", "Yoga"], cardio: ["Cardio", "Cardio"], hiit: ["HIIT", "HIIT"],
};
export const isRun = (type?: string | null) => (type ?? "").includes("run");
export function sportLabel(type?: string | null) {
  const v = NON_RUN[type ?? ""];
  return v ? v[getLang() === "it" ? 1 : 0] : (type ?? "").replace(/_/g, " ");
}

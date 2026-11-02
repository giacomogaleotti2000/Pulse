// Data access: Tauri IPC inside the app, HTTP fallback (`pulse --serve`) in a plain browser.

type Args = Record<string, string | number>;

const inTauri = () => "__TAURI_INTERNALS__" in window;

export async function call<T = any>(cmd: string, args: Args = {}): Promise<T> {
  if (inTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  }
  const qs = new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]));
  const r = await fetch(`http://localhost:1421/${cmd}?${qs}`);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function onEvent(name: string, cb: (payload: any) => void) {
  if (!inTauri()) return;
  const { listen } = await import("@tauri-apps/api/event");
  await listen(name, (e) => cb(e.payload));
}

export const canSync = inTauri;

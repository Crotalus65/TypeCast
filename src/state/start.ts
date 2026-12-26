import { listen } from "@tauri-apps/api/event";
import { ipc, type ScanProgress, type SyncStatus } from "../lib/ipc";
import { watchedRoots } from "../lib/folders";
import { toast } from "../design/primitives/Toast";
import { applyScale, readPrefs, useFontStore } from "./fontStore";
import { convertCollections, exchangeTags, followNames, loadTags } from "./tags";

let started = false;
/** Resolves when there is something to show. Reading the fonts goes on. */
export async function start() {
  if (started) return;
  started = true;
  const store = useFontStore;
  readPrefs(await ipc.getPrefs().catch(() => null));
  void applyScale();
  await listen<ScanProgress>("scan:progress", (e) => store.setState({ progress: e.payload }));
  await listen<SyncStatus>("sync:status", (e) => store.getState().setSync(e.payload));
  // Copying a folder of fonts is one change, however many files it has.
  let quiet: ReturnType<typeof setTimeout> | undefined;
  await listen("fonts:changed", () => {
    clearTimeout(quiet);
    quiet = setTimeout(function refresh() {
      if (store.getState().scanning) quiet = setTimeout(refresh, 400);
      else void store.getState().rescan();
    }, 1000);
  });
  try {
    const [folders, status, notes, autostart] = await Promise.all([
      ipc.getFolders(),
      ipc.syncStatus(),
      ipc.getNotes(),
      ipc.getAutostart(),
    ]);
    store.setState({ watched: watchedRoots(folders), notes, autostart });
    store.getState().setSync(status);
  } catch (e) {
    toast.error("Couldn't read TypeCast's settings.", String(e));
  }
  await loadTags();
  void store
    .getState()
    .rescan()
    .then(convertCollections)
    .then(followNames)
    .then(() => exchangeTags());
  window.setInterval(() => void exchangeTags(), 30000);
  window.addEventListener("focus", () => void exchangeTags());
}

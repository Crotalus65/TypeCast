import { FolderPlus, Power, SearchX, Type } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AskDialog } from "./components/AskDialog";
import { DetailPanel } from "./components/DetailPanel";
import { FontGrid } from "./components/FontGrid";
import { FontList } from "./components/FontList";
import { ProofDialog } from "./components/ProofDialog";
import { SampleDialog } from "./components/SampleDialog";
import { SelectionBar } from "./components/SelectionBar";
import { Settings } from "./components/Settings";
import { Sidebar } from "./components/Sidebar";
import { TagDialog } from "./components/Tags";
import { TopBar } from "./components/TopBar";
import { ViewHead } from "./components/ViewHead";
import { ContextMenuHost, openMenuAt } from "./design/primitives/ContextMenu";
import { toast, Toaster } from "./design/primitives/Toast";
import { ipc } from "./lib/ipc";
import { familyMenu } from "./lib/menus";
import { number, plural } from "./lib/text";
import { stepIndex, wheelPixels, wheelStep } from "./lib/wheelZoom";
import { deleteFiles, printCurrent, selected } from "./state/actions";
import { DEFAULT_SIZE, isNarrowed, openedFamily, SIZES, useFontStore, viewOf } from "./state/fontStore";
import { start } from "./state/start";

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

function Starting() {
  const { done, total } = useFontStore((s) => s.progress);
  return (
    <div className="empty" role="status">
      <progress value={total ? done : undefined} max={total || undefined} />
      <p className="tabular">
        {total ? `Reading ${number(done)} of ${number(total)} font files…` : "Finding your fonts…"}
      </p>
    </div>
  );
}

/** A tag or a search also looks inside one folder only. Say where it does have fonts. */
function NoMatch() {
  const s = useFontStore();
  const elsewhere = useMemo(
    () => (s.nav.kind === "library" ? 0 : viewOf({ ...s, nav: { kind: "library" } }).families.length),
    [s.nav, s.fonts, s.search, s.filters, s.characterPaths, s.tagFilter, s.tagWorkspace, s.notes],
  );
  return (
    <Empty icon={<SearchX size={40} strokeWidth={1.25} />} title={elsewhere ? "No match here" : "No fonts match"}>
      {elsewhere ? (
        <button className="btn" onClick={() => s.setNav({ kind: "library" })}>
          Show {plural(elsewhere, "match", "matches")} in all fonts
        </button>
      ) : (
        "Try other words, or choose “Show all” above."
      )}
    </Empty>
  );
}

function List() {
  const phase = useFontStore((s) => s.phase);
  const nav = useFontStore((s) => s.nav.kind);
  const narrowed = useFontStore(isNarrowed);
  const viewMode = useFontStore((s) => s.viewMode);
  const { families } = useFontStore(viewOf);
  if (phase === "starting") return <Starting />;
  if (phase === "error")
    return (
      <Empty icon={<SearchX size={40} strokeWidth={1.25} />} title="TypeCast couldn't read your fonts">
        <button className="btn" onClick={() => void useFontStore.getState().rescan()}>
          Try again
        </button>
      </Empty>
    );
  if (!families.length) {
    if (narrowed) return <NoMatch />;
    if (nav === "on")
      return (
        <Empty icon={<Power size={40} strokeWidth={1.25} />} title="None of your fonts are on">
          Turn one on with its switch, and it shows up here.
        </Empty>
      );
    return (
      <Empty icon={<Type size={40} strokeWidth={1.25} />} title="No fonts in this folder">
        Fonts you put here show up by themselves.
      </Empty>
    );
  }
  return viewMode === "grid" ? <FontGrid families={families} /> : <FontList families={families} />;
}

/** For a new PC: without a folder, there is little to look at. */
function Welcome() {
  const show = useFontStore((s) => s.phase === "ready" && !s.watched.length && s.nav.kind === "library");
  const synced = useFontStore((s) => !!s.syncStatus.path);
  if (!show) return null;
  return (
    <div className="status-line notice welcome">
      <span>
        {synced
          ? "Add the folder where you keep your fonts, to see and try the ones that aren't on."
          : "Add the folder where you keep your fonts. Then turn on the ones you want with their switch."}
      </span>
      <button className="btn btn-primary" onClick={() => void useFontStore.getState().addFolder()}>
        <FolderPlus size={16} />
        Add folder…
      </button>
    </div>
  );
}

const inWindow = () => !!document.querySelector("dialog[open]");

/** The wheel changes the preview size, or that of the character table. */
function useZoom() {
  useEffect(() => {
    const wheel = { acc: 0, at: 0 };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (inWindow()) return;
      const step = wheelStep(wheel, wheelPixels(e.deltaY, e.deltaMode), e.timeStamp);
      if (!step) return;
      const { glyphSize, sizeIndex, setLook } = useFontStore.getState();
      if (e.target instanceof Element && e.target.closest(".glyphs")) setLook({ glyphSize: glyphSize + step * 4 });
      else setLook({ sizeIndex: stepIndex(sizeIndex, step, SIZES.length) });
    };
    const options = { passive: false, capture: true };
    window.addEventListener("wheel", onWheel, options);
    return () => window.removeEventListener("wheel", onWheel, options);
  }, []);
}

/** The browser's own menu offers Back and Reload. It is only of use in text. */
function onMenu(e: MouseEvent) {
  const inText = (e.target as HTMLElement).closest("input,textarea") || getSelection()?.toString();
  if (!inText) e.preventDefault();
}

/** A reload would lose your selection. Look for new fonts instead. */
function onReload(e: KeyboardEvent) {
  if (e.key !== "F5" && !(e.ctrlKey && e.key.toLowerCase() === "r")) return;
  e.preventDefault();
  e.stopPropagation();
  const { scanning, rescan } = useFontStore.getState();
  if (!scanning && !e.repeat) void rescan();
}

function onKey(e: KeyboardEvent) {
  if (inWindow() || e.defaultPrevented) return;
  const s = useFontStore.getState();
  const el = e.target as HTMLElement;
  const typing = el.matches?.("input:not([type=range]),textarea,select");
  const key = e.key.toLowerCase();
  const does = (action: () => void) => {
    e.preventDefault();
    action();
  };
  if (e.ctrlKey && !e.altKey) {
    if (key === "p") return does(printCurrent);
    if (key === "f") return does(() => document.getElementById("global-search")?.focus());
    const step = key === "0" ? 0 : ["+", "="].includes(key) ? 1 : ["-", "_"].includes(key) ? -1 : null;
    if (step !== null)
      return does(() => s.setLook({ sizeIndex: step ? stepIndex(s.sizeIndex, step, SIZES.length) : DEFAULT_SIZE }));
    if (key === "a" && !typing && s.nav.kind !== "settings") return does(s.tickView);
    return;
  }
  if (typing || e.altKey || s.nav.kind === "settings") return;
  if (key === "/") return does(() => document.getElementById("global-search")?.focus());
  if (key === "escape" && s.opened) return does(() => s.open(null));
  if (key === "delete") {
    const family = openedFamily(s);
    if (s.selection.size) return does(() => void selected.delete());
    if (family) return does(() => void deleteFiles(family.faces));
    return;
  }
  // The rest is for the list. Buttons and sliders keep their own keys.
  if (el.closest("button,input,.detail,.sidebar,.topbar,.picked")) return;
  const { families, byName } = viewOf(s);
  const at = families.findIndex((f) => f.name === s.opened);
  const moves: Record<string, number> = {
    arrowdown: at + 1,
    arrowright: at + 1,
    arrowup: Math.max(at - 1, 0),
    arrowleft: Math.max(at - 1, 0),
    home: 0,
    end: families.length - 1,
  };
  if (key in moves) {
    const next = families[Math.min(moves[key], families.length - 1)];
    return next && does(() => s.open(next.name));
  }
  const focused = el.closest<HTMLElement>("[data-family]")?.dataset.family;
  const current = byName.get(focused ?? s.opened ?? "");
  if (key === " " && current) return does(() => s.tick(current.name));
  if ((key === "contextmenu" || (key === "f10" && e.shiftKey)) && current) {
    const card = document.querySelector(`[data-family="${CSS.escape(current.name)}"]`)?.getBoundingClientRect();
    does(() => openMenuAt((card?.left ?? 300) + 60, (card?.top ?? 200) + 30, familyMenu(current)));
  }
}

export default function App() {
  const inSettings = useFontStore((s) => s.nav.kind === "settings");
  useZoom();
  useEffect(() => {
    // The window is hidden until now. It has to appear whatever goes wrong.
    void start()
      .catch((e) => toast.error("TypeCast couldn't load everything.", String(e)))
      .then(async () => {
        if (!(await ipc.startsHidden().catch(() => false))) void getCurrentWindow().show();
      });
    // Windows inside the app keep other keys to themselves, so catch this first.
    window.addEventListener("keydown", onReload, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onMenu);
    return () => {
      window.removeEventListener("keydown", onReload, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", onMenu);
    };
  }, []);
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        {inSettings ? (
          <Settings />
        ) : (
          <>
            <TopBar />
            <ViewHead />
            <Welcome />
            <div className="content">
              <List />
            </div>
          </>
        )}
        <div className="dock">
          <Toaster />
          {!inSettings && <SelectionBar />}
        </div>
      </main>
      {!inSettings && <DetailPanel />}
      <ProofDialog />
      <SampleDialog />
      <TagDialog />
      <AskDialog />
      <ContextMenuHost />
    </div>
  );
}

import { BrushCleaning, ChevronDown, Library, Plus, Power, RefreshCw, Settings } from "lucide-react";
import type { PointerEvent, ReactNode } from "react";
import { cleaner } from "../clean/api";
import { toast } from "../design/primitives/Toast";
import { number } from "../lib/text";
import { familiesOf } from "../lib/library";
import { familiesOn, SIDEBAR, treesOf, useFontStore, type Nav } from "../state/fontStore";
import { FolderTree } from "./FolderTree";
import { TagsPanel, TagTools } from "./Tags";

function NavRow({ nav, icon, label, count }: { nav: Nav; icon: ReactNode; label: string; count?: number }) {
  const current = useFontStore((s) => s.nav.kind === nav.kind);
  return (
    <button
      className={`nav-row${current ? " nav-active" : ""}`}
      aria-current={current ? "page" : undefined}
      onClick={() => useFontStore.getState().setNav(nav)}
    >
      {icon}
      <span className="nav-label">{label}</span>
      {count !== undefined && <span className="nav-count tabular">{number(count)}</span>}
    </button>
  );
}

function Section({
  id,
  label,
  tools,
  children,
}: {
  id: string;
  label: string;
  tools: ReactNode;
  children: ReactNode;
}) {
  const closed = useFontStore((s) => s.collapsedSections.includes(id));
  return (
    <section className="nav-section">
      <div className="nav-heading">
        <button aria-expanded={!closed} onClick={() => useFontStore.getState().toggleSection(id)}>
          <ChevronDown size={12} strokeWidth={2} />
          {label}
        </button>
        <span className="spacer" />
        {tools}
      </div>
      {!closed && children}
    </section>
  );
}

export function Sidebar() {
  const width = useFontStore((s) => s.sidebarWidth);
  const total = useFontStore((s) => familiesOf(s.fonts).size);
  const on = useFontStore((s) => familiesOn(s).size);
  const { synced, own } = useFontStore(treesOf);
  const scanning = useFontStore((s) => s.scanning);
  const { rescan, addFolder, setLook } = useFontStore.getState();

  function resize(e: PointerEvent<HTMLDivElement>) {
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const left = bar.parentElement!.getBoundingClientRect().left;
    const move = (ev: globalThis.PointerEvent) => setLook({ sidebarWidth: ev.clientX - left });
    bar.addEventListener("pointermove", move);
    bar.addEventListener("lostpointercapture", () => bar.removeEventListener("pointermove", move), { once: true });
  }

  return (
    <aside className="sidebar" style={{ width }}>
      <NavRow nav={{ kind: "library" }} icon={<Library size={16} strokeWidth={1.5} />} label="All fonts" count={total} />
      <NavRow nav={{ kind: "on" }} icon={<Power size={16} strokeWidth={1.5} />} label="Active" count={on} />
      <div className="sidebar-scroll">
        <Section
          id="folders"
          label="Folders"
          tools={
            <>
              <button
                className="nav-tool"
                aria-label="Read all fonts again"
                title="Read all fonts again"
                disabled={scanning}
                onClick={() => void rescan(true)}
              >
                <RefreshCw size={14} />
              </button>
              <button className="nav-tool" aria-label="Add a folder" title="Add a folder" onClick={() => void addFolder()}>
                <Plus size={16} />
              </button>
            </>
          }
        >
          {synced.roots.map((node) => (
            <FolderTree key={node.key} node={node} synced />
          ))}
          {own.roots.map((node) => (
            <FolderTree key={node.key} node={node} />
          ))}
          {!own.roots.length && (
            <button className="nav-hint" onClick={() => void addFolder()}>
              Add a folder
            </button>
          )}
        </Section>
        <Section id="tags" label="Tags" tools={<TagTools />}>
          <TagsPanel />
        </Section>
      </div>
      <button
        className="nav-row"
        title="Find broken, doubled and clashing fonts, in a window of its own"
        onClick={() => void cleaner.open().catch((e) => toast.error("Couldn’t open the cleaner.", String(e)))}
      >
        <BrushCleaning size={16} strokeWidth={1.5} />
        <span className="nav-label">Clean fonts…</span>
      </button>
      <NavRow nav={{ kind: "settings" }} icon={<Settings size={16} strokeWidth={1.5} />} label="Settings" />
      <div
        className="edge edge-right"
        role="separator"
        aria-orientation="vertical"
        aria-label="Sidebar width"
        onPointerDown={resize}
        onDoubleClick={() => setLook({ sidebarWidth: SIDEBAR.start })}
      />
    </aside>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { create } from "zustand";

export type MenuItem =
  | { kind: "separator" }
  | { kind: "heading"; label: string }
  | {
      kind?: undefined;
      label: string;
      icon?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      action: () => void;
    };
interface Menu {
  x: number;
  y: number;
  items: MenuItem[];
}

const useMenu = create<{ menu: Menu | null }>(() => ({ menu: null }));
const close = () => useMenu.setState({ menu: null });

export function openMenuAt(x: number, y: number, items: MenuItem[]) {
  useMenu.setState({ menu: { x, y, items } });
}
export function openMenu(e: MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  openMenuAt(e.clientX, e.clientY, items);
}
/** Below a button, as a drop-down. */
export function openMenuBelow(button: HTMLElement, items: MenuItem[]) {
  const r = button.getBoundingClientRect();
  openMenuAt(r.left, r.bottom + 4, items);
}

function Panel({ x, y, items }: Menu) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x, y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const height = Math.min(el.scrollHeight, window.innerHeight - 16);
    setAt({
      x: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
  }, [x, y, items]);
  useEffect(() => {
    const el = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    const enabled = () => [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    enabled()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        close();
        before?.focus();
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const all = enabled();
      const now = all.indexOf(document.activeElement as HTMLButtonElement);
      const next = { Home: 0, End: all.length - 1, ArrowDown: now + 1, ArrowUp: now - 1 }[e.key]!;
      all[(next + all.length) % all.length]?.focus();
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [items]);
  return (
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      style={{ left: at.x, top: at.y, maxHeight: `calc(100vh - ${Math.round(at.y) + 8}px)` }}
    >
      {items.map((item, i) =>
        item.kind === "separator" ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : item.kind === "heading" ? (
          <div key={i} className="menu-heading">
            {item.label}
          </div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`menu-item${item.danger ? " menu-danger" : ""}`}
            disabled={item.disabled}
            onClick={() => {
              close();
              item.action();
            }}
          >
            <span className="menu-icon">{item.icon}</span>
            <span className="menu-label">{item.label}</span>
          </button>
        ),
      )}
    </div>
  );
}

export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  useEffect(() => {
    if (!menu) return;
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  if (!menu) return null;
  return (
    <>
      <div
        className="menu-backdrop"
        onPointerDown={close}
        onContextMenu={(e) => {
          e.preventDefault();
          close();
        }}
      />
      <Panel {...menu} />
    </>
  );
}

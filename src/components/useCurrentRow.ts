import type { Virtualizer } from "@tanstack/react-virtual";
import { useEffect, type RefObject } from "react";
import type { Family } from "../lib/library";
import { useFontStore } from "../state/fontStore";

/**
 * The arrow keys open one font after another. Keep that font in sight, and
 * the keyboard on it, so that Space and Delete act on what you're looking at.
 */
export function useCurrentRow(
  rows: Virtualizer<HTMLDivElement, Element>,
  scroller: RefObject<HTMLDivElement | null>,
  families: Family[],
) {
  const opened = useFontStore((s) => s.opened);
  useEffect(() => {
    const at = families.findIndex((f) => f.name === opened);
    if (!opened || at === -1) return;
    rows.scrollToIndex(at, { align: "auto" });
    let frame = 0;
    let tries = 0;
    const focus = () => {
      const now = document.activeElement;
      // Someone is typing, or is in the details.
      if (now && now !== document.body && !now.closest("[data-family]")) return;
      const row = scroller.current?.querySelector<HTMLElement>(`[data-family="${CSS.escape(opened)}"]`);
      if (row) row.focus({ preventScroll: true });
      else if (tries++ < 12) frame = requestAnimationFrame(focus);
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [opened]);
}

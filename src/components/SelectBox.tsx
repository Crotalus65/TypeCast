import { Check, Minus } from "lucide-react";
import { isPicked } from "../lib/selection";
import type { Family } from "../lib/library";
import { useFontStore, viewOf } from "../state/fontStore";

/**
 * The only thing that selects a font. Its target is larger than the box, so
 * that a near miss doesn't open the details instead. `alone` is for a font
 * outside the list, where there is no range to select.
 */
export function SelectBox({ family, alone = false }: { family: Family; alone?: boolean }) {
  const checked = useFontStore((s) => isPicked(s.selection, family));
  const label = `Select ${family.name}`;
  return (
    <span
      className="select-target"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={`${label} (${alone ? "Space" : "Shift+click for a range"})`}
      onClick={(e) => {
        e.stopPropagation();
        const s = useFontStore.getState();
        if (alone) s.toggle(family);
        else s.tick(family.name, e.shiftKey);
      }}
      // Keep Shift+click from marking text.
      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
    >
      <span className={`select-box${checked ? " select-box-on" : ""}`}>
        <Check size={12} strokeWidth={2.75} />
      </span>
    </span>
  );
}

export function SelectAllBox() {
  const total = useFontStore((s) => viewOf(s).families.length);
  const count = useFontStore((s) =>
    s.selection.size ? viewOf(s).families.filter((f) => isPicked(s.selection, f)).length : 0,
  );
  const all = total > 0 && count === total;
  const label = all ? "Deselect all in this list" : `Select all ${total} in this list`;
  return (
    <button
      type="button"
      className="select-target"
      role="checkbox"
      aria-checked={all ? true : count ? "mixed" : false}
      aria-label={label}
      title={`${label} (Ctrl+A)`}
      disabled={!total}
      onClick={() => useFontStore.getState().tickView()}
    >
      <span className={`select-box${count ? " select-box-on" : ""}`}>
        {count && !all ? <Minus size={12} strokeWidth={2.75} /> : <Check size={12} strokeWidth={2.75} />}
      </span>
    </button>
  );
}

import { AlertTriangle, Ellipsis, Pilcrow, Power, PowerOff, Printer, Tag } from "lucide-react";
import { useMemo } from "react";
import { openMenuBelow } from "../design/primitives/ContextMenu";
import { filesToTurnOff, filesToTurnOn } from "../lib/library";
import { moreForSelection } from "../lib/menus";
import { split, whereabouts } from "../lib/selection";
import { number, plural } from "../lib/text";
import { selected } from "../state/actions";
import { useFontStore, viewOf } from "../state/fontStore";
import { showPicked } from "../state/sample";

/**
 * One bar for one selection. It stays while you move between folders, and
 * says so when it holds fonts that are not in front of you.
 */
export function SelectionBar() {
  const selection = useFontStore((s) => s.selection);
  const view = useFontStore(viewOf);
  const inSelected = useFontStore((s) => s.nav.kind === "selected");
  const { away, awayNames } = useMemo(() => split(selection, view.byName), [selection, view]);
  const can = useMemo(() => {
    const faces = [...selection.values()].flat();
    const off = filesToTurnOff(faces);
    return { on: filesToTurnOn(faces).length > 0, off: off.fonts.length + off.here.length > 0 };
  }, [selection]);
  if (!selection.size) return null;
  const { untick, showSelected } = useFontStore.getState();
  const n = awayNames.length;
  return (
    <section className={`picked${n ? " picked-warn" : ""}`} aria-label="Selected fonts">
      {n > 0 && (
        <div className="picked-away" role="status">
          <AlertTriangle size={16} />
          <span>
            {n === selection.size
              ? n === 1
                ? "This font isn't"
                : `None of these ${number(n)} are`
              : `${plural(n, "of these", "of these")} ${n === 1 ? "isn't" : "aren't"}`}{" "}
            in the list above: {whereabouts(awayNames, away)}.
          </span>
          <button className="btn" onClick={() => untick(away)}>
            {n === 1 ? "Deselect it" : `Deselect those ${number(n)}`}
          </button>
        </div>
      )}
      <div className="picked-row" role="toolbar" aria-label="Selected fonts">
        <strong className="tabular" aria-live="polite">
          {plural(selection.size, "font")} selected
        </strong>
        {can.on && (
          <button className="btn btn-primary" onClick={() => void selected.turnOn()}>
            <Power size={16} />
            Turn on
          </button>
        )}
        {can.off && (
          <button className="btn" onClick={() => void selected.turnOff()}>
            <PowerOff size={16} />
            Turn off
          </button>
        )}
        <button className="btn" onClick={() => void selected.tag()}>
          <Tag size={16} />
          Tag
        </button>
        <button className="btn" title="See a paragraph in each selected font" onClick={() => showPicked()}>
          <Pilcrow size={16} />
          Sample
        </button>
        <button className="btn" title="Print the selected fonts (Ctrl+P)" onClick={() => void selected.print()}>
          <Printer size={16} />
          Print
        </button>
        <button
          className="btn btn-icon"
          aria-label="More"
          title="More"
          aria-haspopup="menu"
          onClick={(e) => openMenuBelow(e.currentTarget, moreForSelection())}
        >
          <Ellipsis size={16} />
        </button>
        <span className="spacer" />
        {!inSelected && (
          <button className="btn btn-plain" onClick={showSelected}>
            Show selected
          </button>
        )}
        <button className="btn btn-plain" onClick={selected.clear}>
          Clear
        </button>
      </div>
    </section>
  );
}

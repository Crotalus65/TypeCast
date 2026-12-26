import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useRef } from "react";
import { openMenu } from "../design/primitives/ContextMenu";
import type { Family } from "../lib/library";
import { familyMenu } from "../lib/menus";
import { isPicked } from "../lib/selection";
import { bytes, number } from "../lib/text";
import { useFontStore } from "../state/fontStore";
import { ClashIcon, FormatBadge, OnSwitch } from "./FamilyCard";
import { SampleButton } from "./SampleButton";
import { SelectBox } from "./SelectBox";
import { TagDots } from "./Tags";
import { useCurrentRow } from "./useCurrentRow";

const HEIGHT = 40;

const Row = memo(function Row({ family }: { family: Family }) {
  const picked = useFontStore((s) => isPicked(s.selection, family));
  const opened = useFontStore((s) => s.opened === family.name);
  return (
    <div
      className={`list-row${picked ? " is-picked" : ""}${opened ? " is-open" : ""}`}
      data-family={family.name}
      tabIndex={0}
      aria-label={family.name}
      onClick={(e) => {
        const s = useFontStore.getState();
        if (e.ctrlKey || e.metaKey || e.shiftKey) s.tick(family.name, e.shiftKey);
        else s.open(family.name);
      }}
      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || e.key !== "Enter") return;
        e.preventDefault();
        useFontStore.getState().open(family.name);
      }}
      onContextMenu={(e) => openMenu(e, familyMenu(family))}
    >
      <SelectBox family={family} />
      <span className="list-name">
        <span>{family.name}</span>
        <TagDots family={family} />
        <ClashIcon family={family} />
        <SampleButton family={family} />
      </span>
      <span className="tabular list-styles">{family.styles.length > 1 && number(family.styles.length)}</span>
      <span>
        <FormatBadge family={family} />
      </span>
      <span className="tabular">{bytes(family.totalSize)}</span>
      <span className="list-on">
        <OnSwitch family={family} />
      </span>
    </div>
  );
});

export function FontList({ families }: { families: Family[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: families.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => HEIGHT,
    overscan: 15,
    getItemKey: (i) => families[i].name,
  });
  useCurrentRow(rows, scroller, families);
  return (
    <div className="list">
      <div className="list-row list-header">
        <span />
        <span>Font</span>
        <span>Styles</span>
        <span>Format</span>
        <span>Size</span>
        <span className="list-on">On</span>
      </div>
      <div ref={scroller} className="list-scroll">
        <div style={{ height: rows.getTotalSize(), position: "relative" }}>
          {rows.getVirtualItems().map((row) => (
            <div key={row.key} className="list-slot" style={{ transform: `translateY(${row.start}px)` }}>
              <Row family={families[row.index]} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef } from "react";
import type { Family } from "../lib/library";
import { SIZES, useFontStore } from "../state/fontStore";
import { FamilyCard } from "./FamilyCard";
import { useCurrentRow } from "./useCurrentRow";

export function FontGrid({ families }: { families: Family[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const size = useFontStore((s) => SIZES[s.sizeIndex]);
  const rows = useVirtualizer({
    count: families.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 72 + size * 1.25,
    overscan: 5,
    getItemKey: (i) => families[i].name,
  });
  useCurrentRow(rows, scroller, families);
  return (
    <div ref={scroller} className="grid-scroll">
      <div style={{ height: rows.getTotalSize(), position: "relative" }}>
        {rows.getVirtualItems().map((row) => (
          <div
            key={row.key}
            ref={rows.measureElement}
            data-index={row.index}
            className="grid-row"
            style={{ transform: `translateY(${row.start}px)` }}
          >
            <FamilyCard family={families[row.index]} />
          </div>
        ))}
      </div>
    </div>
  );
}

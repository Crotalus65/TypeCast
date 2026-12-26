import { Pilcrow } from "lucide-react";
import type { Family } from "../lib/library";
import { showSample } from "../state/sample";

/** Next to the tags of a font, and in its row of the compact list. */
export function SampleButton({ family }: { family: Family }) {
  return (
    <button
      className="sample-button"
      aria-label={`Sample of ${family.name}`}
      title={`See a paragraph in ${family.name}`}
      onClick={(e) => {
        e.stopPropagation();
        showSample(family);
      }}
    >
      <Pilcrow size={12} />
      <span>Sample</span>
    </button>
  );
}

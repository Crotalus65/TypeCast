import { EyeOff, Pilcrow } from "lucide-react";
import type { Family } from "../lib/library";
import { showSample } from "../state/sample";
import { hideFamily } from "../state/tags";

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

/** Rolls up the sample of a font that you have to keep but don't want to look at. */
export function HideButton({ family, hidden }: { family: Family; hidden: boolean }) {
  return (
    <button
      className={`sample-button hide-button${hidden ? " is-hidden" : ""}`}
      aria-pressed={hidden}
      aria-label={`Hide the sample of ${family.name}`}
      title={hidden ? `Show the sample of ${family.name} again` : `Hide the sample of ${family.name}, on all your PCs`}
      onClick={(e) => {
        e.stopPropagation();
        void hideFamily(family, !hidden);
      }}
    >
      <EyeOff size={12} />
      <span>{hidden ? "Hidden" : "Hide"}</span>
    </button>
  );
}

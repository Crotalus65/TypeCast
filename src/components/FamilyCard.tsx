import { AlertTriangle, ChevronDown, Lock as LockIcon } from "lucide-react";
import { memo, useEffect, useState, type ReactNode } from "react";
import { openMenu } from "../design/primitives/ContextMenu";
import { PillToggle } from "../design/primitives/PillToggle";
import { useFontCss } from "../lib/fontLoader";
import { useInkPadding } from "../lib/inkFit";
import { clashesFor, formatLabel, lockOf, previewText, type Family, type Lock, type Style } from "../lib/library";
import { familyMenu } from "../lib/menus";
import { isPicked } from "../lib/selection";
import { number } from "../lib/text";
import { flip } from "../state/actions";
import { SIZES, tagsOf, useFontStore } from "../state/fontStore";
import { HideButton, SampleButton } from "./SampleButton";
import { SelectBox } from "./SelectBox";
import { FamilyTags } from "./Tags";

export function FormatBadge({ family }: { family: Family }) {
  const all = formatLabel(family.formats);
  return family.isVariable ? (
    <span className="badge badge-variable" title={`Variable font, ${all}`}>
      VAR
    </span>
  ) : (
    <span className={`badge badge-${family.formats[0]}`} title={all}>
      {formatLabel(family.formats, 2)}
    </span>
  );
}

const webHint = "Windows can't use WOFF and WOFF2 files as desktop fonts. You can look at them here.";
const locks: Record<Lock, [mark: string, hint: string]> = {
  os: ["OS", "This font is part of Windows, so it is always on."],
  other: [
    "Other program",
    "Another program installed this font in the Windows fonts folder. TypeCast can't turn it off there.",
  ],
};
function LockMark({ lock }: { lock: Lock }) {
  const [mark, hint] = locks[lock];
  return (
    <span className={lock === "os" ? "os-mark" : "fixed-state"} title={hint}>
      <LockIcon size={lock === "os" ? 11 : 12} strokeWidth={lock === "os" ? 2.5 : 2} />
      {mark}
    </span>
  );
}

/** The one switch: on for all PCs, or off. Children go right next to it. */
export function OnSwitch({ family, style, children }: { family: Family; style?: Style; children?: ReactNode }) {
  const busy = useFontStore((s) => s.busy.has(family.name));
  const { state, faces } = style ?? family;
  const lock = lockOf(faces);
  const name = style ? `${family.name} ${style.style}` : family.name;
  if (state === "windows" && lock)
    return (
      <span className="on-switch">
        {children}
        <LockMark lock={lock} />
      </span>
    );
  if (state === "web")
    return (
      <span className="on-switch">
        {children}
        <span className="fixed-state" title={webHint}>
          Web font
        </span>
      </span>
    );
  return (
    <span className="on-switch">
      {/* Some files of this font can't be turned off, but others have a switch. */}
      {lock && <LockMark lock={lock} />}
      {state === "here" && (
        <span
          className="fixed-state"
          title="An older version, or Windows itself, turned this on. Use the switch to turn it on for all your PCs."
        >
          This PC only
        </span>
      )}
      {children}
      <PillToggle
        on={state === "on"}
        mixed={state === "here" || state === "some"}
        busy={busy}
        onChange={(on) => flip(faces, on)}
        label={
          state === "on"
            ? `Turn off ${name}`
            : state === "some"
              ? `Turn on all of ${name} (${family.onCount} of ${family.switchable} styles are on)`
              : `Turn on ${name}`
        }
      />
    </span>
  );
}

export function ClashIcon({ family }: { family: Family }) {
  const live = useFontStore((s) => clashesFor(s.fonts).get(family.name)?.some((c) => c.live));
  if (!live) return null;
  const label = "Two different files of this font are on. Open the details to choose one.";
  return (
    <span className="clash-icon" role="img" aria-label={label} title={label}>
      <AlertTriangle size={15} />
    </span>
  );
}

function StyleLine({ family, style, text, size }: { family: Family; style: Style; text: string; size: number }) {
  const { fontFamily, failed } = useFontCss(style.lead);
  const ink = useInkPadding(fontFamily, text, size, 1.3);
  return (
    <div
      className="face-row"
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.stopPropagation();
        useFontStore.getState().open(family.name, style.key);
      }}
    >
      <span className="face-style">{style.style}</span>
      {failed ? (
        <span className="face-sample no-preview">No preview</span>
      ) : fontFamily ? (
        <span className="face-sample" style={{ ...ink, fontFamily, fontSize: size }}>
          {text}
        </span>
      ) : (
        <span className="skeleton face-sample" style={{ height: size }} />
      )}
      <OnSwitch family={family} style={style} />
    </div>
  );
}

export const FamilyCard = memo(function FamilyCard({ family }: { family: Family }) {
  const sampleText = useFontStore((s) => s.sampleText);
  const uppercase = useFontStore((s) => s.uppercase);
  const size = useFontStore((s) => SIZES[s.sizeIndex]);
  const picked = useFontStore((s) => isPicked(s.selection, family));
  const opened = useFontStore((s) => s.opened === family.name);
  const expandAll = useFontStore((s) => s.expandStyles);
  const hidden = useFontStore((s) => tagsOf(s).isHidden(family.faces));
  // "Show every style" leaves a hidden font rolled up. Its own button still opens it.
  const [expanded, setExpanded] = useState(expandAll && !hidden);
  useEffect(() => setExpanded(expandAll && !hidden), [expandAll, hidden]);

  const { lead, styles } = family;
  const { fontFamily, failed } = useFontCss(hidden ? null : lead);
  const text = previewText(sampleText, family.name, uppercase);
  const ink = useInkPadding(fontFamily, text, size, 1.25);
  const several = styles.length > 1;

  return (
    <article
      className={`family-card${picked ? " is-picked" : ""}${opened ? " is-open" : ""}`}
      data-family={family.name}
      tabIndex={0}
      aria-label={family.name}
      onClick={(e) => {
        const s = useFontStore.getState();
        // A plain click only looks. It never changes the selection.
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
      <header className="card-head">
        <SelectBox family={family} />
        <span className="card-name">{family.name}</span>
        <FormatBadge family={family} />
        <FamilyTags family={family} />
        <SampleButton family={family} />
        <HideButton family={family} hidden={hidden} />
        <span className="spacer" />
        <ClashIcon family={family} />
        <OnSwitch family={family}>
          {/* Only a family has this button, which is how you tell it from a single font. */}
          {several && (
            <button
              className="card-expand"
              aria-expanded={expanded}
              aria-label={`${number(styles.length)} styles of ${family.name}`}
              title={expanded ? "Hide the styles" : "Show the styles"}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(!expanded);
              }}
            >
              <span>
                {number(styles.length)}
                <span className="card-expand-word"> styles</span>
              </span>
              <ChevronDown size={14} strokeWidth={2.4} />
            </button>
          )}
        </OnSwitch>
      </header>
      {several && expanded ? (
        <div className="card-styles">
          {styles.map((style) => (
            <StyleLine key={style.key} family={family} style={style} text={text} size={Math.min(size, 48)} />
          ))}
        </div>
      ) : hidden ? null : failed ? (
        <p className="card-preview no-preview">This file has no preview. It may be damaged.</p>
      ) : fontFamily ? (
        <p className="card-preview" style={{ ...ink, fontFamily, fontSize: size }}>
          {text}
        </p>
      ) : (
        <p className="card-preview">
          <span className="skeleton" style={{ height: size, width: "60%" }} />
        </p>
      )}
    </article>
  );
});

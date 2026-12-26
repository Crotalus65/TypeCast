import { ChevronLeft, ChevronRight, FileText, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type WheelEvent } from "react";
import { Dialog } from "../design/primitives/Dialog";
import { useFontCss } from "../lib/fontLoader";
import { computeFamilies, sameStyle, type Family } from "../lib/library";
import { loadBoxes, MISSING, missingFrom } from "../lib/missing";
import { LONGEST, standardText } from "../lib/sampleText";
import { number, plural } from "../lib/text";
import { stepIndex, wheelPixels, wheelStep } from "../lib/wheelZoom";
import { POINTS, useFontStore, WORDS } from "../state/fontStore";
import { closeSample, loadText, restoreText, takeWords, useSample, write, type Shown } from "../state/sample";
import { OnSwitch } from "./FamilyCard";
import { SelectBox } from "./SelectBox";

export function PointSize() {
  const points = useFontStore((s) => s.paragraphPoints);
  return (
    <select
      className="text-input"
      aria-label="Point size of the paragraph"
      title="Point size"
      value={points}
      onChange={(e) => useFontStore.getState().setLook({ paragraphPoints: Number(e.target.value) })}
    >
      {POINTS.map((p) => (
        <option key={p} value={p}>
          {p} pt
        </option>
      ))}
    </select>
  );
}

function WordCount() {
  const file = useSample((s) => s.file)!;
  const wanted = useFontStore((s) => s.paragraphWords);
  // What you type stays as it is, also while it isn't a number yet.
  const [draft, setDraft] = useState<string | null>(null);
  const most = Math.min(file.words ?? WORDS.max, WORDS.max);
  return (
    <label className="sample-words">
      First
      <input
        className="text-input tabular"
        type="number"
        min={WORDS.min}
        max={most}
        value={draft ?? Math.min(wanted, most)}
        onChange={(e) => {
          setDraft(e.target.value);
          if (Number(e.target.value) >= 1) takeWords(Number(e.target.value));
        }}
        onBlur={() => setDraft(null)}
      />
      {file.words === null ? "words of" : `of ${plural(file.words, "word")} in`} <b title={file.name}>{file.name}</b>
    </label>
  );
}

/** The family as it is now, so that its switch keeps up. */
function useNow(family: Family): { family: Family; gone: boolean } {
  const fonts = useFontStore((s) => s.fonts);
  return useMemo(() => {
    const ids = new Set(family.faces.map((f) => f.id));
    const now = computeFamilies(fonts.filter((f) => ids.has(f.id))).get(family.name);
    return { family: now ?? family, gone: !now };
  }, [fonts, family]);
}

/** Characters that this loaded font lacks. */
function useMissing(fontFamily: string | null, text: string): string[] {
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    setMissing([]);
    if (fontFamily) void missingFrom(fontFamily, text).then((found) => current && setMissing(found));
    return () => {
      current = false;
    };
  }, [fontFamily, text]);
  return missing;
}

function SampleWindow({ families, at: start, style: first, picked }: Shown) {
  const box = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const wheel = useRef({ acc: 0, at: 0 });
  const byMouse = useRef(false);
  const [at, setAt] = useState(start);
  const [like, setLike] = useState(first);
  const [problem, setProblem] = useState("");
  const file = useSample((s) => s.file);
  const paragraph = useFontStore((s) => s.paragraph);
  const points = useFontStore((s) => s.paragraphPoints);
  const zoom = useFontStore((s) => s.zoom);
  const { toggle, setLook } = useFontStore.getState();
  const { family, gone } = useNow(families[at]);
  const style = sameStyle(family, like);
  const { fontFamily, failed } = useFontCss(style.lead);
  const missing = useMissing(fontFamily, paragraph);
  // The fonts on either side are read ahead, so that they show at once.
  const beside = (i: number) => (families[i] ? sameStyle(families[i], like).lead : null);
  useFontCss(beside(at + 1));
  useFontCss(beside(at - 1));

  const last = families.length - 1;
  function go(to: number) {
    setAt(Math.min(Math.max(to, 0), last));
    setProblem("");
  }
  function close() {
    closeSample();
    // Carry on in the list from the font that you looked at last.
    if (!picked && at !== start) useFontStore.getState().open(family.name, like && style.key);
  }
  async function load(chosen: File) {
    try {
      await loadText(chosen);
      setProblem("");
    } catch (e) {
      setProblem(`Couldn't read ${chosen.name}. ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  function onKeyDown(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.matches("input,textarea,select") || e.ctrlKey || e.altKey || e.metaKey) return;
    const moves: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      Home: 0,
      End: last,
    };
    if (e.key in moves) go(moves[e.key]);
    else if (e.key === " " && el === box.current && !gone) toggle(family);
    else return;
    e.preventDefault();
  }
  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey) return;
    const step = wheelStep(wheel.current, wheelPixels(e.deltaY, e.deltaMode), e.timeStamp);
    const now = POINTS.findIndex((p) => p === points);
    if (step) setLook({ paragraphPoints: POINTS[stepIndex(now, step, POINTS.length)] });
  }
  const shown = missing.slice(0, 40).join(" ") + (missing.length > 40 ? ` and ${number(missing.length - 40)} more` : "");
  const note = gone
    ? "This font is no longer in your folders."
    : failed
      ? "This file has no preview. It may be damaged."
      : missing.length
        ? `Not in this font, shown as boxes: ${shown}`
        : "";

  return (
    <Dialog className="sample-window" onClose={close}>
      <div
        ref={box}
        className="sample-box"
        style={{ "--zoom": zoom } as CSSProperties}
        tabIndex={-1}
        data-first
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        // The mouse leaves the keyboard with the font: arrow keys and Space.
        onKeyDownCapture={() => (byMouse.current = false)}
        onPointerDownCapture={() => (byMouse.current = true)}
        onChangeCapture={(e) => {
          if (byMouse.current && (e.target as Element).matches("select")) box.current?.focus();
        }}
        onClickCapture={(e) => {
          if (byMouse.current && !(e.target as Element).closest("input,textarea,select,label")) box.current?.focus();
        }}
      >
        <header className="sample-head">
          {!gone && <SelectBox family={family} alone />}
          <h2 id="dialog-title" title={family.name} aria-live="polite">
            {family.name}
          </h2>
          {family.styles.length > 1 && (
            <select
              className="text-input"
              aria-label="Style"
              title="Style"
              value={style.key}
              onChange={(e) => setLike(family.styles.find((s) => s.key === e.target.value) ?? null)}
            >
              {family.styles.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.style}
                </option>
              ))}
            </select>
          )}
          <span className="spacer" />
          {last > 0 && (
            <div className="sample-steps">
              <button
                className="btn btn-icon"
                aria-label="Previous font"
                title="Previous font (←)"
                aria-disabled={!at}
                onClick={() => go(at - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <span className="tabular">
                {number(at + 1)} of {number(families.length)}
                {picked && " selected"}
              </span>
              <button
                className="btn btn-icon"
                aria-label="Next font"
                title="Next font (→)"
                aria-disabled={at === last}
                onClick={() => go(at + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
          {!gone && <OnSwitch family={family} />}
          <button className="nav-tool" aria-label="Close" title="Close (Esc)" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="sample-tools">
          <PointSize />
          <button className="btn" onClick={() => picker.current?.click()}>
            <FileText size={15} />
            Load text file…
          </button>
          <input
            ref={picker}
            type="file"
            accept=".txt,text/plain"
            hidden
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              // The same file again counts as a choice too.
              e.target.value = "";
              if (chosen) void load(chosen);
            }}
          />
          {file && <WordCount key={file.name} />}
          <span className="spacer" />
          {paragraph !== standardText && (
            <button className="link" onClick={restoreText}>
              <RotateCcw size={13} />
              Standard text
            </button>
          )}
        </div>
        <textarea
          className="sample-paper"
          aria-label="Sample paragraph. Type or paste your own text."
          placeholder="Type or paste your text"
          spellCheck={false}
          maxLength={LONGEST}
          value={paragraph}
          style={{
            fontFamily: fontFamily ? `"${fontFamily}", "${MISSING}"` : undefined,
            // Real points, whatever the size of TypeCast's own contents.
            fontSize: `calc(${points}pt / var(--zoom))`,
            color: fontFamily ? undefined : "transparent",
          }}
          onChange={(e) => {
            setProblem("");
            write(e.target.value);
          }}
        />
        <p className={`sample-note${problem ? " danger" : ""}`} role="status" title={problem || note}>
          {problem || note}
        </p>
      </div>
    </Dialog>
  );
}

export function SampleDialog() {
  const shown = useSample((s) => s.shown);
  useEffect(() => void loadBoxes(), []);
  return shown && <SampleWindow {...shown} />;
}

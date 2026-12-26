import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Printer, RotateCcw, Search, X } from "lucide-react";
import { faceFile, faceKey, faceLabel, sourcePath, type Face } from "../lib/library";
import { pangram, subjects, type ProofMode } from "../lib/proofModel";
import { createPage, numberPage, openPrinter, type Page, type Sample } from "../lib/proofPage";
import { LONGEST } from "../lib/sampleText";
import { plural } from "../lib/text";
import { useFontStore } from "../state/fontStore";
import { closeProof, useProof, type ProofSource } from "../state/proofs";
import { restoreText, write } from "../state/sample";
import { PointSize } from "./SampleDialog";

const modes: Record<ProofMode, string> = {
  family: "One page per family",
  style: "One page per style",
  custom: "Only the styles you choose",
};
function Preview({ face, sample, at, total }: { face: Face; sample: Sample; at: number; total: number }) {
  const stage = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(""),
    [warnings, setWarnings] = useState<string[] | null>(null);
  useLayoutEffect(() => {
    const parent = stage.current!,
      child = paper.current!;
    const resize = () => {
      const scale = Math.min(1, (parent.clientWidth - 30) / 816, (parent.clientHeight - 30) / 1056);
      child.style.transform = `translate(-50%,-50%) scale(${Math.max(0.01, scale)})`;
    };
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let page: Page | undefined;
    setError("");
    setWarnings(null);
    const timeout = window.setTimeout(() => {
      createPage(paper.current!, face, sample, signal)
        .then((p) => {
          if (signal.aborted) {
            p.remove();
            return;
          }
          page = p;
          numberPage(p, at + 1, total);
          setWarnings(p.warnings);
        })
        .catch((e) => {
          if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
        });
    }, 140);
    return () => {
      controller.abort();
      clearTimeout(timeout);
      page?.remove();
    };
  }, [face, sample, at, total]);
  return (
    <>
      <div className="pf-stage" ref={stage} aria-label="Page preview">
        <div ref={paper} className="pf-preview-paper" />
        {(error || !warnings) && (
          <div role="status" className="pf-notice">
            {error || "Loading font…"}
          </div>
        )}
      </div>
      {!!warnings?.length && (
        <div className="pf-notice pf-warning-text" role="status">
          <AlertTriangle size={14} />
          {warnings.join(". ")}
        </div>
      )}
    </>
  );
}
type Batch = { controller: AbortController; host: HTMLDivElement; pages: Page[] };
function removeBatch(batch: Batch | null) {
  if (!batch) return;
  batch.controller.abort();
  batch.pages.forEach((page) => page.remove());
  batch.host.remove();
}
type Review = { printed: number; issues: string[]; excluded: number };

function ProofWindow({ source }: { source: ProofSource }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<Batch | null>(null);
  const familyPages = useMemo(() => subjects(source.faces, "family"), [source]);
  const stylePages = useMemo(() => subjects(source.faces, "style"), [source]);
  const [mode, setMode] = useState<ProofMode>("family");
  const [checked, setChecked] = useState(() => new Set(source.faces.map(faceKey)));
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [sentence, setSentence] = useState(pangram);
  // The paragraph is the one from the Sample window, at the same size.
  const body = useFontStore((s) => s.paragraph);
  const points = useFontStore((s) => s.paragraphPoints);
  const sample = useMemo((): Sample => ({ sentence, body, points }), [sentence, body, points]);
  const [done, setDone] = useState<number | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const busy = done !== null;
  const pages = useMemo(
    () =>
      mode === "family"
        ? familyPages
        : mode === "style"
          ? stylePages
          : subjects(source.faces, mode, checked),
    [source, mode, checked, stylePages, familyPages],
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? source.faces.filter((f) => (faceLabel(f) + " " + sourcePath(f)).toLowerCase().includes(q))
      : source.faces;
  }, [source, query]);
  const pos = Math.min(at, Math.max(0, pages.length - 1));
  const focused = pages[pos];
  const reset = useCallback(() => {
    removeBatch(current.current);
    current.current = null;
    setReview(null);
    setDone(null);
    setError("");
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    return () => {
      el.close?.();
      removeBatch(current.current);
      current.current = null;
    };
  }, []);
  const exit = () => {
    if (review || busy) {
      reset();
      return;
    }
    closeProof();
  };
  function setSelection(faces: Face[], on: boolean) {
    const next = new Set(checked);
    for (const f of faces) {
      if (on) next.add(faceKey(f));
      else next.delete(faceKey(f));
    }
    setChecked(next);
    const first = faces[0];
    if (first && on && faces.length === 1)
      setAt(subjects(source.faces, "custom", next).findIndex((f) => faceKey(f) === faceKey(first)));
    else setAt(0);
  }
  function send() {
    setError("");
    try {
      openPrinter();
    } catch (e) {
      setError(`The print window didn't open. ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  async function prepare() {
    if (busy || !pages.length || current.current) return;
    setError("");
    setDone(0);
    const host = document.createElement("div");
    host.id = "typecast-pages";
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
    const batch: Batch = { controller: new AbortController(), host, pages: [] };
    current.current = batch;
    const signal = batch.controller.signal;
    const issues: string[] = [];
    for (const face of pages) {
      if (signal.aborted) return;
      try {
        const page = await createPage(host, face, sample, signal);
        if (signal.aborted) {
          page.remove();
          return;
        }
        batch.pages.push(page);
        if (page.warnings.length) issues.push(`${faceLabel(face)}: ${page.warnings.join(". ")}`);
      } catch (e) {
        if (signal.aborted) return;
        issues.push(`Left out: ${faceLabel(face)} (${faceFile(face)}). ${e instanceof Error ? e.message : String(e)}`);
      }
      setDone((v) => (v === null ? null : v + 1));
    }
    if (signal.aborted) return;
    const printed = batch.pages.length;
    batch.pages.forEach((page, i) => numberPage(page, i + 1, printed));
    setDone(null);
    setReview({ printed, issues, excluded: pages.length - printed });
    if (printed > 0 && !issues.length) {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!signal.aborted) send();
    }
  }
  return (
    <dialog
      ref={dialog}
      className="pf-dialog"
      aria-labelledby="pf-title"
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
          e.preventDefault();
          if (review?.printed) send();
          else if (!review && !busy) void prepare();
        } else if (e.key === "Escape") {
          e.preventDefault();
          exit();
        }
      }}
    >
      <header className="pf-head">
        <Printer size={19} />
        <h2 id="pf-title">Print proof sheets</h2>
        <span title={source.title}>{source.title}</span>
        <button type="button" className="nav-tool" aria-label="Close" onClick={closeProof}>
          <X size={18} />
        </button>
      </header>
      <div className="pf-layout">
        <div className="pf-left">
          {busy ? (
            <div className="pf-status" aria-live="polite">
              <h3>Preparing pages…</h3>
              <progress max={pages.length} value={done} />
              <p>
                {done} / {pages.length}
              </p>
              <p>{pages[done] ? faceLabel(pages[done]) : ""}</p>
            </div>
          ) : review ? (
            <div className="pf-status" aria-live="polite">
              <h3>
                {review.printed ? `${plural(review.printed, "page")} ready` : "None of these fonts can be printed."}
              </h3>
              {review.excluded > 0 && review.printed > 0 && <p>{plural(review.excluded, "font")} left out.</p>}
              {review.issues.length > 0 && (
                <ul className="pf-issues">
                  {review.issues.map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              )}
              <button type="button" className="btn" onClick={reset}>
                Back
              </button>
            </div>
          ) : (
            <>
              <div className="pf-modes" role="radiogroup" aria-label="Pages to print">
                {(["family", "style", "custom"] as ProofMode[]).map((m) => (
                  <label key={m}>
                    <input
                      type="radio"
                      name="proof-mode"
                      value={m}
                      checked={mode === m}
                      onChange={() => {
                        setMode(m);
                        setAt(0);
                      }}
                    />
                    {modes[m]}
                    {m === "custom" ? (
                      <span>{checked.size}</span>
                    ) : (
                      <span>{m === "family" ? familyPages.length : stylePages.length}</span>
                    )}
                  </label>
                ))}
              </div>
              {mode === "custom" && (
                <div className="pf-custom">
                  <label className="field">
                    <Search size={14} />
                    <input
                      type="search"
                      placeholder="Search names and paths"
                      aria-label="Search names and paths"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <div className="pf-small-buttons">
                    <button className="link" onClick={() => setSelection(visible, true)}>
                      Select all {visible.length}
                    </button>
                    <button className="link" onClick={() => setSelection(visible, false)}>Select none</button>
                  </div>
                  <div className="pf-choices" aria-label="Choose styles">
                    {visible.map((f) => (
                      <label key={faceKey(f)} title={sourcePath(f)}>
                        <input
                          type="checkbox"
                          checked={checked.has(faceKey(f))}
                          onChange={(e) => setSelection([f], e.currentTarget.checked)}
                        />
                        <span>
                          {faceLabel(f)}
                          <small>{faceFile(f)}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <label className="pf-field">
                Sample sentence
                <input
                  className="text-input"
                  value={sentence}
                  maxLength={400}
                  onChange={(e) => setSentence(e.target.value)}
                />
              </label>
              <div className="pf-field">
                <div className="pf-paragraph">
                  <label htmlFor="pf-body">Sample paragraph</label>
                  <PointSize />
                </div>
                <textarea
                  id="pf-body"
                  className="text-input"
                  rows={mode === "custom" ? 3 : 6}
                  value={body}
                  maxLength={LONGEST}
                  onChange={(e) => write(e.target.value)}
                />
              </div>
              <button
                className="link"
                onClick={() => {
                  setSentence(pangram);
                  restoreText();
                }}
              >
                <RotateCcw size={13} />
                Restore samples
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="pf-warning-text">
              {error}
            </p>
          )}
        </div>
        <div className="pf-right">
          {focused ? (
            <Preview face={focused} at={pos} total={pages.length} sample={sample} />
          ) : (
            <div className="pf-stage">
              <span>Choose styles</span>
            </div>
          )}
          <div className="pf-browser">
            <button
              className="nav-tool"
              aria-label="Previous page"
              disabled={!pos}
              onClick={() => setAt(pos - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span>
              {pages.length ? pos + 1 : 0} / {pages.length}
            </span>
            <button
              className="nav-tool"
              aria-label="Next page"
              disabled={pos + 1 >= pages.length}
              onClick={() => setAt(pos + 1)}
            >
              <ChevronRight size={17} />
            </button>
            <strong title={focused && sourcePath(focused)}>{focused ? faceLabel(focused) : ""}</strong>
          </div>
        </div>
      </div>
      <footer className="pf-actions">
        <span>To make a PDF, choose Microsoft Print to PDF in the print window.</span>
        <button className="btn" onClick={busy ? reset : closeProof}>
          {busy ? "Cancel" : "Close"}
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !(review ? review.printed : pages.length)}
          onClick={review ? send : () => void prepare()}
        >
          <Printer size={15} />
          {review ? (review.issues.length ? "Print anyway" : "Print again") : "Print"} · {review ? review.printed : pages.length}
        </button>
      </footer>
    </dialog>
  );
}
export function ProofDialog() {
  const source = useProof((s) => s.source);
  return source ? <ProofWindow source={source} /> : null;
}

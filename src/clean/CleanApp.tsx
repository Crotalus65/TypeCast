// The cleaner's own window: scan, compare, fix what you check, and take it back.
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  EyeOff,
  FileSearch,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Undo2,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { AskDialog } from "../components/AskDialog";
import { ContextMenuHost, openMenuBelow } from "../design/primitives/ContextMenu";
import { Dialog } from "../design/primitives/Dialog";
import { toast, Toaster } from "../design/primitives/Toast";
import { ipc } from "../lib/ipc";
import { bytes, number, plural } from "../lib/text";
import { ask, confirm } from "../state/ask";
import { cleaner, type Finding, type FolderReport, type Outcome, type Report } from "./api";
import { FindingCard } from "./FindingCard";
import { FolderView, type Tab } from "./FolderView";
import { GROUPS, KIND, summary, textReport, undoable, when } from "./words";

interface Result {
  title: string;
  outcome: Outcome;
}

const reveal = (path: string) =>
  void ipc.reveal(path).catch((e) => toast.error("Couldn’t show it.", String(e)));

export default function CleanApp() {
  const [report, setReport] = useState<Report | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [folder, setFolder] = useState<{ found: FolderReport; tab: Tab } | null>(null);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [showIgnored, setShowIgnored] = useState(false);
  const started = useRef(false);

  /** One job at a time, with its problems shown. */
  async function work<T>(label: string, task: () => Promise<T>): Promise<T | undefined> {
    setJob(label);
    setProgress(null);
    try {
      return await task();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setJob(null);
      setProgress(null);
    }
  }

  const scan = () =>
    work("Looking at your fonts…", async () => {
      const found = await cleaner.scan();
      setReport(found);
      setChecked(new Set(found.findings.filter((f) => f.checked).map((f) => f.key)));
      setChosen(Object.fromEntries(found.findings.map((f) => [f.key, f.suggested])));
    });

  /** The history and the quarantine, after a change that needs no new scan. */
  async function refresh() {
    const now = await cleaner.overview();
    setReport((r) => r && { ...r, runs: now.runs, quarantine: now.quarantine, ignored: now.ignored });
  }

  useEffect(() => {
    const listening = getCurrentWindow().listen<[number, number]>("cleaner:progress", (e) =>
      setProgress(e.payload),
    );
    if (!started.current) {
      started.current = true;
      void listening.then(scan);
    }
    return () => void listening.then((stop) => stop());
  }, []);

  const fixable = report?.findings.filter((f) => checked.has(f.key) && f.choices.length) ?? [];
  const last = report ? undoable(report.runs) : null;

  async function fix() {
    const picks = fixable.map((f) => ({ key: f.key, choice: chosen[f.key] ?? f.suggested }));
    let preview;
    try {
      preview = await cleaner.plan(picks);
    } catch (e) {
      toast.error("Those can’t be fixed together.", String(e));
      return;
    }
    const about = [
      "A copy is kept of every file that moves, so you can undo this.",
      preview.admin ? "Windows will ask you to approve the changes for all users." : "",
      ...preview.warnings,
    ];
    const title = `Make ${plural(preview.lines.length, "change")}?`;
    if (!(await confirm(title, about.filter(Boolean).join(" "), "Fix", "primary", preview.lines))) return;
    setResult(null);
    const done = await work("Fixing…", () => cleaner.fix(picks));
    if (done) setResult({ title: "Fixed", outcome: done.outcome });
    await scan();
  }

  async function undo() {
    if (!last) return;
    const about = `This was done ${when(last.when)}. Undo puts it all back as it was.`;
    if (!(await confirm("Undo these changes?", about, "Undo", "primary", last.lines))) return;
    setResult(null);
    const done = await work("Undoing…", () => cleaner.undo());
    if (done) setResult({ title: "Undone", outcome: done.outcome });
    if (folder) await look(folder.found.folder, folder.tab);
    await scan();
  }

  async function clear() {
    const q = report?.quarantine;
    if (!q) return;
    const sure = await confirm(
      "Delete the cleaned fonts for good?",
      `${plural(q.files, "file")}, ${bytes(q.bytes)}. The changes that moved them can’t be undone after this.`,
      "Delete",
      "danger",
    );
    if (!sure) return;
    await work("Deleting…", async () => {
      await cleaner.clear();
      await refresh();
      toast.success("The cleaned fonts are deleted.");
    });
  }

  async function ignore(finding: Finding) {
    await work("Saving…", async () => {
      await cleaner.ignore(finding.key, finding.title, finding.category);
      setReport(
        (r) =>
          r && {
            ...r,
            findings: r.findings.filter((f) => f.key !== finding.key),
            ignored: [...r.ignored, { key: finding.key, title: finding.title, category: finding.category }],
          },
      );
      toast.info("It won’t be listed again.", "You find it under Tools, in ignored problems.");
    });
  }

  async function showAgain(key: string) {
    setShowIgnored(false);
    await work("Saving…", () => cleaner.unignore(key));
    await scan();
  }

  async function look(path: string, tab: Tab) {
    const found = await work("Looking through the folder…", () => cleaner.folder(path));
    setMarked(new Set());
    setFolder(found ? { found, tab } : null);
  }

  async function chooseFolder(tab: Tab) {
    const picked = await open({
      directory: true,
      title: tab === "all" ? "Choose the fonts to check" : "Choose where to look for doubles",
    });
    if (typeof picked !== "string") return;
    setResult(null);
    await look(picked, tab);
  }

  async function setAside() {
    const paths = [...marked];
    const sure = await confirm(
      `Move ${plural(paths.length, "file")} out of this folder?`,
      "They go to quarantine, and Undo brings them back.",
      "Move",
      "primary",
      paths,
    );
    if (!sure || !folder) return;
    setResult(null);
    const done = await work("Moving…", () => cleaner.setAside(paths));
    if (done) setResult({ title: "Moved", outcome: done.outcome });
    await look(folder.found.folder, folder.tab);
    await refresh();
  }

  async function caches() {
    const which = await ask({
      title: "Clear the font caches?",
      text:
        "This helps when an app shows old, missing or garbled fonts. Close your design programs first. " +
        "Windows asks for approval, and you restart the computer afterwards.",
      choices: [
        { id: "both", label: "Also GIMP and Inkscape" },
        { id: "windows", label: "Windows only", look: "primary" },
      ],
    });
    if (!which) return;
    setResult(null);
    const done = await work("Clearing the caches…", () => cleaner.caches(which === "both"));
    if (done) setResult({ title: "Font caches", outcome: done.outcome });
  }

  async function exportReport() {
    if (!report) return;
    try {
      const path = await save({
        title: "Save the report",
        defaultPath: "TypeCast font report.txt",
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (!path) return;
      await ipc.writeTextFile(path, textReport(report));
      toast.success("Report saved.");
    } catch (e) {
      toast.error("Couldn’t save the report.", String(e));
    }
  }

  async function openQuarantine() {
    const now = await cleaner.overview();
    reveal(`${now.folder}\\Quarantine`);
  }

  function tools(button: HTMLElement) {
    const ignored = report?.ignored.length ?? 0;
    openMenuBelow(button, [
      {
        label: "Check fonts before installing…",
        icon: <FileSearch size={16} strokeWidth={1.5} />,
        action: () => void chooseFolder("all"),
      },
      {
        label: "Find doubles in a folder…",
        icon: <Copy size={16} strokeWidth={1.5} />,
        action: () => void chooseFolder("doubles"),
      },
      { kind: "separator" },
      {
        label: "Clear font caches…",
        icon: <RefreshCw size={16} strokeWidth={1.5} />,
        action: () => void caches(),
      },
      {
        label: ignored ? `Ignored problems (${number(ignored)})…` : "Ignored problems",
        icon: <EyeOff size={16} strokeWidth={1.5} />,
        disabled: !ignored,
        action: () => setShowIgnored(true),
      },
      {
        label: "Open the cleaned fonts folder",
        icon: <FolderOpen size={16} strokeWidth={1.5} />,
        disabled: !report?.quarantine.files,
        action: () => void openQuarantine(),
      },
    ]);
  }

  return (
    <div className="clean" onContextMenu={(e) => e.preventDefault()}>
      <header className="clean-head">
        <div>
          <h1>Clean fonts</h1>
          <p>{report ? summary(report) : "Nothing is changed until you say so."}</p>
        </div>
        <span className="spacer" />
        <button className="btn" disabled={!!job} onClick={() => (setFolder(null), setResult(null), void scan())}>
          <RefreshCw size={14} />
          Scan again
        </button>
        <button className="btn" disabled={!!job} aria-haspopup="menu" onClick={(e) => tools(e.currentTarget)}>
          <Wrench size={14} />
          Tools
          <ChevronDown size={14} />
        </button>
      </header>

      <div className="clean-body">
        {job && report && (
          <div className="clean-job" role="status">
            <progress value={progress?.[0]} max={progress?.[1] || undefined} />
            <span className="tabular">
              {job}
              {progress && progress[1] ? ` ${number(progress[0])} of ${number(progress[1])}` : ""}
            </span>
          </div>
        )}
        {result && <ResultLine result={result} onClose={() => setResult(null)} />}
        {folder ? (
          <FolderView
            found={folder.found}
            tab={folder.tab}
            marked={marked}
            onTab={(tab) => setFolder({ ...folder, tab })}
            onMark={(path, on) => {
              const next = new Set(marked);
              if (on) next.add(path);
              else next.delete(path);
              setMarked(next);
            }}
            onBack={() => (setFolder(null), setResult(null))}
            onReveal={reveal}
          />
        ) : !report ? (
          <div className="empty" role="status">
            {job ? (
              <>
                <progress value={progress?.[0]} max={progress?.[1] || undefined} />
                <p className="tabular">
                  {progress && progress[1]
                    ? `Looking at ${number(progress[0])} of ${number(progress[1])} font files…`
                    : "Looking at your fonts…"}
                </p>
              </>
            ) : (
              <>
                <TriangleAlert size={40} strokeWidth={1.25} />
                <h2>The fonts couldn’t be checked</h2>
                <button className="btn" onClick={() => void scan()}>
                  Try again
                </button>
              </>
            )}
          </div>
        ) : !report.findings.length ? (
          <div className="empty">
            <ShieldCheck size={40} strokeWidth={1.25} />
            <h2>Nothing to clean</h2>
            <p>No broken, doubled or clashing fonts were found.</p>
          </div>
        ) : (
          GROUPS.map((group) => {
            const found = report.findings.filter((f) => f.handling === group.handling);
            if (!found.length) return null;
            const tickable = found.filter((f) => f.choices.length);
            const all = tickable.length > 0 && tickable.every((f) => checked.has(f.key));
            return (
              <section className="clean-group" key={group.handling}>
                <header>
                  <h2>
                    {group.title} <span className="tabular">({number(found.length)})</span>
                  </h2>
                  <p>{group.about}</p>
                  <span className="spacer" />
                  {tickable.length > 1 && (
                    <button
                      className="link"
                      onClick={() => {
                        const next = new Set(checked);
                        for (const f of tickable)
                          if (all) next.delete(f.key);
                          else next.add(f.key);
                        setChecked(next);
                      }}
                    >
                      {all ? "Uncheck all" : "Check all"}
                    </button>
                  )}
                </header>
                {found.map((finding) => (
                  <FindingCard
                    key={finding.key}
                    finding={finding}
                    checked={checked.has(finding.key)}
                    choice={chosen[finding.key] ?? finding.suggested}
                    disabled={!!job}
                    onCheck={(on) => {
                      const next = new Set(checked);
                      if (on) next.add(finding.key);
                      else next.delete(finding.key);
                      setChecked(next);
                    }}
                    onChoose={(choice) => {
                      setChosen({ ...chosen, [finding.key]: choice });
                      setChecked(new Set(checked).add(finding.key));
                    }}
                    onIgnore={() => void ignore(finding)}
                    onReveal={reveal}
                  />
                ))}
              </section>
            );
          })
        )}
      </div>

      <div className="dock">
        <Toaster />
      </div>
      <footer className="clean-foot">
        <button className="btn" disabled={!!job || !last} onClick={() => void undo()}>
          <Undo2 size={14} />
          Undo last fix
        </button>
        {!folder && (
          <button className="btn" disabled={!!job || !report} onClick={() => void exportReport()}>
            Export report…
          </button>
        )}
        <span className="spacer" />
        {!!report?.quarantine.files && (
          <>
            <small className="tabular">
              Cleaned fonts: {plural(report.quarantine.files, "file")}, {bytes(report.quarantine.bytes)}
            </small>
            <button className="btn btn-plain" disabled={!!job} onClick={() => void clear()}>
              <Trash2 size={14} />
              Clear cleaned fonts
            </button>
          </>
        )}
        {folder ? (
          folder.tab === "doubles" && (
            <button className="btn btn-primary" disabled={!!job || !marked.size} onClick={() => void setAside()}>
              Set aside {marked.size ? number(marked.size) : ""} checked…
            </button>
          )
        ) : (
          <button className="btn btn-primary" disabled={!!job || !fixable.length} onClick={() => void fix()}>
            Fix {fixable.length ? number(fixable.length) : ""} checked…
          </button>
        )}
      </footer>

      {showIgnored && report && (
        <Dialog onClose={() => setShowIgnored(false)}>
          <h2 id="dialog-title">Ignored problems</h2>
          <p>These aren’t listed. Choose “Show again” to have one back.</p>
          <ul className="clean-ignored">
            {report.ignored.map((item) => (
              <li key={item.key}>
                <span>
                  {item.title}
                  <small>{KIND[item.category]}</small>
                </span>
                <button className="btn" onClick={() => void showAgain(item.key)}>
                  Show again
                </button>
              </li>
            ))}
          </ul>
          <footer>
            <button className="btn" data-first="" onClick={() => setShowIgnored(false)}>
              Close
            </button>
          </footer>
        </Dialog>
      )}
      <AskDialog />
      <ContextMenuHost />
    </div>
  );
}

function ResultLine({ result, onClose }: { result: Result; onClose: () => void }) {
  const { done, failed, later } = result.outcome;
  const said = [
    `${result.title}: ${plural(done.length, "change")} made.`,
    failed.length ? `${number(failed.length)} didn’t work:` : "",
    later.length
      ? `${plural(later.length, "file")} still in use. They go after a restart, at the next scan.`
      : "",
  ];
  return (
    <div className={`status-line ${failed.length ? "warning" : "notice"}`} role="status">
      {failed.length ? <TriangleAlert size={16} /> : <CheckCircle2 size={16} />}
      <span>{said.filter(Boolean).join(" ")}</span>
      <span className="spacer" />
      <button className="btn btn-plain" onClick={onClose}>
        Dismiss
      </button>
      {!!failed.length && (
        <ul>
          {failed.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

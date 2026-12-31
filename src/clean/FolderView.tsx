// A folder of your own: check fonts before installing them, or find doubles.
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useState } from "react";
import { bytes, number, plural } from "../lib/text";
import type { FolderFile, FolderReport } from "./api";
import { Sample } from "./Compare";
import { Tick } from "./FindingCard";

export type Tab = "all" | "doubles";

const STATUS: Record<FolderFile["status"], string> = {
  new: "New",
  installed: "Installed",
  other: "Other version",
  broken: "Broken",
};
const ORDER: FolderFile["status"][] = ["broken", "other", "installed", "new"];
/** Rows are added as you ask for them, so a big folder stays quick. */
const PAGE = 200;

function Row({
  file,
  folder,
  mark,
  onReveal,
}: {
  file: FolderFile;
  folder: string;
  mark?: { on: boolean; set: (on: boolean) => void };
  onReveal: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const shortened = file.path.toLowerCase().startsWith(folder.toLowerCase())
    ? file.path.slice(folder.length).replace(/^[\\/]+/, "")
    : file.path;
  return (
    <div className="finding folder-file">
      {mark && (
        <div className="finding-mark">
          <Tick
            checked={mark.on}
            disabled={file.installed}
            label={file.installed ? "Installed from here, so it stays" : `Set aside ${shortened}`}
            onChange={mark.set}
          />
        </div>
      )}
      <div className="finding-text">
        <button className="finding-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong>{file.title}</strong>
          <span className={`finding-kind is-${file.status}`}>{STATUS[file.status]}</span>
          <span className="spacer" />
          <span className="finding-more tabular">
            {[file.version && `version ${file.version}`, file.format, bytes(file.size)].filter(Boolean).join(" · ")}
          </span>
          <ChevronDown size={14} />
        </button>
        <p>
          <button className="path" title="Show in File Explorer" onClick={() => onReveal(file.path)}>
            {shortened}
          </button>
        </p>
        {file.detail && <p>{file.detail}</p>}
        {open &&
          (file.status === "broken" ? (
            <p className="clean-sample-none">No sample: the file can’t be read.</p>
          ) : (
            <Sample path={file.path} face={file.face} stamp={String(file.size)} />
          ))}
      </div>
    </div>
  );
}

export function FolderView({
  found,
  tab,
  marked,
  onTab,
  onMark,
  onBack,
  onReveal,
}: {
  found: FolderReport;
  tab: Tab;
  marked: ReadonlySet<string>;
  onTab: (tab: Tab) => void;
  onMark: (path: string, on: boolean) => void;
  onBack: () => void;
  onReveal: (path: string) => void;
}) {
  const [shown, setShown] = useState(PAGE);
  const files = [...found.files].sort(
    (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.title.localeCompare(b.title),
  );
  const count = (status: FolderFile["status"]) => files.filter((f) => f.status === status).length;
  const total = tab === "all" ? files.length : found.groups.length;
  return (
    <div className="clean-folder">
      <div className="clean-folder-head">
        <button className="btn" onClick={onBack}>
          <ArrowLeft size={14} />
          Back to your fonts
        </button>
        <span className="quiet">{found.folder}</span>
      </div>
      <div className="chips">
        <button className="chip" aria-pressed={tab === "all"} onClick={() => (onTab("all"), setShown(PAGE))}>
          All {plural(found.files.length, "font file")}
        </button>
        <button className="chip" aria-pressed={tab === "doubles"} onClick={() => (onTab("doubles"), setShown(PAGE))}>
          {plural(found.groups.length, "set of doubles", "sets of doubles")}
        </button>
      </div>
      <p className="quiet">
        {tab === "all"
          ? `${number(count("new"))} new, ${number(count("installed"))} installed already, ` +
            `${number(count("other"))} with another copy installed, ${number(count("broken"))} broken.`
          : "Nothing is checked for you. Check what you don’t need; one of each set of identical files stays."}
        {found.skipped > 0 &&
          ` ${plural(found.skipped, "file")} left alone: online only, Adobe’s, switched off, or synced.`}
      </p>
      {tab === "all" ? (
        files.slice(0, shown).map((file) => (
          <Row key={file.path} file={file} folder={found.folder} onReveal={onReveal} />
        ))
      ) : !found.groups.length ? (
        <p className="quiet">No doubles in this folder.</p>
      ) : (
        found.groups.slice(0, shown).map((group) => (
          <section className="clean-group" key={group.files.map((f) => f.path).join("|")}>
            <header>
              <h2>{group.title}</h2>
              <p>{group.identical ? "Identical files" : "One font in several versions"}</p>
            </header>
            {group.files.map((file) => (
              <Row
                key={file.path}
                file={file}
                folder={found.folder}
                mark={{ on: marked.has(file.path), set: (on) => onMark(file.path, on) }}
                onReveal={onReveal}
              />
            ))}
          </section>
        ))
      )}
      {total > shown && (
        <button className="btn" onClick={() => setShown(shown + PAGE)}>
          Show more ({number(total - shown)} left)
        </button>
      )}
    </div>
  );
}

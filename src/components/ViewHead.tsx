import { AlertTriangle, ArrowLeft, CloudDownload, FolderSync, RefreshCw } from "lucide-react";
import { Fragment, useState } from "react";
import { folderLabel, folderTrail, isWithin } from "../lib/folders";
import type { SyncEntry } from "../lib/ipc";
import { fileName, number, plural } from "../lib/text";
import { noTags } from "../lib/tagBook";
import { download, reveal, turnOff, turnOn } from "../state/actions";
import { awayIn, familiesOn, isNarrowed, noFilters, useFontStore, viewOf } from "../state/fontStore";
import { checkSynced, chooseSynced, setBackground } from "../state/synced";
import { SelectAllBox } from "./SelectBox";
import { TagFilterBar } from "./Tags";

function Trail({ path }: { path: string }) {
  const synced = useFontStore((s) => s.syncStatus.path);
  const watched = useFontStore((s) => s.watched);
  const setNav = useFontStore((s) => s.setNav);
  const root = [synced, ...watched].find((dir) => isWithin(path, dir)) ?? path;
  const steps = folderTrail(root, path);
  return (
    <nav className="trail" aria-label="Folder">
      {steps.map((step, i) => (
        <Fragment key={step}>
          {i > 0 && <span aria-hidden="true">›</span>}
          <button
            title={step}
            aria-current={i === steps.length - 1 ? "location" : undefined}
            onClick={() => setNav({ kind: "folder", path: step })}
          >
            {i === 0 && root === synced ? "Synced folder" : folderLabel(step)}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

function Title() {
  const nav = useFontStore((s) => s.nav);
  if (nav.kind === "folder") return <Trail path={nav.path} />;
  return (
    <h1 className="view-title">
      {nav.kind === "on" ? "Active" : nav.kind === "selected" ? "Selected fonts" : "All fonts"}
    </h1>
  );
}

export function ViewHead() {
  const nav = useFontStore((s) => s.nav);
  const shown = useFontStore((s) => viewOf(s).families.length);
  const total = useFontStore((s) => viewOf(s).all.size);
  const narrowed = useFontStore(isNarrowed);
  const scanning = useFontStore((s) => s.scanning && s.phase === "ready");
  return (
    <>
      <div className="view-head">
        <SelectAllBox />
        {nav.kind === "selected" && (
          <button className="btn" onClick={() => useFontStore.getState().leaveSelected()}>
            <ArrowLeft size={16} />
            Back
          </button>
        )}
        <Title />
        <span className="spacer" />
        {scanning && <span className="view-note">Checking for changes…</span>}
        {narrowed && (
          <button
            className="link"
            onClick={() => {
              useFontStore.getState().setFilters(noFilters);
              useFontStore.setState({ search: "", tagFilter: noTags });
            }}
          >
            Show all
          </button>
        )}
        <span className="view-count tabular" aria-live="polite">
          {shown < total ? `${number(shown)} of ${plural(total, "font")}` : plural(shown, "font")}
        </span>
      </div>
      <TagFilterBar />
      <Away />
      {nav.kind === "on" && <OnStatus />}
    </>
  );
}

/** Without this, fonts in OneDrive or kDrive could be missing for no visible reason. */
function Away() {
  const paths = useFontStore(awayIn);
  if (!paths.length) return null;
  return (
    <div className="on-status">
      <div className="status-line notice">
        <CloudDownload size={16} />
        <span>
          {plural(paths.length, "font file")} {paths.length === 1 ? "is" : "are"} online-only on this PC, so you don't
          see {paths.length === 1 ? "it" : "them"} here.
        </span>
        <button className="btn" onClick={() => void download(paths)}>
          Download…
        </button>
      </div>
    </div>
  );
}

function explain({ kind, message }: SyncEntry): string {
  if (kind === "waiting") return "is being downloaded. It turns on by itself.";
  if (kind === "skipped") return "is a web font. Windows can't use it.";
  return `${kind === "cached" ? "is still on, from the last good copy." : "isn't on."} ${message ?? ""}`;
}
/** What the synced folder is doing, and anything that needs a look. */
function OnStatus() {
  const { path, running, lastSync, entries, problems } = useFontStore((s) => s.syncStatus);
  const families = useFontStore(familiesOn);
  const inBackground = useFontStore((s) => s.autostart && s.closeToTray);
  const [open, setOpen] = useState(false);
  const alone = [...families.values()].flatMap((f) => f.faces.filter((x) => x.on === "here"));
  const names = new Set(alone.map((f) => f.family));
  const odd = entries.filter((e) => e.kind !== "active");
  const wrong = odd.filter((e) => e.kind !== "skipped").length;

  return (
    <div className="on-status">
      {path ? (
        <div className="status-line">
          <FolderSync size={16} />
          <button className="path" title="Show in File Explorer" onClick={() => reveal(path)}>
            {path}
          </button>
          <span className="view-note" aria-live="polite">
            {running
              ? "Checking…"
              : lastSync
                ? `Checked at ${new Date(lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                : ""}
          </span>
          <button className="btn" disabled={running} onClick={() => void checkSynced()}>
            <RefreshCw size={14} />
            Check now
          </button>
        </div>
      ) : (
        <div className="status-line notice">
          <FolderSync size={16} />
          <span>
            Choose a folder that your sync app keeps the same on all your PCs. A font you turn on is copied there,
            and is on wherever you use that folder.
          </span>
          <button className="btn btn-primary" onClick={() => void chooseSynced()}>
            Choose folder…
          </button>
        </div>
      )}
      {path && !inBackground && (
        <div className="status-line notice">
          <span>This PC only picks up changes from your other PCs while TypeCast is open.</span>
          <button className="btn" onClick={() => void setBackground(true)}>
            Start with Windows
          </button>
        </div>
      )}
      {problems.map((text) => (
        <div key={text} className="status-line warning" role="alert">
          <AlertTriangle size={16} />
          <span>{text}</span>
        </div>
      ))}
      {odd.length > 0 && (
        <div className={`status-line${wrong ? " warning" : " notice"}`}>
          {wrong > 0 && <AlertTriangle size={16} />}
          <span>
            {plural(odd.length, "file")} in the synced folder {odd.length === 1 ? "needs" : "need"} a look.
          </span>
          <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </button>
          {open && (
            <ul>
              {odd.map((e) => (
                <li key={e.relative} title={e.relative}>
                  <b>{fileName(e.relative)}</b> {explain(e)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {names.size > 0 && (
        <div className="status-line notice">
          <span>
            {plural(names.size, "font")} {names.size === 1 ? "is" : "are"} on for this PC only.
          </span>
          <button className="btn" onClick={() => void turnOn(alone)}>
            Turn on for all PCs
          </button>
          <button className="btn" onClick={() => void turnOff(alone)}>
            Turn off
          </button>
        </div>
      )}
    </div>
  );
}

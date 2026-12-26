import { Download, FolderOpen, FolderPlus, RefreshCw, Upload, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { PillToggle } from "../design/primitives/PillToggle";
import { ipc, type OldTrashEntry } from "../lib/ipc";
import { listed, plural } from "../lib/text";
import { APP_VERSION } from "../lib/version";
import { toast } from "../design/primitives/Toast";
import { reveal } from "../state/actions";
import { confirm } from "../state/ask";
import { exportBackup, importBackup } from "../state/backup";
import { applyScale, useFontStore } from "../state/fontStore";
import { checkSynced, chooseSynced, setBackground, stopSynced } from "../state/synced";
import { exchangeTags, setTagSharing } from "../state/tags";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="set-group">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function Row({ label, hint, children, below }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; below?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      {children && <div className="set-controls">{children}</div>}
      {below && <div className="set-below">{below}</div>}
    </div>
  );
}

function Synced() {
  const { path, running } = useFontStore((s) => s.syncStatus);
  const background = useFontStore((s) => s.autostart && s.closeToTray);
  const shareTags = useFontStore((s) => s.shareTags);
  const tagError = useFontStore((s) => s.tagError);
  const shared = useFontStore((s) => !!s.tagWorkspace.share);
  return (
    <Group title="Your PCs">
      <Row
        label="Synced folder"
        hint="Fonts you turn on are copied here, and are on wherever you use the same folder. Your sync app, such as OneDrive or kDrive, does the copying between PCs. Your own files are never moved."
        below={
          path && (
            <button className="path" title="Show in File Explorer" onClick={() => reveal(path)}>
              <FolderOpen size={14} />
              {path}
            </button>
          )
        }
      >
        {path && (
          <button className="btn" disabled={running} onClick={() => void checkSynced()}>
            <RefreshCw size={14} />
            Check now
          </button>
        )}
        <button className={`btn${path ? "" : " btn-primary"}`} disabled={running} onClick={() => void chooseSynced()}>
          {path ? "Change…" : "Choose folder…"}
        </button>
        {path && (
          <button className="btn" disabled={running} onClick={() => void stopSynced()}>
            Stop…
          </button>
        )}
      </Row>
      <Row
        label="Start with Windows and keep running"
        hint="Picks up changes from your other PCs all the time. TypeCast stays in the notification area, next to the clock, when you close its window."
      >
        <PillToggle
          on={background}
          onChange={(on) => void setBackground(on)}
          label="Start with Windows and keep running"
        />
      </Row>
      <Row
        label="Share tags with your other PCs"
        hint={
          path
            ? "Keeps TypeCast-Tags.json in the synced folder. Tags on folders outside of it stay on this PC."
            : "Starts when you choose a synced folder."
        }
        below={
          tagError && (
            <p className="form-problem" role="alert">
              {tagError}{" "}
              <button className="link" onClick={() => void exchangeTags(true)}>
                Write a new one with the tags of this PC
              </button>
            </p>
          )
        }
      >
        <PillToggle
          on={shareTags && (shared || !path)}
          mixed={shareTags}
          onChange={setTagSharing}
          label="Share tags with your other PCs"
        />
      </Row>
    </Group>
  );
}

function Folders() {
  const watched = useFontStore((s) => s.watched);
  const { addFolder, removeFolder, setNav } = useFontStore.getState();
  return (
    <Group title="Font folders">
      <Row
        label="Folders on this PC"
        hint="TypeCast lists the fonts in these folders and their subfolders. The fonts of Windows are always listed."
        below={watched.map((dir) => (
          <div key={dir} className="set-folder">
            <button className="path" title="Show its fonts" onClick={() => setNav({ kind: "folder", path: dir })}>
              {dir}
            </button>
            <button
              className="nav-tool"
              aria-label={`Take ${dir} off the list`}
              title="Take off the list. The files stay."
              onClick={() => void removeFolder(dir)}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      >
        <button className="btn" onClick={() => void addFolder()}>
          <FolderPlus size={16} />
          Add folder…
        </button>
      </Row>
    </Group>
  );
}

const scales: [number | null, string][] = [
  [null, "Automatic"],
  [0.8, "80%"],
  [0.9, "90%"],
  [1, "100%"],
  [1.1, "110%"],
  [1.25, "125%"],
  [1.5, "150%"],
];
function Display() {
  const scale = useFontStore((s) => s.uiScale);
  const known = scales.some(([value]) => value === scale);
  return (
    <Group title="Display">
      <Row label="Size of the window's contents">
        <select
          className="text-input"
          aria-label="Size of the window's contents"
          value={String(scale)}
          onChange={(e) => {
            const uiScale = e.target.value === "null" ? null : Number(e.target.value);
            useFontStore.getState().setLook({ uiScale });
            void applyScale();
          }}
        >
          {!known && <option value={String(scale)}>{Math.round(scale! * 100)}%</option>}
          {scales.map(([value, label]) => (
            <option key={label} value={String(value)}>
              {label}
            </option>
          ))}
        </select>
      </Row>
    </Group>
  );
}

/** Versions before 0.26 kept deleted fonts in a Trash folder of their own. */
function OldTrash() {
  const [items, setItems] = useState<OldTrashEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () => ipc.listTrash().then(setItems, () => {});
  useEffect(() => void load(), []);
  if (!items.length) return null;
  const run = async (work: () => Promise<string[]>) => {
    setBusy(true);
    const failed = await work().catch((e) => [String(e)]);
    if (failed.length) toast.error("Some fonts are still in the old Trash.", failed.slice(0, 3).join("\n"));
    await load();
    await useFontStore.getState().rescan();
    setBusy(false);
  };
  const restore = () =>
    run(async () => {
      const failed: string[] = [];
      for (const item of items)
        await ipc.restoreFromTrash(item.id).catch((e) => failed.push(`${item.family}: ${e}`));
      return failed;
    });
  const empty = async () => {
    const text = "They'll be in the Windows Recycle Bin, where you can still get them back.";
    if (await confirm(`Send ${plural(items.length, "file")} to the Recycle Bin?`, text, "Send"))
      await run(ipc.emptyTrash);
  };
  const names = [...new Set(items.map((i) => i.family))];
  return (
    <Group title="Old Trash">
      <Row
        label={`${plural(items.length, "font file")} from an earlier version`}
        hint={`${listed(names, 6)}. TypeCast now uses the Windows Recycle Bin instead.`}
      >
        <button className="btn" disabled={busy} onClick={() => void restore()}>
          Put them back
        </button>
        <button className="btn" disabled={busy} onClick={() => void empty()}>
          Send to the Recycle Bin…
        </button>
      </Row>
    </Group>
  );
}

const shortcuts: [string[], string][] = [
  [["↑", "↓"], "Look at the next font"],
  [["Space"], "Select or deselect the open font"],
  [["Ctrl", "click"], "Select without opening"],
  [["Shift", "click"], "Select a range"],
  [["Ctrl", "A"], "Select everything in the list"],
  [["Esc"], "Close the details"],
  [["/"], "Search"],
  [["Ctrl", "wheel"], "Preview size"],
  [["Ctrl", "P"], "Print"],
  [["F5"], "Look for new fonts"],
  [["Delete"], "Delete files, after asking"],
];

export function Settings() {
  const [data, setData] = useState<string | null>(null);
  useEffect(() => void ipc.portableDir().then(setData, () => {}), []);
  return (
    <div className="settings">
      <h1>Settings</h1>
      <Synced />
      <Folders />
      <Group title="Backup">
        <Row
          label="Tags and notes"
          hint="Saves them to one file, or adds them from a backup. Backups from earlier versions work too."
        >
          <button className="btn" onClick={() => void exportBackup()}>
            <Upload size={16} />
            Save backup…
          </button>
          <button className="btn" onClick={() => void importBackup()}>
            <Download size={16} />
            Add from backup…
          </button>
        </Row>
      </Group>
      <OldTrash />
      <Display />
      <Group title="Keyboard and mouse">
        <dl className="shortcuts">
          {shortcuts.map(([keys, what]) => (
            <div key={what}>
              <dt>
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </Group>
      <Group title="About">
        <div className="about">
          <img src="/icon.png" width={48} height={48} alt="" />
          <div>
            <strong>TypeCast {APP_VERSION}</strong>
            <small>
              Based on ZFontManager © 2026 TheHolyOneZ. Free software under the GPL 3.0.
              {data && " Your tags, notes and settings are in the data folder next to the app."}
            </small>
          </div>
          {data && (
            <button className="btn" onClick={() => reveal(data)}>
              <FolderOpen size={16} />
              Show data folder
            </button>
          )}
        </div>
      </Group>
    </div>
  );
}

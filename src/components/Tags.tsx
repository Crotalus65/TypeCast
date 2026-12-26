import { Check, Copy, Download, Ellipsis, Folder, Minus, Pencil, Plus, Printer, Search, Tag, Tags, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { openMenu } from "../design/primitives/ContextMenu";
import { Dialog } from "../design/primitives/Dialog";
import { folderLabel } from "../lib/folders";
import type { Face, Family } from "../lib/library";
import { isPicked } from "../lib/selection";
import {
  ancestors,
  assign,
  colors,
  createAssigned,
  deleteLabel,
  filtering,
  folderDisplay,
  folderId,
  freshId,
  ids,
  isUntagged,
  nameKey,
  noTags,
  setLabel,
  type Evidence,
  type Label,
  type TagFilter,
} from "../lib/tagBook";
import { fileName, number, plural } from "../lib/text";
import { copyFiles, exportList, selected } from "../state/actions";
import { placeOf, tagsOf, useFontStore } from "../state/fontStore";
import { printTag } from "../state/proofs";
import { closeTags, editLabel, fileTargets, tagFamilies, tagFolder, useTagDialog, type Target } from "../state/tagDialog";
import { editTags, exportTagFile, importTagFile } from "../state/tags";

const colored = (tag: Label) => ({ "--chip": tag.color }) as CSSProperties;
const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const inOrder = (labels: Label[]) => [...labels].sort((a, b) => byName.compare(a.name, b.name));

function toggleFilter(id: string) {
  const { tagFilter: f, setTagFilter } = useFontStore.getState();
  const next = f.ids.includes(id) ? f.ids.filter((n) => n !== id) : [...f.ids, id];
  setTagFilter(next.length ? { ids: next, mode: f.mode === "all" ? "all" : "any" } : noTags);
}

// ---- Sidebar

export function TagTools() {
  const ready = useFontStore((s) => s.tagReady);
  const more = (e: MouseEvent) =>
    openMenu(e, [
      { label: "Import tags…", icon: <Download size={16} />, action: () => void importTagFile() },
      { label: "Export tags…", icon: <Upload size={16} />, action: () => void exportTagFile() },
    ]);
  return (
    <>
      <button className="nav-tool" aria-label="Import or export tags" title="Import or export tags" disabled={!ready} onClick={more}>
        <Ellipsis size={16} />
      </button>
      <button className="nav-tool" aria-label="New tag" title="New tag" disabled={!ready} onClick={() => editLabel(null)}>
        <Plus size={16} />
      </button>
    </>
  );
}

function tagMenu(e: MouseEvent, tag: Label | null) {
  const s = useFontStore.getState();
  const index = tagsOf(s);
  const faces = tag ? s.fonts.filter((f) => index.byFace.get(f)?.all.includes(tag.id)) : [];
  const files = [
    { label: "Copy files to a folder…", icon: <Copy size={16} />, disabled: !faces.length, action: () => void copyFiles(faces, tag?.name) },
    { label: "Save a list of these fonts…", icon: <Upload size={16} />, disabled: !faces.length, action: () => void exportList(faces, tag?.name) },
  ];
  openMenu(e, [
    ...(tag ? [{ label: "Edit tag…", icon: <Pencil size={16} />, action: () => editLabel(tag) }] : []),
    { label: "Print…", icon: <Printer size={16} />, action: () => printTag(tag?.id ?? null) },
    ...(tag ? files : []),
  ]);
}

export function TagsPanel() {
  const book = useFontStore((s) => s.tagWorkspace.book);
  const filter = useFontStore((s) => s.tagFilter);
  const index = useFontStore(tagsOf);
  const place = useFontStore(placeOf);
  const ready = useFontStore((s) => s.tagReady);
  const error = useFontStore((s) => s.tagError);
  const [query, setQuery] = useState("");
  const labels = useMemo(() => inOrder(book.labels), [book.labels]);
  // Families here that have the tag. "" stands for no tag at all.
  const counts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const family of place.values()) {
      const found = new Set<string>();
      for (const face of family.faces) {
        const all = index.byFace.get(face)?.all ?? [];
        all.forEach((id) => found.add(id));
        if (isUntagged(all, index.hidden)) found.add("");
      }
      for (const id of found) totals.set(id, (totals.get(id) ?? 0) + 1);
    }
    return totals;
  }, [place, index]);
  if (!ready) return <p className="nav-hint">{error || "…"}</p>;
  if (!labels.length)
    return (
      <button className="nav-hint" onClick={() => editLabel(null)}>
        Make your first tag
      </button>
    );
  const many = labels.length > 12;
  const visible = many ? labels.filter((l) => nameKey(l.name).includes(nameKey(query))) : labels;
  const untagged = filter.mode === "untagged";
  return (
    <>
      {many && (
        <label className="field tag-search">
          <Search size={14} />
          <input
            type="text"
            value={query}
            placeholder="Find a tag"
            aria-label="Find a tag"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      {visible.map((label) => {
        const on = filter.ids.includes(label.id);
        return (
          <div key={label.id} className="tag-line" style={colored(label)} onContextMenu={(e) => tagMenu(e, label)}>
            <button
              className={`nav-row${on ? " nav-active" : ""}`}
              aria-pressed={on}
              title={on ? `Stop showing only ${label.name}` : `Show only ${label.name}`}
              onClick={() => toggleFilter(label.id)}
            >
              <span className="tag-dot" />
              <span className="nav-label">{label.name}</span>
              <span className="nav-count tabular">{number(counts.get(label.id) ?? 0)}</span>
            </button>
            <button
              className="nav-tool"
              aria-label={`Edit ${label.name}`}
              title="Edit tag"
              onClick={() => editLabel(label)}
            >
              <Pencil size={13} />
            </button>
          </div>
        );
      })}
      <button
        className={`nav-row${untagged ? " nav-active" : ""}`}
        aria-pressed={untagged}
        onContextMenu={(e) => tagMenu(e, null)}
        onClick={() =>
          useFontStore.getState().setTagFilter(untagged ? noTags : { ids: [], mode: "untagged" })
        }
      >
        <span className="tag-dot tag-dot-none" />
        <span className="nav-label">Untagged</span>
        <span className="nav-count tabular">{number(counts.get("") ?? 0)}</span>
      </button>
    </>
  );
}

export function TagFilterBar() {
  const f = useFontStore((s) => s.tagFilter);
  const index = useFontStore(tagsOf);
  const set = useFontStore((s) => s.setTagFilter);
  if (!filtering(f)) return null;
  return (
    <div className="filter-bar">
      <Tags size={16} />
      {f.ids.length > 1 && (
        <div className="segments segments-text" role="group" aria-label="Fonts must have">
          {(["any", "all"] as TagFilter["mode"][]).map((mode) => (
            <button key={mode} aria-pressed={mode === f.mode} onClick={() => set({ ...f, mode })}>
              {mode === "all" ? "All of these" : "Any of these"}
            </button>
          ))}
        </div>
      )}
      {f.mode === "untagged" && <b>Untagged</b>}
      {f.ids.map((id) => {
        const label = index.byId.get(id);
        return (
          label && (
            <button
              key={id}
              className="tag-chip"
              style={colored(label)}
              title={`Stop filtering by ${label.name}`}
              onClick={() => toggleFilter(id)}
            >
              {label.name}
              <X size={12} />
            </button>
          )
        );
      })}
      <button className="link" onClick={() => set(noTags)}>
        Clear
      </button>
    </div>
  );
}

export function FolderTagButton({ path }: { path: string }) {
  const root = useFontStore((s) => s.syncStatus.path);
  const index = useFontStore(tagsOf);
  const labels = [...index.folderTags(folderId(path, root)).keys()]
    .map((id) => index.byId.get(id))
    .filter((l): l is Label => !!l);
  const names = labels.map((l) => l.name).join(", ");
  return (
    <button
      className={`nav-tool folder-tag${labels.length ? " is-tagged" : ""}`}
      aria-label={`Tag ${folderLabel(path)}`}
      title={names ? `Tags on this folder: ${names}` : "Tag this folder"}
      style={labels[0] && colored(labels[0])}
      onClick={() => tagFolder(path)}
    >
      <Tag size={13} fill={labels.length ? "currentColor" : "none"} />
    </button>
  );
}

// ---- Tags on a font

const onFamily = (id: string, rows: Evidence[]) => rows.some((r) => r.family.includes(id));
/** Tags of one family. The button acts on this family alone. */
export function FamilyTags({ family, full = false }: { family: Family; full?: boolean }) {
  const index = useFontStore(tagsOf);
  const root = useFontStore((s) => s.syncStatus.path);
  const rows = family.faces.map((f) => index.byFace.get(f)).filter((r): r is Evidence => !!r);
  // A card says so with its Hide button. The details also say where it comes from.
  const all = [...new Set(rows.flatMap((r) => r.all))].filter((id) => full || id !== index.hidden);
  // Your own tags first, then those that come from a folder.
  all.sort((a, b) => Number(onFamily(b, rows)) - Number(onFamily(a, rows)));
  const visible = full ? all : all.slice(0, 4);
  const add = () => tagFamilies(family.faces);
  return (
    <div className="tag-strip" onClick={(e) => e.stopPropagation()}>
      {visible.map((id) => {
        const label = index.byId.get(id);
        if (!label) return null;
        const own = onFamily(id, rows);
        const from = [...new Set(rows.map((r) => r.folders.get(id)).filter((k): k is string => !!k))];
        const some = rows.filter((r) => r.all.includes(id)).length;
        const origin = own
          ? "On every style of this family"
          : from.length
            ? `From the folder ${from.map((k) => folderDisplay(k, root)).join(", ")}`
            : `On ${some} of ${plural(rows.length, "file")}`;
        return (
          <span key={id} className="tag-chip" style={colored(label)} title={origin}>
            {!own && from.length > 0 && <Folder size={11} />}
            <button title={`${origin}. Click to show only ${label.name}.`} onClick={() => toggleFilter(id)}>
              {label.name}
            </button>
            {own && (
              <button
                className="tag-remove"
                aria-label={`Take ${label.name} off ${family.name}`}
                title={`Take ${label.name} off ${family.name}`}
                onClick={() => void editTags((b) => assign(b, "family", [family.name], id, false))}
              >
                <X size={11} />
              </button>
            )}
          </span>
        );
      })}
      {all.length > visible.length && (
        <button className="tag-add" onClick={add}>
          +{all.length - visible.length}
        </button>
      )}
      <button className="tag-add" aria-label={`Tag ${family.name}`} title={`Tag ${family.name}`} onClick={add}>
        <Plus size={12} />
        Tag
      </button>
    </div>
  );
}

export function TagDots({ family }: { family: Family }) {
  const index = useFontStore(tagsOf);
  const all = new Set(family.faces.flatMap((f) => index.byFace.get(f)?.all ?? []));
  const labels = [...all].map((id) => index.byId.get(id)).filter((l): l is Label => !!l);
  if (!labels.length) return null;
  return (
    <span className="tag-dots" title={labels.map((l) => l.name).join(", ")}>
      {labels.slice(0, 5).map((l) => (
        <i key={l.id} style={{ background: l.color }} />
      ))}
    </span>
  );
}

// ---- Windows

function EditLabel({ label }: { label: Label | null }) {
  const labels = useFontStore((s) => s.tagWorkspace.book.labels);
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState(label?.color ?? colors[labels.length % colors.length]);
  const [deleting, setDeleting] = useState(false);
  const taken = labels.some((l) => l.id !== label?.id && nameKey(l.name) === nameKey(name));
  const fine = !!name.trim() && !taken;
  const save = async () => {
    const done = await editTags((book) =>
      deleting ? deleteLabel(book, label!.id) : setLabel(book, name, color, label?.id),
    );
    if (done) closeTags();
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (fine || deleting) void save();
      }}
    >
      <h2 id="dialog-title">{deleting ? `Delete ${label!.name}?` : label ? "Edit tag" : "New tag"}</h2>
      {deleting ? (
        <p>The tag comes off every font and folder. The fonts themselves stay.</p>
      ) : (
        <>
          <input
            type="text"
            className="text-input"
            data-first=""
            value={name}
            maxLength={80}
            placeholder="Name"
            aria-label="Name of the tag"
            onChange={(e) => setName(e.target.value)}
          />
          {taken && <p className="form-problem">You already have a tag with that name.</p>}
          <div className="swatches">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                style={{ background: c }}
                aria-label={c}
                aria-pressed={c.toLowerCase() === color.toLowerCase()}
                onClick={() => setColor(c)}
              >
                {c.toLowerCase() === color.toLowerCase() && <Check size={14} strokeWidth={3} />}
              </button>
            ))}
          </div>
          <label className="own-color">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            Another color
          </label>
        </>
      )}
      <footer>
        {label && !deleting && (
          <button type="button" className="btn btn-plain danger" onClick={() => setDeleting(true)}>
            Delete tag…
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={closeTags}>
          Cancel
        </button>
        <button className={`btn ${deleting ? "btn-danger" : "btn-primary"}`} disabled={!deleting && !fine}>
          {deleting ? "Delete" : "Save"}
        </button>
      </footer>
    </form>
  );
}

function titleOf(target: Target) {
  if (target.scope === "folder") return `Tag the folder ${folderLabel(target.path)}`;
  if (target.scope === "file") return `Tag ${fileName(target.path)}`;
  return `Tag ${target.keys.length === 1 ? target.keys[0] : plural(target.keys.length, "font")}`;
}
const hints = {
  family: "Applies to every style, wherever its files are.",
  file: "Follows this file when you move or rename it. Exact copies get the tag too.",
  folder: "Every font in this folder and its subfolders gets the tag, now and later.",
};

function Picker({ initial, onChange }: { initial: Target; onChange: () => void }) {
  const book = useFontStore((s) => s.tagWorkspace.book);
  const root = useFontStore((s) => s.syncStatus.path);
  const index = useFontStore(tagsOf);
  // Opened from a card that is ticked along with others: easy to mix up.
  const others = useFontStore((s) => {
    if (initial.scope !== "family" || initial.fromSelection || s.selection.size < 2) return 0;
    const family = placeOf(s).get(initial.keys[0]);
    return family && isPicked(s.selection, family) ? s.selection.size : 0;
  });
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const [choice, setChoice] = useState(0);
  const [saving, setSaving] = useState(false);
  const options = useMemo((): Target[] => {
    if (initial.scope !== "family") return [initial];
    const files = fileTargets(initial.faces);
    if (initial.keys.length === 1) return files.length > 1 ? [initial, ...files] : [initial];
    return [initial, { scope: "file", keys: files.flatMap((f) => f.keys), faces: initial.faces, path: "" }];
  }, [initial]);
  const target = options[choice] ?? initial;
  const assigned = book[target.scope];

  // Tags that are there already, from a folder or on the whole family.
  const given = useMemo(() => {
    const found = new Map<string, string>();
    if (target.scope === "folder") {
      for (const parent of ancestors(target.keys[0]).slice(1))
        for (const id of ids(book.folder, parent))
          if (!found.has(id)) found.set(id, `From ${folderDisplay(parent, root)}`);
      return found;
    }
    const rows = target.faces.map((f: Face) => index.byFace.get(f)).filter((r): r is Evidence => !!r);
    for (const id of rows[0]?.all ?? []) {
      if (rows.every((r) => r.folders.has(id)))
        found.set(id, `From ${folderDisplay(rows[0].folders.get(id)!, root)}`);
      else if (target.scope === "file" && rows.every((r) => r.family.includes(id)))
        found.set(id, "On the whole family");
    }
    return found;
  }, [book, index, root, target]);

  const q = nameKey(text);
  const labels = inOrder(book.labels).filter((l) => nameKey(l.name).includes(q));
  const exact = labels.findIndex((l) => nameKey(l.name) === q);
  if (exact > 0) labels.unshift(...labels.splice(exact, 1));
  const create = !!q && exact === -1;
  const rows = labels.length + Number(create);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [at, q]);

  const count = (id: string) => target.keys.filter((k) => ids(assigned, k).includes(id)).length;
  const choose = async (label?: Label) => {
    if (saving || (!label && !create) || (label && !count(label.id) && given.has(label.id))) return;
    setSaving(true);
    const id = label?.id ?? freshId();
    const done = await editTags((b) =>
      label
        ? assign(b, target.scope, target.keys, id, count(id) < target.keys.length)
        : createAssigned(b, target.scope, target.keys, text, colors[b.labels.length % colors.length], id),
    );
    setSaving(false);
    if (!done) return;
    onChange();
    setText("");
    setAt(0);
  };

  return (
    <>
      <h2 id="dialog-title">{titleOf(initial)}</h2>
      {initial.scope === "family" && initial.keys.length > 1 && (
        <p className="tag-names" tabIndex={0}>
          {initial.keys.join(", ")}
        </p>
      )}
      {others > 0 && (
        <p>
          <button
            className="link"
            onClick={() => {
              closeTags();
              void selected.tag();
            }}
          >
            Tag all {others} selected fonts instead
          </button>
        </p>
      )}
      {options.length > 1 && (
        <select
          className="text-input"
          value={choice}
          aria-label="What gets the tag"
          onChange={(e) => {
            setChoice(Number(e.target.value));
            setAt(0);
          }}
        >
          {options.map((o, i) => (
            <option key={i} value={i}>
              {o.scope === "family"
                ? initial.keys.length === 1
                  ? "The whole family"
                  : "The whole families"
                : o.keys.length > 1
                  ? `Only these ${number(o.keys.length)} files`
                  : `Only ${fileName((o as { path: string }).path)}`}
            </option>
          ))}
        </select>
      )}
      <input
        type="text"
        className="text-input"
        data-first=""
        value={text}
        maxLength={80}
        placeholder="Find a tag, or type a new one"
        aria-label="Find a tag, or type a new one"
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.repeat) {
            e.preventDefault();
            if (rows) void choose(labels[at - Number(create)]);
          } else if (rows && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setAt((at + (e.key === "ArrowDown" ? 1 : -1) + rows) % rows);
          }
        }}
      />
      <div className="tag-choices">
        {create && (
          <button ref={at === 0 ? active : null} className={at === 0 ? "is-at" : ""} onClick={() => void choose()}>
            <Plus size={16} />
            <span className="menu-label">
              New tag <b>{text.trim()}</b>
            </span>
          </button>
        )}
        {!rows && <p>You have no tags yet. Type a name and press Enter.</p>}
        {labels.map((label, i) => {
          const n = count(label.id);
          const all = n === target.keys.length;
          const from = n ? undefined : given.get(label.id);
          const here = at === i + Number(create);
          return (
            <button
              key={label.id}
              ref={here ? active : null}
              className={here ? "is-at" : ""}
              style={colored(label)}
              role="checkbox"
              aria-checked={all || !!from ? true : n ? "mixed" : false}
              disabled={!!from}
              onClick={() => void choose(label)}
            >
              <span className={`select-box${n || from ? " select-box-on" : ""}`}>
                {n && !all ? <Minus size={12} strokeWidth={2.75} /> : <Check size={12} strokeWidth={2.75} />}
              </span>
              <span className="tag-dot" />
              <span className="menu-label">
                {label.name}
                {(from || (n > 0 && !all)) && <small>{from ?? `On ${n} of ${number(target.keys.length)}`}</small>}
              </span>
            </button>
          );
        })}
      </div>
      <footer>
        <small>{hints[target.scope]}</small>
        <button className="btn btn-primary" onClick={closeTags} disabled={saving}>
          Done
        </button>
      </footer>
    </>
  );
}

export function TagDialog() {
  const dialog = useTagDialog((s) => s.dialog);
  // The selection has done its job once a tag has been set for it.
  const changed = useRef(false);
  const pick = dialog && "pick" in dialog ? dialog.pick : null;
  useEffect(() => {
    changed.current = false;
    if (!pick || pick.scope !== "family" || !pick.fromSelection) return;
    return () => {
      if (changed.current) useFontStore.getState().clearSelection();
    };
  }, [pick]);
  if (!dialog) return null;
  return (
    <Dialog className="tag-dialog" onClose={closeTags}>
      {pick ? <Picker initial={pick} onChange={() => (changed.current = true)} /> : <EditLabel label={(dialog as { edit: Label | null }).edit} />}
    </Dialog>
  );
}

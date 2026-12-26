import {
  ArrowUpDown,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Filter,
  LayoutGrid,
  List,
  Printer,
  RotateCcw,
  Search,
  Type,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Classification, FontFormat } from "../lib/ipc";
import { featureNames, scriptNames } from "../lib/names";
import { printCurrent } from "../state/actions";
import {
  countFilters,
  DEFAULT_SAMPLE,
  noFilters,
  SIZES,
  useFontStore,
  type SortMode,
} from "../state/fontStore";

/** A button with a panel below it. Esc and a click elsewhere close it. */
function DropDown({
  label,
  button,
  className = "",
  children,
}: {
  label: string;
  button: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [open]);
  return (
    <div
      ref={ref}
      className="drop"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }}
    >
      <button
        className={`btn${className || " btn-icon"}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && <div className="drop-panel">{children(() => setOpen(false))}</div>}
    </div>
  );
}

const sorts: Record<SortMode, string> = {
  name: "Name",
  styles: "Number of styles",
  size: "File size",
  glyphs: "Number of glyphs",
};
function SortMenu() {
  const sort = useFontStore((s) => s.sort);
  const setLook = useFontStore((s) => s.setLook);
  return (
    <DropDown label={`Sorted by ${sorts[sort].toLowerCase()}`} button={<ArrowUpDown size={16} />}>
      {(close) =>
        (Object.keys(sorts) as SortMode[]).map((mode) => (
          <button
            key={mode}
            className="menu-item"
            role="menuitemradio"
            aria-checked={mode === sort}
            onClick={() => {
              setLook({ sort: mode });
              close();
            }}
          >
            <span className="menu-icon">{mode === sort && <Check size={16} />}</span>
            <span className="menu-label">{sorts[mode]}</span>
          </button>
        ))
      }
    </DropDown>
  );
}

const classNames: [Classification, string][] = [
  ["serif", "Serif"],
  ["sans", "Sans"],
  ["mono", "Mono"],
  ["display", "Display"],
  ["script", "Script"],
];
const formatNames: [FontFormat, string][] = [
  ["otf", "OpenType"],
  ["ttf", "TrueType"],
  ["woff", "WOFF"],
  ["woff2", "WOFF2"],
];
const sources = [
  ["all", "All"],
  ["yours", "Yours"],
  ["other", "Other programs"],
  ["os", "OS"],
] as const;
const wantedFeatures = ["smcp", "onum", "swsh", "salt", "dlig", "frac"];

const flip = <T,>(list: T[], item: T) =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
function FilterMenu() {
  const f = useFontStore((s) => s.filters);
  const searching = useFontStore((s) => !!s.filters.character && !s.characterPaths);
  const set = useFontStore((s) => s.setFilters);
  const count = countFilters(f);
  const chip = (key: string, label: string, on: boolean, toggle: () => void) => (
    <button key={key} className="chip" aria-pressed={on} onClick={toggle}>
      {label}
    </button>
  );
  return (
    <DropDown
      label={count ? `Filters (${count} on)` : "Filters"}
      className={count ? " btn-on" : ""}
      button={
        <>
          <Filter size={16} />
          {count > 0 && <span className="tabular">{count}</span>}
        </>
      }
    >
      {() => (
        <div className="filters">
          <h3>Show</h3>
          <div>{sources.map(([id, name]) => chip(id, name, f.source === id, () => set({ source: id })))}</div>
          <h3>Kind</h3>
          <div>
            {classNames.map(([id, name]) =>
              chip(id, name, f.classes.includes(id), () => set({ classes: flip(f.classes, id) })),
            )}
          </div>
          <h3>Languages</h3>
          <div>
            {Object.entries(scriptNames).map(([id, name]) =>
              chip(id, name, f.scripts.includes(id), () => set({ scripts: flip(f.scripts, id) })),
            )}
          </div>
          <h3>Format</h3>
          <div>
            {formatNames.map(([id, name]) =>
              chip(id, name, f.formats.includes(id), () => set({ formats: flip(f.formats, id) })),
            )}
            {chip("variable", "Variable", f.variable, () => set({ variable: !f.variable }))}
          </div>
          <h3>Has</h3>
          <div>
            {wantedFeatures.map((id) =>
              chip(id, featureNames[id], f.features.includes(id), () =>
                set({ features: flip(f.features, id) }),
              ),
            )}
            <label className="character">
              The character
              <input
                value={f.character}
                aria-label="Has the character"
                spellCheck={false}
                onChange={(e) => set({ character: [...e.target.value.trim()].pop() ?? "" })}
              />
              {searching && "Searching…"}
            </label>
          </div>
          {count > 0 && (
            <button className="btn" onClick={() => set(noFilters)}>
              Clear filters
            </button>
          )}
        </div>
      )}
    </DropDown>
  );
}

export function TopBar() {
  const search = useFontStore((s) => s.search);
  const setSearch = useFontStore((s) => s.setSearch);
  const sampleText = useFontStore((s) => s.sampleText);
  const uppercase = useFontStore((s) => s.uppercase);
  const sizeIndex = useFontStore((s) => s.sizeIndex);
  const viewMode = useFontStore((s) => s.viewMode);
  const expandStyles = useFontStore((s) => s.expandStyles);
  const setLook = useFontStore((s) => s.setLook);
  const picked = useFontStore((s) => s.selection.size > 0);
  const printLabel = picked ? "Print the selected fonts (Ctrl+P)" : "Print this list (Ctrl+P)";
  return (
    <header className="topbar">
      <div className="field topbar-search">
        <Search size={15} />
        <input
          id="global-search"
          type="text"
          value={search}
          placeholder="Search"
          aria-label="Search fonts, tags and notes"
          spellCheck={false}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            if (search) setSearch("");
            else e.currentTarget.blur();
          }}
        />
        {search && (
          <button className="field-btn" aria-label="Clear search" title="Clear search" onClick={() => setSearch("")}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="field topbar-sample">
        <Type size={15} />
        <input
          type="text"
          value={sampleText}
          placeholder="Font name"
          aria-label="Sample text"
          title="The text that previews show. Leave it empty to show each font's name."
          spellCheck={false}
          onChange={(e) => setLook({ sampleText: e.target.value })}
        />
        {sampleText !== DEFAULT_SAMPLE && (
          <button
            className="field-btn"
            aria-label="Bring back the standard sentence"
            title="Bring back the standard sentence"
            onClick={() => setLook({ sampleText: DEFAULT_SAMPLE })}
          >
            <RotateCcw size={13} />
          </button>
        )}
        <button
          className="field-btn case-toggle"
          aria-label="Show in capitals"
          title="Show in capitals"
          aria-pressed={uppercase}
          onClick={() => setLook({ uppercase: !uppercase })}
        >
          AA
        </button>
      </div>
      <span className="topbar-break" />
      <label
        className="slider topbar-size"
        title="Preview size (Ctrl+wheel)"
        style={{ "--fill": `${(sizeIndex / (SIZES.length - 1)) * 100}%` } as CSSProperties}
      >
        <input
          type="range"
          min={0}
          max={SIZES.length - 1}
          value={sizeIndex}
          aria-label="Preview size"
          onChange={(e) => setLook({ sizeIndex: Number(e.target.value) })}
        />
        <span className="tabular">{SIZES[sizeIndex]} px</span>
      </label>
      <FilterMenu />
      <SortMenu />
      <button className="btn btn-icon" aria-label={printLabel} title={printLabel} onClick={printCurrent}>
        <Printer size={16} />
      </button>
      {viewMode === "grid" && (
        <button
          className={`btn btn-icon${expandStyles ? " btn-on" : ""}`}
          aria-pressed={expandStyles}
          aria-label={expandStyles ? "Show one line per font" : "Show every style"}
          title={expandStyles ? "Show one line per font" : "Show every style"}
          onClick={() => setLook({ expandStyles: !expandStyles })}
        >
          {expandStyles ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
        </button>
      )}
      <div className="segments" role="group" aria-label="Layout">
        {(["grid", "list"] as const).map((mode) => (
          <button
            key={mode}
            aria-pressed={viewMode === mode}
            aria-label={mode === "grid" ? "Previews" : "Compact list"}
            title={mode === "grid" ? "Previews" : "Compact list"}
            onClick={() => setLook({ viewMode: mode })}
          >
            {mode === "grid" ? <LayoutGrid size={16} /> : <List size={16} />}
          </button>
        ))}
      </div>
    </header>
  );
}

import { AlertTriangle, FolderOpen, Pilcrow, Printer, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useFontCss } from "../lib/fontLoader";
import { useInkPadding } from "../lib/inkFit";
import { ipc, type License } from "../lib/ipc";
import {
  clashesFor,
  formatLabel,
  isDeletable,
  lockOf,
  mainStyle,
  previewText,
  resting,
  sourcePath,
  type Clash,
  type Face,
  type Family,
  type Lock,
  type Style,
} from "../lib/library";
import { classifyLicense } from "../lib/license";
import { axisNames, classNames, featureName, scriptNames } from "../lib/names";
import { bytes, fileName, number, plural } from "../lib/text";
import { copyText, deleteFiles, revealFace, useInstead } from "../state/actions";
import { GLYPH, openedFamily, PANEL, useFontStore } from "../state/fontStore";
import { print } from "../state/proofs";
import { showSample } from "../state/sample";
import { FormatBadge, OnSwitch } from "./FamilyCard";
import { FamilyTags } from "./Tags";

const STRIP = "ABCDEFGHIJKLM abcdefghijklm 0123456789 ?!&";
const SIZES = [14, 20, 28, 40, 56];
const GLYPHS_AT_ONCE = 512;
/** A Chinese font can have 40,000. All of them together would block the window. */
const GLYPHS_MORE = 4096;

function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="part">
      <h3>
        {title}
        {note && <small>{note}</small>}
      </h3>
      {children}
    </section>
  );
}

function SampleLine({ fontFamily, text, size, look }: { fontFamily: string | null; text: string; size: number; look: CSSProperties }) {
  const ink = useInkPadding(fontFamily, text, size, 1.2);
  return (
    <p className="size-line" style={{ ...look, ...ink, fontSize: size }}>
      <span className="size-number tabular">{size}</span>
      {text}
    </p>
  );
}

const states = {
  on: ["On", "On every PC that uses your synced folder."],
  here: ["On for this PC only", "Use the switch to turn it on for all your PCs."],
  off: ["Off", "Other apps don't see this font."],
  web: ["Web font", "Windows can't use WOFF and WOFF2 files as desktop fonts."],
};
const locked: Record<Lock, [string, string]> = {
  os: ["Always on", "This font is part of Windows."],
  other: [
    "On, from another program",
    "It is in the Windows fonts folder, so TypeCast can't turn it off. For a switch, keep a copy in one of your own folders and uninstall the font in the other program or in Windows Settings.",
  ],
};
function OnRow({ family }: { family: Family }) {
  const lock = lockOf(family.faces);
  const [title, text] =
    family.state === "some"
      ? [`${family.onCount} of ${family.switchable} styles are on`, "The switch turns the rest on. You can also switch single styles below."]
      : family.state === "windows"
        ? locked[lock ?? "os"]
        : family.state === "off" && lock
          ? ["Your own files are off", "The styles without a switch are always on."]
          : states[family.state];
  return (
    <section className="on-row">
      <div>
        <strong>{title}</strong>
        <small>{text}</small>
      </div>
      <OnSwitch family={family} />
    </section>
  );
}

function StyleList({ family, current }: { family: Family; current: Style }) {
  return (
    <div className="style-list">
      {family.styles.map((style) => (
        <StyleRow key={style.key} family={family} style={style} current={style === current} />
      ))}
    </div>
  );
}
function StyleRow({ family, style, current }: { family: Family; style: Style; current: boolean }) {
  const { fontFamily } = useFontCss(style.lead);
  return (
    <div className={`style-row${current ? " is-current" : ""}`}>
      <button
        aria-pressed={current}
        style={{ fontFamily: fontFamily ?? undefined }}
        onClick={() => useFontStore.getState().open(family.name, style.key)}
      >
        {style.style}
      </button>
      <small>{formatLabel(style.formats)}</small>
      {family.styles.length > 1 && <OnSwitch family={family} style={style} />}
    </div>
  );
}

function Slider({ name, min, max, step, value, shown, onChange, onReset }: {
  name: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown: string;
  onChange: (v: number) => void;
  onReset?: () => void;
}) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <label className="slider" style={{ "--fill": `${fill}%` } as CSSProperties}>
      <span>{name}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
      />
      <span className="tabular">{shown}</span>
    </label>
  );
}

const usual = new Set(["liga", "calt"]);
function Features({ tags, changed, onChange }: { tags: string[]; changed: Record<string, boolean>; onChange: (next: Record<string, boolean>) => void }) {
  return (
    <div className="chips">
      {tags.map((tag) => {
        const on = changed[tag] ?? usual.has(tag);
        return (
          <button
            key={tag}
            className="chip"
            aria-pressed={on}
            title={tag}
            onClick={() => {
              const { [tag]: _, ...rest } = changed;
              onChange(!on === usual.has(tag) ? rest : { ...rest, [tag]: !on });
            }}
          >
            {featureName(tag)}
          </button>
        );
      })}
    </div>
  );
}

function Glyphs({ face, look }: { face: Face; look: CSSProperties }) {
  const size = useFontStore((s) => s.glyphSize);
  const setLook = useFontStore((s) => s.setLook);
  const [codes, setCodes] = useState<number[] | null>(null);
  const [shown, setShown] = useState(GLYPHS_AT_ONCE);
  useEffect(() => {
    let current = true;
    setCodes(null);
    setShown(GLYPHS_AT_ONCE);
    ipc
      .getCharset(face.previewPath ?? face.path, face.faceIndex)
      .catch(() => [])
      .then((list) => current && setCodes(list));
    return () => {
      current = false;
    };
  }, [face.id, face.contentHash]);
  if (!codes) return <div className="skeleton" style={{ height: 120 }} />;
  if (!codes.length) return <p className="quiet">This file has no list of its characters.</p>;
  return (
    <>
      <Slider
        name="Size"
        {...GLYPH}
        step={4}
        value={size}
        shown={`${size} px`}
        onChange={(glyphSize) => setLook({ glyphSize })}
        onReset={() => setLook({ glyphSize: GLYPH.start })}
      />
      <div className="glyphs" style={{ ...look, "--glyph": `${size}px` } as CSSProperties}>
        {codes.slice(0, shown).map((code) => {
          const char = String.fromCodePoint(code);
          const name = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
          return (
            <button key={code} title={name} aria-label={`Copy ${name}`} onClick={() => copyText(char, `“${char}” (${name})`)}>
              {char}
            </button>
          );
        })}
      </div>
      {codes.length > shown && (
        <button className="btn" onClick={() => setShown(shown + GLYPHS_MORE)}>
          {codes.length <= shown + GLYPHS_MORE
            ? `Show all ${number(codes.length)}`
            : `Show ${number(GLYPHS_MORE)} more of ${number(codes.length)}`}
        </button>
      )}
    </>
  );
}

function Clashes({ clashes }: { clashes: Clash[] }) {
  const live = clashes.some((c) => c.live);
  return (
    <section className={`part clash${live ? " is-live" : ""}`}>
      <h3>
        {live && <AlertTriangle size={15} />}
        {live ? "Two versions are on" : "More than one version"}
      </h3>
      <p>
        {live
          ? "Different files of the same font are on, so other apps may show either one. Choose which to keep on."
          : "Your folders hold different files of the same font. Turn on one of them at most."}
      </p>
      {clashes.map((clash) => (
        <div key={clash.name} className="clash-group">
          <strong>{clash.name}</strong>
          {clash.files.map((face) => (
            <div key={face.id} className="clash-file">
              <button className="path" title={`Show ${sourcePath(face)} in File Explorer`} onClick={() => revealFace(face)}>
                {sourcePath(face)}
              </button>
              <small>
                {bytes(face.fileSize)}
                {face.on === "windows" ? (face.partOfWindows ? " · OS" : " · Other program") : face.on !== "off" ? " · On" : ""}
              </small>
              {face.on !== "windows" && (clash.live || face.on === "off") && (
                <button className="btn" onClick={() => void useInstead(face, clash.files.filter((f) => f !== face))}>
                  Use this one
                </button>
              )}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function Notes({ family }: { family: string }) {
  const saved = useFontStore((s) => s.notes[family] ?? "");
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [family, saved]);
  return (
    <textarea
      className="text-input"
      rows={2}
      value={draft}
      placeholder="For example: only for the book cover"
      aria-label={`Notes on ${family}`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== saved && void useFontStore.getState().setNote(family, draft)}
    />
  );
}

const licenseKinds = { open: "Probably an open license", restrictive: "Probably has limits", unknown: "License" };
function LicenseText({ face }: { face: Face }) {
  const [license, setLicense] = useState<License | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let current = true;
    setLicense(null);
    setAll(false);
    ipc
      .getLicense(face.previewPath ?? face.path, face.faceIndex)
      .then((found) => current && setLicense(found))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [face.id, face.contentHash]);
  if (!license?.text && !license?.url) return null;
  const text = license.text ?? "";
  return (
    <Part title={licenseKinds[classifyLicense(text)]} note="From the font file">
      {license.url && <p className="path-text">{license.url}</p>}
      <p className="license">{all || text.length <= 200 ? text : `${text.slice(0, 200)}…`}</p>
      {text.length > 200 && (
        <button className="link" onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all of it"}
        </button>
      )}
    </Part>
  );
}

function Facts({ family, face }: { family: Family; face: Face }) {
  const files = [...new Map(family.faces.map((f) => [sourcePath(f), f])).values()];
  const kind = classNames[family.classification];
  const scripts = family.scripts.map((s) => scriptNames[s] ?? s).join(", ");
  return (
    <dl className="facts">
      <dt>Format</dt>
      <dd>{formatLabel(family.formats)}</dd>
      {kind && (
        <>
          <dt>Kind</dt>
          <dd>{kind}</dd>
        </>
      )}
      {scripts && (
        <>
          <dt>Languages</dt>
          <dd>{scripts}</dd>
        </>
      )}
      <dt>Glyphs</dt>
      <dd>{number(family.glyphCount)}</dd>
      <dt>Size</dt>
      <dd>{bytes(family.totalSize)}</dd>
      {family.foundry && (
        <>
          <dt>Foundry</dt>
          <dd>{family.foundry}</dd>
        </>
      )}
      {face.postscriptName && (
        <>
          <dt>PostScript</dt>
          <dd>
            <button className="path" title="Click to copy" onClick={() => copyText(face.postscriptName!, "PostScript name")}>
              {face.postscriptName}
            </button>
          </dd>
        </>
      )}
      <dt>{files.length === 1 ? "File" : "Files"}</dt>
      <dd>
        {files.map((f) => (
          <button key={f.id} className="path" title={`Show ${sourcePath(f)} in File Explorer`} onClick={() => revealFace(f)}>
            <FolderOpen size={12} />
            {files.length === 1 ? sourcePath(f) : fileName(sourcePath(f))}
          </button>
        ))}
      </dd>
    </dl>
  );
}

function Details({ family }: { family: Family }) {
  const styleKey = useFontStore((s) => s.openedStyle);
  const sampleText = useFontStore((s) => s.sampleText);
  const uppercase = useFontStore((s) => s.uppercase);
  const clashes = useFontStore((s) => clashesFor(s.fonts).get(family.name));
  const style = family.styles.find((s) => s.key === styleKey) ?? mainStyle(family);
  const face = style.lead;
  const { fontFamily, failed } = useFontCss(face);
  const [axes, setAxes] = useState<Record<string, number>>({});
  const [features, setFeatures] = useState<string[]>([]);
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let current = true;
    setAxes({});
    setFeatures([]);
    setChanged({});
    ipc
      .getFeatures(face.previewPath ?? face.path, face.faceIndex)
      .then((tags) => current && setFeatures(tags.filter((tag) => featureName(tag))))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [face.id, face.contentHash]);

  const look = useMemo(
    (): CSSProperties => ({
      fontFamily: fontFamily ?? undefined,
      fontVariationSettings: Object.keys(axes).length
        ? Object.entries(axes)
            .map(([tag, value]) => `"${tag}" ${value}`)
            .join(", ")
        : undefined,
      fontFeatureSettings: Object.keys(changed).length
        ? Object.entries(changed)
            .map(([tag, on]) => `"${tag}" ${on ? 1 : 0}`)
            .join(", ")
        : undefined,
    }),
    [fontFamily, axes, changed],
  );
  const heroInk = useInkPadding(fontFamily, "Aa", 64, 1.1);
  const text = previewText(sampleText, family.name, uppercase);

  return (
    <>
      <header className="detail-head">
        <button className="detail-name" title="Click to copy the name" onClick={() => copyText(family.name, "Name")}>
          {family.name}
        </button>
        <FormatBadge family={family} />
        <span className="spacer" />
        <button className="nav-tool" aria-label="Close details" title="Close (Esc)" onClick={() => useFontStore.getState().open(null)}>
          <X size={16} />
        </button>
      </header>
      <div className="detail-scroll">
        <section className="specimen">
          <span className="specimen-hero" style={{ ...look, ...heroInk }}>
            {failed ? "?" : "Aa"}
          </span>
          <span>
            <strong>{style.style}</strong>
            <small>
              {family.isVariable && family.styles.length === 1 ? "All in one file" : plural(family.styles.length, "style")}
            </small>
          </span>
          <p style={look}>{failed ? "This file has no preview. It may be damaged." : STRIP}</p>
        </section>
        <OnRow family={family} />
        {clashes && <Clashes clashes={clashes} />}
        <FamilyTags family={family} full />
        {family.styles.length > 1 && (
          <Part title="Styles">
            <StyleList family={family} current={style} />
          </Part>
        )}
        {!failed && (
          <Part title="Sizes" note={style.style}>
            <div className="sizes">
              {SIZES.map((size) => (
                <SampleLine key={size} fontFamily={fontFamily} text={text} size={size} look={look} />
              ))}
            </div>
            <button className="btn" onClick={() => showSample(family, style)}>
              <Pilcrow size={16} />
              Sample paragraph…
            </button>
          </Part>
        )}
        {face.isVariable && face.axes.length > 0 && (
          <Part
            title="Variable font"
            note={
              Object.keys(axes).length > 0 && (
                <button className="link" onClick={() => setAxes({})}>
                  <RotateCcw size={12} /> Reset
                </button>
              )
            }
          >
            {face.axes.map((axis) => {
              const value = axes[axis.tag] ?? resting(axis);
              // Browsers match the optical size to the type size by themselves.
              const auto = axis.tag === "opsz" && !(axis.tag in axes);
              return (
                <Slider
                  key={axis.tag}
                  name={axisNames[axis.tag] ?? axis.tag}
                  min={axis.min}
                  max={axis.max}
                  step={(axis.max - axis.min) / 200 || 1}
                  value={value}
                  shown={auto ? "Auto" : String(Math.round(value * 10) / 10)}
                  onChange={(v) => setAxes({ ...axes, [axis.tag]: v })}
                />
              );
            })}
          </Part>
        )}
        {features.length > 0 && (
          <Part title="Features">
            <Features tags={features} changed={changed} onChange={setChanged} />
          </Part>
        )}
        <Part title="Characters" note="Click one to copy it">
          <Glyphs face={face} look={look} />
        </Part>
        <Part title="About this font">
          <Facts family={family} face={face} />
        </Part>
        <Part title="Notes">
          <Notes family={family.name} />
        </Part>
        <LicenseText face={face} />
        <div className="detail-actions">
          <button className="btn" onClick={() => print(family.name, family.faces)}>
            <Printer size={16} />
            Print…
          </button>
          {family.faces.some(isDeletable) && (
            <button className="btn btn-plain danger" onClick={() => void deleteFiles(family.faces)}>
              <Trash2 size={16} />
              Delete files…
            </button>
          )}
        </div>
      </div>
    </>
  );
}

export function DetailPanel() {
  const family = useFontStore(openedFamily);
  const width = useFontStore((s) => s.panelWidth);
  const setLook = useFontStore((s) => s.setLook);
  if (!family) return null;
  function resize(e: PointerEvent<HTMLDivElement>) {
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const move = (ev: globalThis.PointerEvent) => setLook({ panelWidth: window.innerWidth - ev.clientX });
    bar.addEventListener("pointermove", move);
    bar.addEventListener("lostpointercapture", () => bar.removeEventListener("pointermove", move), { once: true });
  }
  return (
    <aside className="detail" style={{ width }} aria-label={`About ${family.name}`}>
      <div
        className="edge edge-left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the details"
        onPointerDown={resize}
        onDoubleClick={() => setLook({ panelWidth: PANEL.start })}
      />
      <Details key={family.name} family={family} />
    </aside>
  );
}

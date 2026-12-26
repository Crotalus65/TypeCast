import { ipc } from "./ipc";
import { faceLabel, sourcePath, type Face } from "./library";
import { MISSING, missingFrom } from "./missing";
import { alphabet, describeGlyph } from "./proofModel";
import { upTo } from "./sampleText";
import { plural } from "./text";

export type Sample = { sentence: string; body: string; points: number };
export type Page = { element: HTMLElement; warnings: string[]; remove: () => void };
const unreadable = "This font file can't be previewed";
let next = 0;
const line = (cls: string, text: string) => {
  const el = document.createElement("p");
  el.className = cls;
  el.textContent = text;
  return el;
};
const aborted = () => new DOMException("Cancelled", "AbortError");
function check(signal: AbortSignal) {
  if (signal.aborted) throw aborted();
}
type Loaded = { font: FontFace; repaired: boolean };
async function fontFor(face: Face, repaired: boolean, signal: AbortSignal): Promise<Loaded> {
  check(signal);
  const data = await ipc.proofData(face, repaired);
  check(signal);
  // Isolated names prevent installed fonts and earlier pages with the
  // same family name from influencing the proof.
  const font = new FontFace("TypeCastProof" + ++next, data);
  try {
    await font.load();
    return { font, repaired };
  } catch {
    if (!repaired) return await fontFor(face, true, signal);
    throw Error(unreadable);
  }
}
async function load(face: Face, signal: AbortSignal): Promise<Loaded> {
  let id = 0;
  let cancel: () => void = () => {};
  try {
    const exit = new Promise<never>((_, reject) => {
      id = window.setTimeout(() => reject(Error(unreadable)), 15000);
      cancel = () => reject(aborted());
      signal.addEventListener("abort", cancel, { once: true });
    });
    return await Promise.race([fontFor(face, false, signal), exit]);
  } finally {
    clearTimeout(id);
    signal.removeEventListener("abort", cancel);
  }
}

export async function createPage(
  host: HTMLElement,
  face: Face,
  sample: Sample,
  signal: AbortSignal,
): Promise<Page> {
  const { font, repaired } = await load(face, signal);
  check(signal);
  const element = document.createElement("article");
  element.className = "pf-sheet";
  const remove = () => {
    element.remove();
    document.fonts.delete(font);
  };
  document.fonts.add(font);
  try {
    const warnings: string[] = [];
    if (repaired) warnings.push("Shown from a repaired copy, because this file has errors");
    const missing = await missingFrom(font.family, alphabet.join("") + sample.sentence + sample.body);
    check(signal);
    if (missing.length)
      warnings.push(`${plural(missing.length, "missing character")}: ${missing.map(describeGlyph).join(", ")}`);
    // Worth knowing on paper, but no reason to stop before printing.
    const notes: string[] = [];
    if (face.isVariable && !repaired)
      notes.push(
        face.axes.some((a) => a.tag === "wght")
          ? "Variable font, shown at its regular weight"
          : "Variable font, shown at its standard settings",
      );
    element.style.setProperty("--proof-face", font.family);
    element.style.setProperty("--proof-sample", `${font.family}, "${MISSING}"`);
    const header = document.createElement("header");
    header.append(
      line("pf-kicker", "TypeCast   /   Font proof sheet"),
      line("pf-face-name", faceLabel(face)),
      line("pf-filename", sourcePath(face)),
    );
    const glyphs = document.createElement("section");
    glyphs.className = "pf-charset";
    glyphs.append(
      line("pf-kicker", "Character set"),
      ...alphabet.map((chars) => line("pf-glyphs", chars)),
    );
    const text = document.createElement("section");
    const body = line("pf-body", sample.body);
    body.style.fontSize = `${sample.points}pt`;
    text.append(
      line("pf-kicker", "Sample sentence"),
      line("pf-pangram", sample.sentence),
      line("pf-kicker", `Sample paragraph, ${sample.points} pt`),
      body,
    );
    const footer = document.createElement("footer");
    const small = line("pf-warning", "");
    const writeSmall = () => {
      small.textContent = [...notes, ...warnings]
        .map((w) => (w.length > 226 ? w.slice(0, 223) + "…" : w))
        .join("\n");
    };
    writeSmall();
    const meta = document.createElement("div");
    meta.append(line("", "US Letter   ·   8.5 × 11 in"), line("pf-number", "1 / 1"));
    footer.append(small, meta);
    element.append(header, glyphs, text, footer);
    host.append(element);
    // Measure the actual, loaded face in physical units, before scaling
    // the preview. Reserve the entire bottom margin even for large warnings.
    const room = element.clientHeight - 96;
    const fits = () =>
      [header, glyphs, text, footer].reduce((sum, block) => sum + block.offsetHeight, 0) <= room + 1 &&
      element.scrollWidth <= element.clientWidth + 1 &&
      element.scrollHeight <= element.clientHeight + 1 &&
      [...element.querySelectorAll("p")].every((p) => p.scrollWidth <= p.clientWidth + 1);
    if (!fits()) {
      // A long paragraph gets the rest of the page, up to a whole word.
      notes.push("The sample paragraph is cut off where the page ends");
      writeSmall();
      let [good, bad] = [0, sample.body.length + 1];
      while (bad - good > 1) {
        const middle = (good + bad) >> 1;
        body.textContent = upTo(sample.body, middle);
        if (fits()) good = middle;
        else bad = middle;
      }
      body.textContent = upTo(sample.body, good);
      if (!good) throw Error("The sample does not fit on one page.");
    }
    return { element, warnings, remove };
  } catch (e) {
    remove();
    throw e;
  }
}
export function numberPage(p: Page, n: number, total: number) {
  const el = p.element.querySelector(".pf-number");
  if (el) el.textContent = n + " / " + total;
}
export function openPrinter() {
  if (!document.querySelector("#typecast-pages .pf-sheet")) throw Error("No printable fonts in this view.");
  window.print();
}

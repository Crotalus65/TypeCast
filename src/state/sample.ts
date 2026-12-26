import { create } from "zustand";
import type { Family, Style } from "../lib/library";
import { countWords, decode, firstWords, standardText, tidy } from "../lib/sampleText";
import { familiesPicked, useFontStore, viewOf, WORDS } from "./fontStore";

export interface Shown {
  families: Family[];
  at: number;
  style: Style | null;
  /** The selected fonts, instead of the list in front of you. */
  picked: boolean;
}
interface TextFile {
  name: string;
  text: string;
  /** Null for a file so long that only its start was read. */
  words: number | null;
}
/** The file stays at hand until TypeCast closes. Only the excerpt is saved. */
export const useSample = create<{ shown: Shown | null; file: TextFile | null }>(() => ({
  shown: null,
  file: null,
}));
export const closeSample = () => useSample.setState({ shown: null });

/** One font, with the rest of the list that it is in within reach. */
export function showSample(family: Family, style: Style | null = null) {
  const { families } = viewOf(useFontStore.getState());
  const at = families.findIndex((f) => f.name === family.name);
  useSample.setState({
    shown: at === -1 ? { families: [family], at: 0, style, picked: false } : { families, at, style, picked: false },
  });
}
/** Looking changes nothing, so this doesn't ask about fonts that are out of sight. */
export function showPicked(first?: Family) {
  const families = familiesPicked(useFontStore.getState());
  const at = Math.max(families.findIndex((f) => f.name === first?.name), 0);
  if (families.length) useSample.setState({ shown: { families, at, style: null, picked: true } });
}

/** Your own words from here on, not those of the file. */
export function write(paragraph: string) {
  useSample.setState({ file: null });
  useFontStore.getState().setLook({ paragraph });
}
export const restoreText = () => write(standardText);

export function takeWords(count: number) {
  const { file } = useSample.getState();
  const words = Math.min(Math.max(Math.round(count), WORDS.min), WORDS.max);
  if (file) useFontStore.getState().setLook({ paragraphWords: words, paragraph: firstWords(file.text, words) });
}

/** Far more than the longest excerpt, whatever the size of the file. */
const START = 1024 * 1024;
export async function loadText(file: File) {
  const cut = file.size > START;
  const text = decode(await file.slice(0, START).arrayBuffer(), cut);
  if (text === null) throw Error("It isn't plain text. In Word, choose Save As, Plain Text.");
  const clean = tidy(text);
  if (!clean.trim()) throw Error("There is no text in it.");
  useSample.setState({ file: { name: file.name, text: clean, words: cut ? null : countWords(clean) } });
  takeWords(useFontStore.getState().paragraphWords);
}

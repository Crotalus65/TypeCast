// The text of the sample paragraph, on the screen and on paper.

/** Until you use your own. It has letters, figures, quotes and dashes. */
export const standardText =
  "At 8:15 on Monday, the printer brought two proofs to the editor’s office. “Which would you choose for a book of 240 pages?” he asked. She read the first page aloud, stopped, and turned back. The second proof—with its shorter lines, open letters, and quiet rhythm—was easier to read. “Let’s try it at 11–12 points,” she said. “Then we’ll know…”";

/** As much as you can type or paste. */
export const LONGEST = 20_000;

/**
 * Notepad writes UTF-8. Word's plain text and older files are in the Windows
 * encoding, where curly quotes and accents would turn into other characters.
 * Null for a file that isn't text. `cut` allows for a file that goes on.
 */
export function decode(data: ArrayBuffer, cut = false): string | null {
  const read = (encoding: string, fatal = false) =>
    new TextDecoder(encoding, { fatal }).decode(data, { stream: cut });
  const [a, b] = new Uint8Array(data);
  let text: string;
  if (a === 0xff && b === 0xfe) text = read("utf-16le");
  else if (a === 0xfe && b === 0xff) text = read("utf-16be");
  else {
    try {
      text = read("utf-8", true);
    } catch {
      text = read("windows-1252");
    }
  }
  return /\0|^(%PDF-|\{\\rtf)/.test(text) ? null : text;
}

/**
 * Some text files break every line at about 70 characters. Join those lines,
 * so that a paragraph fills the page. Poems and lists keep theirs.
 */
export function tidy(text: string): string {
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
  const lines = clean.split("\n");
  // Lines with another one right below them.
  const inside = lines.filter((line, i) => line && lines[i + 1]);
  const full = inside.filter((line) => line.length >= 45 && line.length <= 100);
  const wrapped = inside.length > 2 && full.length >= inside.length * 0.8;
  return wrapped ? clean.replace(/(.)\n(?=.)/g, "$1 ") : clean;
}

export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** The first words, with the paragraphs as they are. */
export function firstWords(text: string, count: number): string {
  let end = 0;
  for (const word of text.matchAll(/\S+/g)) {
    if (count-- <= 0) break;
    end = word.index + word[0].length;
  }
  return text.slice(0, end);
}

/** The start of a text, up to the last whole word within this length. */
export function upTo(text: string, length: number): string {
  if (text.length <= length) return text;
  let end = length;
  while (end > 0 && /\S\S/.test(text[end - 1] + text[end])) end--;
  // Without a space anywhere, a part of the word has to do.
  return text.slice(0, end || length).trimEnd();
}

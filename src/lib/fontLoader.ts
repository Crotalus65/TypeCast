// Loads the font files behind the previews. They are read through TypeCast,
// so nothing has to be turned on to be seen.
import { useEffect, useReducer } from "react";
import { ipc } from "./ipc";
import type { Face } from "./library";

interface Entry {
  state: "loading" | "loaded" | "failed";
  font?: FontFace;
  /** Previews on screen that use it. */
  users: number;
  waiting: Set<() => void>;
}
// In order of last use. Scrolling through thousands of fonts must not keep
// every one of them in memory.
const entries = new Map<string, Entry>();
const KEEP = 300;

const cssName = (face: Face) => `tc-${face.contentHash.slice(0, 24)}-${face.faceIndex}`;

/** If the browser rejects a file that Windows accepts, ask Windows for it. */
function installed(face: Face): string {
  const names = [face.postscriptName, `${face.family} ${face.style}`];
  if (/^(regular|normal|book|roman)$/i.test(face.style)) names.push(face.family);
  return names
    .filter((n): n is string => !!n)
    .map((n) => `local("${n.replace(/["\\]/g, "\\$&")}")`)
    .join(", ");
}

async function load(name: string, face: Face): Promise<FontFace> {
  const path = face.previewPath ?? face.path;
  const open = (source: string | ArrayBuffer) => new FontFace(name, source).load();
  try {
    return await open(await ipc.rawFont(path, face.faceIndex));
  } catch {
    try {
      return await open(await ipc.repairedFont(path, face.faceIndex));
    } catch (e) {
      if (face.on === "off") throw e;
      return await open(installed(face));
    }
  }
}

function acquire(name: string, face: Face): Entry {
  let entry = entries.get(name);
  if (entry) {
    entries.delete(name);
  } else {
    const fresh: Entry = (entry = { state: "loading", users: 0, waiting: new Set() });
    load(name, face)
      .then((font) => {
        document.fonts.add(font);
        fresh.font = font;
        fresh.state = "loaded";
      })
      .catch(() => {
        fresh.state = "failed";
      })
      .finally(() => fresh.waiting.forEach((redraw) => redraw()));
  }
  entries.set(name, entry);
  entry.users++;
  for (const [old, e] of entries) {
    if (entries.size <= KEEP) break;
    if (e.users || e.state === "loading") continue;
    if (e.font) document.fonts.delete(e.font);
    entries.delete(old);
  }
  return entry;
}

export function useFontCss(face: Face | null): { fontFamily: string | null; failed: boolean } {
  const name = face ? cssName(face) : null;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!face || !name) return;
    const entry = acquire(name, face);
    entry.waiting.add(redraw);
    return () => {
      entry.users--;
      entry.waiting.delete(redraw);
    };
    // The name stands for the contents of the file.
  }, [name]);
  const state = name ? entries.get(name)?.state : undefined;
  return { fontFamily: state === "loaded" ? name : null, failed: state === "failed" };
}

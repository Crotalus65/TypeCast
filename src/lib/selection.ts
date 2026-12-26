// The fonts with a tick. There is one selection, and it goes with you from
// folder to folder, so it keeps the actual files that were in front of you
// when you ticked a family, not just the family's name.
import { faceKey, sourcePath, type Face, type Family } from "./library.ts";
import { folderLabel } from "./folders.ts";
import { listed } from "./text.ts";

export type Picked = ReadonlyMap<string, Face[]>;
export const nothing: Picked = new Map();

export function pick(picked: Picked, faces: Face[]): Picked {
  const next = new Map(picked);
  const seen = new Set<string>();
  const copied = new Set<string>();
  for (const face of faces) {
    let list = next.get(face.family) ?? [];
    if (!copied.has(face.family)) {
      copied.add(face.family);
      for (const f of list) seen.add(f.id);
      next.set(face.family, (list = [...list]));
    }
    if (seen.has(face.id)) continue;
    seen.add(face.id);
    list.push(face);
  }
  return next;
}

export function unpick(picked: Picked, faces: Face[]): Picked {
  const gone = new Set(faces.map((f) => f.id));
  const next = new Map(picked);
  for (const name of new Set(faces.map((f) => f.family))) {
    const rest = next.get(name)?.filter((f) => !gone.has(f.id));
    if (rest?.length) next.set(name, rest);
    else next.delete(name);
  }
  return next;
}

/** Ticked in this view: at least one of the ticked files is in the family. */
export function isPicked(picked: Picked, family: Family): boolean {
  const list = picked.get(family.name);
  return !!list && family.faces.some((f) => list.some((p) => p.id === f.id));
}

/**
 * Point the selection at the fonts of a new scan. A file that was moved is
 * still selected. A different file that took its place is not.
 */
export function refresh(picked: Picked, fonts: Face[]): Picked {
  if (!picked.size) return picked;
  const byId = new Map(fonts.map((f) => [f.id, f]));
  const byContents = new Map(fonts.map((f) => [faceKey(f), f]));
  const kept: Face[] = [];
  for (const list of picked.values())
    for (const face of list) {
      const same = byId.get(face.id);
      const now = same && faceKey(same) === faceKey(face) ? same : byContents.get(faceKey(face));
      if (now?.family === face.family) kept.push(now);
    }
  return pick(nothing, kept);
}

export interface Split {
  /** Ticked, and in the list in front of you. */
  here: Face[];
  /** Ticked, but out of sight: in another folder, or hidden by a search. */
  away: Face[];
  hereNames: string[];
  awayNames: string[];
}
export function split(picked: Picked, view: ReadonlyMap<string, Family>): Split {
  const out: Split = { here: [], away: [], hereNames: [], awayNames: [] };
  for (const [name, faces] of picked) {
    const family = view.get(name);
    const visible = !!family && isPicked(picked, family);
    (visible ? out.here : out.away).push(...faces);
    (visible ? out.hereNames : out.awayNames).push(name);
  }
  return out;
}

/** "Cardo and Bitter, in Serif" */
export function whereabouts(names: string[], faces: Face[]): string {
  const folders = new Set(
    faces.map((f) =>
      f.source === "system" ? "Windows" : folderLabel(sourcePath(f).replace(/[\\/][^\\/]*$/, "")),
    ),
  );
  const place = folders.size > 3 ? `${folders.size} folders` : listed([...folders]);
  return `${listed(names)}, in ${place}`;
}

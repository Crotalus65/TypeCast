import { createHash } from "node:crypto";
import type { SyncStatus } from "../src/lib/ipc.ts";
import type { Face } from "../src/lib/library.ts";

export const sha = (seed: string) => createHash("sha256").update(seed).digest("hex");

/** A desktop font in your own folders that is off, unless told otherwise. */
export function face(path: string, over: Partial<Face> = {}): Face {
  const { faceIndex = 0, style = "Regular" } = over;
  return {
    id: `${path}#${faceIndex}`,
    path,
    previewPath: null,
    contentHash: sha(path),
    syncedSource: null,
    faceIndex,
    family: "Roman",
    style,
    postscriptName: null,
    foundry: null,
    format: "ttf",
    isVariable: false,
    axes: [],
    weight: 400,
    italic: /italic/i.test(style),
    monospaced: false,
    classification: "serif",
    scripts: [],
    features: [],
    glyphCount: 0,
    fileSize: 1000,
    source: "user",
    partOfWindows: false,
    installable: true,
    active: false,
    on: "off",
    synced: [],
    ...over,
  };
}
export const variable = (path: string, over: Partial<Face> = {}) =>
  face(path, {
    style: "Thin",
    weight: 100,
    isVariable: true,
    axes: [{ tag: "wght", min: 100, default: 100, max: 900 }],
    ...over,
  });

export const ROOT = "C:\\Sync\\Fonts";
/** The synced folder with these files in it: relative path to contents. */
export function status(files: Record<string, string>, kind = "active"): SyncStatus {
  return {
    path: ROOT,
    running: false,
    lastSync: 1,
    problems: [],
    folders: [],
    entries: Object.entries(files).map(([relative, contentHash]) => ({
      relative,
      contentHash,
      copyPath: `C:\\Windows copies\\${contentHash}.ttf`,
      kind,
      message: null,
    })),
  };
}

// Every call to the Windows side, in one place.
import { invoke } from "@tauri-apps/api/core";
import type { Workspace } from "./tagBook";

export type FontFormat = "otf" | "ttf" | "woff" | "woff2" | "unknown";
export type Classification = "serif" | "sans" | "mono" | "display" | "script" | "unknown";

export interface VariationAxis {
  tag: string;
  min: number;
  default: number;
  max: number;
}

/** One face as the scan reports it. library.ts adds what the interface needs. */
export interface FontFace {
  id: string;
  path: string;
  contentHash: string;
  /** Set on TypeCast's working copy of a font in the synced folder. */
  syncedSource: string | null;
  previewPath: string | null;
  faceIndex: number;
  family: string;
  /** The family's name in versions before 0.27.2, if that was another one. */
  formerly?: string;
  style: string;
  postscriptName: string | null;
  foundry: string | null;
  format: FontFormat;
  isVariable: boolean;
  axes: VariationAxis[];
  weight: number;
  italic: boolean;
  monospaced: boolean;
  classification: Classification;
  scripts: string[];
  features: string[];
  glyphCount: number;
  fileSize: number;
  source: "system" | "user";
  /** Came with Windows. Other programs install fonts in the same folder. */
  partOfWindows: boolean;
  installable: boolean;
  active: boolean;
}

export interface SyncEntry {
  relative: string;
  contentHash?: string | null;
  copyPath: string | null;
  /** cached: the last good copy is still on. waiting: being downloaded. */
  kind: "active" | "cached" | "waiting" | "error" | "skipped";
  message: string | null;
}
export interface SyncStatus {
  path: string | null;
  running: boolean;
  lastSync: number | null;
  entries: SyncEntry[];
  folders: string[];
  problems: string[];
}

export interface FileToAdd {
  path: string;
  family: string;
  /** Where in the synced folder, if not in a folder named after the family. */
  folder?: string;
}
export interface FileToRemove {
  relative: string;
  family: string;
}
export interface Change {
  status: SyncStatus;
  /** Paths in the synced folder that were added or removed. */
  changed: string[];
  failed: string[];
}

export interface CopyGroup {
  name: string;
  files: { path: string; readFrom: string | null }[];
}
export interface CopyReport {
  folder: string;
  families: number;
  files: number;
  failed: string[];
}
export interface ScanProgress {
  done: number;
  total: number;
}
export interface OldTrashEntry {
  id: string;
  originalPath: string;
  trashedPath: string;
  family: string;
  trashedAt: number;
}
export interface ScanFound {
  fonts: FontFace[];
  folders: string[];
  /** Fonts in your folders that a sync app keeps online only. */
  away: string[];
}
export interface License {
  text: string | null;
  url: string | null;
}

export const ipc = {
  /** No fonts in the answer means that nothing has changed since `known`. */
  scanFonts: (deep: boolean, known: string) =>
    invoke<{ revision: string; found: ScanFound | null }>("scan_fonts", { deep, known }),
  getFolders: () => invoke<string[]>("get_folders"),
  setFolders: (folders: string[]) => invoke<void>("set_folders", { folders }),
  downloadFonts: (paths: string[]) => invoke<number>("download_fonts", { paths }),

  turnOn: (fonts: FileToAdd[]) => invoke<Change>("turn_on", { fonts }),
  turnOff: (fonts: FileToRemove[], here: string[]) => invoke<Change>("turn_off", { fonts, here }),
  setFontsActive: (paths: string[], active: boolean) =>
    invoke<void>("set_fonts_active", { paths, active }),
  syncStatus: () => invoke<SyncStatus>("synced_folder_status"),
  countFonts: (path: string) => invoke<number>("count_fonts", { path }),
  setSyncedFolder: (path: string) => invoke<SyncStatus>("set_synced_folder", { path }),
  syncNow: () => invoke<SyncStatus>("sync_synced_folder"),
  stopSync: () => invoke<SyncStatus>("stop_synced_folder"),

  deleteFonts: (paths: string[]) =>
    invoke<{ path: string; error: string | null }[]>("delete_fonts", { paths }),
  linkedFonts: () => invoke<string[]>("linked_fonts"),
  forgetFonts: (paths: string[]) => invoke<void>("forget_fonts", { paths }),
  copyFonts: (destDir: string, name: string, families: CopyGroup[]) =>
    invoke<CopyReport>("copy_fonts", { destDir, name, families }),
  reveal: (path: string) => invoke<void>("reveal_local", { path }),

  getTags: () => invoke<Record<string, string[]>>("get_tags"),
  tagWorkspace: () => invoke<unknown>("get_tag_workspace"),
  saveTagWorkspace: (workspace: Workspace, tags: Record<string, string[]>) =>
    invoke<void>("save_tag_workspace", { workspace, tags }),
  tagExchange: (directory: string, expected: string | null = null, payload: string | null = null) =>
    invoke<{ text: string | null; revision: string | null }>("tag_exchange", {
      directory,
      expected,
      payload,
    }),
  // From before 0.26. Read once, and turned into tags.
  getCollections: () => invoke<Record<string, string[]>>("get_collections"),
  getFavorites: () => invoke<string[]>("get_favorites"),
  getNotes: () => invoke<Record<string, string>>("get_notes"),
  setNote: (family: string, note: string) => invoke<void>("set_note", { family, note }),

  rawFont: (path: string, faceIndex: number) =>
    invoke<ArrayBuffer>("get_preview_font", { path, faceIndex, raw: true }),
  repairedFont: (path: string, faceIndex: number) =>
    invoke<ArrayBuffer>("get_preview_font", { path, faceIndex, raw: false }),
  proofData: (face: FontFace, repaired: boolean) =>
    invoke<ArrayBuffer>("proof_data", {
      path: face.previewPath ?? face.path,
      faceIndex: face.faceIndex,
      expected: face.contentHash,
      repaired,
    }),
  getCharset: (path: string, faceIndex: number) =>
    invoke<number[]>("get_charset", { path, faceIndex }),
  getFeatures: (path: string, faceIndex: number) =>
    invoke<string[]>("get_features", { path, faceIndex }),
  getLicense: (path: string, faceIndex: number) =>
    invoke<License>("font_license", { path, faceIndex }),
  fontsWithChar: (paths: string[], codepoint: number) =>
    invoke<string[]>("fonts_with_char", { paths, codepoint }),

  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, content: string) =>
    invoke<void>("write_text_file", { path, content }),

  listTrash: () => invoke<OldTrashEntry[]>("list_trash"),
  restoreFromTrash: (entryId: string) => invoke<void>("restore_from_trash", { entryId }),
  emptyTrash: () => invoke<string[]>("empty_trash"),

  getPrefs: () => invoke<Record<string, unknown> | null>("get_prefs"),
  setPrefs: (prefs: Record<string, unknown>) => invoke<void>("set_prefs", { prefs }),
  setUiScale: (scale: number | null) => invoke<number>("set_ui_scale", { scale }),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  startsHidden: () => invoke<boolean>("starts_hidden"),
  computerName: () => invoke<string>("computer_name"),
  portableDir: () => invoke<string | null>("portable_dir"),
};

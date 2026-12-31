// What the cleaner's window asks of the Windows side.
import { invoke } from "@tauri-apps/api/core";

export type Category =
  | "missing"
  | "damaged"
  | "twice"
  | "leftover"
  | "clash"
  | "versions"
  | "fragile"
  | "notLoaded"
  | "unused"
  | "unmatched"
  | "substitution"
  | "oldFormat";
export type Handling = "safe" | "choose" | "report";

/** One file of a finding. */
export interface Shown {
  path: string;
  place: "account" | "system" | "elsewhere";
  installed: ("account" | "machine")[];
  presence: "here" | "missing" | "online" | "away" | "locked";
  fragile: string | null;
  title: string;
  version: string;
  glyphs: number;
  characters: number;
  format: string;
  variable: boolean;
  size: number;
  /** Seconds since 1970. */
  modified: number;
  face: number;
  windows: boolean;
  owner: string | null;
  readable: boolean;
}

export interface Choice {
  label: string;
  changes: string[];
  admin: boolean;
}
export interface Finding {
  key: string;
  category: Category;
  handling: Handling;
  title: string;
  explain: string;
  files: Shown[];
  choices: Choice[];
  suggested: number;
  checked: boolean;
  note: string | null;
}
export interface Outcome {
  done: string[];
  failed: string[];
  later: string[];
}
export interface Run {
  id: string;
  /** Milliseconds since 1970. */
  when: number;
  lines: string[];
  outcome: Outcome;
  undone: boolean;
  cleared: boolean;
}
export interface Ignored {
  key: string;
  title: string;
  category: Category;
}
export interface Report {
  findings: Finding[];
  ignored: Ignored[];
  files: number;
  installed: number;
  unreadable: number;
  leftAlone: { synced: number; switchedOff: number; adobe: number };
  quarantine: { files: number; bytes: number };
  runs: Run[];
}
export interface Overview {
  quarantine: { files: number; bytes: number };
  runs: Run[];
  ignored: Ignored[];
  folder: string;
}
export interface Preview {
  lines: string[];
  warnings: string[];
  admin: boolean;
}
export interface Pick {
  key: string;
  choice: number;
}
export interface FolderFile {
  path: string;
  title: string;
  version: string;
  format: string;
  size: number;
  face: number;
  installed: boolean;
  status: "new" | "installed" | "other" | "broken";
  detail: string;
}
export interface FolderReport {
  folder: string;
  looked: number;
  skipped: number;
  groups: { identical: boolean; title: string; files: FolderFile[] }[];
  files: FolderFile[];
}

type Done = { outcome: Outcome };

export const cleaner = {
  open: () => invoke<void>("cleaner_open"),
  scan: () => invoke<Report>("cleaner_scan"),
  plan: (picks: Pick[]) => invoke<Preview>("cleaner_plan", { picks }),
  fix: (picks: Pick[]) => invoke<Done>("cleaner_fix", { picks }),
  undo: () => invoke<Done>("cleaner_undo"),
  clear: () => invoke<void>("cleaner_clear"),
  ignore: (key: string, title: string, category: Category) =>
    invoke<void>("cleaner_ignore", { key, title, category }),
  unignore: (key: string) => invoke<void>("cleaner_unignore", { key }),
  overview: () => invoke<Overview>("cleaner_overview"),
  folder: (folder: string) => invoke<FolderReport>("cleaner_folder", { folder }),
  setAside: (paths: string[]) => invoke<Done>("cleaner_set_aside", { paths }),
  caches: (programs: boolean) => invoke<Done>("cleaner_caches", { programs }),
};

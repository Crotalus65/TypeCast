// The cleaner's words for what it finds.
import { bytes, number, plural } from "../lib/text";
import type { Category, Finding, Handling, Report, Run, Shown } from "./api";

export const KIND: Record<Category, string> = {
  missing: "Missing file",
  damaged: "Damaged",
  twice: "Installed twice",
  leftover: "Leftover copy",
  clash: "Name clash",
  versions: "Two versions",
  fragile: "Fragile location",
  notLoaded: "Not loaded",
  unused: "Unused copy",
  unmatched: "Not installed",
  substitution: "Substitution",
  oldFormat: "Old formats",
};

export const GROUPS: { handling: Handling; title: string; about: string }[] = [
  {
    handling: "safe",
    title: "Safe to fix",
    about: "Nothing you see changes. These are checked for you.",
  },
  {
    handling: "choose",
    title: "You choose",
    about: "Compare these, then check the ones you want fixed.",
  },
  { handling: "report", title: "For your information", about: "Nothing here is changed." },
];

export const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const day = (seconds: number) =>
  seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";

export function installedFor(file: Shown): string {
  const account = file.installed.includes("account");
  const all = file.installed.includes("machine");
  if (account && all) return "You and all users";
  if (account) return "You";
  if (all) return "All users";
  return "Not installed";
}

export function kindOf(file: Shown): string {
  if (file.presence === "missing") return "File is gone";
  if (file.presence === "online") return "Online only, not read";
  if (file.presence === "away") return "Drive not connected";
  if (file.presence === "locked") return "Couldn’t be read";
  return file.variable ? `${file.format}, variable` : file.format;
}

/** The facts shown side by side, and marked where the files differ. */
export function facts(file: Shown): [string, string][] {
  const here = file.presence === "here";
  return [
    ["Version", file.version],
    ["Kind", kindOf(file)],
    ["Glyphs", file.glyphs ? number(file.glyphs) : ""],
    ["Characters", file.characters ? number(file.characters) : ""],
    ["Size", here ? bytes(file.size) : ""],
    ["Dated", here ? day(file.modified) : ""],
    ["Installed for", installedFor(file)],
  ];
}

/** The run that Undo would take back. */
export const undoable = (runs: Run[]) => runs.find((r) => !r.undone && !r.cleared) ?? null;

export function summary(report: Report): string {
  const { synced, switchedOff, adobe } = report.leftAlone;
  const left = [
    adobe && `${number(adobe)} Adobe`,
    synced && `${number(synced)} in the synced folder`,
    switchedOff && `${number(switchedOff)} you switched off`,
  ].filter(Boolean);
  return [
    `${plural(report.files, "font file")} checked, ${plural(report.installed, "entry", "entries")} on Windows’ lists.`,
    left.length ? `Left alone: ${left.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A plain-text report of what was found and what was done. */
export function textReport(report: Report): string {
  const lines = [`TypeCast font cleaner report, ${when(Date.now())}`, summary(report), ""];
  for (const group of GROUPS) {
    const found = report.findings.filter((f) => f.handling === group.handling);
    if (!found.length) continue;
    lines.push(`${group.title} (${found.length})`);
    for (const finding of found) lines.push(...describe(finding));
    lines.push("");
  }
  if (!report.findings.length) lines.push("No problems found.", "");
  if (report.runs.length) {
    lines.push("Changes made");
    for (const run of report.runs) {
      lines.push(`${when(run.when)}${run.undone ? " (undone)" : ""}`);
      for (const line of run.lines) lines.push(`  ${line}`);
      for (const failed of run.outcome.failed) lines.push(`  Failed: ${failed}`);
    }
  }
  return lines.join("\r\n") + "\r\n";
}
function describe(finding: Finding): string[] {
  return [
    `- ${KIND[finding.category]}: ${finding.title}`,
    `  ${finding.explain}`,
    ...(finding.note ? [`  ${finding.note}`] : []),
    ...finding.files.map((f) =>
      `  ${f.path}${f.version ? `, version ${f.version}` : ""} (${installedFor(f).toLowerCase()})`,
    ),
  ];
}

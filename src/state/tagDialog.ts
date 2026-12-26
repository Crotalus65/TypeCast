import { create } from "zustand";
import { sourcePath, type Face } from "../lib/library";
import { folderId, type Label } from "../lib/tagBook";
import { useFontStore } from "./fontStore";

/** What a tag goes on: families by name, files by contents, or a folder. */
export type Target =
  | { scope: "family"; keys: string[]; faces: Face[]; fromSelection?: boolean }
  | { scope: "file"; keys: string[]; faces: Face[]; path: string }
  | { scope: "folder"; keys: string[]; path: string };
export type TagDialog = { pick: Target } | { edit: Label | null };

export const useTagDialog = create<{ dialog: TagDialog | null }>(() => ({ dialog: null }));
export const closeTags = () => useTagDialog.setState({ dialog: null });
export const pickTags = (pick: Target) => useTagDialog.setState({ dialog: { pick } });
/** Null makes a new tag. */
export const editLabel = (edit: Label | null) => useTagDialog.setState({ dialog: { edit } });

export function tagFamilies(faces: Face[], fromSelection = false) {
  const keys = [...new Set(faces.map((f) => f.family))];
  if (keys.length) pickTags({ scope: "family", keys, faces, fromSelection });
}
export function tagFolder(path: string) {
  const root = useFontStore.getState().syncStatus.path;
  pickTags({ scope: "folder", path, keys: [folderId(path, root)] });
}
/** One target per distinct file. */
export function fileTargets(faces: Face[]): Extract<Target, { scope: "file" }>[] {
  const files = new Map<string, Face[]>();
  for (const face of faces) {
    const group = files.get(face.contentHash);
    if (group) group.push(face);
    else files.set(face.contentHash, [face]);
  }
  return [...files].map(([hash, group]) => ({
    scope: "file",
    keys: [hash],
    faces: group,
    path: sourcePath(group[0]),
  }));
}

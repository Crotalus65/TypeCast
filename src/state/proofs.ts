import { create } from "zustand";
import { folderLabel, isWithin } from "../lib/folders";
import { places, type Face } from "../lib/library";
import { uniqueFaces } from "../lib/proofModel";
import { isUntagged } from "../lib/tagBook";
import { toast } from "../design/primitives/Toast";
import { tagsOf, useFontStore, viewOf } from "./fontStore";

export type ProofSource = { title: string; faces: Face[] };
export const useProof = create<{ source: ProofSource | null }>(() => ({ source: null }));
export const closeProof = () => useProof.setState({ source: null });

export function print(title: string, faces: Face[]) {
  if (!faces.length) toast.error("There are no fonts to print here.");
  else useProof.setState({ source: { title, faces: uniqueFaces(faces) } });
}
export function printFolder(path: string) {
  const { fonts, syncStatus } = useFontStore.getState();
  const inside = (f: Face) => places(f, syncStatus.path).some((p) => isWithin(p, path));
  print(folderLabel(path), fonts.filter(inside));
}
/** Null prints the fonts that have no tag at all. */
export function printTag(id: string | null) {
  const s = useFontStore.getState();
  const index = tagsOf(s);
  const wanted = s.fonts.filter((f) => {
    const all = index.byFace.get(f)?.all ?? [];
    return id === null ? isUntagged(all, index.hidden) : all.includes(id);
  });
  print(id === null ? "Untagged" : (index.byId.get(id)?.name ?? ""), wanted);
}
export function printView() {
  const s = useFontStore.getState();
  const title = s.nav.kind === "folder" ? folderLabel(s.nav.path) : "This view";
  print(
    title,
    viewOf(s).families.flatMap((family) => family.faces),
  );
}

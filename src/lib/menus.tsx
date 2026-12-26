import { Copy, FileText, FolderInput, FolderOpen, ListX, Pilcrow, Power, PowerOff, Printer, Tag, Trash2, X } from "lucide-react";
import type { MenuItem } from "../design/primitives/ContextMenu";
import * as act from "../state/actions";
import { useFontStore } from "../state/fontStore";
import { print } from "../state/proofs";
import { showPicked, showSample } from "../state/sample";
import { tagFamilies } from "../state/tagDialog";
import { isDeletable, type Family } from "./library";
import { isPicked } from "./selection";
import { plural } from "./text";

/** What fits in the "More" menu of the selection bar. */
export function moreForSelection(): MenuItem[] {
  return [
    { label: "Copy files to a folder…", icon: <FolderInput size={16} />, action: act.selected.copy },
    { label: "Save a list of these fonts…", icon: <FileText size={16} />, action: act.selected.list },
    { kind: "separator" },
    { label: "Delete files…", icon: <Trash2 size={16} />, danger: true, action: act.selected.delete },
  ];
}
function selectionMenu(family: Family, count: number): MenuItem[] {
  return [
    { kind: "heading", label: plural(count, "selected font") },
    { label: "Turn on", icon: <Power size={16} />, action: act.selected.turnOn },
    { label: "Turn off", icon: <PowerOff size={16} />, action: act.selected.turnOff },
    { label: "Tag…", icon: <Tag size={16} />, action: act.selected.tag },
    { label: "Sample…", icon: <Pilcrow size={16} />, action: () => showPicked(family) },
    { label: "Print…", icon: <Printer size={16} />, action: act.selected.print },
    { kind: "separator" },
    {
      label: `Deselect ${family.name}`,
      icon: <X size={16} />,
      action: () => useFontStore.getState().untick(family.faces),
    },
    { label: "Deselect all", icon: <ListX size={16} />, action: act.selected.clear },
    { kind: "separator" },
    ...moreForSelection(),
  ];
}

/** On a font that is ticked along with others, the menu is about all of them. */
export function familyMenu(family: Family): MenuItem[] {
  const { selection, linked } = useFontStore.getState();
  if (selection.size > 1 && isPicked(selection, family)) return selectionMenu(family, selection.size);
  const { faces, state, lead } = family;
  const listedAlone = faces.filter((f) => linked.includes(f.path));
  const on: MenuItem = {
    label: state === "here" ? "Turn on for all PCs" : "Turn on",
    icon: <Power size={16} />,
    action: () => void act.turnOn(faces),
  };
  const off: MenuItem = {
    label: "Turn off",
    icon: <PowerOff size={16} />,
    action: () => void act.turnOff(faces),
  };
  return [
    ...(state === "off" || state === "here" || state === "some" ? [on] : []),
    ...(state === "on" || state === "here" || state === "some" ? [off] : []),
    { label: "Tag…", icon: <Tag size={16} />, action: () => tagFamilies(faces) },
    { label: "Sample…", icon: <Pilcrow size={16} />, action: () => showSample(family) },
    { label: "Print…", icon: <Printer size={16} />, action: () => print(family.name, faces) },
    { kind: "separator" },
    { label: "Show in File Explorer", icon: <FolderOpen size={16} />, action: () => act.revealFace(lead) },
    { label: "Copy name", icon: <Copy size={16} />, action: () => act.copyText(family.name, "Name") },
    {
      label: "Copy files to a folder…",
      icon: <FolderInput size={16} />,
      action: () => void act.copyFiles(faces),
    },
    ...(listedAlone.length || faces.some(isDeletable) ? [{ kind: "separator" } as const] : []),
    ...(listedAlone.length
      ? [
          {
            label: "Take off this list, keep the file",
            icon: <ListX size={16} />,
            action: () => void act.forget(listedAlone),
          },
        ]
      : []),
    ...(faces.some(isDeletable)
      ? [
          {
            label: "Delete files…",
            icon: <Trash2 size={16} />,
            danger: true,
            action: () => void act.deleteFiles(faces),
          },
        ]
      : []),
  ];
}

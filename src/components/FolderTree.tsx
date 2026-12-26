import { ChevronRight, Folder, FolderMinus, FolderOpen, FolderSync, FolderX, Printer, Tag } from "lucide-react";
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { openMenu } from "../design/primitives/ContextMenu";
import { folderKey, inFolder, type FolderNode } from "../lib/folders";
import { reveal } from "../state/actions";
import { useFontStore } from "../state/fontStore";
import { printFolder } from "../state/proofs";
import { tagFolder } from "../state/tagDialog";
import { FolderTagButton } from "./Tags";

function menu(e: MouseEvent, node: FolderNode, root: boolean, synced: boolean) {
  openMenu(e, [
    { label: "Tag this folder…", icon: <Tag size={16} />, action: () => tagFolder(node.path) },
    { label: "Print…", icon: <Printer size={16} />, disabled: !node.count, action: () => printFolder(node.path) },
    { label: "Show in File Explorer", icon: <FolderOpen size={16} />, action: () => reveal(node.path) },
    ...(root && !synced
      ? [
          { kind: "separator" } as const,
          {
            label: "Take this folder off the list",
            icon: <FolderMinus size={16} />,
            action: () => void useFontStore.getState().removeFolder(node.path),
          },
        ]
      : []),
  ]);
}

export function FolderTree({
  node,
  depth = 0,
  synced = false,
}: {
  node: FolderNode;
  depth?: number;
  synced?: boolean;
}) {
  const nav = useFontStore((s) => s.nav);
  const expanded = useFontStore((s) => s.expandedFolders.includes(node.key));
  const { toggleFolder, setNav } = useFontStore.getState();
  const row = useRef<HTMLButtonElement>(null);
  const root = depth === 0;
  const label = root && synced ? "Synced folder" : node.label;
  const open = expanded && node.children.length > 0;
  const path = nav.kind === "folder" ? nav.path : null;
  const current = !!path && folderKey(path) === node.key;
  const inside = !open && !!path && inFolder(path, node.path);
  const Icon = root && synced ? FolderSync : !node.available ? FolderX : open ? FolderOpen : Folder;
  useEffect(() => {
    if (current) row.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const branch = e.currentTarget.parentElement!;
    const choice = (el: Element | null | undefined) => el?.querySelector<HTMLButtonElement>(".folder-choice");
    if (e.key === "ArrowRight") {
      if (node.children.length && !open) toggleFolder(node.path);
      else choice(branch.querySelector(":scope > .folder-branch"))?.focus();
    } else if (e.key === "ArrowLeft") {
      if (open) toggleFolder(node.path);
      else choice(branch.parentElement?.closest(".folder-branch"))?.focus();
    } else {
      const rows = [...document.querySelectorAll<HTMLButtonElement>(".folder-choice")];
      rows[rows.indexOf(row.current!) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
    }
  }

  return (
    <div className="folder-branch">
      <div
        className="folder-line"
        style={{ "--indent": `${Math.min(depth, 6) * 13}px` } as CSSProperties}
        onContextMenu={(e) => menu(e, node, root, synced)}
        onKeyDown={onKey}
      >
        {node.children.length > 0 && (
          <button
            className="folder-disclosure"
            tabIndex={-1}
            aria-label={`${open ? "Close" : "Open"} ${label}`}
            aria-expanded={open}
            onClick={() => toggleFolder(node.path)}
          >
            <ChevronRight size={14} strokeWidth={2} />
          </button>
        )}
        <button
          ref={row}
          className={`nav-row folder-choice${current ? " nav-active" : ""}${inside ? " folder-contains" : ""}`}
          title={node.available ? node.path : `${node.path} isn't available right now`}
          data-path={node.path}
          aria-current={current ? "location" : undefined}
          onClick={() => setNav({ kind: "folder", path: node.path })}
        >
          <Icon size={16} strokeWidth={1.5} />
          <span className="nav-label">{label}</span>
          <span className="nav-count tabular">{node.available ? node.count : "–"}</span>
        </button>
        <FolderTagButton path={node.path} />
      </div>
      {open && node.children.map((child) => <FolderTree key={child.key} node={child} depth={depth + 1} />)}
    </div>
  );
}

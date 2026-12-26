// Keep display spelling separate from the key. Windows compares paths without
// regard to drive-letter case, slash direction, or a trailing separator.
function clean(path: string): string {
  const p = path.replace(/^\\\\\?\\/, "");
  const sep = /^[a-z]:/i.test(p) || p.includes("\\") ? "\\" : "/";
  return p.replace(/[\\/]+/g, sep).replace(/[\\/]+$/, "");
}

export function folderKey(path: string): string {
  const s = clean(path).replace(/\\/g, "/");
  return /^[a-z]:/i.test(s) ? s.toLowerCase() : s;
}

function under(path: string, root: string): boolean {
  return path.startsWith(root + "/") && path.length > root.length + 1;
}

export function inFolder(path: string, dir: string): boolean {
  return !!dir && under(folderKey(path), folderKey(dir));
}

/** The folder itself, or anything below it. */
export function isWithin(path: string, root: string | null): boolean {
  return !!root && (folderKey(path) === folderKey(root) || inFolder(path, root));
}

export function folderLabel(dir: string): string {
  const parts = dir.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? dir;
}

export function folderTrail(root: string, path: string): string[] {
  const trail = [root];
  if (!inFolder(path, root)) return trail;
  const sep = root.includes("\\") || /^[a-z]:/i.test(root) ? "\\" : "/";
  let current = clean(root);
  for (const part of clean(path).slice(current.length + 1).split(/[\\/]/)) {
    current += sep + part;
    trail.push(current);
  }
  return trail;
}

// Select an existing child instead of adding a second watcher. If a more
// general root is added later it takes the first covered root's position.
export function watchedRoots(paths: readonly string[]): string[] {
  const out: string[] = [];
  for (const path of paths) {
    const key = folderKey(path);
    if (!path || out.some(p => folderKey(p) === key || under(key, folderKey(p)))) continue;
    let at = out.length;
    for (let i = out.length - 1; i >= 0; --i) {
      if (under(folderKey(out[i]), key)) {
        at = i;
        out.splice(i, 1);
      }
    }
    out.splice(at, 0, path);
  }
  return out;
}

export interface FolderNode {
  key: string;
  path: string;
  label: string;
  count: number;
  available: boolean;
  children: FolderNode[];
}

export interface FolderTree {
  roots: FolderNode[];
  nodes: Map<string, FolderNode>;
}

const sortNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// Only paths within a configured root can contribute nodes. Counts are
// distinct family names in a subtree, never a sum of its child counts.
export function folderTree(
  roots: readonly string[],
  directories: readonly string[],
  faces: readonly {path: string; family: string}[],
): FolderTree {
  const nodes = new Map<string, FolderNode>();
  const parents = new Map<FolderNode, FolderNode>();
  const names = new Map<FolderNode, Set<string>>();
  function add(path: string, parent?: FolderNode) {
    const node: FolderNode = {
      key: folderKey(path), path, label: folderLabel(path), count: 0,
      available: false, children: [],
    };
    nodes.set(node.key, node);
    if (parent) {
      parent.children.push(node);
      parents.set(node, parent);
    }
    return node;
  }
  const top = watchedRoots(roots).map(path => add(path));
  if (!top.length) return {roots: top, nodes};

  function directory(path: string): FolderNode | undefined {
    const key = folderKey(path);
    const exact = nodes.get(key);
    if (exact) {
      exact.available = true;
      return exact;
    }
    const root = top.find(node => under(key, node.key));
    if (!root) return;
    root.available = true;
    let current = root;
    for (const dir of folderTrail(root.path, path).slice(1)) {
      current = nodes.get(folderKey(dir)) ?? add(dir, current);
      current.available = true;
    }
    return current;
  }
  for (const dir of directories) directory(dir);
  for (const face of faces) {
    const file = clean(face.path);
    const at = Math.max(file.lastIndexOf("\\"), file.lastIndexOf("/"));
    if (at < 0) continue;
    let node = directory(file.slice(0, at));
    while (node) {
      let group = names.get(node);
      if (!group) names.set(node, group = new Set());
      if (group.has(face.family)) break;
      group.add(face.family);
      node.count = group.size;
      node = parents.get(node);
    }
  }
  for (const node of nodes.values()) {
    node.children.sort((a,b) => sortNames.compare(a.label,b.label));
  }
  return {roots:top, nodes};
}

// After a removal or rename, keep the nearest existing ancestor selected.
export function closestNode(tree: FolderTree, path: string) {
  let key = folderKey(path);
  while (true) {
    const node = tree.nodes.get(key);
    if (node) return node;
    const slash = key.lastIndexOf("/");
    if (slash < 0) return undefined;
    key = key.slice(0, slash);
  }
}

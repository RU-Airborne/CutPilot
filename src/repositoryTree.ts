export interface RepositoryNode {
  name: string;
  path: string;
  folder: boolean;
  children: RepositoryNode[];
}

export function repositoryTree(files: string[], query = ''): RepositoryNode[] {
  const root: RepositoryNode = { name: '', path: '', folder: true, children: [] };
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  for (const path of new Set(files)) {
    if (!words.every((word) => path.toLocaleLowerCase().includes(word))) continue;
    const segments = path.split('/');
    let parent = root;
    for (let i = 0; i < segments.length; i++) {
      const key = segments.slice(0, i + 1).join('/');
      let node = parent.children.find((n) => n.path === key);
      if (!node) {
        node = { name: segments[i], path: key, folder: i < segments.length - 1, children: [] };
        parent.children.push(node);
      }
      parent = node;
    }
  }
  function sort(nodes: RepositoryNode[]) {
    nodes.sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, undefined, { numeric: true })
    );
    for (const node of nodes) sort(node.children);
  }
  sort(root.children);
  return root.children;
}

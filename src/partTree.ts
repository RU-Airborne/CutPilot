import type { Part } from './types';
export interface PartGroup {
  key: string;
  name: string;
  groups: PartGroup[];
  parts: Part[];
  count: number;
}
export function partGroups(parts: Part[]): PartGroup {
  const root: PartGroup = { key: '', name: '', groups: [], parts: [], count: 0 };
  for (const part of parts) {
    const path = part.assemblyPath.replace(/\\/g, '/').split('/').filter(Boolean);
    if (!/ · body \d+$/.test(part.customLabel ? part.sourceName : part.name)) path.pop();
    let node = root,
      key = '';
    node.count++;
    for (const name of path) {
      key += '/' + name;
      let group = node.groups.find((g) => g.key === key);
      if (!group) {
        group = { key, name: name.replace(/\[\d+\]$/, ''), groups: [], parts: [], count: 0 };
        node.groups.push(group);
      }
      node = group;
      node.count++;
    }
    node.parts.push(part);
  }
  return root;
}
export function groupAncestors(root: PartGroup, id: string): string[] {
  if (root.parts.some((p) => p.id === id)) return [root.key];
  for (const group of root.groups) {
    const result = groupAncestors(group, id);
    if (result.length) return [root.key, ...result];
  }
  return [];
}

/** Match the list render order, skipping descendants of collapsed folders. */
export function visibleGroupParts(tree: PartGroup, collapsed: ReadonlySet<string>) {
  const ordered: Part[] = [];
  function visit(group: PartGroup) {
    if (collapsed.has(group.key)) return;
    group.groups.forEach(visit);
    ordered.push(...group.parts);
  }
  visit(tree);
  return ordered;
}

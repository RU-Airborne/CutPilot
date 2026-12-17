import { expect, it } from 'vitest';
import { repositoryTree, type RepositoryNode } from './repositoryTree';
const files = [
  'Plane.SLDASM',
  'Wing/Ribs/Rib 10.SLDPRT',
  'Wing/Ribs/Rib 2.SLDPRT',
  'Tail/Ribs/Rib 2.SLDPRT',
  'Wing/Wing.SLDASM',
];
const leaves = (nodes: RepositoryNode[]): string[] =>
  nodes.flatMap((n) => (n.folder ? leaves(n.children) : [n.path]));
it('keeps the full folder hierarchy and distinct full paths for equal file names', () => {
  const tree = repositoryTree([...files, files[1]]);
  expect(tree.map((n) => n.name)).toEqual(['Tail', 'Wing', 'Plane.SLDASM']);
  expect(leaves(tree[1].children)).toEqual([
    'Wing/Ribs/Rib 2.SLDPRT',
    'Wing/Ribs/Rib 10.SLDPRT',
    'Wing/Wing.SLDASM',
  ]);
  expect(leaves(tree)).toHaveLength(5);
});
it('searches filenames and folders together, retaining matching ancestors', () => {
  const tree = repositoryTree(files, 'wing rib 2');
  expect(leaves(tree)).toEqual(['Wing/Ribs/Rib 2.SLDPRT']);
  expect(tree[0].children[0].name).toBe('Ribs');
  expect(repositoryTree(files, 'missing')).toEqual([]);
});

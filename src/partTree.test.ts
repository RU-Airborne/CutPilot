import { expect, it } from 'vitest';
import { partGroups, groupAncestors } from './partTree';
import demo from './demo.json';
import type { Part } from './types';
const part = (id: string, path: string) =>
  ({
    ...structuredClone(demo.parts[0]),
    id,
    name: 'Rib',
    assemblyPath: path,
    reviewed: false,
    included: true,
  }) as Part;
it('preserves nested and repeated assembly instances and multibody parts', () => {
  const a = part('a', 'Aircraft/Wing[1]/Rib[1]'),
    b = part('b', 'Aircraft/Wing[2]/Rib[1]'),
    c = { ...part('c', 'Aircraft/Wing[1]/Spar[1]'), name: 'Spar · body 1' };
  const tree = partGroups([a, b, c]);
  expect(tree.count).toBe(3);
  expect(tree.groups[0].groups.map((g) => g.name)).toEqual(['Wing', 'Wing']);
  expect(groupAncestors(tree, 'c')).toEqual([
    '',
    '/Aircraft',
    '/Aircraft/Wing[1]',
    '/Aircraft/Wing[1]/Spar[1]',
  ]);
});

import type { Part, Project } from './types';
import { materialSiblings } from './materialGroups';

export const spareCount = (part: Part) => part.spare ?? 0;
export const targetCount = (part: Part) => part.quantity + spareCount(part);
export const quantityComplete = (part: Part) => part.cut >= targetCount(part);
// Part.quantity is always the effective required total, including in exports
// and shared data. Spares and completed work belong to the whole batch.
export function setAssemblyCopies(project: Project, copies: number): Project {
  const previous = project.assemblyCopies ?? 1;
  if (previous === copies) return project;
  if (!Number.isInteger(copies) || copies < 1 || copies > 1000)
    throw new Error('Choose between 1 and 1,000 copies.');
  const parts = project.parts.map((part) => {
    // A manually entered batch total can override the per-copy quantity.
    if (part.quantity % previous !== 0) return part;
    const quantity = (part.quantity / previous) * copies;
    if (quantity + spareCount(part) > 100000)
      throw new Error(part.name + ' exceeds 100,000 pieces. Choose fewer copies.');
    return { ...part, quantity };
  });
  return { ...project, assemblyCopies: copies, parts };
}
export function savedSpareAmount() {
  const value = Number(localStorage.getItem('cutpilot-spare-amount') || 0);
  return Number.isInteger(value) && value >= 0 && value <= 1000 ? value : 0;
}
export function applySpareAmount(project: Project, amount: number): Project {
  if (!Number.isInteger(amount) || amount < 0 || amount > 1000)
    throw new Error('Spare amount must be between 0 and 1,000.');
  return {
    ...project,
    defaultSpare: amount,
    parts: project.parts.map((part) =>
      part.spareOverride ? part : { ...part, spare: Math.min(amount, 100000 - part.quantity) }
    ),
  };
}

/** Split stock allocations without duplicating placements or completed cuts. */
export function splitMaterial(
  project: Project,
  id: string,
  selectedIds: string[],
  material: string,
  newId: string = crypto.randomUUID()
): Project {
  const source = project.parts.find((part) => part.id === id);
  if (
    source?.sourceStale ||
    (project.gitSource && project.gitSource.commit !== project.gitSource.preparedCommit)
  )
    throw new Error('Wait for the CAD update before splitting material groups.');
  if (source?.previousCut) throw new Error('Compare previous cuts before splitting this part.');
  const selected = new Set(selectedIds),
    instances = source?.instances;
  if (
    !source ||
    !instances ||
    selected.size !== selectedIds.length ||
    !selected.size ||
    selected.size >= instances.length ||
    selected.size >= source.quantity ||
    selectedIds.some((id) => !instances.some((i) => i.id === id))
  )
    throw new Error(
      'Select the occurrences for the new material, leaving at least one in the current group.'
    );
  if (!material.trim() || material.trim().toLowerCase() === source.material.trim().toLowerCase())
    throw new Error('Choose a different material for these occurrences.');
  if (project.parts.some((p) => p.id === newId)) throw new Error('This material group already exists.');
  const kept = instances.filter((i) => !selected.has(i.id)),
    moved = instances.filter((i) => selected.has(i.id));
  const family = [source, ...materialSiblings(project, source)];
  const splitOrigin =
    source.splitOrigin || family.find((p) => p.splitOrigin)?.splitOrigin || family.map((p) => p.id).sort()[0];
  const relatives = new Set(family.map((p) => p.id));
  const movedQuantity = moved.length * (project.assemblyCopies ?? 1);
  if (movedQuantity >= source.quantity)
    throw new Error('Increase the required total before splitting these copies.');
  const original = {
    ...source,
    splitOrigin,
    allocationId: source.allocationId || source.id,
    instances: kept,
    mesh: kept[0].mesh,
    quantity: source.quantity - movedQuantity,
  };
  const added: Part = {
    ...source,
    splitOrigin,
    id: newId,
    allocationId: newId,
    instances: moved,
    mesh: moved[0].mesh,
    material: material.trim(),
    quantity: movedQuantity,
    subassemblyCut: undefined,
    spare: Math.min(project.defaultSpare ?? 0, 100000 - movedQuantity),
    spareOverride: false,
    cut: 0,
    cutDate: undefined,
    reviewed: false,
    pdfUrl: undefined,
  };
  return {
    ...project,
    parts: project.parts.flatMap((part) =>
      part.id === id ? [original, added] : [relatives.has(part.id) ? { ...part, splitOrigin } : part]
    ),
  };
}

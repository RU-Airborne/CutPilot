import { Search } from 'lucide-react';
import type { Part } from '../types';

export function matchesPart(part: Part, query: string) {
  const term = query.trim().toLowerCase();
  return (
    !term ||
    [part.name, part.sourceName, part.assemblyPath, part.material, part.notes].some((field) =>
      field.toLowerCase().includes(term)
    )
  );
}

export default function QueueSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="search queue-search">
      <Search size={15} />
      <input
        type="search"
        aria-label="Search queue"
        placeholder="Find part or material…"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onChange('');
        }}
      />
    </label>
  );
}

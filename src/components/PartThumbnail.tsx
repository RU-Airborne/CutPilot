import { Box } from 'lucide-react';
import type { Part } from '../types';
import { status } from '../model';
import Profile from './Profile';

export default function PartThumbnail({ part }: { part: Part }) {
  return (
    <span className={'part-thumbnail ' + status(part)}>
      {part.profile ? (
        <Profile part={part} compact />
      ) : (
        <Box size={20} aria-label="No verified flat profile" />
      )}
    </span>
  );
}

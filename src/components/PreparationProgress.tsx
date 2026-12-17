import { useEffect, useState } from 'react';
import type { PreparationStatus } from '../types';

export default function PreparationProgress({ status }: { status: PreparationStatus }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - status.started) / 1000));
  const total = status.total || 0;
  return (
    <div className="preparation-progress">
      <span role="status">{status.message}</span>
      <small>
        {total > 0 && `${status.completed ?? 0} / ${total} · `}
        {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed
      </small>
      <progress
        aria-label={status.message}
        max={total || 1}
        value={total > 0 ? (status.completed ?? 0) : undefined}
      />
    </div>
  );
}

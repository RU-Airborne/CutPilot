// Adapted from SolidLocker UserAvatar, GPL-3.0.
import { useState } from 'react';

export function UserAvatar({ image, name, size }: { image?: string; name: string; size: number }) {
  const [failed, setFailed] = useState('');
  if (image && image !== failed)
    return (
      <img
        src={image}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        className="avatar-img"
        style={{ width: size, height: size }}
        onError={() => setFailed(image)}
      />
    );
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('');
  return (
    <span className="avatar-img avatar-initials" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {initials}
    </span>
  );
}

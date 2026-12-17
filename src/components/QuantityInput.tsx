import { useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus } from 'lucide-react';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  disabled?: boolean;
  target?: number;
}

export default function QuantityInput({ label, value, min, max, onCommit, disabled = false, target }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = draft === null ? value : /^\d+$/.test(draft) ? Number(draft) : NaN;
  const valid = Number.isSafeInteger(parsed) && parsed >= min && parsed <= max;
  function commit(next: number) {
    setDraft(null);
    if (!disabled && Number.isSafeInteger(next) && next >= min && next <= max && next !== value)
      onCommit(next);
  }
  function step(delta: number) {
    commit(Math.min(max, Math.max(min, (valid ? parsed : value) + delta)));
  }
  // A text input with spinbutton semantics keeps trackpad scrolling on the page.
  const field = (
    <input
      type="text"
      inputMode="numeric"
      role="spinbutton"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={valid ? parsed : value}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null) commit(parsed);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          step(e.key === 'ArrowUp' ? 1 : -1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(null);
        }
      }}
    />
  );
  const arrow = (up: boolean) => {
    const Icon = target === undefined ? (up ? ChevronUp : ChevronDown) : up ? Plus : Minus;
    const name = target === undefined ? label.toLowerCase() : 'cut quantity';
    return (
      <button
        type="button"
        aria-label={(up ? 'Increase ' : 'Decrease ') + name}
        disabled={disabled || (up ? (valid ? parsed : value) >= max : (valid ? parsed : value) <= min)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => step(up ? 1 : -1)}
      >
        <Icon size={target === undefined ? 13 : 16} />
      </button>
    );
  };
  return target === undefined ? (
    <div className="quantity-input">
      {field}
      <div className="quantity-arrows">
        {arrow(true)}
        {arrow(false)}
      </div>
    </div>
  ) : (
    <div className="cut-counter">
      {arrow(false)}
      {field}
      <span>/ {target}</span>
      {arrow(true)}
    </div>
  );
}

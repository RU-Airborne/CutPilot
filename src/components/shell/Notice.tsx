// SolidLocker notice markup and motion; the styling is shared in solidlocker/glass.css.
import { shortId } from '../../shortId';
export function Notice({
  message,
  error,
  onDismiss,
}: {
  message: string;
  error?: boolean;
  onDismiss: () => void;
}) {
  return (
    <div className={'notice' + (error ? ' warn' : '')} role={error ? 'alert' : 'status'}>
      <span>{shortId(message)}</span>
      <button className="notice-ok" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

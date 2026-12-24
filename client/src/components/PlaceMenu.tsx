import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api.ts';

/** A three-dot menu beside a business: "Doesn't match this activity" hides it and tells us it's a bad fit. */
export function PlaceMenu({
  activityId,
  placeId,
  name,
  onHidden,
}: {
  activityId: number;
  placeId: number;
  name: string;
  onHidden: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.scrollIntoView({ block: 'nearest' }); // not hidden behind the tab bar
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  async function notAMatch() {
    setBusy(true);
    setError(null);
    try {
      await api.placeNotAMatch(activityId, placeId);
      setOpen(false);
      onHidden();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="place-menu" ref={root}>
      <button
        type="button"
        className="kebab"
        aria-label={`More options for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>
      {open && (
        <div className="menu" role="menu" ref={menu}>
          <button type="button" role="menuitem" className="menu-item" onClick={notAMatch} disabled={busy}>
            This doesn’t match the activity
          </button>
          {error && (
            <p className="error small" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

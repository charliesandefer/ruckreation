import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';

/** The "delete my account" control: explains what goes, asks for the password, then deletes. */
export function DeleteAccount() {
  const { setMe } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  function close() {
    setOpen(false);
    setPassword('');
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password) return setError('Enter your password to confirm');
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(password);
      setMe(null); // signed out: the app returns to the login screen
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
      setBusy(false);
    }
  }

  return (
    <section className="panel danger-zone" aria-labelledby="delete-h">
      <h2 id="delete-h">Delete account</h2>
      <p className="muted">Permanently delete your account and everything tied to it. This can’t be undone.</p>
      <button type="button" className="btn btn-danger" onClick={() => setOpen(true)}>
        Delete my account…
      </button>

      <dialog ref={dialog} className="rate-dialog" aria-labelledby="delete-dialog-h" onCancel={close} onClose={() => open && close()}>
        <form onSubmit={submit} noValidate>
          <h2 id="delete-dialog-h">Delete your account?</h2>
          <p>This permanently removes:</p>
          <ul className="delete-list">
            <li>your profile, picture, location and preferences</li>
            <li>your saved and completed activities</li>
            <li>your ratings, including any shown to other users</li>
            <li>your “I’m going” on events</li>
          </ul>
          <div className="field">
            <label htmlFor="delete-password">Enter your password to confirm</label>
            <input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!error} />
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="rate-actions">
            <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
              Keep my account
            </button>
            <button type="submit" className="btn btn-danger" disabled={busy}>
              {busy ? 'Deleting…' : 'Delete everything'}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

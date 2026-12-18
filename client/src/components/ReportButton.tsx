import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.ts';

const REASONS = [
  { value: 'inappropriate-name', label: 'Inappropriate name' },
  { value: 'inappropriate-picture', label: 'Inappropriate picture' },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'harassment', label: 'Harassment or abuse' },
  { value: 'other', label: 'Something else' },
];

/** "Report" next to another person's name: sends a note to the operator, who decides what to do. */
export function ReportButton({ userId, name, activityId }: { userId: number; name: string; activityId?: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [state, setState] = useState<'form' | 'sent'>('form');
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
    setState('form');
    setReason('');
    setNote('');
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) return setError('Pick a reason');
    setBusy(true);
    setError(null);
    try {
      await api.report({ userId, reason, activityId, note: note.trim() || undefined });
      setState('sent');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn-link report-link" onClick={() => setOpen(true)} aria-label={`Report ${name}`}>
        Report
      </button>
      <dialog ref={dialog} className="rate-dialog" aria-labelledby={`report-h-${userId}`} onCancel={close} onClose={() => open && close()}>
        {state === 'sent' ? (
          <>
            <h2 id={`report-h-${userId}`}>Thanks, we’ll take a look</h2>
            <p className="muted">The person won’t be told who reported them.</p>
            <div className="rate-actions">
              <button type="button" className="btn btn-primary" onClick={close}>
                Done
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h2 id={`report-h-${userId}`}>Report {name}</h2>
            <fieldset className="report-reasons">
              <legend className="muted">What’s the problem?</legend>
              {REASONS.map((r) => (
                <label key={r.value} className="report-reason">
                  <input type="radio" name={`reason-${userId}`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <div className="field">
              <label htmlFor={`report-note-${userId}`}>Anything else we should know? (optional)</label>
              <textarea id={`report-note-${userId}`} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="rate-actions">
              <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

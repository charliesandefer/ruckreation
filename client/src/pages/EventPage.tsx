import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { EventView } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { useAuth } from '../auth.tsx';
import { ReportButton } from '../components/ReportButton.tsx';
import { UserChip } from '../components/UserChip.tsx';

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function EventPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const { me } = useAuth();
  const [ev, setEv] = useState<EventView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .event(id)
      .then((e) => (setEv(e), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  async function toggle() {
    if (!ev || busy) return;
    setBusy(true);
    setError(null);
    try {
      setEv(ev.attending ? await api.leaveEvent(ev.id) : await api.attendEvent(ev.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page event-page">
      <button type="button" className="btn-link back" onClick={() => navigate(-1)}>
        ← Back
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!ev && !error && <p className="muted center" aria-busy="true">Loading…</p>}
      {ev && (
        <>
          <header className="page-head">
            <h1>{ev.title}</h1>
            <p className="muted">
              {when(ev.startsAt)}
              {ev.venueName ? ` · ${ev.venueName}` : ''}
            </p>
            <p className="muted small">
              For <Link to={`/activities/${ev.activityId}`}>{ev.activityName}</Link>
              {' · '}
              <a href={ev.sourceUrl} target="_blank" rel="noopener noreferrer">
                Event page{ev.source === 'ticketmaster' ? ' (Ticketmaster)' : ''}
              </a>
            </p>
          </header>

          {ev.past ? (
            <p className="muted">This event has already happened.</p>
          ) : (
            <button type="button" className={`btn ${ev.attending ? 'btn-secondary' : 'btn-primary'}`} onClick={toggle} disabled={busy} aria-pressed={ev.attending}>
              {ev.attending ? 'You’re going · Cancel' : 'I’m going'}
            </button>
          )}
          {ev.attending && !ev.past && <p className="muted small">Other users can see that you’re going, with your name and picture.</p>}

          <section aria-label="Who's going" className="panel">
            <h2>{ev.attendeeCount > 0 ? `${ev.attendeeCount} planning to attend` : 'No one has said they’re going yet'}</h2>
            {ev.attendees.length > 0 && (
              <ul className="people">
                {ev.attendees.map((u) => (
                  <li key={u.id}>
                    <UserChip user={u} you={u.id === me?.user.id} />
                    {u.id !== me?.user.id && <ReportButton userId={u.id} name={u.displayName} />}
                  </li>
                ))}
              </ul>
            )}
            {ev.attendeeCount > ev.attendees.length && <p className="muted small">and {ev.attendeeCount - ev.attendees.length} more</p>}
          </section>
        </>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-brand">
        <img src="/icon.svg" alt="" width={56} height={56} />
        <h1>Ruckreation</h1>
      </div>
      <div className="panel stack">
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** The page the emailed link opens. Confirms the address, then sends the person on. */
export function VerifyEmailPage() {
  const { me, setMe } = useAuth();
  const token = useRef(new URLSearchParams(window.location.search).get('token') ?? '');
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token.current ? 'working' : 'failed');
  const [error, setError] = useState<string | null>(token.current ? null : 'This confirmation link is incomplete.');
  const started = useRef(false);

  useEffect(() => {
    if (!token.current || started.current) return;
    started.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    api
      .verifyEmail(token.current)
      .then(async () => {
        setState('done');
        // If they're signed in on this device, let the app through right away.
        if (me) api.me().then(setMe).catch(() => {});
      })
      .catch((e) => {
        setError(e instanceof ApiError ? e.message : 'Something went wrong');
        setState('failed');
      });
  }, [me, setMe]);

  if (state === 'working') return <Shell title="Confirming your email…"><p aria-busy="true" className="muted">One moment.</p></Shell>;
  if (state === 'done') {
    return (
      <Shell title="Email confirmed">
        <p role="status">Thanks, your email address is confirmed.</p>
        <Link className="btn btn-primary" to={me ? '/discover' : '/login'}>
          {me ? 'Continue' : 'Log in'}
        </Link>
      </Shell>
    );
  }
  return (
    <Shell title="That link didn’t work">
      <p role="alert">{error}</p>
      <Link to={me ? '/' : '/login'}>{me ? 'Request a new link' : 'Log in to request a new link'}</Link>
    </Shell>
  );
}

/** Shown to a signed-in account that hasn't confirmed its email yet. */
export function VerifyGate() {
  const { me, setMe, logout } = useAuth();
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function resend() {
    setBusy(true);
    setError(null);
    try {
      setNote((await api.resendVerification()).message);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    setError(null);
    try {
      const fresh = await api.me();
      setMe(fresh);
      if (!fresh.user.emailVerified) setError('Not confirmed yet. Open the link in the email we sent.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    }
  }

  return (
    <Shell title="Confirm your email">
      <p>
        We sent a link to <strong>{me?.user.email}</strong>. Open it to start using Ruckreation. It’s valid for 24 hours.
      </p>
      {note && <p role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn btn-primary" onClick={check}>
        I’ve confirmed it
      </button>
      <button type="button" className="btn btn-secondary" onClick={resend} disabled={busy}>
        Send the link again
      </button>
      <button type="button" className="btn-link" onClick={logout}>
        Log out
      </button>
    </Shell>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PASSWORD_MIN } from '../../../shared/constants.ts';
import { api, ApiError } from '../api.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setError('Enter a valid email address');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Shell title="Check your email">
        <p role="status">If that email has an account, a reset link is on its way. It expires in 1 hour.</p>
        <p className="muted small">Nothing there? Check spam, or try again in a few minutes.</p>
        <Link to="/login">Back to log in</Link>
      </Shell>
    );
  }
  return (
    <Shell title="Reset your password">
      <form className="stack" onSubmit={submit} noValidate>
        <p className="muted">Enter your email and we’ll send you a link to choose a new password.</p>
        <div className="field">
          <label htmlFor="forgot-email">Email</label>
          <input id="forgot-email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
        <p className="center muted">
          <Link to="/login">Back to log in</Link>
        </p>
      </form>
    </Shell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  // Read the token once, then take it out of the address bar and history.
  const [token] = useState(() => params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (token) window.history.replaceState(null, '', window.location.pathname);
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < PASSWORD_MIN) return setError(`Password must be at least ${PASSWORD_MIN} characters`);
    if (password !== confirm) return setError('The two passwords don’t match');
    setBusy(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <Shell title="This link isn’t valid">
        <p>The reset link is incomplete. Open the link from your email again, or request a new one.</p>
        <Link to="/forgot-password">Request a new link</Link>
      </Shell>
    );
  }
  if (done) {
    return (
      <Shell title="Password changed">
        <p role="status">Your password is updated. You’ve been signed out everywhere, so log in with the new one.</p>
        <Link className="btn btn-primary" to="/login">
          Log in
        </Link>
      </Shell>
    );
  }
  return (
    <Shell title="Choose a new password">
      <form className="stack" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="hint">At least {PASSWORD_MIN} characters.</p>
        </div>
        <div className="field">
          <label htmlFor="confirm-password">Confirm new password</label>
          <input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {error && (
          <p className="error" role="alert">
            {error} {/expired|invalid/.test(error) && <Link to="/forgot-password">Request a new link</Link>}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </Shell>
  );
}

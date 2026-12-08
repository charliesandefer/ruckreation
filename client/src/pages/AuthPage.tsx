import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { PASSWORD_MIN } from '../../../shared/constants.ts';
import { api, ApiError } from '../api.ts';
import { useAuth } from '../auth.tsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { setMe } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const f: Record<string, string> = {};
    if (signup && !displayName.trim()) f.displayName = 'Tell us what to call you';
    if (!EMAIL_RE.test(email.trim())) f.email = 'Enter a valid email address';
    if (signup && password.length < PASSWORD_MIN) f.password = `At least ${PASSWORD_MIN} characters`;
    if (!signup && !password) f.password = 'Enter your password';
    setFields(f);
    setError(null);
    if (Object.keys(f).length) return;

    setBusy(true);
    try {
      setMe(signup ? await api.signup({ displayName, email, password }) : await api.login({ email, password }));
    } catch (err) {
      if (err instanceof ApiError) {
        setFields(err.fields ?? {});
        setError(err.message);
      } else setError('Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-brand">
        <img src="/icon.svg" alt="" width={56} height={56} />
        <h1>Ruckreation</h1>
        <p>Things to do near you, one at a time.</p>
      </div>
      <form className="panel stack" onSubmit={submit} noValidate>
        <h2>{signup ? 'Create your account' : 'Welcome back'}</h2>
        {signup && (
          <div className="field">
            <label htmlFor="displayName">Name</label>
            <input
              id="displayName"
              autoComplete="nickname"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              aria-invalid={!!fields.displayName}
              maxLength={50}
            />
            {fields.displayName && <p className="field-error">{fields.displayName}</p>}
          </div>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!fields.email}
          />
          {fields.email && <p className="field-error">{fields.email}</p>}
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete={signup ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!fields.password}
          />
          {!signup && (
            <p className="hint">
              <Link to="/forgot-password">Forgot password?</Link>
            </p>
          )}
          {signup && !fields.password && <p className="hint">At least {PASSWORD_MIN} characters.</p>}
          {fields.password && <p className="field-error">{fields.password}</p>}
        </div>
        {error && !Object.keys(fields).length && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'One moment…' : signup ? 'Sign up' : 'Log in'}
        </button>
        <p className="center muted">
          {signup ? (
            <>
              Already have an account? <Link to="/login">Log in</Link>
            </>
          ) : (
            <>
              New here? <Link to="/signup">Create an account</Link>
            </>
          )}
        </p>
      </form>
    </div>
  );
}

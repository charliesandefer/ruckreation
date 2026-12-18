import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { DISPLAY_NAME_MAX, type ActivityLevel, type Me } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { useAuth, useMe } from '../auth.tsx';
import {
  ActivityLevelPicker,
  BudgetPicker,
  HouseholdFields,
  householdError,
  PreferenceRatings,
  type Household,
} from '../components/fields.tsx';
import { DeleteAccount } from '../components/DeleteAccount.tsx';
import { LocationPicker } from '../components/LocationPicker.tsx';

export function SettingsPage() {
  const { me, setMe } = useMe();
  const { logout } = useAuth();
  const p = me.profile;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Profile</h1>
      </header>

      <AvatarSection me={me} onSaved={setMe} />

      <EditableSection
        title="Name"
        initial={p.displayName}
        validate={(v) => (v.trim() ? null : 'Name can’t be empty')}
        save={(v) => api.updateProfile({ displayName: v.trim() })}
        onSaved={setMe}
        render={(v, set) => (
          <div className="field">
            <label htmlFor="settings-name">Display name</label>
            <input id="settings-name" value={v} maxLength={DISPLAY_NAME_MAX} onChange={(e) => set(e.target.value)} />
          </div>
        )}
      />

      <section className="panel" aria-labelledby="loc-h">
        <h2 id="loc-h">Location</h2>
        <LocationPicker location={p.location} onSaved={setMe} />
      </section>

      <EditableSection<Household>
        title="Household"
        initial={{ hasChildren: p.hasChildren, childAgeRanges: p.childAgeRanges }}
        validate={householdError}
        save={(v) => api.updateProfile({ hasChildren: v.hasChildren!, childAgeRanges: v.childAgeRanges })}
        onSaved={setMe}
        render={(v, set) => <HouseholdFields value={v} onChange={set} />}
      />

      <EditableSection<ActivityLevel | null>
        title="Activity level"
        initial={p.activityLevel}
        validate={(v) => (v ? null : 'Pick an activity level')}
        save={(v) => api.updateProfile({ activityLevel: v! })}
        onSaved={setMe}
        render={(v, set) => <ActivityLevelPicker value={v} onChange={set} />}
      />

      <EditableSection<number | null>
        title="Budget"
        initial={p.budgetLevel}
        validate={(v) => (v ? null : 'Pick a budget level')}
        save={(v) => api.updateProfile({ budgetLevel: v! })}
        onSaved={setMe}
        render={(v, set) => <BudgetPicker value={v} onChange={set} />}
      />

      <EditableSection<Record<string, number>>
        title="Interests"
        initial={p.preferences}
        save={(v) => api.setPreferences(v)}
        onSaved={setMe}
        render={(v, set) => <PreferenceRatings value={v} onChange={set} />}
      />

      <section className="panel" aria-labelledby="acct-h">
        <h2 id="acct-h">Account</h2>
        <p className="muted">
          Signed in as <strong>{me.user.email}</strong>
        </p>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          Log out
        </button>
      </section>

      <DeleteAccount />

      <p className="muted small center">
        <Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/photo-credits">Photo credits</Link>
      </p>
    </div>
  );
}

/**
 * A settings card with its own draft: edits stay local until Save, and Cancel
 * puts the saved value back.
 */
function EditableSection<T>({
  title,
  initial,
  validate,
  save,
  onSaved,
  render,
}: {
  title: string;
  initial: T;
  validate?: (v: T) => string | null;
  save: (v: T) => Promise<Me>;
  onSaved: (me: Me) => void;
  render: (value: T, set: (v: T) => void) => ReactNode;
}) {
  const [draft, setDraft] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const dirty = canonical(draft) !== canonical(initial);
  const headingId = `h-${title.replace(/\W+/g, '-').toLowerCase()}`;

  async function onSave() {
    const problem = validate?.(draft) ?? null;
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onSaved(await save(draft));
      setSavedAt(Date.now());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {render(draft, (v) => {
        setDraft(v);
        setSavedAt(null);
      })}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {dirty ? (
        <div className="row end">
          <button type="button" className="btn btn-ghost" onClick={() => (setDraft(initial), setError(null))} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={busy}>
            {busy ? 'Saving…' : `Save ${title.toLowerCase()}`}
          </button>
        </div>
      ) : (
        savedAt && (
          <p className="saved" role="status">
            Saved
          </p>
        )
      )}
    </section>
  );
}

function AvatarSection({ me, onSaved }: { me: Me; onSaved: (me: Me) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { avatarUrl, displayName } = me.profile;

  async function upload(file: File) {
    setError(null);
    if (file.size > 5 * 1024 * 1024) {
      setError('Profile pictures must be 5 MB or smaller');
      return;
    }
    setBusy(true);
    try {
      onSaved(await api.uploadAvatar(file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.removeAvatar());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel avatar-panel" aria-label="Profile picture">
      <div className="avatar" aria-hidden={!avatarUrl}>
        {avatarUrl ? <img src={avatarUrl} alt="Your profile picture" /> : <span>{initials(displayName)}</span>}
      </div>
      <div className="stack-sm">
        <strong className="avatar-name">{displayName}</strong>
        <div className="row">
          <label className={`btn btn-secondary btn-sm ${busy ? 'disabled' : ''}`}>
            {busy ? 'Uploading…' : avatarUrl ? 'Change photo' : 'Add photo'}
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="visually-hidden"
              disabled={busy}
              data-testid="avatar-input"
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
          </label>
          {avatarUrl && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={remove} disabled={busy}>
              Remove
            </button>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/** JSON with sorted keys and sorted primitive arrays, so order alone never counts as an edit. */
function canonical(v: unknown): string {
  return JSON.stringify(v, (_k, val) => {
    if (Array.isArray(val)) return val.every((x) => typeof x !== 'object') ? [...val].sort() : val;
    if (val && typeof val === 'object')
      return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)));
    return val;
  });
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

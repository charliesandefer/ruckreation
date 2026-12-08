import { useEffect, useId, useRef, useState } from 'react';
import type { CityResult, Me, ProfileLocation } from '../../../shared/constants.ts';
import { api, ApiError, getDevicePosition } from '../api.ts';
import { CrosshairIcon, PinIcon } from './icons.tsx';

/**
 * Lets the user pick between live device location and a typed US city.
 * Saves straight to the server (there is nothing to "draft" here) and
 * reports the updated user back through onSaved.
 */
export function LocationPicker({ location, onSaved }: { location: ProfileLocation | null; onSaved: (me: Me) => void }) {
  const [busy, setBusy] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [showCity, setShowCity] = useState(location?.mode === 'city');
  const [error, setError] = useState<string | null>(null);

  async function useDevice() {
    setBusy(true);
    setDeviceError(null);
    setError(null);
    try {
      const pos = await getDevicePosition();
      onSaved(await api.setLocation({ mode: 'device', ...pos }));
      setShowCity(false);
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else {
        setDeviceError(`${(err as Error).message} You can type your city instead.`);
        setShowCity(true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function pickCity(c: CityResult) {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.setLocation({ mode: 'city', city: c.name, state: c.state }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="location-current" aria-live="polite">
        <PinIcon />
        {location == null ? (
          <span className="muted">No location set yet</span>
        ) : location.mode === 'device' ? (
          <span>
            <strong>Using this device’s location</strong>
            <span className="muted"> · updates when you open the app</span>
          </span>
        ) : (
          <span>
            <strong>
              {location.city}, {location.state}
            </strong>
            <span className="muted"> · typed city</span>
          </span>
        )}
      </div>

      <button type="button" className="btn btn-secondary" onClick={useDevice} disabled={busy}>
        <CrosshairIcon />
        {location?.mode === 'device' ? 'Refresh my location' : 'Use my current location'}
      </button>
      {deviceError && (
        <p className="notice" role="alert">
          {deviceError}
        </p>
      )}

      {showCity ? (
        <CitySearch onPick={pickCity} disabled={busy} />
      ) : (
        <button type="button" className="btn btn-link" onClick={() => setShowCity(true)}>
          Type a city instead
        </button>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function CitySearch({ onPick, disabled }: { onPick: (c: CityResult) => void; disabled: boolean }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CityResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(() => {
      api
        .searchCities(q)
        .then((r) => {
          if (n !== seq.current) return;
          setResults(r);
          setActive(0);
        })
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [query]);

  function choose(c: CityResult) {
    setQuery(`${c.name}, ${c.state}`);
    setOpen(false);
    onPick(c);
  }

  return (
    <div className="field combobox">
      <label htmlFor={`${listId}-input`}>US city</label>
      <input
        id={`${listId}-input`}
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Start typing, e.g. Austin, TX"
        value={query}
        disabled={disabled}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || results.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(results[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && results.length > 0 && (
        <ul id={listId} role="listbox" className="listbox">
          {results.map((c, i) => (
            <li
              key={`${c.name}|${c.state}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(c)}
            >
              {c.name}, {c.state}
            </li>
          ))}
        </ul>
      )}
      {open && query.trim().length >= 2 && results.length === 0 && <p className="hint">No matching US cities yet…</p>}
    </div>
  );
}

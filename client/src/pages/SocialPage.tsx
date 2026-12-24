import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { SocialPost } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { ReportButton } from '../components/ReportButton.tsx';
import { Stars } from '../components/Stars.tsx';
import { UsersIcon } from '../components/icons.tsx';
import { UserChip } from '../components/UserChip.tsx';

type Scope = 'all' | 'city';

function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** What other people have been doing: public ratings and comments, newest first, scrolling forever. */
export function SocialPage() {
  const [scope, setScope] = useState<Scope>('all');
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const generation = useRef(0);
  const loadingRef = useRef(false);

  const load = useCallback(
    async (reset: boolean, before: string | null, s: Scope) => {
      if (loadingRef.current) return;
      loadingRef.current = true;
      const gen = reset ? ++generation.current : generation.current;
      setLoading(true);
      try {
        const res = await api.social({ scope: s, before });
        if (gen !== generation.current) return; // the filter changed while this was loading
        setPosts((p) => (reset ? res.posts : [...p, ...res.posts]));
        setCursor(res.nextCursor);
        setCity(res.currentCity ? `${res.currentCity.name}, ${res.currentCity.state}` : null);
        setError(null);
        setStarted(true);
      } catch (e) {
        if (gen === generation.current) setError((e as Error).message);
      } finally {
        loadingRef.current = false;
        if (gen === generation.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setPosts([]);
    setCursor(null);
    loadingRef.current = false;
    void load(true, null, scope);
  }, [scope, load]);

  // Load the next page when the end of the list scrolls into view.
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || !cursor || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void load(false, cursor, scope);
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, scope, load, posts.length]);

  return (
    <div className="page social">
      <header className="page-head">
        <h1>Social</h1>
        <p className="muted">What people are doing around Ruckreation.</p>
      </header>

      <div className="segmented" role="tablist" aria-label="Which posts">
        <button type="button" role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
          Everywhere
        </button>
        <button type="button" role="tab" aria-selected={scope === 'city'} className={scope === 'city' ? 'on' : ''} onClick={() => setScope('city')}>
          {city ? `${city.split(',')[0]} only` : 'My city'}
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error} <button className="btn-link" onClick={() => load(true, null, scope)}>Try again</button>
        </p>
      )}
      {loading && posts.length === 0 && !error && <p className="muted center" aria-busy="true">Loading…</p>}

      {started && !loading && posts.length === 0 && !error && (
        <div className="empty">
          <div className="empty-art">
            <UsersIcon />
          </div>
          <h2>Nothing here yet</h2>
          <p className="muted">
            {scope === 'city'
              ? 'No public ratings from this city yet. Try Everywhere, or be the first: finish an activity and rate it.'
              : 'When people finish an activity and share their rating, it shows up here. Finish one and rate it to start things off.'}
          </p>
        </div>
      )}

      <ul className="feed-list">
        {posts.map((p) => (
          <li key={`${p.user.id}-${p.activityId}`}>
            <Post post={p} />
          </li>
        ))}
        {cursor && <li ref={end} className="feed-end" aria-hidden="true" />}
      </ul>
      {cursor && (
        <p className="center">
          <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={() => load(false, cursor, scope)}>
            {loading ? 'Loading…' : 'Load more'}
          </button>
        </p>
      )}
      {started && !cursor && posts.length > 0 && <p className="muted small center">You’re all caught up.</p>}
    </div>
  );
}

function Post({ post: p }: { post: SocialPost }) {
  const [photoOk, setPhotoOk] = useState(true);
  return (
    <article className="post" aria-label={`${p.user.displayName}: ${p.activityName}`}>
      <div className="post-head">
        <UserChip user={p.user} you={p.mine} />
        <span className="muted small">{ago(p.at)}</span>
        {!p.mine && <ReportButton userId={p.user.id} name={p.user.displayName} activityId={p.activityId} />}
      </div>
      <div className="post-body">
        {photoOk && <img className="act-photo" src={p.photoUrl} alt="" loading="lazy" onError={() => setPhotoOk(false)} />}
        <div>
          <h2>
            <Link to={`/activities/${p.activityId}`}>{p.activityName}</Link>
          </h2>
          <p className="muted small">
            {p.city.name}, {p.city.state}
          </p>
          <div className="post-rating">
            {p.rating !== null && <Stars value={p.rating} />}
            {p.wouldRepeat !== null && <span className="muted small">{p.wouldRepeat ? 'Would try again' : 'Wouldn’t try again'}</span>}
          </div>
        </div>
      </div>
      {p.comment && <p className="comment">{p.comment}</p>}
    </article>
  );
}

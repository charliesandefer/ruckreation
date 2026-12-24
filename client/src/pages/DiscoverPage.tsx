import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Link } from 'react-router';
import type { FeedAction, FeedCard, FeedState } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { CheckIcon, CompassIcon, HeartIcon, XIcon } from '../components/icons.tsx';
import { RatePrompt } from '../components/RatePrompt.tsx';

const SWIPE_PX = 110;
const POLL_MS = 3000;

export function DiscoverPage() {
  const [feed, setFeed] = useState<FeedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState<{ id: number; name: string } | null>(null);

  const load = useCallback(() => {
    api
      .feed()
      .then((f) => (setFeed(f), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  // While the area's data is being fetched for the first time, check back until it's ready.
  useEffect(() => {
    if (feed?.status !== 'preparing') return;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [feed?.status, load]);

  async function act(card: FeedCard, action: FeedAction) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setFeed(await api.respond(card.activityId, action));
      if (action === 'done') setRating({ id: card.activityId, name: card.name });
      window.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page discover">
      <header className="page-head discover-head">
        <h1>Discover</h1>
        {feed && 'area' in feed && feed.area && <p className="area-chip">Near {feed.area}</p>}
      </header>

      {error && (
        <p className="error" role="alert">
          {error} <button className="btn-link" onClick={load}>Try again</button>
        </p>
      )}
      {!feed && !error && <p className="muted center" aria-busy="true">Loading…</p>}
      {feed?.status === 'ready' && (
        <>
          <ActivityCard key={feed.card.activityId} card={feed.card} busy={busy} onAct={(a) => act(feed.card, a)} />
          <p className="muted center remaining">{feed.remaining - 1 > 0 ? `${feed.remaining - 1} more after this` : 'This is the last one for now'}</p>
        </>
      )}
      {feed?.status === 'empty' && (
        <Empty title="You’re all caught up" body="You’ve been through everything we have in range right now. Check back in a few days; we refresh the list regularly." />
      )}
      {feed?.status === 'preparing' && (
        <Empty title={`Finding things to do near ${feed.area}`} body="This is the first time we’ve looked in your area, so it takes a minute. This page updates by itself." spinner />
      )}
      {feed?.status === 'unavailable' && <Unavailable reason={feed.reason} />}
      {rating && (
        <RatePrompt
          key={rating.id}
          name={rating.name}
          title="How was it?"
          onSave={async (review) => {
            await api.reviewActivity(rating.id, review);
          }}
          onClose={() => setRating(null)}
        />
      )}
    </div>
  );
}

function Empty({ title, body, spinner }: { title: string; body: string; spinner?: boolean }) {
  return (
    <div className="empty" role="status">
      <div className={`empty-art ${spinner ? 'spin' : ''}`}>
        <CompassIcon />
      </div>
      <h2>{title}</h2>
      <p className="muted">{body}</p>
    </div>
  );
}

function Unavailable({ reason }: { reason: 'no-provider' | 'capacity' | 'failed' | 'no-location' }) {
  if (reason === 'no-location') {
    return (
      <Empty title="Set your location" body="We need to know where you are to find things nearby. You can set it on the Profile tab." />
    );
  }
  const body =
    reason === 'no-provider'
      ? 'Activity data isn’t connected on this server yet.'
      : reason === 'capacity'
        ? 'We’re at today’s limit for adding new areas. Please check back tomorrow.'
        : 'We couldn’t load activities for your area just now. We’ll try again shortly.';
  return (
    <div className="empty" role="status">
      <h2>Nothing to show yet</h2>
      <p className="muted">{body}</p>
    </div>
  );
}

const PRICE = ['', '$', '$$', '$$$', '$$$$'];

function ActivityCard({ card, busy, onAct }: { card: FeedCard; busy: boolean; onAct: (a: FeedAction) => void }) {
  const [photoOk, setPhotoOk] = useState(true);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<'like' | 'pass' | null>(null);
  const start = useRef<number | null>(null);

  const down = (e: PointerEvent) => {
    if (leaving || (e.target as HTMLElement).closest('button, a')) return;
    start.current = e.clientX;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (start.current !== null) setDx(e.clientX - start.current);
  };
  const up = () => {
    if (start.current === null) return;
    const moved = dx;
    start.current = null;
    setDx(0);
    const dir = moved > SWIPE_PX ? 'like' : moved < -SWIPE_PX ? 'pass' : null;
    if (!dir || busy) return;
    // Fly the card off the screen first, then record the answer.
    setLeaving(dir);
    setTimeout(() => onAct(dir), 180);
  };

  const intent = leaving ?? (dx > SWIPE_PX / 2 ? 'like' : dx < -SWIPE_PX / 2 ? 'pass' : null);

  return (
    <>
    <article
      className={`card ${intent ? `intent-${intent}` : ''}`}
      style={
        leaving
          ? { transform: `translateX(${leaving === 'like' ? 130 : -130}%) rotate(${leaving === 'like' ? 18 : -18}deg)`, transition: 'transform 0.18s ease-in' }
          : { transform: dx ? `translateX(${dx}px) rotate(${dx / 30}deg)` : undefined, transition: dx ? 'none' : undefined }
      }
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      aria-label={card.name}
    >
      <div className="card-photo">
        {photoOk ? (
          <img src={card.photoUrl} alt="" onError={() => setPhotoOk(false)} draggable={false} />
        ) : (
          <div className="card-photo-fallback" aria-hidden="true">
            <CompassIcon />
          </div>
        )}
        {intent && <span className={`stamp stamp-${intent}`}>{intent === 'like' ? 'LIKE' : 'PASS'}</span>}
      </div>
      <div className="card-body">
        <h2>{card.name}</h2>
        <div className="facts">
          <span className="fact" aria-label={`${card.distanceMiles.toFixed(1)} miles away`}>
            {card.distanceMiles < 0.1 ? 'Under 0.1' : card.distanceMiles.toFixed(1)} mi
          </span>
          <span className="fact" aria-label={`Price ${PRICE[card.priceLevel]}`}>
            {PRICE[card.priceLevel]}
          </span>
          {card.place?.rating != null && (
            <span className="fact" aria-label={`Rated ${card.place.rating.toFixed(1)} on Google`}>
              ★ {card.place.rating.toFixed(1)}
            </span>
          )}
        </div>
        {card.attendance && (
          <Link className="attend-bar" to={`/events/${card.attendance.eventId}`}>
            {card.attendance.count} {card.attendance.count === 1 ? 'person' : 'people'} planning to attend
            <small> {card.attendance.eventTitle}</small>
          </Link>
        )}
        <p className="card-desc">{card.description}</p>
        <p className="card-cats">{card.categories.join(' · ')}</p>
        {card.place && <p className="attribution">Business info from Google Maps</p>}
        <Link className="card-details" to={`/activities/${card.activityId}`}>
          Details and ratings
        </Link>
      </div>
    </article>
      <div className="card-actions">
        <button type="button" className="act act-pass" onClick={() => onAct('pass')} disabled={busy} aria-label="Pass">
          <span className="act-circle" aria-hidden="true">
            <XIcon />
          </span>
          <small>Pass</small>
        </button>
        <button type="button" className="act act-done" onClick={() => onAct('done')} disabled={busy} aria-label="Already done this">
          <span className="act-circle" aria-hidden="true">
            <CheckIcon />
          </span>
          <small>Done it</small>
        </button>
        <button type="button" className="act act-like" onClick={() => onAct('like')} disabled={busy} aria-label="Like">
          <span className="act-circle" aria-hidden="true">
            <HeartIcon />
          </span>
          <small>Like</small>
        </button>
      </div>
    </>
  );
}

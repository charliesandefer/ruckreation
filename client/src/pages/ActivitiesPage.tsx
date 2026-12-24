import { Link } from 'react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActivitiesResponse, ActivityItem } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { ListIcon } from '../components/icons.tsx';
import { RatePrompt } from '../components/RatePrompt.tsx';
import { Stars } from '../components/Stars.tsx';

type Tab = 'saved' | 'completed';
const PRICE = ['', '$', '$$', '$$$', '$$$$'];

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function ActivitiesPage() {
  const [data, setData] = useState<ActivitiesResponse | null>(null);
  const [tab, setTab] = useState<Tab>('saved');
  const [error, setError] = useState<string | null>(null);
  const [rating, setRating] = useState<{ item: ActivityItem; completing: boolean } | null>(null);
  const saved = useRef(false);
  // Which city's activities are showing. null = the viewer's current city.
  const [cityKey, setCityKey] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .activities()
      .then((d) => (setData(d), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  // Everything below is limited to one city, so activities from other places never mix in.
  const cities = data?.cities ?? [];
  const city = cities.find((c) => c.key === cityKey) ?? cities.find((c) => c.current) ?? cities[0] ?? null;
  const inCity = (list: ActivityItem[] | undefined) => (list ?? []).filter((i) => !city || i.city.key === city.key);
  const lists = { saved: inCity(data?.saved), completed: inCity(data?.completed) };
  const items = lists[tab];
  const openPrompt = (item: ActivityItem, completing: boolean) => {
    saved.current = false;
    setRating({ item, completing });
  };

  return (
    <div className="page activities">
      <header className="page-head">
        <h1>Activities</h1>
        {city && <p className="muted">In {city.name}, {city.state}{city.current ? '' : ' (not where you are now)'}</p>}
      </header>

      {cities.length > 1 && (
        <div className="city-switch" role="tablist" aria-label="Cities">
          {cities.map((c) => (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={city?.key === c.key}
              className={`city-chip ${city?.key === c.key ? 'on' : ''}`}
              onClick={() => setCityKey(c.key)}
            >
              {c.name}, {c.state}
              {c.current && <span className="city-here"> · here</span>}
            </button>
          ))}
        </div>
      )}

      <div className="segmented" role="tablist" aria-label="Activity lists">
        {(['saved', 'completed'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'saved' ? 'Saved' : 'Completed'}
            {data ? ` (${lists[t].length})` : ''}
          </button>
        ))}
      </div>

      {error && (
        <p className="error" role="alert">
          {error} <button className="btn-link" onClick={load}>Try again</button>
        </p>
      )}
      {!data && !error && <p className="muted center" aria-busy="true">Loading…</p>}

      {data && items.length === 0 && (
        <div className="empty">
          <div className="empty-art">
            <ListIcon />
          </div>
          <h2>{tab === 'saved' ? 'Nothing saved yet' : 'Nothing completed yet'}</h2>
          <p className="muted">
            {tab === 'saved'
              ? 'Activities you like on Discover collect here until you’ve done them.'
              : 'When you finish something you saved, or mark one “Done it” on Discover, it lands here with your rating.'}
          </p>
        </div>
      )}

      <ul className="act-list">
        {items.map((item) => (
          <li key={item.activityId}>
            <ActivityRow item={item} onComplete={() => openPrompt(item, true)} onRate={() => openPrompt(item, false)} />
          </li>
        ))}
      </ul>

      {rating && (
        <RatePrompt
          key={rating.item.activityId}
          name={rating.item.name}
          title={rating.completing ? 'Nice! How was it?' : 'Your rating'}
          initialRating={rating.completing ? null : rating.item.rating}
          initialWouldRepeat={rating.completing ? null : rating.item.wouldRepeat}
          initialPublic={rating.completing ? true : rating.item.reviewPublic}
          initialComment={rating.completing ? null : rating.item.comment}
          onSave={async (review) => {
            const next = rating.completing
              ? await api.completeActivity(rating.item.activityId, review)
              : await api.reviewActivity(rating.item.activityId, review);
            saved.current = true;
            setData(next);
          }}
          onClose={() => {
            const r = rating;
            setRating(null);
            // Skipping still completes the activity; a rating can be added later.
            if (r.completing && !saved.current) api.completeActivity(r.item.activityId).then(setData).catch(() => load());
          }}
        />
      )}
    </div>
  );
}

function ActivityRow({ item, onComplete, onRate }: { item: ActivityItem; onComplete: () => void; onRate: () => void }) {
  const [photoOk, setPhotoOk] = useState(true);
  const done = item.completedAt !== null;
  return (
    <article className="act-item" aria-label={item.name}>
      <div className="act-head">
        {photoOk ? (
          <img className="act-photo" src={item.photoUrl} alt="" onError={() => setPhotoOk(false)} loading="lazy" />
        ) : (
          <div className="act-photo act-photo-fallback" aria-hidden="true">
            <ListIcon />
          </div>
        )}
        <div>
          <h2>
            <Link to={`/activities/${item.activityId}`}>{item.name}</Link>
          </h2>
          <p className="muted small">
            {PRICE[item.priceLevel]} · {item.categories.join(' · ')}
          </p>
          {done && <p className="muted small">Completed {day(item.completedAt!)}</p>}
        </div>
      </div>

      {done ? (
        <div className="review">
          {item.rating === null && item.wouldRepeat === null && item.comment === null ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRate}>
              Add rating
            </button>
          ) : (
            <>
              <div className="review-line">
                {item.rating !== null ? <Stars value={item.rating} /> : <span className="muted">No star rating</span>}
                {item.comment && <span className="comment">{item.comment}</span>}
                <span className="again">
                  {item.wouldRepeat === null ? 'Try again? Not answered' : item.wouldRepeat ? 'Would try again: Yes' : 'Would try again: No'}
                  {' · '}
                  {item.reviewPublic ? 'Visible to others' : 'Private'}
                </span>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onRate}>
                Edit rating
              </button>
            </>
          )}
        </div>
      ) : (
        <button type="button" className="btn btn-primary btn-sm" onClick={onComplete}>
          Mark complete
        </button>
      )}

      {item.events.length > 0 && (
        <section aria-label="Events">
          <h3>Upcoming events</h3>
          <ul className="places">
            {item.events.map((e) => (
              <li key={e.id}>
                <Link to={`/events/${e.id}`}>{e.title}</Link>
                <span className="muted small">
                  {when(e.startsAt)}
                  {e.venueName ? ` · ${e.venueName}` : ''}
                  {e.source === 'ticketmaster' ? ' · via Ticketmaster' : ''}
                  {e.attendeeCount > 0 ? ` · ${e.attendeeCount} planning to attend` : ''}
                  {e.attending ? ' · you’re going' : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

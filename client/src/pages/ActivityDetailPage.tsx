import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { ActivityDetail } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { PlaceMenu } from '../components/PlaceMenu.tsx';
import { ReportButton } from '../components/ReportButton.tsx';
import { Stars } from '../components/Stars.tsx';
import { UserChip } from '../components/UserChip.tsx';

const PRICE = ['', '$', '$$', '$$$', '$$$$'];
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function ActivityDetailPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [d, setD] = useState<ActivityDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoOk, setPhotoOk] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hiddenNote, setHiddenNote] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .activityDetail(id)
      .then((x) => (setD(x), setError(null)))
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  async function setVisibility(isPublic: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await api.reviewActivity(id, { public: isPublic });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page detail-page">
      <button type="button" className="btn-link back" onClick={() => navigate(-1)}>
        ← Back
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!d && !error && <p className="muted center" aria-busy="true">Loading…</p>}
      {d && (
        <>
          {photoOk && (
            <div className="detail-photo">
              <img src={d.photoUrl} alt="" onError={() => setPhotoOk(false)} />
            </div>
          )}
          <header className="page-head">
            <h1>{d.name}</h1>
            <p className="muted small">{d.city.name}, {d.city.state}</p>
            <p className="muted">
              {PRICE[d.priceLevel]} · {d.categories.join(' · ')}
            </p>
            {d.blurb && <p>{d.blurb}</p>}
          </header>

          <section className="panel ratings-panel" aria-label="Ratings">
            <h2>Ratings</h2>
            <p className="rating-line">
              <strong>Ruckreation users:</strong>{' '}
              {d.community.average !== null ? (
                <span>
                  {d.community.average.toFixed(1)}★ ({d.community.count} {d.community.count === 1 ? 'rating' : 'ratings'})
                </span>
              ) : (
                <span className="muted">no ratings yet</span>
              )}
              {d.community.wouldRepeatPercent !== null && <span className="muted"> · {d.community.wouldRepeatPercent}% would try again</span>}
            </p>
            <p className="muted small">Ruckreation ratings come only from people here who did this activity and chose to share.</p>

            {d.mine?.completed && (
              <div className="my-review">
                <strong>Your rating:</strong>{' '}
                {d.mine.rating !== null ? <Stars value={d.mine.rating} /> : <span className="muted">no stars</span>}
                {d.mine.wouldRepeat !== null && <span className="muted"> · would try again: {d.mine.wouldRepeat ? 'yes' : 'no'}</span>}
                {d.mine.comment && <p className="comment">{d.mine.comment}</p>}
                <label className="rate-public inline">
                  <input type="checkbox" checked={d.mine.public} disabled={busy} onChange={(e) => setVisibility(e.target.checked)} />
                  <span>Visible to other users</span>
                </label>
              </div>
            )}
          </section>

          {d.reviews.length > 0 && (
            <section aria-label="What other people said" className="panel">
              <h2>What others said</h2>
              <ul className="people reviews">
                {d.reviews.map((r) => (
                  <li key={r.user.id}>
                    <UserChip user={r.user} />
                    <ReportButton userId={r.user.id} name={r.user.displayName} activityId={d.activityId} />
                    <span className="review-bits">
                      {r.rating !== null && <Stars value={r.rating} />}
                      {r.wouldRepeat !== null && <span className="muted small">{r.wouldRepeat ? 'Would try again' : 'Wouldn’t try again'}</span>}
                    </span>
                    {r.comment && <p className="comment">{r.comment}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.events.length > 0 && (
            <section aria-label="Events" className="panel">
              <h2>Upcoming events</h2>
              <ul className="places">
                {d.events.map((e) => (
                  <li key={e.id}>
                    <Link to={`/events/${e.id}`}>{e.title}</Link>
                    <span className="muted small">
                      {when(e.startsAt)}
                      {e.venueName ? ` · ${e.venueName}` : ''}
                      {e.attendeeCount > 0 ? ` · ${e.attendeeCount} planning to attend` : ''}
                      {e.attending ? ' · you’re going' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {hiddenNote && (
            <p className="notice" role="status">
              {hiddenNote}
            </p>
          )}
          {d.places.length > 0 && (
            <section aria-label="Places" className="panel">
              <h2>Where to go</h2>
              <ul className="places">
                {d.places.map((p) => (
                  <li key={p.placeId} className="place-row">
                    <div className="place-info">
                      <a href={p.link} target="_blank" rel="noopener noreferrer">
                        {p.name}
                      </a>
                      <span className="muted small">
                        {p.distanceMiles !== null ? `${p.distanceMiles < 0.1 ? 'Under 0.1' : p.distanceMiles.toFixed(1)} mi` : ''}
                        {p.rating !== null ? ` · Google ★ ${p.rating.toFixed(1)}` : ''}
                      </span>
                    </div>
                    <PlaceMenu
                      activityId={d.activityId}
                      placeId={p.placeId}
                      name={p.name}
                      onHidden={() => {
                        setHiddenNote(`Thanks. We’ve hidden ${p.name} for you.`);
                        setD({ ...d, places: d.places.filter((x) => x.placeId !== p.placeId) });
                      }}
                    />
                  </li>
                ))}
              </ul>
              <p className="attribution">Business info from Google Maps</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

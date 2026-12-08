import { useMe } from '../auth.tsx';
import { CompassIcon } from '../components/icons.tsx';

export function DiscoverPage() {
  const { me } = useMe();
  const loc = me.profile.location;
  return (
    <div className="page">
      <header className="page-head">
        <h1>Discover</h1>
        {loc && <p className="muted">Near {loc.mode === 'city' ? `${loc.city}, ${loc.state}` : 'your current location'}</p>}
      </header>
      <div className="empty">
        <div className="empty-art">
          <CompassIcon />
        </div>
        <h2>Nothing to swipe on yet</h2>
        <p className="muted">
          Hi {me.profile.displayName}! Your picks will show up here one at a time once activity data is connected in Stage 2.
        </p>
      </div>
    </div>
  );
}

import { ListIcon } from '../components/icons.tsx';

export function ActivitiesPage() {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Activities</h1>
      </header>
      <div className="empty">
        <div className="empty-art">
          <ListIcon />
        </div>
        <h2>No activities yet</h2>
        <p className="muted">Things you like on Discover will collect here. Check back after Stage 2.</p>
      </div>
    </div>
  );
}

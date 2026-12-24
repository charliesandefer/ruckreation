import { Link } from 'react-router';

/** The Ruckreation mark: a peak and the sun, in a rounded green square. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="14" fill="#1f4d3a" />
      <circle cx="33" cy="13" r="4.2" fill="#f2b84b" />
      <path d="M7 35 19 17l6 9 5-7 11 16z" fill="#fff" />
    </svg>
  );
}

/** Top-left of every page; links home (which sends signed-in people to Discover and others to the sign-in page). */
export function SiteHeader() {
  return (
    <header className="site-header">
      <Link to="/" className="logo" aria-label="Ruckreation home">
        <LogoMark size={32} />
        <span className="logo-word">Ruckreation</span>
      </Link>
    </header>
  );
}

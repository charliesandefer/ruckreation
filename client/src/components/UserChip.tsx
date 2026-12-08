import type { PublicUser } from '../../../shared/constants.ts';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** Another user as the app shows them: picture (or initials) and display name, nothing else. */
export function UserChip({ user, you }: { user: PublicUser; you?: boolean }) {
  return (
    <span className="user-chip">
      <span className="chip-avatar" aria-hidden="true">
        {user.avatarUrl ? <img src={user.avatarUrl} alt="" loading="lazy" /> : <span>{initials(user.displayName)}</span>}
      </span>
      <span className="chip-name">
        {user.displayName}
        {you ? ' (you)' : ''}
      </span>
    </span>
  );
}

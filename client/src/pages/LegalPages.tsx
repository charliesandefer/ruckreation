import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth.tsx';
import credits from '../photoCredits.json' with { type: 'json' };
import { BACKUP_RETENTION_DAYS, CONTACT_EMAIL, GOVERNING_LAW, LAST_UPDATED, LEGAL_DRAFT, MINIMUM_AGE, OPERATOR_NAME } from '../legal.ts';

function Page({ title, children, legal = true }: { title: string; children: ReactNode; legal?: boolean }) {
  const navigate = useNavigate();
  const { me } = useAuth();
  return (
    <div className="legal">
      <button type="button" className="btn-link back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(me ? '/profile' : '/login'))}>
        ← Back
      </button>
      <h1>{title}</h1>
      {legal && LEGAL_DRAFT && (
        <p className="legal-draft" role="note">
          Draft: this has not been reviewed by a lawyer and the bracketed details are not filled in yet.
        </p>
      )}
      {legal && <p className="muted small">Last updated {LAST_UPDATED}</p>}
      {children}
      <p className="muted small">
        <Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/photo-credits">Photo credits</Link>
      </p>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <Page title="Privacy Policy">
      <p>
        {OPERATOR_NAME} (“we”) runs Ruckreation, which suggests local activities and lets people share ratings and say which events they plan
        to attend. This explains what we collect, who can see it, and your choices. Questions: {CONTACT_EMAIL}.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account:</strong> your email address and a password (stored only as a one-way hash, never in readable form).</li>
        <li><strong>Profile:</strong> the display name you choose and, optionally, a profile picture.</li>
        <li><strong>Location:</strong> the coordinates your device shares if you allow it, or the city you type. We use it to find places near you.</li>
        <li><strong>Preferences:</strong> whether you have children and their age ranges, your activity level, budget, and your 0–5 ratings of interest categories.</li>
        <li><strong>Activity:</strong> what you like, pass on, or mark as done; your star ratings, “would try again” answers and optional comments; whether each rating is private; and which events you say you’re going to.</li>
        <li><strong>Technical:</strong> a sign-in cookie, and your network address, which we hold briefly in memory to slow down guessing of passwords. Our hosting provider may keep ordinary server logs.</li>
      </ul>

      <h2>What other people can see</h2>
      <p>
        Other signed-in users can see your <strong>display name and profile picture</strong> next to any <strong>rating you leave public</strong>, with <strong>the comment you wrote on it</strong> and <strong>the city the activity is in</strong>, on that activity’s page and in the Social feed. Others can also see any
        <strong>event you say you’re going to</strong>. Ratings and comments are public by default; you can make each one private from the rating
        window or the activity page. Nobody else can see your email, location, household details, budget, interests, likes, passes or
        history. We never publish this information on the open internet, but anyone with an account can see the public items above.
      </p>

      <h2>Who we share data with</h2>
      <ul>
        <li><strong>Google (Places):</strong> to find businesses we send searches for a city or metro area, and to show a business we ask Google for its details by its place ID. These requests come from our server and don’t include your coordinates, your account details or your address. We keep Google’s place IDs and coordinates only; names, ratings and other details are fetched when shown and not stored.</li>
        <li><strong>Event listings:</strong> if turned on, we ask Ticketmaster for events around a city, with the same limits. We also read public calendar feeds published by venues.</li>
        <li><strong>Hosting provider:</strong> stores and serves the app and its database.</li>
      </ul>
      <p>We don’t sell your data, show ads, or use advertising or analytics trackers.</p>

      <h2>Cookies</h2>
      <p>One cookie keeps you signed in for up to 30 days. It is essential to the service, so there is no cookie banner.</p>

      <h2>How long we keep it, and deleting it</h2>
      <p>
        We keep your data until you delete your account. In the app, go to Profile and choose “Delete my account” to permanently remove your
        profile, picture, preferences, activity, ratings and event responses. Backups may keep a copy for up to {BACKUP_RETENTION_DAYS} days
        before they are overwritten. You can edit your name, picture, location and preferences at any time. To get a copy of your data, email
        {' '}{CONTACT_EMAIL}.
      </p>

      <h2>Reporting and moderation</h2>
      <p>
        You can report another user’s name, picture, rating or comment. Reports are read by us, and the person reported is not told who reported them. We may
        remove content or suspend accounts that break the Terms.
      </p>

      <h2>Age</h2>
      <p>Ruckreation is not for children under {MINIMUM_AGE}. If you think a child has given us information, contact us and we will delete it.</p>

      <h2>Changes</h2>
      <p>If we change this policy in a way that matters, we will tell you in the app or by email before it takes effect.</p>
    </Page>
  );
}

export function TermsPage() {
  return (
    <Page title="Terms of Use">
      <p>
        These terms are between you and {OPERATOR_NAME} (“we”) for your use of Ruckreation. By creating an account you agree to them and to the{' '}
        <Link to="/privacy">Privacy Policy</Link>. You must be at least {MINIMUM_AGE}.
      </p>

      <h2>Your account</h2>
      <p>Give accurate information, keep your password private, and tell us if you think someone else has used your account. You’re responsible for what happens under it.</p>

      <h2>What you share</h2>
      <p>
        Your display name, picture, public ratings and comments, and event “going” responses are shown to other users. You keep ownership of them and give us a
        limited licence to display them in the service for as long as they are public and your account exists. You can make a rating private, edit or remove a comment, or delete
        your account at any time. Don’t put personal details such as phone numbers or addresses in comments.
      </p>

      <h2>Acceptable use</h2>
      <p>Don’t use Ruckreation to harass or deceive anyone, impersonate others, post spam or advertising, upload pictures or choose names that are
        unlawful, sexual, hateful or abusive, try to break or overload the service, or collect other users’ information. We may remove content,
        suspend or close accounts that do, and we may do so without notice when needed to protect people or the service.</p>

      <h2>Information about places and events</h2>
      <p>
        Business details, ratings, distances and event listings come from third parties such as Google and Ticketmaster and from venue calendars. We
        can’t guarantee they are accurate or current: hours, prices, availability and safety can change. Check with the business or organiser before you
        go, and use your own judgment about any activity. Community ratings reflect what other users chose to share, not our opinion.
      </p>

      <h2>No guarantees; limits on our liability</h2>
      <p>
        Ruckreation is provided “as is” and “as available”. To the extent the law allows, we are not liable for indirect or consequential losses, or for
        anything that happens during an activity, at a venue or at an event you find through the service. Nothing here limits liability that can’t be
        limited by law.
      </p>

      <h2>Ending things</h2>
      <p>You can stop using the service and delete your account whenever you like. We may suspend or end the service or your access for breaking these terms or for operational reasons.</p>

      <h2>Changes and governing law</h2>
      <p>We may update these terms; if the change matters we will tell you before it applies, and continuing to use Ruckreation means you accept it. These terms are governed by the law of {GOVERNING_LAW}.</p>

      <h2>Contact</h2>
      <p>{CONTACT_EMAIL}</p>
    </Page>
  );
}

type Credit = { activity: string; title: string; author: string; license: string; licenseUrl: string; source: string };

export function PhotoCreditsPage() {
  const rows = Object.values(credits as Record<string, Credit>);
  return (
    <Page title="Photo credits" legal={false}>
      <p>
        The pictures on activities come from Wikimedia Commons and are used under the licenses shown. They were resized, and most were cropped to
        fit. A picture illustrates the kind of activity; it isn’t a photo of any particular business, and the people in it aren’t users of this app.
      </p>
      <ul className="credits">
        {rows.map((c) => (
          <li key={c.activity}>
            <strong>{c.activity}:</strong> <a href={c.source} target="_blank" rel="noopener noreferrer">“{c.title}”</a> by {c.author},{' '}
            {c.licenseUrl ? (
              <a href={c.licenseUrl} target="_blank" rel="noopener noreferrer">{c.license}</a>
            ) : (
              c.license
            )}
            .
          </li>
        ))}
      </ul>
    </Page>
  );
}

import { useState, type ReactNode } from 'react';
import type { ActivityLevel, Me } from '../../../shared/constants.ts';
import { api } from '../api.ts';
import { useAuth, useMe } from '../auth.tsx';
import {
  ActivityLevelPicker,
  BudgetPicker,
  HouseholdFields,
  householdError,
  PreferenceRatings,
  unratedCount,
  type Household,
} from '../components/fields.tsx';
import { LocationPicker } from '../components/LocationPicker.tsx';

const STEPS = ['Location', 'About you', 'Interests', 'Budget'] as const;

/** Resume at the first step that still has something missing. */
function firstIncompleteStep(me: Me): number {
  const p = me.profile;
  if (!p.location) return 0;
  if (p.hasChildren == null || !p.activityLevel) return 1;
  if (unratedCount(p.preferences) > 0) return 2;
  return 3;
}

export function OnboardingPage() {
  const { me, setMe } = useMe();
  const { logout } = useAuth();
  const [step, setStep] = useState(() => firstIncompleteStep(me));
  const p = me.profile;

  const [household, setHousehold] = useState<Household>({ hasChildren: p.hasChildren, childAgeRanges: p.childAgeRanges });
  const [activity, setActivity] = useState<ActivityLevel | null>(p.activityLevel);
  const [ratings, setRatings] = useState<Record<string, number>>(p.preferences);
  const [budget, setBudget] = useState<number | null>(p.budgetLevel);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(validate: () => string | null, save: () => Promise<Me>, after: (me: Me) => void) {
    const problem = validate();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      after(await save());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const next = (m: Me) => {
    setMe(m);
    setStep((s) => s + 1);
    window.scrollTo(0, 0);
  };

  let body: ReactNode;
  let onContinue: () => void;
  let title: string;
  let subtitle: string;

  switch (step) {
    case 0:
      title = 'Where are you?';
      subtitle = 'We use this to find things nearby. You can change it anytime.';
      body = <LocationPicker location={p.location} onSaved={setMe} />;
      onContinue = () => {
        setError(p.location ? null : 'Share your location or pick a city to continue.');
        if (p.location) setStep(1);
      };
      break;
    case 1:
      title = 'A bit about you';
      subtitle = 'So we can suggest things that fit your crew and your pace.';
      body = (
        <div className="stack-lg">
          <HouseholdFields value={household} onChange={setHousehold} />
          <ActivityLevelPicker value={activity} onChange={setActivity} />
        </div>
      );
      onContinue = () =>
        run(
          () => householdError(household) ?? (activity ? null : 'Pick an activity level.'),
          () =>
            api.updateProfile({
              hasChildren: household.hasChildren!,
              childAgeRanges: household.childAgeRanges,
              activityLevel: activity!,
            }),
          next,
        );
      break;
    case 2:
      title = 'What are you into?';
      subtitle = 'Rate each one from 0 (not for me) to 4 (love it).';
      body = <PreferenceRatings value={ratings} onChange={setRatings} />;
      onContinue = () =>
        run(
          () => {
            const n = unratedCount(ratings);
            return n ? `Rate ${n} more categor${n === 1 ? 'y' : 'ies'} to continue.` : null;
          },
          () => api.setPreferences(ratings),
          next,
        );
      break;
    default:
      title = 'Last thing: budget';
      subtitle = 'We’ll lean toward places in your price range.';
      body = <BudgetPicker value={budget} onChange={setBudget} />;
      onContinue = () =>
        run(
          () => (budget ? null : 'Pick a budget level.'),
          async () => {
            await api.updateProfile({ budgetLevel: budget! });
            return api.completeOnboarding();
          },
          setMe,
        );
  }

  return (
    <div className="onboarding">
      <header className="onboarding-head">
        <div className="progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <span key={s} className={i <= step ? 'done' : ''} />
          ))}
        </div>
        <p className="eyebrow">
          Step {step + 1} of {STEPS.length} · {STEPS[step]}
        </p>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
      </header>

      <section className="onboarding-body">{body}</section>

      <footer className="onboarding-foot">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          {step > 0 ? (
            <button type="button" className="btn btn-ghost" onClick={() => (setError(null), setStep(step - 1))} disabled={busy}>
              Back
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={logout}>
              Log out
            </button>
          )}
          <button type="button" className="btn btn-primary grow" onClick={onContinue} disabled={busy}>
            {busy ? 'Saving…' : step === STEPS.length - 1 ? 'Finish' : 'Continue'}
          </button>
        </div>
      </footer>
    </div>
  );
}

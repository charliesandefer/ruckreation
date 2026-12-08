import {
  ACTIVITY_LEVELS,
  BUDGET_LEVELS,
  CATEGORIES,
  CHILD_AGE_RANGES,
  RATING_LABELS,
  type ActivityLevel,
  type ChildAgeRange,
} from '../../../shared/constants.ts';

// Presentational form pieces shared by onboarding and the Profile tab.

export interface Household {
  hasChildren: boolean | null;
  childAgeRanges: ChildAgeRange[];
}

export function HouseholdFields({ value, onChange }: { value: Household; onChange: (v: Household) => void }) {
  const toggle = (r: ChildAgeRange) =>
    onChange({
      ...value,
      childAgeRanges: value.childAgeRanges.includes(r)
        ? value.childAgeRanges.filter((x) => x !== r)
        : [...value.childAgeRanges, r],
    });
  return (
    <div className="stack">
      <fieldset className="field">
        <legend>Do you have kids?</legend>
        <div className="segmented" role="radiogroup">
          {[
            { v: true, label: 'Yes' },
            { v: false, label: 'No' },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              role="radio"
              aria-checked={value.hasChildren === o.v}
              className={value.hasChildren === o.v ? 'on' : ''}
              onClick={() => onChange({ hasChildren: o.v, childAgeRanges: o.v ? value.childAgeRanges : [] })}
            >
              {o.label}
            </button>
          ))}
        </div>
      </fieldset>
      {value.hasChildren && (
        <fieldset className="field">
          <legend>How old are they?</legend>
          <p className="hint">Pick every range that applies.</p>
          <div className="chips">
            {CHILD_AGE_RANGES.map((r) => (
              <label key={r.value} className={`chip ${value.childAgeRanges.includes(r.value) ? 'on' : ''}`}>
                <input type="checkbox" checked={value.childAgeRanges.includes(r.value)} onChange={() => toggle(r.value)} />
                {r.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}

export function householdError(v: Household): string | null {
  if (v.hasChildren == null) return 'Let us know whether you have kids.';
  if (v.hasChildren && v.childAgeRanges.length === 0) return 'Pick at least one age range.';
  return null;
}

export function ActivityLevelPicker({
  value,
  onChange,
}: {
  value: ActivityLevel | null;
  onChange: (v: ActivityLevel) => void;
}) {
  return (
    <fieldset className="field">
      <legend>How active are you?</legend>
      <div className="cards" role="radiogroup">
        {ACTIVITY_LEVELS.map((a) => (
          <button
            key={a.value}
            type="button"
            role="radio"
            aria-checked={value === a.value}
            className={`card-option ${value === a.value ? 'on' : ''}`}
            onClick={() => onChange(a.value)}
          >
            <strong>{a.label}</strong>
            <span>{a.hint}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function BudgetPicker({ value, onChange }: { value: number | null; onChange: (v: number) => void }) {
  return (
    <fieldset className="field">
      <legend>What’s your usual budget for an outing?</legend>
      <div className="budget" role="radiogroup">
        {BUDGET_LEVELS.map((b) => (
          <button
            key={b.value}
            type="button"
            role="radio"
            aria-checked={value === b.value}
            aria-label={`${b.label}: ${b.hint}`}
            className={`card-option ${value === b.value ? 'on' : ''}`}
            onClick={() => onChange(b.value)}
          >
            <strong>{b.label}</strong>
            <span>{b.hint}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function PreferenceRatings({
  value,
  onChange,
}: {
  value: Record<string, number>;
  onChange: (v: Record<string, number>) => void;
}) {
  return (
    <div className="ratings">
      <div className="ratings-scale" aria-hidden="true">
        <span>{RATING_LABELS[0]}</span>
        <span>{RATING_LABELS[RATING_LABELS.length - 1]}</span>
      </div>
      {CATEGORIES.map((c) => (
        <fieldset key={c.slug} className="rating-row">
          <legend>{c.name}</legend>
          <div className="rating-buttons" role="radiogroup" aria-label={c.name}>
            {RATING_LABELS.map((label, rating) => (
              <button
                key={rating}
                type="button"
                role="radio"
                aria-checked={value[c.slug] === rating}
                aria-label={`${c.name}: ${label}`}
                title={label}
                className={value[c.slug] === rating ? 'on' : ''}
                data-rating={rating}
                onClick={() => onChange({ ...value, [c.slug]: rating })}
              >
                {rating}
              </button>
            ))}
          </div>
          <span className="rating-label">{value[c.slug] === undefined ? 'Not rated' : RATING_LABELS[value[c.slug]]}</span>
        </fieldset>
      ))}
    </div>
  );
}

export const unratedCount = (v: Record<string, number>) => CATEGORIES.filter((c) => v[c.slug] === undefined).length;

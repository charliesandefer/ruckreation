import { useEffect, useRef, useState } from 'react';
import { MAX_COMMENT_LENGTH } from '../../../shared/constants.ts';
import type { ReviewBody } from '../api.ts';

interface Props {
  name: string;
  title?: string;
  initialRating?: number | null;
  initialWouldRepeat?: boolean | null;
  initialPublic?: boolean;
  initialComment?: string | null;
  /** Throw to show an error and keep the dialog open. */
  onSave: (review: ReviewBody) => Promise<void>;
  onClose: () => void;
}

/** Stars + "would you try something like this again?", as a modal. Both answers are optional. */
export function RatePrompt({ name, title = 'Rate this activity', initialRating = null, initialWouldRepeat = null, initialPublic = true, initialComment = null, onSave, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [stars, setStars] = useState<number | null>(initialRating);
  const [again, setAgain] = useState<boolean | null>(initialWouldRepeat);
  const [isPublic, setIsPublic] = useState(initialPublic);
  const [comment, setComment] = useState(initialComment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const commentChanged = comment.trim() !== (initialComment ?? '');
  const changed = stars !== initialRating || again !== initialWouldRepeat || isPublic !== initialPublic || commentChanged;
  const editing = initialRating !== null || initialWouldRepeat !== null || initialComment !== null;

  async function save() {
    const review: ReviewBody = {};
    if (stars !== null && stars !== initialRating) review.rating = stars;
    if (again !== null && again !== initialWouldRepeat) review.wouldRepeat = again;
    if (isPublic !== initialPublic) review.public = isPublic;
    if (commentChanged) review.comment = comment.trim();
    setBusy(true);
    setError(null);
    try {
      await onSave(review);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="rate-dialog" aria-labelledby="rate-title" onCancel={onClose}>
      <h2 id="rate-title">{title}</h2>
      <p className="muted">{name}</p>

      <div role="radiogroup" aria-label="Star rating" className="stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} star${n > 1 ? 's' : ''}`}
            className={`star ${stars !== null && n <= stars ? 'on' : ''}`}
            onClick={() => setStars(n)}
          >
            ★
          </button>
        ))}
      </div>

      <p className="rate-q" id="again-q">Would you try something like this again?</p>
      <div role="radiogroup" aria-labelledby="again-q" className="segmented">
        <button type="button" role="radio" aria-checked={again === true} className={again === true ? 'on' : ''} onClick={() => setAgain(true)}>
          Yes
        </button>
        <button type="button" role="radio" aria-checked={again === false} className={again === false ? 'on' : ''} onClick={() => setAgain(false)}>
          No
        </button>
      </div>

      <label className="rate-comment">
        <span>Add a comment <small className="muted">(optional)</small></span>
        <textarea
          value={comment}
          maxLength={MAX_COMMENT_LENGTH}
          rows={3}
          placeholder="What was it like? Tips for others?"
          onChange={(e) => setComment(e.target.value)}
        />
        <small className="muted">{comment.length}/{MAX_COMMENT_LENGTH}. Shown with your rating when it’s public, so keep it free of personal details.</small>
      </label>

      <label className="rate-public">
        <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        <span>
          Show my rating and comment to other users
          <small className="muted"> (with your name and picture, and the city; you can change this any time)</small>
        </span>
      </label>

      {error && <p className="error" role="alert">{error}</p>}
      <div className="rate-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          {editing ? 'Cancel' : 'Skip'}
        </button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !changed || (stars === null && again === null && !comment.trim() && isPublic === initialPublic)}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </dialog>
  );
}

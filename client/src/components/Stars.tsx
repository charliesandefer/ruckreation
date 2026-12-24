/** Read-only star row, e.g. ★★★★☆, with a text label for screen readers. */
export function Stars({ value }: { value: number }) {
  return (
    <span className="stars-static" role="img" aria-label={`${value} out of 5 stars`}>
      {'★'.repeat(value)}
      <span className="dim">{'★'.repeat(5 - value)}</span>
    </span>
  );
}

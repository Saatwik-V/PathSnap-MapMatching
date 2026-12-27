interface ErrorProps {
  title: string;
  detail?: string;
  onRetry?: () => void;
}

/** Plain failure message: what happened, then what to do. */
export function ErrorNotice({ title, detail, onRetry }: ErrorProps) {
  return (
    <div className="notice notice-error" role="alert">
      <h2>{title}</h2>
      {detail && <p className="notice-detail">{detail}</p>}
      <p>
        The page reads saved results from <code>/api/trips</code>. If you are running it locally, start it with <code>npm run dev</code> from the
        <code> web</code> folder; if it is deployed, the backend may be down or still starting.
      </p>
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function LoadingSheet({ label }: { label: string }) {
  return (
    <div className="loading-sheet" role="status" aria-live="polite">
      <span className="loading-bar" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

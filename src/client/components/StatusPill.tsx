interface StatusPillProps {
  status: string | null;
}

export function StatusPill({ status }: StatusPillProps) {
  const normalised = (status ?? "unknown").toLowerCase();
  let variant = "neutral";
  if (normalised === "running") variant = "running";
  else if (normalised === "completed" || normalised === "complete") variant = "completed";
  else if (normalised === "failed" || normalised === "error") variant = "failed";

  return (
    <span className={`status-pill ${variant}`}>
      <span className="dot" aria-hidden="true" />
      {status ?? "unknown"}
    </span>
  );
}

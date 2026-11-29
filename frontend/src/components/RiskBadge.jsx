// Shows the predicted no-show probability. Thresholds match the backend's
// OVERBOOK_MIN_RISK default (0.3) so "high" means "this slot can be overbooked".
export function riskLevel(p) {
  if (p == null) return 'unknown';
  if (p >= 0.3) return 'high';
  if (p >= 0.15) return 'medium';
  return 'low';
}

export default function RiskBadge({ value }) {
  const level = riskLevel(value);
  const text = value == null ? 'n/a' : `${Math.round(value * 100)}%`;
  return (
    <span className={`badge risk-${level}`} title="Predicted chance of no-show">
      {text}
    </span>
  );
}

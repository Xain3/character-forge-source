import '../styles/active-filter-summary.css';

export function ActiveFilterSummary({
  label,
  items,
  clearLabel,
  onClear,
  className,
}: {
  label: string;
  items: string[];
  clearLabel: string;
  onClear: () => void;
  className?: string;
}) {
  if (!items.length) return null;
  return (
    <div
      className={className ? `active-filter-summary ${className}` : 'active-filter-summary'}
      role="group"
      aria-label={label}
    >
      <span className="active-filter-label">{label}</span>
      <span className="active-filter-items">
        {items.map((item, index) => (
          <span className="active-filter-chip" key={`${index}:${item}`}>
            {item}
          </span>
        ))}
      </span>
      <button type="button" className="active-filter-clear" onClick={onClear}>
        {clearLabel}
      </button>
    </div>
  );
}

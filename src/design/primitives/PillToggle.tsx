interface Props {
  on: boolean;
  /** Some of it is on, or it is on for this PC only. */
  mixed?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  label: string;
}

export function PillToggle({ on, mixed = false, busy = false, disabled, onChange, label }: Props) {
  const half = mixed && !on;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={half ? "mixed" : on}
      aria-label={label}
      aria-busy={busy}
      title={label}
      disabled={disabled || busy}
      className={`pill-toggle${on ? " pill-on" : ""}${half ? " pill-mixed" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
    >
      <span className="pill-thumb" />
    </button>
  );
}

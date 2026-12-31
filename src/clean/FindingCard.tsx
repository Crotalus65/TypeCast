// One problem: what it is, what would be done about it, and the files involved.
import { Check, ChevronDown, Info, Shield, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import type { Choice, Finding } from "./api";
import { Compare } from "./Compare";
import { KIND } from "./words";

export function Tick({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="select-target"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className={`select-box${checked ? " select-box-on" : ""}`}>
        <Check size={12} strokeWidth={2.75} />
      </span>
    </button>
  );
}

function Admin({ choice }: { choice: Choice }) {
  if (!choice.admin) return null;
  return (
    <span className="admin-mark" title="Windows asks you to approve this">
      <Shield size={12} />
      all users
    </span>
  );
}

export function FindingCard({
  finding,
  checked,
  choice,
  disabled,
  onCheck,
  onChoose,
  onIgnore,
  onReveal,
}: {
  finding: Finding;
  checked: boolean;
  choice: number;
  disabled: boolean;
  onCheck: (on: boolean) => void;
  onChoose: (choice: number) => void;
  onIgnore: () => void;
  onReveal: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = useId();
  const picked = finding.choices[choice];
  return (
    <article className="finding">
      <div className="finding-mark">
        {finding.choices.length ? (
          <Tick checked={checked} label={`Fix: ${finding.title}`} disabled={disabled} onChange={onCheck} />
        ) : (
          <Info size={16} strokeWidth={1.5} />
        )}
      </div>
      <div className="finding-text">
        <button className="finding-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong>{finding.title}</strong>
          <span className="finding-kind">{KIND[finding.category]}</span>
          <span className="spacer" />
          <span className="finding-more">{open ? "Less" : finding.files.length > 1 ? "Compare" : "Details"}</span>
          <ChevronDown size={14} />
        </button>
        <p>{finding.explain}</p>
        {finding.note && (
          <p className="finding-note">
            <TriangleAlert size={14} />
            {finding.note}
          </p>
        )}
        {finding.choices.length > 1 ? (
          <div className="finding-choices" role="radiogroup" aria-label={`What to do about ${finding.title}`}>
            {finding.choices.map((option, i) => (
              <label key={i}>
                <input type="radio" name={name} checked={i === choice} disabled={disabled} onChange={() => onChoose(i)} />
                {option.label}
                <Admin choice={option} />
              </label>
            ))}
          </div>
        ) : (
          picked && (
            <p className="finding-action">
              {picked.label}
              <Admin choice={picked} />
            </p>
          )
        )}
        {open && (
          <>
            {!!finding.files.length && <Compare files={finding.files} onReveal={onReveal} />}
            {picked && !!picked.changes.length && (
              <ul className="finding-changes">
                {picked.changes.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            <button className="link finding-ignore" disabled={disabled} onClick={onIgnore}>
              Don’t list this again
            </button>
          </>
        )}
      </div>
    </article>
  );
}

import { Dialog } from "../design/primitives/Dialog";
import { useAsk } from "../state/ask";

export function AskDialog() {
  const asking = useAsk((s) => s.asking);
  if (!asking) return null;
  const { title, text, lines, choices, answer } = asking;
  const main = choices.find((c) => c.look === "primary") ?? null;
  return (
    <Dialog key={title + text} className="ask" onClose={() => answer(null)}>
      <h2 id="dialog-title">{title}</h2>
      <p>{text}</p>
      {!!lines?.length && (
        <ul className="ask-lines" tabIndex={0}>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <footer>
        <button className="btn" data-first={main ? undefined : ""} onClick={() => answer(null)}>
          Cancel
        </button>
        {choices.map((choice) => (
          <button
            key={choice.id}
            className={`btn${choice.look ? ` btn-${choice.look}` : ""}`}
            data-first={choice === main ? "" : undefined}
            onClick={() => answer(choice.id)}
          >
            {choice.label}
          </button>
        ))}
      </footer>
    </Dialog>
  );
}

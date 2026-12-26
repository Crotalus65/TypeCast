import { CheckCircle2, Info, XCircle } from "lucide-react";
import { create } from "zustand";

type Kind = "success" | "error" | "info";
interface Action {
  label: string;
  run: () => void;
}
interface Item {
  id: number;
  kind: Kind;
  title: string;
  detail?: string;
  action?: Action;
}

let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const useToasts = create<{ items: Item[] }>(() => ({ items: [] }));

function dismiss(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  useToasts.setState({ items: useToasts.getState().items.filter((t) => t.id !== id) });
}
function dismissAfter(id: number, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => dismiss(id), ms),
  );
}
function push(kind: Kind, title: string, detail?: string, action?: Action) {
  const id = nextId++;
  // Only problems pile up. An "Undo" is always for the latest thing you did.
  const problems = useToasts.getState().items.filter((t) => t.kind === "error");
  useToasts.setState({ items: [...problems.slice(-2), { id, kind, title, detail, action }] });
  dismissAfter(id, kind === "error" ? 9000 : action ? 8000 : 4500);
}
export const toast = {
  success: (title: string, detail?: string, action?: Action) => push("success", title, detail, action),
  info: (title: string, detail?: string, action?: Action) => push("info", title, detail, action),
  error: (title: string, detail?: string) => push("error", title, detail),
};

const icons = { success: CheckCircle2, info: Info, error: XCircle };
export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <div className="toaster" aria-live="polite">
      {items.map((item) => {
        const Icon = icons[item.kind];
        return (
          <div
            key={item.id}
            className={`toast toast-${item.kind}`}
            role={item.kind === "error" ? "alert" : "status"}
            onClick={() => dismiss(item.id)}
            onMouseEnter={() => clearTimeout(timers.get(item.id))}
            onMouseLeave={() => dismissAfter(item.id, 2500)}
          >
            <Icon size={16} className="toast-icon" />
            <span className="toast-text">
              <span className="toast-title">{item.title}</span>
              {item.detail && <span className="toast-detail">{item.detail}</span>}
            </span>
            {item.action && (
              <button
                className="btn"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(item.id);
                  item.action?.run();
                }}
              >
                {item.action.label}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

import { useEffect, useRef, type ReactNode } from "react";

/** A modal window. Esc and a click outside of it count as Cancel. */
export function Dialog({
  className = "",
  onClose,
  children,
}: {
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    (el.querySelector<HTMLElement>("[data-first]") ?? el.querySelector<HTMLElement>("input,button"))?.focus();
    return () => {
      el.close?.();
      before?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        // A file picker inside the window has a Cancel of its own.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        // Shortcuts of the main window stay out of a dialog.
        e.stopPropagation();
        // The browser would print the window as it is.
        if (e.ctrlKey && e.key.toLowerCase() === "p") e.preventDefault();
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

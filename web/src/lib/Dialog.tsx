import { useEffect, useRef, type ReactNode } from "react";

type DialogProps = {
  open: boolean;
  onClose: () => void;
  id?: string;
  className?: string;
  labelledBy?: string;
  /** Close when the backdrop (the dialog element itself) is clicked. */
  closeOnBackdrop?: boolean;
  children: ReactNode;
};

/** A native <dialog> shown with showModal(), as in the original page. */
export function Dialog({ open, onClose, id, className = "detail-dialog", labelledBy, closeOnBackdrop, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      id={id}
      className={className}
      aria-labelledby={labelledBy}
      onClose={onClose}
      onClick={closeOnBackdrop ? (event) => { if (event.target === event.currentTarget) onClose(); } : undefined}
    >
      {children}
    </dialog>
  );
}

import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Icon } from './Icon.tsx';

type DialogProps = {
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Ohne `onClose` lässt sich der Dialog nicht abbrechen (Ersteinrichtung, 4.1.2). */
  onClose?: () => void;
  size?: 'small' | 'normal' | 'wide';
};

/** Modaler Dialog; auf dem Handy als Blatt von unten, am Rechner in der Mitte. */
export function Dialog({ title, children, footer, onClose, size = 'normal' }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  const close = () => {
    // Ein Textfeld speichert beim Verlassen; Escape verlässt es sonst nicht.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose?.();
  };

  return (
    <dialog
      ref={ref}
      className={`dialog dialog-${size}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // `cancel` kommt auch von der Dateiauswahl im Dialog; die schließt ihn nicht.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
    >
      <header className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        {onClose && (
          <button type="button" className="icon-button" aria-label="Schließen" onClick={close}>
            <Icon name="close" />
          </button>
        )}
      </header>
      <div className="dialog-body">{children}</div>
      {footer && <footer className="dialog-foot">{footer}</footer>}
    </dialog>
  );
}

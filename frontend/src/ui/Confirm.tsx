import { type ReactNode, useState } from 'react';
import { messageFor } from '../lib/messages.ts';
import { Dialog } from './Dialog.tsx';

type ConfirmProps = {
  title: string;
  children: ReactNode;
  action: string;
  /** Der Button bleibt gesperrt, z. B. bis der Teamname eingetippt ist. */
  disabled?: boolean;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
};

/** Rückfrage vor etwas, das sich nicht rückgängig machen lässt. */
export function Confirm({ title, children, action, disabled = false, onConfirm, onClose }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (caught) {
      setError(messageFor(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={title}
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="button danger" disabled={busy || disabled} onClick={confirm}>
            {action}
          </button>
        </>
      }
    >
      {children}
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

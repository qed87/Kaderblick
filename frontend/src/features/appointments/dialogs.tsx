import { type ReactNode, useState } from 'react';
import { save } from '../../api/queries.ts';
import { messageFor } from '../../lib/messages.ts';
import { text } from '../../lib/validation.ts';
import { Confirm } from '../../ui/Confirm.tsx';
import { Dialog } from '../../ui/Dialog.tsx';

export const notesCheck = text('Notiz', 2000);

type CreateProps = {
  title: string;
  valid: boolean;
  create: () => Promise<string>;
  onCreated: (id: string) => void;
  onClose: () => void;
  children: ReactNode;
};

/** Anlegen eines Termins: Die Felder werden zusammen gespeichert. */
export function CreateDialog({ title, valid, create, onCreated, onClose, children }: CreateProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await create());
    } catch (caught) {
      setError(messageFor(caught));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="button primary" disabled={busy || !valid} onClick={submit}>
            Speichern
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

type EditProps = { title: string; path: string; question: string; onDeleted: () => void; onClose: () => void; children: ReactNode };

/** Bearbeiten eines Termins: Jedes Feld speichert sich selbst, dazu das Löschen (4.3.1). */
export function EditDialog({ title, path, question, onDeleted, onClose, children }: EditProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <button type="button" className="button danger-quiet" onClick={() => setConfirming(true)}>
          Löschen
        </button>
      }
    >
      {children}
      {confirming && (
        <Confirm
          title={question}
          action="Löschen"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await save('DELETE', path, undefined, { leaving: true });
            onDeleted();
          }}
        >
          <p>Alle Bewertungen dieses Termins verfallen, Notiz und Kommentare werden gelöscht. Ein Wiederherstellen ist nicht möglich.</p>
        </Confirm>
      )}
    </Dialog>
  );
}

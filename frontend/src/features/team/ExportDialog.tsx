import { useState } from 'react';
import { download } from '../../api/client.ts';
import { messageFor } from '../../lib/messages.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Choice, Field, TextInput } from '../../ui/fields.tsx';
import { saveFile } from './saveFile.ts';

const TYPES = { 'match,training': 'Beides', match: 'Spieltage', training: 'Trainings' };

/** Bewertungen als CSV-Datei (4.5.3). */
export function ExportDialog({ teamId, onClose }: { teamId: number; onClose: () => void }) {
  const [types, setTypes] = useState<keyof typeof TYPES>('match,training');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reversed = from !== '' && to !== '' && from > to;

  const exportRatings = async () => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ types, ...(from ? { from } : {}), ...(to ? { to } : {}) });
      const { blob, filename } = await download(`/teams/${teamId}/ratings.csv?${params.toString()}`);
      saveFile(blob, filename);
      onClose();
    } catch (caught) {
      setError(messageFor(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Bewertungen als CSV"
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="button primary" disabled={busy || reversed} onClick={exportRatings}>
            Exportieren
          </button>
        </>
      }
    >
      <Field label="Art">
        <Choice name="Art" labels={TYPES} value={types} onChange={(value) => value && setTypes(value)} />
      </Field>
      <div className="field-pair">
        <TextInput label="Von" type="date" value={from} onChange={setFrom} error={reversed ? 'Von darf nicht später als Bis sein.' : null} />
        <TextInput label="Bis" type="date" value={to} onChange={setTo} />
      </div>
      <p className="hint">Ohne Datum wird die ganze Saison exportiert.</p>
      <p className="alert">
        Die Datei enthält Namen und Kommentare der Spieler. Gib sie nicht weiter und lösche sie, wenn du sie nicht mehr brauchst.
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

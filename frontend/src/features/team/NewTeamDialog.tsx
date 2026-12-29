import { useState } from 'react';
import { chosenTeam } from '../../activeTeam.ts';
import { save } from '../../api/queries.ts';
import { currentSeason } from '../../lib/format.ts';
import { type ImagePair, imageForm } from '../../lib/image.ts';
import { messageFor } from '../../lib/messages.ts';
import { seasonCheck, teamNameCheck, toSeason, toText } from '../../lib/validation.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, TextInput } from '../../ui/fields.tsx';
import { ImagePicker } from '../../ui/images.tsx';
import { toast } from '../../ui/toast.ts';
import { coachesCheck, tierCheck, TIERS } from './fields.ts';

type Created = { teamId: number; warnings?: ('crest' | 'coaches' | 'activeTeam')[] };
const WARNINGS = { crest: 'Wappen', coaches: 'Trainer', activeTeam: 'aktives Team' };

/** Team anlegen (4.5.1). Ohne `onClose` ist es die Ersteinrichtung und lässt sich nicht abbrechen. */
export function NewTeamDialog({ onClose }: { onClose?: () => void }) {
  const [name, setName] = useState('');
  const [season, setSeason] = useState('');
  const [tier, setTier] = useState('');
  const [coaches, setCoaches] = useState('');
  const [crest, setCrest] = useState<ImagePair | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = { name: teamNameCheck(name), season: seasonCheck(season), tier: tierCheck(tier), coaches: coachesCheck(coaches) };
  const shown = (message: string | null) => (showErrors ? message : null);

  const create = async () => {
    setShowErrors(true);
    if (Object.values(errors).some((message) => message !== null)) return;
    setBusy(true);
    setError(null);
    const data = { name: name.trim(), season: toSeason(season), tier: toText(tier), coaches: toText(coaches) };
    let body: FormData;
    if (crest) body = imageForm(crest, { original: 'crestOriginal', cropped: 'crestCropped' }, data);
    else {
      body = new FormData();
      body.append('data', JSON.stringify(data));
    }
    const previous = chosenTeam.get();
    try {
      // Der Wechsel ins neue Team ist gewollt, auch wenn die Einstellungen vor der Antwort neu laden.
      chosenTeam.set(null);
      const { warnings = [] } = await save<Created>('POST', '/teams', body);
      if (warnings.length > 0) {
        toast(`Team angelegt. Nicht gespeichert wurde: ${warnings.map((part) => WARNINGS[part]).join(', ')}.`, 'error');
      }
      onClose?.();
    } catch (caught) {
      chosenTeam.set(previous);
      setError(messageFor(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Team anlegen"
      {...(onClose ? { onClose } : {})}
      footer={
        <>
          {onClose && (
            <button type="button" className="button" onClick={onClose}>
              Abbrechen
            </button>
          )}
          <button type="button" className="button primary" disabled={busy} onClick={create}>
            Speichern
          </button>
        </>
      }
    >
      {!onClose && <p className="hint">Willkommen bei Kaderblick. Lege zuerst deine Mannschaft an, danach kommen Kader und Termine.</p>}
      <TextInput label="Name" value={name} error={shown(errors.name)} onChange={setName} placeholder="z. B. D1-Junioren" />
      <div className="field-pair">
        <TextInput label="Saison" value={season} error={shown(errors.season)} onChange={setSeason} placeholder={currentSeason()} />
        <TextInput label="Spielklasse" value={tier} error={errors.tier} onChange={setTier} suggestions={TIERS} />
      </div>
      <TextInput label="Trainer" value={coaches} error={errors.coaches} onChange={setCoaches} />
      <Field label="Wappen" hint={crest ? 'Wappen ausgewählt.' : undefined}>
        <ImagePicker label={crest ? 'Anderes Wappen wählen' : 'Wappen wählen'} onPicked={async (pair) => setCrest(pair)} />
      </Field>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

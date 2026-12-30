import { useDeferredValue, useEffect, useState } from 'react';
import { save, usePlayerSearch } from '../../api/queries.ts';
import type { FoundPlayer, Position } from '../../api/types.ts';
import { formatDate, formatSeason, fullName } from '../../lib/format.ts';
import { type ImagePair, imageForm } from '../../lib/image.ts';
import { POSITIONS } from '../../lib/labels.ts';
import { messageFor } from '../../lib/messages.ts';
import { shirtNumberCheck, toNumber } from '../../lib/validation.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Choice, Field, TextInput } from '../../ui/fields.tsx';
import { ImagePicker, PlayerPhoto } from '../../ui/images.tsx';
import { ProfileFields, useProfileDraft } from './ProfileForm.tsx';

const SEARCH_DELAY_MS = 250;

function useDebounced(value: string): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return useDeferredValue(debounced);
}

function FoundPlayerRow({ player, onSelect }: { player: FoundPlayer; onSelect: () => void }) {
  return (
    <button type="button" className="row" onClick={onSelect}>
      <PlayerPhoto player={player} />
      <span className="player-text">
        <span className="player-name">{fullName(player)}</span>
        <span className="player-meta">
          {player.birthDate && `geb. ${formatDate(player.birthDate)} · `}
          {player.teams.map((team) => `${team.name} ${formatSeason(team.season)}`).join(', ')}
        </span>
      </span>
    </button>
  );
}

/** Rückennummer und Position gehören zum Team, nicht zum Spieler. */
function useSquadData() {
  const [shirtNumber, setShirtNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const error = shirtNumberCheck(shirtNumber);
  const fields = (
    <>
      <TextInput label="Rückennummer" inputMode="numeric" value={shirtNumber} error={error} onChange={setShirtNumber} />
      <Field label="Position">
        <Choice name="Position" labels={POSITIONS} value={position} clearable onChange={setPosition} />
      </Field>
    </>
  );
  return { fields, valid: error === null, data: { shirtNumber: toNumber(shirtNumber), position } };
}

/** Speichert einmal und hält den Dialog bei einem Fehler offen. */
function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (caught) {
      setError(messageFor(caught));
      setBusy(false);
    }
  };
  const alert = error && (
    <p className="alert error" role="alert">
      {error}
    </p>
  );
  return { busy, submit, alert };
}

type StepProps = { teamId: number; onBack: () => void; onClose: () => void };

function AddExisting({ teamId, player, onBack, onClose }: StepProps & { player: FoundPlayer }) {
  const squadData = useSquadData();
  const { busy, submit, alert } = useSubmit(onClose);
  return (
    <Dialog
      title={`${fullName(player)} hinzufügen`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onBack}>
            Zurück
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !squadData.valid}
            onClick={() => submit(() => save('POST', `/teams/${teamId}/squad`, { playerId: player.playerId, ...squadData.data }))}
          >
            Speichern
          </button>
        </>
      }
    >
      <p className="hint">Das Profil ist dasselbe wie in den anderen Teams. Bewertungen werden nicht übernommen.</p>
      {squadData.fields}
      {alert}
    </Dialog>
  );
}

function CreatePlayer({ teamId, search, onBack, onClose, onSelect }: StepProps & { search: string; onSelect: (player: FoundPlayer) => void }) {
  // Der Suchtext ist meist schon der Name.
  const [first = '', ...rest] = search.trim().split(/\s+/);
  const form = useProfileDraft({ firstName: first, lastName: rest.join(' ') });
  const squadData = useSquadData();
  const [photo, setPhoto] = useState<ImagePair | null>(null);
  const { busy, submit, alert } = useSubmit(onClose);

  const { firstName, lastName, birthDate } = form.draft;
  const sameName = usePlayerSearch(useDebounced(`${firstName.trim()} ${lastName.trim()}`.trim()), teamId);
  const twin = sameName.data?.find(
    (player) =>
      // Ein unbekanntes Geburtsdatum spricht nicht dagegen, dass es derselbe Spieler ist.
      (birthDate === '' || player.birthDate === null || player.birthDate === birthDate) &&
      player.firstName.toLocaleLowerCase('de') === firstName.trim().toLocaleLowerCase('de') &&
      player.lastName.toLocaleLowerCase('de') === lastName.trim().toLocaleLowerCase('de'),
  );

  const create = () => {
    const profile = form.submit();
    if (!profile) return;
    const data = { ...profile, ...squadData.data };
    const names = { original: 'photoOriginal', cropped: 'photoCropped' };
    let body: FormData;
    if (photo) body = imageForm(photo, names, data);
    else {
      body = new FormData();
      body.append('data', JSON.stringify(data));
    }
    void submit(() => save('POST', `/teams/${teamId}/squad/player`, body));
  };

  return (
    <Dialog
      title="Neuen Spieler anlegen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onBack}>
            Zurück
          </button>
          <button type="button" className="button primary" disabled={busy || !squadData.valid} onClick={create}>
            Speichern
          </button>
        </>
      }
    >
      <ProfileFields form={form} />
      {twin && (
        <div className="alert">
          <p>Diesen Spieler gibt es schon in einem anderen Team.</p>
          <button type="button" className="button" onClick={() => onSelect(twin)}>
            Vorhandenen Spieler hinzufügen
          </button>
        </div>
      )}
      <Field label="Foto" hint={photo ? 'Foto ausgewählt.' : undefined}>
        <ImagePicker label={photo ? 'Anderes Foto wählen' : 'Foto wählen'} onPicked={async (pair) => setPhoto(pair)} />
      </Field>
      {squadData.fields}
      {alert}
    </Dialog>
  );
}

/** Erst suchen, damit niemand doppelt angelegt wird, dann hinzufügen oder neu anlegen (4.2.1). */
export function AddPlayerDialog({ teamId, onClose }: { teamId: number; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const [step, setStep] = useState<'search' | 'create' | FoundPlayer>('search');
  const text = useDebounced(search.trim());
  const found = usePlayerSearch(text, teamId);
  const back = () => setStep('search');

  if (step === 'create') return <CreatePlayer teamId={teamId} search={search} onBack={back} onClose={onClose} onSelect={setStep} />;
  if (step !== 'search') return <AddExisting teamId={teamId} player={step} onBack={back} onClose={onClose} />;

  return (
    <Dialog
      title="Spieler hinzufügen"
      onClose={onClose}
      footer={
        <button type="button" className="button primary" onClick={() => setStep('create')}>
          Neuen Spieler anlegen
        </button>
      }
    >
      <TextInput
        label="In anderen Teams suchen"
        type="search"
        placeholder="Vorname oder Name"
        value={search}
        onChange={setSearch}
        autoFocus
        hint="Ab 2 Zeichen. So wird niemand doppelt angelegt."
      />
      {text.length >= 2 && found.data && (
        <ul className="rows">
          {found.data.map((player) => (
            <li key={player.playerId}>
              <FoundPlayerRow player={player} onSelect={() => setStep(player)} />
            </li>
          ))}
          {found.data.length === 0 && <li className="none">Kein Spieler gefunden.</li>}
        </ul>
      )}
      {found.error && <p className="field-error">{messageFor(found.error)}</p>}
    </Dialog>
  );
}

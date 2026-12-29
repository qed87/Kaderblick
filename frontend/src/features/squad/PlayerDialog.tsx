import { useState } from 'react';
import { save } from '../../api/queries.ts';
import type { PlayerProfile, SquadPlayer } from '../../api/types.ts';
import { fullName, today } from '../../lib/format.ts';
import { imageForm } from '../../lib/image.ts';
import { POSITIONS, STRONG_FEET } from '../../lib/labels.ts';
import { messageFor } from '../../lib/messages.ts';
import { birthDateCheck, firstNameCheck, lastNameCheck, shirtNumberCheck, toNumber } from '../../lib/validation.ts';
import { Confirm } from '../../ui/Confirm.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { SavedChoice, SavedSwitch, SavedText } from '../../ui/fields.tsx';
import { imageChanged, ImagePicker, PlayerPhoto } from '../../ui/images.tsx';
import { ProfileFields, useProfileDraft } from './ProfileForm.tsx';

type Props = { teamId: number; player: SquadPlayer; onClose: () => void };

function PhotoField({ player }: { player: SquadPlayer }) {
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setError(null);
    try {
      await save('DELETE', `/players/${player.playerId}/photo`);
    } catch (caught) {
      setError(messageFor(caught));
    }
  };
  return (
    <div className="image-field">
      <PlayerPhoto player={player} large />
      <div className="actions">
        <ImagePicker
          label={player.hasPhoto ? 'Foto ändern' : 'Foto wählen'}
          onPicked={async (pair) => {
            await save('PUT', `/players/${player.playerId}/photo`, imageForm(pair));
            imageChanged();
          }}
        />
        {player.hasPhoto && (
          <button type="button" className="button" onClick={remove}>
            Foto entfernen
          </button>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ProfileSection({ player }: { player: SquadPlayer }) {
  const change = (field: keyof PlayerProfile) => (value: unknown, previous: unknown) =>
    save('PATCH', `/players/${player.playerId}`, { field, value, previous });
  return (
    <section>
      <h3>Profil</h3>
      <p className="hint">Änderungen am Profil gelten in allen Teams.</p>
      <PhotoField player={player} />
      <div className="field-pair">
        <SavedText label="Vorname" value={player.firstName} fromInput={(input) => input.trim()} check={firstNameCheck} save={change('firstName')} />
        <SavedText label="Name" value={player.lastName} fromInput={(input) => input.trim()} check={lastNameCheck} save={change('lastName')} />
      </div>
      <SavedText
        label="Geburtsdatum"
        type="date"
        max={today()}
        value={player.birthDate}
        fromInput={(input) => input || null}
        // Importierte Spieler haben noch keins; unverändert leer ist deshalb kein Fehler.
        check={(input) => (input === '' && player.birthDate === null ? null : birthDateCheck(input))}
        save={change('birthDate')}
      />
      <SavedChoice label="Starker Fuß" labels={STRONG_FEET} value={player.strongFoot} clearable save={change('strongFoot')} />
    </section>
  );
}

/** Ein beschädigtes Profil wird vollständig neu eingegeben und in einem Schritt gespeichert (4.2.3). */
function RepairSection({ player }: { player: SquadPlayer }) {
  const form = useProfileDraft();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const repair = async () => {
    const profile = form.submit();
    if (!profile) return;
    setBusy(true);
    setError(null);
    try {
      await save('PUT', `/players/${player.playerId}`, profile);
    } catch (caught) {
      setError(messageFor(caught));
      setBusy(false);
    }
  };
  return (
    <section>
      <h3>Profil</h3>
      <p className="alert">Das gespeicherte Profil ist beschädigt. Bitte alle Angaben neu eingeben. Bewertungen, Nummer und Foto bleiben erhalten.</p>
      <ProfileFields form={form} />
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="button primary" disabled={busy} onClick={repair}>
        Profil speichern
      </button>
    </section>
  );
}

export function PlayerDialog({ teamId, player, onClose }: Props) {
  const [confirming, setConfirming] = useState(false);
  const path = `/teams/${teamId}/squad/${player.playerId}`;
  const change = (field: 'shirtNumber' | 'position' | 'active') => (value: unknown, previous: unknown) => save('PATCH', path, { field, value, previous });

  return (
    <Dialog
      title={fullName(player)}
      onClose={onClose}
      footer={
        <button type="button" className="button danger-quiet" onClick={() => setConfirming(true)}>
          Aus dem Kader entfernen
        </button>
      }
    >
      <section>
        <h3>Kader</h3>
        <SavedText label="Rückennummer" inputMode="numeric" value={player.shirtNumber} fromInput={toNumber} check={shirtNumberCheck} save={change('shirtNumber')} />
        <SavedChoice label="Position" labels={POSITIONS} value={player.position} clearable save={change('position')} />
        <SavedSwitch
          label="Aktiv"
          value={player.active}
          save={change('active')}
          hint="Für inaktive Spieler lassen sich keine Bewertungen erfassen. Bereits erfasste bleiben erhalten."
        />
      </section>
      {player.profileStatus === 'ok' && <ProfileSection player={player} />}
      {player.profileStatus === 'unreadable' && <RepairSection player={player} />}
      {player.profileStatus === 'deleted' && (
        <section>
          <h3>Profil</h3>
          <p className="alert">Das Profil dieses Spielers wurde gelöscht. Seine Bewertungen zählen weiter für das Team.</p>
        </section>
      )}
      {confirming && (
        <Confirm
          title={`${fullName(player)} entfernen?`}
          action="Entfernen"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await save('DELETE', path);
            onClose();
          }}
        >
          <ul className="consequences">
            <li>Alle Bewertungen des Spielers in diesem Team verfallen, seine Kommentare werden gelöscht. Das lässt sich nicht rückgängig machen.</li>
            <li>Ist er danach in keinem Team mehr, wird sein Profil innerhalb eines Tages gelöscht.</li>
          </ul>
          <p>Soll er nur pausieren, setze ihn stattdessen auf inaktiv.</p>
        </Confirm>
      )}
    </Dialog>
  );
}

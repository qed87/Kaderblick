import { useState } from 'react';
import { chosenTeam } from '../../activeTeam.ts';
import { save } from '../../api/queries.ts';
import type { TeamDetail } from '../../api/types.ts';
import { formatSeason } from '../../lib/format.ts';
import { imageForm } from '../../lib/image.ts';
import { messageFor } from '../../lib/messages.ts';
import { seasonCheck, teamNameCheck, toSeason, toText } from '../../lib/validation.ts';
import { Confirm } from '../../ui/Confirm.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { SavedText, TextInput } from '../../ui/fields.tsx';
import { Crest, imageChanged, ImagePicker } from '../../ui/images.tsx';
import { coachesCheck, tierCheck, TIERS } from './fields.ts';

/** Team bearbeiten und löschen (4.5.2). */
export function EditTeamDialog({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const path = `/teams/${team.teamId}`;
  const change = (field: 'name' | 'season' | 'tier' | 'coaches') => (value: unknown, previous: unknown) => save('PATCH', path, { field, value, previous });

  const removeCrest = async () => {
    setError(null);
    try {
      await save('DELETE', `${path}/crest`);
    } catch (caught) {
      setError(messageFor(caught));
    }
  };

  return (
    <Dialog
      title="Team bearbeiten"
      onClose={onClose}
      footer={
        <button type="button" className="button danger-quiet" onClick={() => setDeleting(true)}>
          Team löschen
        </button>
      }
    >
      <div className="image-field">
        <Crest team={team} large />
        <div className="actions">
          <ImagePicker
            label={team.hasCrest ? 'Wappen ändern' : 'Wappen wählen'}
            onPicked={async (pair) => {
              await save('PUT', `${path}/crest`, imageForm(pair));
              imageChanged();
            }}
          />
          {team.hasCrest && (
            <button type="button" className="button" onClick={removeCrest}>
              Wappen entfernen
            </button>
          )}
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <SavedText label="Name" value={team.name} fromInput={(input) => input.trim()} check={teamNameCheck} save={change('name')} />
      <div className="field-pair">
        <SavedText label="Saison" value={team.season} toInput={formatSeason} fromInput={toSeason} check={seasonCheck} save={change('season')} />
        <SavedText label="Spielklasse" value={team.tier} fromInput={toText} check={tierCheck} save={change('tier')} suggestions={TIERS} />
      </div>
      <SavedText label="Trainer" value={team.coaches} fromInput={toText} check={coachesCheck} save={change('coaches')} />
      {deleting && (
        <Confirm
          title={`${team.name} löschen?`}
          action="Endgültig löschen"
          disabled={typed !== team.name}
          onClose={() => {
            setDeleting(false);
            setTyped('');
          }}
          onConfirm={async () => {
            const previous = chosenTeam.get();
            // Eigenes Löschen: Der Hinweis auf ein fremd gelöschtes Team entfällt.
            chosenTeam.set(null);
            try {
              await save('DELETE', path);
              onClose();
            } catch (caught) {
              chosenTeam.set(previous);
              throw caught;
            }
          }}
        >
          <ul className="consequences">
            <li>Kader, Termine und Bewertungen des Teams sind danach nicht mehr verfügbar.</li>
            <li>Wappen, Trainerangabe, Notizen und Kommentare werden sofort gelöscht.</li>
            <li>Spieler, die in keinem anderen Team sind, werden innerhalb eines Tages gelöscht.</li>
          </ul>
          <p>Ein Wiederherstellen ist nicht möglich.</p>
          <TextInput label={`Zum Bestätigen „${team.name}“ eintippen`} value={typed} onChange={setTyped} />
        </Confirm>
      )}
    </Dialog>
  );
}

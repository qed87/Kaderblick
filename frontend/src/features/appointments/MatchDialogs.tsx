import { useState } from 'react';
import { save } from '../../api/queries.ts';
import type { Competition, MatchDetail, NewMatch, Venue } from '../../api/types.ts';
import { today } from '../../lib/format.ts';
import { COMPETITIONS, VENUES } from '../../lib/labels.ts';
import { dateCheck, goalsCheck, matchdayCheck, text, toNumber, toText } from '../../lib/validation.ts';
import { Choice, Field, SavedChoice, SavedText, TextInput } from '../../ui/fields.tsx';
import { useSavedField } from '../../ui/useSavedField.ts';
import { CreateDialog, EditDialog, notesCheck } from './dialogs.tsx';

const opponentCheck = text('Gegner', 100);

type Goals = { goalsFor: string; goalsAgainst: string };
type MatchResult = NewMatch['result'];

/** Beide Werte oder keiner (4.3.1); `undefined`, solange das Ergebnis unvollständig oder ungültig ist. */
function toResult({ goalsFor, goalsAgainst }: Goals): MatchResult | undefined {
  if (goalsCheck(goalsFor) !== null || goalsCheck(goalsAgainst) !== null) return undefined;
  const [own, other] = [toNumber(goalsFor), toNumber(goalsAgainst)];
  if (own === null && other === null) return null;
  return own === null || other === null ? undefined : { goalsFor: own, goalsAgainst: other };
}

function ResultInputs({ goals, onChange, onBlur }: { goals: Goals; onChange: (goals: Goals) => void; onBlur?: () => void }) {
  const input = (field: keyof Goals, label: string) => (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      value={goals[field]}
      onBlur={onBlur}
      onChange={(event) => onChange({ ...goals, [field]: event.target.value })}
    />
  );
  return (
    <div className="result-inputs">
      {input('goalsFor', 'Eigene Tore')}
      <span>:</span>
      {input('goalsAgainst', 'Tore Gegner')}
    </div>
  );
}

const INCOMPLETE = 'Bitte beide Werte als ganze Zahl eintragen oder beide leer lassen.';

export function NewMatchDialog({ teamId, onClose, onCreated }: { teamId: number; onClose: () => void; onCreated: (id: string) => void }) {
  const [date, setDate] = useState(() => today());
  const [matchday, setMatchday] = useState('');
  const [opponent, setOpponent] = useState('');
  const [venue, setVenue] = useState<Venue | null>(null);
  const [competition, setCompetition] = useState<Competition | null>(null);
  const [goals, setGoals] = useState<Goals>({ goalsFor: '', goalsAgainst: '' });
  const [notes, setNotes] = useState('');
  const result = toResult(goals);
  const errors = { date: dateCheck(date), matchday: matchdayCheck(matchday), opponent: opponentCheck(opponent), notes: notesCheck(notes) };

  return (
    <CreateDialog
      title="Spieltag anlegen"
      valid={result !== undefined && Object.values(errors).every((error) => error === null)}
      onClose={onClose}
      onCreated={onCreated}
      create={async () => {
        const match: NewMatch = {
          date,
          matchday: toNumber(matchday),
          opponent: toText(opponent),
          venue,
          competition,
          result: result ?? null,
          notes: toText(notes),
        };
        return (await save<{ matchId: string }>('POST', `/teams/${teamId}/matches`, match)).matchId;
      }}
    >
      <TextInput label="Gegner" value={opponent} error={errors.opponent} onChange={setOpponent} />
      <div className="field-pair">
        <TextInput label="Datum" type="date" value={date} error={errors.date} onChange={setDate} />
        <TextInput label="Spieltag-Nummer" inputMode="numeric" value={matchday} error={errors.matchday} onChange={setMatchday} />
      </div>
      <Field label="Ort">
        <Choice name="Ort" labels={VENUES} value={venue} clearable onChange={setVenue} />
      </Field>
      <Field label="Wettbewerb">
        <Choice name="Wettbewerb" labels={COMPETITIONS} value={competition} clearable onChange={setCompetition} />
      </Field>
      <Field label="Ergebnis (eigene Tore zuerst)" error={result === undefined ? INCOMPLETE : null}>
        <ResultInputs goals={goals} onChange={setGoals} />
      </Field>
      <TextInput label="Notiz" multiline value={notes} error={errors.notes} onChange={setNotes} />
    </CreateDialog>
  );
}

const toGoals = (result: MatchResult): Goals => ({
  goalsFor: result === null ? '' : String(result.goalsFor),
  goalsAgainst: result === null ? '' : String(result.goalsAgainst),
});

function SavedResult({ match, save: saveResult }: { match: MatchDetail; save: (value: MatchResult, previous: MatchResult) => Promise<unknown> }) {
  const { goalsFor, goalsAgainst } = match;
  const field = useSavedField<Goals>({
    value: toGoals(goalsFor === null || goalsAgainst === null ? null : { goalsFor, goalsAgainst }),
    keepDraft: true,
    fromServer: (current) => toGoals(current as MatchResult),
    save: (value, previous) => saveResult(toResult(value) ?? null, toResult(previous) ?? null),
  });
  const result = toResult(field.draft);
  return (
    <Field
      label="Ergebnis (eigene Tore zuerst)"
      status={field.status}
      error={field.message}
      hint={result === undefined ? INCOMPLETE : undefined}
    >
      <ResultInputs goals={field.draft} onChange={field.edit} onBlur={() => result !== undefined && void field.commit(toGoals(result))} />
    </Field>
  );
}

export function EditMatchDialog({ path, match, onClose, onDeleted }: { path: string; match: MatchDetail; onClose: () => void; onDeleted: () => void }) {
  const change = (field: string) => (value: unknown, previous: unknown) => save('PATCH', path, { field, value, previous });
  return (
    <EditDialog title="Spieltag bearbeiten" question="Spieltag löschen?" path={path} onClose={onClose} onDeleted={onDeleted}>
      <SavedText label="Gegner" value={match.opponent} fromInput={toText} check={opponentCheck} save={change('opponent')} />
      <div className="field-pair">
        <SavedText label="Datum" type="date" value={match.date} fromInput={String} check={dateCheck} save={change('date')} />
        <SavedText label="Spieltag-Nummer" inputMode="numeric" value={match.matchday} fromInput={toNumber} check={matchdayCheck} save={change('matchday')} />
      </div>
      <SavedChoice label="Ort" labels={VENUES} value={match.venue} clearable save={change('venue')} />
      <SavedChoice label="Wettbewerb" labels={COMPETITIONS} value={match.competition} clearable save={change('competition')} />
      <SavedResult match={match} save={change('result')} />
      <SavedText label="Notiz" multiline value={match.notes} fromInput={toText} check={notesCheck} save={change('notes')} />
    </EditDialog>
  );
}

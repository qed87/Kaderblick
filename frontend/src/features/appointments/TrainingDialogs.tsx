import { useState } from 'react';
import { save } from '../../api/queries.ts';
import type { FocusArea, NewTraining, TrainingDetail, TrainingSummary } from '../../api/types.ts';
import { formatDate, today } from '../../lib/format.ts';
import { FOCUS_AREAS } from '../../lib/labels.ts';
import { dateCheck, durationCheck, text, toText } from '../../lib/validation.ts';
import { Field, MultiChoice, SavedMultiChoice, SavedText, TextInput } from '../../ui/fields.tsx';
import { CreateDialog, EditDialog, notesCheck } from './dialogs.tsx';

const topicCheck = text('Thema', 200);

type NewTrainingProps = {
  teamId: number;
  trainings: readonly TrainingSummary[];
  defaultDuration: number;
  onClose: () => void;
  onCreated: (id: string) => void;
};

export function NewTrainingDialog({ teamId, trainings, defaultDuration, onClose, onCreated }: NewTrainingProps) {
  const [date, setDate] = useState(() => today());
  const [duration, setDuration] = useState(String(defaultDuration));
  const [topic, setTopic] = useState('');
  const [focus, setFocus] = useState<FocusArea[]>([]);
  const [notes, setNotes] = useState('');
  const errors = { date: dateCheck(date), duration: durationCheck(duration), topic: topicCheck(topic), notes: notesCheck(notes) };
  // Die Liste ist nach Datum sortiert, neueste zuerst; geplante Trainings haben noch nicht stattgefunden.
  const last = trainings.find((training) => training.date <= today());

  return (
    <CreateDialog
      title="Training anlegen"
      valid={Object.values(errors).every((error) => error === null)}
      onClose={onClose}
      onCreated={onCreated}
      create={async () => {
        const training: NewTraining = { date, duration: Number(duration), topic: toText(topic), focus, notes: toText(notes) };
        return (await save<{ trainingId: string }>('POST', `/teams/${teamId}/trainings`, training)).trainingId;
      }}
    >
      {last && (
        <button
          type="button"
          className="button"
          onClick={() => {
            setDuration(String(last.duration));
            setTopic(last.topic ?? '');
            setFocus(last.focus);
          }}
        >
          Wie letztes Training ({formatDate(last.date)})
        </button>
      )}
      <div className="field-pair">
        <TextInput label="Datum" type="date" value={date} error={errors.date} onChange={setDate} />
        <TextInput label="Dauer in Minuten" inputMode="numeric" value={duration} error={errors.duration} onChange={setDuration} />
      </div>
      <TextInput label="Thema" value={topic} error={errors.topic} onChange={setTopic} />
      <Field label="Schwerpunkte">
        <MultiChoice name="Schwerpunkte" labels={FOCUS_AREAS} value={focus} onChange={setFocus} />
      </Field>
      <TextInput label="Notiz" multiline value={notes} error={errors.notes} onChange={setNotes} />
    </CreateDialog>
  );
}

export function EditTrainingDialog({ path, training, onClose, onDeleted }: { path: string; training: TrainingDetail; onClose: () => void; onDeleted: () => void }) {
  const change = (field: string) => (value: unknown, previous: unknown) => save('PATCH', path, { field, value, previous });
  return (
    <EditDialog title="Training bearbeiten" question="Training löschen?" path={path} onClose={onClose} onDeleted={onDeleted}>
      <div className="field-pair">
        <SavedText label="Datum" type="date" value={training.date} fromInput={String} check={dateCheck} save={change('date')} />
        <SavedText label="Dauer in Minuten" inputMode="numeric" value={training.duration} fromInput={Number} check={durationCheck} save={change('duration')} />
      </div>
      <SavedText label="Thema" value={training.topic} fromInput={toText} check={topicCheck} save={change('topic')} />
      <SavedMultiChoice label="Schwerpunkte" labels={FOCUS_AREAS} value={training.focus} save={change('focus')} />
      <SavedText label="Notiz" multiline value={training.notes} fromInput={toText} check={notesCheck} save={change('notes')} />
    </EditDialog>
  );
}

import { useState } from 'react';
import type { PlayerProfile, StrongFoot } from '../../api/types.ts';
import { today } from '../../lib/format.ts';
import { STRONG_FEET } from '../../lib/labels.ts';
import { birthDateCheck, firstNameCheck, INCOMPLETE_DATE, lastNameCheck } from '../../lib/validation.ts';
import { Choice, Field, TextInput } from '../../ui/fields.tsx';

export type ProfileDraft = { firstName: string; lastName: string; birthDate: string; strongFoot: StrongFoot | null };

const EMPTY: ProfileDraft = { firstName: '', lastName: '', birthDate: '', strongFoot: null };

/** Eingabe eines ganzen Profils: beim Anlegen und beim Reparieren (4.2.1, 4.2.3). */
export function useProfileDraft(initial: Partial<ProfileDraft> = {}) {
  const [draft, setDraft] = useState<ProfileDraft>({ ...EMPTY, ...initial });
  const [incompleteDate, setIncompleteDate] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const errors = {
    firstName: firstNameCheck(draft.firstName),
    lastName: lastNameCheck(draft.lastName),
    birthDate: incompleteDate ? INCOMPLETE_DATE : birthDateCheck(draft.birthDate),
  };
  /** Das Profil, wenn alle Felder gültig sind; sonst zeigt das Formular die Fehler. */
  const submit = (): PlayerProfile | null => {
    setShowErrors(true);
    if (Object.values(errors).some((error) => error !== null)) return null;
    return { ...draft, firstName: draft.firstName.trim(), lastName: draft.lastName.trim(), birthDate: draft.birthDate || null };
  };
  return { draft, setDraft, setIncompleteDate, errors: showErrors ? errors : { firstName: null, lastName: null, birthDate: null }, submit };
}

export function ProfileFields({ form }: { form: ReturnType<typeof useProfileDraft> }) {
  const { draft, setDraft, setIncompleteDate, errors } = form;
  return (
    <>
      <div className="field-pair">
        <TextInput label="Vorname" value={draft.firstName} error={errors.firstName} onChange={(firstName) => setDraft({ ...draft, firstName })} />
        <TextInput label="Name" value={draft.lastName} error={errors.lastName} onChange={(lastName) => setDraft({ ...draft, lastName })} />
      </div>
      <TextInput
        label="Geburtsdatum"
        type="date"
        max={today()}
        value={draft.birthDate}
        error={errors.birthDate}
        onChange={(birthDate) => setDraft({ ...draft, birthDate })}
        onBlur={setIncompleteDate}
      />
      <Field label="Starker Fuß">
        <Choice name="Starker Fuß" labels={STRONG_FEET} value={draft.strongFoot} clearable onChange={(strongFoot) => setDraft({ ...draft, strongFoot })} />
      </Field>
    </>
  );
}

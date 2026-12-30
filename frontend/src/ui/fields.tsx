import { type HTMLAttributes, type ReactNode, type Ref, useId, useImperativeHandle, useState } from 'react';
import { type Check, INCOMPLETE_DATE } from '../lib/validation.ts';
import { Icon } from './Icon.tsx';
import { type SaveStatus, useSavedField } from './useSavedField.ts';

const STATUS_TEXT: Record<SaveStatus, string> = { idle: '', saving: 'speichert …', saved: 'gespeichert', error: 'nicht gespeichert' };

type FieldProps = {
  label: string;
  /** ID des Eingabefelds; ohne ID ist die Beschriftung der Name einer Gruppe von Buttons. */
  id?: string;
  status?: SaveStatus;
  error?: string | null;
  hint?: ReactNode;
  children: ReactNode;
};

/** Beschriftung, Stand des Speicherns und Fehler rund um eine Eingabe. */
export function Field({ label, id, status = 'idle', error, hint, children }: FieldProps) {
  const labelId = useId();
  return (
    <div
      className={error ? 'field has-error' : 'field'}
      {...(id === undefined ? { role: 'group', 'aria-labelledby': labelId } : {})}
    >
      <div className="field-head">
        {id === undefined ? <span id={labelId}>{label}</span> : <label htmlFor={id}>{label}</label>}
        <span className={`save-status ${status}`} role="status">
          {STATUS_TEXT[status]}
        </span>
      </div>
      {children}
      {hint && <p className="hint">{hint}</p>}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type InputOptions = {
  type?: 'text' | 'date' | 'password' | 'search';
  inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'];
  multiline?: boolean;
  maxLength?: number;
  max?: string;
  placeholder?: string;
  suggestions?: readonly string[];
  disabled?: boolean;
  hint?: ReactNode;
  autoFocus?: boolean;
};

type TextInputProps = InputOptions & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** `incomplete`: Ein Datum ist nur teilweise eingegeben; `value` ist dann leer. */
  onBlur?: (incomplete: boolean) => void;
  error?: string | null;
  status?: SaveStatus;
};

/** Textfeld ohne eigenes Speichern, z. B. beim Anlegen. */
export function TextInput(props: TextInputProps) {
  const { label, value, onChange, onBlur, error, status, hint, type = 'text', multiline, suggestions, ...rest } = props;
  const id = useId();
  const common = { id, value, 'aria-invalid': Boolean(error), autoComplete: 'off', ...rest };
  return (
    <Field label={label} id={id} error={error ?? null} hint={hint} {...(status ? { status } : {})}>
      {multiline ? (
        <textarea
          rows={4}
          {...common}
          inputMode={undefined}
          onBlur={() => onBlur?.(false)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          type={type}
          list={suggestions ? `${id}-list` : undefined}
          {...common}
          onBlur={(event) => onBlur?.(event.target.validity.badInput)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {suggestions && (
        <datalist id={`${id}-list`}>
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      )}
    </Field>
  );
}

/** Speichert ein Textfeld, das gerade bearbeitet wird; `false`, wenn das nicht gelingt. */
export type FieldHandle = { flush: () => Promise<boolean> };

type SavedTextProps<T> = InputOptions & {
  label: string;
  value: T;
  toInput?: (value: T) => string;
  fromInput: (input: string) => T;
  check: Check<string>;
  save: (value: T, previous: T) => Promise<unknown>;
  ref?: Ref<FieldHandle>;
};

/** Textfeld, das beim Verlassen speichert; Ungültiges wird nicht geschickt. */
export function SavedText<T>(props: SavedTextProps<T>) {
  const { value, toInput = (current: T) => String(current ?? ''), fromInput, check, save, ref, ...input } = props;
  const [invalid, setInvalid] = useState<string | null>(null);
  const field = useSavedField({
    value: toInput(value),
    keepDraft: true,
    fromServer: (current) => toInput(current as T),
    save: (next, previous) => save(fromInput(next), fromInput(previous)),
  });

  const flush = async (): Promise<boolean> => {
    const problem = check(field.draft);
    setInvalid(problem);
    if (problem !== null) return false;
    return field.commit(toInput(fromInput(field.draft)));
  };
  useImperativeHandle(ref, () => ({ flush }));

  return (
    <TextInput
      {...input}
      value={field.draft}
      status={field.status}
      error={invalid ?? field.message}
      onChange={(next) => {
        setInvalid(null);
        field.edit(next);
      }}
      onBlur={(incomplete) => {
        // Sonst löschte ein halb eingegebenes Datum das gespeicherte.
        if (incomplete) setInvalid(INCOMPLETE_DATE);
        else void flush();
      }}
    />
  );
}

type ChoiceProps<K extends string> = {
  labels: Record<K, string>;
  value: K | null;
  onChange: (value: K | null) => void;
  /** Ein Klick auf die gewählte Antwort nimmt sie zurück. */
  clearable?: boolean;
  disabled?: boolean;
  name: string;
  /** Volle Namen, wenn auf den Buttons nur Kurzformen stehen. */
  titles?: Record<K, string>;
};

const keysOf = <K extends string>(labels: Record<K, string>) => Object.keys(labels) as K[];

/** Auswahl aus wenigen Werten als Reihe von Buttons. */
export function Choice<K extends string>({ labels, value, onChange, clearable = false, disabled = false, name, titles }: ChoiceProps<K>) {
  return (
    <div className="choice" role="group" aria-label={name}>
      {keysOf(labels).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          {...(titles ? { title: titles[key], 'aria-label': titles[key] } : {})}
          disabled={disabled}
          onClick={() => {
            if (value !== key) onChange(key);
            else if (clearable) onChange(null);
          }}
        >
          {labels[key]}
        </button>
      ))}
    </div>
  );
}

type SavedProps<T> = { label: string; value: T; save: (value: T, previous: T) => Promise<unknown>; disabled?: boolean; hint?: ReactNode };

export function SavedChoice<K extends string>({
  labels,
  label,
  clearable = false,
  disabled = false,
  hint,
  before,
  ...rest
}: SavedProps<K | null> & {
  labels: Record<K, string>;
  clearable?: boolean;
  /** Rückfrage vor der Änderung; `false` bricht sie ab. */
  before?: (value: K | null) => Promise<boolean>;
}) {
  const { draft, commit, status, message } = useSavedField(rest);
  const change = async (value: K | null) => {
    if (before && !(await before(value))) return;
    await commit(value);
  };
  return (
    <Field label={label} status={status} error={message} hint={hint}>
      <Choice labels={labels} name={label} value={draft} clearable={clearable} disabled={disabled} onChange={(value) => void change(value)} />
    </Field>
  );
}

/** Mehrfachauswahl, z. B. Trainingsschwerpunkte. */
export function MultiChoice<K extends string>({ labels, value, onChange, name }: { labels: Record<K, string>; value: readonly K[]; onChange: (value: K[]) => void; name: string }) {
  return (
    <div className="choice wrap" role="group" aria-label={name}>
      {keysOf(labels).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={value.includes(key)}
          onClick={() => onChange(keysOf(labels).filter((option) => (option === key ? !value.includes(key) : value.includes(option))))}
        >
          {labels[key]}
        </button>
      ))}
    </div>
  );
}

export function SavedMultiChoice<K extends string>({ labels, label, ...rest }: SavedProps<K[]> & { labels: Record<K, string> }) {
  const { draft, commit, status, message } = useSavedField(rest);
  return (
    <Field label={label} status={status} error={message}>
      <MultiChoice labels={labels} name={label} value={draft} onChange={(value) => void commit(value)} />
    </Field>
  );
}

export function SavedSwitch({ label, disabled = false, hint, ...rest }: SavedProps<boolean>) {
  const { draft, commit, status, message } = useSavedField(rest);
  return (
    <Field label={label} status={status} error={message} hint={hint}>
      <Switch label={label} checked={draft} disabled={disabled} onChange={(checked) => void commit(checked)} />
    </Field>
  );
}

export function Switch({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" className="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

/** Schulnoten als Tasten: ein Tipp wählt, ein zweiter nimmt zurück. */
export function SavedGrade({ label, half = false, disabled = false, ...rest }: SavedProps<number | null> & { half?: boolean }) {
  const { draft, commit, status, message } = useSavedField(rest);
  const grades = half ? Array.from({ length: 11 }, (_, index) => 1 + index / 2) : [1, 2, 3, 4, 5, 6];
  return (
    <Field label={label} status={status} error={message}>
      <div className="grades">
        {grades.map((grade) => (
          <button key={grade} type="button" aria-pressed={draft === grade} disabled={disabled} onClick={() => void commit(draft === grade ? null : grade)}>
            {String(grade).replace('.', ',')}
          </button>
        ))}
      </div>
    </Field>
  );
}

/** 0 bis 5 Sterne; 0 ist eine Bewertung, leer heißt nicht bewertet (4.3.3). */
export function SavedStars({ label, disabled = false, ...rest }: SavedProps<number | null>) {
  const { draft, commit, status, message } = useSavedField(rest);
  const choose = (stars: number) => void commit(draft === stars ? null : stars);
  return (
    <Field label={label} status={status} error={message}>
      <div className="stars">
        <button type="button" className="zero" aria-label="0 Sterne" aria-pressed={draft === 0} disabled={disabled} onClick={() => choose(0)}>
          0
        </button>
        {[1, 2, 3, 4, 5].map((stars) => (
          <button
            key={stars}
            type="button"
            className={draft !== null && stars <= draft ? 'on' : ''}
            aria-label={stars === 1 ? '1 Stern' : `${stars} Sterne`}
            aria-pressed={draft === stars}
            disabled={disabled}
            onClick={() => choose(stars)}
          >
            <Icon name="star" filled={draft !== null && stars <= draft} />
          </button>
        ))}
        <span className="stars-value">{draft === null ? 'nicht bewertet' : `${draft} von 5`}</span>
      </div>
    </Field>
  );
}

export function SavedCounter({ label, disabled = false, ...rest }: SavedProps<number>) {
  const { draft, commit, status, message } = useSavedField(rest);
  return (
    <Field label={label} status={status} error={message}>
      <div className="counter">
        <button type="button" aria-label={`${label} verringern`} disabled={disabled || draft === 0} onClick={() => void commit(draft - 1)}>
          <Icon name="minus" />
        </button>
        <output>{draft}</output>
        <button type="button" aria-label={`${label} erhöhen`} disabled={disabled} onClick={() => void commit(draft + 1)}>
          <Icon name="plus" />
        </button>
      </div>
    </Field>
  );
}

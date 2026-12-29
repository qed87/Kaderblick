import { useState } from 'react';
import { session, write } from '../../api/client.ts';
import { save, useBackendVersion, useTrainer } from '../../api/queries.ts';
import type { Settings } from '../../api/types.ts';
import { THEMES } from '../../lib/labels.ts';
import { messageFor } from '../../lib/messages.ts';
import { durationCheck } from '../../lib/validation.ts';
import { SavedChoice, SavedText } from '../../ui/fields.tsx';

declare const __APP_VERSION__: string;

const change = (field: keyof Settings, value: unknown) => save('PATCH', '/me/settings', { field, value });

export function SettingsView({ settings }: { settings: Settings }) {
  const trainer = useTrainer();
  const backend = useBackendVersion();
  const [error, setError] = useState<string | null>(null);

  const logOut = async () => {
    setError(null);
    try {
      await write('DELETE', '/session');
      session.set('ended');
    } catch (caught) {
      setError(messageFor(caught));
    }
  };

  return (
    <div className="narrow">
      <h1>Einstellungen</h1>
      <section className="panel">
        <h2>Angemeldet als</h2>
        <p className="trainer">
          <strong>{trainer.data?.name}</strong>
          <span>{trainer.data?.email}</span>
        </p>
        <button type="button" className="button" onClick={logOut}>
          Abmelden
        </button>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </section>
      <section className="panel">
        <h2>Deine Vorgaben</h2>
        <SavedText
          label="Trainingszeit in Minuten"
          inputMode="numeric"
          value={settings.trainingDuration}
          fromInput={Number}
          check={durationCheck}
          save={(value) => change('trainingDuration', value)}
          hint="Vorbelegung der Dauer, wenn du ein Training anlegst."
        />
        <SavedChoice label="Darstellung" labels={THEMES} value={settings.theme} save={(value) => change('theme', value)} />
      </section>
      <section className="panel">
        <h2>Info</h2>
        <dl className="facts">
          <dt>Frontend</dt>
          <dd>{__APP_VERSION__}</dd>
          <dt>Backend</dt>
          <dd>{backend.data?.version ?? '–'}</dd>
        </dl>
      </section>
    </div>
  );
}

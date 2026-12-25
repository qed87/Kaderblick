import { type SubmitEvent, useState } from 'react';
import { isApiError, session, write } from '../../api/client.ts';
import { messageFor } from '../../lib/messages.ts';
import { TextInput } from '../../ui/fields.tsx';

/** Anmeldung nur mit dem Zugangsschlüssel (4.1.1). Danach geht es bei der zuletzt geöffneten Ansicht weiter. */
export function Login() {
  const [accessKey, setAccessKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const logIn = async (event: SubmitEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await write('POST', '/session', { accessKey: accessKey.trim() });
      session.set('active');
    } catch (caught) {
      if (isApiError(caught, 'Unauthenticated')) setError('Zugangsschlüssel ungültig');
      else if (isApiError(caught, 'TooManyRequests')) setError('Zu viele Fehlversuche. Bitte in einigen Minuten erneut versuchen.');
      else setError(messageFor(caught));
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <div className="login-brand">
        <h1>Kaderblick</h1>
        <p>Training, Spieltag, Saison: alle Bewertungen deiner Mannschaft an einem Ort.</p>
      </div>
      <form onSubmit={logIn}>
        <TextInput label="Zugangsschlüssel" type="password" value={accessKey} onChange={setAccessKey} error={error} autoFocus />
        <button type="submit" className="button primary" disabled={busy || accessKey.trim() === ''}>
          Anmelden
        </button>
      </form>
    </main>
  );
}

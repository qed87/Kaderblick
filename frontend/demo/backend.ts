import { buildTestApp } from '../../backend/test/helpers/app.ts';
import { InMemoryFileStore } from '../../backend/test/helpers/inMemoryFileStore.ts';
import { InMemoryTeamRepository } from '../../backend/test/helpers/inMemoryTeamRepository.ts';
import { ScenarioTeamEvents } from '../../backend/test/helpers/scenarioTeamEvents.ts';

export const DEMO_KEY = 'demo-zugangsschluessel-kaderblick-2026';
export const SECOND_KEY = 'zweiter-zugangsschluessel-kaderblick-26';

/**
 * Das echte Backend mit Teams und Dateien im Speicher: ohne KurrentDB, und nach dem Beenden ist
 * alles weg. Für die Demo und die Browser-Tests; alle Namen sind erfunden.
 */
export async function startBackend(port: number) {
  const teamEvents = new ScenarioTeamEvents();
  const backend = await buildTestApp({
    config: {
      nodeEnv: 'test',
      trainers: [
        { trainerId: 'max.muster@example.org', name: 'Max Muster', accessKey: DEMO_KEY },
        { trainerId: 'erika.beispiel@example.org', name: 'Erika Beispiel', accessKey: SECOND_KEY },
      ],
    },
    subscribeToTeamEvents: teamEvents.subscribe,
    teamRepository: new InMemoryTeamRepository((teamId, event) => teamEvents.record(teamId, event)),
    fileStore: new InMemoryFileStore(),
  });
  await backend.listen({ port, host: '127.0.0.1' });
  return backend;
}

/** Angemeldeter Zugriff über die API, damit auch die Demodaten alle Regeln des Backends erfüllen. */
export async function apiClient(base: string, accessKey: string) {
  const login = await fetch(`${base}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accessKey }),
  });
  if (!login.ok) throw new Error(`Anmeldung fehlgeschlagen: ${login.status}`);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return async <T>(method: string, path: string, body?: object): Promise<T> => {
    const form = body instanceof FormData;
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: form ? body : JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return (response.status === 204 ? null : await response.json()) as T;
  };
}
export type Api = Awaited<ReturnType<typeof apiClient>>;

export function dataForm(data: object): FormData {
  const form = new FormData();
  form.append('data', JSON.stringify(data));
  return form;
}

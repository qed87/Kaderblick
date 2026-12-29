import { createStore } from '../lib/store.ts';

/**
 * Fehler einer Anfrage. `type` ist der Fehlername des Backends (6.1.5) oder `Network`, wenn es nicht
 * erreichbar ist. Anders als im Backend eine Exception: TanStack Query erwartet abgelehnte Promises.
 */
export class ApiError extends Error {
  readonly type: string;
  readonly status: number;
  readonly currentValue: unknown;
  readonly fields: readonly string[];

  constructor(type: string, status: number, currentValue?: unknown, fields: readonly string[] = []) {
    super(type);
    this.type = type;
    this.status = status;
    this.currentValue = currentValue;
    this.fields = fields;
  }
}

export function isApiError(error: unknown, ...types: string[]): error is ApiError {
  return error instanceof ApiError && (types.length === 0 || types.includes(error.type));
}

/** Ob die letzte Anfrage das Backend erreicht hat; sonst zeigt die App einen Hinweis. */
export const connection = createStore<'ok' | 'offline' | 'starting'>('ok');

/** Wird aufgerufen, wenn eine Anfrage außer der Anmeldung mit `401` endet. */
export const session = createStore<'active' | 'ended'>('active');

/** Letzter Stand je Ansicht mit seinem `ETag`, nur im Speicher (6.1.4). */
const known = new Map<string, { etag: string; data: unknown }>();

export function forgetResponses(): void {
  known.clear();
}

type Problem = { type?: string; currentValue?: unknown; errors?: { field?: string }[] };

async function toError(response: Response): Promise<ApiError> {
  const problem = (await response.json().catch(() => ({}))) as Problem;
  const fields = (problem.errors ?? []).flatMap(({ field }) => (field === undefined ? [] : [field]));
  return new ApiError(problem.type ?? 'InternalError', response.status, problem.currentValue, fields);
}

async function send(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    connection.set('offline');
    throw new ApiError('Network', 0);
  }
  // 502 und 504 meldet der Reverse Proxy, wenn das Backend nicht läuft.
  connection.set(response.status === 503 ? 'starting' : response.status === 502 || response.status === 504 ? 'offline' : 'ok');
  if (response.ok || response.status === 304) return response;
  if (response.status === 401 && path !== '/session') session.set('ended');
  throw await toError(response);
}

/** Liest eine Ansicht. Ist sie unverändert (`304`), kommt dasselbe Objekt wie zuvor zurück. */
export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const last = known.get(path);
  const response = await send(path, {
    ...(signal ? { signal } : {}),
    headers: last ? { 'if-none-match': last.etag } : {},
  });
  if (response.status === 304 && last) return last.data as T;
  const data = (await response.json()) as T;
  const etag = response.headers.get('etag');
  if (etag) known.set(path, { etag, data });
  return data;
}

export type Written<T> = { data: T; pending: boolean };

/** Schreibende Anfrage; `pending` heißt, dass die Read-Models die Änderung noch nicht zeigen (7.1). */
export async function write<T = null>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
): Promise<Written<T>> {
  const init: RequestInit =
    body === undefined
      ? { method }
      : body instanceof FormData
        ? { method, body }
        : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } };
  const response = await send(path, init);
  const data = (response.status === 204 ? null : await response.json()) as T;
  return { data, pending: response.headers.get('x-projection-pending') === 'true' };
}

/** Lädt eine Datei; der Name kommt aus `Content-Disposition`. */
export async function download(path: string): Promise<{ blob: Blob; filename: string }> {
  const response = await send(path, {});
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('content-disposition') ?? '')?.[1];
  return { blob: await response.blob(), filename: encoded ? decodeURIComponent(encoded) : 'Bewertungen.csv' };
}

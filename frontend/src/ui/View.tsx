import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { isApiError } from '../api/client.ts';
import { messageFor } from '../lib/messages.ts';

/** Zeigt geladene Daten; vorher einen Platzhalter, ohne Daten den Fehler mit „Erneut versuchen“. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error && !isApiError(query.error, 'TeamDeleted', 'TeamNotFound')) {
    return (
      <div className="empty" role="alert">
        <p>{messageFor(query.error)}</p>
        <button type="button" className="button" onClick={() => void query.refetch()}>
          Erneut versuchen
        </button>
      </div>
    );
  }
  return (
    <div className="loading" role="status">
      Lädt …
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

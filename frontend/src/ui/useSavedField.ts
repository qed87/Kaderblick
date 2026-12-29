import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { isApiError } from '../api/client.ts';
import { messageFor } from '../lib/messages.ts';
import { toast } from './toast.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

type Options<T> = {
  /** Aktueller Wert aus der zuletzt geladenen Ansicht. */
  value: T;
  save: (value: T, previous: T) => Promise<unknown>;
  /** Textfelder behalten eine nicht gespeicherte Eingabe; eine Auswahl springt zurück. */
  keepDraft?: boolean;
  /** Wandelt `currentValue` eines Konflikts in den Wert des Feldes um, falls beide sich unterscheiden. */
  fromServer?: (currentValue: unknown) => T;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * „Speichern je Feld“ und „Bearbeitungskonflikt“ (Abschnitt 3): Ein Feld speichert sich selbst und
 * schickt den Wert mit, den der Trainer zuletzt gesehen hat. Solange er tippt oder gespeichert wird,
 * überschreibt das Polling das Feld nicht (7.2), und auch `previous` bleibt der gesehene Wert.
 * Schnelle Änderungen hintereinander laufen nacheinander; gespeichert wird jeweils nur die neueste.
 */
export function useSavedField<T>({ value, save, keepDraft = false, fromServer = (current) => current as T }: Options<T>) {
  const [draft, setDraft] = useState(value);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const seen = useRef(value);
  const editing = useRef(false);
  const next = useRef<{ value: T } | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loaded = JSON.stringify(value);
  const takeOver = useEffectEvent(() => {
    if (editing.current) return;
    seen.current = value;
    setDraft(value);
  });
  useEffect(() => {
    takeOver();
  }, [loaded]);

  const drain = async (): Promise<boolean> => {
    while (next.current) {
      const target = next.current.value;
      next.current = null;
      if (same(target, seen.current)) continue;
      setStatus('saving');
      setMessage(null);
      try {
        await save(target, seen.current);
        seen.current = target;
        setStatus('saved');
      } catch (error) {
        next.current = null;
        const conflict = isApiError(error, 'EditConflict');
        if (conflict) seen.current = fromServer(error.currentValue);
        if (conflict || !keepDraft) {
          editing.current = false;
          setDraft(seen.current);
        }
        setStatus('error');
        setMessage(messageFor(error));
        // Der Dialog ist schon zu: Der Fehler darf nicht verloren gehen.
        if (!mounted.current) toast(`Nicht gespeichert: ${messageFor(error)}`, 'error');
        return false;
      }
    }
    editing.current = false;
    return true;
  };

  /** Merkt eine Eingabe, die noch nicht gespeichert werden soll (Tippen im Textfeld). */
  const edit = useCallback((changed: T) => {
    editing.current = true;
    setDraft(changed);
    setMessage(null);
    setStatus('idle');
  }, []);

  /** Speichert; liefert `false`, wenn das fehlschlug. */
  const commit = (changed: T): Promise<boolean> => {
    editing.current = true;
    setDraft(changed);
    next.current = { value: changed };
    running.current ??= drain().finally(() => {
      running.current = null;
    });
    return running.current;
  };

  return { draft, edit, commit, status, message };
}

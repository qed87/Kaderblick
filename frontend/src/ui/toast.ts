import { createStore } from '../lib/store.ts';

export type Toast = { id: number; text: string; kind: 'info' | 'error' };
export const toasts = createStore<readonly Toast[]>([]);
const VISIBLE_MS = 6_000;
let lastId = 0;

/** Kurze Meldung über der Ansicht, z. B. wenn ein anderer Trainer das Team gelöscht hat. */
export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const id = ++lastId;
  toasts.set([...toasts.get().filter((shown) => shown.text !== text), { id, text, kind }]);
  setTimeout(() => {
    toasts.set(toasts.get().filter((shown) => shown.id !== id));
  }, VISIBLE_MS);
}

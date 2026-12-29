import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/client.ts';
import { toasts } from '../src/ui/toast.ts';
import { useSavedField } from '../src/ui/useSavedField.ts';

type Save = (value: string, previous: string) => Promise<unknown>;

function field(save: Save, keepDraft = false) {
  return renderHook(({ value }) => useSavedField({ value, save, keepDraft }), { initialProps: { value: 'alt' } });
}

beforeEach(() => toasts.set([]));

it('schickt den Wert mit, den der Trainer zuletzt gesehen hat', async () => {
  const save = vi.fn<Save>().mockResolvedValue(null);
  const { result } = field(save);
  await act(() => result.current.commit('neu'));
  await act(() => result.current.commit('neuer'));
  expect(save.mock.calls).toEqual([['neu', 'alt'], ['neuer', 'neu']]);
  expect(result.current.status).toBe('saved');
});

it('schickt nichts, wenn sich der Wert nicht geändert hat', async () => {
  const save = vi.fn<Save>().mockResolvedValue(null);
  const { result } = field(save);
  await act(() => result.current.commit('alt'));
  expect(save).not.toHaveBeenCalled();
});

it('übernimmt Änderungen anderer Trainer, aber nicht in ein Feld, in dem gerade getippt wird', async () => {
  const save = vi.fn<Save>().mockResolvedValue(null);
  const { result, rerender } = field(save);
  rerender({ value: 'von Erika' });
  expect(result.current.draft).toBe('von Erika');

  act(() => result.current.edit('halb getip'));
  rerender({ value: 'noch einmal Erika' });
  expect(result.current.draft).toBe('halb getip');

  // `previous` bleibt der gesehene Wert: Nur so erkennt das Backend den Konflikt.
  await act(() => result.current.commit('getippt'));
  expect(save).toHaveBeenCalledWith('getippt', 'von Erika');
});

it('zeigt nach einem Bearbeitungskonflikt den aktuellen Wert; die Eingabe lässt sich wiederholen', async () => {
  const save = vi.fn<Save>().mockRejectedValueOnce(new ApiError('EditConflict', 409, 'von Erika')).mockResolvedValue(null);
  const { result } = field(save, true);
  await act(() => result.current.commit('neu'));
  expect(result.current.draft).toBe('von Erika');
  expect(result.current.message).toContain('von einem anderen Trainer geändert');

  await act(() => result.current.commit('neu'));
  expect(save).toHaveBeenLastCalledWith('neu', 'von Erika');
});

it('behält bei anderen Fehlern den Text, setzt eine Auswahl aber zurück', async () => {
  const save = vi.fn<Save>().mockRejectedValue(new ApiError('Network', 0));
  const text = field(save, true).result;
  await act(async () => expect(await text.current.commit('langer Kommentar')).toBe(false));
  expect(text.current.draft).toBe('langer Kommentar');

  const choice = field(save).result;
  await act(() => choice.current.commit('neu'));
  expect(choice.current.draft).toBe('alt');
});

it('speichert schnelle Änderungen nacheinander und nur die neueste', async () => {
  const pending: (() => void)[] = [];
  const save = vi.fn<Save>(() => new Promise((resolve) => pending.push(() => resolve(null))));
  const { result } = field(save);
  await act(async () => {
    const saved = result.current.commit('1');
    void result.current.commit('2');
    void result.current.commit('3');
    pending.shift()?.();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending.shift()?.();
    await saved;
  });
  expect(save.mock.calls).toEqual([['1', 'alt'], ['3', '1']]);
});

it('meldet einen Fehler auch, wenn der Dialog schon geschlossen ist', async () => {
  let fail = () => {};
  const save: Save = () => new Promise((_resolve, reject) => (fail = () => reject(new ApiError('Network', 0))));
  const { result, unmount } = field(save, true);
  const saved = result.current.commit('neu');
  unmount();
  fail();
  await saved;
  expect(toasts.get().map(({ kind }) => kind)).toEqual(['error']);
});

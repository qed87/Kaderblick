/** Adressteil der beiden Unterreiter. */
export type Kind = 'spieltage' | 'trainings';

const STORAGE_KEY = 'kaderblick.termine';

/** Der zuletzt gewählte Unterreiter (4.3). Ohne Browserspeicher beginnt es bei den Spieltagen. */
export function rememberedKind(): Kind {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'trainings' ? 'trainings' : 'spieltage';
  } catch {
    return 'spieltage';
  }
}

export function rememberKind(kind: Kind): void {
  try {
    localStorage.setItem(STORAGE_KEY, kind);
  } catch {
    // Privater Modus: Dann merkt sich die App den Unterreiter eben nicht.
  }
}

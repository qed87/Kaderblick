import { isApiError } from '../api/client.ts';

/** Meldungen zu den Fehlern des Backends (Fehlertabellen in Abschnitt 4). */
const MESSAGES: Record<string, string> = {
  Network: 'Keine Verbindung zum Backend. Bitte erneut versuchen.',
  Unauthenticated: 'Die Sitzung ist abgelaufen. Bitte neu anmelden.',
  EditConflict: 'Dieser Wert wurde inzwischen von einem anderen Trainer geändert.',
  ConcurrencyConflict: 'Ein anderer Trainer hat gerade etwas geändert. Bitte erneut versuchen.',
  TeamDeleted: 'Das bisherige Team wurde gelöscht.',
  TeamNotFound: 'Das Team wurde gelöscht.',
  DuplicateTeam: 'Ein Team mit diesem Namen und dieser Saison existiert bereits.',
  LastTeam: 'Das letzte Team kann nicht gelöscht werden. Lege zuerst ein weiteres Team an.',
  InvalidName: 'Der Name ist ungültig.',
  InvalidSeason: 'Die Saison ist ungültig, z. B. 2026_27.',
  PlayerAlreadyInSquad: 'Der Spieler ist bereits im Kader.',
  PlayerNotInSquad: 'Der Spieler wurde inzwischen aus dem Kader entfernt.',
  PlayerNotFound: 'Der Spieler wurde inzwischen gelöscht.',
  PlayerInactive: 'Der Spieler ist inaktiv und kann nicht bewertet werden.',
  ProfileUnreadable: 'Das Profil ist beschädigt und muss vollständig neu eingegeben werden.',
  AppointmentNotFound: 'Dieser Termin wurde inzwischen gelöscht.',
  NotParticipating: 'Leistungswerte können erst nach Einsatz bzw. Anwesenheit erfasst werden.',
  ValidationError: 'Der Wert ist ungültig.',
  InvalidValue: 'Der Wert ist ungültig.',
  PayloadTooLarge: 'Das Bild muss ein JPEG-Bild bis 5 MB sein.',
  UnsupportedMediaType: 'Das Bild muss ein JPEG-Bild bis 5 MB sein.',
};

export function messageFor(error: unknown): string {
  return (isApiError(error) && MESSAGES[error.type]) || 'Das hat nicht geklappt. Bitte erneut versuchen.';
}

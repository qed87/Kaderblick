import type { FastifyReply, FastifyRequest } from 'fastify';
import { INTERNAL_ERROR, type ProblemDetails, sendProblem } from '../plugins/errorHandler.ts';
import type { GlobalPosition } from '../projections/projection.ts';
import type { ImageError } from '../repositories/jpeg.ts';
import type { Revision } from '../repositories/teamRepository.ts';
import type { PlayerServiceError } from '../services/playerService.ts';
import type { TeamServiceError } from '../services/teamService.ts';
import type { TeamWritten } from '../services/teamWrites.ts';

/** Die Revision eines Teams als `ETag`, in Anführungszeichen (6.1.4). */
export function revisionTag(revision: Revision): string {
  return `"${revision}"`;
}

/**
 * Die zuletzt verarbeitete Position aller Team-Events als `ETag` der Team-Liste (6.1.4); `"0"`,
 * solange es noch keine Events gibt.
 */
export function positionTag(position: GlobalPosition | undefined): string {
  return position ? `"${position.commit}-${position.prepare}"` : '"0"';
}

/** `If-None-Match` mit einer Liste von Tags, auch schwachen (`W/"42"`), oder `*`. */
function matches(ifNoneMatch: string | undefined, tag: string): boolean {
  if (ifNoneMatch === undefined) return false;
  return ifNoneMatch
    .split(',')
    .map((candidate) => candidate.trim().replace(/^W\//, ''))
    .some((candidate) => candidate === '*' || candidate === tag);
}

/**
 * Für lesende Endpunkte (6.1.4, 7.2): setzt den Stand der Read-Models als `ETag` (`revisionTag`
 * bzw. `positionTag`). Kennt das Frontend diesen Stand schon (`If-None-Match`), antwortet die
 * Funktion mit `304` ohne Body und liefert `true`; die Route sendet dann nichts mehr.
 */
export function replyNotModified(request: FastifyRequest, reply: FastifyReply, tag: string): boolean {
  reply.header('etag', tag);
  if (!matches(request.headers['if-none-match'], tag)) return false;
  void reply.code(304).send();
  return true;
}

/**
 * Für schreibende Team-Endpunkte (6.1.4, 7.1): setzt die neue Revision als `ETag` und kennzeichnet
 * mit `X-Projection-Pending`, wenn die Read-Models sie noch nicht verarbeitet haben.
 */
export function setWritten(reply: FastifyReply, written: TeamWritten): void {
  reply.header('etag', revisionTag(written.revision));
  if (written.projectionPending) reply.header('x-projection-pending', 'true');
}

function problem(type: string, status: number, title: string, detail: string): ProblemDetails {
  return { type, status, title, detail };
}

/** Fehler eines Team-Vorgangs, auch ein ungültiges Bild, das die Route vor dem Service erkennt. */
export type TeamProblemSource = TeamServiceError | ImageError | PlayerServiceError;

/** Fachliche Fehler und Fehler des Repositorys als Problem Details (5.3.9). Ohne personenbezogene Daten. */
export function teamProblem(error: TeamProblemSource): ProblemDetails | undefined {
  switch (error.type) {
    case 'TeamDeleted':
      return problem('TeamDeleted', 404, 'Das Team wurde gelöscht.', 'Das Team wurde gelöscht.');
    case 'TeamNotFound':
    case 'StreamDeleted':
      return problem('TeamNotFound', 404, 'Das Team existiert nicht.', `Team ${error.teamId} existiert nicht.`);
    case 'CrestNotFound':
      return problem('CrestNotFound', 404, 'Das Team hat kein Wappen.', 'Für das Team ist kein Wappen gespeichert.');
    case 'NotJpeg':
      return problem('UnsupportedMediaType', 415, 'Das Bild ist kein JPEG.', 'Das Bild muss ein JPEG-Bild sein.');
    case 'ImageTooLarge':
      return problem('PayloadTooLarge', 413, 'Das Bild ist zu groß.', 'Das Bild darf höchstens 5 MB groß sein.');
    case 'InvalidName':
      return problem('InvalidName', 422, 'Der Name ist ungültig.', 'Der Name darf nicht leer sein.');
    case 'InvalidSeason':
      return problem('InvalidSeason', 422, 'Die Saison ist ungültig.', 'Die Saison hat das Format JJJJ_JJ mit dem Folgejahr.');
    case 'PlayerAlreadyInSquad':
      return problem('PlayerAlreadyInSquad', 409, 'Der Spieler ist bereits im Kader.', `Spieler ${error.playerId} ist bereits im Kader.`);
    case 'PlayerNotFound':
      return problem('PlayerNotFound', 404, 'Der Spieler existiert nicht.', `Spieler ${error.playerId} existiert nicht.`);
    case 'PhotoNotFound':
      return problem('PhotoNotFound', 404, 'Der Spieler hat kein Foto.', `Für Spieler ${error.playerId} ist kein Foto gespeichert.`);
    case 'ProfileUnreadable':
      return problem(
        'ProfileUnreadable',
        409,
        'Das Profil ist beschädigt.',
        `Das Profil von Spieler ${error.playerId} muss vollständig neu eingegeben werden.`,
      );
    case 'PlayerNotInSquad':
      return problem('PlayerNotInSquad', 404, 'Der Spieler ist nicht im Kader.', `Spieler ${error.playerId} ist nicht im Kader.`);
    case 'PlayerInactive':
      return problem('PlayerInactive', 422, 'Der Spieler ist inaktiv.', `Spieler ${error.playerId} ist inaktiv.`);
    case 'IdAlreadyUsed':
      return problem('IdAlreadyUsed', 409, 'Die Termin-ID ist bereits vergeben.', `Termin ${error.appointmentId} besteht bereits.`);
    case 'AppointmentNotFound':
      return problem('AppointmentNotFound', 404, 'Der Termin existiert nicht.', `Termin ${error.appointmentId} existiert nicht.`);
    case 'NotParticipating':
      return problem(
        'NotParticipating',
        422,
        'Der Spieler hat nicht teilgenommen.',
        `Spieler ${error.playerId} hat an Termin ${error.appointmentId} nicht teilgenommen.`,
      );
    case 'InvalidValue':
      return problem('InvalidValue', 422, 'Der Wert ist ungültig.', `Der Wert für ${error.field} ist nicht erlaubt.`);
    case 'CardAlreadyShown':
      return problem('CardAlreadyShown', 422, 'Die Karte wurde bereits gezeigt.', `Karte ${error.card} wurde bereits gezeigt.`);
    case 'CardNotShown':
      return problem('CardNotShown', 422, 'Die Karte wurde nicht gezeigt.', `Karte ${error.card} wurde nicht gezeigt.`);
    case 'EditConflict':
      return {
        ...problem(
          'EditConflict',
          409,
          'Der Wert wurde inzwischen geändert.',
          `Feld ${error.field} wurde von einem anderen Trainer geändert.`,
        ),
        currentValue: error.currentValue,
      };
    case 'DuplicateTeam':
      return problem(
        'DuplicateTeam',
        409,
        'Das Team existiert bereits.',
        'Ein Team mit diesem Namen und dieser Saison existiert bereits.',
      );
    case 'LastTeam':
      return problem(
        'LastTeam',
        422,
        'Das letzte Team kann nicht gelöscht werden.',
        'Das letzte Team kann nicht gelöscht werden. Lege zuerst ein weiteres Team an.',
      );
    case 'ConcurrencyConflict':
      return problem(
        'ConcurrencyConflict',
        409,
        'Das Team wurde gleichzeitig geändert.',
        'Das Team wurde gleichzeitig von einem anderen Trainer geändert. Bitte erneut versuchen.',
      );
    case 'InvalidEvent':
    case 'EventStoreError':
    case 'FileStoreError':
    case 'InvalidProfile':
      return undefined;
  }
}

/**
 * Sendet den Fehler eines Team-Vorgangs. Fehler des Event Stores und der Dateiablage sind nicht
 * fachlich: Sie werden protokolliert und ohne Details als `500` gemeldet.
 */
export function sendTeamError(request: FastifyRequest, reply: FastifyReply, error: TeamProblemSource): FastifyReply {
  const known = teamProblem(error);
  if (known) return sendProblem(reply, known);
  request.log.error({ error }, 'Fehler beim Zugriff auf Event Store oder Dateiablage');
  return sendProblem(reply, { ...INTERNAL_ERROR, status: 500, detail: 'Die Anfrage konnte nicht verarbeitet werden.' });
}

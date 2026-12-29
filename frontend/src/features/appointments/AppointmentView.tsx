import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { isApiError } from '../../api/client.ts';
import { save, useMatch, useTraining } from '../../api/queries.ts';
import type { Attendance, MatchRating, Participation, TrainingRating } from '../../api/types.ts';
import { formatDay, formatGrade } from '../../lib/format.ts';
import { ATTENDANCES, CARDS, PARTICIPATIONS } from '../../lib/labels.ts';
import { messageFor } from '../../lib/messages.ts';
import { groupSquad } from '../../lib/squad.ts';
import { Choice } from '../../ui/fields.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { toast } from '../../ui/toast.ts';
import { useSavedField } from '../../ui/useSavedField.ts';
import { Loaded } from '../../ui/View.tsx';
import { PlayerIdentity } from '../squad/PlayerRow.tsx';
import type { Kind } from './kind.ts';
import { EditMatchDialog } from './MatchDialogs.tsx';
import { isMatchRating, isRecorded, RatingDialog, useLossWarning } from './RatingDialog.tsx';
import { matchFacts, matchTitle, Result, trainingFacts, trainingTitle } from './summary.tsx';
import { EditTrainingDialog } from './TrainingDialogs.tsx';

type Rating = MatchRating | TrainingRating;

/** Kurzform für die Zeile; der volle Name steht als Titel und für Screenreader daran. */
const SHORT_PARTICIPATIONS: Record<Participation, string> = { starting: 'Start', substitute: 'Einw.', absent: 'Fehlt' };
const SHORT_ATTENDANCES: Record<Attendance, string> = { present: 'Da', late: 'Spät', excused: 'Entsch.', unexcused: 'Unent.' };

/** Einsatz bzw. Anwesenheit direkt in der Zeile. */
function QuickStatus({ path, rating }: { path: string; rating: Rating }) {
  const loss = useLossWarning();
  const match = isMatchRating(rating);
  const field = match ? 'participation' : 'attendance';
  const saved = useSavedField<Participation | Attendance | null>({
    value: match ? rating.participation : rating.attendance,
    save: (value, previous) => save('PATCH', `${path}/ratings/${rating.playerId}`, { field, value, previous }),
  });
  const labels: Record<string, string> = match ? SHORT_PARTICIPATIONS : SHORT_ATTENDANCES;
  const names: Record<string, string> = match ? PARTICIPATIONS : ATTENDANCES;
  return (
    <div className="quick-status">
      <Choice
        name={`${match ? 'Einsatz' : 'Anwesenheit'} von ${rating.firstName} ${rating.lastName}: ${saved.draft === null ? 'nicht erfasst' : names[saved.draft] ?? ''}`}
        labels={labels}
        titles={names}
        value={saved.draft}
        disabled={!rating.active}
        onChange={(value) => {
          const next = value;
          void loss.before(rating, next).then((go) => (go ? saved.commit(next) : false));
        }}
      />
      {saved.message && (
        <p className="field-error" role="alert">
          {saved.message}
        </p>
      )}
      {loss.dialog}
    </div>
  );
}

function RatingRow({ path, rating, onOpen }: { path: string; rating: Rating; onOpen: () => void }) {
  return (
    <li className="rating-row">
      <button type="button" className="row" onClick={onOpen}>
        <PlayerIdentity player={rating}>
          {!isRecorded(rating) && 'nicht erfasst'}
          {isMatchRating(rating) && rating.goals > 0 && <span>{rating.goals === 1 ? '1 Tor' : `${rating.goals} Tore`}</span>}
          {isMatchRating(rating) &&
            rating.cards.map((card) => <span key={card} className={`card-mark ${card}`} role="img" aria-label={`Karte ${CARDS[card]}`} />)}
          {rating.hasComment && (
            <span className="note-mark" title="Mit Kommentar">
              <Icon name="note" />
            </span>
          )}
        </PlayerIdentity>
        <span className="grade" aria-label={`Note ${rating.grade === null ? 'nicht erfasst' : formatGrade(rating.grade)}`}>
          {formatGrade(rating.grade)}
        </span>
      </button>
      <QuickStatus path={path} rating={rating} />
    </li>
  );
}

type AppointmentViewProps = {
  path: string;
  kind: Kind;
  ratings: readonly Rating[];
  notes: string | null;
  head: ReactNode;
  markAll: { label: string; action: string };
  renderEdit: (onClose: () => void, onDeleted: () => void) => ReactNode;
};

/** Bewertungsansicht eines Termins (4.3.3). */
function AppointmentView({ path, kind, ratings, notes, head, markAll, renderEdit }: AppointmentViewProps) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const groups = groupSquad<Rating>(ratings);
  const ordered = groups.flatMap((group) => group.players);
  const index = ordered.findIndex(({ playerId }) => playerId === params.get('spieler'));
  const current = ordered[index];
  const open = (rating: Rating | undefined) => setParams(rating ? { spieler: rating.playerId } : {}, { replace: true });
  const unrecorded = ordered.filter((rating) => rating.active && !isRecorded(rating)).length;

  const mark = async () => {
    setBusy(true);
    try {
      await save('POST', `${path}/${markAll.action}`);
    } catch (error) {
      toast(messageFor(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Link to={`/termine/${kind}`} className="back-link">
        <Icon name="back" />
        {kind === 'spieltage' ? 'Spieltage' : 'Trainings'}
      </Link>
      <section className="appointment-head">
        {head}
        {notes && <p className="notes">{notes}</p>}
        <div className="actions">
          <button type="button" className="button primary" disabled={busy || unrecorded === 0} onClick={mark}>
            {markAll.label}
          </button>
          <button type="button" className="button" onClick={() => setEditing(true)}>
            Bearbeiten
          </button>
        </div>
      </section>

      {ordered.length === 0 && (
        <div className="empty">
          <p>
            Der Kader ist noch leer. <Link to="/kader">Spieler hinzufügen</Link>
          </p>
        </div>
      )}
      <div className="squad-groups">
        {groups.map((group) => (
          <section key={group.key} className={group.key === 'inactive' ? 'group inactive' : 'group'}>
            <h2>
              {group.title} <span className="count">{group.players.length}</span>
            </h2>
            <ul className="rows">
              {group.players.map((rating) => (
                <RatingRow key={rating.playerId} path={path} rating={rating} onOpen={() => open(rating)} />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {editing && renderEdit(() => setEditing(false), () => void navigate(`/termine/${kind}`))}
      {current && (
        <RatingDialog
          key={current.playerId}
          path={path}
          rating={current}
          position={`${index + 1} von ${ordered.length}`}
          onPrevious={index > 0 ? () => open(ordered[index - 1]) : undefined}
          onNext={index < ordered.length - 1 ? () => open(ordered[index + 1]) : undefined}
          onClose={() => open(undefined)}
        />
      )}
    </>
  );
}

/** Ein anderer Trainer hat den Termin gelöscht: zurück zur Liste. */
function useLeaveIfDeleted(error: unknown, kind: Kind): void {
  const navigate = useNavigate();
  // Eine unsinnige Adresse (keine UUID) ist wie ein unbekannter Termin.
  const gone = isApiError(error, 'AppointmentNotFound', 'ValidationError');
  useEffect(() => {
    if (!gone) return;
    toast('Dieser Termin wurde inzwischen gelöscht.');
    void navigate(`/termine/${kind}`, { replace: true });
  }, [gone, kind, navigate]);
}

export function MatchView({ teamId }: { teamId: number }) {
  const { id = '' } = useParams();
  const query = useMatch(teamId, id);
  useLeaveIfDeleted(query.error, 'spieltage');
  const path = `/teams/${teamId}/matches/${id}`;
  return (
    <Loaded query={query}>
      {(match) => (
        <AppointmentView
          path={path}
          kind="spieltage"
          ratings={match.ratings}
          notes={match.notes}
          markAll={{ label: 'Alle Startelf', action: 'mark-all-starting' }}
          head={
            <>
              <p className="date">{formatDay(match.date)}</p>
              <div className="title-line">
                <h1>{matchTitle(match)}</h1>
                <Result match={match} />
              </div>
              <p className="sub">{matchFacts(match)}</p>
            </>
          }
          renderEdit={(onClose, onDeleted) => <EditMatchDialog path={path} match={match} onClose={onClose} onDeleted={onDeleted} />}
        />
      )}
    </Loaded>
  );
}

export function TrainingView({ teamId }: { teamId: number }) {
  const { id = '' } = useParams();
  const query = useTraining(teamId, id);
  useLeaveIfDeleted(query.error, 'trainings');
  const path = `/teams/${teamId}/trainings/${id}`;
  return (
    <Loaded query={query}>
      {(training) => (
        <AppointmentView
          path={path}
          kind="trainings"
          ratings={training.ratings}
          notes={training.notes}
          markAll={{ label: 'Alle anwesend', action: 'mark-all-present' }}
          head={
            <>
              <p className="date">{formatDay(training.date)}</p>
              <h1>{trainingTitle(training)}</h1>
              <p className="sub">{trainingFacts(training)}</p>
            </>
          }
          renderEdit={(onClose, onDeleted) => <EditTrainingDialog path={path} training={training} onClose={onClose} onDeleted={onDeleted} />}
        />
      )}
    </Loaded>
  );
}

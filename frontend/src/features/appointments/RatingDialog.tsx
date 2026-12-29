import { type ReactNode, useRef, useState } from 'react';
import { save } from '../../api/queries.ts';
import type { Attendance, MatchRating, MatchRatingChange, Participation, TrainingRating, TrainingRatingChange } from '../../api/types.ts';
import { fullName } from '../../lib/format.ts';
import { ATTENDANCES, ATTRIBUTES, CARDS, keysOf, PARTICIPATIONS } from '../../lib/labels.ts';
import { text, toText } from '../../lib/validation.ts';
import { Confirm } from '../../ui/Confirm.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { type FieldHandle, SavedChoice, SavedCounter, SavedGrade, SavedStars, SavedSwitch, SavedText } from '../../ui/fields.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { PlayerPhoto } from '../../ui/images.tsx';

type Rating = MatchRating | TrainingRating;
type RatingField = (MatchRatingChange | TrainingRatingChange)['field'];

export const isMatchRating = (rating: Rating): rating is MatchRating => 'participation' in rating;

const commentCheck = text('Kommentar', 2000);

/** Ob Leistungswerte erfasst sind, die mit „Nicht dabei“ usw. verfallen würden. */
export function hasPerformance(rating: Rating): boolean {
  const counted = isMatchRating(rating) && (rating.goals > 0 || rating.assists > 0 || rating.saves > 0 || rating.cards.length > 0);
  return counted || rating.grade !== null || rating.fairness !== null || Object.keys(rating.attributes).length > 0;
}

export function isRecorded(rating: Rating): boolean {
  return (isMatchRating(rating) ? rating.participation : rating.attendance) !== null;
}

const PLAYING: readonly (Participation | Attendance | null)[] = ['starting', 'substitute', 'present', 'late'];

/** Rückfrage, bevor Leistungswerte verfallen (4.3.3). */
export function useLossWarning() {
  const [question, setQuestion] = useState<{ answer: (go: boolean) => void } | null>(null);
  const before = (rating: Rating, value: Participation | Attendance | null): Promise<boolean> => {
    if (PLAYING.includes(value) || !hasPerformance(rating)) return Promise.resolve(true);
    return new Promise((resolve) => {
      setQuestion({
        answer: (go) => {
          setQuestion(null);
          resolve(go);
        },
      });
    });
  };
  const dialog = question && (
    <Confirm title="Leistungswerte verwerfen?" action="Verwerfen" onClose={() => question.answer(false)} onConfirm={async () => question.answer(true)}>
      <p>Für diesen Spieler sind schon Leistungswerte erfasst. Sie verfallen mit dieser Auswahl.</p>
    </Confirm>
  );
  return { before, dialog };
}

type RatingDialogProps = {
  /** Pfad des Termins; darunter liegen die Bewertungen. */
  path: string;
  rating: Rating;
  position: string;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  onClose: () => void;
};

export function RatingDialog({ path, rating, position, onPrevious, onNext, onClose }: RatingDialogProps) {
  const comment = useRef<FieldHandle>(null);
  const [resetting, setResetting] = useState(false);
  const loss = useLossWarning();
  const ratingPath = `${path}/ratings/${rating.playerId}`;
  const change = (field: RatingField) => (value: unknown, previous: unknown) => save('PATCH', ratingPath, { field, value, previous });
  /** Inaktive Spieler sind nur lesbar; Leistungswerte brauchen erst Einsatz bzw. Anwesenheit. */
  const readOnly = !rating.active;
  const locked = readOnly || !rating.counts;

  const goTo = async (target: () => void) => {
    // Schlägt das Speichern des Kommentars fehl, bleibt der Dialog bei diesem Spieler.
    if ((await comment.current?.flush()) !== false) target();
  };
  const step = (label: string, icon: 'back' | 'next', target?: () => void): ReactNode => (
    <button type="button" className="button" disabled={!target} onClick={() => target && goTo(target)}>
      {icon === 'back' && <Icon name="back" />}
      {label}
      {icon === 'next' && <Icon name="next" />}
    </button>
  );

  return (
    <Dialog
      title={
        <span className="dialog-player">
          <PlayerPhoto player={rating} />
          <span>
            {fullName(rating)}
            <small>{position}</small>
          </span>
        </span>
      }
      onClose={onClose}
      footer={
        <>
          {step('Zurück', 'back', onPrevious)}
          {step('Weiter', 'next', onNext)}
        </>
      }
    >
      {readOnly && <p className="alert">Der Spieler ist inaktiv. Seine Bewertung lässt sich nur ansehen.</p>}
      {isMatchRating(rating) ? (
        <SavedChoice
          label="Einsatz"
          labels={PARTICIPATIONS}
          value={rating.participation}
          disabled={readOnly}
          before={(value) => loss.before(rating, value)}
          save={change('participation')}
        />
      ) : (
        <SavedChoice
          label="Anwesenheit"
          labels={ATTENDANCES}
          value={rating.attendance}
          disabled={readOnly}
          before={(value) => loss.before(rating, value)}
          save={change('attendance')}
        />
      )}
      {locked && !readOnly && (
        <p className="hint">
          {isMatchRating(rating)
            ? 'Leistungswerte lassen sich erfassen, sobald Startelf oder Eingewechselt gewählt ist.'
            : 'Leistungswerte lassen sich erfassen, sobald Anwesend oder Verspätet gewählt ist.'}
        </p>
      )}

      <fieldset className="performance" disabled={locked}>
        <legend className="visually-hidden">Leistungswerte</legend>
        <SavedGrade label="Leistungsnote" half value={rating.grade} disabled={locked} save={change('grade')} />
        <SavedGrade label="Fairness" value={rating.fairness} disabled={locked} save={change('fairness')} />
        {isMatchRating(rating) && (
          <>
            <div className="counters">
              <SavedCounter label="Tore" value={rating.goals} disabled={locked} save={change('goals')} />
              <SavedCounter label="Vorlagen" value={rating.assists} disabled={locked} save={change('assists')} />
              <SavedCounter label="Paraden" value={rating.saves} disabled={locked} save={change('saves')} />
            </div>
            <div className="counters">
              {keysOf(CARDS).map((card) => (
                <SavedSwitch key={card} label={CARDS[card]} value={rating.cards.includes(card)} disabled={locked} save={change(`cards.${card}`)} />
              ))}
            </div>
          </>
        )}
        <div className="attributes">
          {keysOf(ATTRIBUTES).map((attribute) => (
            <SavedStars
              key={attribute}
              label={ATTRIBUTES[attribute]}
              value={rating.attributes[attribute] ?? null}
              disabled={locked}
              save={change(`attributes.${attribute}`)}
            />
          ))}
        </div>
      </fieldset>

      <SavedText
        ref={comment}
        label="Kommentar"
        multiline
        disabled={readOnly}
        value={rating.comment}
        fromInput={toText}
        check={commentCheck}
        save={change('comment')}
      />
      {!readOnly && isRecorded(rating) && (
        <button type="button" className="button danger-quiet" onClick={() => setResetting(true)}>
          Bewertung zurücksetzen
        </button>
      )}

      {loss.dialog}
      {resetting && (
        <Confirm
          title="Bewertung zurücksetzen?"
          action="Zurücksetzen"
          onClose={() => setResetting(false)}
          onConfirm={async () => {
            await save('DELETE', ratingPath);
            setResetting(false);
          }}
        >
          <p>Der Spieler steht danach wieder auf „nicht erfasst“, alle Leistungswerte verfallen. Der Kommentar bleibt.</p>
        </Confirm>
      )}
    </Dialog>
  );
}

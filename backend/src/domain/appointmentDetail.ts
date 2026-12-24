import type { AppointmentDetail, MatchDetail, TrainingDetail } from '../projections/teamReadModel.ts';

// TypeScript grenzt eine Union nicht über ein Feld in einem verschachtelten Objekt ein, daher als Funktionen.

export function isMatchDetail(detail: AppointmentDetail): detail is MatchDetail {
  return detail.appointment.type === 'match';
}

export function isTrainingDetail(detail: AppointmentDetail): detail is TrainingDetail {
  return detail.appointment.type === 'training';
}

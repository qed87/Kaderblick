import { text } from '../../lib/validation.ts';

export const TIERS = ['Kreisklasse', 'Kreisliga', 'Bezirksliga', 'Landesliga', 'Oberliga'];
export const tierCheck = text('Spielklasse', 50);
export const coachesCheck = text('Trainer', 500);

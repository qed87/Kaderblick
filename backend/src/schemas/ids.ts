import { z } from 'zod';

// IDs aus Spezifikation 6.1.1: Teams eine fortlaufende Nummer, Trainer eine E-Mail, alles andere eine UUID.

export const teamIdSchema = z.number().int().positive();
export type TeamId = z.infer<typeof teamIdSchema>;

export const playerIdSchema = z.uuid();
export type PlayerId = z.infer<typeof playerIdSchema>;

/** ID eines Termins, also eines Spieltags (`matchId`) oder Trainings (`trainingId`). */
export const appointmentIdSchema = z.uuid();
export type AppointmentId = z.infer<typeof appointmentIdSchema>;

/** Trainer-Id aus der Trainer-Konfiguration: eine E-Mail-Adresse und damit personenbezogen (8.1, 5.4.1). */
export const trainerIdSchema = z.email();
export type TrainerId = z.infer<typeof trainerIdSchema>;

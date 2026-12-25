import { QueryCache, QueryClient, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { get, isApiError, write, type Written } from './client.ts';
import type {
  FoundPlayer,
  MatchDetail,
  MatchSummary,
  Settings,
  SquadPlayer,
  StatisticsResponse,
  TeamDetail,
  TeamListEntry,
  Trainer,
  TrainingDetail,
  TrainingSummary,
} from './types.ts';

const POLL_INTERVAL_MS = 30_000;
const PENDING_RELOAD_MS = 1_500;

export function isTeamGone(error: unknown): boolean {
  return isApiError(error, 'TeamDeleted', 'TeamNotFound');
}

/**
 * Das aktive Team wurde gelöscht (4.1.2): Einstellungen neu laden. Das Backend wählt dabei das
 * nächste Team, und die App wechselt dorthin.
 */
function reloadSettingsIfTeamGone(error: unknown): void {
  if (isTeamGone(error)) void queryClient.invalidateQueries({ queryKey: ['settings'] });
}

/** Polling nach 7.2: beim Öffnen, wenn das Fenster nach vorn kommt, und alle 30 Sekunden. */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reloadSettingsIfTeamGone }),
  defaultOptions: {
    queries: {
      staleTime: 0,
      refetchOnWindowFocus: 'always',
      refetchInterval: POLL_INTERVAL_MS,
      retry: false,
      networkMode: 'always',
      structuralSharing: false,
    },
  },
});

function useApi<T>(key: readonly unknown[], path: string, enabled = true): UseQueryResult<T> {
  return useQuery({ queryKey: key, queryFn: ({ signal }) => get<T>(path, signal), enabled });
}

export const useTrainer = () => useApi<Trainer>(['me'], '/me');
export const useSettings = () => useApi<Settings>(['settings'], '/me/settings');
export const useBackendVersion = () => useApi<{ version: string }>(['version'], '/version');
export const useTeams = () => useApi<TeamListEntry[]>(['teams'], '/teams');
export const useTeam = (teamId: number) => useApi<TeamDetail>(['team', teamId], `/teams/${teamId}`);
export const useSquad = (teamId: number | null) =>
  useApi<SquadPlayer[]>(['team', teamId, 'squad'], `/teams/${teamId ?? 0}/squad`, teamId !== null);
export const useMatches = (teamId: number) => useApi<MatchSummary[]>(['team', teamId, 'matches'], `/teams/${teamId}/matches`);
export const useTrainings = (teamId: number) =>
  useApi<TrainingSummary[]>(['team', teamId, 'trainings'], `/teams/${teamId}/trainings`);
export const useMatch = (teamId: number, id: string) =>
  useApi<MatchDetail>(['team', teamId, 'matches', id], `/teams/${teamId}/matches/${id}`);
export const useTraining = (teamId: number, id: string) =>
  useApi<TrainingDetail>(['team', teamId, 'trainings', id], `/teams/${teamId}/trainings/${id}`);

export function useStatistics(teamId: number, from = '', to = '') {
  const params = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  return useApi<StatisticsResponse>(
    ['team', teamId, 'statistics', params],
    `/teams/${teamId}/statistics${params ? `?${params}` : ''}`,
  );
}

export function usePlayerSearch(search: string, teamId: number) {
  const params = new URLSearchParams({ search, excludeTeamId: String(teamId) }).toString();
  return useApi<FoundPlayer[]>(['players', params], `/players?${params}`, search.length >= 2);
}

/**
 * Schreibt und lädt danach die offenen Ansichten neu, damit alle den gespeicherten Stand zeigen.
 * Unveränderte Ansichten beantwortet das Backend mit `304`. Mit `leaving` lädt erst die nächste
 * Ansicht neu, weil es die aktuelle nicht mehr gibt (gelöschter Termin).
 */
export async function save<T = null>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
  { leaving = false } = {},
): Promise<T> {
  let written: Written<T>;
  try {
    written = await write<T>(method, path, body);
  } catch (error) {
    reloadSettingsIfTeamGone(error);
    // Der Stand hat sich geändert (Konflikt, Spieler oder Termin entfernt): Ansicht neu laden (7.3).
    if (isApiError(error) && (error.status === 404 || error.status === 409)) void queryClient.invalidateQueries();
    throw error;
  }
  if (written.pending) setTimeout(() => void queryClient.invalidateQueries(), PENDING_RELOAD_MS);
  await queryClient.invalidateQueries({ refetchType: leaving ? 'none' : 'active' });
  return written.data;
}

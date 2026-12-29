import type { StatisticsResponse, TeamDetail } from '../../api/types.ts';
import { formatDate, formatDecimal, formatPercent, formatSeason, fullName, today } from '../../lib/format.ts';
import { ASSISTS, PARTICIPATION, type Ranked, type Ranking, SCORERS, topThree } from '../../lib/rankings.ts';

export const SIZE = { width: 1080, height: 1350 };
const INK = '#101112';
const AMBER = '#f5a81c';
const MUTED = '#b9bcc0';
const LEFT = 72;
const RIGHT = SIZE.width - LEFT;
/** Fünf Namen und „und weitere“. */
const MAX_LINES = 6;
const ROW_HEIGHT = 39;
const DISPLAY = '"Barlow Condensed"';
const TEXT = '"Barlow"';

export type SeasonFigure = { label: string; value: string };
export type SeasonList = { title: string; entries: Ranked[]; more: boolean };
export type SeasonSummary = { matches: SeasonFigure[]; trainings: SeasonFigure[]; lists: SeasonList[] };

/** Inhalt der Saisonbilanz (4.5.4): Teamwerte und Top-Listen, keine Noten. Leere Bereiche entfallen. */
export function summarizeSeason({ teamBalance: team, trainingBalance: training, players }: StatisticsResponse): SeasonSummary {
  const list = (title: string, ranking: Ranking): SeasonList => ({ title, ...topThree(ranking, players) });
  const matches: SeasonFigure[] = [
    { label: 'Spiele', value: String(team.matches) },
    { label: 'Siege', value: String(team.wins) },
    { label: 'Unentsch.', value: String(team.draws) },
    { label: 'Niederl.', value: String(team.losses) },
    { label: 'Tore', value: `${team.goalsFor}:${team.goalsAgainst}` },
  ];
  const trainings: SeasonFigure[] = [
    { label: 'Trainings', value: String(training.units) },
    { label: 'Stunden', value: formatDecimal(training.totalHours) },
    { label: 'Beteiligung', value: formatPercent(training.participationPercent) },
  ];
  return {
    matches: team.matches > 0 ? matches : [],
    trainings: training.units > 0 ? trainings : [],
    lists: [
      ...(team.matches > 0 ? [list('Top-Torschützen', SCORERS), list('Top-Vorlagengeber', ASSISTS)] : []),
      ...(training.units > 0 ? [list('Trainingsfleiß', PARTICIPATION)] : []),
    ].filter(({ entries }) => entries.length > 0),
  };
}

/** Kürzt einen Text mit „…“, bis er in die Breite passt. */
function fit(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let short = text;
  while (short.length > 1 && context.measureText(`${short}…`).width > width) short = short.slice(0, -1);
  return `${short.trimEnd()}…`;
}

function drawFigures(context: CanvasRenderingContext2D, figures: readonly SeasonFigure[], y: number, size: number): void {
  const width = (RIGHT - LEFT) / figures.length;
  figures.forEach(({ label, value }, index) => {
    const x = LEFT + index * width;
    context.fillStyle = '#fff';
    context.font = `700 ${size}px ${DISPLAY}`;
    context.fillText(fit(context, value, width - 12), x, y);
    context.fillStyle = MUTED;
    context.font = `500 28px ${TEXT}`;
    context.fillText(label, x, y + 40);
  });
}

type Area = { x: number; y: number; width: number };

function drawList(context: CanvasRenderingContext2D, list: SeasonList, { x, y, width }: Area): void {
  context.fillStyle = AMBER;
  context.font = `600 40px ${DISPLAY}`;
  context.fillText(list.title, x, y);
  let line = y + 6;
  for (const { rank, player, label } of list.entries) {
    line += ROW_HEIGHT;
    context.font = `600 28px ${TEXT}`;
    context.fillStyle = MUTED;
    context.fillText(`${rank}.`, x, line);
    context.fillStyle = '#fff';
    const valueWidth = context.measureText(label).width;
    context.fillText(fit(context, fullName(player), width - 42 - valueWidth - 16), x + 42, line);
    context.textAlign = 'right';
    context.fillText(label, x + width, line);
    context.textAlign = 'left';
  }
  if (list.more) {
    context.fillStyle = MUTED;
    context.font = `500 26px ${TEXT}`;
    context.fillText('und weitere', x + 42, line + ROW_HEIGHT);
  }
}

function drawHead(context: CanvasRenderingContext2D, team: TeamDetail, crest: HTMLImageElement | null): void {
  // Dunkle Fläche mit den Streifen des Trikots.
  context.fillStyle = INK;
  context.fillRect(0, 0, SIZE.width, SIZE.height);
  context.fillStyle = '#1d1f21';
  for (let x = 0; x < SIZE.width; x += 180) context.fillRect(x, 0, 90, 292);
  context.strokeStyle = AMBER;
  context.lineWidth = 8;
  context.beginPath();
  context.moveTo(0, 296);
  context.quadraticCurveTo(SIZE.width / 2, 260, SIZE.width, 296);
  context.stroke();

  context.save();
  context.beginPath();
  context.arc(LEFT + 84, 138, 84, 0, Math.PI * 2);
  context.fillStyle = '#fff';
  context.fill();
  if (crest) {
    context.clip();
    context.drawImage(crest, LEFT, 54, 168, 168);
  } else {
    context.strokeStyle = INK;
    context.lineWidth = 7;
    context.stroke(new Path2D(`M${LEFT + 84} 90 l44 15 v36 c0 26 -18 43 -44 52 c-26 -9 -44 -26 -44 -52 v-36 z`));
  }
  context.restore();

  const textX = LEFT + 204;
  context.fillStyle = '#fff';
  context.font = `700 76px ${DISPLAY}`;
  context.fillText(fit(context, team.name, RIGHT - textX), textX, 136);
  context.fillStyle = MUTED;
  context.font = `500 36px ${TEXT}`;
  context.fillText(fit(context, [`Saison ${formatSeason(team.season)}`, team.tier].filter(Boolean).join(' · '), RIGHT - textX), textX, 190);
}

async function loadCrest(team: TeamDetail): Promise<HTMLImageElement | null> {
  if (!team.hasCrest) return null;
  const image = new Image();
  image.src = `/api/v1/teams/${team.teamId}/crest?variant=cropped`;
  return image.decode().then(
    () => image,
    () => null,
  );
}

/** Zeichnet die Saisonbilanz als PNG mit den mitgelieferten Schriften. */
export async function drawSeasonImage(team: TeamDetail, statistics: StatisticsResponse): Promise<Blob> {
  await Promise.all([`700 76px ${DISPLAY}`, `600 40px ${DISPLAY}`, `500 28px ${TEXT}`, `600 28px ${TEXT}`].map((font) => document.fonts.load(font)));
  const crest = await loadCrest(team);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE.width;
  canvas.height = SIZE.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas wird nicht unterstützt');

  const { matches, trainings, lists } = summarizeSeason(statistics);
  drawHead(context, team, crest);
  let y = 410;
  if (matches.length > 0) {
    drawFigures(context, matches, y, 88);
    y += 150;
  }
  if (trainings.length > 0) {
    drawFigures(context, trainings, y, 88);
    y += 150;
  }

  // Zwei Spalten: So passt auch der Gleichstand mit je fünf Namen und „und weitere“ in jede Liste.
  const columnGap = 64;
  const width = (RIGHT - LEFT - columnGap) / 2;
  const listHeight = ROW_HEIGHT * (MAX_LINES + 1) + 30;
  lists.forEach((list, index) => {
    drawList(context, list, { x: LEFT + (index % 2) * (width + columnGap), y: y + 10 + Math.floor(index / 2) * listHeight, width });
  });

  context.fillStyle = MUTED;
  context.font = `500 26px ${TEXT}`;
  context.fillText('Erstellt mit Kaderblick', LEFT, SIZE.height - 40);
  context.textAlign = 'right';
  context.fillText(formatDate(today()), RIGHT, SIZE.height - 40);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Bild nicht erzeugt'))), 'image/png');
  });
}

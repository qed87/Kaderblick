import { useEffect, useState } from 'react';
import { useStatistics } from '../../api/queries.ts';
import type { TeamDetail } from '../../api/types.ts';
import { toFilename } from '../../lib/format.ts';
import { Dialog } from '../../ui/Dialog.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { saveFile } from './saveFile.ts';
import { drawSeasonImage } from './seasonImage.ts';

/** Saisonbilanz als Bild zeigen, teilen und herunterladen (4.5.4). Immer die ganze Saison. */
export function ShareDialog({ team, onClose }: { team: TeamDetail; onClose: () => void }) {
  const { data: statistics, error } = useStatistics(team.teamId);
  const [image, setImage] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!statistics) return;
    let current = true;
    let url = '';
    drawSeasonImage(team, statistics).then(
      (blob) => {
        if (!current) return;
        const name = `Saisonbilanz_${toFilename(team.name)}_${team.season}.png`;
        url = URL.createObjectURL(blob);
        setImage({ file: new File([blob], name, { type: 'image/png' }), url });
      },
      () => setFailed(true),
    );
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [team, statistics]);

  // `canShare` fehlt in manchen Browsern ganz; dort bleibt das Herunterladen.
  const shareable = image !== null && typeof navigator.canShare === 'function' && navigator.canShare({ files: [image.file] });
  const share = async () => {
    if (!image) return;
    try {
      await navigator.share({ files: [image.file] });
    } catch {
      // Abgebrochen; Herunterladen bleibt möglich.
    }
  };

  return (
    <Dialog
      title="Saisonbilanz teilen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" disabled={!image} onClick={() => image && saveFile(image.file, image.file.name)}>
            <Icon name="download" />
            Herunterladen
          </button>
          {shareable && (
            <button type="button" className="button primary" onClick={share}>
              <Icon name="share" />
              Teilen
            </button>
          )}
        </>
      }
    >
      <p className="alert">Das Bild enthält die vollständigen Namen von Spielern. Teile es nur mit Eltern und Mannschaft.</p>
      {image && <img className="season-preview" src={image.url} alt={`Saisonbilanz ${team.name}`} />}
      {(failed || error) && (
        <p className="alert error" role="alert">
          Das Bild konnte nicht erstellt werden. Bitte erneut versuchen.
        </p>
      )}
      {!image && !failed && !error && <div className="loading">Bild wird erstellt …</div>}
    </Dialog>
  );
}

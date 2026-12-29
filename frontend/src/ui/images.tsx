import { useEffect, useRef, useState } from 'react';
import type { Player } from '../api/types.ts';
import { type Crop, type ImagePair, loadImage, toImagePair } from '../lib/image.ts';
import { fullName } from '../lib/format.ts';
import { createStore, useStore } from '../lib/store.ts';
import { Dialog } from './Dialog.tsx';
import { Icon } from './Icon.tsx';

/** Zählt eigene Uploads: Die Adresse eines Bildes ändert sich nicht, der Browser lädt es sonst nicht neu. */
const uploads = createStore(0);
export const imageChanged = (): void => uploads.set(uploads.get() + 1);

export function PlayerPhoto({ player, large = false }: { player: Pick<Player, 'playerId' | 'hasPhoto' | 'firstName' | 'lastName'>; large?: boolean }) {
  const version = useStore(uploads);
  return (
    <span className={large ? 'photo large' : 'photo'}>
      {player.hasPhoto ? (
        <img src={`/api/v1/players/${player.playerId}/photo?variant=cropped&v=${version}`} alt={`Foto von ${fullName(player)}`} loading="lazy" />
      ) : (
        <Icon name="user" />
      )}
    </span>
  );
}

export function Crest({ team, large = false }: { team: { teamId: number; hasCrest: boolean; name: string }; large?: boolean }) {
  const version = useStore(uploads);
  return (
    <span className={large ? 'crest large' : 'crest'}>
      {team.hasCrest ? (
        <img src={`/api/v1/teams/${team.teamId}/crest?variant=cropped&v=${version}`} alt={`Wappen von ${team.name}`} />
      ) : (
        <Icon name="shield" />
      )}
    </span>
  );
}

/** Größter mittiger Ausschnitt; bei Hochformat etwas oberhalb der Mitte, dort ist meist das Gesicht. */
function initialCrop(image: HTMLImageElement): Crop {
  const size = Math.min(image.naturalWidth, image.naturalHeight);
  return { size, x: (image.naturalWidth - size) / 2, y: (image.naturalHeight - size) / 3 };
}

function clampCrop(crop: Crop, image: HTMLImageElement): Crop {
  // Ist der Ausschnitt größer als das Bild (hochkantes Wappen), steht es mittig.
  const limit = (value: number, max: number) => (max < 0 ? max / 2 : Math.min(Math.max(0, value), max));
  return { size: crop.size, x: limit(crop.x, image.naturalWidth - crop.size), y: limit(crop.y, image.naturalHeight - crop.size) };
}

/** Quadratischer Zuschnitt: Bild verschieben, mit dem Regler vergrößern oder ganz zeigen (4.5.1). */
function CropDialog({ image, onDone, onClose }: { image: HTMLImageElement; onDone: (pair: ImagePair) => Promise<void>; onClose: () => void }) {
  const [crop, setCrop] = useState(() => initialCrop(image));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  /** Letzte Position beim Ziehen; `movementX` liefert Safari bei Berührung nicht zuverlässig. */
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const largest = Math.min(image.naturalWidth, image.naturalHeight);
  const zoom = largest / crop.size;
  /** So weit verkleinert ist das ganze Bild zu sehen. */
  const smallest = largest / Math.max(image.naturalWidth, image.naturalHeight);

  const move = (dx: number, dy: number) => {
    const scale = crop.size / (frame.current?.clientWidth ?? 1);
    setCrop((current) => clampCrop({ ...current, x: current.x - dx * scale, y: current.y - dy * scale }, image));
  };
  const changeZoom = (value: number) => {
    const size = largest / value;
    // Um die Mitte des Ausschnitts vergrößern.
    setCrop((current) => clampCrop({ size, x: current.x + (current.size - size) / 2, y: current.y + (current.size - size) / 2 }, image));
  };
  const finish = async () => {
    setBusy(true);
    setError(false);
    try {
      await onDone(await toImagePair(image, crop));
    } catch {
      setError(true);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Bild zuschneiden"
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={finish}>
            Übernehmen
          </button>
        </>
      }
    >
      <div
        ref={frame}
        className="crop-frame"
        role="img"
        aria-label="Ausschnitt, mit den Pfeiltasten verschiebbar"
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const last = drag.current;
          if (last?.id !== event.pointerId) return;
          move(event.clientX - last.x, event.clientY - last.y);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onKeyDown={(event) => {
          const steps: Record<string, [number, number]> = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] };
          const step = steps[event.key];
          if (!step) return;
          event.preventDefault();
          move(...step);
        }}
      >
        <img
          src={image.src}
          alt=""
          draggable={false}
          style={{
            width: `${(image.naturalWidth / crop.size) * 100}%`,
            left: `${(-crop.x / crop.size) * 100}%`,
            top: `${(-crop.y / crop.size) * 100}%`,
          }}
        />
      </div>
      <label className="zoom">
        Größe
        <input type="range" min={smallest} max={4} step="any" value={zoom} onChange={(event) => changeZoom(Number(event.target.value))} />
      </label>
      {error && (
        <p className="alert error" role="alert">
          Das Bild konnte nicht gespeichert werden. Bitte erneut versuchen.
        </p>
      )}
    </Dialog>
  );
}

type ImagePickerProps = { label: string; onPicked: (pair: ImagePair) => Promise<void> };

/** Bild auswählen und zuschneiden; `onPicked` bekommt Original und Zuschnitt als JPEG. */
export function ImagePicker({ label, onPicked }: ImagePickerProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (image) URL.revokeObjectURL(image.src);
  }, [image]);

  const pick = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    try {
      setImage(await loadImage(file));
    } catch {
      setError('Diese Datei lässt sich nicht als Bild öffnen.');
    }
  };

  return (
    <>
      <button type="button" className="button" onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={label}
        onChange={(event) => {
          void pick(event.target.files?.[0]);
          // Dasselbe Bild soll sich noch einmal auswählen lassen.
          event.target.value = '';
        }}
      />
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {image && (
        <CropDialog
          image={image}
          onClose={() => setImage(null)}
          onDone={async (pair) => {
            await onPicked(pair);
            setImage(null);
          }}
        />
      )}
    </>
  );
}

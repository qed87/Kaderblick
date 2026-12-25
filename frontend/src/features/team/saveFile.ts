/** Bietet eine im Browser vorliegende Datei zum Herunterladen an. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Manche Browser lesen die Adresse erst nach dem Klick.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

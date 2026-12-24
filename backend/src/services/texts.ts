/** Leerer Text oder nur Leerzeichen gilt als „nicht angegeben“. */
export function blankToNull(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

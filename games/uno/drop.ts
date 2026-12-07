// Same-number drop, matching the hand picker in JFLO-UNO's UnoGame.

export interface DropCard {
  id: string;
  color: string | null;
  value: string;
}

/** Clicking a number you can play, when you hold another of that number, starts a stack. */
export function sameNumberMates(hand: DropCard[], card: DropCard, drawnOnly: boolean): DropCard[] {
  if (drawnOnly || card.color == null || !/^[0-9]$/.test(card.value)) return [];
  return hand.filter((other) => other.id !== card.id && other.color != null && other.value === card.value);
}

/** Next selection after tapping a card while a stack is already started. */
export function togglePick(picked: string[], card: DropCard, firstValue: string): string[] | null {
  if (card.color == null || card.value !== firstValue) return null;
  return picked.includes(card.id) ? picked.filter((id) => id !== card.id) : [...picked, card.id];
}

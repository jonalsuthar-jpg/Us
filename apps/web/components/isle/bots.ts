import type { Seat } from '@us/shared/isle';

/** The bots who make up the table: whoever isn't a person. */
export const BOTS: Seat[] = [
  { id: 'bot:meera', name: 'Meera', bot: true },
  { id: 'bot:kabir', name: 'Kabir', bot: true },
  { id: 'bot:tara', name: 'Tara', bot: true },
];

/** Four seats: the people (one to four) and bots for the rest. */
export function seatsFor(people: { id: string; name: string }[]): Seat[] {
  const humans = people.slice(0, 4).map((p) => ({ id: p.id, name: p.name, bot: false }));
  return [...humans, ...BOTS.slice(0, 4 - humans.length)];
}

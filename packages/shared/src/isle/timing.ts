// When things happen on the table, shared by the board, the sounds, the flying cards and the bots,
// so a bot never moves while the last thing it did is still playing out.

/** When the dice land after a roll (the board's tumble). */
export const DICE_LAND_S = 1.15;

/** One card's flight from the board or a seat into a hand. */
export const FLIGHT_MS = 900;

/** Between one flying card and the next. */
export const FLIGHT_GAP_MS = 110;

/** The award card (longest road, largest army): in, held, then off to the seat. */
export const AWARD_MS = 2600;

/** How long the turn banner stays. */
export const BANNER_MS = 1400;

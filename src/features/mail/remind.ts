/** "Remind me if no reply": a number of days after it goes, a chosen moment, or neither. */
export type Remind = { days: number | null; until: string | null };

export const NO_REMINDER: Remind = { days: null, until: null };

/**
 * One-time December 2026 plan reset.
 *
 * The family asked for a fresh start: the study calendar is rebuilt to begin on
 * 1 December 2026, and the day before (30 November 2026) becomes a warmup day —
 * light revision questions instead of scheduled chapters.
 *
 * Both dates are plain constants on purpose. Once 1 December has passed,
 * `effectivePlanStart` returns the current date and the reset is inert: it
 * changes nothing about ordinary scheduling and can stay in the codebase
 * harmlessly. The warmup endpoint likewise serves nothing after its date.
 */

/** The warmup day: no scheduled chapters, warmup exercises instead. */
export const WARMUP_DATE = '2026-11-30';

/** The first day of the freshly reset study calendar. */
export const PLAN_START_DATE = '2026-12-01';

/**
 * The date the scheduler should start from: never earlier than the plan reset
 * start, and never in the past once that date has gone by.
 */
export function effectivePlanStart(today: string): string {
	return today < PLAN_START_DATE ? PLAN_START_DATE : today;
}

/** Whether the given (IST) date is the warmup day. */
export function isWarmupDay(date: string): boolean {
	return date === WARMUP_DATE;
}

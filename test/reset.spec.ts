import { describe, expect, it } from 'vitest';

import { PLAN_START_DATE, WARMUP_DATE, effectivePlanStart, isWarmupDay } from '../src/reset';

describe('plan reset', () => {
	it('recognises the warmup day', () => {
		expect(WARMUP_DATE).toBe('2026-11-30');
		expect(isWarmupDay(WARMUP_DATE)).toBe(true);
		expect(isWarmupDay('2026-12-01')).toBe(false);
		expect(isWarmupDay('2026-11-29')).toBe(false);
	});

	it('floors the plan start at 1 December 2026 until that date has passed', () => {
		expect(effectivePlanStart('2026-11-29')).toBe(PLAN_START_DATE);
		expect(effectivePlanStart('2026-11-30')).toBe(PLAN_START_DATE);
		expect(effectivePlanStart('2026-12-01')).toBe('2026-12-01');
		expect(effectivePlanStart('2027-04-15')).toBe('2027-04-15');
	});
});

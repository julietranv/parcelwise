import { describe, it, expect } from 'vitest';
import { calculateReturnDeadline } from './calculateReturnDeadline.js';

describe('calculateReturnDeadline', () => {
  it('adds the window and lands at end of day in the time zone', () => {
    const startAt = new Date('2026-07-01T20:00:00Z');
    const deadline = calculateReturnDeadline(
      startAt,
      14,
      'America/Los_Angeles',
    );
    expect(deadline.toISOString()).toBe('2026-07-16T06:59:00.000Z');
  });

  it('uses the calendar day in the time zone, not the UTC calendar day', () => {
    // 2026-07-02T03:00:00Z is still 2026-07-01, 8pm in America/Los_Angeles (UTC-7).
    const startAt = new Date('2026-07-02T03:00:00Z');
    const deadline = calculateReturnDeadline(startAt, 1, 'America/Los_Angeles');
    expect(deadline.toISOString()).toBe('2026-07-03T06:59:00.000Z');
  });

  it('stays correct across a fall-back daylight-saving transition', () => {
    // Window crosses 2026-11-01, when America/Los_Angeles falls back from PDT to PST.
    const startAt = new Date('2026-10-25T18:00:00Z');
    const deadline = calculateReturnDeadline(
      startAt,
      10,
      'America/Los_Angeles',
    );
    expect(deadline.toISOString()).toBe('2026-11-05T07:59:00.000Z');
  });

  it('stays correct across a spring-forward daylight-saving transition', () => {
    // Window crosses 2026-03-08, when America/Los_Angeles springs forward from PST to PDT.
    const startAt = new Date('2026-03-01T19:00:00Z');
    const deadline = calculateReturnDeadline(
      startAt,
      10,
      'America/Los_Angeles',
    );
    expect(deadline.toISOString()).toBe('2026-03-12T06:59:00.000Z');
  });
});

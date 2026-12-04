import test from 'node:test';
import assert from 'node:assert/strict';
import {
  localDateTimeToUtcIso,
  utcIsoToLocalDateTime,
  computeNextOccurrence,
  buildScheduleSlots,
  evaluateMissedRecovery,
} from './timezone.js';

test('Asia/Dhaka (UTC+6) local date/time converts accurately to UTC ISO', () => {
  const utcIso = localDateTimeToUtcIso('2026-12-04', '14:30', 'Asia/Dhaka');
  assert.equal(utcIso, '2026-12-04T08:30:00.000Z');

  const roundTrip = utcIsoToLocalDateTime(utcIso, 'Asia/Dhaka');
  assert.equal(roundTrip.date, '2026-12-04');
  assert.equal(roundTrip.time, '14:30');
});

test('Midnight boundary in Asia/Dhaka rolls UTC date backward correctly', () => {
  const utcIso = localDateTimeToUtcIso('2026-12-05', '02:00', 'Asia/Dhaka');
  assert.equal(utcIso, '2026-12-04T20:00:00.000Z');
});

test('DST-aware conversion works for America/New_York winter vs summer', () => {
  // Winter (EST = UTC-5)
  const winter = localDateTimeToUtcIso('2026-01-15', '09:00', 'America/New_York');
  assert.equal(winter, '2026-01-15T14:00:00.000Z');
  // Summer (EDT = UTC-4)
  const summer = localDateTimeToUtcIso('2026-07-15', '09:00', 'America/New_York');
  assert.equal(summer, '2026-07-15T13:00:00.000Z');
});

test('Invalid calendar date throws explicit error', () => {
  assert.throws(() => localDateTimeToUtcIso('2026-02-30', '10:00', 'Asia/Dhaka'));
});

test('Recurring reminders generate accurate next occurrences including month-end clamping', () => {
  const daily = computeNextOccurrence({
    due_date: '2026-12-04',
    due_time: '09:00',
    timezone: 'Asia/Dhaka',
    repeat_type: 'daily',
  });
  assert.equal(daily?.due_date, '2026-12-05');

  const monthlyClamp = computeNextOccurrence({
    due_date: '2026-01-31',
    due_time: '09:00',
    timezone: 'Asia/Dhaka',
    repeat_type: 'monthly',
  });
  assert.equal(monthlyClamp?.due_date, '2026-02-28');

  const customEvery3Days = computeNextOccurrence({
    due_date: '2026-12-04',
    due_time: '09:00',
    timezone: 'Asia/Dhaka',
    repeat_type: 'custom',
    repeat_interval: 3,
    repeat_unit: 'days',
  });
  assert.equal(customEvery3Days?.due_date, '2026-12-07');
});

test('Advance reminder slots produce unique idempotency keys and correct UTC offsets', () => {
  const dueUtc = '2026-12-04T08:30:00.000Z';
  const slots = buildScheduleSlots({
    reminderId: 'rem-123',
    dueAtUtc: dueUtc,
    advanceMinutes: [0, 15, 60, 15],
  });

  assert.equal(slots.length, 3);
  assert.equal(slots[0].offset_minutes, 60);
  assert.equal(slots[0].scheduled_at_utc, '2026-12-04T07:30:00.000Z');
  assert.equal(slots[0].idempotency_key, 'rem-123:2026-12-04T08:30:00.000Z:60');
  assert.equal(slots[2].offset_minutes, 0);
  assert.equal(slots[2].scheduled_at_utc, dueUtc);
});

test('Missed recovery policy prevents flooding ancient reminders', () => {
  const now = new Date('2026-12-04T10:00:00.000Z');
  // 1 minute late -> deliver
  assert.equal(
    evaluateMissedRecovery({
      scheduledAtUtc: '2026-12-04T09:59:00.000Z',
      now,
      policy: 'skip_if_stale',
      windowMinutes: 120,
    }),
    'deliver'
  );
  // 5 hours late under skip_if_stale -> expire
  assert.equal(
    evaluateMissedRecovery({
      scheduledAtUtc: '2026-12-04T05:00:00.000Z',
      now,
      policy: 'skip_if_stale',
      windowMinutes: 120,
    }),
    'expire'
  );
  // 60 minutes late under send_within_window (120m) -> deliver
  assert.equal(
    evaluateMissedRecovery({
      scheduledAtUtc: '2026-12-04T09:00:00.000Z',
      now,
      policy: 'send_within_window',
      windowMinutes: 120,
    }),
    'deliver'
  );
});

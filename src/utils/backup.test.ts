import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBackupJson, buildBackupPayload } from './backup.js';

test('Validates complete MyTime backup payload', () => {
  const payload = buildBackupPayload({
    profile: { full_name: 'Owner', timezone: 'Asia/Dhaka', language: 'bn' },
    categories: [{ id: 'c1', owner_id: 'o1', name: 'Work', icon: 'briefcase', is_default: true, created_at: '2026-12-04T00:00:00Z', updated_at: '2026-12-04T00:00:00Z' }],
    reminders: [],
    prayer_settings: null,
    prayer_times: [],
    habits: [],
    habit_logs: [],
    app_settings: null,
  });

  const res = validateBackupJson(JSON.stringify(payload));
  assert.equal(res.ok, true);
});

test('Rejects malformed JSON or incomplete backup without overwriting data', () => {
  const invalidJson = validateBackupJson('{bad json');
  assert.equal(invalidJson.ok, false);

  const missingApp = validateBackupJson(JSON.stringify({ version: '1.0', app: 'OtherApp' }));
  assert.equal(missingApp.ok, false);
});

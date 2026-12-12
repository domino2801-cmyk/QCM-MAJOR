import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261212103426_lock_profile_security_and_server_progress.sql", import.meta.url),
  "utf8"
);

test("profile security migration preserves RLS and admin path", () => {
  assert.match(migration, /alter table public\.profiles enable row level security/i);
  assert.match(migration, /public\.doctrine_is_admin\(\)/i);
  assert.match(migration, /new\.role is distinct from old\.role/i);
  assert.match(migration, /new\.concours is distinct from old\.concours/i);
  assert.match(migration, /new\.code_guide is distinct from old\.code_guide/i);
  assert.match(migration, /new\.speciality is distinct from old\.speciality/i);
  assert.match(migration, /new\.specialite is distinct from old\.specialite/i);
  assert.match(migration, /revoke truncate, references, trigger on table public\.profiles from authenticated/i);
  assert.match(migration, /grant select, insert, update, delete on table public\.profiles to authenticated/i);
});

test("only server-side code can create module completion events", () => {
  assert.match(migration, /alter table public\.doctrine_progress_events enable row level security/i);
  assert.match(migration, /event_type is distinct from 'module_completed'/i);
  assert.match(migration, /user_id = \(select auth\.uid\(\)\)/i);
  assert.match(migration, /for insert\s+to authenticated/i);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../supabase/migrations/20261212103948_verify_doctrine_module_completion_server_side.sql", import.meta.url),
  "utf8"
);

test("modules 1 and 2 require a recorded document opening", () => {
  assert.match(migration, /doctrine_document_views/i);
  assert.match(migration, /d\.event_type = 'open'/i);
  assert.match(migration, /d\.module_id = p_module_id/i);
});

test("module 3 start and completion are written by a server function", () => {
  assert.match(migration, /security definer/i);
  assert.match(migration, /insert into public\.doctrine_progress_events\(event_type, module_id, concours, voie\)/i);
  assert.match(migration, /values \('module_started', '3'/i);
  assert.match(migration, /values \('module_completed', p_module_id/i);
  assert.match(migration, /auth\.uid\(\)/i);
  assert.match(migration, /revoke all on function public\.verify_doctrine_module_completion\(text\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.verify_doctrine_module_completion\(text\) to authenticated/i);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(
    path.join(root, "supabase", "migrations", "20261017192000_server_side_question_grading.sql"),
    "utf8"
);
const correctionMigration = readFileSync(
    path.join(root, "supabase", "migrations", "20261017193000_return_question_correction_index.sql"),
    "utf8"
);
const secureFeedbackMigration = readFileSync(
    path.join(root, "supabase", "migrations", "20261208082416_secure_question_answer_feedback_20261208.sql"),
    "utf8"
);
const app = readFileSync(path.join(root, "app.js"), "utf8");
const questionBankDirectory = path.join(root, "modules", "questions-bank");

test("les candidats ne peuvent lire que les colonnes publiques des questions actives", () => {
    assert.match(migration, /drop policy %I on public\\.question_bank/i);
    assert.match(migration, /using \\(active is true\\)/i);
    assert.match(migration, /revoke select on table public\\.question_bank from public, anon, authenticated/i);
    assert.match(migration, /grant select\\s*\\([\\s\\S]*?answer_4,\\s*active[\\s\\S]*?\\)\\s*on table public\\.question_bank to anon, authenticated/i);
    assert.doesNotMatch(migration, /grant select\\s*\\([\\s\\S]*?correct_answer[\\s\\S]*?\\)\\s*on table public\\.question_bank to anon, authenticated/i);
});

test("les RPC de correction et de lecture admin sont protégées et ne renvoient pas la clé brute", () => {
    assert.match(migration, /create or replace function public\\.grade_question_answer[\\s\\S]*?security definer[\\s\\S]*?set search_path = ''/i);
    assert.match(migration, /if auth\\.uid\\(\\) is null then[\\s\\S]*?Authentication required/i);
    assert.match(migration, /return correct_index = p_selected_index/i);
    assert.doesNotMatch(
        migration.match(/create or replace function public\\.grade_question_answer[\\s\\S]*?\\$\\$;/i)?.[0] || "",
        /returns table[\\s\\S]*correct_index/i
    );
    assert.match(migration, /create or replace function public\\.get_admin_question_bank[\\s\\S]*?security definer[\\s\\S]*?set search_path = ''/i);
    assert.match(migration, /not coalesce\\(\\([\\s\\S]*?bm4_admin[\\s\\S]*?\\), false\\)/i);
    assert.match(migration, /Administrator access required/);
    assert.match(migration, /grant execute on function public\\.grade_question_answer\\(text, integer\\) to authenticated/i);
});

test("la correction renvoie uniquement l’index de la bonne option, même pour une question passée", () => {
    assert.match(correctionMigration, /drop function public\\.grade_question_answer\\(text, integer\\)/i);
    assert.match(correctionMigration, /create function public\\.grade_question_answer[\\s\\S]*?returns integer[\\s\\S]*?security definer[\\s\\S]*?set search_path = ''/i);
    assert.match(correctionMigration, /p_selected_index is not null[\\s\\S]*?p_selected_index < 0 or p_selected_index > 3/i);
    assert.match(correctionMigration, /return correct_index/i);
    assert.match(correctionMigration, /grant execute on function public\\.grade_question_answer\\(text, integer\\) to authenticated/i);
    assert.match(app, /const isCorrect = await supabaseRestRequest/);
});

test("les corrigés ne sont plus inclus dans le JavaScript envoyé aux candidats", () => {
    const themeFiles = readdirSync(questionBankDirectory).filter(file => /^theme-\\d+\\.js$/.test(file));
    assert.ok(themeFiles.length > 0);
    for (const file of themeFiles) {
        const source = readFileSync(path.join(questionBankDirectory, file), "utf8");
        assert.doesNotMatch(source, /\\bcorrect\\s*:\\s*\\d+/);
    }
    assert.match(app, /\\/question_bank\\?select=id,theme_id,question,answer_1,answer_2,answer_3,answer_4,active/);
    assert.match(app, /\\/rpc\\/get_admin_question_bank/);
    assert.match(app, /\\/rpc\\/grade_question_answer/);
});


test("la correction candidat ne divulgue plus l’index de la bonne réponse", () => {
    assert.match(secureFeedbackMigration, /returns boolean/i);
    assert.match(secureFeedbackMigration, /return p_selected_index is not null and p_selected_index = v_correct_index/i);
    assert.doesNotMatch(secureFeedbackMigration, /returns integer/i);
    assert.doesNotMatch(secureFeedbackMigration, /return v_correct_index\\s*;/i);
    assert.match(secureFeedbackMigration, /revoke all on function public\\.grade_question_answer\\(text, integer\\) from public, anon/i);
    assert.match(secureFeedbackMigration, /grant execute on function public\\.grade_question_answer\\(text, integer\\) to authenticated/i);
    assert.match(app, /typeof isCorrect !== "boolean"/);
    assert.match(app, /return \\{ correctIndex: null, isCorrect \\}/);
});

test("une question ne peut pas être sondée plusieurs fois par le même compte pendant 24 heures", () => {
    assert.match(secureFeedbackMigration, /create table if not exists public\\.question_answer_attempts/i);
    assert.match(secureFeedbackMigration, /primary key \\(user_id, question_id\\)/i);
    assert.match(secureFeedbackMigration, /alter table public\\.question_answer_attempts enable row level security/i);
    assert.match(secureFeedbackMigration, /revoke all on table public\\.question_answer_attempts from public, anon, authenticated/i);
    assert.match(secureFeedbackMigration, /on conflict \\(user_id, question_id\\) do update/i);
    assert.match(secureFeedbackMigration, /attempted_at <= now\\(\\) - interval '24 hours'/i);
    assert.match(secureFeedbackMigration, /QUESTION_COOLDOWN/);
    assert.match(app, /QUESTION_COOLDOWN/);
});

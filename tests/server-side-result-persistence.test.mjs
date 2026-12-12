import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migration = readFileSync(path.join(root, "supabase/migrations/20261212090000_secure_quiz_result_persistence.sql"), "utf8");
const feedbackMigration = readFileSync(path.join(root, "supabase/migrations/20261212111000_restore_quiz_answer_feedback.sql"), "utf8");
const app = readFileSync(path.join(root, "app.js"), "utf8");

test("chaque réponse est vérifiée et enregistrée côté serveur dans une tentative immuable", () => {
    assert.match(migration, /create table if not exists public\.quiz_attempts/i);
    assert.match(migration, /create table if not exists public\.quiz_attempt_answers/i);
    assert.match(migration, /primary key \(attempt_id, question_id\)/i);
    assert.match(migration, /alter table public\.quiz_attempts enable row level security/i);
    assert.match(migration, /alter table public\.quiz_attempt_answers enable row level security/i);
    assert.match(migration, /revoke all on table public\.quiz_attempt_answers from public, anon, authenticated/i);
    assert.ok(migration.includes("create function public.grade_question_answer("));
    assert.match(migration, /p_question_id text,[\s\S]*?p_selected_index integer,[\s\S]*?p_attempt_id uuid/);
    assert.match(migration, /security definer[\s\S]*?set search_path = ''/i);
    assert.match(migration, /insert into public\.quiz_attempt_answers/i);
    assert.match(migration, /QUESTION_COOLDOWN/);
    assert.match(migration, /ANSWER_ALREADY_RECORDED/);
});

test("le corrigé est transmis uniquement après le dépôt de la réponse", () => {
    assert.match(feedbackMigration, /create or replace function public\\.grade_question_answer_feedback/i);
    assert.doesNotMatch(feedbackMigration, /drop function if exists public\\.grade_question_answer\\(/i);
    assert.match(feedbackMigration, /public\\.grade_question_answer\\(p_question_id, p_selected_index, p_attempt_id\\)/i);
    assert.match(feedbackMigration, /returns jsonb/i);
    assert.ok(feedbackMigration.includes("'correct_index', v_correct_index"));
    assert.ok(feedbackMigration.includes("'correct_answer', v_correct_answer"));
    assert.match(feedbackMigration, /QUESTION_COOLDOWN/);
    assert.match(feedbackMigration, /ANSWER_ALREADY_RECORDED/);
    assert.match(feedbackMigration, /grant execute on function public\\.grade_question_answer_feedback\\(text, integer, uuid\\) to authenticated/i);
});
test("le score final est recalculé depuis les réponses vérifiées, jamais depuis les compteurs du navigateur", () => {
    const saveFunction = migration.match(/create or replace function public\.save_quiz_result[\s\S]*?\$\$;/i)?.[0] || "";
    assert.match(saveFunction, /security definer[\s\S]*?set search_path = ''/i);
    assert.match(saveFunction, /count\(\*\) filter \(where a\.is_correct\)/i);
    assert.match(saveFunction, /count\(\*\) filter \(where a\.selected_index is null\)/i);
    assert.match(saveFunction, /v_points := \(v_correct \* 4\) - v_wrong/i);
    assert.match(saveFunction, /v_score := round\(/i);
    assert.match(saveFunction, /insert into public\.quiz_results/i);
    assert.match(saveFunction, /update public\.user_progress/i);
    assert.match(saveFunction, /finalized_at = now\(\)/i);
    assert.match(saveFunction, /QUIZ_ANSWERS_INCOMPLETE/);
    assert.match(saveFunction, /p_expected_total/);
    assert.doesNotMatch(saveFunction, /p_score|p_correct|p_wrong|p_skipped/i);
});

test("les candidats ne disposent plus d'écritures directes sur les résultats ou la progression", () => {
    assert.match(migration, /drop policy if exists "Users can insert own results"/i);
    assert.match(migration, /drop policy if exists "Users can update own quiz results"/i);
    assert.match(migration, /drop policy if exists "Users can delete own quiz results"/i);
    assert.match(migration, /revoke all on table public\.quiz_results from public, anon/i);
    assert.ok(migration.includes("grant select, delete on table public.quiz_results to authenticated;"));
    assert.ok(migration.includes('drop policy if exists "Users can delete own quiz results" on public.quiz_results;'));
    assert.doesNotMatch(migration, /drop policy if exists "Admins can manage/i);
    assert.match(migration, /revoke all on table public\.user_progress from public, anon/i);
    assert.match(migration, /revoke all on function public\.record_user_progress\(integer, integer\) from public, anon, authenticated/i);
    assert.match(migration, /grant execute on function public\.get_user_progress\(\) to authenticated/i);
    assert.match(migration, /alter table public\.quiz_results enable row level security/i);
    assert.match(migration, /alter table public\.user_progress enable row level security/i);
});

test("le client conserve les bilans locaux mais ne publie que l'identifiant de tentative et les métadonnées", () => {
    assert.match(app, /p_attempt_id: currentQuizAttemptId/);
    assert.match(app, /\/rpc\/save_quiz_result/);
    assert.match(app, /p_expected_total: result\.total/);
    assert.doesNotMatch(app, /supabaseRestRequest\("\/quiz_results\?on_conflict=id"/);
    assert.doesNotMatch(app, /\/rpc\/record_user_progress/);
    assert.match(app, /currentQuizAttemptId = createRecordId\(\)/);
    assert.match(app, /await gradeSupabaseQuestionAnswer\(question\.id, null\)/);
    assert.ok(app.includes("/rpc/grade_question_answer_feedback"));
    assert.ok(app.includes("feedback.correct_index"));
    assert.ok(app.includes("feedback.correct_answer"));
    assert.ok(app.includes("correct: correction.correctAnswer"));
    assert.match(app, /Résultat en attente de validation serveur/);
});

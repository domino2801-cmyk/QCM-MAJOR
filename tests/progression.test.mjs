import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const code = source.slice(source.indexOf("function afficherProgression("), source.indexOf("async function submitQuestionReport("));
const backfill = readFileSync(new URL("../supabase/migrations/20261108193000_reconcile_all_candidate_progress.sql", import.meta.url), "utf8");
const thresholdsMigration = readFileSync(new URL("../supabase/migrations/20261108200000_update_progress_thresholds.sql", import.meta.url), "utf8");

function fixture() {
    const buttons = [10, 20, 30, 40, 50].map(qty => ({
        dataset: { qty: String(qty) }, classList: { toggle() {} }
    }));
    const campaign = [0, 1].map(() => ({ classList: { toggle() {} } }));
    const calls = [];
    const storage = new Map();
    let serverMaximum = 10;
    const context = {
        progressionMaximum: 10,
        currentAuthenticatedAccount: { id: "alice" },
        document: {
            querySelectorAll: () => buttons,
            getElementById: id => campaign[id === "theme-training-btn" ? 0 : 1]
        },
        localStorage: { setItem: (key, value) => storage.set(key, value) },
        getStoredSupabaseSession: () => ({ access_token: "token" }),
        supabaseRestRequest: async (path, options) => {
            calls.push({ path, options });
            if (path === "/rpc/get_user_progress") {
                return { max_unlocked_questions: serverMaximum };
            }
            return null;
        },
        console
    };
    vm.runInNewContext(code, context);
    return { context, buttons, campaign, calls, storage, setServerMaximum: value => { serverMaximum = value; } };
}

test("les choix et les deux modes haute intensité suivent le palier", () => {
    const f = fixture();
    for (const maximum of [10, 20, 30, 40, 50]) {
        f.context.afficherProgression(maximum);
        f.buttons.forEach((button, index) => assert.equal(button.disabled, (index + 1) * 10 > maximum));
        f.campaign.forEach(button => assert.equal(button.disabled, maximum < 50));
    }
});

test("la progression affichée provient exclusivement du palier retourné par le serveur", async () => {
    const f = fixture();
    for (const questions of [10, 20, 30, 40]) {
        f.context.verifierProgression(999, questions, "alice").catch(() => {});
        f.context.currentAuthenticatedAccount.id = "alice";
        const missed = await f.context.verifierProgression(-999, questions, "alice");
        assert.equal(missed.succes, false);
        assert.match(missed.message, /Seuil de progression non atteint/);
        f.setServerMaximum(questions + 10);
        const passed = await f.context.verifierProgression(0, questions, "alice");
        assert.equal(passed.succes, true);
        assert.equal(passed.prochaineEtape, questions + 10);
        assert.equal(f.storage.get("max_unlocked_questions:alice"), String(questions + 10));
    }
    assert.ok(f.calls.every(call => call.path === "/rpc/get_user_progress"));
});

test("les nouveaux seuils correspondent aux notes sur 20 et s'appliquent aux anciens résultats", () => {
    for (const [questions, points, note] of [[10, 24, 12], [20, 52, 13], [30, 84, 14], [40, 120, 15]]) {
        assert.equal(points / (questions * 4) * 20, note);
        assert.match(thresholdsMigration, new RegExp(`greatest\\(high_score_${questions}, score_${questions}\\) >= ${points}`));
        assert.match(thresholdsMigration, new RegExp(`when ${questions} then ${points}`));
    }
    assert.match(thresholdsMigration, /max_unlocked_questions = greatest\(\s*max_unlocked_questions/);
    assert.match(thresholdsMigration, /or completed_50 then 50/);
    assert.match(thresholdsMigration, /from public\.user_progress p where p\.user_id = u\.id/);
    assert.match(thresholdsMigration, /perform public\.reconcile_user_progress_from_results\(\)/);
});

test("la progression est chargée par compte et les erreurs sont propagées", async () => {
    const f = fixture();
    f.setServerMaximum(30);
    await f.context.chargerProgression("alice");
    assert.equal(f.storage.get("max_unlocked_questions:alice"), "30");
    assert.equal(f.buttons[2].disabled, false);
    await assert.rejects(f.context.verifierProgression(24, 10, "bob"), /invalide/);
    f.context.supabaseRestRequest = async () => { throw new Error("réseau"); };
    await assert.rejects(f.context.verifierProgression(24, 10, "alice"), /réseau/);
});

test("le chargement de progression passe par la RPC serveur sans écriture directe du navigateur", async () => {
    const f = fixture();
    f.setServerMaximum(50);
    await f.context.chargerProgression("alice");
    assert.deepEqual(f.calls.map(call => call.path), ["/rpc/get_user_progress"]);
    assert.equal(f.context.progressionMaximum, 50);
    f.buttons.forEach(button => assert.equal(button.disabled, false));
    f.campaign.forEach(button => assert.equal(button.disabled, false));
});

test("la migration globale réconcilie chaque compte ayant des résultats avec son propre identifiant", () => {
    assert.match(backfill, /from auth\.users u[\s\S]*from public\.quiz_results r/);
    assert.match(backfill, /coalesce\(to_jsonb\(r\) ->> 'user_id', to_jsonb\(r\) ->> 'candidate_id'\) = u\.id::text/);
    assert.match(backfill, /set_config\('request\.jwt\.claim\.sub', candidate\.id::text, true\)/);
    assert.match(backfill, /json_build_object\('sub', candidate\.id, 'role', 'authenticated'\)/);
    assert.match(backfill, /perform public\.reconcile_user_progress_from_results\(\)/);
    assert.match(backfill, /set_config\('request\.jwt\.claim\.sub', coalesce\(previous_sub, ''\), true\)/);
    assert.match(backfill, /set_config\('request\.jwt\.claims', coalesce\(previous_claims, ''\), true\)/);
    assert.match(backfill, /^begin;[\s\S]*commit;\s*$/);
});

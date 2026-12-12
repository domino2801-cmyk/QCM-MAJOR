import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(path.join(root, "app.js"), "utf8");

function extractFunction(name) {
    const marker = `async function ${name}(`;
    const start = app.indexOf(marker);
    assert.notEqual(start, -1, `Unable to find ${name}`);
    const bodyStart = app.indexOf("{", app.indexOf(")", start));
    let depth = 0;
    for (let index = bodyStart; index < app.length; index += 1) {
        if (app[index] === "{") depth += 1;
        if (app[index] === "}") depth -= 1;
        if (depth === 0) return app.slice(start, index + 1);
    }
    throw new Error(`Unable to extract ${name}`);
}

function harness({ requestBehavior, results, upserts } = {}) {
    const calls = [];
    let stored = results || [];
    const context = {
        supabase: {},
        currentAuthenticatedAccount: { id: "candidate-1" },
        pendingResultSync: { upserts: upserts || [], deletes: [] },
        getStoredSupabaseSession: () => ({ access_token: "candidate-token" }),
        getResults: () => stored,
        setResults: rows => { stored = rows; },
        persistPendingResultSync() {},
        supabaseRestRequest: async (url, options) => {
            calls.push({ url, options });
            if (requestBehavior) return requestBehavior(url, options, calls);
            return {
                result: { id: "550e8400-e29b-41d4-a716-446655440000", user_id: "candidate-1" },
                progress: { max_unlocked_questions: 20 }
            };
        },
        Set,
        encodeURIComponent,
        String,
        Error
    };
    vm.runInNewContext(extractFunction("flushPendingResultSync"), context);
    return { context, calls, get stored() { return stored; } };
}

const validResult = {
    id: "550e8400-e29b-41d4-a716-446655440000",
    attemptId: "550e8400-e29b-41d4-a716-446655440000",
    candidateId: "candidate-1",
    theme: "all",
    feedbackMode: "exam",
    score: 18,
    correct: 9,
    wrong: 1,
    skipped: 0,
    total: 10,
    synced: false
};

test("la synchronisation demande au serveur de recalculer et d'enregistrer le bilan", async () => {
    const h = harness({ results: [validResult], upserts: ["550e8400-e29b-41d4-a716-446655440000"] });
    await vm.runInNewContext("flushPendingResultSync()", h.context);

    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].url, "/rpc/save_quiz_result");
    assert.equal(h.calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0].options.body)), {
        p_attempt_id: "550e8400-e29b-41d4-a716-446655440000",
        p_theme: "all",
        p_feedback_mode: "exam",
        p_expected_total: 10
    });
    assert.equal("score" in h.calls[0].options.body, false);
    assert.equal("correct" in h.calls[0].options.body, false);
    assert.equal("wrong" in h.calls[0].options.body, false);
    assert.equal(h.stored[0].synced, true);
    assert.deepEqual(h.context.pendingResultSync.upserts, []);
});

test("une réponse serveur non concordante ne marque jamais le résultat comme synchronisé", async () => {
    const h = harness({
        results: [validResult],
        upserts: ["550e8400-e29b-41d4-a716-446655440000"],
        requestBehavior: async () => ({ result: { id: "550e8400-e29b-41d4-a716-446655440001", user_id: "candidate-1" } })
    });
    await assert.rejects(vm.runInNewContext("flushPendingResultSync()", h.context), /n’a pas confirmé/);
    assert.equal(h.stored[0].synced, false);
    assert.deepEqual(h.context.pendingResultSync.upserts, ["550e8400-e29b-41d4-a716-446655440000"]);
});

test("un ancien résultat local sans réponses serveur n'est jamais importé comme résultat officiel", async () => {
    const legacy = { ...validResult, id: "legacy-id", attemptId: null };
    const h = harness({ results: [legacy], upserts: ["legacy-id"] });
    await vm.runInNewContext("flushPendingResultSync()", h.context);
    assert.equal(h.calls.length, 0);
    assert.equal(h.stored[0].synced, false);
    assert.deepEqual(h.context.pendingResultSync.upserts, []);
});

test("une suppression distante reste disponible pour l'administration, sans réautoriser l'écriture candidat", async () => {
    const h = harness({ upserts: [] });
    h.context.pendingResultSync.deletes = ["attempt-to-delete"];
    await vm.runInNewContext("flushPendingResultSync()", h.context);
    assert.equal(h.calls[0].url, '/quiz_results?id=in.("attempt-to-delete")');
    assert.equal(h.calls[0].options.method, "DELETE");
});

test("aucun appel réseau n'est effectué sans session Supabase", async () => {
    const h = harness({ results: [validResult], upserts: ["550e8400-e29b-41d4-a716-446655440000"] });
    h.context.getStoredSupabaseSession = () => null;
    await vm.runInNewContext("flushPendingResultSync()", h.context);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(h.context.pendingResultSync.upserts, ["550e8400-e29b-41d4-a716-446655440000"]);
});

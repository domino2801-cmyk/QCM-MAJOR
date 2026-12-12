import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(path.join(root, "app.js"), "utf8");
const quizEngine = readFileSync(path.join(root, "modules", "quiz-engine", "engine.js"), "utf8");
const start = app.indexOf("async function syncQuestionMutation(");
const end = app.indexOf("\nasync function fetchSupabaseQuestions(", start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);
const syncQuestionMutation = app.slice(start, end);
const fetchStart = end + 1;
const fetchEnd = app.indexOf("\nasync function loadQuestionsFromSupabase(", fetchStart);
const fetchSupabaseQuestions = app.slice(fetchStart, fetchEnd);
const gradeStart = app.indexOf("async function gradeSupabaseQuestionAnswer(");
const gradeEnd = app.indexOf("\nasync function loadQuestionsFromSupabase(", gradeStart);
const gradeSupabaseQuestionAnswer = app.slice(gradeStart, gradeEnd);
const loadStart = fetchEnd + 1;
const loadEnd = app.indexOf("\nfunction toSupabaseResultPayload(", loadStart);
const loadQuestionsFromSupabase = app.slice(loadStart, loadEnd);

test("l’application et le moteur importent la même instance de banque", () => {
    const appBankSpecifier = app.match(/from ["'](\.\/modules\/questions-bank\/index\.js[^"']*)["']/)?.[1];
    const engineBankSpecifier = quizEngine.match(/from ["'](\.\.\/questions-bank\/index\.js[^"']*)["']/)?.[1];

    assert.ok(appBankSpecifier);
    assert.ok(engineBankSpecifier);
    assert.equal(
        path.resolve(root, appBankSpecifier),
        path.resolve(root, "modules", "quiz-engine", engineBankSpecifier)
    );
});

function createHarness(response) {
    const calls = [];
    const context = {
        supabase: {},
        isAdminSession: () => true,
        getStoredSupabaseSession: () => ({ access_token: "admin-token" }),
        supabaseRestRequest: async (...args) => {
            calls.push(args);
            if (response instanceof Error) throw response;
            return response;
        },
        encodeURIComponent,
        String,
        Error
    };
    vm.runInNewContext(`${syncQuestionMutation}`, context);
    return { context, calls };
}

const question = {
    id: "client-generated-id",
    themeId: "0",
    q: "Question test",
    r: ["A", "B", "C", "D"],
    correct: 2
};

test("la création laisse Supabase générer l’identifiant et le récupère", async () => {
    const { context, calls } = createHarness([{ id: 734, active: true }]);

    const result = await context.syncQuestionMutation({ action: "create", question });

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "/question_bank");
    assert.equal(calls[0][1].method, "POST");
    assert.equal(calls[0][1].prefer, "return=representation");
    assert.equal(calls[0][1].body[0].id, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1].body[0])), {
        theme_id: "0",
        question: "Question test",
        answer_1: "A",
        answer_2: "B",
        answer_3: "C",
        answer_4: "D",
        correct_answer: "C"
    });
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { created: true, id: "734" });
});

test("la modification demande la ligne réellement modifiée à Supabase", async () => {
    const { context, calls } = createHarness([{ id: 42 }]);

    const result = await context.syncQuestionMutation({
        action: "update",
        id: "42",
        question
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "/question_bank?id=eq.42");
    assert.equal(calls[0][1].method, "PATCH");
    assert.equal(calls[0][1].prefer, "return=representation");
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { updated: true });
});

test("une modification qui ne touche aucune ligne est signalée comme un échec", async () => {
    const { context } = createHarness([]);

    await assert.rejects(
        context.syncQuestionMutation({ action: "update", id: "missing-id", question }),
        /n’a modifié aucune question/
    );
});

test("une création non confirmée par Supabase est signalée comme un échec", async () => {
    const { context } = createHarness([]);

    await assert.rejects(
        context.syncQuestionMutation({ action: "create", question }),
        /n’a pas confirmé la création/
    );
});

test("une session non administrateur ne peut pas envoyer de mutation de banque", async () => {
    const { context, calls } = createHarness([]);
    context.isAdminSession = () => false;
    await assert.rejects(context.syncQuestionMutation({ action: "create", question }), /session administrateur/);
    assert.equal(calls.length, 0);
});

test("le chargement parcourt toutes les pages de questions Supabase", async () => {
    const calls = [];
    const context = {
        supabase: {},
        isAdminSession: () => false,
        getStoredSupabaseSession: () => ({ access_token: "candidate-token" }),
        supabaseRestRequest: async (query, options) => {
            calls.push({ query, options });
            const offset = Number(query.match(/offset=(\d+)/)?.[1] || 0);
            const count = Math.min(1000, 1002 - offset);
            return Array.from({ length: count }, (_, index) => {
                const id = offset + index + 1;
                return {
                    id,
                    theme_id: "0",
                    question: `Question ${id}`,
                    answer_1: "A",
                    answer_2: "B",
                    answer_3: "C",
                    answer_4: "D",
                    active: true
                };
            });
        },
        String,
        Number,
        Array,
        Promise,
        setTimeout
    };
    vm.runInNewContext(fetchSupabaseQuestions, context);

    const result = await context.fetchSupabaseQuestions();

    assert.equal(calls.length, 2);
    assert.match(calls[0].query, /order=id\.asc&limit=1000&offset=0$/);
    assert.match(calls[1].query, /order=id\.asc&limit=1000&offset=1000$/);
    assert.equal(calls[0].options.accessToken, "candidate-token");
    assert.equal(result.questions.length, 1002);
    assert.equal(result.questions[1001].id, "1002");
    assert.equal(result.questions[1001].correct, undefined);
    assert.doesNotMatch(calls[0].query, /correct_answer/);
});

test("l’administration obtient les corrigés uniquement par RPC paginée", async () => {
    const calls = [];
    const context = {
        supabase: {},
        isAdminSession: () => true,
        getStoredSupabaseSession: () => ({ access_token: "admin-token" }),
        supabaseRestRequest: async (...args) => {
            calls.push(args);
            return [{
                id: "54",
                theme_id: "0",
                question: "Question admin",
                answer_1: "A",
                answer_2: "B",
                answer_3: "C",
                answer_4: "D",
                correct_index: 2,
                active: true
            }];
        },
        String,
        Number,
        Array,
        Promise,
        setTimeout
    };
    vm.runInNewContext(fetchSupabaseQuestions, context);

    const result = await context.fetchSupabaseQuestions();

    assert.equal(calls[0][0], "/rpc/get_admin_question_bank");
    assert.equal(calls[0][1].method, "POST");
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1].body)), { p_limit: 1000, p_offset: 0 });
    assert.equal(result.questions[0].correct, 2);
});

test("la correction renvoie le corrigé uniquement après l’enregistrement de la réponse", async () => {
    const calls = [];
    const context = {
        supabase: {},
        currentAuthenticatedAccount: { id: "candidate-1" },
        currentQuizAttemptId: "550e8400-e29b-41d4-a716-446655440000",
        getStoredSupabaseSession: () => ({ access_token: "candidate-token" }),
        supabaseRestRequest: async (...args) => {
            calls.push(args);
            return { is_correct: false, correct_index: 2, correct_answer: "C" };
        },
        String,
        Number,
        Error
    };
    vm.runInNewContext(gradeSupabaseQuestionAnswer, context);

    const result = await context.gradeSupabaseQuestionAnswer("42", 1);

    assert.deepEqual(JSON.parse(JSON.stringify(result)), { correctIndex: 2, correctAnswer: "C", isCorrect: false });
    assert.equal(calls[0][0], "/rpc/grade_question_answer_feedback");
    assert.equal(calls[0][1].method, "POST");
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1].body)), {
        p_question_id: "42",
        p_selected_index: 1,
        p_attempt_id: "550e8400-e29b-41d4-a716-446655440000"
    });
});

test("une question passée est enregistrée côté serveur dans la même tentative", async () => {
    const calls = [];
    const context = {
        supabase: {},
        currentAuthenticatedAccount: { id: "candidate-1" },
        currentQuizAttemptId: "550e8400-e29b-41d4-a716-446655440000",
        getStoredSupabaseSession: () => ({ access_token: "candidate-token" }),
        supabaseRestRequest: async (...args) => {
            calls.push(args);
            return { is_correct: false, correct_index: 2, correct_answer: "C" };
        },
        String,
        Number,
        Error
    };
    vm.runInNewContext(gradeSupabaseQuestionAnswer, context);

    const result = await context.gradeSupabaseQuestionAnswer("42", null);

    assert.deepEqual(JSON.parse(JSON.stringify(result)), { correctIndex: 2, correctAnswer: "C", isCorrect: false });
    assert.equal(calls[0][1].body.p_selected_index, null);
    assert.equal(calls[0][1].body.p_attempt_id, "550e8400-e29b-41d4-a716-446655440000");
});

test("la nouvelle RPC de corrigé absente ne bloque pas les candidats pendant le déploiement progressif", async () => {
    const calls = [];
    const context = {
        supabase: {},
        currentAuthenticatedAccount: { id: "candidate-1" },
        currentQuizAttemptId: "550e8400-e29b-41d4-a716-446655440000",
        getStoredSupabaseSession: () => ({ access_token: "candidate-token" }),
        supabaseRestRequest: async (...args) => {
            calls.push(args);
            if (args[0] === "/rpc/grade_question_answer_feedback") {
                throw new Error("PGRST202: Could not find the function in the schema cache");
            }
            return false;
        },
        String,
        Number,
        Error
    };
    vm.runInNewContext(gradeSupabaseQuestionAnswer, context);

    const result = await context.gradeSupabaseQuestionAnswer("42", 1);

    assert.deepEqual(JSON.parse(JSON.stringify(result)), { correctIndex: null, correctAnswer: null, isCorrect: false });
    assert.deepEqual(calls.map(call => call[0]), ["/rpc/grade_question_answer_feedback", "/rpc/grade_question_answer"]);
    assert.deepEqual(Object.keys(calls[1][1].body).sort(), ["p_question_id", "p_selected_index"]);
    assert.equal(calls[1][1].body.p_selected_index, 1);
});
test("un chargement Supabase réussi utilise directement la banque distante sans copier la banque locale", async () => {
    const remoteQuestions = [{ id: "1", themeId: "0", q: "Distante", r: ["A", "B", "C", "D"], correct: 0 }];
    let appliedQuestions;
    let seedCalls = 0;
    const context = {
        supabase: {},
        fetchSupabaseQuestions: async () => ({ questions: remoteQuestions }),
        applyRemoteQuestions: questions => { appliedQuestions = questions; },
        syncQuestionMutation: async () => { seedCalls += 1; },
        console,
        questionSourceReady: false
    };
    vm.runInNewContext(loadQuestionsFromSupabase, context);

    const loaded = await context.loadQuestionsFromSupabase();

    assert.equal(loaded, true);
    assert.equal(context.questionSourceReady, true);
    assert.equal(appliedQuestions, remoteQuestions);
    assert.equal(seedCalls, 0);
});

test("une banque distante vide est chargée sans recopier les questions locales", async () => {
    let appliedQuestions;
    let seedCalls = 0;
    const context = {
        supabase: {},
        fetchSupabaseQuestions: async () => ({ questions: [] }),
        applyRemoteQuestions: questions => { appliedQuestions = questions; },
        syncQuestionMutation: async () => { seedCalls += 1; },
        console,
        questionSourceReady: false
    };
    vm.runInNewContext(loadQuestionsFromSupabase, context);

    const loaded = await context.loadQuestionsFromSupabase();

    assert.equal(loaded, true);
    assert.deepEqual(appliedQuestions, []);
    assert.equal(seedCalls, 0);
});

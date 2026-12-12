// =========================================================
// APP.JS — POINT D’ENTRÉE TACTIQUE DE L’APPLICATION BM4
// =========================================================

// Importation des modules (à créer dans /modules/)
import { quizEngine } from "./modules/quiz-engine/index.js";
import { scoring } from "./modules/quiz-engine/scoring.js";
import { questionsBank, getAllQuestions } from "./modules/questions-bank/index.js";
import { getQuestionTheme, reconcileQuestionThemes } from "./modules/questions-bank/theme-concordance.js";
import { showStartupRecoveryState } from "./modules/startup-recovery/index.js";
import { initializeFirstVisitPrompt } from "./modules/first-visit/index.js?v=first-visit-routes-20261108";
import { uiController } from "./modules/ui-controller/index.js";
import {
    buildCandidateSummaries,
    buildCandidateReportPdf,
    renderCandidateDashboard,
    sortByPriority,
    groupCandidateSummaries,
    STATUSES
} from "./modules/candidate-report/index.js?v=admin-results-status-accordion-20261118";
import { setupDoctrineAccess } from "./modules/doctrine-access/index.js?v=doctrine-one-time-handoff-20261127";
import { deleteAdminAccount } from "./modules/admin-account-deletion/index.js";
import {
    reportNotificationsEnabled,
    enableReportNotifications,
    disableReportNotifications,
    testReportNotification
} from "./modules/report-notifications/index.js";

// =========================================================
// VARIABLES D’ÉTAT
// =========================================================

let selectedTheme = null;
let maxQuestions = 0;
let quizFeedbackMode = "training";
let candidateHistoryCategory = "combat";
let reviewItems = [];
let questionTransitionLocked = false;
let displayedQuestion = null;
let currentQuizRunId = 0;
let currentQuizAttemptId = null;
let finalizedQuizRunId = -1;
let quizTimerInterval = null;
let quizTimerDeadline = null;
let expiredQuizRunId = -1;
let questionSourceReady = false;
const pendingSignupStorageKey = "bm4-pending-signup";
const questionStorageKey = "bm4-question-overrides-v2";
const resultsStorageKey = "bm4-results";
const resultsSyncStorageKey = "bm4-results-sync-v1";
const publicRankingStorageKey = "bm4-public-ranking-v1";
const questionHistoryStorageKey = "bm4-question-history";
const supabaseSessionStorageKey = "bm4-supabase-session";
const specialtyLabels = {
    INF: "INF - Infanterie",
    BLD: "BLD - Combat des blindés",
    ART: "ART - Artillerie",
    GEN: "GEN - Génie",
    AER: "AER - Aéromobilité (ALAT)",
    EMP: "EMP - Emploi des forces",
    SIC: "SIC - Systèmes d'information et de communication",
    CYB: "CYB - Cybersécurité et cyberdéfense",
    RENS: "RENS - Renseignement",
    ADM: "ADM - Administration et gestion de soutien",
    GRH: "GRH - Gestion des ressources humaines",
    PBF: "PBF - Pilotage, budget et finances",
    MVT: "MVT - Logistique et transport",
    MAI: "MAI - Maintenance",
    COM: "COM - Communication",
    RHL: "RHL - Restauration, hôtellerie et loisirs",
    EPS: "EPS - Entraînement physique, militaire et sportif",
    SAN: "SAN - Santé",
    FSP: "FSP - Forces spéciales",
    OG: "OG - Officier guide",
    EMIA: "EMIA - École militaire interarmes"
};
const supabaseUrl = typeof document !== "undefined"
    ? document.querySelector('meta[name="supabase-url"]')?.content?.trim() || ""
    : "";
const supabaseAnonKey = typeof document !== "undefined"
    ? document.querySelector('meta[name="supabase-anon-key"]')?.content?.trim() || ""
    : "";
const supabaseProfilesRlsVerified = typeof document !== "undefined"
    ? document.querySelector('meta[name="supabase-profiles-rls"]')?.content?.trim() === "verified"
    : false;
const supabaseAuthListeners = new Set();
const supabase = supabaseUrl && supabaseAnonKey
    ? { auth: {} }
    : null;
let editingQuestionIndex = null;
let authAudioRetry = null;
let currentAuthenticatedAccount = null;
let progressionMaximum = 10;
let currentCandidateEmail = "";
let currentSupabaseSession = null;
let adminDoctrineAccess = null;
let authUiReady = false;
let cachedAccounts = {};
let adminBlockedAccountsLoaded = false;
let adminInactivityReminderIds = new Set();
let adminInactivityReminderDates = new Map();
let adminInactivityReminderError = "";
let resultsCache = [];
let retexSubmitted = false;
let questionReports = [];
const adminPageSize = 25;
const adminListState = {};
let adminActiveSection = null;
const adminScrollPositions = {};
let adminEditorSnapshot = "";
let adminEditorReturnScroll = 0;
let adminRefreshPromise = null;
let adminOperationPending = false;
const pendingAccountStorageCleanupKey = "bm4-admin-pending-storage-cleanup";
let adminDisabledControls = [];
let adminEditingReportId = null;
const adminDraftStorageKey = "bm4-admin-question-draft";
let publicGlobalRankingCache = [];
let publicRankingRefreshPromise = null;
let publicRankingState = "loading";
const profileNotReadyErrorCode = "PROFILE_NOT_READY";
const profileLookupErrorCode = "PROFILE_LOOKUP_FAILED";
const accountBlockedErrorCode = "ACCOUNT_BLOCKED";
let pendingResultSync = {
    upserts: [],
    deletes: []
};
let successAction = () => {
    uiController.switchScreen("auth-screen");
    showAuthView("login");
};
let confirmOverlayResolver = null;

function showConfirmOverlay({ title, message, okLabel = "Confirmer", cancelLabel = "Annuler" }) {
    const overlay = document.getElementById("confirm-overlay");
    if (!overlay) {
        return Promise.resolve(window.confirm(message));
    }

    if (confirmOverlayResolver) {
        confirmOverlayResolver(false);
        confirmOverlayResolver = null;
    }

    document.getElementById("confirm-title").innerText = title;
    document.getElementById("confirm-message").innerText = message;
    document.getElementById("confirm-ok-btn").innerText = okLabel;
    document.getElementById("confirm-cancel-btn").innerText = cancelLabel;
    overlay.classList.remove("hidden");

    return new Promise(resolve => {
        confirmOverlayResolver = resolve;
        document.getElementById("confirm-cancel-btn").focus();
    });
}

function resolveConfirmOverlay(result) {
    const overlay = document.getElementById("confirm-overlay");
    if (overlay) {
        overlay.classList.add("hidden");
    }
    if (confirmOverlayResolver) {
        const resolve = confirmOverlayResolver;
        confirmOverlayResolver = null;
        resolve(result);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("confirm-ok-btn")?.addEventListener("click", () => resolveConfirmOverlay(true));
    document.getElementById("confirm-cancel-btn")?.addEventListener("click", () => resolveConfirmOverlay(false));
    document.getElementById("confirm-overlay")?.addEventListener("click", event => {
        if (event.target === event.currentTarget) {
            resolveConfirmOverlay(false);
        }
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && confirmOverlayResolver) {
            resolveConfirmOverlay(false);
        }
    });
});
const waitingConnectionAudio = new Audio("public/audio/ATTENTE%20CONNECTION.mp3");
waitingConnectionAudio.loop = true;
waitingConnectionAudio.preload = "auto";
const correctAnswerAudio = new Audio("public/audio/BONNE%20REPONSE.mp3");
correctAnswerAudio.preload = "auto";
const incorrectAnswerAudio = new Audio("public/audio/MAUVAISE%20REPONSE.mp3");
incorrectAnswerAudio.preload = "auto";
let explosionAudioContext = null;

async function prepareExplosionAudio() {
    if (!explosionAudioContext) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) {
            throw new Error("Audio Web indisponible dans ce navigateur.");
        }
        explosionAudioContext = new AudioContextClass();
    }
    if (explosionAudioContext.state === "suspended") {
        await explosionAudioContext.resume();
    }
}

async function playExplosionSound() {
    await prepareExplosionAudio();
    const context = explosionAudioContext;
    const duration = 0.8;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
        samples[index] = Math.random() * 2 - 1;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    const gain = context.createGain();
    const start = context.currentTime;
    filter.frequency.setValueAtTime(1800, start);
    filter.frequency.exponentialRampToValueAtTime(80, start + duration);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.45, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(context.destination);
    source.onended = () => {
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
    };
    source.start(start);
    source.stop(start + duration);
}

function getStoredJson(storage, key, fallback) {
    try {
        return JSON.parse(storage.getItem(key) || JSON.stringify(fallback));
    } catch {
        return fallback;
    }
}

function getStoredSupabaseSession() {
    if (currentSupabaseSession) return currentSupabaseSession;

    try {
        const storedSession = window.sessionStorage.getItem(supabaseSessionStorageKey);
        currentSupabaseSession = storedSession ? JSON.parse(storedSession) : null;
    } catch {
        currentSupabaseSession = null;
    }

    return currentSupabaseSession;
}

function setStoredSupabaseSession(session) {
    currentSupabaseSession = session;
    try {
        if (session) {
            window.sessionStorage.setItem(supabaseSessionStorageKey, JSON.stringify(session));
        } else {
            window.sessionStorage.removeItem(supabaseSessionStorageKey);
        }
    } catch {}
}

function clearStoredSupabaseSession() {
    currentSupabaseSession = null;
    try {
        window.sessionStorage.removeItem(supabaseSessionStorageKey);
    } catch {}
}

function buildSupabaseHeaders({ accessToken, withJson = false, extraHeaders = {} } = {}) {
    const headers = {
        apikey: supabaseAnonKey,
        ...extraHeaders
    };

    if (withJson) headers["Content-Type"] = "application/json";
    if (accessToken) headers.Authorization = "Bearer " + accessToken;

    return headers;
}

async function supabaseAuthRequest(path, { method = "GET", body, accessToken, redirect_to } = {}) {
const response = await fetch(`${supabaseUrl}/auth/v1${path}${redirect_to ? (path.includes("?") ? "&" : "?") + "redirect_to=" + encodeURIComponent(redirect_to) : ""}`, {
        method,
        headers: buildSupabaseHeaders({
            accessToken,
            withJson: Boolean(body),
            extraHeaders: {}
        }),
        body: body ? JSON.stringify(body) : undefined
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);

    if (!response.ok) {
        throw new Error(data?.msg || data?.message || data?.error_description || data?.error || `Supabase Auth HTTP ${response.status}`);
    }

    return data;
}

async function supabaseRestRequest(path, { method = "GET", body, accessToken, prefer } = {}) {
    const response = await fetch(`${supabaseUrl}/rest/v1${path}`, {
        method,
        headers: buildSupabaseHeaders({
            accessToken,
            withJson: Boolean(body),
            extraHeaders: {
                Accept: "application/json",
                ...(prefer ? { Prefer: prefer } : {})
            }
        }),
        body: body ? JSON.stringify(body) : undefined
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);

    if (!response.ok) {
        throw new Error(
            data?.details
            || data?.hint
            || data?.message
            || data?.error
            || `Supabase REST HTTP ${response.status}`
        );
    }

    return data;
}

function afficherProgression(maximum) {
    progressionMaximum = [10, 20, 30, 40, 50].includes(maximum) ? maximum : 10;
    document.querySelectorAll(".qty-choice-btn").forEach(button => {
        const locked = Number(button.dataset.qty) > progressionMaximum;
        button.disabled = locked;
        button.title = locked ? "🔒 Palier verrouillé" : "";
        button.classList.toggle("progression-verrouillee", locked);
    });
    ["theme-training-btn", "theme-global-btn"].forEach(id => {
        const button = document.getElementById(id);
        if (!button) return;
        button.disabled = progressionMaximum < 50;
        button.title = button.disabled ? "🔒 Palier 50 verrouillé" : "";
        button.classList.toggle("progression-verrouillee", button.disabled);
    });
}

async function chargerProgression(userId) {
    afficherProgression(10);
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!accessToken || !userId || currentAuthenticatedAccount?.id !== userId) {
        throw new Error("Session candidat indisponible.");
    }
    const progress = await supabaseRestRequest("/rpc/get_user_progress", {
        method: "POST", accessToken, body: {}
    });
    const value = Array.isArray(progress) ? progress[0] : progress;
    if (!value || ![10, 20, 30, 40, 50].includes(value.max_unlocked_questions)) {
        throw new Error("Progression introuvable ou invalide.");
    }
    if (currentAuthenticatedAccount?.id !== userId) return;
    afficherProgression(value.max_unlocked_questions);
    try { localStorage.setItem(`max_unlocked_questions:${userId}`, String(progressionMaximum)); }
    catch (error) { console.warn("Stockage local de la progression indisponible.", error); }
}

async function verifierProgression(scoreObtenu, nbQuestions, userId) {
    if (![10, 20, 30, 40, 50].includes(nbQuestions)
        || !userId || currentAuthenticatedAccount?.id !== userId) {
        throw new Error("Résultat ou session invalide.");
    }
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!accessToken) throw new Error("Session candidat indisponible.");
    const progress = await supabaseRestRequest("/rpc/get_user_progress", {
        method: "POST", accessToken, body: {}
    });
    const value = Array.isArray(progress) ? progress[0] : progress;
    if (!value || ![10, 20, 30, 40, 50].includes(value.max_unlocked_questions)) {
        throw new Error("Progression serveur indisponible.");
    }
    if (currentAuthenticatedAccount?.id !== userId) throw new Error("La session a changé.");
    afficherProgression(value.max_unlocked_questions);
    try { localStorage.setItem(`max_unlocked_questions:${userId}`, String(progressionMaximum)); }
    catch (error) { console.warn("Stockage local de la progression indisponible.", error); }
    if (nbQuestions === 50) return { succes: true, message: "Combat terminé.", prochaineEtape: 50 };
    if (value.max_unlocked_questions > nbQuestions) {
        return { succes: true, message: "Objectif atteint ! Engagement débloqué.", prochaineEtape: value.max_unlocked_questions };
    }
    return { succes: false, message: "Résultat enregistré. Seuil de progression non atteint.", prochaineEtape: nbQuestions };
}

async function submitQuestionReport(question, answers, themeId, details) {
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!supabase || !accessToken || !currentAuthenticatedAccount?.id) {
        throw new Error("Connectez-vous pour signaler une question.");
    }

    await supabaseRestRequest("/question_reports", {
        method: "POST",
        accessToken,
        prefer: "return=minimal",
        body: {
            question_id: question.id == null ? null : String(question.id),
            question_text: question.q,
            answers,
            correct_answer_index: null,
            quiz_theme: String(themeId),
            details: details.trim() || null,
            reporter_id: currentAuthenticatedAccount.id
        }
    });
}

async function fetchSupabaseUser(accessToken) {
    return supabaseAuthRequest("/user", { accessToken });
}

function storeSupabaseSessionFromAuthResponse(data, typeOverride, { persist = true } = {}) {
    if (!data?.access_token) {
        return {
            user: data?.user || null,
            session: null
        };
    }

    const session = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || null,
        expires_in: data.expires_in || null,
        expires_at: data.expires_at || (data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : null),
        token_type: data.token_type || "bearer",
        type: typeOverride || data.type || null,
        user: data.user || null
    };

    if (persist) {
        setStoredSupabaseSession(session);
    }

    return {
        user: session.user,
        session
    };
}

function emitSupabaseAuthStateChange(event, session) {
    supabaseAuthListeners.forEach(listener => listener(event, session));
}

async function syncSupabaseSessionFromUrl() {
    if (!hasSupabaseAuth()) return;

    const hash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
    const hashParams = new URLSearchParams(hash);
    const accessToken = hashParams.get("access_token");

    if (!accessToken) return;

    window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);

    const type = hashParams.get("type");
    const user = await fetchSupabaseUser(accessToken).catch(() => null);
    const session = {
        access_token: accessToken,
        refresh_token: hashParams.get("refresh_token"),
        expires_in: Number(hashParams.get("expires_in") || 0) || null,
        expires_at: Number(hashParams.get("expires_at") || 0) || null,
        token_type: hashParams.get("token_type") || "bearer",
        type,
        user
    };

    setStoredSupabaseSession(session);
    emitSupabaseAuthStateChange(type === "recovery" ? "PASSWORD_RECOVERY" : "SIGNED_IN", session);
}

if (supabase) {
    supabase.auth.signUp = async ({ email, password, options = {} }) => {
        const data = await supabaseAuthRequest("/signup", {
            method: "POST",
            body: {
                email,
                password,
                data: options.data || {}
            }
        });
        const user = data?.user || (data?.access_token ? await fetchSupabaseUser(data.access_token).catch(() => null) : null);
        const stored = storeSupabaseSessionFromAuthResponse({ ...data, user }, undefined, { persist: false });
        return { data: stored, error: null };
    };

    supabase.auth.signInWithPassword = async ({ email, password }) => {
        const data = await supabaseAuthRequest("/token?grant_type=password", {
            method: "POST",
            body: { email, password }
        });
        const user = data?.user || (data?.access_token ? await fetchSupabaseUser(data.access_token).catch(() => null) : null);
        const stored = storeSupabaseSessionFromAuthResponse({ ...data, user });
        emitSupabaseAuthStateChange("SIGNED_IN", stored.session);
        return { data: stored, error: null };
    };

    supabase.auth.verifyOtp = async ({ email, token, type }) => {
        const data = await supabaseAuthRequest("/verify", {
            method: "POST",
            body: { email, token, type }
        });
        const user = data?.user || (data?.access_token ? await fetchSupabaseUser(data.access_token).catch(() => null) : null);
        const stored = storeSupabaseSessionFromAuthResponse({ ...data, user }, type);
        emitSupabaseAuthStateChange("SIGNED_IN", stored.session);
        return { data: stored, error: null };
    };

    supabase.auth.refreshSession = async refreshToken => {
        const data = await supabaseAuthRequest("/token?grant_type=refresh_token", {
            method: "POST",
            body: { refresh_token: refreshToken }
        });
        const user = data?.user || (data?.access_token ? await fetchSupabaseUser(data.access_token).catch(() => null) : null);
        const stored = storeSupabaseSessionFromAuthResponse({ ...data, user });
        emitSupabaseAuthStateChange("TOKEN_REFRESHED", stored.session);
        return { data: stored, error: null };
    };

    supabase.auth.resetPasswordForEmail = async (email, { redirect_to } = {}) => {
        await supabaseAuthRequest("/recover", {
            method: "POST",
            body: { email },
            redirect_to
        });
        return { data: {}, error: null };
    };

    supabase.auth.updateUser = async payload => {
        const session = getStoredSupabaseSession();
        const data = await supabaseAuthRequest("/user", {
            method: "PUT",
            accessToken: session?.access_token,
            body: payload
        });
        const nextSession = {
            ...session,
            user: data.user || session?.user || null
        };
        setStoredSupabaseSession(nextSession);
        return { data, error: null };
    };

    supabase.auth.signOut = async () => {
        const session = getStoredSupabaseSession();
        if (session?.access_token) {
            await supabaseAuthRequest("/logout", {
                method: "POST",
                accessToken: session.access_token
            });
        }
        clearStoredSupabaseSession();
        emitSupabaseAuthStateChange("SIGNED_OUT", null);
        return { error: null };
    };

    supabase.auth.getSession = async () => {
        const session = getStoredSupabaseSession();
        if (!session?.access_token) {
            return { data: { session: null }, error: null };
        }

        const user = await fetchSupabaseUser(session.access_token).catch(() => null);
        if (!user) {
            if (session.refresh_token) {
                try {
                    const refreshed = await supabase.auth.refreshSession(session.refresh_token);
                    return {
                        data: { session: refreshed?.data?.session || null },
                        error: refreshed?.error || null
                    };
                } catch {
                    clearStoredSupabaseSession();
                    return { data: { session: null }, error: null };
                }
            }
            clearStoredSupabaseSession();
            return { data: { session: null }, error: null };
        }

        const updatedSession = { ...session, user };
        setStoredSupabaseSession(updatedSession);
        return { data: { session: updatedSession }, error: null };
    };

    supabase.auth.onAuthStateChange = callback => {
        supabaseAuthListeners.add(callback);
        return {
            data: {
                subscription: {
                    unsubscribe() {
                        supabaseAuthListeners.delete(callback);
                    }
                }
            }
        };
    };
}

function getAccounts() {
    return cachedAccounts;
}

function getPendingSignup() {
    return getStoredJson(sessionStorage, pendingSignupStorageKey, null);
}

function setPendingSignup(payload) {
    sessionStorage.setItem(pendingSignupStorageKey, JSON.stringify(payload));
}

function clearPendingSignup() {
    sessionStorage.removeItem(pendingSignupStorageKey);
}

function getQuestionOverrides() {
    return getStoredJson(localStorage, questionStorageKey, {});
}

function createRecordId() {
    // Plusieurs tables (quiz_results, profiles, global_scores...) exigent un
    // identifiant au format UUID : même en contexte non sécurisé (HTTP), où
    // crypto.randomUUID() est indisponible, l'identifiant généré doit rester
    // un UUID valide pour que la synchronisation Supabase n'échoue pas.
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }

    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0"));
        return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
    }

    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, character => {
        const random = Math.random() * 16 | 0;
        const value = character === "x" ? random : (random & 0x3 | 0x8);
        return value.toString(16);
    });
}

function normalizeResultRecord(rawResult = {}) {
    if (!rawResult || typeof rawResult !== "object") return null;

    const theme = rawResult.theme || "all";
    const savedFeedbackMode = rawResult.feedback_mode || rawResult.feedbackMode;

    return {
        id: rawResult.id || createRecordId(),
        attemptId: rawResult.attempt_id || rawResult.attemptId || null,
        candidateId: rawResult.user_id || rawResult.candidate_id || rawResult.candidateId || "candidat-inconnu",
        label: rawResult.label || rawResult.name || rawResult.email || "Candidat inconnu",
        email: rawResult.email || "",
        name: rawResult.name || "",
        theme,
        feedbackMode: savedFeedbackMode === "exam" || savedFeedbackMode === "training"
            ? savedFeedbackMode
            : theme === "all" ? "exam" : "training",
        score: Number(rawResult.score || 0),
        correct: Number(rawResult.correct || 0),
        wrong: Number(rawResult.wrong || 0),
        skipped: Number(rawResult.skipped || 0),
        total: Number(rawResult.total || 0),
        date: rawResult.date || "",
        createdAt: rawResult.created_at || rawResult.createdAt || "",
        synced: rawResult.synced !== false
    };
}

function normalizePublicRankingRecord(rawResult = {}) {
    if (!rawResult || typeof rawResult !== "object") return null;

    const displayName = typeof rawResult.display_name === "string" && rawResult.display_name.trim()
        ? rawResult.display_name.trim()
        : rawResult.name || rawResult.label || "Candidat inconnu";
    const publicName = typeof displayName === "string" && !displayName.includes("@")
        ? displayName
        : "Pseudo non renseigné";

    return {
        id: rawResult.id || createRecordId(),
        label: publicName,
        email: "",
        name: publicName,
        theme: rawResult.theme || "all",
        score: Number(rawResult.score || 0),
        date: rawResult.date || "",
        createdAt: rawResult.created_at || rawResult.createdAt || ""
    };
}

function setResults(results) {
    resultsCache = results
        .map(normalizeResultRecord)
        .filter(Boolean)
        .sort((first, second) => String(second.createdAt).localeCompare(String(first.createdAt)));
    const localSafeResults = resultsCache.map(result => ({
        ...result,
        email: ""
    }));
    localStorage.setItem(resultsStorageKey, JSON.stringify(localSafeResults));
}

function getResults() {
    return resultsCache;
}

function setPublicGlobalRanking(results) {
    publicGlobalRankingCache = (Array.isArray(results) ? results : [])
        .map(normalizePublicRankingRecord)
        .filter(Boolean)
        .sort((first, second) => {
            const scoreDifference = second.score - first.score;
            if (scoreDifference !== 0) return scoreDifference;
            return String(first.createdAt).localeCompare(String(second.createdAt));
        })
        .slice(0, 3);
    localStorage.setItem(publicRankingStorageKey, JSON.stringify(publicGlobalRankingCache));
}

function getPublicGlobalRanking() {
    return publicGlobalRankingCache;
}

function getQuestionHistory() {
    return getStoredJson(localStorage, questionHistoryStorageKey, {});
}

function normalizeQuestionAnswers(rawAnswers) {
    const toAnswerArray = value => {
        if (Array.isArray(value)) return value;

        if (value && typeof value === "object") {
            const nestedAnswers = value.r
                ?? value.answers
                ?? value.options
                ?? value.responses
                ?? value.reponses
                ?? value["réponses"];
            const nestedAnswerArray = nestedAnswers !== undefined && nestedAnswers !== value
                ? toAnswerArray(nestedAnswers)
                : [];

            const orderedNumericValues = [0, 1, 2, 3].map(index => value[index] ?? value[String(index)]);
            const orderedOneBasedValues = [1, 2, 3, 4].map(index => value[index] ?? value[String(index)]);
            const orderedNamedValues = ["a", "b", "c", "d"].map(key =>
                value[key] ?? value[key.toUpperCase()] ?? value[`answer${key.toUpperCase()}`]
            );
            const orderedLegacyValues = [1, 2, 3, 4].map(index =>
                value[`answer${index}`]
                ?? value[`answer_${index}`]
                ?? value[`option${index}`]
                ?? value[`option_${index}`]
                ?? value[`response${index}`]
                ?? value[`response_${index}`]
                ?? value[`reponse${index}`]
                ?? value[`reponse_${index}`]
            );
            const hasAnswerValue = answer =>
                answer !== undefined && String(answer).trim() !== "";
            const pickAnswerValue = (...candidates) =>
                candidates.find(hasAnswerValue);
            const mergedHumanOrderedValues = [0, 1, 2, 3].map(index =>
                pickAnswerValue(
                    orderedOneBasedValues[index],
                    orderedNamedValues[index],
                    orderedLegacyValues[index],
                    nestedAnswerArray[index]
                )
            );
            const countDefinedAnswers = candidate =>
                candidate.filter(hasAnswerValue).length;

            const conventionCandidates = [
                orderedNumericValues,
                mergedHumanOrderedValues,
                nestedAnswerArray,
                orderedOneBasedValues,
                orderedNamedValues,
                orderedLegacyValues
            ];
            const completeCandidate = conventionCandidates.find(candidate =>
                candidate.every(hasAnswerValue)
            );
            if (completeCandidate) {
                return completeCandidate;
            }

            if (countDefinedAnswers(mergedHumanOrderedValues) >= countDefinedAnswers(orderedNumericValues)
                && mergedHumanOrderedValues.some(hasAnswerValue)) {
                return mergedHumanOrderedValues;
            }

            if (orderedNumericValues.some(hasAnswerValue)) {
                return orderedNumericValues;
            }

            if (mergedHumanOrderedValues.some(hasAnswerValue)) {
                return mergedHumanOrderedValues;
            }

            return Object.values(value);
        }

        if (typeof value === "string") {
            try {
                return toAnswerArray(JSON.parse(value));
            } catch {
                const delimitedAnswers = value
                    .split(/\s*(?:\||;|\n|•)\s*/)
                    .map(answer => answer.trim())
                    .filter(Boolean);
                if (delimitedAnswers.length > 0) {
                    return delimitedAnswers;
                }
            }
        }

        return [];
    };

    return [0, 1, 2, 3].map(index => String(toAnswerArray(rawAnswers)[index] ?? "").trim());
}

function resolveQuestionAnswers(question) {
    const candidateSources = [
        { source: question?.r, priority: 6 },
        { source: question?.answers, priority: 5 },
        { source: question?.options, priority: 4 },
        { source: question?.responses, priority: 3 },
        { source: question?.reponses, priority: 2 },
        { source: question?.["réponses"], priority: 2 },
        { source: question, priority: 1 }
    ];
    let bestAnswers = ["", "", "", ""];
    let bestScore = -1;
    let bestPriority = -1;

    for (const { source, priority } of candidateSources) {
        const answers = normalizeQuestionAnswers(source);
        const score = answers.filter(answer => answer !== "").length;

        if (score > bestScore || (score === bestScore && priority > bestPriority)) {
            bestAnswers = answers;
            bestScore = score;
            bestPriority = priority;
        }

        if (score === 4 && priority === 6) {
            return answers;
        }
    }

    return bestAnswers;
}

function getQuestionPool(themeId) {
    if (themeId === "all") return getAllQuestions();

    const themeIndex = (parseInt(themeId, 10) - 1).toString();
    return questionsBank[themeIndex]?.questions || [];
}

function normalizeQuestionHistoryKey(question) {
    return String(question || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function updateQuestionRotationStatus(themeId) {
    const status = document.getElementById("question-rotation-status");
    if (!status) return;

    const poolKeys = new Set(getQuestionPool(themeId).map(question => normalizeQuestionHistoryKey(question.q)));
    const email = currentAuthenticatedAccount?.email || currentCandidateEmail || "anonymous";
    const history = getQuestionHistory();
    const usedKeys = new Set((history[email]?.[themeId] || [])
        .map(normalizeQuestionHistoryKey)
        .filter(question => poolKeys.has(question)));
    const remaining = Math.max(poolKeys.size - usedKeys.size, 0);

    if (poolKeys.size === 0) {
        status.classList.remove("hidden");
        status.innerText = "Aucune question disponible pour ce thème. Les questions doivent être ajoutées dans l’administration.";
        return;
    }
    if (remaining === 0) {
        status.classList.remove("hidden");
        status.innerText = `Rotation complète : ${poolKeys.size} question(s) déjà utilisées. Un nouveau cycle commencera à la prochaine campagne.`;
        return;
    }
    status.innerText = "";
    status.classList.add("hidden");
}

function updateObjectiveQuestionBadges(email = currentAuthenticatedAccount?.email || currentCandidateEmail || "anonymous") {
    const history = getQuestionHistory();
    document.querySelectorAll(".theme-objective-btn").forEach(button => {
        const themeId = button.dataset.theme;
        const count = button.querySelector(".theme-objective-new-count");
        if (!count) return;

        const poolKeys = new Set(getQuestionPool(themeId).map(question => normalizeQuestionHistoryKey(question.q)));
        const usedKeys = new Set((history[email]?.[themeId] || [])
            .map(normalizeQuestionHistoryKey)
            .filter(question => poolKeys.has(question)));
        const remaining = Math.max(poolKeys.size - usedKeys.size, 0);
        const name = button.querySelector(".theme-objective-name")?.textContent?.trim() || "Zone géographique";

        count.textContent = String(remaining);
        count.title = `${remaining} question(s) inédite(s)`;
        button.setAttribute("aria-label", `${name}, ${remaining} question(s) inédite(s)`);
    });
}

function setConnectionStatus(message = "") {
    const status = document.getElementById("connection-status");
    if (!status) return;
    status.innerText = message;
    status.classList.toggle("hidden", !message);
}

function applyQuestionOverrides() {
    const overrides = getQuestionOverrides();
    Object.entries(overrides).forEach(([themeId, questions]) => {
        if (questionsBank[themeId] && Array.isArray(questions)) {
            questionsBank[themeId].questions = questions.map(question => ({
                id: question.id,
                q: question.q,
                r: normalizeQuestionAnswers(question.r)
            }));
        }
    });
    reconcileQuestionThemes(questionsBank);
}

function applyRemoteQuestions(questions) {
    Object.values(questionsBank).forEach(theme => {
        theme.questions = [];
    });

    questions.forEach(question => {
        if (questionsBank[question.themeId]) {
            const normalizedQuestion = {
                id: question.id,
                q: question.q,
                r: normalizeQuestionAnswers(question.r)
            };
            if (Number.isInteger(question.correct)) {
                normalizedQuestion.correct = question.correct;
            }
            questionsBank[question.themeId].questions.push(normalizedQuestion);
        }
    });
    reconcileQuestionThemes(questionsBank);
}

async function syncQuestionMutation(payload) {
    if (!supabase) return null;

    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!isAdminSession(getStoredSupabaseSession())) {
        throw new Error("Une session administrateur est requise pour modifier la banque.");
    }

    if (payload.action === "seed") {
            const questions = (payload.questions || []).map(question => ({
                id: question.id,
                theme_id: question.themeId,
                question: question.q,
                answer_1: question.r[0] || "",
                answer_2: question.r[1] || "",
                answer_3: question.r[2] || "",
                answer_4: question.r[3] || "",
                correct_answer: question.r[question.correct] || ""
            }));
            if (questions.length === 0) return { seeded: 0 };

            await supabaseRestRequest("/question_bank?on_conflict=id", {
                method: "POST",
                accessToken,
                prefer: "resolution=merge-duplicates,return=minimal",
                body: questions
            });
        return { seeded: questions.length };
    }

    if (payload.action === "create") {
            const question = payload.question;
            const createdRows = await supabaseRestRequest("/question_bank", {
                method: "POST",
                accessToken,
                prefer: "return=representation",
                body: [{
                    theme_id: question.themeId,
                    question: question.q,
                    answer_1: question.r[0] || "",
                    answer_2: question.r[1] || "",
                    answer_3: question.r[2] || "",
                    answer_4: question.r[3] || "",
                    correct_answer: question.r[question.correct] || ""
                }]
            });
        if (!Array.isArray(createdRows) || createdRows.length !== 1 || createdRows[0].id == null) {
            throw new Error("Supabase n’a pas confirmé la création de la question.");
        }
        return { created: true, id: String(createdRows[0].id) };
    }

    if (payload.action === "update") {
            const question = payload.question;
            if (!payload.id) throw new Error("Identifiant Supabase de la question introuvable.");
            const updatedRows = await supabaseRestRequest(`/question_bank?id=eq.${encodeURIComponent(payload.id)}`, {
                method: "PATCH",
                accessToken,
                prefer: "return=representation",
                body: {
                    theme_id: question.themeId,
                    question: question.q,
                    answer_1: question.r[0] || "",
                    answer_2: question.r[1] || "",
                    answer_3: question.r[2] || "",
                    answer_4: question.r[3] || "",
                    correct_answer: question.r[question.correct] || ""
                }
            });
        if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
            throw new Error("Supabase n’a modifié aucune question. Vérifiez son identifiant et vos droits administrateur.");
        }
        return { updated: true };
    }

    if (payload.action === "move") {
        if (!payload.id) throw new Error("Identifiant Supabase de la question introuvable.");
        const updatedRows = await supabaseRestRequest(`/question_bank?id=eq.${encodeURIComponent(payload.id)}`, {
            method: "PATCH",
            accessToken,
            prefer: "return=representation",
            body: { theme_id: payload.themeId }
        });
        if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
            throw new Error("Supabase n’a déplacé aucune question. Vérifiez son identifiant et vos droits administrateur.");
        }
        return { updated: true };
    }

    if (payload.action === "delete") {
            await supabaseRestRequest(`/question_bank?id=eq.${encodeURIComponent(payload.id)}`, {
                method: "DELETE",
                accessToken
            });
        return { deleted: true };
    }

    if (payload.action === "cleanup") {
            const data = await fetchSupabaseQuestions();
            if (!Array.isArray(data.questions)) return { removed: 0 };

            const seen = new Set();
            const duplicateIds = [];
            data.questions.forEach(question => {
                const key = String(question.q || "")
                    .trim()
                    .replace(/\s+/g, " ")
                    .toLowerCase();
                if (!key) return;
                if (seen.has(key)) {
                    duplicateIds.push(question.id);
                    return;
                }
                seen.add(key);
            });

            if (duplicateIds.length > 0) {
                const idsFilter = duplicateIds
                    .map(duplicateId => `"${String(duplicateId).replace(/"/g, "")}"`)
                    .join(",");
                await supabaseRestRequest(`/question_bank?id=in.(${idsFilter})`, {
                    method: "DELETE",
                    accessToken
                });
            }

        return { removed: duplicateIds.length };
    }

    return null;
}

async function fetchSupabaseQuestions() {
    if (!supabase) return { questions: [] };
    const accessToken = getStoredSupabaseSession()?.access_token;
    const pageSize = 1000;
    const questions = [];
    let offset = 0;
    const isAdmin = isAdminSession(getStoredSupabaseSession());

    while (true) {
        let data;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                data = isAdmin
                    ? await supabaseRestRequest("/rpc/get_admin_question_bank", {
                        method: "POST",
                        accessToken,
                        body: { p_limit: pageSize, p_offset: offset }
                    })
                    : await supabaseRestRequest(
                        `/question_bank?select=id,theme_id,question,answer_1,answer_2,answer_3,answer_4,active&active=eq.true&order=id.asc&limit=${pageSize}&offset=${offset}`,
                        { accessToken }
                    );
                break;
            } catch (error) {
                if (attempt === 2) throw error;
                await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
            }
        }
        if (!Array.isArray(data)) {
            throw new Error("Supabase n’a pas renvoyé une page de questions valide.");
        }

        questions.push(...data.map(question => {
            const answers = [question.answer_1, question.answer_2, question.answer_3, question.answer_4]
                .map(answer => String(answer || ""));
            const normalizedQuestion = {
                id: String(question.id),
                themeId: String(question.theme_id),
                q: String(question.question || ""),
                r: answers
            };
            if (isAdmin && Number.isInteger(question.correct_index)
                && question.correct_index >= 0 && question.correct_index <= 3) {
                normalizedQuestion.correct = question.correct_index;
            }
            return normalizedQuestion;
        }));

        if (data.length < pageSize) break;
        offset += pageSize;
    }

    return { questions };
}

async function gradeSupabaseQuestionAnswer(questionId, selectedIndex) {
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!supabase || !accessToken || !currentAuthenticatedAccount?.id) {
        throw new Error("Une connexion active est nécessaire pour corriger la réponse.");
    }
    if (!currentQuizAttemptId || questionId == null || (selectedIndex !== null
        && (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > 3))) {
        throw new Error("La tentative, la question ou la réponse sélectionnée est invalide.");
    }
    const payload = {
        p_question_id: String(questionId),
        p_selected_index: selectedIndex,
        p_attempt_id: currentQuizAttemptId
    };
    let feedback;
    try {
        feedback = await supabaseRestRequest("/rpc/grade_question_answer_feedback", {
            method: "POST", accessToken, body: payload
        });
    } catch (error) {
        const message = String(error?.message || error || "");
        const feedbackRpcUnavailable = /PGRST202|could not find the function|schema cache|HTTP 404/i.test(message);
        if (!feedbackRpcUnavailable) throw error;

        // Déploiement progressif sans interruption : l'ancienne RPC continue de valider la réponse.
        const isCorrect = await supabaseRestRequest("/rpc/grade_question_answer", {
            method: "POST",
            accessToken,
            body: {
                p_question_id: String(questionId),
                p_selected_index: selectedIndex
            }
        });
        if (typeof isCorrect !== "boolean") {
            throw new Error("Le serveur n’a pas renvoyé un résultat de correction valide.");
        }
        return { correctIndex: null, correctAnswer: null, isCorrect };
    }
    if (!feedback || typeof feedback.is_correct !== "boolean"
        || !Number.isInteger(feedback.correct_index)
        || feedback.correct_index < 0 || feedback.correct_index > 3
        || typeof feedback.correct_answer !== "string" || !feedback.correct_answer.trim()) {
        throw new Error("Le serveur n’a pas transmis la correction de cette question.");
    }
    return {
        correctIndex: feedback.correct_index,
        correctAnswer: feedback.correct_answer,
        isCorrect: feedback.is_correct
    };
}
async function loadQuestionsFromSupabase(expectedAccessToken = null) {
    if (!supabase) return false;

    try {
        const data = await fetchSupabaseQuestions();
        if (expectedAccessToken && getStoredSupabaseSession()?.access_token !== expectedAccessToken) {
            throw new Error("La session a changé pendant le chargement des questions.");
        }
        applyRemoteQuestions(data.questions);
        questionSourceReady = true;
        return true;
    } catch (error) {
        console.error("Chargement des questions depuis Supabase impossible", error);
        return false;
    }
}

function isMissingFeedbackModeColumn(error) {
    return /(?:column .*feedback_mode.* does not exist|could not find .*feedback_mode)/i
        .test(String(error?.message || ""));
}

function toSupabaseResultPayload(result, candidateColumn = "user_id", includeFeedbackMode = true) {
    return {
        id: result.id,
        [candidateColumn]: result.candidateId,
        email: result.email,
        name: result.name,
        theme: result.theme,
        ...(includeFeedbackMode ? { feedback_mode: result.feedbackMode } : {}),
        score: result.score,
        correct: result.correct,
        wrong: result.wrong,
        skipped: result.skipped,
        total: result.total,
        created_at: result.createdAt
    };
}

function persistPendingResultSync() {
    localStorage.setItem(resultsSyncStorageKey, JSON.stringify(pendingResultSync));
}

function queueResultUpsert(result) {
    if (!pendingResultSync.upserts.includes(result.id)) {
        pendingResultSync.upserts.push(result.id);
    }
    pendingResultSync.deletes = pendingResultSync.deletes.filter(id => id !== result.id);
    persistPendingResultSync();
}

function queueResultDelete(resultId) {
    pendingResultSync.upserts = pendingResultSync.upserts.filter(id => id !== resultId);
    if (!pendingResultSync.deletes.includes(resultId)) {
        pendingResultSync.deletes.push(resultId);
    }
    persistPendingResultSync();
}

async function flushPendingResultSync() {
    if (!supabase) return;
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!accessToken) return;

    const deleteIds = [...pendingResultSync.deletes];
    if (deleteIds.length > 0) {
        const idsFilter = deleteIds
            .map(resultId => `"${String(resultId).replace(/"/g, "")}"`)
            .join(",");
        await supabaseRestRequest(`/quiz_results?id=in.(${idsFilter})`, {
            method: "DELETE",
            accessToken
        });
        const deletedSet = new Set(deleteIds);
        pendingResultSync.deletes = pendingResultSync.deletes.filter(id => !deletedSet.has(id));
    }

    const upsertIds = [...pendingResultSync.upserts];
    const upsertResults = upsertIds
        .map(resultId => getResults().find(result => result.id === resultId))
        .filter(Boolean);
    const verifiedResults = upsertResults.filter(result => (
        typeof result.attemptId === "string"
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.attemptId)
    ));
    const legacyUnverifiedIds = new Set(
        upsertResults.filter(result => !verifiedResults.includes(result)).map(result => result.id)
    );

    // Les anciens bilans locaux ne contiennent pas les réponses vérifiées :
    // ils restent consultables localement, mais ne sont jamais importés comme résultats officiels.
    if (legacyUnverifiedIds.size > 0) {
        pendingResultSync.upserts = pendingResultSync.upserts.filter(id => !legacyUnverifiedIds.has(id));
    }

    const syncedIds = new Set();
    for (const result of verifiedResults) {
        const saved = await supabaseRestRequest("/rpc/save_quiz_result", {
            method: "POST",
            accessToken,
            body: {
                p_attempt_id: result.attemptId,
                p_theme: String(result.theme),
                p_feedback_mode: result.feedbackMode,
                p_expected_total: result.total
            }
        });
        if (!saved?.result || saved.result.id !== result.attemptId
            || saved.result.user_id !== currentAuthenticatedAccount?.id) {
            throw new Error("Le serveur n’a pas confirmé l’enregistrement du résultat vérifié.");
        }
        syncedIds.add(result.id);
    }

    if (syncedIds.size > 0) {
        setResults(getResults().map(result => (
            syncedIds.has(result.id) ? { ...result, synced: true } : result
        )));
        pendingResultSync.upserts = pendingResultSync.upserts.filter(id => !syncedIds.has(id));
    }
    persistPendingResultSync();
}

async function loadResultsFromSupabase({ throwOnError = false } = {}) {
    if (!supabase) return false;

    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!accessToken) {
        if (throwOnError) throw new Error("Connectez-vous pour charger les résultats.");
        return null;
    }

    try {
        const loadRows = async (candidateColumns, includeFeedbackMode = true) => {
            const rows = [];
            const paginated = isAdminSession(getStoredSupabaseSession());
            for (let offset = 0; ; offset += 250) {
                const selectedColumns = `id,${candidateColumns.join(",")},email,name,theme,${includeFeedbackMode ? "feedback_mode," : ""}score,correct,wrong,skipped,total,created_at`;
                const page = await supabaseRestRequest(
                    `/quiz_results?select=${selectedColumns}&order=created_at.desc${paginated ? `,id.desc&limit=250&offset=${offset}` : ""}`,
                    { accessToken }
                );
                if (!Array.isArray(page)) throw new Error("Réponse des résultats invalide.");
                rows.push(...page);
                if (!paginated || page.length < 250) return rows;
            }
        };
        const loadRowsWithOptionalFeedbackMode = async candidateColumns => {
            try {
                return await loadRows(candidateColumns);
            } catch (error) {
                if (!isMissingFeedbackModeColumn(error)) throw error;
                return loadRows(candidateColumns, false);
            }
        };
        // Le schéma actif de quiz_results utilise user_id (candidate_id
        // n'existe pas dans cette base). Ne pas demander une colonne absente :
        // PostgREST renvoie sinon HTTP 400 à chaque chargement.
        const data = await loadRowsWithOptionalFeedbackMode(["user_id"]);
        if (!Array.isArray(data)) return false;
        const cachedResults = new Map(getResults().map(result => [result.id, result]));
        const remoteResults = data
            .map(row => {
                const result = normalizeResultRecord(row);
                if (!result) return null;
                const cached = cachedResults.get(result.id);
                const hasFeedbackMode = row.feedback_mode === "exam" || row.feedback_mode === "training";
                return {
                    ...result,
                    ...(!hasFeedbackMode && cached ? { feedbackMode: cached.feedbackMode } : {}),
                    synced: true
                };
            })
            .filter(Boolean);
        const pendingDeleteIds = new Set(pendingResultSync.deletes);
        const pendingUpsertIds = new Set(pendingResultSync.upserts);
        const mergedById = new Map();
        remoteResults.forEach(result => {
            if (!pendingDeleteIds.has(result.id)) {
                mergedById.set(result.id, result);
            }
        });
        getResults()
            .filter(result => pendingUpsertIds.has(result.id))
            .forEach(result => {
                if (!pendingDeleteIds.has(result.id)) {
                    mergedById.set(result.id, { ...result, synced: false });
                }
            });
        if (getStoredSupabaseSession()?.access_token !== accessToken) {
            throw new Error("La session a changé pendant le chargement des résultats.");
        }
        setResults([...mergedById.values()]);
        await flushPendingResultSync();
        return true;
    } catch (error) {
        console.warn("Chargement des résultats depuis Supabase impossible.", error);
        if (!throwOnError) return false;
        const syncError = new Error(`Lecture des résultats impossible : ${error?.message || "Supabase a refusé la lecture."}`);
        syncError.cause = error;
        throw syncError;
    }
}

async function loadPublicGlobalRanking({ throwOnError = false } = {}) {
    if (!supabase) {
        publicRankingState = "error";
        return false;
    }

    try {
        const data = await supabaseRestRequest(
            "/rpc/get_public_global_campaign_top3",
            { method: "POST" }
        );
        if (!Array.isArray(data) || data.length > 3 || data.some(row =>
            !row || typeof row.display_name !== "string"
            || typeof row.score !== "number" || !Number.isFinite(row.score)
            || (row.created_at !== null && !Number.isFinite(Date.parse(row.created_at)))
        )) throw new Error("Réponse du Top 3 public invalide.");
        setPublicGlobalRanking(data);
        publicRankingState = "ready";
        return true;
    } catch (error) {
        publicRankingState = "error";
        console.warn("Chargement du Top 3 public indisponible.", error);
        if (!throwOnError) return false;
        const rankingError = new Error(`Lecture du Top 3 public impossible : ${error?.message || "Supabase a refusé la lecture."}`);
        rankingError.cause = error;
        throw rankingError;
    }
}

async function refreshPublicGlobalRanking({ clearOnError = false } = {}) {
    try {
        const loaded = await loadPublicGlobalRanking({ throwOnError: true });
        if (!loaded && clearOnError) {
            setPublicGlobalRanking([]);
        }
        return loaded;
    } catch {
        if (clearOnError) {
            setPublicGlobalRanking([]);
        }
        return false;
    }
}

function refreshVisibleLoginGlobalRanking() {
    if (!hasSupabaseAuth() || publicRankingRefreshPromise) return publicRankingRefreshPromise;

    publicRankingRefreshPromise = refreshPublicGlobalRanking()
        .catch(() => false)
        .then(() => {
            if (!document.getElementById("login-view")?.classList.contains("hidden")) {
                renderGlobalRanking(getResults());
            }
        })
        .finally(() => {
            publicRankingRefreshPromise = null;
        });

    return publicRankingRefreshPromise;
}

async function saveResult(result) {
    const normalizedResult = normalizeResultRecord({ ...result, synced: false });
    const nextResults = [normalizedResult, ...getResults().filter(item => item.id !== normalizedResult.id)];
    setResults(nextResults);
    queueResultUpsert(normalizedResult);
    if (!supabase) return false;
    try {
        await flushPendingResultSync();
    } catch {
        // Conserver le bilan local ; la file retentera la finalisation idempotente.
    }
    return getResults().some(item => item.id === normalizedResult.id && item.synced === true);
}

function updateThemeQuestionCounts() {
    const themeSelect = document.getElementById("theme-select");
    if (!themeSelect) return;

    const themeTitles = {
        1: "Organisation et Commandement",
        2: "Matériels, Armements et Technologies",
        3: "Lois de Programmation Militaire",
        4: "Opérations Extérieures",
        5: "Histoire & Traditions",
        6: "Implantation des unités"
    };

    Object.entries(themeTitles).forEach(([themeId, label]) => {
        const option = [...themeSelect.options].find(entry => entry.value === themeId);
        if (!option) return;

        option.textContent = label;
    });
}

function hasSupabaseAuth() {
    if (!supabase) return false;

    try {
        const url = new URL(supabaseUrl);
        return url.protocol === "https:" || url.protocol === "http:";
    } catch {
        return false;
    }
}

function normalizeEmail(email) {
    return email.trim().toLowerCase();
}

function decodeJwtClaims(accessToken) {
    try {
        const encodedPayload = accessToken?.split(".")?.[1];
        if (!encodedPayload) return null;

        const normalizedPayload = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
        const paddedPayload = normalizedPayload.padEnd(normalizedPayload.length + ((4 - normalizedPayload.length % 4) % 4), "=");
        return JSON.parse(atob(paddedPayload));
    } catch {
        return null;
    }
}

function isAdminSession(session) {
    const claims = decodeJwtClaims(session?.access_token);
    const appMetadata = claims?.app_metadata || {};
    return claims?.role === "admin" || appMetadata.role === "admin"
        || [true, "true", "1"].includes(appMetadata.bm4_admin);
}

function isAdminUser(user, session = getStoredSupabaseSession()) {
    return isAdminSession(session) || user?.app_metadata?.role === "admin"
        || [true, "true", "1"].includes(user?.app_metadata?.bm4_admin);
}

function formatSpecialtyLabel(specialty) {
    return specialtyLabels[specialty] || specialty || "Spécialité non renseignée";
}

function configureCentreForAccount(account) {
    const isOds = String(account?.concours || "").trim().toUpperCase() === "ODS";
    const isGuide = String(account?.specialty || "").trim().toUpperCase() === "OG";
    const centreScreen = document.getElementById("centre-screen");
    const centreTitle = document.getElementById("centre-title");
    const forumLink = document.getElementById("centre-forum-link");
    const quizButton = document.getElementById("centre-quiz-btn");

    if (centreTitle) {
        centreTitle.textContent = isOds || isGuide
            ? "Centre d'entraînement au combat"
            : "Centre d'entraînement au combat du BM4";
    }
    if (centreScreen) centreScreen.dataset.concours = isOds ? "ODS" : "BM4";
    if (forumLink) forumLink.hidden = isOds;
    if (quizButton) quizButton.hidden = isGuide;
}

function configureForumForAccount(account) {
    const forumLink = document.getElementById("centre-forum-link");
    if (!forumLink) return;

    const isGuide = String(account?.specialty || "").trim().toUpperCase() === "OG";
    const descriptions = forumLink.querySelectorAll("small");
    forumLink.href = isGuide
        ? "https://tchap.gouv.fr/#/room/#OfficierGuideBM4P2yzPcSsKUh:agent.intradef.tchap.gouv.fr?via=agent.intradef.tchap.gouv.fr"
        : "https://tchap.gouv.fr/#/room/#Bm4QCArLJuiyp:agent.intradef.tchap.gouv.fr";

    if (descriptions.length < 2) return;
    descriptions[0].textContent = isGuide
        ? "Un forum d'échange pour les officiers guide BM4"
        : "Un forum d'échange pour les candidats BM4";
    descriptions[1].textContent = isGuide
        ? 'Lors de votre premier accès, présentez-vous ainsi : "Grade" "Nom" et "Régiment".'
        : 'Lors de votre premier accès, présentez-vous ainsi : ADC "Nom" du "Régiment" spécialité "XXX".';
}

function getCandidateLabel(account, candidateId) {
    const normalizedCandidateId = String(candidateId || "candidat-inconnu");
    return account?.name || `Candidat ${normalizedCandidateId.slice(0, 8)}`;
}

function clearAuthMessages() {
    [
        "login-message",
        "register-message",
        "otp-message",
        "reset-request-message",
        "reset-password-message",
        "admin-message"
    ].forEach(id => setAuthMessage(id, ""));
}

function cacheAccount(account) {
    if (!account?.email) return;

    cachedAccounts[account.email] = {
        id: account.id || cachedAccounts[account.email]?.id || null,
        email: account.email,
        name: account.name || "",
        specialty: account.specialty || "",
        blocked: account.blocked ?? cachedAccounts[account.email]?.blocked ?? false,
        concours: account.concours || "BM4",
        voie: account.voie || null,
        annee: account.annee || null,
        createdAt: account.createdAt || cachedAccounts[account.email]?.createdAt || ""
    };
}

function getRecoveryRedirectUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set("auth", "recovery");
    url.hash = "";
    return url.toString();
}

function isRecoveryModeFromUrl() {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get("auth") === "recovery") return true;

    const hash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
    const hashParams = new URLSearchParams(hash);
    return hashParams.get("type") === "recovery";
}

function clearRecoveryUrlState() {
    const url = new URL(window.location.href);
    url.searchParams.delete("auth");
    url.hash = "";
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
}

function getSupabaseConfigMessage() {
    if (!supabaseUrl || !supabaseAnonKey) {
        return "Configuration Supabase manquante. Renseignez les balises meta de connexion.";
    }

    try {
        const url = new URL(supabaseUrl);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
            throw new Error("invalid protocol");
        }
    } catch {
        return "Configuration Supabase invalide. Vérifiez la balise meta `supabase-url` avant de réessayer.";
    }

    return "";
}

function buildAccountFromUser(user, fallback = {}) {
    return {
        id: user?.id || fallback.id || null,
        email: normalizeEmail(user?.email || fallback.email || ""),
        name: user?.user_metadata?.name || fallback.name || "",
        specialty: user?.user_metadata?.specialty || fallback.specialty || "",
        annee: Number(user?.user_metadata?.annee || fallback.annee || 0) || null,
        concours: user?.user_metadata?.concours || fallback.concours || "BM4",
        voie: user?.user_metadata?.voie || fallback.voie || null
    };
}

async function fetchProfileForUser(user) {
    const fallback = buildAccountFromUser(user);

    if (!supabase || !user) {
        return {
            account: fallback,
            profileMissing: true
        };
    }

    try {
        const query = new URLSearchParams({
            id: `eq.${user.id}`,
            select: "id,email,name,speciality,specialite,concours,voie,annee"
        });
        const data = await supabaseRestRequest(`/profiles?${query.toString()}`, {
            accessToken: getStoredSupabaseSession()?.access_token
        });
        const profile = Array.isArray(data) ? data[0] : null;

        if (!profile) {
            return {
                account: fallback,
                profileMissing: true
            };
        }

        return {
            account: {
                ...fallback,
                id: profile.id || fallback.id,
                email: normalizeEmail(profile.email || fallback.email || ""),
                name: profile.name || fallback.name,
                specialty: profile.specialite || profile.speciality || fallback.specialty,
                annee: Number(profile.annee || fallback.annee || 0) || null,
                concours: profile.concours || fallback.concours || "BM4",
                voie: profile.voie || null
            },
            profileMissing: false
        };
    } catch {
        return {
            account: fallback,
            profileStatus: "error"
        };
    }
}

async function isCurrentAccountBlocked(accessToken = getStoredSupabaseSession()?.access_token) {
    if (!supabase || !accessToken) throw new Error("Session candidat indisponible.");
    const blocked = await supabaseRestRequest("/rpc/is_current_account_blocked", {
        method: "POST",
        accessToken,
        body: {}
    });
    if (typeof blocked !== "boolean") {
        throw new Error("Réponse de vérification du blocage invalide.");
    }
    return blocked;
}

async function upsertProfileForUser(user, profile = {}, accessToken = getStoredSupabaseSession()?.access_token) {
    const account = buildAccountFromUser(user, profile);

    if (supabase && user?.id) {
        if (!supabaseProfilesRlsVerified) {
            throw new Error("Configuration Supabase incomplète : confirmez la protection RLS du profil avant l’activation.");
        }

        const profileBase = {
            id: user.id,
            email: account.email,
            name: account.name,
            pseudo: account.name,
            annee: account.annee || null,
            concours: account.concours || "BM4",
            voie: account.voie || null
        };
        const profileRequest = payload => supabaseRestRequest("/profiles?on_conflict=id", {
            method: "POST",
            accessToken,
            prefer: "resolution=merge-duplicates,return=representation",
            body: [payload]
        });

        try {
            await profileRequest({
                ...profileBase,
                speciality: account.specialty,
                specialite: account.specialty
            });
        } catch (primaryError) {
            try {
                await profileRequest({
                    ...profileBase,
                    specialty: account.specialty,
                    specialite: account.specialty
                });
            } catch {
                throw primaryError;
            }
        }
    }

    cacheAccount(account);
    return account;
}

async function finalizeAuthenticatedUser(user, fallback = {}, session = getStoredSupabaseSession()) {
    if (isAdminSession(session)) {
        currentAuthenticatedAccount = buildAccountFromUser(user, fallback);
        currentCandidateEmail = "";
        if (await adminDoctrineAccess?.launchPreparedAdmin?.()) return;
        showAdminApp();
        const adminStatus = document.getElementById("admin-doctrine-status");
        if (adminStatus) {
            adminStatus.textContent = "L’ouverture directe de l’Armoire a été bloquée. Utilisez le bouton « Ouvrir l’espace administrateur » ci-dessous.";
        }
        return;
    }

    adminDoctrineAccess?.cancelPreparedAdminLaunch?.();
    let accountBlocked;
    try {
        accountBlocked = await isCurrentAccountBlocked(session?.access_token);
    } catch {
        const error = new Error("Vérification du statut du compte impossible.");
        error.code = profileLookupErrorCode;
        throw error;
    }
    if (accountBlocked) {
        const error = new Error("Ce compte est bloqué.");
        error.code = accountBlockedErrorCode;
        throw error;
    }

    const { account, profileMissing, profileStatus } = await fetchProfileForUser(user);
    if (profileStatus === "error") {
        const error = new Error("Lecture du profil candidat indisponible.");
        error.code = profileLookupErrorCode;
        throw error;
    }
    if (profileMissing) {
        try {
            const repairedAccount = await upsertProfileForUser(user, fallback);
            currentCandidateEmail = repairedAccount.email;
            currentAuthenticatedAccount = repairedAccount;
            await showAuthenticatedApp(repairedAccount.email, repairedAccount);
            return;
        } catch {
            const error = new Error("Profil candidat non finalisé.");
            error.code = profileNotReadyErrorCode;
            throw error;
        }
    }
    const mergedAccount = {
        ...fallback,
        ...account,
        email: normalizeEmail(fallback.email || account.email || user?.email || "")
    };

    currentCandidateEmail = mergedAccount.email;
    currentAuthenticatedAccount = mergedAccount;
    cacheAccount(mergedAccount);
    await showAuthenticatedApp(mergedAccount.email, mergedAccount);
}

async function handleProfileNotReady(messageId, user = getStoredSupabaseSession()?.user, session = getStoredSupabaseSession()) {
    currentAuthenticatedAccount = null;
    currentCandidateEmail = "";
    if (!isAdminUser(user, session)) {
        await supabase?.auth.signOut().catch(() => {});
    }
    showAuthView("login");
    setAuthMessage(
        messageId,
        "Votre profil candidat n’est pas encore finalisé. Terminez d’abord l’inscription et la vérification OTP."
    );
}

async function handleBlockedAccount(messageId) {
    currentAuthenticatedAccount = null;
    currentCandidateEmail = "";
    await supabase?.auth.signOut().catch(() => {});
    showAuthView("login");
    setAuthMessage(messageId, "Ce compte est bloqué. Contactez un administrateur.");
}

function handleProfileLookupFailure(messageId) {
    currentAuthenticatedAccount = null;
    currentCandidateEmail = "";
    showAuthView("login");
    setAuthMessage(
        messageId,
        "Impossible de vérifier votre profil candidat pour le moment. Réessayez dans quelques instants."
    );
}

function setAuthMessage(id, message) {
    const messageNode = document.getElementById(id);
    if (!messageNode) return;
    messageNode.innerText = message;
}

let startupProgressTimer = null;
let startupLoadingHidden = false;

function startStartupProgress() {
    const startupLoading = document.getElementById("startup-loading");
    if (!startupLoading) return;

    let progress = 8;
    startupLoading.style.setProperty("--splash-progress", String(progress / 100));
    startupProgressTimer = window.setInterval(() => {
        progress = Math.min(progress + (progress < 70 ? 4 : 1), 92);
        startupLoading.style.setProperty("--splash-progress", String(progress / 100));
    }, 180);
}

function hideStartupLoading() {
    const startupLoading = document.getElementById("startup-loading");
    if (!startupLoading || startupLoadingHidden) return;

    startupLoadingHidden = true;
    if (startupProgressTimer) {
        window.clearInterval(startupProgressTimer);
        startupProgressTimer = null;
    }
    startupLoading.style.setProperty("--splash-progress", "1");
    window.setTimeout(() => {
        startupLoading.classList.add("startup-loading-hidden");
    }, 1000);
}

function getRegisterValidationMessage(field) {
    if (!field?.validity) {
        return "Vérifiez les champs du formulaire d’inscription.";
    }

    if (field.validity.valueMissing) {
        if (field.id === "register-pseudo") return "Le pseudo candidat est requis.";
        if (field.id === "register-email") return "L’adresse mail du candidat est requise.";
        if (field.id === "register-password") return "Le code de reconnaissance du candidat est requis.";
        if (field.id === "register-concours") return "Sélectionnez un concours avant de créer le compte.";
        if (field.id === "register-voie") return "Sélectionnez une voie pour ce concours.";
        if (field.id === "register-annee") return "Saisissez une année de session BM4 valide.";
        if (field.id === "register-specialty") return "Sélectionnez une spécialité pour ce concours avant de créer le compte.";
        if (field.id === "register-specialty-other") return "Précisez votre spécialité avant de créer le compte.";
    }

    if (["rangeOverflow", "rangeUnderflow", "stepMismatch"].some(constraint => field.validity[constraint]) &&
        field.id === "register-annee") {
        return "Saisissez une année de session BM4 valide.";
    }

    if (field.validity.typeMismatch && field.id === "register-email") {
        return "Renseignez une adresse mail valide.";
    }

    if (field.validity.tooShort && field.id === "register-password") {
        return `Le code de reconnaissance doit contenir au moins ${field.minLength || 12} caractères.`;
    }

    if (field.validity.badInput) {
        return "Corrigez la valeur saisie avant de créer le compte.";
    }

    return field.validationMessage || "Vérifiez les informations saisies avant de créer le compte.";
}

function getFirstInvalidRegisterField(registerForm) {
    return [...registerForm.elements]
        .filter(element => element?.validity)
        .find(element => !element.validity.valid) || null;
}

function initializeRegisterFormValidation() {
    const registerForm = document.getElementById("register-form");
    if (!registerForm) return;
    registerForm.noValidate = true;

    const registerPassword = document.getElementById("register-password");
    const passwordRuleItems = [...(document.querySelectorAll("#register-password-rules [data-password-rule]") || [])];
    const updatePasswordRules = () => {
        if (!registerPassword) return;
        const value = registerPassword.value;
        const normalized = value.toLocaleLowerCase("fr");
        const commonWeakValues = new Set([
            "123456", "12345678", "123456789", "1234567890", "azerty", "azertyuiop",
            "qwerty", "qwertyuiop", "password", "motdepasse", "admin", "bienvenue"
        ]);
        const hasPredictableSequence = /(?:0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|erty|azerty)/i.test(value)
            || /(.)\1{3,}/i.test(value);
        const rules = {
            length: value.length >= 12,
            uppercase: /[A-Z]/.test(value),
            lowercase: /[a-z]/.test(value),
            number: /[0-9]/.test(value),
            special: /[^A-Za-z0-9\s]/.test(value),
            spaces: !/\s/.test(value),
            weak: value.length > 0 && !commonWeakValues.has(normalized) && !hasPredictableSequence
        };
        const failedRules = passwordRuleItems
            .filter(item => !rules[item.dataset.passwordRule])
            .map(item => item.querySelector("span:last-child")?.textContent?.trim() || item.dataset.passwordRule);
        passwordRuleItems.forEach(item => {
            const passed = Boolean(rules[item.dataset.passwordRule]);
            item.classList.toggle("is-valid", passed);
            item.classList.toggle("is-invalid", value.length > 0 && !passed);
            const icon = item.querySelector(".password-rule-icon");
            if (icon) icon.textContent = passed ? "✓" : "○";
        });
        const indicator = document.getElementById("register-password-indicator");
        const passwordIsValid = value.length > 0 && failedRules.length === 0;
        if (indicator) {
            indicator.classList.toggle("is-valid", passwordIsValid);
            indicator.classList.toggle("is-invalid", value.length > 0 && !passwordIsValid);
            indicator.textContent = !value ? "○" : passwordIsValid ? "✓" : "✕";
            indicator.setAttribute("aria-label", !value ? "Code non vérifié" : passwordIsValid ? "Code conforme" : "Code non conforme");
            indicator.title = !value ? "Saisissez votre code" : passwordIsValid ? "Code conforme" : "Code non conforme";
        }
        const status = document.getElementById("register-password-status");
        if (status) {
            status.classList.toggle("is-valid", value.length > 0 && failedRules.length === 0);
            status.classList.toggle("is-invalid", value.length > 0 && failedRules.length > 0);
            status.textContent = !value
                ? "Saisissez votre code : les critères non remplis seront indiqués ici."
                : failedRules.length === 0
                    ? "Code conforme : tous les critères sont respectés."
                    : "Code non conforme — à corriger : " + failedRules.join(" ; ") + ".";
        }
    };
    const passwordToggle = document.getElementById("register-password-toggle");
    if (registerPassword && passwordToggle) {
        const eyeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
        const eyeOffIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a15 15 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 4-.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        passwordToggle.type = "button";
        passwordToggle.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            const showPassword = registerPassword.getAttribute("type") === "password";
            registerPassword.setAttribute("type", showPassword ? "text" : "password");
            passwordToggle.innerHTML = showPassword ? eyeOffIcon : eyeIcon;
            passwordToggle.setAttribute("aria-label", showPassword ? "Masquer le code de reconnaissance" : "Afficher le code de reconnaissance");
            passwordToggle.setAttribute("aria-pressed", showPassword ? "true" : "false");
            passwordToggle.title = showPassword ? "Masquer le code" : "Afficher le code";
        });
    }
    if (registerPassword) {
        registerPassword.addEventListener("input", updatePasswordRules);
        updatePasswordRules();
    }

    const specialtySelect = document.getElementById("register-specialty");
    const specialtyOtherInput = document.getElementById("register-specialty-other");
    const concoursSelect = document.getElementById("register-concours");
    const voieSelect = document.getElementById("register-voie");
    const voieLabel = document.getElementById("register-voie-label");
    const specialtyLabel = document.getElementById("register-specialty-label");
    const anneeField = document.getElementById("register-annee");
    const anneeLabel = registerForm.querySelector('label[for="register-annee"]');
    const bm4SpecialtyOptions = specialtySelect
        ? [...specialtySelect.options].slice(1).map(option => [option.value, option.textContent])
        : [];
    const specialtyOptions = {
        BM4: bm4SpecialtyOptions,
        ODS: {
            COA: [
                ["AER", "AER"], ["ART", "ART"], ["BLD", "BLD"],
                ["BLD LEG", "BLD LEG"], ["GEN", "GEN"], ["GEN LEG", "GEN LEG"],
                ["INF", "INF"], ["INF LEG", "INF LEG"], ["RGE", "RGE"],
                ["MAI", "MAI"], ["MMA", "MMA"], ["MVT", "MVT"], ["NBC", "NBC"],
                ["SEC", "SEC"], ["SIC", "SIC"]
            ],
            CTA: [
                ["EPS", "EPS"], ["GRH", "GRH"], ["PBF", "PBF"], ["RGE", "RGE"],
                ["RHL", "RHL"], ["SIC", "SIC"], ["TOI", "TOI"], ["COM", "COM"]
            ]
        },
        EMIA: {
            EPREUVES: [
                ["SI", "Sciences (SI)"],
                ["SES", "Sciences économiques et sociales (SES)"],
                ["L", "Lettres (L)"]
            ],
            TITRES: [["OTHER", "Autre (à préciser)"]]
        }
    };
    const voieOptions = {
        ODS: [["COA", "COA — Corps des officiers des armes"], ["CTA", "CTA — Corps technique et administratif"]],
        EMIA: [["EPREUVES", "Admission sur épreuves"], ["TITRES", "Admission sur titres"]]
    };
    const updateContestFields = () => {
        if (!concoursSelect || !voieSelect || !specialtySelect) return;
        const concours = concoursSelect.value || "BM4";
        const voies = voieOptions[concours] || [];
        if (voieLabel) voieLabel.hidden = voies.length === 0;
        voieSelect.hidden = voies.length === 0;
        voieSelect.required = voies.length > 0;
        const previousVoie = voieSelect.value;
        voieSelect.replaceChildren(new Option("Sélectionner une voie", ""));
        voies.forEach(([value, label]) => voieSelect.add(new Option(label, value)));
        if (voies.some(([value]) => value === previousVoie)) {
            voieSelect.value = previousVoie;
        }

        const previousSpecialty = specialtySelect.value;
        specialtySelect.replaceChildren(new Option("Sélectionner une spécialité", ""));
        const contestSpecialties = concours === "ODS" || concours === "EMIA"
            ? (specialtyOptions[concours][voieSelect.value] || [])
            : (specialtyOptions[concours] || specialtyOptions.BM4);
        contestSpecialties.forEach(([value, label]) => {
            specialtySelect.add(new Option(label, value));
        });
        if ([...specialtySelect.options].some(option => option.value === previousSpecialty)) {
            specialtySelect.value = previousSpecialty;
        }
        specialtyLabel.textContent = concours === "BM4" ? "Spécialité BM4" :
            concours === "ODS" ? "Domaine de spécialité ODS" : "Domaine de spécialité EMIA";
        if (anneeField) anneeField.required = true;
        if (anneeLabel) {
            anneeLabel.textContent = concours === "BM4" ? "Année de session BM4" : "Année de session";
        }
        specialtySelect.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (concoursSelect && voieSelect) {
        concoursSelect.addEventListener("change", updateContestFields);
        voieSelect.addEventListener("change", updateContestFields);
        updateContestFields();
    }
    if (specialtySelect && specialtyOtherInput) {
        const syncSpecialtyOtherVisibility = () => {
            const isOther = specialtySelect.value === "OTHER";
            specialtyOtherInput.classList.toggle("hidden", !isOther);
            specialtyOtherInput.required = isOther;
            if (!isOther) {
                specialtyOtherInput.value = "";
            }
        };
        specialtySelect.addEventListener("change", syncSpecialtyOtherVisibility);
        syncSpecialtyOtherVisibility();
    }

    const syncRegisterMessage = () => {
        const fields = [...registerForm.elements].filter(field =>
            field?.willValidate && !field.disabled && !field.hidden && !field.classList?.contains("hidden")
        );
        fields.forEach(field => {
            if (field.validity.valid) {
                field.classList.remove("register-field-invalid");
                field.removeAttribute("aria-invalid");
            }
        });
        if (!getFirstInvalidRegisterField(registerForm)) {
            setAuthMessage("register-message", "");
        }
    };

    registerForm.addEventListener("input", syncRegisterMessage);
    registerForm.addEventListener("change", syncRegisterMessage);
}

function getRequiredElement(id, messageId, errorMessage) {
    const element = document.getElementById(id);
    if (element) return element;

    if (messageId && errorMessage) {
        setAuthMessage(messageId, errorMessage);
    }
    return null;
}

function getRequiredFormElement(form, fieldName, messageId, errorMessage) {
    const directMatch = form?.elements?.namedItem?.(fieldName);
    const fallbackMatch = [...(form?.elements || [])]
        .find(element => element?.name === fieldName || element?.id === `register-${fieldName}`);
    const element = directMatch || fallbackMatch || null;

    if (element) return element;

    if (messageId && errorMessage) {
        setAuthMessage(messageId, errorMessage);
    }
    return null;
}

function setAuthAudioPlaying(playing) {
    if (playing) {
        waitingConnectionAudio.play().catch(() => {
            if (authAudioRetry) return;

            const resumeAudio = () => {
                authAudioRetry = null;
                waitingConnectionAudio.play().catch(() => {});
                document.removeEventListener("pointerdown", resumeAudio);
                document.removeEventListener("keydown", resumeAudio);
            };
            authAudioRetry = resumeAudio;
            document.addEventListener("pointerdown", resumeAudio, { once: true });
            document.addEventListener("keydown", resumeAudio, { once: true });
        });
        return;
    }

    if (authAudioRetry) {
        document.removeEventListener("pointerdown", authAudioRetry);
        document.removeEventListener("keydown", authAudioRetry);
        authAudioRetry = null;
    }
    waitingConnectionAudio.pause();
    waitingConnectionAudio.currentTime = 0;
}

function playAnswerSound(isCorrect) {
    const answerAudio = isCorrect ? correctAnswerAudio : incorrectAnswerAudio;
    answerAudio.currentTime = 0;
    answerAudio.play().catch(() => {});
}

function setCandidateHistoryStatus(message) {
    ["candidate-history-status", "candidate-history-sync-status"].forEach(id => {
        const element = document.getElementById(id);
        if (element) element.innerText = message;
    });
}

async function refreshCandidateHistory(account) {
    const isCurrentCandidate = () => currentAuthenticatedAccount?.id === account.id
        && currentCandidateEmail === account.email;
    if (!isCurrentCandidate()) return;
    setCandidateHistoryStatus("Actualisation de votre historique…");
    try {
        if (!getStoredSupabaseSession()?.access_token) {
            throw new Error("Session candidat indisponible.");
        }
        const loaded = await loadResultsFromSupabase({ throwOnError: true });
        if (!loaded) throw new Error("Réponse de l’historique indisponible.");
        if (!isCurrentCandidate()) return;
        renderCandidateHistory(
            getResults(),
            String(account.id || account.email),
            account.email,
            Number(document.getElementById("candidate-history-period")?.value || 0)
        );
        setCandidateHistoryStatus("");
    } catch (error) {
        console.warn("Actualisation de l’historique candidat indisponible.", error);
        if (!isCurrentCandidate()) return;
        setCandidateHistoryStatus("Actualisation de l’historique impossible. Les résultats déjà chargés restent disponibles ; reconnectez-vous pour réessayer.");
    }
}

async function recordQcmVisit() {
    const accountId = currentAuthenticatedAccount?.id;
    let session = getStoredSupabaseSession();
    if (!accountId || !session?.access_token || isAdminSession(session)) return;
    try {
        if (session.refresh_token && session.expires_at && session.expires_at <= Date.now() / 1000 + 60) {
            session = (await supabase.auth.refreshSession(session.refresh_token)).data?.session;
        }
        if (!session?.access_token || currentAuthenticatedAccount?.id !== accountId
            || session.user?.id !== accountId || isAdminSession(session)) return;
        await supabaseRestRequest("/rpc/record_qcm_visit", {
            method: "POST", accessToken: session.access_token, body: {}
        });
    } catch (error) {
        console.warn("Enregistrement de la visite QCM impossible.", error);
    }
}

function showAuthenticatedApp(email, account = getAccounts()[email] || {}) {
    configureCentreForAccount(account);
    configureForumForAccount(account);
    void recordQcmVisit();
    const progressionStatus = document.getElementById("progression-status");
    if (progressionStatus) progressionStatus.textContent = "";
    if (typeof chargerProgression === "function") void chargerProgression(account.id).catch(error => {
        console.warn("Chargement de la progression impossible.", error);
        const status = document.getElementById("progression-status");
        if (status && currentAuthenticatedAccount?.id === account.id) {
            status.textContent = "Progression indisponible. Reconnectez-vous pour réessayer.";
        }
    });
    setAuthAudioPlaying(false);
    updateObjectiveQuestionBadges(email);
    const welcomeMessage = document.getElementById("theme-welcome-message");
    if (welcomeMessage) {
        welcomeMessage.innerText = `Bienvenue ${account.name || "Candidat"} au CENTAC du BM4`;
    }
    const accountSummary = document.getElementById("account-summary");
    if (accountSummary) {
        accountSummary.innerText =
            `Filière : ${formatSpecialtyLabel(account.specialty)}`;
    }
    uiController.switchScreen("centre-screen");
    document.getElementById("centre-title")?.focus();
    renderGlobalRanking(getResults());
    void refreshRetexLock(account.id);
    return refreshCandidateHistory({ ...account, email });
}

function setRetexLocked(locked) {
    const button = document.getElementById("btn-retex-theme");
    if (!button) return;
    retexSubmitted = locked;
    button.disabled = locked;
    button.classList.toggle("retex-locked", locked);
    button.title = locked ? "RETEX déjà envoyé" : "";
}

async function refreshRetexLock(userId) {
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!supabase || !accessToken || !userId) return;
    try {
        const rows = await supabaseRestRequest(
            `/retex_responses?select=id&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
            { accessToken }
        );
        if (currentAuthenticatedAccount?.id !== userId) return;
        setRetexLocked(Array.isArray(rows) && rows.length > 0);
    } catch (error) {
        console.warn("Vérification du RETEX impossible.", error);
    }
}

async function loadAdminData() {
    if (!supabase || !isAdminSession(getStoredSupabaseSession())) {
        throw new Error("Une session administrateur est requise.");
    }

    adminBlockedAccountsLoaded = false;
    adminInactivityReminderIds = new Set();
    adminInactivityReminderError = "";
    if (typeof adminCandidateTrackingKey !== "undefined") adminCandidateTrackingKey = "";
    if (typeof adminCandidateTrackingRequestId !== "undefined") adminCandidateTrackingRequestId++;
    const accessToken = getStoredSupabaseSession()?.access_token;
    let profiles;
    const loadProfiles = async (specialtyColumn, includeCreatedAt = false) => {
        const pageSize = 1000;
        const allProfiles = [];
        const selectedColumns = `id,email,name,${specialtyColumn},concours${includeCreatedAt ? ",created_at" : ""}`;

        for (let offset = 0; ; offset += pageSize) {
            const page = await supabaseRestRequest(
                `/profiles?select=${selectedColumns}&order=id&limit=${pageSize}&offset=${offset}`,
                { accessToken }
            );
            if (!Array.isArray(page)) throw new Error("Réponse des comptes invalide.");

            allProfiles.push(...page);
            if (page.length < pageSize) return allProfiles;
        }
    };

    try {
        profiles = await loadProfiles("speciality", true);
    } catch (primaryError) {
        try {
            profiles = await loadProfiles("specialty", true);
        } catch (createdAtError) {
            try {
                profiles = await loadProfiles("speciality");
            } catch {
                try {
                    profiles = await loadProfiles("specialty");
                } catch {
                    throw new Error(`Lecture des comptes impossible : ${primaryError.message || createdAtError.message}`);
                }
            }
        }
    }

    const blockedAccounts = [];
    for (let offset = 0; ; offset += 1000) {
        const page = await supabaseRestRequest(`/rpc/get_admin_blocked_accounts?limit=1000&offset=${offset}`, {
            method: "POST",
            accessToken,
            body: {}
        });
        if (!Array.isArray(page) || page.some(account => typeof account.user_id !== "string")) {
            throw new Error("La liste des comptes bloqués est invalide.");
        }
        blockedAccounts.push(...page);
        if (page.length < 1000) break;
    }
    const blockedAccountIds = new Set(blockedAccounts.map(account => String(account.user_id)));

    const resultsLoaded = await loadResultsFromSupabase({ throwOnError: true });
    const reports = [];
    for (let offset = 0; ; offset += 250) {
        const page = await supabaseRestRequest(
            `/question_reports?select=id,question_id,question_text,answers,correct_answer_index,quiz_theme,details,reporter_id,status,created_at&order=created_at.desc,id.desc&limit=250&offset=${offset}`,
            { accessToken }
        );
        if (!Array.isArray(page)) throw new Error("Les signalements de questions n’ont pas pu être chargés.");
        reports.push(...page);
        if (page.length < 250) break;
    }
    if (getStoredSupabaseSession()?.access_token !== accessToken) {
        throw new Error("La session a changé pendant la synchronisation.");
    }
    const profileEmailsById = new Map(
        (Array.isArray(profiles) ? profiles : [])
            .filter(profile => profile.id && profile.email)
            .map(profile => [String(profile.id), profile.email])
    );
    questionReports = reports.map(report => ({
        ...report,
        reporter_email: profileEmailsById.get(String(report.reporter_id)) || ""
    }));

    if (Array.isArray(profiles)) {
        const synchronizedAccounts = {};
        profiles.forEach(profile => cacheAccount({
            id: profile.id,
            email: profile.email,
            name: profile.name,
            specialty: profile.speciality || profile.specialty,
            concours: profile.concours || "BM4",
            blocked: blockedAccountIds.has(String(profile.id)),
            createdAt: profile.created_at || ""
        }));
        profiles.forEach(profile => {
            const account = {
                id: profile.id,
                email: profile.email,
                name: profile.name,
                specialty: profile.speciality || profile.specialty,
                concours: profile.concours || "BM4",
                blocked: blockedAccountIds.has(String(profile.id)),
                createdAt: profile.created_at || ""
            };
            if (account.email) synchronizedAccounts[normalizeEmail(account.email)] = account;
        });
        cachedAccounts = synchronizedAccounts;
    }

    if (!resultsLoaded) {
        throw new Error("Les résultats administrateur n’ont pas pu être chargés.");
    }
    adminBlockedAccountsLoaded = true;

    try {
        const reminders = await supabaseRestRequest("/rpc/get_admin_current_inactivity_reminder_dates", {
            method: "POST",
            accessToken,
            body: {}
        });
        if (!Array.isArray(reminders) || reminders.some(item =>
            !item || typeof item.user_id !== "string"
            || typeof item.sent_at !== "string" || typeof item.activity_at !== "string"
        )) {
            throw new Error("Réponse invalide.");
        }
        if (getStoredSupabaseSession()?.access_token !== accessToken) {
            throw new Error("La session a changé pendant la synchronisation.");
        }
        adminInactivityReminderDates = new Map(reminders.map(item => [item.user_id, {
            sentAt: Date.parse(item.sent_at),
            activityAt: Date.parse(item.activity_at)
        }]));
        adminInactivityReminderIds = new Set(reminders.map(item => item.user_id));
        adminInactivityReminderError = "";
    } catch (error) {
        adminInactivityReminderDates = new Map();
        adminInactivityReminderIds = new Set();
        console.warn("Chargement des relances d’inactivité impossible.", error);
        adminInactivityReminderError = "Statut des relances indisponible : vérifiez la migration Supabase et actualisez.";
    }
}

const retexQuestions = [
    { field: "specialty", title: "Spécialité BM4" },
    { field: "themes", title: "Zones les plus ciblées", multiple: true },
    { field: "navigation", title: "Navigation dans la console" },
    { field: "design", title: "Design visuel" },
    { field: "best_mode", title: "Mode de combat le plus utile" },
    { field: "scoring_opinion", title: "Barème d’évaluation" },
    { field: "used_report_form", title: "Utilisation du signalement tactique" },
    { field: "recommendation", title: "Recommandation de l’application" }
];
const retexResponseQuestions = retexQuestions.filter(({ field }) => field === "specialty");
const retexPalette = ["#4e6e4e", "#c9a227", "#2f6f9f", "#a23b3b", "#7a5c99", "#3f9c8f", "#d17a22", "#6b6b6b"];
let retexResponses = [];

function getRetexAnswer(row, field, multiple = false) {
    const value = row[field];
    if (multiple) {
        return (Array.isArray(value) ? value : []).filter(Boolean).join(", ") || "Non renseigné";
    }
    return value == null || value === "" ? "Non renseigné" : String(value);
}

function getRetexResponseDate(row) {
    const timestamp = Date.parse(row.created_at);
    if (!Number.isFinite(timestamp)) return "Date inconnue";
    return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" }).format(new Date(timestamp));
}

async function loadAdminRetex() {
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!supabase || !accessToken || !isAdminSession(getStoredSupabaseSession())) {
        throw new Error("Une session administrateur est requise.");
    }
    const rows = [];
    for (let offset = 0; ; offset += 500) {
        const page = await supabaseRestRequest(
            `/retex_responses?select=*&order=created_at.desc,id.desc&limit=500&offset=${offset}`,
            { accessToken }
        );
        if (!Array.isArray(page)) throw new Error("Réponse RETEX invalide.");
        rows.push(...page);
        if (page.length < 500) break;
    }
    retexResponses = rows;
}

function buildRetexPie(slices, total) {
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("viewBox", "-1 -1 2 2");
    svg.setAttribute("class", "retex-pie");
    svg.setAttribute("role", "img");
    let angle = -Math.PI / 2;
    slices.forEach((slice, index) => {
        const color = retexPalette[index % retexPalette.length];
        const share = slice.count / total;
        let shape;
        if (share >= 0.9999) {
            shape = document.createElementNS(svgNs, "circle");
            shape.setAttribute("r", "1");
        } else {
            const end = angle + share * 2 * Math.PI;
            shape = document.createElementNS(svgNs, "path");
            shape.setAttribute("d",
                `M0 0 L${Math.cos(angle)} ${Math.sin(angle)} A1 1 0 ${share > 0.5 ? 1 : 0} 1 ${Math.cos(end)} ${Math.sin(end)} Z`);
            angle = end;
        }
        shape.setAttribute("fill", color);
        shape.setAttribute("stroke", "#fff");
        shape.setAttribute("stroke-width", "0.02");
        svg.appendChild(shape);
    });
    return svg;
}

function computeRetexSlices(field, multiple) {
    const counts = new Map();
    retexResponses.forEach(row => {
        const values = multiple ? (Array.isArray(row[field]) ? row[field] : []) : [row[field]];
        values.filter(Boolean).forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
    });
    const slices = [...counts.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count);
    return { slices, answered: slices.reduce((sum, slice) => sum + slice.count, 0) };
}

function getRetexMetaText() {
    const total = retexResponses.length;
    const dates = retexResponses.map(row => Date.parse(row.created_at)).filter(Number.isFinite);
    const formatter = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" });
    if (!total) return "Aucun retour RETEX enregistré pour le moment.";
    return `${total} retour(s) analysé(s) - édité le ${formatter.format(new Date())}`
        + (dates.length ? ` - période du ${formatter.format(new Date(Math.min(...dates)))} au ${formatter.format(new Date(Math.max(...dates)))}` : "");
}

function renderAdminRetex() {
    const charts = document.getElementById("admin-retex-charts");
    if (!charts) return;
    charts.replaceChildren();
    document.getElementById("admin-retex-meta").textContent = getRetexMetaText();

    retexQuestions.forEach(({ field, title, multiple }) => {
        const { slices, answered } = computeRetexSlices(field, multiple);
        const card = document.createElement("article");
        card.className = "retex-chart-card";
        const heading = document.createElement("h4");
        heading.textContent = title;
        card.appendChild(heading);
        if (!answered) {
            const empty = document.createElement("p");
            empty.className = "retex-empty";
            empty.textContent = "Aucune réponse.";
            card.appendChild(empty);
        } else {
            const body = document.createElement("div");
            body.className = "retex-chart-body";
            const pie = buildRetexPie(slices, answered);
            pie.setAttribute("aria-label", title);
            const legend = document.createElement("ul");
            legend.className = "retex-legend";
            slices.forEach((slice, index) => {
                const item = document.createElement("li");
                const swatch = document.createElement("span");
                swatch.className = "retex-swatch";
                swatch.style.background = retexPalette[index % retexPalette.length];
                const text = document.createElement("span");
                text.textContent = `${slice.label} : ${slice.count} (${Math.round(slice.count / answered * 100)} %)`;
                item.append(swatch, text);
                legend.appendChild(item);
            });
            body.append(pie, legend);
            card.appendChild(body);
        }
        charts.appendChild(card);
    });

    const list = document.getElementById("admin-retex-responses");
    list.replaceChildren();
    retexResponses.forEach((row, index) => {
        const item = document.createElement("article");
        item.className = "retex-response-card";
        const heading = document.createElement("h5");
        heading.textContent = `Retour ${index + 1} - ${row.pseudo || "Anonyme"}${row.specialty ? ` (${row.specialty})` : ""}`;
        const date = document.createElement("p");
        date.className = "retex-response-date";
        date.textContent = `Transmis le ${getRetexResponseDate(row)}`;
        const answers = document.createElement("dl");
        answers.className = "retex-response-answers";
        retexResponseQuestions.forEach(({ field, title, multiple }) => {
            const term = document.createElement("dt");
            term.textContent = title;
            const answer = document.createElement("dd");
            answer.textContent = getRetexAnswer(row, field, multiple);
            answers.append(term, answer);
        });
        const commentTerm = document.createElement("dt");
        commentTerm.textContent = "Commentaire libre";
        const comment = document.createElement("dd");
        comment.textContent = getRetexAnswer(row, "comment");
        answers.append(commentTerm, comment);
        item.append(heading, date, answers);
        list.appendChild(item);
    });
    document.getElementById("admin-retex-responses-block").classList.toggle("hidden", !retexResponses.length);
}

async function refreshAdminRetex() {
    setAuthMessage("admin-retex-status", "Chargement des retours RETEX...");
    try {
        await loadAdminRetex();
        renderAdminRetex();
        setAuthMessage("admin-retex-status", "");
    } catch (error) {
        setAuthMessage("admin-retex-status", `RETEX non chargés : ${error.message}`);
    }
}

function buildRetexPdf() {
    const pageWidth = 595;
    const pageHeight = 842;
    const margin = 40;
    const pages = [[]];
    let y = pageHeight - margin;
    const ops = () => pages[pages.length - 1];
    const newPage = () => {
        pages.push([]);
        y = pageHeight - margin;
    };
    const ensure = height => {
        if (y - height < margin) newPage();
    };
    const toWinAnsi = text => String(text)
        .replace(/[’‘]/g, "'")
        .replace(/[–—]/g, "-")
        .replace(/\u00a0|\u202f/g, " ")
        .replace(/œ/g, "oe")
        .replace(/[^\x20-\xff]/g, "?");
    const escapePdf = text => toWinAnsi(text).replace(/[\\()]/g, "\\$&");
    const text = (value, x, baseline, { size = 10, bold = false } = {}) => {
        ops().push(`BT 0 g /${bold ? "F2" : "F1"} ${size} Tf ${x} ${baseline} Td (${escapePdf(value)}) Tj ET`);
    };
    const wrap = (value, maxChars) => {
        const lines = [];
        let line = "";
        String(value).split(/\s+/).filter(Boolean).forEach(word => {
            while (word.length > maxChars) {
                if (line) {
                    lines.push(line);
                    line = "";
                }
                lines.push(word.slice(0, maxChars));
                word = word.slice(maxChars);
            }
            if (line && (line + " " + word).length > maxChars) {
                lines.push(line);
                line = word;
            } else {
                line = line ? `${line} ${word}` : word;
            }
        });
        if (line) lines.push(line);
        return lines.length ? lines : [""];
    };
    const rgb = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
    const pie = (cx, cy, radius, slices, total) => {
        let angle = Math.PI / 2;
        slices.forEach((slice, index) => {
            const sweep = slice.count / total * 2 * Math.PI;
            const color = rgb(retexPalette[index % retexPalette.length]);
            const parts = Math.max(1, Math.ceil(sweep / (Math.PI / 2)));
            const step = sweep / parts;
            const k = 4 / 3 * Math.tan(step / 4);
            let path = `${color} rg 1 1 1 RG 0.5 w ${cx} ${cy} m ${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)} l `;
            for (let i = 0; i < parts; i++) {
                const a0 = angle + i * step;
                const a1 = a0 + step;
                const p = (a, r) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
                const c1 = [a0, radius * k, a0 + Math.PI / 2];
                const c2 = [a1, radius * k, a1 - Math.PI / 2];
                const cp1 = `${(cx + radius * Math.cos(a0) + c1[1] * Math.cos(c1[2])).toFixed(2)} ${(cy + radius * Math.sin(a0) + c1[1] * Math.sin(c1[2])).toFixed(2)}`;
                const cp2 = `${(cx + radius * Math.cos(a1) + c2[1] * Math.cos(c2[2])).toFixed(2)} ${(cy + radius * Math.sin(a1) + c2[1] * Math.sin(c2[2])).toFixed(2)}`;
                path += `${cp1} ${cp2} ${p(a1, radius)} c `;
            }
            ops().push(`${path}h ${slices.length === 1 ? "f" : "B"}`);
            angle += sweep;
        });
    };

    text("RETEX QCM-MAJOR.fr", margin, y - 16, { size: 18, bold: true });
    y -= 26;
    text("Synthèse pour le commandement", margin, y - 10, { size: 12 });
    y -= 20;
    wrap(getRetexMetaText(), 95).forEach(line => {
        text(line, margin, y - 10, { size: 9 });
        y -= 12;
    });
    y -= 10;

    retexQuestions.forEach(({ field, title, multiple }) => {
        const { slices, answered } = computeRetexSlices(field, multiple);
        const legend = slices.flatMap((slice, index) => wrap(
            `${slice.label} : ${slice.count} (${Math.round(slice.count / answered * 100)} %)`, 68
        ).map((line, lineIndex) => ({ line, index, first: lineIndex === 0 })));
        const cardHeight = answered ? Math.max(110, legend.length * 12 + 36) : 44;
        ensure(cardHeight + 10);
        text(title, margin, y - 12, { size: 11, bold: true });
        ops().push(`0.6 w 0.7 G ${margin} ${y - 18} m ${pageWidth - margin} ${y - 18} l S`);
        if (!answered) {
            text("Aucune réponse.", margin, y - 34, { size: 9 });
        } else {
            pie(margin + 45, y - 24 - 45, 45, slices, answered);
            let lineY = y - 34;
            legend.forEach(({ line, index, first }) => {
                if (first) ops().push(`${rgb(retexPalette[index % retexPalette.length])} rg ${margin + 110} ${lineY - 1} 8 8 re f`);
                text(line, margin + 124, lineY, { size: 9 });
                lineY -= 12;
            });
        }
        y -= cardHeight + 10;
    });

    const comments = retexResponses
        .map(row => String(row.comment || "").trim())
        .filter(Boolean);
    if (comments.length) {
        ensure(40);
        text("Commentaires libres", margin, y - 12, { size: 11, bold: true });
        ops().push(`0.6 w 0.7 G ${margin} ${y - 18} m ${pageWidth - margin} ${y - 18} l S`);
        y -= 30;
        comments.forEach(comment => {
            wrap(comment, 95).forEach(line => {
                ensure(14);
                text(line, margin + 8, y - 9, { size: 9 });
                y -= 12;
            });
            y -= 6;
        });
    }
    pages.forEach((page, index) => {
        page.push(`BT 0 g /F1 8 Tf ${pageWidth - margin - 60} 22 Td (${escapePdf(`Page ${index + 1} / ${pages.length}`)}) Tj ET`);
    });

    const objects = [];
    const add = body => objects.push(body) && objects.length;
    add("<< /Type /Catalog /Pages 2 0 R >>");
    add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`);
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    pages.forEach((page, i) => {
        const stream = page.join("\n");
        add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
        add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });
    let pdf = "%PDF-1.4\n";
    const offsets = objects.map((body, i) => {
        const offset = pdf.length;
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
        + offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
        + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return new Blob([Uint8Array.from(pdf, char => char.charCodeAt(0) & 0xff)], { type: "application/pdf" });
}

function downloadAdminRetexPdf() {
    const url = URL.createObjectURL(buildRetexPdf());
    const link = document.createElement("a");
    link.href = url;
    link.download = "RETEX.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportAdminRetexPdf() {
    setAuthMessage("admin-retex-status", "Actualisation des retours RETEX...");
    try {
        await loadAdminRetex();
        renderAdminRetex();
    } catch (error) {
        setAuthMessage("admin-retex-status", `Actualisation impossible, export annulé : ${error.message}`);
        return false;
    }
    if (!retexResponses.length) {
        setAuthMessage("admin-retex-status", "Aucun retour RETEX à exporter.");
        return false;
    }
    downloadAdminRetexPdf();
    setAuthMessage("admin-retex-status", "RETEX.pdf téléchargé.");
    return true;
}

async function showAdminApp() {
    adminBlockedAccountsLoaded = false;
    adminInactivityReminderIds = new Set();
    adminInactivityReminderError = "";
    setAuthAudioPlaying(false);
    renderAdminAccounts();
    renderAdminQuestions();
    renderAdminResults();
    renderAdminQuestionReports();
    renderGlobalRanking(getResults());
    switchAdminSection(null);
    uiController.switchScreen("admin-screen");
    try {
        const draft = sessionStorage.getItem(adminDraftStorageKey);
        document.getElementById("admin-restore-draft-btn").classList.toggle("hidden", !draft);
    } catch (error) {
        setAuthMessage("admin-question-status", `Lecture du brouillon impossible : ${error.message}`);
    }
    void refreshAdminPushStatus(true);

    await refreshAdminData();
}

async function refreshAdminData() {
    if (adminRefreshPromise) return adminRefreshPromise;
    adminRefreshPromise = Promise.resolve().then(async () => {
        if (!await confirmAdminEditorExit()) return;
        if (!document.getElementById("question-form").classList.contains("hidden")) resetQuestionForm();
        const accessToken = getStoredSupabaseSession()?.access_token;
        document.getElementById("admin-refresh-btn").classList.remove("admin-state-ready");
        setAdminOperationPending(true);
        setAuthMessage("admin-data-status", "");
        try {
            if (!supabase || !isAdminSession(getStoredSupabaseSession())) {
                throw new Error("Reconnectez-vous comme administrateur pour actualiser les données.");
            }
            await loadAdminData();
            const questionsLoaded = await loadQuestionsFromSupabase(accessToken);
            if (!questionsLoaded) throw new Error("La banque de questions n’a pas pu être actualisée.");
            if (getStoredSupabaseSession()?.access_token !== accessToken) {
                throw new Error("La session a changé pendant la synchronisation.");
            }
            renderAdminAccounts();
            renderAdminQuestions();
            renderAdminResults();
            renderAdminQuestionReports();
            renderGlobalRanking(getResults());
            setAuthMessage("admin-data-status", "");
            await refreshAdminRetex();
            document.getElementById("admin-refresh-btn").innerText = "Actualiser";
            document.getElementById("admin-refresh-btn").classList.add("admin-state-ready");
        } catch (error) {
            console.warn("Chargement des données administrateur impossible.", error);
            adminBlockedAccountsLoaded = false;
            renderAdminAccounts();
            setAuthMessage("admin-data-status", `Données non actualisées. ${error.message}`);
            document.getElementById("admin-refresh-btn").innerText = "Réessayer";
        } finally {
            setAdminOperationPending(false);
        }
    });
    try {
        await adminRefreshPromise;
    } finally {
        adminRefreshPromise = null;
    }
}

function getAdminListPage(key, items, filter) {
    const state = adminListState[key] || { filter: null, limit: adminPageSize };
    if (state.filter !== filter) {
        state.filter = filter;
        state.limit = adminPageSize;
    }
    adminListState[key] = state;
    const visible = items.slice(0, state.limit);
    const count = document.getElementById(`admin-${key}-count`);
    if (count) count.innerText = items.length
        ? `${visible.length} / ${items.length} élément(s)`
        : "";
    document.getElementById(`admin-${key}-more`)?.classList.toggle("hidden", visible.length >= items.length);
    return visible;
}

function labelAdminRow(row, labels) {
    Array.from(row.children).forEach((cell, index) => {
        cell.dataset.label = labels[index] || "";
    });
}

function getAdminQuestionSnapshot() {
    return JSON.stringify({
        theme: document.getElementById("admin-question-theme").value,
        question: document.getElementById("admin-question-text").value,
        answers: [1, 2, 3, 4].map(index => document.getElementById(`admin-answer-${index}`).value),
        correct: document.getElementById("admin-correct-answer").value
    });
}

function isAdminEditorDirty() {
    const form = document.getElementById("question-form");
    return form && !form.classList.contains("hidden") && getAdminQuestionSnapshot() !== adminEditorSnapshot;
}

function setAdminOperationPending(pending) {
    adminOperationPending = pending;
    const screen = document.getElementById("admin-screen");
    screen.setAttribute("aria-busy", String(pending));
    if (pending) {
        adminDisabledControls = Array.from(screen.querySelectorAll("button, input, select, textarea"))
            .map(control => ({ control, disabled: control.disabled }));
        adminDisabledControls.forEach(({ control }) => control.disabled = true);
    } else {
        adminDisabledControls.forEach(({ control, disabled }) => control.disabled = disabled);
        adminDisabledControls = [];
        document.getElementById("admin-question-theme").disabled =
            !document.getElementById("question-form").classList.contains("hidden");
    }
}

function saveAdminQuestionDraft() {
    if (!isAdminEditorDirty()) return;
    try {
        const themeId = document.getElementById("admin-question-theme").value;
        sessionStorage.setItem(adminDraftStorageKey, JSON.stringify({
            owner: currentAuthenticatedAccount?.id || currentAuthenticatedAccount?.email,
            fields: JSON.parse(getAdminQuestionSnapshot()),
            questionId: editingQuestionIndex === null ? null : questionsBank[themeId].questions[editingQuestionIndex]?.id,
            reportId: adminEditingReportId
        }));
        document.getElementById("admin-restore-draft-btn").classList.remove("hidden");
    } catch (error) {
        setAuthMessage("question-message", `Brouillon non conservé : ${error.message}`);
    }
}

function clearAdminQuestionDraft() {
    try {
        sessionStorage.removeItem(adminDraftStorageKey);
        document.getElementById("admin-restore-draft-btn").classList.add("hidden");
    } catch (error) {
        setAuthMessage("admin-question-status", `Effacement du brouillon impossible : ${error.message}`);
    }
}

async function confirmAdminEditorExit() {
    if (adminOperationPending) {
        setAuthMessage("admin-data-status", "Attendez la fin de l’opération en cours.");
        return false;
    }
    if (!isAdminEditorDirty()) return true;
    return showConfirmOverlay({
        title: "Quitter la modification ?",
        message: "Vos modifications ne sont pas enregistrées. Le brouillon reste disponible sur cet onglet. Quitter ?",
        okLabel: "Quitter",
        cancelLabel: "Continuer"
    });
}

function openAdminQuestionEditor() {
    adminEditorReturnScroll = window.scrollY;
    document.getElementById("question-form").classList.remove("hidden");
    document.getElementById("admin-questions-section").classList.add("admin-editor-open");
    document.getElementById("admin-question-theme").disabled = true;
    document.getElementById("admin-editor-title").innerText = editingQuestionIndex === null
        ? "Ajouter une question"
        : "Modifier la question";
    adminEditorSnapshot = getAdminQuestionSnapshot();
    document.getElementById("question-form").scrollIntoView({ block: "start" });
    document.getElementById("admin-question-text").focus({ preventScroll: true });
}

function initializeAdminMobile() {
    const renderers = {
        accounts: renderAdminAccounts,
        questions: renderAdminQuestions,
        results: renderAdminResults,
        reports: renderAdminQuestionReports
    };
    Object.entries(renderers).forEach(([key, render]) => {
        document.getElementById(`admin-${key}-more`)?.addEventListener("click", () => {
            if (adminListState[key]) adminListState[key].limit += adminPageSize;
            render();
        });
    });
    document.getElementById("admin-reports-filter")?.addEventListener("change", renderAdminQuestionReports);
    document.getElementById("admin-add-question-btn")?.addEventListener("click", () => {
        resetQuestionForm();
        openAdminQuestionEditor();
    });
    document.getElementById("admin-refresh-btn")?.addEventListener("click", refreshAdminData);
    document.getElementById("question-form").addEventListener("input", saveAdminQuestionDraft);
    document.getElementById("admin-restore-draft-btn").addEventListener("click", async () => {
        if (!await confirmAdminEditorExit()) return;
        try {
            const raw = sessionStorage.getItem(adminDraftStorageKey);
            if (!raw) throw new Error("Aucun brouillon disponible.");
            const draft = JSON.parse(raw);
            if (draft.owner !== (currentAuthenticatedAccount?.id || currentAuthenticatedAccount?.email)) {
                throw new Error("Ce brouillon appartient à une autre session.");
            }
            const fields = draft.fields;
            if (!questionsBank[fields.theme]) throw new Error("Le thème du brouillon n’existe plus.");
            if (draft.questionId) {
                const index = questionsBank[fields.theme].questions.findIndex(question => String(question.id) === String(draft.questionId));
                if (index < 0) throw new Error("La question du brouillon n’existe plus dans ce thème.");
                editQuestion(fields.theme, index);
            } else {
                resetQuestionForm();
                document.getElementById("admin-question-theme").value = fields.theme;
                openAdminQuestionEditor();
            }
            document.getElementById("admin-question-text").value = fields.question;
            fields.answers.forEach((answer, index) => document.getElementById(`admin-answer-${index + 1}`).value = answer);
            document.getElementById("admin-correct-answer").value = fields.correct;
            adminEditingReportId = draft.reportId || null;
            document.getElementById("admin-resolve-report-label").classList.toggle("hidden", !adminEditingReportId);
            setAuthMessage("question-message", "Brouillon restauré. Vérifiez puis enregistrez.");
        } catch (error) {
            setAuthMessage("admin-question-status", `Restauration impossible : ${error.message}`);
        }
    });
    window.addEventListener("beforeunload", event => {
        if (!isAdminEditorDirty()) return;
        saveAdminQuestionDraft();
        event.preventDefault();
        event.returnValue = "";
    });
    window.addEventListener("offline", () => {
        document.getElementById("admin-refresh-btn").classList.remove("admin-state-ready");
        if (document.getElementById("admin-screen").classList.contains("active")) {
            setAuthMessage("admin-data-status", "Hors connexion. Les données affichées peuvent être anciennes.");
        }
    });
}

function getAdminPushOptions() {
    const session = getStoredSupabaseSession();
    if (!isAdminSession(session) || !session?.user?.id) {
        throw new Error("Reconnectez-vous avec votre compte administrateur pour gérer les notifications.");
    }
    return {
        url: supabaseUrl,
        key: supabaseAnonKey,
        accessToken: session.access_token,
        userId: session.user.id
    };
}

async function refreshAdminPushStatus(autoEnable = false) {
    const button = document.getElementById("admin-push-enable-btn");
    button.classList.remove("admin-state-ready");
    button.classList.add("admin-state-error");
    button.dataset.enabled = "false";
    button.setAttribute("aria-pressed", "false");
    try {
        const options = getAdminPushOptions();
        let enabled = await reportNotificationsEnabled(options);
        if (!enabled && autoEnable && "Notification" in window && Notification.permission !== "denied") {
            try {
                await enableReportNotifications(options);
                enabled = await reportNotificationsEnabled(options);
            } catch (error) {
                setAuthMessage("admin-push-status", `Notifications impossibles : ${error.message}`);
            }
        }
        button.classList.toggle("admin-state-ready", enabled);
        button.classList.toggle("admin-state-error", !enabled);
        button.dataset.enabled = String(enabled);
        button.setAttribute("aria-pressed", String(enabled));
        button.title = enabled ? "Désactiver les notifications" : "Activer les notifications";
        if (enabled) setAuthMessage("admin-push-status", "");
    } catch (error) {
        setAuthMessage("admin-push-status", error.message);
    }
}

function switchAdminSection(section) {
    if (adminActiveSection) adminScrollPositions[adminActiveSection] = window.scrollY;
    adminActiveSection = section;
    document.querySelectorAll(".admin-panel").forEach(panel => {
        panel.classList.toggle("hidden", panel.id !== `admin-${section}-section`);
    });
    document.querySelectorAll(".admin-nav-btn").forEach(button => {
        button.classList.toggle("active", button.dataset.adminSection === section);
        if (button.dataset.adminSection === section) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
    });
    window.scrollTo(0, adminScrollPositions[section] || 0);
}

function getSpecialtyTrigram(specialty) {
    const clean = String(specialty || "").trim();
    return clean ? clean.toUpperCase() : "N/A";
}

function getNameTrigram(name) {
    const clean = String(name || "").trim();
    if (!clean) return "???";
    const words = clean.split(/\s+/).filter(Boolean);
    let letters = words.map(word => word[0]).join("");
    if (letters.length < 3) {
        letters += (words[words.length - 1] || "").slice(1);
    }
    return (letters.slice(0, 3) || "???").toUpperCase();
}

async function runAdminAccountDeletion(userId, label, { email = "", account = null, retryOnly = false } = {}) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(userId || ""))) {
        setAuthMessage("admin-data-status", "Identifiant du compte invalide. Actualisez la liste.");
        return;
    }
    if (!retryOnly) {
        const confirmed = await showConfirmOverlay({
            title: "Suppression définitive du compte ?",
            message: `Le compte Supabase de ${label} sera supprimé définitivement, ainsi que ses fichiers dans les espaces Storage autorisés. Cette action est irréversible.`,
            okLabel: "Supprimer définitivement",
            cancelLabel: "Annuler"
        });
        if (!confirmed) return;
    }
    setAdminOperationPending(true);
    try {
        const result = await deleteAdminAccount({
            url: supabaseUrl, anonKey: supabaseAnonKey,
            accessToken: getStoredSupabaseSession()?.access_token, userId
        });
        if (result.deleted !== true) throw new Error(result.error || "Suppression Auth non confirmée.");
        let pending = [];
        try { pending = JSON.parse(sessionStorage.getItem(pendingAccountStorageCleanupKey) || "[]"); } catch {}
        pending = Array.isArray(pending) ? pending.filter(item => item.userId !== userId) : [];
        if (result.storage_cleanup_complete !== true) {
            pending.push({ userId, label });
            sessionStorage.setItem(pendingAccountStorageCleanupKey, JSON.stringify(pending));
            if (account && email) delete cachedAccounts[email];
            renderAdminAccounts();
            setAuthMessage("admin-data-status", "Compte Auth supprimé, mais nettoyage Storage incomplet. Relancez le nettoyage depuis le panneau affiché.");
            return;
        }
        sessionStorage.setItem(pendingAccountStorageCleanupKey, JSON.stringify(pending));
        if (account && email) delete cachedAccounts[email];
        renderAdminAccounts();
        setAuthMessage("admin-data-status", result.already_deleted
            ? "Nettoyage Storage terminé pour ce compte déjà supprimé."
            : "Compte supprimé définitivement. Nettoyage Storage terminé.");
    } catch (error) {
        setAuthMessage("admin-data-status", `Suppression impossible : ${error.message}`);
    } finally {
        setAdminOperationPending(false);
    }
}

function renderAdminAccounts() {
    const accounts = getAccounts();
    const list = document.getElementById("admin-accounts-table");
    const accountCount = document.getElementById("admin-account-count");
    if (!list) return;
    const search = document.getElementById("admin-accounts-search")?.value.trim().toLowerCase() || "";
    list.innerHTML = "";
    let pendingCleanup = [];
    try {
        const saved = JSON.parse(sessionStorage.getItem(pendingAccountStorageCleanupKey) || "[]");
        pendingCleanup = Array.isArray(saved) ? saved.filter(item => item && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.userId)) : [];
    } catch {}
    if (pendingCleanup.length) {
        const panel = document.createElement("section");
        panel.className = "admin-account-card";
        const heading = document.createElement("strong");
        heading.innerText = "Nettoyages Storage à terminer";
        panel.appendChild(heading);
        pendingCleanup.forEach(item => {
            const row = document.createElement("div");
            row.className = "admin-account-bottom-line";
            const label = document.createElement("span");
            label.innerText = item.label || item.userId;
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "admin-edit-btn";
            retry.innerText = "Relancer le nettoyage";
            retry.addEventListener("click", () => runAdminAccountDeletion(item.userId, item.label, { retryOnly: true }));
            row.append(label, retry);
            panel.appendChild(row);
        });
        list.appendChild(panel);
    }

    const filteredAccounts = Object.entries(accounts)
        .filter(([email, account]) => {
            const searchable = `${account.name || ""} ${email} ${account.specialty || ""}`.toLowerCase();
            return !search || searchable.includes(search);
        })
        .sort(([, first], [, second]) => {
            const firstCreatedAt = Date.parse(first.createdAt || "");
            const secondCreatedAt = Date.parse(second.createdAt || "");
            const firstTimestamp = Number.isFinite(firstCreatedAt) ? firstCreatedAt : -Infinity;
            const secondTimestamp = Number.isFinite(secondCreatedAt) ? secondCreatedAt : -Infinity;
            return secondTimestamp - firstTimestamp;
        });
    const ogAccounts = filteredAccounts.filter(([, account]) => account.specialty === "OG");
    const nonOgAccounts = filteredAccounts.filter(([, account]) => account.specialty !== "OG");
    const odsAccounts = nonOgAccounts.filter(([, account]) => String(account.concours || "BM4").trim().toUpperCase() === "ODS");
    const emiaAccounts = nonOgAccounts.filter(([, account]) => String(account.concours || "BM4").trim().toUpperCase() === "EMIA");
    const bm4Accounts = nonOgAccounts.filter(([, account]) => !["ODS", "EMIA"].includes(String(account.concours || "BM4").trim().toUpperCase()));
    const visibleBm4Accounts = getAdminListPage("accounts", bm4Accounts, search);
    const accountsCount = document.getElementById("admin-accounts-count");
    if (accountsCount) {
        const visibleCount = ogAccounts.length + odsAccounts.length + emiaAccounts.length + visibleBm4Accounts.length;
        accountsCount.innerText = filteredAccounts.length
            ? `${visibleCount} / ${filteredAccounts.length} compte(s)`
            : "";
    }

    const createAccountGroup = (label, entries, className) => {
        const accordion = document.createElement("details");
        accordion.className = className;
        const summary = document.createElement("summary");
        summary.innerText = `${label} (${entries.length})`;
        const cards = document.createElement("div");
        cards.className = "admin-accounts-cards-wrapper";
        accordion.append(summary, cards);
        list.appendChild(accordion);
        return cards;
    };

    const ogAccountCards = createAccountGroup("Comptes OG", ogAccounts, "admin-og-accounts-accordion");
    const bm4AccountCards = createAccountGroup("Candidats BM4", visibleBm4Accounts, "admin-cohort-accordion admin-bm4-accounts");
    const odsAccountCards = createAccountGroup("Candidats ODS", odsAccounts, "admin-cohort-accordion admin-ods-accounts");
    const emiaAccountCards = createAccountGroup("Candidats EMIA", emiaAccounts, "admin-cohort-accordion admin-emia-accounts");

    [...ogAccounts, ...visibleBm4Accounts, ...odsAccounts, ...emiaAccounts].forEach(([email, account]) => {
        const statusKnown = adminBlockedAccountsLoaded && Boolean(account.id);
        const card = document.createElement("div");
        card.className = "admin-account-card";
        
        // Ajouter classe de couleur si OG ou EMIA
        if (account.specialty === "OG" || account.specialty === "EMIA") {
            card.classList.add("admin-account-card-colored");
        }
        
        // Première ligne: Candidat (gauche) et Spécialité (droite)
        const topLine = document.createElement("div");
        topLine.className = "admin-account-top-line";
        
        const nameSpan = document.createElement("span");
        nameSpan.className = "admin-account-name";
        nameSpan.innerText = account.name || getNameTrigram(account.name);
        nameSpan.title = account.name || "Non renseigné";
        
        const trigram = getSpecialtyTrigram(account.specialty);
        const specialtySpan = document.createElement("span");
        specialtySpan.className = "admin-account-specialty";
        specialtySpan.innerText = trigram;
        if (account.specialty === "OG") {
            specialtySpan.className = "admin-account-specialty specialty-og";
        } else if (account.specialty === "EMIA") {
            specialtySpan.className = "admin-account-specialty specialty-emia";
        }
        specialtySpan.title = formatSpecialtyLabel(account.specialty);
        
        topLine.append(nameSpan, specialtySpan);

        const emailSpan = document.createElement("span");
        emailSpan.className = "admin-account-email";
        emailSpan.innerText = email;
        emailSpan.title = email;
        emailSpan.setAttribute("aria-label", `Adresse mail du candidat : ${email}`);
        
        // Deuxième ligne: Action (gauche) et Statut (droite)
        const bottomLine = document.createElement("div");
        bottomLine.className = "admin-account-bottom-line";
        
        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "admin-delete-btn";
        deleteButton.innerText = "Supprimer définitivement";
        deleteButton.disabled = !account.id || !statusKnown;
        deleteButton.addEventListener("click", () => runAdminAccountDeletion(account.id, account.name || email, { email, account }));

        const blockButton = document.createElement("button");
        blockButton.type = "button";
        blockButton.className = `admin-account-block-btn admin-delete-btn${account.blocked ? " is-blocked" : ""}`;
        blockButton.innerText = account.blocked ? "Débloquer" : "Bloquer le compte";
        blockButton.disabled = !statusKnown;
        blockButton.setAttribute("aria-label", `${account.blocked ? "Débloquer" : "Bloquer"} le compte ${account.name || email}`);
        blockButton.addEventListener("click", async () => {
            const blocked = !account.blocked;
            const confirmed = await showConfirmOverlay({
                title: blocked ? "Bloquer le compte ?" : "Débloquer le compte ?",
                message: blocked
                    ? `Empêcher ${account.name || email} de se connecter avec cette adresse ?`
                    : `Autoriser ${account.name || email} à se connecter de nouveau ?`,
                okLabel: blocked ? "Bloquer" : "Débloquer",
                cancelLabel: "Annuler"
            });
            if (!confirmed) return;

            blockButton.disabled = true;
            setAdminOperationPending(true);
            try {
                const result = await supabaseRestRequest("/rpc/set_account_blocked", {
                    method: "POST",
                    accessToken: getStoredSupabaseSession()?.access_token,
                    body: { p_user_id: account.id, p_blocked: blocked }
                });
                if (result !== blocked) throw new Error("Le changement de statut n’a pas été confirmé.");
                account.blocked = blocked;
                renderAdminAccounts();
                setAuthMessage("admin-data-status", blocked ? "Compte bloqué." : "Compte débloqué.");
            } catch (error) {
                setAuthMessage("admin-data-status", `Modification du blocage impossible : ${error.message}`);
            } finally {
                setAdminOperationPending(false);
                blockButton.disabled = !statusKnown;
            }
        });

        const specialtyButton = document.createElement("button");
        specialtyButton.type = "button";
        specialtyButton.className = "admin-edit-btn";
        specialtyButton.innerText = "Spécialité";
        specialtyButton.title = "Modifier la spécialité du candidat";
        specialtyButton.addEventListener("click", async () => {
            if (!account.id) {
                setAuthMessage("admin-data-status", "ID de candidat indisponible. Rafraîchissez les données.");
                return;
            }

            const specialties = ["INF", "BLD", "ART", "GEN", "AER", "EMP", "SIC", "CYB", "RENS", "ADM", "GRH", "PBF", "MVT", "MAI", "COM", "RHL", "EPS", "SAN", "FSP", "EMIA", "OG"];
            let newSpecialty = window.prompt(`Choisir une nouvelle spécialité pour ${account.name || email}:\n\n${specialties.join(", ")}\n\nSpécialité actuelle: ${account.specialty || "Aucune"}`, account.specialty || "");
            if (newSpecialty === null) return;
            
            newSpecialty = newSpecialty.toUpperCase().trim();
            if (!specialties.includes(newSpecialty)) {
                setAuthMessage("admin-data-status", `Spécialité invalide: ${newSpecialty}`);
                return;
            }

            const confirmed = await showConfirmOverlay({
                title: "Modifier la spécialité ?",
                message: `Modifier la spécialité de ${account.name || email} à ${newSpecialty} ?`,
                okLabel: "OUI",
                cancelLabel: "NON"
            });
            if (!confirmed) return;

            specialtyButton.disabled = true;
            setAdminOperationPending(true);
            try {
                const result = await supabaseRestRequest("/rpc/update_candidate_specialty", {
                    method: "POST",
                    accessToken: getStoredSupabaseSession()?.access_token,
                    body: { p_user_id: account.id, p_new_specialty: newSpecialty }
                });
                if (!result) throw new Error("La modification n'a pas été confirmée.");
                account.specialty = newSpecialty;
                renderAdminAccounts();
                setAuthMessage("admin-data-status", `Spécialité modifiée en ${newSpecialty}.`);
            } catch (error) {
                console.error("Erreur modification spécialité:", error);
                setAuthMessage("admin-data-status", `Modification de la spécialité impossible : ${error.message}`);
            } finally {
                setAdminOperationPending(false);
                specialtyButton.disabled = false;
            }
        });

        const statusBadge = document.createElement("span");
        statusBadge.className = `admin-account-status ${statusKnown ? (account.blocked ? "is-blocked" : "is-unblocked") : "is-unknown"}`;
        statusBadge.innerText = statusKnown ? (account.blocked ? "Inactif" : "Actif") : "Statut indisponible";
        
        const actionsContainer = document.createElement("div");
        actionsContainer.className = "admin-account-actions";
        actionsContainer.append(deleteButton, blockButton, specialtyButton);
        const actionsAccordion = document.createElement("details");
        actionsAccordion.className = "admin-account-actions-accordion";
        const actionsSummary = document.createElement("summary");
        actionsSummary.innerText = "Actions";
        actionsSummary.setAttribute("aria-label", `Actions pour ${account.name || email}`);
        actionsAccordion.append(actionsSummary, actionsContainer);

        bottomLine.append(actionsAccordion, statusBadge);
        
        card.append(topLine, emailSpan, bottomLine);
        const concours = String(account.concours || "BM4").trim().toUpperCase();
        const target = account.specialty === "OG" ? ogAccountCards
            : concours === "ODS" ? odsAccountCards
            : concours === "EMIA" ? emiaAccountCards
            : bm4AccountCards;
        (target || list).appendChild(card);
    });

    if (accountCount) {
        accountCount.innerText = Object.keys(accounts).length;
    }
}

function saveCurrentThemeQuestions(themeId) {
    const overrides = getQuestionOverrides();
    overrides[themeId] = questionsBank[themeId].questions;
    localStorage.setItem(questionStorageKey, JSON.stringify(overrides));
}

function resetQuestionForm() {
    editingQuestionIndex = null;
    adminEditingReportId = null;
    const selectedTheme = document.getElementById("admin-question-theme").value;
    document.getElementById("question-form").reset();
    document.getElementById("admin-question-theme").value = selectedTheme;
    document.getElementById("question-submit-btn").innerText = "Ajouter la question";
    document.getElementById("question-form").classList.add("hidden");
    document.getElementById("admin-questions-section").classList.remove("admin-editor-open");
    document.getElementById("admin-question-theme").disabled = false;
    document.getElementById("admin-resolve-report-label").classList.add("hidden");
    adminEditorSnapshot = getAdminQuestionSnapshot();
    window.scrollTo(0, adminEditorReturnScroll);
    setAuthMessage("question-message", "");
}

function renderAdminQuestions() {
    const themeField = document.getElementById("admin-question-theme");
    const list = document.getElementById("admin-questions-table");
    if (!themeField || !list) return;
    const themeId = themeField.value;
    const questions = questionsBank[themeId].questions;
    const search = document.getElementById("admin-questions-search")?.value.trim().toLowerCase() || "";
    list.innerHTML = "";

    const filteredQuestions = questions.map((question, index) => ({ question, index })).filter(({ question }) => {
        const searchable = `${question.q} ${normalizeQuestionAnswers(question.r).join(" ")}`.toLowerCase();
        return !search || searchable.includes(search);
    });
    getAdminListPage("questions", filteredQuestions, `${themeId}:${search}`).forEach(({ question, index }) => {
        const row = document.createElement("tr");
        const questionCell = document.createElement("td");
        const answersCell = document.createElement("td");
        const correctCell = document.createElement("td");
        const actionCell = document.createElement("td");
        const editButton = document.createElement("button");
        const deleteButton = document.createElement("button");
        const moveThemeSelect = document.createElement("select");
        const moveThemeButton = document.createElement("button");
        const answers = normalizeQuestionAnswers(question.r);

        questionCell.innerText = question.q;
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.innerText = "Voir les réponses";
        details.appendChild(summary);
        answers.forEach((answer, answerIndex) => {
            const line = document.createElement("p");
            line.innerText = `${answerIndex + 1}. ${answer}`;
            if (answerIndex === question.correct) {
                line.className = "admin-correct-answer";
                line.innerText += " — Bonne réponse";
            }
            details.appendChild(line);
        });
        answersCell.appendChild(details);
        correctCell.innerText = answers[question.correct];
        editButton.type = "button";
        editButton.className = "admin-edit-btn";
        editButton.innerText = "Modifier";
        editButton.addEventListener("click", () => editQuestion(themeId, index));
        deleteButton.type = "button";
        deleteButton.className = "admin-delete-btn";
        deleteButton.innerText = "Supprimer";
        deleteButton.addEventListener("click", async () => {
            if (!await showConfirmOverlay({
                title: "Supprimer la question ?",
                message: "Cette suppression est définitive.",
                okLabel: "Supprimer", cancelLabel: "Annuler"
            })) return;
            deleteButton.disabled = true;
            setAdminOperationPending(true);
            try {
                if (supabase) {
                    if (!questionSourceReady) throw new Error("Actualisez la banque avant de supprimer une question.");
                    const result = await syncQuestionMutation({ action: "delete", id: question.id });
                    if (!result?.deleted) throw new Error("La suppression n’a pas été confirmée.");
                }
                const currentIndex = questions.indexOf(question);
                if (currentIndex >= 0) questions.splice(currentIndex, 1);
                saveCurrentThemeQuestions(themeId);
                renderAdminQuestions();
                setAuthMessage("admin-question-status", "Question supprimée.");
            } catch (error) {
                setAuthMessage("admin-question-status", `Suppression impossible : ${error.message}`);
            } finally {
                setAdminOperationPending(false);
                deleteButton.disabled = false;
            }
        });

        moveThemeSelect.className = "admin-search";
        moveThemeSelect.setAttribute("aria-label", `Nouveau thème pour : ${question.q}`);
        Array.from(themeField.options || []).forEach(option => {
            const themeOption = document.createElement("option");
            themeOption.value = option.value;
            themeOption.textContent = option.textContent;
            themeOption.selected = option.value === themeId;
            moveThemeSelect.appendChild(themeOption);
        });
        moveThemeButton.type = "button";
        moveThemeButton.className = "admin-edit-btn";
        moveThemeButton.innerText = "Changer le thème";
        moveThemeButton.addEventListener("click", () => moveAdminQuestionToTheme(
            question,
            themeId,
            moveThemeSelect.value,
            moveThemeButton
        ));

        const actions = document.createElement("details");
        const actionSummary = document.createElement("summary");
        actionSummary.innerText = "Autres actions";
        actions.append(actionSummary, deleteButton, moveThemeSelect, moveThemeButton);
        actionCell.append(editButton, actions);
        row.append(questionCell, answersCell, correctCell, actionCell);
        labelAdminRow(row, ["Question", "Réponses", "Bonne réponse", "Actions"]);
        list.appendChild(row);
    });
}

async function moveAdminQuestionToTheme(question, sourceThemeId, targetThemeId, button) {
    if (sourceThemeId === targetThemeId) {
        setAuthMessage("admin-question-status", "La question est déjà dans ce thème.");
        return;
    }
    if (!questionsBank[sourceThemeId] || !questionsBank[targetThemeId]) {
        setAuthMessage("admin-question-status", "Changement impossible : thème introuvable.");
        return;
    }

    button.disabled = true;
    setAdminOperationPending(true);
    try {
        if (supabase) {
            if (!questionSourceReady) throw new Error("Actualisez la banque avant de changer le thème d’une question.");
            const result = await syncQuestionMutation({
                action: "move",
                id: question.id,
                themeId: targetThemeId
            });
            if (!result?.updated) throw new Error("Le changement de thème n’a pas été confirmé.");
        }
        const sourceQuestions = questionsBank[sourceThemeId].questions;
        const currentIndex = sourceQuestions.indexOf(question);
        if (currentIndex < 0) throw new Error("La question n’existe plus dans son thème d’origine.");
        sourceQuestions.splice(currentIndex, 1);
        questionsBank[targetThemeId].questions.push(question);
        saveCurrentThemeQuestions(sourceThemeId);
        saveCurrentThemeQuestions(targetThemeId);
        renderAdminQuestions();
        setAuthMessage("admin-question-status", "Thème de la question modifié.");
    } catch (error) {
        setAuthMessage("admin-question-status", `Changement de thème impossible : ${error.message}`);
    } finally {
        setAdminOperationPending(false);
        button.disabled = false;
    }
}

function editQuestion(themeId, index) {
    const question = questionsBank[themeId].questions[index];
    const answers = normalizeQuestionAnswers(question.r);
    editingQuestionIndex = index;
    document.getElementById("admin-question-theme").value = themeId;
    document.getElementById("admin-question-text").value = question.q;
    answers.forEach((answer, answerIndex) => {
        document.getElementById(`admin-answer-${answerIndex + 1}`).value = answer;
    });
    document.getElementById("admin-correct-answer").value = question.correct;
    document.getElementById("question-submit-btn").innerText = "Enregistrer la modification";
    document.getElementById("question-cancel-btn").classList.remove("hidden");
    setAuthMessage("question-message", "");
    openAdminQuestionEditor();
}

const deletableResultEmail = "domino2801@gmail.com";
const excludedAdminResultsEmail = "admin@admin.fr";

function getAdminResultsData() {
    const accounts = Object.values(getAccounts());
    const results = getResults();
    const isExcludedEmail = email => String(email || "").trim().toLowerCase() === excludedAdminResultsEmail;
    const excludedIds = new Set([
        ...accounts.filter(account => isExcludedEmail(account.email)).map(account => account.id),
        ...results.filter(result => isExcludedEmail(result.email)).map(result => result.candidateId)
    ].map(id => String(id || "").trim()).filter(id => id && id !== "candidat-inconnu"));
    return {
        accounts: accounts.filter(account => !isExcludedEmail(account.email)
            && !excludedIds.has(String(account.id || "").trim())),
        results: results.filter(result => !isExcludedEmail(result.email)
            && !excludedIds.has(String(result.candidateId || "").trim()))
    };
}
let adminCandidateTrackingRequestId = 0;
let adminCandidateTrackingKey = "";

function renderAdminProgression(progress) {
    const status = document.getElementById("admin-history-progression");
    if (!status) return;
    const maximum = Number(progress?.max_unlocked_questions);
    if (![10, 20, 30, 40, 50].includes(maximum)) {
        status.innerText = "Progression enregistrée indisponible.";
        return;
    }

    const bestScores = [10, 20, 30, 40, 50]
        .map(count => [count, progress[`high_score_${count}`]])
        .filter(([, score]) => score !== null && score !== undefined)
        .map(([count, score]) => `${count} Q : ${score} pts`)
        .join(" · ");
    status.innerText = `Palier enregistré : ${maximum} questions${bestScores ? ` · Meilleurs scores bruts : ${bestScores}` : ""}. Ces valeurs déclaratives ne constituent pas une preuve inviolable.`;
}

function refreshAdminCandidateTrackingView() {
    adminCandidateTrackingKey = "";
    renderAdminResults();
}

function formatAdminTrackingDate(timestamp) {
    const date = timestamp ? new Date(timestamp) : null;
    return date && Number.isFinite(date.getTime())
        ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" }).format(date)
        : "Date inconnue";
}

function renderAdminTrackingActivity(candidateResults, tracking, periodDays, candidateId) {
    const activity = document.getElementById("admin-history-activity");
    if (!activity) return;

    const cutoff = periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const isInPeriod = timestamp => {
        const time = Date.parse(timestamp || "");
        return Number.isFinite(time) && (!cutoff || time >= cutoff);
    };
    const themeLabels = {
        all: "Campagne globale",
        "1": "Thème 1",
        "2": "Thème 2",
        "3": "Thème 3",
        "4": "Thème 4",
        "5": "Thème 5",
        "6": "Thème 6"
    };
    const events = candidateResults
        .filter(result => isInPeriod(result.createdAt))
        .map(result => ({
            source: "QCM-MAJOR",
            timestamp: result.createdAt,
            title: `Résultat ${themeLabels[String(result.theme)] || `thème ${result.theme}`}`,
            detail: `${Number(result.score).toFixed(2)} / 20`
        }));
    const candidateReports = typeof questionReports !== "undefined" && Array.isArray(questionReports)
        ? questionReports.filter(report => String(report.reporter_id) === String(candidateId)
            && isInPeriod(report.created_at))
        : [];
    candidateReports.forEach(report => events.push({
        source: "QCM-MAJOR",
        timestamp: report.created_at,
        title: "Signalement d’une question",
        detail: `${report.quiz_theme === "all" ? "Campagne globale" : `Thème ${report.quiz_theme}`} · ${report.status === "resolved" ? "traité" : "en attente"}`
    }));
    (tracking.inactivity_emails || []).forEach(mail => {
        if (!isInPeriod(mail.attempted_at)) return;
        const labels = {
            sent: "Relance d’inactivité acceptée par Resend",
            failed: "Échec de la relance d’inactivité",
            unknown: "Relance d’inactivité : résultat inconnu",
            sending: "Relance d’inactivité en cours",
            cancelled: "Relance d’inactivité annulée"
        };
        events.push({
            source: "QCM-MAJOR",
            timestamp: mail.sent_at || mail.attempted_at,
            title: labels[mail.status] || "Relance d’inactivité",
            detail: mail.error || ""
        });
    });
    (tracking.documents || []).forEach(documentView => events.push({
        source: "DOCTRINE",
        timestamp: documentView.opened_at,
        title: `${documentView.event_type === "download" ? "Téléchargement" : "Consultation"} d’une ressource`,
        detail: `${documentView.document_title} · module ${documentView.module_id}`
    }));
    (tracking.progress_events || []).forEach(progressEvent => {
        const dossier = progressEvent.dossier ? ` · dossier ${progressEvent.dossier}` : "";
        const labels = {
            module_started: "Module commencé",
            module_completed: "Module terminé",
            dossier_completed: "Dossier marqué « Fait »",
            correction_accessible: "Corrigé rendu accessible"
        };
        events.push({
            source: "DOCTRINE",
            timestamp: progressEvent.created_at,
            title: labels[progressEvent.event_type] || "Progression mise à jour",
            detail: `Module ${progressEvent.module_id}${dossier}`
        });
    });
    (tracking.submissions || []).forEach(submission => events.push({
        source: "DOCTRINE",
        timestamp: submission.created_at,
        title: "Transmission d’une fiche",
        detail: `Dossier ${submission.dossier}`
    }));
    (tracking.signalements || []).forEach(report => events.push({
        source: "DOCTRINE",
        timestamp: report.created_at,
        title: `Signalement · ${report.incident_type}`,
        detail: [
            `module ${report.module_id}`,
            report.resource,
            report.priority,
            report.status === "resolved" ? "traité" : "en attente"
        ].filter(Boolean).join(" · ")
    }));
    events.sort((first, second) => Date.parse(second.timestamp) - Date.parse(first.timestamp));

    const makeActivityCard = (label, timestamp, detail) => {
        const card = document.createElement("article");
        const heading = document.createElement("h4");
        const date = document.createElement("p");
        const description = document.createElement("small");
        card.className = "admin-history-activity-card";
        heading.innerText = label;
        date.innerText = timestamp ? formatAdminTrackingDate(timestamp) : "Aucune activité sur cette période";
        description.innerText = detail;
        card.append(heading, date, description);
        return card;
    };
    const quizResults = candidateResults
        .filter(result => isInPeriod(result.createdAt))
        .sort((first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt));
    const scores = quizResults.map(result => Number(result.score)).filter(Number.isFinite);
    const average = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
    const recent = scores.slice(-3);
    const previous = scores.slice(-6, -3);
    const trendDelta = scores.length >= 6
        ? recent.reduce((sum, score) => sum + score, 0) / recent.length
            - previous.reduce((sum, score) => sum + score, 0) / previous.length
        : null;
    const trend = trendDelta === null
        ? "Tendance : 6 séries sont nécessaires pour comparer les 3 dernières aux 3 précédentes."
        : `Tendance : ${trendDelta >= 0 ? "+" : ""}${trendDelta.toFixed(2)} pt (moyenne des 3 dernières séries comparée aux 3 précédentes).`;
    const doctrineEvents = events.filter(event => event.source === "DOCTRINE");
    const latestQuiz = quizResults.at(-1);
    const latestQcmEvent = events.find(event => event.source === "QCM-MAJOR");
    const latestDoctrine = doctrineEvents[0];
    activity.replaceChildren(
        makeActivityCard(
            "Activité QCM-MAJOR",
            latestQcmEvent?.timestamp,
            `${scores.length} série(s)${average === null ? "" : ` · moyenne ${average.toFixed(2)} / 20`} · ${trend}${latestQcmEvent && latestQcmEvent.timestamp !== latestQuiz?.createdAt ? ` Dernier événement : ${latestQcmEvent.title}.` : ""}`
        ),
        makeActivityCard(
            "Activité DOCTRINE",
            latestDoctrine?.timestamp,
            latestDoctrine?.title || "Aucun événement DOCTRINE enregistré dans la période."
        )
    );
}

function renderAdminThemeSummary(candidateResults, periodDays) {
    const container = document.getElementById("admin-history-theme-summary");
    if (!container) return;

    const cutoff = periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const labels = [
        ["all", "Campagne globale"],
        ["1", "Thème 1 · Organisation et Commandement"],
        ["2", "Thème 2 · Matériels, Armements et Technologies"],
        ["3", "Thème 3 · Lois de Programmation Militaire"],
        ["4", "Thème 4 · Opérations Extérieures"],
        ["5", "Thème 5 · Histoire & Traditions"],
        ["6", "Thème 6 · Implantation des unités"]
    ];
    container.replaceChildren();
    labels.forEach(([theme, label]) => {
        const scores = candidateResults
            .filter(result => String(result.theme) === theme
                && result.createdAt
                && Number.isFinite(Date.parse(result.createdAt))
                && (!cutoff || Date.parse(result.createdAt) >= cutoff))
            .sort((first, second) => Date.parse(first.createdAt) - Date.parse(second.createdAt))
            .map(result => Number(result.score))
            .filter(Number.isFinite);
        const card = document.createElement("article");
        const title = document.createElement("h4");
        const average = document.createElement("p");
        const trend = document.createElement("small");
        card.className = "admin-history-theme-card";
        title.innerText = label;
        if (scores.length) {
            const mean = values => values.reduce((sum, score) => sum + score, 0) / values.length;
            const meanScore = mean(scores);
            const change = scores.length >= 6 ? mean(scores.slice(-3)) - mean(scores.slice(-6, -3)) : null;
            average.innerText = `${scores.length} série(s) · moyenne ${meanScore.toFixed(2)} / 20`;
            trend.innerText = change === null
                ? "Tendance : 6 séries sont nécessaires."
                : `Tendance : ${change >= 0 ? "+" : ""}${change.toFixed(2)} pt`;
        } else {
            average.innerText = "Aucun résultat sur cette période.";
            trend.innerText = "";
        }
        card.append(title, average, trend);
        container.appendChild(card);
    });
}

async function loadAdminCandidateTracking(candidateId, candidateResults, periodDays) {
    const status = document.getElementById("admin-history-status");
    const progression = document.getElementById("admin-history-progression");
    const activity = document.getElementById("admin-history-activity");
    if (!candidateId) {
        adminCandidateTrackingKey = "";
        adminCandidateTrackingRequestId++;
        if (status) status.innerText = "Suivi DOCTRINE indisponible : identifiant Supabase du candidat introuvable.";
        if (progression) progression.innerText = "";
        if (activity) activity.replaceChildren();
        return;
    }

    const key = `${candidateId}:${periodDays}`;
    if (typeof supabase === "undefined" || !supabase) {
        adminCandidateTrackingKey = key;
        if (status) status.innerText = "Suivi DOCTRINE indisponible sans connexion à Supabase.";
        if (progression) progression.innerText = "Progression enregistrée indisponible.";
        if (activity) activity.replaceChildren();
        return;
    }
    if (adminCandidateTrackingKey === key) return;
    adminCandidateTrackingKey = key;
    const requestId = ++adminCandidateTrackingRequestId;
    if (status) status.innerText = "Chargement des événements DOCTRINE…";
    if (progression) progression.innerText = "Chargement de la progression enregistrée…";
    if (activity) activity.replaceChildren();

    try {
        const accessToken = getStoredSupabaseSession()?.access_token;
        if (!accessToken) throw new Error("Session administrateur indisponible.");
        const since = periodDays > 0
            ? new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000).toISOString()
            : null;
        const tracking = await supabaseRestRequest("/rpc/get_admin_candidate_tracking", {
            method: "POST",
            accessToken,
            body: { p_user_id: candidateId, p_since: since }
        });
        if (requestId !== adminCandidateTrackingRequestId
            || getStoredSupabaseSession()?.access_token !== accessToken) return;
        if (!tracking || typeof tracking !== "object"
            || !Array.isArray(tracking.documents)
            || !Array.isArray(tracking.progress_events)
            || !Array.isArray(tracking.submissions)
            || !Array.isArray(tracking.signalements)) {
            throw new Error("Réponse du suivi candidat invalide.");
        }
        renderAdminProgression(tracking.progress);
        renderAdminTrackingActivity(candidateResults, tracking, periodDays, candidateId);
        if (status) status.innerText = "";
    } catch (error) {
        if (requestId !== adminCandidateTrackingRequestId) return;
        console.warn("Chargement du suivi candidat impossible.", error);
        const detail = String(error?.message || error);
        if (status) status.innerText = `Suivi DOCTRINE indisponible : ${detail}. Vérifiez les migrations et actualisez les données administrateur.`;
        if (progression) progression.innerText = "Progression enregistrée indisponible.";
        if (activity) activity.replaceChildren();
    }
}

function isResultDeletable(result) {
    return String(result?.email || "").trim().toLowerCase() === deletableResultEmail;
}

async function deleteAdminResult(resultId) {
    if (!resultId) return;
    const result = getResults().find(candidate => candidate.id === resultId);
    if (!isResultDeletable(result)) return;
    if (!window.confirm("Supprimer définitivement ce résultat ?")) return;

    setResults(getResults().filter(candidate => candidate.id !== resultId));
    queueResultDelete(resultId);
    renderAdminResults();
    renderGlobalRanking(getResults());

    if (!supabase) return;
    try {
        await flushPendingResultSync();
        setAuthMessage("admin-data-status", "");
    } catch (error) {
        setAuthMessage("admin-data-status", `Suppression impossible : ${error.message}`);
    }
}

function getDefaultAdminMilestone(date = new Date()) {
    if (date.getFullYear() < 2027) return "2027-01";
    if (date.getFullYear() > 2027) return "2027-08";
    return `2027-${String(Math.min(date.getMonth() + 1, 8)).padStart(2, "0")}`;
}

function renderAdminThemeAcquisition(results, milestoneValue) {
    const container = document.getElementById("admin-theme-acquisition");
    if (!container) return;

    const themes = [
        ["1", "Organisation et Commandement"],
        ["2", "Matériels, Armements et Technologies"],
        ["3", "Lois de Programmation Militaire"],
        ["4", "Opérations Extérieures"],
        ["5", "Histoire & Traditions"],
        ["6", "Implantation des unités"]
    ];
    const milestones = [
        { value: "2027-01", label: "janvier", threshold: 60, month: 1 },
        { value: "2027-02", label: "février", threshold: 60, month: 2 },
        { value: "2027-03", label: "mars", threshold: 70, month: 3 },
        { value: "2027-04", label: "avril", threshold: 70, month: 4 },
        { value: "2027-05", label: "mai", threshold: 80, month: 5 },
        { value: "2027-06", label: "juin", threshold: 80, month: 6 },
        { value: "2027-07", label: "juillet", threshold: 85, month: 7 },
        { value: "2027-08", label: "août", threshold: 90, month: 8 }
    ];
    const milestone = milestones.find(item => item.value === milestoneValue) || milestones[0];
    const cutoff = new Date(2027, milestone.month, 1).getTime();
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    const body = document.createElement("tbody");
    const summary = document.createElement("p");
    const acquiredCount = { value: 0 };

    table.className = "admin-table admin-theme-acquisition-table";
    summary.className = "admin-theme-acquisition-summary";
    ["Thème", "Moyenne des bonnes réponses", "Seuil requis", "État"].forEach(label => {
        const cell = document.createElement("th");
        cell.innerText = label;
        headerRow.appendChild(cell);
    });
    head.appendChild(headerRow);
    table.append(head, body);

    themes.forEach(([themeId, label]) => {
        const attempts = results.filter(result => {
            if (String(result.theme) !== themeId) return false;
            const timestamp = Date.parse(result.createdAt || "");
            if (!Number.isFinite(timestamp) || timestamp >= cutoff) return false;
            const correct = Number(result.correct);
            const total = Number(result.total) || Number(result.correct) + Number(result.wrong) + Number(result.skipped);
            return Number.isFinite(correct) && Number.isFinite(total) && total > 0;
        });
        const percentages = attempts.map(result => {
            const correct = Number(result.correct);
            const total = Number(result.total) || Number(result.correct) + Number(result.wrong) + Number(result.skipped);
            return correct / total * 100;
        });
        const average = percentages.length
            ? percentages.reduce((total, percentage) => total + percentage, 0) / percentages.length
            : null;
        const acquired = average !== null && average > milestone.threshold;
        if (acquired) acquiredCount.value += 1;

        const row = document.createElement("tr");
        const values = [
            label,
            average === null ? "—" : `${average.toFixed(1)} %`,
            `> ${milestone.threshold} %`,
            acquired ? "ACQUIS" : average === null ? "NON ACQUIS — aucun résultat" : "NON ACQUIS"
        ];
        values.forEach((value, index) => {
            const cell = document.createElement("td");
            cell.innerText = value;
            cell.setAttribute("data-label", ["Thème", "Moyenne des bonnes réponses", "Seuil requis", "État"][index]);
            if (index === 3) {
                cell.className = `admin-theme-acquisition-status ${acquired ? "is-acquired" : "is-not-acquired"}`;
            }
            row.appendChild(cell);
        });
        body.appendChild(row);
    });

    summary.innerText = `${acquiredCount.value} thème(s) acquis sur ${themes.length} au jalon ${milestone.label}.`;
    container.replaceChildren(summary, table);
}

let adminDoctrineModuleProgress = new Map();
let adminDoctrineModuleProgressLoaded = false;
let adminDoctrineModuleProgressPromise = null;
let adminDoctrineModuleProgressError = "";

function ensureAdminDoctrineModuleProgressLoaded() {
    if (adminDoctrineModuleProgressLoaded || adminDoctrineModuleProgressPromise || !hasSupabaseAuth()) return;
    adminDoctrineModuleProgressPromise = (async () => {
        const session = getStoredSupabaseSession();
        if (!session?.access_token) throw new Error("Session administrateur indisponible.");
        const rows = await supabaseRestRequest("/rpc/get_admin_candidate_module_progress", {
            method: "POST",
            body: {},
            accessToken: session.access_token
        });
        const progress = new Map();
        (Array.isArray(rows) ? rows : []).forEach(row => {
            const id = String(row.user_id || "").trim();
            if (!id) return;
            const completed = [...new Set((Array.isArray(row.completed_modules) ? row.completed_modules : []).map(String))]
                .filter(moduleId => /^[1-7]$/.test(moduleId));
            const started = [...new Set((Array.isArray(row.started_modules) ? row.started_modules : []).map(String))]
                .filter(moduleId => /^[1-7]$/.test(moduleId));
            progress.set(id, {
                completedModules: completed,
                startedModules: started,
                lastActivity: Date.parse(row.last_activity || "")
            });
        });
        adminDoctrineModuleProgress = progress;
        adminDoctrineModuleProgressError = "";
        adminDoctrineModuleProgressLoaded = true;
    })().catch(error => {
        adminDoctrineModuleProgressError = "Progression DOCTRINE indisponible : " + (error?.message || "erreur de chargement") + ". Appliquez la migration de suivi des 7 modules.";
        adminDoctrineModuleProgressLoaded = true;
    }).finally(() => {
        adminDoctrineModuleProgressPromise = null;
        const section = document.getElementById("admin-results-section");
        if (section && !section.classList.contains("hidden")) renderAdminResults();
        const operationalSection = document.getElementById("admin-operational-section");
        if (operationalSection && !operationalSection.classList.contains("hidden")) renderAdminOperationalDashboard();
    });
}

function classifyAdminDoctrineCandidate(summary) {
    const progress = adminDoctrineModuleProgress.get(String(summary.id || ""));
    const completedCount = progress?.completedModules.length || 0;
    const doctrineLastActivity = progress?.lastActivity;
    const lastActivity = Math.max(
        Number.isFinite(summary.lastActivity) ? summary.lastActivity : 0,
        Number.isFinite(doctrineLastActivity) ? doctrineLastActivity : 0
    ) || NaN;
    const reminder = adminInactivityReminderDates.get(String(summary.id || ""));
    const reminderSentAt = reminder?.sentAt;
    const reminderActivityAt = reminder?.activityAt;
    const inactivityDelayElapsed = Number.isFinite(reminderSentAt)
        && Number.isFinite(reminderActivityAt)
        && Date.now() >= reminderSentAt + (2 * 24 * 60 * 60 * 1000);
    const noActivitySinceReminder = Number.isFinite(lastActivity)
        && lastActivity <= reminderActivityAt;
    let status = "none";
    let label = "Non prêt";
    if (completedCount === 7) {
        status = "ready";
        label = "Prêt";
    } else if (progress && completedCount <= 1 && inactivityDelayElapsed && noActivitySinceReminder) {
        status = "struggling";
        label = "En difficulté";
    } else if (completedCount >= 2) {
        status = "watch";
        label = "À suivre";
    }
    return {
        ...summary,
        status,
        dashboardStatusLabel: label,
        completedModuleCount: completedCount,
        startedModuleCount: progress?.startedModules.length || 0,
        doctrineProgressKnown: Boolean(progress),
        doctrineLastActivity,
        lastActivity,
        moduleProgressText: progress ? completedCount + "/7 modules validés" : "Progression DOCTRINE non synchronisée"
    };
}

function getAdminDashboardSummaries(specialtyId = "admin-dashboard-specialty", searchId = "admin-dashboard-search", classificationMode = "doctrine", concoursFilter = "BM4") {
    const search = (document.getElementById(searchId)?.value || "").trim().toLowerCase();
    const specialty = document.getElementById(specialtyId)?.value || "";
    const useDoctrine = classificationMode !== "qcm";
    const all = buildCandidateSummaries(getAdminResultsData())
        .filter(summary => String(summary.specialty || "").trim().toUpperCase() !== "OG")
        .filter(summary => String(summary.concours || "BM4").trim().toUpperCase() === String(concoursFilter || "BM4").trim().toUpperCase())
        .map(summary => {
            const withReminder = {
                ...summary,
                inactivityReminderSent: adminInactivityReminderIds.has(summary.id)
            };
            if (useDoctrine) return classifyAdminDoctrineCandidate(withReminder);
            const labels = {
                struggling: "En difficulté",
                none: "Non prêt",
                watch: "À suivre",
                ready: "Prêt"
            };
            return {
                ...withReminder,
                dashboardStatusLabel: labels[summary.status] || "Non prêt",
                moduleProgressText: "Résultats QCM-MAJOR uniquement"
            };
        });
    const scoped = all.filter(summary =>
        (!specialty || summary.specialty === specialty)
        && (!search || `${summary.name} ${summary.email}`.toLowerCase().includes(search)));
    return {
        all,
        filtered: sortByPriority(scoped),
        hasFilter: Boolean(specialty || search)
    };
}

function renderAdminCandidateDashboard(config = {}) {
    const specialtyId = config.specialtyId || "admin-dashboard-specialty";
    const cardsId = config.cardsId || "admin-dashboard-cards";
    const messageId = config.messageId || "admin-dashboard-message";
    const searchId = config.searchId || "admin-dashboard-search";
    const classificationMode = config.classificationMode || "doctrine";
    const concoursFilter = config.concoursFilter || "BM4";
    const cards = document.getElementById(cardsId);
    if (!cards) return;
    const specialtySelect = document.getElementById(specialtyId);
    const { all, filtered } = getAdminDashboardSummaries(specialtyId, searchId, classificationMode, concoursFilter);
    if (specialtySelect) {
        const selected = specialtySelect.value;
        const specialties = [...new Set(all.map(summary => summary.specialty).filter(Boolean))]
            .sort((first, second) => first.localeCompare(second, "fr"));
        specialtySelect.replaceChildren(new Option("Toutes les spécialités", ""));
        specialties.forEach(value => specialtySelect.appendChild(new Option(value, value)));
        specialtySelect.value = specialties.includes(selected) ? selected : "";
    }
    const candidateFilter = document.getElementById("admin-results-candidate-filter");
    const renderOptions = {
        selected: candidateFilter?.value || "",
        onSelect: (candidate, wasSelected) => {
            if (!candidateFilter) return;
            const key = candidate.email || candidate.id;
            candidateFilter.value = wasSelected || !key ? "" : key;
            if (candidateFilter.value !== (wasSelected ? "" : key) && key) {
                candidateFilter.appendChild(new Option(candidate.name, key));
                candidateFilter.value = key;
            }
            renderAdminResults();
            if (candidateFilter.value) {
                document.getElementById("admin-history-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        }
    };
    cards.replaceChildren();
    const statusGroups = ["struggling", "none", "watch", "ready"].map(status => ({ status, summaries: filtered.filter(summary => summary.status === status) }));
    statusGroups.forEach(({ status, summaries }) => {
        const accordion = document.createElement("details");
        accordion.className = "admin-dashboard-status-accordion";
        accordion.style.setProperty("--status-color", STATUSES[status].color);
        const heading = document.createElement("summary");
        const label = {
            struggling: "Candidats en difficulté",
            none: "Candidats non prêts",
            watch: "Candidats à suivre",
            ready: "Candidats prêts"
        }[status];
        heading.textContent = `${label} (${summaries.length})`;
        const groupCards = document.createElement("div");
        groupCards.className = "admin-dashboard-cards admin-dashboard-status-cards";
        if (summaries.length) {
            renderCandidateDashboard(groupCards, summaries, document, renderOptions);
        } else {
            const empty = document.createElement("p");
            empty.className = "admin-dashboard-status-empty";
            empty.textContent = "Aucun candidat dans cette catégorie.";
            groupCards.appendChild(empty);
        }
        accordion.append(heading, groupCards);
        cards.appendChild(accordion);
    });
    const message = document.getElementById(messageId);
    if (message) message.innerText = [
        classificationMode === "qcm" ? "" : adminDoctrineModuleProgressError,
        adminInactivityReminderError,
        filtered.length ? "" : "Aucun candidat ne correspond à la sélection."
    ].filter(Boolean).join(" ");
}

async function exportAdminCandidateReportPdf(config = {}) {
    const specialtyId = config.specialtyId || "admin-dashboard-specialty";
    const searchId = config.searchId || "admin-dashboard-search";
    const messageId = config.messageId || "admin-dashboard-message";
    const { filtered, hasFilter } = getAdminDashboardSummaries(specialtyId, searchId, config.classificationMode || "doctrine");
    if (!filtered.length) {
        setAuthMessage(messageId, "Aucun candidat à exporter.");
        return;
    }
    const blob = buildCandidateReportPdf(filtered, { scopeLabel: hasFilter ? "sélection filtrée" : "promotion entière" });
    const fileName = `suivi-candidats-bm4-${new Date().toISOString().slice(0, 10)}.pdf`;
    const file = new File([blob], fileName, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] }) && window.matchMedia?.("(pointer: coarse)").matches) {
        try {
            await navigator.share({ files: [file], title: "Suivi des candidats BM4" });
            setAuthMessage(messageId, "Suivi partagé.");
            return;
        } catch (error) {
            if (error?.name === "AbortError") return;
        }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setAuthMessage(messageId, `${fileName} téléchargé.`);
}

function renderAdminOperationalDashboard() {
    ensureAdminDoctrineModuleProgressLoaded();
    renderAdminCandidateDashboard({
        specialtyId: "admin-operational-dashboard-specialty",
        cardsId: "admin-operational-dashboard-cards",
        messageId: "admin-operational-dashboard-message",
        concoursFilter: "BM4"
    });
    renderAdminCandidateDashboard({
        specialtyId: "admin-operational-ods-specialty",
        cardsId: "admin-operational-ods-cards",
        messageId: "admin-operational-ods-message",
        concoursFilter: "ODS"
    });
    renderAdminCandidateDashboard({
        specialtyId: "admin-operational-emia-specialty",
        cardsId: "admin-operational-emia-cards",
        messageId: "admin-operational-emia-message",
        concoursFilter: "EMIA"
    });
}

function renderAdminResults() {
    const list = document.getElementById("admin-results-table");
    const { results, accounts } = getAdminResultsData();
    if (!list) return;
    renderAdminCandidateDashboard({ classificationMode: "qcm" });
    renderAdminCandidateDashboard({
        specialtyId: "admin-ods-specialty",
        cardsId: "admin-ods-cards",
        messageId: "admin-ods-message",
        classificationMode: "qcm",
        concoursFilter: "ODS"
    });
    renderAdminCandidateDashboard({
        specialtyId: "admin-emia-specialty",
        cardsId: "admin-emia-cards",
        messageId: "admin-emia-message",
        classificationMode: "qcm",
        concoursFilter: "EMIA"
    });
    const candidateFilter = document.getElementById("admin-results-candidate-filter");
    const search = document.getElementById("admin-results-search")?.value.trim().toLowerCase() || "";
    let selectedCandidate = candidateFilter?.value || "";
    const selectedTheme = document.getElementById("admin-results-theme-filter")?.value || "";
    const candidates = new Map();
    const keysById = new Map();
    const keysByEmail = new Map();
    const idsByKey = new Map();
    const emailKey = value => String(value || "").trim().toLowerCase();

    accounts.forEach(account => {
        const value = String(account.email || account.id || "").trim();
        if (!value) return;
        const id = String(account.id || "").trim();
        const email = emailKey(account.email);
        candidates.set(value, {
            account,
            email: String(account.email || "").trim(),
            name: String(account.name || "").trim(),
            label: `${account.name || account.email || value}${account.email && account.name ? ` • ${account.email}` : ""}`
        });
        if (id) {
            keysById.set(id, value);
            idsByKey.set(value, id);
        }
        if (email) keysByEmail.set(email, value);
    });
    results.forEach(result => {
        const id = String(result.candidateId || "").trim();
        const email = emailKey(result.email);
        if (id && id !== "candidat-inconnu" && !keysById.has(id)) {
            const emailCandidate = email && keysByEmail.get(email);
            const value = emailCandidate && idsByKey.has(emailCandidate) && idsByKey.get(emailCandidate) !== id
                ? id
                : emailCandidate || String(result.email || id).trim();
            const uniqueValue = idsByKey.has(value) && idsByKey.get(value) !== id ? id : value;
            keysById.set(id, uniqueValue);
            idsByKey.set(uniqueValue, id);
            if (email && !keysByEmail.has(email)) keysByEmail.set(email, uniqueValue);
        }
    });
    const resultCandidateKey = result => {
        const id = String(result.candidateId || "").trim();
        const email = emailKey(result.email);
        return (id && id !== "candidat-inconnu" && keysById.get(id))
            || (email && keysByEmail.get(email))
            || String(result.email || (id !== "candidat-inconnu" && id) || result.name || result.label || "").trim();
    };
    results.forEach(result => {
        const value = resultCandidateKey(result);
        if (!value) return;
        if (result.email && !keysByEmail.has(emailKey(result.email))) keysByEmail.set(emailKey(result.email), value);
        if (!candidates.has(value)) {
            const label = result.name || result.label || result.email || value;
            candidates.set(value, {
                email: String(result.email || "").trim(),
                name: String(result.name || result.label || "").trim(),
                label: `${label}${result.email && result.name ? ` • ${result.email}` : ""}`
            });
        } else if (!candidates.get(value).email && result.email) {
            candidates.get(value).email = String(result.email).trim();
        }
        if (!candidates.get(value).name && (result.name || result.label)) {
            candidates.get(value).name = String(result.name || result.label).trim();
        }
    });
    if (candidateFilter) {
        selectedCandidate = keysById.get(selectedCandidate)
            || keysByEmail.get(emailKey(selectedCandidate))
            || selectedCandidate;
        candidateFilter.innerHTML = "";
        candidateFilter.appendChild(new Option("Tous les candidats", ""));
        [...candidates.entries()]
            .sort((first, second) => first[1].label.localeCompare(second[1].label, "fr"))
            .forEach(([value, candidate]) => candidateFilter.appendChild(new Option(candidate.label, value)));
        candidateFilter.value = candidates.has(selectedCandidate) ? selectedCandidate : "";
        selectedCandidate = candidateFilter.value;
    }

    const historyPanel = document.getElementById("admin-history-panel");
    const candidateDirectory = document.getElementById("admin-results-candidates");
    const candidateDirectoryStatus = document.getElementById("admin-results-candidates-status");
    if (candidateDirectory) {
        const emailSearch = search.trim().toLowerCase();
        const emailCandidates = [...candidates.entries()]
            .filter(([, candidate]) => {
                const email = String(candidate.email || "").trim().toLowerCase();
                return email && email.includes(emailSearch);
            })
            .sort((first, second) =>
                String(first[1].email).localeCompare(String(second[1].email), "fr", { sensitivity: "base" })
            );
        const emailCounts = new Map();
        emailCandidates.forEach(([, candidate]) => {
            const email = String(candidate.email).trim().toLowerCase();
            emailCounts.set(email, (emailCounts.get(email) || 0) + 1);
        });
        candidateDirectory.replaceChildren();
        emailCandidates.forEach(([value, candidate]) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "admin-candidate-email";
            const email = String(candidate.email).trim();
            button.innerText = emailCounts.get(email.toLowerCase()) > 1
                ? `${email} · ${candidate.name || idsByKey.get(value) || "compte distinct"}`
                : email;
            button.setAttribute("role", "listitem");
            button.setAttribute("aria-pressed", String(value === selectedCandidate));
            button.addEventListener("click", () => {
                if (candidateFilter) candidateFilter.value = value;
                renderAdminResults();
            });
            candidateDirectory.appendChild(button);
        });
        if (candidateDirectoryStatus) {
            candidateDirectoryStatus.innerText = emailCandidates.length
                ? ""
                : "Aucune adresse e-mail trouvée.";
        }
    }
    const historyStatus = document.getElementById("admin-history-status");
    const milestoneSelect = document.getElementById("admin-history-milestone");
    if (milestoneSelect && !milestoneSelect.dataset.initialized) {
        milestoneSelect.value = getDefaultAdminMilestone();
        milestoneSelect.dataset.initialized = "true";
    }
    historyPanel?.classList.toggle("hidden", !selectedCandidate);
    if (selectedCandidate) {
        const selected = candidates.get(selectedCandidate);
        const title = document.getElementById("admin-history-title");
        if (title) title.innerText = `Notes de ${selected?.email || selected?.label || "ce candidat"}`;
    } else {
        const title = document.getElementById("admin-history-title");
        if (title) title.innerText = "Détails des notes du candidat";
    }
    if (historyStatus) {
        historyStatus.innerText = "";
    }
    const candidateResults = selectedCandidate ? results.filter(result =>
            resultCandidateKey(result) === selectedCandidate
        ) : [];
    if (selectedCandidate) {
        const account = candidates.get(selectedCandidate)?.account;
        const ids = [...new Set(candidateResults.map(result => result.candidateId).filter(id => id && id !== "candidat-inconnu"))];
        const candidateId = account?.id || (ids.length === 1 ? ids[0] : null);
        void loadAdminCandidateTracking(
            candidateId,
            candidateResults,
            Number(document.getElementById("admin-history-period")?.value || 0)
        );
    } else {
        adminCandidateTrackingKey = "";
        adminCandidateTrackingRequestId++;
        const progression = document.getElementById("admin-history-progression");
        if (progression) progression.innerText = "";
        const status = document.getElementById("admin-history-status");
        if (status) status.innerText = "";
        document.getElementById("admin-history-activity")?.replaceChildren();
        document.getElementById("admin-history-theme-summary")?.replaceChildren();
    }
    renderCandidateHistory(
        candidateResults,
        "",
        "",
        Number(document.getElementById("admin-history-period")?.value || 0),
        { prefix: "admin-history", filterCandidate: false }
    );
    renderAdminThemeSummary(
        candidateResults,
        Number(document.getElementById("admin-history-period")?.value || 0)
    );
    renderAdminThemeAcquisition(candidateResults, milestoneSelect?.value || getDefaultAdminMilestone());

    list.innerHTML = "";

    const filteredResults = results.filter(result => {
        const candidateKey = resultCandidateKey(result);
        const searchable = `${result.name || ""} ${result.label || ""} ${result.email || ""} ${result.score} ${result.date}`.toLowerCase();
        return (!selectedCandidate || candidateKey === selectedCandidate)
            && (!selectedTheme || String(result.theme) === selectedTheme) && (!search || searchable.includes(search));
    });
    getAdminListPage("results", filteredResults, `${selectedCandidate}:${selectedTheme}:${search}`).forEach(result => {
        const row = document.createElement("tr");
        const candidateCell = document.createElement("td");
        const scoreCell = document.createElement("td");
        const answersCell = document.createElement("td");
        const dateCell = document.createElement("td");
        const actionCell = document.createElement("td");
        candidateCell.innerText = result.label || result.name || result.email || "Candidat inconnu";
        scoreCell.innerText = `${result.score.toFixed(2)} / 20`;
        answersCell.innerText = `${result.correct} correcte(s), ${result.wrong} fausse(s), ${result.skipped} passée(s)`;
        dateCell.innerText = result.createdAt && Number.isFinite(Date.parse(result.createdAt))
            ? new Date(result.createdAt).toLocaleString("fr-FR")
            : result.date || "Date inconnue";
        if (isResultDeletable(result)) {
            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.className = "admin-delete-btn";
            deleteButton.innerText = "Supprimer";
            deleteButton.addEventListener("click", () => deleteAdminResult(result.id));
            actionCell.appendChild(deleteButton);
        }
        row.append(candidateCell, scoreCell, answersCell, dateCell, actionCell);
        labelAdminRow(row, ["Candidat", "Note", "Réponses", "Date", "Action"]);
        list.appendChild(row);
    });
}

function renderAdminQuestionReports() {
    const badge = document.getElementById("admin-question-reports-badge");
    const pendingCount = questionReports.filter(report => report.status !== "resolved").length;
    if (typeof navigator !== "undefined" && typeof navigator.setAppBadge === "function") {
        const badgeUpdate = pendingCount > 0
            ? navigator.setAppBadge(pendingCount)
            : navigator.clearAppBadge?.();
        badgeUpdate?.catch(error => console.warn("Mise à jour du badge de l’application impossible.", error));
    }
    if (badge) {
        badge.innerText = pendingCount > 99 ? "99+" : String(pendingCount);
        badge.classList.toggle("hidden", pendingCount === 0);
        badge.setAttribute("aria-hidden", String(pendingCount === 0));
    }
    const reportsButton = document.querySelector('[data-admin-section="question-reports"]');
    reportsButton?.setAttribute(
        "aria-label",
        pendingCount > 0 ? `Signalements, ${pendingCount} à traiter` : "Signalements"
    );

    const list = document.getElementById("admin-question-reports-table");
    if (!list) return;
    list.innerHTML = "";

    const filter = document.getElementById("admin-reports-filter")?.value || "pending";
    const filteredReports = questionReports.filter(report => filter === "all"
        || (filter === "resolved" ? report.status === "resolved" : report.status !== "resolved"));
    const visibleReports = getAdminListPage("reports", filteredReports, filter);
    if (filteredReports.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 6;
        cell.innerText = "Aucun signalement pour ce filtre.";
        row.appendChild(cell);
        list.appendChild(row);
        return;
    }

    visibleReports.forEach(report => {
        const row = document.createElement("tr");
        const questionCell = document.createElement("td");
        const detailsCell = document.createElement("td");
        const reporterCell = document.createElement("td");
        const dateCell = document.createElement("td");
        const statusCell = document.createElement("td");
        const actionCell = document.createElement("td");
        const resolveButton = document.createElement("button");
        const deleteButton = document.createElement("button");
        const answers = Array.isArray(report.answers) ? report.answers : [];
        const bankQuestion = Object.values(questionsBank)
            .flatMap(theme => theme.questions)
            .find(question => String(question.id) === String(report.question_id));
        const expectedAnswer = bankQuestion
            ? normalizeQuestionAnswers(bankQuestion.r)[bankQuestion.correct]
            : Number.isInteger(report.correct_answer_index)
                ? answers[report.correct_answer_index]
                : null;

        questionCell.className = "question-report-content";
        questionCell.innerText = [
            report.question_text || "Question indisponible",
            `Réponses : ${answers.join(" | ") || "Non renseignées"}`,
            `Bonne réponse enregistrée : ${expectedAnswer || "À vérifier dans la banque"}`,
            `Campagne : ${report.quiz_theme === "all" ? "Globale" : report.quiz_theme}`
        ].join("\n");
        detailsCell.innerText = report.details || "Aucun détail fourni.";
        reporterCell.innerText = report.reporter_email || "E-mail indisponible";
        dateCell.innerText = report.created_at
            ? new Date(report.created_at).toLocaleString("fr-FR")
            : "Date inconnue";
        statusCell.innerText = report.status === "resolved" ? "Traité" : "À traiter";
        if (report.status !== "resolved") {
            resolveButton.type = "button";
            resolveButton.className = "admin-edit-btn";
            resolveButton.innerText = "Marquer comme traité";
            resolveButton.addEventListener("click", async () => {
                resolveButton.disabled = true;
                setAdminOperationPending(true);
                try {
                    await supabaseRestRequest(`/question_reports?id=eq.${encodeURIComponent(report.id)}`, {
                        method: "PATCH",
                        accessToken: getStoredSupabaseSession()?.access_token,
                        prefer: "return=minimal",
                        body: { status: "resolved" }
                    });
                    report.status = "resolved";
                    renderAdminQuestionReports();
                    refreshAdminCandidateTrackingView();
                } catch (error) {
                    setAuthMessage("admin-question-reports-status", `Mise à jour impossible : ${error.message}`);
                } finally {
                    setAdminOperationPending(false);
                    resolveButton.disabled = false;
                }
            });
            actionCell.appendChild(resolveButton);
        }

        deleteButton.type = "button";
        deleteButton.className = "admin-delete-btn";
        deleteButton.innerText = "Effacer signalement";
        deleteButton.addEventListener("click", async () => {
            const confirmed = await showConfirmOverlay({
                title: "Effacer le signalement ?",
                message: "Cette action supprimera définitivement ce signalement.",
                okLabel: "OUI",
                cancelLabel: "NON"
            });
            if (!confirmed) return;

            deleteButton.disabled = true;
            setAdminOperationPending(true);
            try {
                await supabaseRestRequest(`/question_reports?id=eq.${encodeURIComponent(report.id)}`, {
                    method: "DELETE",
                    accessToken: getStoredSupabaseSession()?.access_token,
                    prefer: "return=minimal"
                });
                questionReports = questionReports.filter(item => item.id !== report.id);
                renderAdminQuestionReports();
                refreshAdminCandidateTrackingView();
                setAuthMessage("admin-question-reports-status", "Signalement effacé.");
            } catch (error) {
                setAuthMessage("admin-question-reports-status", `Suppression impossible : ${error.message}`);
            } finally {
                setAdminOperationPending(false);
                deleteButton.disabled = false;
            }
        });
        actionCell.appendChild(deleteButton);
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "admin-edit-btn";
        editButton.innerText = "Corriger la question";
        editButton.addEventListener("click", () => {
            const match = Object.entries(questionsBank).flatMap(([themeId, theme]) =>
                theme.questions.map((question, index) => ({ question, index, themeId }))
            ).find(item => report.question_id
                ? String(item.question.id) === String(report.question_id)
                : item.question.q === report.question_text);
            if (!match) {
                setAuthMessage("admin-question-reports-status", "Question introuvable dans la banque. Actualisez les données.");
                return;
            }
            switchAdminSection("questions");
            editQuestion(match.themeId, match.index);
            adminEditingReportId = report.id;
            document.getElementById("admin-resolve-report-label").classList.remove("hidden");
        });
        actionCell.prepend(editButton);

        row.append(questionCell, detailsCell, reporterCell, dateCell, statusCell, actionCell);
        labelAdminRow(row, ["Question", "Détail", "Candidat", "Date", "Statut", "Actions"]);
        list.appendChild(row);
    });
}

function renderGlobalRanking(results) {
    const section = document.getElementById("global-ranking-section");
    const list = document.getElementById("global-ranking-list");
    const loginSection = document.getElementById("login-global-ranking-section");
    const loginList = document.getElementById("login-global-ranking-list");
    const historySection = document.getElementById("history-global-ranking-section");
    const historyList = document.getElementById("history-global-ranking-list");
    if ((!section || !list)
        && (!loginSection || !loginList)
        && (!historySection || !historyList)) return;
    const rankingDateFormatter = new Intl.DateTimeFormat("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    });

    const ranking = results
        .filter(result => result.theme === "all")
        .sort((first, second) => {
            const scoreDifference = second.score - first.score;
            if (scoreDifference !== 0) return scoreDifference;
            return String(first.createdAt).localeCompare(String(second.createdAt));
        })
        .slice(0, 3);
    const loginRanking = getPublicGlobalRanking();
    const effectiveGlobalRanking = loginRanking.length > 0 ? loginRanking : ranking;

    [list, loginList, historyList].filter(Boolean).forEach(target => {
        target.innerHTML = "";
    });
    section?.classList.toggle("hidden", effectiveGlobalRanking.length === 0);
    historySection?.classList.toggle("hidden", effectiveGlobalRanking.length === 0);
    loginSection?.classList.remove("hidden");
    const loginStatus = document.getElementById("login-global-ranking-status");
    if (loginStatus) {
        loginStatus.innerText = publicRankingState === "error"
            ? (loginRanking.length
                ? "Actualisation indisponible : dernier classement enregistré affiché."
                : "Classement momentanément indisponible. Réessayez en revenant à l’onglet Connexion.")
            : publicRankingState === "loading"
                ? "Chargement du classement…"
                : loginRanking.length ? "" : "Aucun résultat de campagne globale pour le moment.";
    }

    const podiumIcons = [
        { src: "public/icons/podium-gold.svg", alt: "Première place" },
        { src: "public/icons/podium-silver.svg", alt: "Médaille argent : deuxième résultat" },
        { src: "public/icons/podium-bronze.svg", alt: "Médaille bronze : troisième résultat" }
    ];
    const appendRanking = (target, rankingItems) => {
        if (!target) return;

        rankingItems.forEach((result, index) => {
            const previousResult = rankingItems[index - 1];
            const rank = previousResult && previousResult.score === result.score
                ? index
                : index + 1;
            const date = result.createdAt && !Number.isNaN(Date.parse(result.createdAt))
                ? rankingDateFormatter.format(new Date(result.createdAt))
                : result.date;
            const item = document.createElement("li");
            const rankElement = document.createElement("span");
            const candidateElement = document.createElement("span");
            const scoreElement = document.createElement("strong");
            const dateElement = document.createElement("small");

            item.className = "global-ranking-item";
            rankElement.className = "global-ranking-rank";
            if (target === loginList || target === historyList) {
                const icon = document.createElement("img");
                icon.src = podiumIcons[index].src;
                icon.alt = podiumIcons[index].alt;
                icon.className = "podium-icon";
                rankElement.appendChild(icon);
            } else {
                rankElement.innerText = `${rank}.`;
            }
            candidateElement.className = "global-ranking-candidate";
            candidateElement.innerText = result.name || result.label || result.email || "Pseudo non renseigné";
            scoreElement.innerText = `${result.score.toFixed(2)} / 20`;
            dateElement.innerText = date;
            item.append(rankElement, candidateElement, scoreElement, dateElement);
            target.appendChild(item);
        });
    };

    appendRanking(list, effectiveGlobalRanking);
    appendRanking(historyList, effectiveGlobalRanking);
    appendRanking(loginList, loginRanking);
}

function renderGlobalEvolution(results, candidateId, candidateEmail = "", periodDays = 0) {
    const section = document.getElementById("global-evolution-section");
    const chart = document.getElementById("global-evolution-chart");
    const list = document.getElementById("global-evolution-list");
    const summary = document.getElementById("global-evolution-summary");
    if (!section || !chart || !list) return;

    const cutoff = periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const normalizedCandidateEmail = String(candidateEmail || "").trim().toLowerCase();
    const evolution = results
        .filter(result => result.theme === "all")
        .filter(result => result.candidateId === candidateId
            || (normalizedCandidateEmail && String(result.email || "").trim().toLowerCase() === normalizedCandidateEmail))
        .filter(result => !cutoff || (result.createdAt && Date.parse(result.createdAt) >= cutoff))
        .sort((first, second) => String(first.createdAt).localeCompare(String(second.createdAt)));
    const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    });

    chart.innerHTML = "";
    list.innerHTML = "";
    if (summary) summary.innerText = "";
    section.classList.remove("hidden");

    if (evolution.length === 0) {
        const emptyState = document.createElement("li");
        emptyState.className = "global-evolution-empty";
        emptyState.innerText = "Aucune note de Campagne Globale enregistrée.";
        list.appendChild(emptyState);
        return;
    }

    const scores = evolution.map(result => Number(result.score) || 0);
    const average = scores.reduce((total, score) => total + score, 0) / scores.length;
    const best = Math.max(...scores);
    if (summary) {
        summary.innerText = `Moyenne : ${average.toFixed(2)} / 20 • Meilleure note : ${best.toFixed(2)} / 20`;
    }

    evolution.forEach(result => {
        const score = Math.max(0, Math.min(20, Number(result.score) || 0));
        const date = result.createdAt && !Number.isNaN(Date.parse(result.createdAt))
            ? dateFormatter.format(new Date(result.createdAt))
            : result.date;
        const bar = document.createElement("div");
        const barValue = document.createElement("span");
        const item = document.createElement("li");

        bar.className = "global-evolution-bar";
        bar.style.height = `${Math.max(score * 5, 3)}%`;
        bar.title = `${date} — ${score.toFixed(2)} / 20`;
        bar.setAttribute("aria-label", `${date} — ${score.toFixed(2)} / 20`);
        barValue.innerText = score.toFixed(2);
        bar.appendChild(barValue);

        item.innerText = `${date} — ${score.toFixed(2)} / 20`;
        chart.appendChild(bar);
        list.appendChild(item);
    });
}

function renderCandidateHistory(results, candidateId, candidateEmail = "", periodDays = 0, options = {}) {
    const prefix = options.prefix || "candidate-history";
    const charts = document.getElementById(`${prefix}-charts`);
    const recommendation = document.getElementById(`${prefix}-recommendation`);
    const summary = document.getElementById(`${prefix}-summary`);
    if (!charts || !recommendation) return;

    const cutoff = periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const normalizedEmail = String(candidateEmail || "").trim().toLowerCase();
    const history = results
        .filter(result => options.filterCandidate === false || result.candidateId === candidateId
            || (normalizedEmail && String(result.email || "").trim().toLowerCase() === normalizedEmail))
        .filter(result => !cutoff || (result.createdAt && Date.parse(result.createdAt) >= cutoff))
        .sort((first, second) => String(first.createdAt).localeCompare(String(second.createdAt)));

    charts.innerHTML = "";
    recommendation.innerText = "";
    if (summary) summary.innerText = "";

    const themeLabels = [
        ["all", "Campagne Globale"],
        ["1", "Thème 1 • Organisation et Commandement"],
        ["2", "Thème 2 • Matériels, Armements et Technologies"],
        ["3", "Thème 3 • Lois de Programmation Militaire"],
        ["4", "Thème 4 • Opérations Extérieures"],
        ["5", "Thème 5 • Histoire & Traditions"],
        ["6", "Thème 6 • Implantation des unités"]
    ];

    const historyCategories = [
        { key: "combat", label: "Combat haute intensité", theme: "all", feedbackMode: "exam" },
        { key: "simulation", label: "Simulation de combat", theme: "all", feedbackMode: "training" },
        ...themeLabels.slice(1).map(([theme, label]) => ({
            key: `theme-${theme}`,
            label: label.replace(/^Thème \d+ • /, ""),
            theme
        }))
    ];
    const isCandidateHistory = prefix === "candidate-history";
    const activeCategory = isCandidateHistory
        ? historyCategories.find(category => category.key === candidateHistoryCategory) || historyCategories[0]
        : { key: "global", label: themeLabels[0][1], theme: "all" };
    const modeControls = document.getElementById("candidate-history-modes");
    if (isCandidateHistory && modeControls) {
        [...modeControls.children].forEach(button => {
            const selected = button.dataset.historyCategory === activeCategory.key;
            button.classList.toggle("active", selected);
            button.setAttribute("aria-pressed", String(selected));
        });
    }

    const selectedHistory = history.filter(result =>
        String(result.theme) === activeCategory.theme
        && (!isCandidateHistory || !activeCategory.feedbackMode || (result.feedbackMode
            || (String(result.theme) === "all" ? "exam" : "training")) === activeCategory.feedbackMode)
    );
    const selectedScores = selectedHistory.map(result => Number(result.score) || 0);
    if (summary) {
        if (selectedScores.length > 0) {
            const average = selectedScores.reduce((total, score) => total + score, 0) / selectedScores.length;
            summary.innerText = isCandidateHistory
                ? `${selectedHistory.length} résultat(s) • ${activeCategory.key === "combat" ? "Moyenne" : `Moyenne ${activeCategory.label}`} : ${average.toFixed(2)} / 20`
                : `${selectedHistory.length} résultat(s) de Campagne Globale • Moyenne Campagne Globale : ${average.toFixed(2)} / 20`;
        } else {
            summary.innerText = isCandidateHistory
                ? `Aucun résultat ${activeCategory.label} sur cette période.`
                : "Aucun résultat de Campagne Globale sur cette période.";
        }
    }

    const appendBars = (chart, themeResults) => {
        if (themeResults.length === 0) {
            chart.classList.add("candidate-history-chart-empty");
            chart.innerText = "Aucun résultat";
            return;
        }

        themeResults.forEach(result => {
            const score = Math.max(0, Math.min(20, Number(result.score) || 0));
            const parsedDate = result.createdAt && !Number.isNaN(Date.parse(result.createdAt))
                ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" })
                    .format(new Date(result.createdAt))
                : result.date || "";
            const bar = document.createElement("div");
            bar.className = `global-evolution-bar ${score > 10 ? "score-good" : score >= 5 ? "score-warning" : "score-critical"}`;
            bar.style.height = `${Math.max(score * 5, 3)}%`;
            bar.title = `${parsedDate} — ${score.toFixed(2)} / 20`;
            bar.setAttribute("aria-label", `${parsedDate} — ${score.toFixed(2)} / 20`);
            const value = document.createElement("span");
            value.innerText = score.toFixed(2);
            bar.appendChild(value);
            chart.appendChild(bar);
        });
    };

    const globalSection = document.createElement("section");
    const globalTitle = document.createElement("h3");
    const globalChart = document.createElement("div");
    globalSection.className = "candidate-history-chart-section";
    globalTitle.innerText = activeCategory.label;
    globalChart.className = "global-evolution-chart";
    globalChart.setAttribute("role", "img");
    globalChart.setAttribute("aria-label", `Histogramme ${activeCategory.label}`);
    appendBars(globalChart, selectedHistory);
    globalSection.append(globalTitle, globalChart);
    charts.appendChild(globalSection);

    if (!isCandidateHistory) {
        themeLabels.slice(1).forEach(([themeId, label]) => {
            const themeResults = history.filter(result => String(result.theme) === themeId);
            const themeSection = document.createElement("section");
            const themeTitle = document.createElement("h3");
            const themeChart = document.createElement("div");
            themeSection.className = "candidate-history-chart-section";
            themeTitle.innerText = label;
            themeChart.className = "global-evolution-chart";
            themeChart.setAttribute("role", "img");
            themeChart.setAttribute("aria-label", `Histogramme des notes — ${label}`);
            appendBars(themeChart, themeResults);
            themeSection.append(themeTitle, themeChart);
            charts.appendChild(themeSection);
        });
    }

    const themeAverages = themeLabels.slice(1)
        .map(([themeId, label]) => {
            const scores = history
                .filter(result => String(result.theme) === themeId)
                .map(result => Number(result.score) || 0);
            return {
                label,
                average: scores.length > 0 ? scores.reduce((total, score) => total + score, 0) / scores.length : null
            };
        })
        .filter(theme => theme.average !== null)
        .sort((first, second) => first.average - second.average);
    recommendation.innerText = themeAverages.length > 0
        ? `Thème à travailler\n${themeAverages[0].label.replace(/^Thème \d+ • /, "")}`
        : "Thème à travailler\nAucun résultat par thème disponible.";

}

function setTerminalState(label) {
    const terminalState = document.getElementById("auth-terminal-state");
    if (!terminalState) return;
    terminalState.innerText = label;
}

function showAuthView(view, options = {}) {
    const views = ["login", "register", "otp", "reset", "success", "admin"];
    views.forEach(currentView => {
        const viewElement = document.getElementById(`${currentView}-view`);
        if (!viewElement) return;
        viewElement.classList.toggle("hidden", currentView !== view);
    });

    document.querySelectorAll(".auth-tab").forEach(tab => {
        tab.classList.toggle("active", tab.dataset.authMode === view);
    });

    if (view === "reset") {
        const isPasswordUpdate = options.resetMode === "update";
        document.getElementById("reset-request-form")?.classList.toggle("hidden", isPasswordUpdate);
        document.getElementById("reset-password-form")?.classList.toggle("hidden", !isPasswordUpdate);
        const resetCopy = document.getElementById("reset-copy");
        if (resetCopy) {
            resetCopy.innerText = isPasswordUpdate
                ? "Définissez un nouveau code de reconnaissance pour finaliser la récupération du compte."
                : "Renseignez votre adresse email pour recevoir un lien de réinitialisation.";
        }
        setTerminalState(isPasswordUpdate ? "MODE RESET RECOVERY" : "MODE RESET REQUEST");
    } else if (view === "otp") {
        const otpEmailDisplay = document.getElementById("otp-email-display");
        if (otpEmailDisplay) {
            otpEmailDisplay.innerText = options.email || getPendingSignup()?.email || "";
        }
        setTerminalState("MODE OTP VERIFY");
        const codeInputs = [...document.querySelectorAll(".otp-digit")];
        if (codeInputs.length > 0) codeInputs[0].focus();
    } else if (view === "success") {
        const successCopy = document.getElementById("success-copy");
        if (successCopy) {
            successCopy.innerText = options.message || "Opération terminée avec succès.";
        }
        const successActionButton = document.getElementById("success-action-btn");
        if (successActionButton) {
            successActionButton.innerText = options.actionLabel || "Retour à la connexion";
        }
        successAction = options.onAction || (() => {
            uiController.switchScreen("auth-screen");
            showAuthView("login");
        });
        setTerminalState("MODE SUCCESS");
    } else if (view === "register") {
        setTerminalState("MODE REGISTER");
    } else if (view === "admin") {
        setTerminalState("MODE ADMIN");
    } else {
        setTerminalState("MODE LOGIN");
    }

    if (view !== "admin") {
        setAuthAudioPlaying(true);
    }

    renderGlobalRanking(getResults());

    if (view === "login" && authUiReady) {
        void refreshVisibleLoginGlobalRanking();
    }
}

function ensureSupabaseConfigured(messageId) {
    const configMessage = document.getElementById("auth-config-message");
    const configIssue = getSupabaseConfigMessage();
    const configured = hasSupabaseAuth() && !configIssue;
    const fallbackConfigMessage = configIssue || "Configuration Supabase indisponible. Rechargez la page puis vérifiez la configuration avant de réessayer.";
    if (configMessage) {
        configMessage.innerText = configured ? "Configuration Supabase prête." : fallbackConfigMessage;
        configMessage.classList.toggle("hidden", configured);
    }

    if (!configured && messageId) {
        setAuthMessage(messageId, fallbackConfigMessage);
    }

    return configured;
}

function getFriendlyAuthError(error, fallbackMessage) {
    const message = error?.message?.toLowerCase?.() || "";

    if (message.includes("invalid login credentials")) {
        return "Canal d'extraction ou code de reconnaissance incorrect.";
    }
    if (message.includes("email not confirmed")) {
        return "Adresse mail non confirmée. Validez d’abord le code OTP reçu par email.";
    }
    if (message.includes("pas de compte professionnel")) {
        return professionalAccountMessage;
    }
    if (message.includes("already registered") || message.includes("already been registered")) {
        return "Un compte existe déjà avec cette adresse mail.";
    }
    const minimumPasswordLength = message.match(/password should be at least (\d+) characters?/);
    if (minimumPasswordLength) {
        return `Le code de reconnaissance doit contenir au moins ${minimumPasswordLength[1]} caractères.`;
    }
    if (message.includes("token has expired") || message.includes("otp expired")) {
        return "Le code ou le lien de vérification a expiré. Demandez une nouvelle procédure.";
    }
    if (message.includes("invalid token") || message.includes("token")) {
        return "Code OTP ou lien de récupération invalide.";
    }
    if (
        message.includes("network")
        || message.includes("failed to fetch")
        || message.includes("fetch failed")
        || message.includes("load failed")
        || message.includes("networkerror")
    ) {
        return "Impossible de joindre Supabase. Vérifiez `supabase-url`, les Redirect URL Auth, la connectivité réseau et forcez un rechargement GitHub Pages si l’écran est en cache.";
    }

    return fallbackMessage;
}

function clearOtpInputs() {
    document.querySelectorAll(".otp-digit").forEach(input => {
        input.value = "";
    });
}

function getOtpValue() {
    return [...document.querySelectorAll(".otp-digit")]
        .map(input => input.value.trim())
        .join("");
}

function initializeOtpInputs() {
    const codeInputs = [...document.querySelectorAll(".otp-digit")];

    codeInputs.forEach((input, index) => {
        input.addEventListener("input", event => {
            event.target.value = event.target.value.replace(/\D/g, "").slice(0, 1);
            if (event.target.value && codeInputs[index + 1]) {
                codeInputs[index + 1].focus();
            }
        });

        input.addEventListener("keydown", event => {
            if (event.key === "Backspace" && !input.value && codeInputs[index - 1]) {
                codeInputs[index - 1].focus();
            }
        });

        input.addEventListener("paste", event => {
            const pasted = event.clipboardData?.getData("text")?.replace(/\D/g, "").slice(0, codeInputs.length) || "";
            if (!pasted) return;

            event.preventDefault();
            pasted.split("").forEach((character, pastedIndex) => {
                if (codeInputs[pastedIndex]) {
                    codeInputs[pastedIndex].value = character;
                }
            });

            const focusTarget = codeInputs[Math.min(pasted.length, codeInputs.length) - 1];
            focusTarget?.focus();
        });
    });
}

const professionalAccountMessage = "Pas de compte professionnel";

function isProfessionalEmail(email) {
    return /@([a-z0-9-]+\.)*intradef\.gouv\.fr$/i.test(String(email || "").trim());
}

function showExistingAccountActions(email) {
    const messageNode = document.getElementById("register-message");
    if (!messageNode) return;

    messageNode.replaceChildren();
    messageNode.classList.add("auth-existing-account-message");

    const explanation = document.createElement("p");
    explanation.textContent = "Un compte QCM-MAJOR existe déjà avec cette adresse e-mail. Il n’est pas nécessaire d’en créer un autre. Connectez-vous avec votre code de reconnaissance ou lancez sa récupération si vous l’avez oublié.";
    messageNode.appendChild(explanation);

    const actions = document.createElement("div");
    actions.className = "auth-actions auth-existing-account-actions";

    const loginButton = document.createElement("button");
    loginButton.type = "button";
    loginButton.className = "btn-main";
    loginButton.textContent = "Accéder à la connexion";
    loginButton.addEventListener("click", () => {
        clearAuthMessages();
        const loginEmail = document.getElementById("login-email");
        if (loginEmail) loginEmail.value = email;
        showAuthView("login");
        loginEmail?.focus();
    });

    const recoveryButton = document.createElement("button");
    recoveryButton.type = "button";
    recoveryButton.className = "auth-link";
    recoveryButton.textContent = "Récupérer mon code";
    recoveryButton.addEventListener("click", () => {
        clearAuthMessages();
        const resetEmail = document.getElementById("reset-email");
        if (resetEmail) resetEmail.value = email;
        showAuthView("reset", { resetMode: "request" });
        resetEmail?.focus();
    });

    actions.append(loginButton, recoveryButton);
    messageNode.appendChild(actions);
}

async function handleRegisterSubmit(event) {
    event.preventDefault();

    const registerForm = event.currentTarget;
    const registerFields = [...registerForm.elements].filter(field =>
        field?.willValidate && !field.disabled && !field.hidden && !field.classList?.contains("hidden")
    );
    const invalidFields = registerFields.filter(field => !field.validity.valid);
    registerFields.forEach(field => {
        const invalid = invalidFields.includes(field);
        field.classList.toggle("register-field-invalid", invalid);
        if (invalid) field.setAttribute("aria-invalid", "true");
        else field.removeAttribute("aria-invalid");
    });
    if (invalidFields.length) {
        const missingLabels = invalidFields.map(field =>
            field.labels?.[0]?.textContent?.trim() || field.getAttribute("aria-label") || field.name || "Champ obligatoire"
        );
        const uniqueLabels = [...new Set(missingLabels)];
        setAuthMessage(
            "register-message",
            "Engagement non validé : complétez les champs signalés en rouge (" + uniqueLabels.join(" ; ") + "). Aucun code OTP n’a été envoyé."
        );
        invalidFields[0].focus?.();
        return;
    }
    if (!ensureSupabaseConfigured("register-message")) return;

    const pseudoField = getRequiredFormElement(
        registerForm,
        "pseudo",
        "register-message",
        "Le champ pseudo est introuvable. Rechargez la page puis réessayez."
    );
    const anneeField = getRequiredFormElement(registerForm, "annee", "register-message", "Le champ année de session BM4 est introuvable.");
    const emailField = getRequiredFormElement(registerForm, "email", "register-message", "Le champ email est introuvable.");
    const passwordField = getRequiredFormElement(registerForm, "password", "register-message", "Le champ code de reconnaissance est introuvable.");
    const concoursField = getRequiredFormElement(registerForm, "concours", "register-message", "Le champ concours est introuvable.");
    const voieField = getRequiredFormElement(registerForm, "voie", "register-message", "Le champ voie est introuvable.");
    const specialtyField = getRequiredFormElement(registerForm, "specialty", "register-message", "Le champ spécialité est introuvable.");

    if (!pseudoField || !anneeField || !emailField || !passwordField ||
        !concoursField || !voieField || !specialtyField) {
        return;
    }

    const name = pseudoField.value.trim();
    const concours = concoursField.value || "BM4";
    const annee = anneeField.value.trim() ? Number(anneeField.value) : null;
    const email = normalizeEmail(emailField.value);
    const password = passwordField.value;
    if (isProfessionalEmail(email)) {
        setAuthMessage("register-message", professionalAccountMessage);
        emailField.focus?.();
        return;
    }
    const passwordIsWeak =
        password.length < 12 ||
        password.length > 128 ||
        !/[A-Z]/.test(password) ||
        !/[a-z]/.test(password) ||
        !/[0-9]/.test(password) ||
        !/[^A-Za-z0-9\s]/.test(password) ||
        /\s/.test(password) ||
        /(.)\1{3,}/i.test(password) ||
        /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|erty|azerty)/i.test(password) ||
        new Set(["123456789012", "1234567890", "azertyuiop12", "qwertyuiop12", "password123!", "motdepasse1!", "bienvenue123!", "admin123456!"]).has(password.toLowerCase());
    if (passwordIsWeak) {
        setAuthMessage("register-message", "Le code doit respecter les 7 critères affichés : 12 caractères minimum, majuscule, minuscule, chiffre, caractère spécial, aucun espace et absence de suite prévisible.");
        passwordField.focus?.();
        return;
    }
    const selectedSpecialty = specialtyField.value.trim();
    const voie = voieField.value || null;
    const specialtyOtherField = registerForm.elements.namedItem("specialtyOther");
    const specialty = selectedSpecialty === "OTHER"
        ? specialtyOtherField?.value.trim() || ""
        : selectedSpecialty;

    if ((concours === "BM4" || annee !== null) &&
        (!Number.isInteger(annee) || annee < 2000 || annee > 2100)) {
        setAuthMessage("register-message", "Saisissez une année de session BM4 valide.");
        anneeField.focus?.();
        return;
    }

    if (!name || !specialty || (concours !== "BM4" && !voie)) {
        setAuthMessage("register-message", selectedSpecialty === "OTHER"
            ? "Précisez votre spécialité avant de créer le compte."
            : concours !== "BM4" && !voie
                ? "Sélectionnez une voie pour le concours choisi."
                : "Tous les champs du profil candidat sont requis.");
        if (selectedSpecialty === "OTHER") {
            specialtyOtherField?.focus?.();
        } else if (concours !== "BM4" && !voie) {
            voieField.focus?.();
        }
        return;
    }

    try {
        setAuthMessage("register-message", "");
        const response = await fetch(`${supabaseUrl}/functions/v1/qcm-major-signup`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "apikey": supabaseAnonKey
            },
            body: JSON.stringify({ email, password, name, specialty, concours, voie, annee })
        });
        const result = await response.json().catch(() => ({}));
        if (result.code === "PSEUDO_ALREADY_EXISTS") {
            pseudoField.classList.add("register-field-invalid");
            pseudoField.setAttribute("aria-invalid", "true");
            setAuthMessage(
                "register-message",
                "Ce pseudo est déjà utilisé. Choisissez un autre pseudo avant de valider l’engagement. Aucun code OTP n’a été envoyé."
            );
            pseudoField.focus?.();
            return;
        }
        if (response.status === 409 || result.code === "EMAIL_ALREADY_EXISTS" || result.code === "email_exists") {
            showExistingAccountActions(email);
            return;
        }
        if (!response.ok || result.success !== true) {
            throw new Error(result.error || "Impossible de préparer la création du compte.");
        }

        // Les métadonnées sont conservées en session pour compléter le profil
        // après validation OTP, lorsque Supabase fournit une session authentifiée.
        setPendingSignup({ name, email, specialty, concours, voie, annee });
        clearAuthMessages();
        clearOtpInputs();
        showAuthView("otp", { email });
    } catch (error) {
        setAuthMessage("register-message", getFriendlyAuthError(error, "Impossible de créer le compte."));
    }
}

async function restoreSupabaseSession() {
    if (!hasSupabaseAuth()) return;

    const { data } = await supabase.auth.getSession();
    const session = data.session;

    if (!session?.user) return;
    if (isRecoveryModeFromUrl()) {
        uiController.switchScreen("auth-screen");
        showAuthView("reset", { resetMode: "update" });
        return;
    }

    if (isAdminSession(session)) {
        currentAuthenticatedAccount = buildAccountFromUser(session.user);
        currentCandidateEmail = "";
        showAdminApp();
        return;
    }

    try {
        await finalizeAuthenticatedUser(
            session.user,
            { email: currentAuthenticatedAccount?.email || session.user?.email || "" },
            session
        );
    } catch (error) {
        if (error?.code === accountBlockedErrorCode) {
            await handleBlockedAccount("login-message");
            return;
        }
        if (error?.code === profileNotReadyErrorCode) {
            await handleProfileNotReady("login-message", session.user, session);
            return;
        }
        if (error?.code === profileLookupErrorCode) {
            handleProfileLookupFailure("login-message");
            return;
        }
        throw error;
    }
}

function initializeAuth() {
    showAuthView("login");
    ensureSupabaseConfigured();
    initializeOtpInputs();
    initializeRegisterFormValidation();

    const loginPassword = document.getElementById("login-password");
    const loginPasswordToggle = document.querySelector('[aria-controls="login-password"]');
    loginPasswordToggle.addEventListener("click", () => {
        const isVisible = loginPassword.type === "text";
        loginPassword.type = isVisible ? "password" : "text";
        loginPasswordToggle.setAttribute("aria-pressed", String(!isVisible));
        loginPasswordToggle.setAttribute("aria-label", isVisible ? "Afficher le mot de passe" : "Masquer le mot de passe");
    });

    document.querySelectorAll(".auth-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            clearAuthMessages();
            showAuthView(tab.dataset.authMode);
        });
    });

    document.getElementById("success-action-btn").addEventListener("click", async () => {
        try {
            await successAction();
        } catch (error) {
            adminDoctrineAccess?.cancelPreparedAdminLaunch?.();
            if (error?.code === accountBlockedErrorCode) {
                await handleBlockedAccount("login-message");
                return;
            }
            setAuthMessage("login-message", getFriendlyAuthError(error, "Impossible de finaliser cette étape."));
            uiController.switchScreen("auth-screen");
            showAuthView("login");
        }
    });

    document.getElementById("login-forgot-password-btn").addEventListener("click", () => {
        clearAuthMessages();
        document.getElementById("reset-email").value = document.getElementById("login-email").value.trim();
        showAuthView("reset", { resetMode: "request" });
    });

    document.getElementById("otp-back-btn").addEventListener("click", () => {
        clearAuthMessages();
        clearOtpInputs();
        showAuthView("register");
    });

    document.getElementById("reset-back-btn").addEventListener("click", () => {
        clearAuthMessages();
        currentAuthenticatedAccount = null;
        currentCandidateEmail = "";
        clearRecoveryUrlState();
        showAuthView("login");
    });

    document.getElementById("login-form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!ensureSupabaseConfigured("login-message")) return;

        const email = normalizeEmail(document.getElementById("login-email").value);
        const password = document.getElementById("login-password").value;
        // Réserver la fenêtre pendant le geste utilisateur pour éviter le blocage popup
        // lorsque l’authentification Supabase se termine de façon asynchrone.
        adminDoctrineAccess?.prepareAdminLaunch?.();
        let signedInUser = null;
        let signedInSession = null;
        try {
            const { data } = await supabase.auth.signInWithPassword({ email, password });
            signedInUser = data.user || null;
            signedInSession = data.session || null;

            if (!data.user) {
                setAuthMessage("login-message", "Canal d'extraction ou code de reconnaissance incorrect.");
                return;
            }

            clearAuthMessages();
            await finalizeAuthenticatedUser(data.user, { email }, signedInSession);
        } catch (error) {
            if (error?.code === accountBlockedErrorCode) {
                await handleBlockedAccount("login-message");
                return;
            }
            if (error?.code === profileNotReadyErrorCode) {
                await handleProfileNotReady("login-message", signedInUser, signedInSession);
                return;
            }
            if (error?.code === profileLookupErrorCode) {
                handleProfileLookupFailure("login-message");
                return;
            }
            setAuthMessage("login-message", getFriendlyAuthError(error, "Canal d'extraction ou code de reconnaissance incorrect."));
        }
    });

    document.getElementById("register-form").addEventListener("submit", handleRegisterSubmit);
    document.getElementById("otp-resend-btn")?.addEventListener("click", handleOtpResend);

async function handleOtpResend() {
    const button = document.getElementById("otp-resend-btn");
    const pendingSignup = getPendingSignup();
    const email = normalizeEmail(pendingSignup?.email || document.getElementById("otp-email-display")?.innerText || "");
    if (!email) {
        setAuthMessage("otp-message", "Adresse e-mail introuvable. Reprenez l’inscription pour conserver vos informations candidat.");
        return;
    }
    if (!ensureSupabaseConfigured("otp-message") || button?.disabled) return;

    button.disabled = true;
    button.textContent = "Envoi en cours…";
    try {
        const response = await fetch(`${supabaseUrl}/functions/v1/qcm-major-signup`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "apikey": supabaseAnonKey },
            body: JSON.stringify({ action: "resend_otp", email })
        });
        const result = await response.json().catch(() => ({}));
        if (response.status === 429) {
            throw new Error(result.error || "Trop de demandes. Patientez avant de demander un nouveau code.");
        }
        if (!response.ok || result.success !== true) {
            throw new Error(result.error || "Le renvoi du code est momentanément indisponible.");
        }
        setAuthMessage("otp-message", "Demande prise en compte. Si cette adresse correspond à une inscription en attente, un nouveau code vient d’être envoyé. Vos informations candidat sont conservées.");
        let remaining = 60;
        button.textContent = `Renvoyer le code OTP (${remaining}s)`;
        const cooldown = window.setInterval(() => {
            remaining -= 1;
            if (remaining <= 0) {
                window.clearInterval(cooldown);
                button.disabled = false;
                button.textContent = "Renvoyer le code OTP";
            } else {
                button.textContent = `Renvoyer le code OTP (${remaining}s)`;
            }
        }, 1000);
    } catch (error) {
        const message = error?.message || "";
        setAuthMessage("otp-message", message.includes("429") || message.toLowerCase().includes("rate")
            ? "Trop de demandes de code. Réessayez dans quelques minutes."
            : message || "Impossible de renvoyer le code. Vérifiez votre messagerie puis réessayez.");
        button.disabled = false;
        button.textContent = "Renvoyer le code OTP";
    }
}

    document.getElementById("otp-form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!ensureSupabaseConfigured("otp-message")) return;

        const pendingSignup = getPendingSignup();
        const email = normalizeEmail(pendingSignup?.email || document.getElementById("otp-email-display").innerText || "");
        const token = getOtpValue();

        if (!email || token.length !== 6) {
            setAuthMessage("otp-message", "Saisissez le code OTP reçu par email.");
            return;
        }

        try {
            const { data } = await supabase.auth.verifyOtp({
                email,
                token,
                type: "signup"
            });

            if (!data.user) {
                setAuthMessage("otp-message", "Code OTP invalide ou expiré.");
                return;
            }

            const account = await upsertProfileForUser(data.user, pendingSignup || { email });
            clearPendingSignup();
            clearAuthMessages();
            clearOtpInputs();
            showAuthView("success", {
                message: "Compte vérifié. Votre profil Supabase est maintenant actif.",
                actionLabel: "Accéder à la préparation",
                onAction: async () => {
                    await finalizeAuthenticatedUser(data.user, account, data.session);
                }
            });
        } catch (error) {
            setAuthMessage("otp-message", getFriendlyAuthError(error, "Compte vérifié, mais le profil n’a pas pu être finalisé."));
        }
    });

    document.getElementById("reset-request-form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!ensureSupabaseConfigured("reset-request-message")) return;

        const email = normalizeEmail(document.getElementById("reset-email").value);
        try {
            await supabase.auth.resetPasswordForEmail(email, {
                redirect_to: getRecoveryRedirectUrl()
            });

            clearAuthMessages();
            showAuthView("success", {
                message: "Lien de récupération envoyé. Ouvrez l’email reçu puis revenez dans l’application pour définir un nouveau code de reconnaissance.",
                actionLabel: "Retour à la connexion",
                onAction: () => {
                    showAuthView("login");
                }
            });
        } catch (error) {
            setAuthMessage("reset-request-message", getFriendlyAuthError(error, "Impossible d’envoyer le lien de récupération."));
        }
    });

    document.getElementById("reset-password-form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!ensureSupabaseConfigured("reset-password-message")) return;

        const password = document.getElementById("reset-password").value;
        const confirmation = document.getElementById("reset-password-confirmation").value;

        if (password.length < 6) {
            setAuthMessage("reset-password-message", "Le code de reconnaissance doit contenir au moins 6 caractères.");
            return;
        }

        if (password !== confirmation) {
            setAuthMessage("reset-password-message", "Les codes de reconnaissance saisis ne correspondent pas.");
            return;
        }

        try {
            await supabase.auth.updateUser({ password });
            await supabase.auth.signOut();
            currentAuthenticatedAccount = null;
            currentCandidateEmail = "";
            clearPendingSignup();
            clearRecoveryUrlState();
            document.getElementById("reset-password-form").reset();
            clearAuthMessages();
            showAuthView("success", {
                message: "Code de reconnaissance mis à jour. Reconnectez-vous avec votre nouveau code de reconnaissance.",
                actionLabel: "Retour à la connexion",
                onAction: () => {
                    showAuthView("login");
                }
            });
        } catch (error) {
            setAuthMessage("reset-password-message", getFriendlyAuthError(error, "Impossible de mettre à jour le code de reconnaissance."));
        }
    });

    document.getElementById("admin-form").addEventListener("submit", async event => {
        event.preventDefault();
        if (!ensureSupabaseConfigured("admin-message")) return;

        const email = normalizeEmail(document.getElementById("admin-email").value);
        const password = document.getElementById("admin-password").value;
        let adminSession = null;

        try {
            const { data } = await supabase.auth.signInWithPassword({ email, password });
            adminSession = data.session || null;

            if (!data.user) {
                setAuthMessage("admin-message", "Identifiant ou code de reconnaissance administrateur incorrect.");
                return;
            }

            if (!isAdminSession(adminSession || getStoredSupabaseSession())) {
                await supabase.auth.signOut();
                setAuthMessage("admin-message", "Compte authentifié mais non autorisé pour l’administration.");
                return;
            }

            setAuthMessage("admin-message", "");
            currentAuthenticatedAccount = buildAccountFromUser(data.user);
            currentCandidateEmail = "";
            showAdminApp();
        } catch (error) {
            setAuthMessage("admin-message", getFriendlyAuthError(error, "Identifiant ou code de reconnaissance administrateur incorrect."));
            return;
        }

    });

    if (hasSupabaseAuth()) {
        supabase.auth.onAuthStateChange(event => {
            if (event === "PASSWORD_RECOVERY") {
                uiController.switchScreen("auth-screen");
                currentAuthenticatedAccount = null;
                currentCandidateEmail = "";
                clearAuthMessages();
                showAuthView("reset", { resetMode: "update" });
                return;
            }

            if (event === "SIGNED_OUT") {
                currentAuthenticatedAccount = null;
                currentCandidateEmail = "";
                uiController.switchScreen("auth-screen");
                clearAuthMessages();
                showAuthView("login");
            }
        });
    }
}

async function initializeApp() {
    try {
        const storedResults = getStoredJson(localStorage, resultsStorageKey, []);
        const storedPublicRanking = getStoredJson(localStorage, publicRankingStorageKey, []);
        const storedSyncState = getStoredJson(localStorage, resultsSyncStorageKey, { upserts: [], deletes: [] });
        pendingResultSync = {
            upserts: Array.isArray(storedSyncState?.upserts) ? storedSyncState.upserts : [],
            deletes: Array.isArray(storedSyncState?.deletes) ? storedSyncState.deletes : []
        };
        setResults(Array.isArray(storedResults) ? storedResults : []);
        setPublicGlobalRanking(Array.isArray(storedPublicRanking) ? storedPublicRanking : []);
        initializeAuth();
        authUiReady = true;
        initializeAppInteractions();
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") void recordQcmVisit();
        });
        setInterval(() => {
            if (document.visibilityState === "visible") void recordQcmVisit();
        }, 10 * 60 * 1000);
        const showFirstVisitPrompt = initializeFirstVisitPrompt({ showAuthView });
        await syncSupabaseSessionFromUrl();
        await restoreSupabaseSession();
        const loadedFromSupabase = await loadQuestionsFromSupabase();
        if (!loadedFromSupabase) {
            applyQuestionOverrides();
            setConnectionStatus("Mode hors connexion : le lancement et la correction des quiz nécessitent une connexion au serveur.");
        }
        await loadPublicGlobalRanking();
        const loadedResultsFromSupabase = await loadResultsFromSupabase();
        if (loadedResultsFromSupabase === false && supabase) {
            setConnectionStatus("Synchronisation des résultats indisponible : résultats locaux affichés.");
        }
        updateThemeQuestionCounts();
        renderGlobalRanking(getResults());

        if (isRecoveryModeFromUrl()) {
            uiController.switchScreen("auth-screen");
            currentAuthenticatedAccount = null;
            currentCandidateEmail = "";
            showAuthView("reset", { resetMode: "update" });
        }
        hideStartupLoading();
        if (!isRecoveryModeFromUrl()) showFirstVisitPrompt();
    } catch (error) {
        console.error("Initialisation BM4 incomplète", error);
        const startupFallbackMessage = "Initialisation incomplète. Vérifiez la connexion puis relancez l’application.";
        if (!authUiReady) {
            try {
                initializeAuth();
                authUiReady = true;
            } catch (authError) {
                console.error("Activation du mode dégradé impossible", authError);
            }
        }
        currentAuthenticatedAccount = null;
        currentCandidateEmail = "";
        hideStartupLoading();
        if (authUiReady) {
            clearAuthMessages();
        }
        showStartupRecoveryState({ message: startupFallbackMessage });
    }
}

function returnToDoctrineConsole(userId) {
    if (currentAuthenticatedAccount?.id !== userId || !currentCandidateEmail) return false;
    if (document.getElementById("quiz-screen")?.classList.contains("active") ||
        document.getElementById("report-screen")?.classList.contains("active")) return true;
    uiController.switchScreen("theme-screen");
    return true;
}

async function initializeAppInteractions() {
    document.getElementById("result-motivation")?.insertAdjacentHTML(
        "afterend", '<p id="result-progression" role="status"></p>'
    );
    navigator.serviceWorker?.addEventListener("message", async event => {
        if (event.data?.type !== "open-question-reports" || !isAdminSession(getStoredSupabaseSession())) return;
        switchAdminSection("question-reports");
        try {
            await loadAdminData();
            renderAdminQuestionReports();
            setAuthMessage("admin-question-reports-status", "Signalements actualisés depuis Supabase.");
        } catch (error) {
            setAuthMessage("admin-question-reports-status", `Actualisation impossible : ${error.message}`);
        }
    });

    // =========================================================
    // SÉLECTION DU THÉÂTRE D’OPÉRATION
    // =========================================================

    const startButton = document.getElementById("start-btn");
    const startGuidance = document.getElementById("theme-start-guidance");
    const themeSelect = document.getElementById("theme-select");
    const objectiveButtons = [...document.querySelectorAll(".theme-objective-btn")];
    const qtyInput = document.getElementById("qty-theme");
    const qtyButtons = [...document.querySelectorAll(".qty-choice-btn")];
    const globalButton = document.getElementById("theme-global-btn");
    const trainingButton = document.getElementById("theme-training-btn");

    const syncCampaignModeButtons = activeButton => {
        [trainingButton, globalButton].forEach(button => {
            if (!button) return;
            const isActive = button === activeButton;
            button.classList.toggle("active", isActive);
            button.setAttribute("aria-pressed", String(isActive));
        });
    };

    const syncObjectiveButtons = selectedThemeId => {
        objectiveButtons.forEach(button => {
            const isActive = button.dataset.theme === String(selectedThemeId || "");
            button.classList.toggle("active", isActive);
            button.setAttribute("aria-pressed", String(isActive));
        });
    };

    const syncQtyChoiceButtons = value => {
        qtyButtons.forEach(btn => {
            const isActive = btn.dataset.qty === String(value);
            btn.classList.toggle("active", isActive);
            btn.setAttribute("aria-pressed", String(isActive));
        });
    };

    const setQuestionCount = value => {
        if (!qtyInput) return;
        qtyInput.value = String(value);
        syncQtyChoiceButtons(value);
    };

    const clampQuestionCount = (requested, maxAllowed) =>
        Math.min(Math.max(requested, 1), Math.max(maxAllowed, 1));

    const setStartGuidance = message => {
        if (!startGuidance) return;
        startGuidance.textContent = message;
        startGuidance.hidden = !message;
    };

    const enableStartButton = (themeId) => {
        selectedTheme = themeId;
        updateQuestionRotationStatus(themeId);
        maxQuestions = parseInt(qtyInput?.value, 10) || 20;
        const hasQuestions = getQuestionPool(themeId).length > 0;

        if (startButton) {
            startButton.disabled = !hasQuestions;
        }
        setStartGuidance(hasQuestions ? "" : "Aucune question n’est disponible pour cette zone.");
    };

    const applySelectedTheme = () => {
        const themeId = themeSelect?.value || "";

        if (!themeId) {
            selectedTheme = null;
            maxQuestions = 0;
            quizFeedbackMode = "training";
            syncCampaignModeButtons(null);
            syncObjectiveButtons(null);
            if (startButton) startButton.disabled = true;
            setStartGuidance("");
            return;
        }

        if (qtyInput) {
            const maxAllowed = getQuestionPool(themeId).length;
            const requested = parseInt(qtyInput.value, 10) || 20;
            setQuestionCount(clampQuestionCount(requested, maxAllowed));
        }

        quizFeedbackMode = "training";
        syncCampaignModeButtons(null);
        syncObjectiveButtons(themeId);
        enableStartButton(themeId);
    };

    themeSelect?.addEventListener("change", applySelectedTheme);
    objectiveButtons.forEach(button => {
        button.addEventListener("click", () => {
            if (!themeSelect) return;
            themeSelect.value = button.dataset.theme;
            themeSelect.dispatchEvent(new Event("change", { bubbles: true }));
        });
    });
    qtyButtons.forEach(btn => {
        btn.addEventListener("click", () => {
            const requested = parseInt(btn.dataset.qty, 10) || 20;
            const poolSize = themeSelect?.value
                ? getQuestionPool(themeSelect.value).length
                : requested;
            const clamped = clampQuestionCount(requested, poolSize);
            setQuestionCount(clamped);
            maxQuestions = clamped;
            if (themeSelect?.value) {
                enableStartButton(themeSelect.value);
            }
        });
    });
    syncQtyChoiceButtons(qtyInput?.value || "20");
    applySelectedTheme();

    const activateGlobalCampaign = (feedbackMode, clickedButton) => {
        quizFeedbackMode = feedbackMode;
        if (themeSelect) themeSelect.value = "";
        selectedTheme = "all";
        maxQuestions = 50;
        if (qtyInput) {
            setQuestionCount(clampQuestionCount(50, getAllQuestions().length));
        }
        syncCampaignModeButtons(clickedButton);
        syncObjectiveButtons(null);
        if (startButton) startButton.disabled = false;
        setStartGuidance("");
        updateQuestionRotationStatus("all");
    };

    globalButton?.addEventListener("click", () => activateGlobalCampaign("exam", globalButton));
    trainingButton?.addEventListener("click", () => activateGlobalCampaign("training", trainingButton));

    // =========================================================
    // DÉBUT DE LA CAMPAGNE
    // =========================================================

    startButton?.addEventListener("click", () => {
        if (maxQuestions > progressionMaximum) {
            setStartGuidance("Ce palier est verrouillé.");
            return;
        }
        const pool = getQuestionPool(selectedTheme);
        const email = currentAuthenticatedAccount?.email || currentCandidateEmail || "anonymous";
        const history = getQuestionHistory();
        const used = new Set((history[email]?.[selectedTheme] || []).map(normalizeQuestionHistoryKey));
        const available = new Set(pool
            .map(question => normalizeQuestionHistoryKey(question.q))
            .filter(question => !used.has(question))).size;
        if (maxQuestions > available && available > 0) {
            const confirmed = window.confirm(`Il ne reste que ${available} question(s) inédite(s), mais vous en demandez ${maxQuestions}. Continuer avec les questions disponibles ?`);
            if (!confirmed) return;
        }
        if (available === 0 && pool.length > 0) {
            const confirmed = window.confirm("Toutes les questions de ce thème ont déjà été utilisées. Commencer un nouveau cycle ?");
            if (!confirmed) return;
        }
        startQuiz(); // Appel sonar + moteur
    });

    ["admin-accounts-search", "admin-questions-search", "admin-results-search"].forEach(id => {
        let timer;
        document.getElementById(id)?.addEventListener("input", () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (id === "admin-accounts-search") renderAdminAccounts();
                if (id === "admin-questions-search") renderAdminQuestions();
                if (id === "admin-results-search") renderAdminResults();
            }, 250);
        });
    });

    document.getElementById("admin-results-candidate-filter")?.addEventListener("change", renderAdminResults);
    document.getElementById("admin-results-theme-filter")?.addEventListener("change", renderAdminResults);
    document.getElementById("admin-history-period")?.addEventListener("change", renderAdminResults);
    document.getElementById("admin-history-milestone")?.addEventListener("change", renderAdminResults);
    ["admin-dashboard-search", "admin-dashboard-specialty"].forEach(id => {
        document.getElementById(id)?.addEventListener(id === "admin-dashboard-search" ? "input" : "change", renderAdminCandidateDashboard);
    });
    document.getElementById("admin-dashboard-pdf")?.addEventListener("click", exportAdminCandidateReportPdf);
    document.getElementById("admin-operational-dashboard-specialty")?.addEventListener("change", () => renderAdminCandidateDashboard({
        specialtyId: "admin-operational-dashboard-specialty",
        cardsId: "admin-operational-dashboard-cards",
        messageId: "admin-operational-dashboard-message"
    }));
    document.getElementById("admin-operational-dashboard-pdf")?.addEventListener("click", () => exportAdminCandidateReportPdf({
        specialtyId: "admin-operational-dashboard-specialty",
        messageId: "admin-operational-dashboard-message"
    }));

    document.getElementById("reset-question-history-btn")?.addEventListener("click", () => {
        const email = currentAuthenticatedAccount?.email || currentCandidateEmail || "anonymous";
        const confirmed = window.confirm("Réinitialiser votre historique de questions pour tous les thèmes ?");
        if (!confirmed) return;

        const history = getQuestionHistory();
        delete history[email];
        localStorage.setItem(questionHistoryStorageKey, JSON.stringify(history));
        updateObjectiveQuestionBadges(email);

        const status = document.getElementById("question-rotation-status");
        if (selectedTheme) {
            updateQuestionRotationStatus(selectedTheme);
            if (status) {
                status.classList.remove("hidden");
                status.innerText = "Historique réinitialisé.";
            }
        } else if (status) {
            status.classList.remove("hidden");
            status.innerText = "Historique réinitialisé. Sélectionnez un thème pour voir les questions disponibles.";
        }
    });

    document.getElementById("btn-new-mission")?.addEventListener("click", () => {
        stopQuizTimer();
        selectedTheme = null;
        maxQuestions = 0;
        uiController.resetThemeSelection();
        uiController.switchScreen("theme-screen");
        document.getElementById("theme-select")?.focus();
    });

    document.getElementById("btn-evolution-result")?.addEventListener("click", event => {
        const section = document.getElementById("global-evolution-section");
        if (!section) return;
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail];
        const candidateId = String(account?.id || currentCandidateEmail || "candidat-inconnu");
        const isOpening = section.classList.contains("hidden");

        if (isOpening) {
            const periodDays = Number(document.getElementById("global-evolution-period")?.value || 0);
            renderGlobalEvolution(getResults(), candidateId, currentCandidateEmail || account?.email || "", periodDays);
        }
        section.classList.toggle("hidden", !isOpening);
        event.currentTarget.setAttribute("aria-expanded", String(isOpening));
    });

    document.getElementById("btn-history-theme")?.addEventListener("click", event => {
        const panel = document.getElementById("candidate-history-panel");
        if (!panel) return;
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail];
        const candidateId = String(account?.id || currentCandidateEmail || "candidat-inconnu");
        renderCandidateHistory(
            getResults(),
            candidateId,
            currentCandidateEmail || account?.email || "",
            Number(document.getElementById("candidate-history-period")?.value || 0)
        );
        uiController.switchScreen("history-screen");
        event.currentTarget.setAttribute("aria-expanded", "true");
    });

    document.getElementById("centre-quiz-btn")?.addEventListener("click", () => {
        uiController.switchScreen("theme-screen");
        document.getElementById("theme-welcome-message")?.focus();
    });

    document.getElementById("btn-centre-theme")?.addEventListener("click", () => {
        uiController.switchScreen("centre-screen");
        document.getElementById("centre-title")?.focus();
    });

    const doctrineAccess = {
        getSession: async () => {
            const accountId = currentAuthenticatedAccount?.id;
            if (!supabase || !accountId) return null;
            const { data } = await supabase.auth.getSession();
            let session = data?.session;
            if (session?.refresh_token && session.expires_at <= Date.now() / 1000 + 60) {
                session = (await supabase.auth.refreshSession(session.refresh_token)).data?.session;
            }
            return currentAuthenticatedAccount?.id === accountId && session?.user?.id === accountId
                ? session : null;
        },
        returnToConsole: returnToDoctrineConsole,
        supabaseUrl,
        supabaseAnonKey
    };
    setupDoctrineAccess({
        ...doctrineAccess,
        link: document.getElementById("centre-doctrine-link"),
        status: document.getElementById("centre-doctrine-status")
    });
    adminDoctrineAccess = setupDoctrineAccess({
        ...doctrineAccess,
        link: document.getElementById("admin-doctrine-btn"),
        status: document.getElementById("admin-doctrine-status"),
        adminMode: true
    });

    document.getElementById("btn-retex-theme")?.addEventListener("click", () => {
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail] || {};
        const specialtyCode = String(account.specialty || "").trim();
        const specialtyOption = [...document.querySelectorAll("#register-specialty option")]
            .find(option => option.value && option.value === specialtyCode);
        document.getElementById("retex-pseudo").textContent = account.name || "Non renseigné";
        document.getElementById("retex-specialty").textContent = specialtyOption?.textContent || specialtyCode || "Non renseignée";
        uiController.switchScreen("retex-screen");
        document.getElementById("retex-title")?.focus();
    });

    document.getElementById("btn-back-from-retex")?.addEventListener("click", () => {
        uiController.switchScreen("theme-screen");
        document.getElementById("btn-retex-theme")?.focus();
    });

    document.getElementById("retex-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        if (retexSubmitted) return;
        const form = event.currentTarget;
        const one = name => form.querySelector(`input[name="${name}"]:checked`)?.value || null;
        const themes = [...form.querySelectorAll('input[name="retex-themes"]:checked')].map(input => input.value);
        const comment = form.querySelector("#retex-comment")?.value.trim() || null;
        const submitButton = document.getElementById("btn-submit-retex");
        const backButton = document.getElementById("btn-back-from-retex");
        const accessToken = getStoredSupabaseSession()?.access_token;
        if (!supabase || !accessToken || !currentAuthenticatedAccount?.id) {
            setAuthMessage("retex-status", "Connectez-vous pour transmettre le RETEX.");
            return;
        }
        const answers = {
            navigation: one("retex-navigation"),
            design: one("retex-design"),
            best_mode: one("retex-mode"),
            scoring_opinion: one("retex-bareme"),
            used_report_form: one("retex-signalement"),
            recommendation: one("retex-note")
        };
        if (!themes.length && !comment && Object.values(answers).every(value => !value)) {
            setAuthMessage("retex-status", "Renseignez au moins une réponse avant de transmettre le RETEX.");
            return;
        }

        if (submitButton) submitButton.disabled = true;
        setAuthMessage("retex-status", "Transmission du RETEX...");
        try {
            await supabaseRestRequest("/retex_responses", {
                method: "POST",
                accessToken,
                prefer: "return=minimal",
                body: {
                    user_id: currentAuthenticatedAccount.id,
                    pseudo: document.getElementById("retex-pseudo")?.textContent || null,
                    specialty: document.getElementById("retex-specialty")?.textContent || null,
                    themes,
                    ...answers,
                    comment
                }
            });
            retexSubmitted = true;
            setRetexLocked(true);
            setAuthMessage("retex-status", "RETEX transmis à l’administration. Merci pour ton retour.");
            form.querySelectorAll("input, select, textarea").forEach(field => field.disabled = true);
            if (submitButton) submitButton.innerText = "RETEX transmis";
            if (backButton) backButton.innerText = "Retour au briefing";
        } catch (error) {
            setAuthMessage("retex-status", /duplicate|unique|23505/i.test(error.message)
                ? "RETEX déjà transmis pour ce compte."
                : `Transmission impossible : ${error.message}`);
            if (/duplicate|unique|23505/i.test(error.message)) {
                setRetexLocked(true);
                return;
            }
            if (submitButton) submitButton.disabled = false;
        }
    });
    document.getElementById("candidate-history-modes")?.addEventListener("click", event => {
        const button = event.target.closest("button[data-history-category]");
        if (!button) return;
        candidateHistoryCategory = button.dataset.historyCategory;
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail];
        renderCandidateHistory(
            getResults(),
            String(account?.id || currentCandidateEmail || "candidat-inconnu"),
            currentCandidateEmail || account?.email || "",
            Number(document.getElementById("candidate-history-period")?.value || 0)
        );
    });

    document.getElementById("btn-back-to-campaign")?.addEventListener("click", () => {
        uiController.switchScreen("theme-screen");
        document.getElementById("btn-history-theme")?.setAttribute("aria-expanded", "false");
    });

    document.getElementById("candidate-history-period")?.addEventListener("change", event => {
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail];
        renderCandidateHistory(
            getResults(),
            String(account?.id || currentCandidateEmail || "candidat-inconnu"),
            currentCandidateEmail || account?.email || "",
            Number(event.currentTarget.value || 0)
        );
    });

    document.getElementById("global-evolution-period")?.addEventListener("change", event => {
        const account = currentAuthenticatedAccount || getAccounts()[currentCandidateEmail];
        const candidateId = String(account?.id || currentCandidateEmail || "candidat-inconnu");
        renderGlobalEvolution(getResults(), candidateId, currentCandidateEmail || account?.email || "", Number(event.currentTarget.value || 0));
    });

    const logoutCandidate = async () => {
        if (supabase) {
            try {
                await supabase.auth.signOut();
            } catch {
                window.alert("La révocation de session a échoué. Réessayez.");
                return;
            }
        }
        currentAuthenticatedAccount = null;
        currentCandidateEmail = "";
        clearPendingSignup();
        uiController.switchScreen("auth-screen");
        document.getElementById("login-form").reset();
        showAuthView("login");
    };
    document.getElementById("logout-btn").addEventListener("click", logoutCandidate);
    document.getElementById("centre-logout-btn").addEventListener("click", logoutCandidate);

    document.getElementById("admin-logout-btn").addEventListener("click", async () => {
        if (!await confirmAdminEditorExit()) return;
        if (supabase) {
            try {
                await supabase.auth.signOut();
            } catch (error) {
                window.alert(`Déconnexion administrateur impossible : ${error.message}`);
                return;
            }
        }
        currentAuthenticatedAccount = null;
        currentCandidateEmail = "";
        adminBlockedAccountsLoaded = false;
        adminInactivityReminderIds = new Set();
        adminInactivityReminderError = "";
        if (typeof navigator.setAppBadge === "function") {
            navigator.clearAppBadge?.()?.catch(error => console.warn("Effacement du badge de l’application impossible.", error));
        }
        resetQuestionForm();
        clearAdminQuestionDraft();
        uiController.switchScreen("auth-screen");
        document.getElementById("admin-form").reset();
        showAuthView("login");
    });

    document.getElementById("admin-push-enable-btn").addEventListener("click", async event => {
            const button = event.currentTarget;
            const action = button.dataset.enabled === "true"
                ? disableReportNotifications : enableReportNotifications;
            button.disabled = true;
            setAuthMessage("admin-push-status", "");
            try {
                await action(getAdminPushOptions());
                await refreshAdminPushStatus();
            } catch (error) {
                await refreshAdminPushStatus();
                setAuthMessage("admin-push-status", `Notifications impossibles : ${error.message}`);
            } finally {
                button.disabled = false;
            }
    });

    document.getElementById("admin-push-test-btn").addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        setAuthMessage("admin-push-status", "Envoi de la notification de test…");
        try {
            const result = await testReportNotification(getAdminPushOptions());
            setAuthMessage("admin-push-status", `Notification de test envoyée (${result.sent}). Vérifiez ce téléphone.`);
        } catch (error) {
            setAuthMessage("admin-push-status", `Test impossible : ${error.message}`);
        } finally {
            button.disabled = false;
        }
    });

    document.getElementById("admin-question-theme").addEventListener("change", () => {
        resetQuestionForm();
        renderAdminQuestions();
    });

    document.getElementById("question-cancel-btn").addEventListener("click", async () => {
        if (await confirmAdminEditorExit()) {
            clearAdminQuestionDraft();
            resetQuestionForm();
        }
    });

    document.getElementById("cleanup-questions-btn").addEventListener("click", async () => {
        if (!questionSourceReady) {
            setAuthMessage("admin-question-status", "Actualisez la banque avant de supprimer les doublons.");
            return;
        }
        if (!await showConfirmOverlay({
            title: "Supprimer les doublons ?",
            message: "Les questions identiques seront supprimées définitivement.",
            okLabel: "Supprimer", cancelLabel: "Annuler"
        })) return;
        const button = document.getElementById("cleanup-questions-btn");
        button.disabled = true;
        setAdminOperationPending(true);
        try {
            const cleanupSummary = await syncQuestionMutation({ action: "cleanup" });
            if (!await loadQuestionsFromSupabase()) throw new Error("Actualisation des questions impossible.");
            renderAdminQuestions();
            setAuthMessage("admin-question-status", `${cleanupSummary.removed} doublon(s) supprimé(s).`);
        } catch (error) {
            setAuthMessage("admin-question-status", `Nettoyage impossible : ${error.message}`);
        } finally {
            setAdminOperationPending(false);
            button.disabled = false;
        }
    });

    initializeAdminMobile();
    document.querySelectorAll(".admin-nav-btn").forEach(button => {
        button.addEventListener("click", async () => {
            if (!await confirmAdminEditorExit()) return;
            if (!document.getElementById("question-form").classList.contains("hidden")) resetQuestionForm();
            switchAdminSection(button.dataset.adminSection);
            if (button.dataset.adminSection === "retex") void refreshAdminRetex();
            if (button.dataset.adminSection === "operational") renderAdminOperationalDashboard();
        });
    });
    document.getElementById("admin-retex-pdf-btn")?.addEventListener("click", exportAdminRetexPdf);

    const reportToggle = document.getElementById("question-report-toggle");
    const reportForm = document.getElementById("question-report-form");
    const reportDetails = document.getElementById("question-report-details");
    const reportType = document.getElementById("question-report-type");
    const reportSubmit = document.getElementById("question-report-submit");
    const reportCancel = document.getElementById("question-report-cancel");
    const reportCount = document.getElementById("question-report-count");
    let reportQuizRunId = -1;
    let questionReportSubmitted = false;
    const clearQuestionReport = () => {
        reportForm?.reset();
        if (reportCount) reportCount.innerText = "0";
        if (reportSubmit) reportSubmit.disabled = false;
        if (reportCancel) reportCancel.innerText = "Annuler le signalement";
        reportForm?.querySelectorAll("input, select, textarea").forEach(field => field.disabled = false);
        questionReportSubmitted = false;
        setAuthMessage("question-report-status", "");
    };

    reportDetails?.addEventListener("input", () => {
        if (reportCount) reportCount.innerText = String(reportDetails.value.length);
    });

    reportToggle?.addEventListener("click", () => {
        if (!displayedQuestion || isQuizTimeExpired(currentQuizRunId)) return;
        reportQuizRunId = currentQuizRunId;
        clearQuestionReport();
        if (reportToggle) {
            reportToggle.innerText = "Signaler une erreur";
            reportToggle.disabled = false;
        }
        const themeName = selectedTheme === "all"
            ? (quizFeedbackMode === "exam" ? "Combat de haute intensité" : "Simulation de combat")
            : document.getElementById("theme-select")?.selectedOptions?.[0]?.textContent
                || `Zone ${selectedTheme}`;
        const themeContext = document.getElementById("question-report-theme");
        const positionContext = document.getElementById("question-report-position");
        const questionContext = document.getElementById("question-report-question");
        if (themeContext) themeContext.innerText = themeName;
        if (positionContext) {
            positionContext.innerText = `Question ${quizEngine.index + 1} / ${quizEngine.questions.length}`;
        }
        if (questionContext) questionContext.innerText = displayedQuestion.q;
        uiController.switchScreen("report-screen");
        document.getElementById("report-page-title")?.focus();
    });

    reportCancel?.addEventListener("click", () => {
        if (reportQuizRunId !== currentQuizRunId || finalizedQuizRunId === reportQuizRunId) {
            uiController.switchScreen("result-screen");
            return;
        }
        if (expiredQuizRunId === reportQuizRunId) {
            uiController.switchScreen("quiz-screen");
            return;
        }
        if (!questionReportSubmitted) clearQuestionReport();
        uiController.switchScreen("quiz-screen");
        reportToggle?.focus();
    });

    reportForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const question = displayedQuestion;
        if (!question || reportQuizRunId !== currentQuizRunId) {
            setAuthMessage("question-report-status", "Cette question n’est plus disponible.");
            return;
        }
        if (questionReportSubmitted) return;
        if (isQuizTimeExpired(reportQuizRunId)) {
            setAuthMessage("question-report-status", "Temps écoulé. Le signalement n’a pas été transmis.");
            return;
        }
        const description = reportDetails?.value.trim() || "";
        if (!description) {
            setAuthMessage("question-report-status", "Décrivez l’anomalie avant de transmettre le rapport.");
            reportDetails?.focus();
            return;
        }

        if (reportSubmit) reportSubmit.disabled = true;
        setAuthMessage("question-report-status", "Transmission du compte-rendu...");
        try {
            const priority = reportForm.querySelector(
                'input[name="question-report-priority"]:checked'
            )?.value || "Information";
            await submitQuestionReport(
                question,
                resolveQuestionAnswers(question),
                selectedTheme,
                [
                    `Type d’incident : ${reportType?.value || "Autre"}`,
                    `Priorité : ${priority}`,
                    `Observation : ${description}`
                ].join("\n")
            );
            questionReportSubmitted = true;
            setAuthMessage("question-report-status", "Compte-rendu transmis à l’administration.");
            reportForm.querySelectorAll("input, select, textarea").forEach(field => field.disabled = true);
            if (reportToggle) {
                reportToggle.innerText = "Signalement transmis";
                reportToggle.disabled = true;
            }
            if (reportCancel) reportCancel.innerText = "Retour au combat";
        } catch (error) {
            setAuthMessage("question-report-status", `Transmission impossible : ${error.message}`);
            if (reportSubmit) reportSubmit.disabled = false;
        }
    });

    document.getElementById("question-form").addEventListener("submit", async event => {
        event.preventDefault();
        const themeId = document.getElementById("admin-question-theme").value;
        const question = {
            id: editingQuestionIndex === null
                ? createRecordId()
                : questionsBank[themeId].questions[editingQuestionIndex].id,
            q: document.getElementById("admin-question-text").value.trim(),
            r: [1, 2, 3, 4].map(answerIndex =>
                document.getElementById(`admin-answer-${answerIndex}`).value.trim()
            ),
            correct: parseInt(document.getElementById("admin-correct-answer").value, 10)
        };
        const questions = questionsBank[themeId].questions;
        const destinationThemeId = getQuestionTheme(question, themeId);
        const destinationQuestions = questionsBank[destinationThemeId].questions;

        const submitButton = document.getElementById("question-submit-btn");
        if (submitButton?.disabled) return;
        const questionIndex = editingQuestionIndex;
        const saveAccessToken = getStoredSupabaseSession()?.access_token;
        setAdminOperationPending(true);
        setAuthMessage("question-message", "Enregistrement en cours...");
        try {
            if (supabase) {
                if (!questionSourceReady) {
                    throw new Error("La banque Supabase n’est pas synchronisée. Réessayez après le chargement des questions.");
                }
                const syncResult = await syncQuestionMutation({
                    action: questionIndex === null ? "create" : "update",
                    id: question.id,
                    question: { ...question, themeId: destinationThemeId }
                });

                if (!syncResult?.created && !syncResult?.updated) {
                    throw new Error("Supabase n’a pas confirmé l’enregistrement de la question.");
                }
                if (syncResult.id) question.id = syncResult.id;
                if (getStoredSupabaseSession()?.access_token !== saveAccessToken) {
                    throw new Error("La session a changé. La modification a été envoyée ; reconnectez-vous puis actualisez pour vérifier.");
                }
            }

            if (questionIndex === null) {
                destinationQuestions.push(question);
            } else if (destinationThemeId !== themeId) {
                questions.splice(questionIndex, 1);
                destinationQuestions.push(question);
            } else {
                questions[questionIndex] = question;
            }

            saveCurrentThemeQuestions(themeId);
            if (destinationThemeId !== themeId) saveCurrentThemeQuestions(destinationThemeId);
            if (adminEditingReportId && document.getElementById("admin-resolve-report").checked) {
                try {
                    await supabaseRestRequest(`/question_reports?id=eq.${encodeURIComponent(adminEditingReportId)}`, {
                        method: "PATCH", accessToken: getStoredSupabaseSession()?.access_token,
                        prefer: "return=minimal", body: { status: "resolved" }
                    });
                    const report = questionReports.find(item => item.id === adminEditingReportId);
                    if (report) report.status = "resolved";
                    renderAdminQuestionReports();
                    refreshAdminCandidateTrackingView();
                } catch (error) {
                    setAuthMessage("admin-question-reports-status", `Question enregistrée, mais signalement non traité : ${error.message}`);
                }
            }
            clearAdminQuestionDraft();
            resetQuestionForm();
            const themeField = document.getElementById("admin-question-theme");
            themeField.value = destinationThemeId;
            const storageMessage = supabase
                ? "Question enregistrée dans Supabase."
                : "Question enregistrée localement.";
            setAuthMessage("admin-question-status", destinationThemeId === themeId
                ? storageMessage
                : `${storageMessage} Question reclassée : ${themeField.selectedOptions[0].textContent}.`);
            renderAdminQuestions();
        } catch (error) {
            setAuthMessage(
                "question-message",
                `Enregistrement impossible : ${error?.message || "Supabase n’a pas accepté la modification."}`
            );
        } finally {
            setAdminOperationPending(false);
        }
    });

    document.getElementById("close-app").addEventListener("click", async () => {
        if (
            document.getElementById("quiz-screen")?.classList.contains("active")
            || document.getElementById("report-screen")?.classList.contains("active")
        ) {
            const confirmed = await showConfirmOverlay({
                title: "Abandonner le combat ?",
                message: "Abandonner le combat en cours et effectuer un repli stratégique ?",
                okLabel: "OUI",
                cancelLabel: "NON"
            });
            if (!confirmed) return;
            stopQuizTimer();
            currentQuizRunId += 1;
            questionTransitionLocked = false;
            selectedTheme = null;
            maxQuestions = 0;
            uiController.resetThemeSelection();
            uiController.switchScreen("theme-screen");
            return;
        }
        window.close();
        document.body.innerHTML = "<main class=\"app-closed\"><h1>Application fermée</h1></main>";
    });
}

// =========================================================
// FONCTION : LANCEMENT TACTIQUE
// =========================================================

function formatQuizTimer(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return [minutes, remainingSeconds]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function updateQuizTimerDisplay(seconds) {
    const timerNode = document.getElementById("quiz-timer");
    if (!timerNode) return;
    const displayNode = document.getElementById("quiz-timer-display");
    if (displayNode) displayNode.innerText = formatQuizTimer(seconds);
    timerNode.classList.toggle("urgent", seconds <= 300);
    const fuse = document.getElementById("quiz-timer-fuse");
    const spark = document.getElementById("quiz-timer-spark");
    if (fuse && spark) {
        const remaining = Math.min(1, Math.max(0, seconds / 3600));
        fuse.style.strokeDashoffset = String(1 - remaining);
        const tip = fuse.getPointAtLength(fuse.getTotalLength() * remaining);
        spark.setAttribute("cx", String(tip.x));
        spark.setAttribute("cy", String(tip.y));
        spark.style.display = remaining === 0 ? "none" : "";
    }
}

function stopQuizTimer() {
    quizTimerDeadline = null;
    if (quizTimerInterval === null) return;
    clearInterval(quizTimerInterval);
    quizTimerInterval = null;
}

function isQuizTimeExpired(quizRunId) {
    if (quizRunId !== currentQuizRunId || expiredQuizRunId === quizRunId) return true;
    if (quizTimerDeadline !== null && Date.now() >= quizTimerDeadline) {
        expireQuiz(quizRunId);
        return true;
    }
    return false;
}

async function expireQuiz(quizRunId) {
    if (quizRunId !== currentQuizRunId || expiredQuizRunId === quizRunId
        || finalizedQuizRunId === quizRunId) return;
    expiredQuizRunId = quizRunId;
    stopQuizTimer();
    questionTransitionLocked = true;
    updateQuizTimerDisplay(0);
    document.querySelectorAll("#quiz-screen button, #quiz-screen textarea")
        .forEach(control => control.disabled = true);
    const reportStatus = document.getElementById("question-report-status");
    if (reportStatus) reportStatus.innerText = "Temps écoulé. Le signalement n’a pas été transmis.";
    document.getElementById("quiz-timer")?.classList.add("exploded");
    const status = document.getElementById("quiz-expiry-status");
    if (status) {
        status.hidden = false;
        status.innerText = "Temps écoulé. Questionnaire terminé.";
    }

    while (quizEngine.index < quizEngine.questions.length) {
        const question = quizEngine.getCurrent();
        let correction = null;
        try {
            correction = await gradeSupabaseQuestionAnswer(question.id, null);
        } catch (error) {
            // Le bilan local reste affichable ; la sauvegarde serveur refusera
            // toute tentative dont toutes les réponses ne sont pas vérifiées.
            console.warn("Enregistrement serveur d’une question passée impossible.", error);
        }
        reviewItems.push({
            type: "skipped",
            question: question.q,
            correct: correction?.correctAnswer || question.r?.[correction?.correctIndex]
        });
        quizEngine.answer(null, false);
    }

    setTimeout(() => {
        if (quizRunId !== currentQuizRunId) return;
        void Promise.resolve(bilanFinal(quizRunId)).catch(error => {
            console.error("Finalisation du quiz après expiration du chrono impossible.", error);
            if (status) status.innerText = "Temps écoulé. Impossible d’afficher le bilan.";
        });
    }, 900);
    void playExplosionSound().catch(error => {
        console.warn("Son d’explosion indisponible.", error);
    });
}

function startQuizTimer(quizRunId) {
    stopQuizTimer();
    const timerNode = document.getElementById("quiz-timer");
    if (!timerNode) return;

    quizTimerDeadline = Date.now() + 60 * 60 * 1000;
    timerNode.hidden = false;
    timerNode.classList.remove("exploded");
    updateQuizTimerDisplay(3600);
    void prepareExplosionAudio().catch(error => {
        console.warn("Préparation du son d’explosion impossible.", error);
    });
    let intervalId;
    intervalId = setInterval(() => {
        if (quizTimerInterval !== intervalId) return;
        if (quizRunId !== currentQuizRunId) {
            stopQuizTimer();
            return;
        }

        const remainingSeconds = Math.max(0, Math.ceil((quizTimerDeadline - Date.now()) / 1000));
        updateQuizTimerDisplay(remainingSeconds);
        if (remainingSeconds === 0) {
            expireQuiz(quizRunId);
        }
    }, 1000);
    quizTimerInterval = intervalId;
}

function startQuiz() {
    const accessToken = getStoredSupabaseSession()?.access_token;
    if (!supabase || !accessToken || !currentAuthenticatedAccount?.id) {
        setConnectionStatus("Connectez-vous avec un compte candidat pour lancer une campagne corrigée par le serveur.");
        return;
    }
    if (!questionSourceReady) {
        setConnectionStatus("La banque Supabase n’est pas disponible. Reconnectez-vous avant de lancer une campagne.");
        return;
    }

    const email = currentAuthenticatedAccount?.email || "anonymous";
    const history = getQuestionHistory();
    const themeHistory = history[email]?.[selectedTheme] || [];
    const pool = getQuestionPool(selectedTheme);
    const poolKeys = new Set(pool.map(question => normalizeQuestionHistoryKey(question.q)));
    const currentHistory = [...new Set(themeHistory)].filter(question =>
        poolKeys.has(normalizeQuestionHistoryKey(question))
    );
    const excludedQuestions = currentHistory.length >= pool.length ? [] : currentHistory;

    // Sélection du thème dans le moteur
    quizEngine.selectTheme(selectedTheme, maxQuestions, excludedQuestions);
    if (quizEngine.questions.some(question => question.id == null)) {
        setConnectionStatus("Une ou plusieurs questions n’ont pas d’identifiant serveur. Actualisez la banque avant de jouer.");
        return;
    }
    setConnectionStatus("");
    reviewItems = [];
    questionTransitionLocked = false;
    displayedQuestion = null;
    currentQuizRunId += 1;
    currentQuizAttemptId = createRecordId();
    finalizedQuizRunId = -1;
    expiredQuizRunId = -1;
    const expiryStatus = document.getElementById("quiz-expiry-status");
    if (expiryStatus) expiryStatus.hidden = true;

    if (!history[email]) history[email] = {};
    history[email][selectedTheme] = [
        ...new Set([...excludedQuestions, ...quizEngine.questions.map(question => question.q)])
    ];
    localStorage.setItem(questionHistoryStorageKey, JSON.stringify(history));
    updateObjectiveQuestionBadges(email);

    // Passage à l’écran quiz
    uiController.switchScreen("quiz-screen");
    if (quizFeedbackMode === "exam") {
        startQuizTimer(currentQuizRunId);
    } else {
        stopQuizTimer();
        const timerNode = document.getElementById("quiz-timer");
        if (timerNode) {
            timerNode.hidden = true;
            timerNode.classList.remove("urgent");
        }
    }

    // Affichage de la première question
    afficherSituation(currentQuizRunId);
}

// =========================================================
// AFFICHAGE D’UNE SITUATION TACTIQUE
// =========================================================

function afficherSituation(quizRunId = typeof currentQuizRunId === "number" ? currentQuizRunId : 0) {
    const activeQuizRunId = typeof currentQuizRunId === "number" ? currentQuizRunId : quizRunId;
    if (quizRunId !== activeQuizRunId) return;
    if (isQuizTimeExpired(activeQuizRunId)) return;
    questionTransitionLocked = false;
    const q = quizEngine.getCurrent();
    if (!q) {
        void Promise.resolve(bilanFinal(activeQuizRunId)).catch(error => {
            console.error("Finalisation du quiz impossible.", error);
        });
        return;
    }
    const answers = typeof resolveQuestionAnswers === "function"
        ? resolveQuestionAnswers(q)
        : (Array.isArray(q.r) ? q.r : []);
    const progressNode = document.getElementById("progress");
    const livePointsNode = document.getElementById("live-points");
    const questionNode = document.getElementById("question");
    const optionsGrid = document.getElementById("options-grid");
    const skip = document.getElementById("skip-btn");
    const nextQuestion = document.getElementById("next-question-btn");
    if (!progressNode || !livePointsNode || !questionNode || !optionsGrid || !skip || !nextQuestion) {
        console.warn("Éléments du quiz introuvables : écran non initialisé.");
        return;
    }
    displayedQuestion = q;
    nextQuestion.disabled = true;
    nextQuestion.innerText = "Question suivante";
    nextQuestion.onclick = null;

    progressNode.innerText =
        `Question ${quizEngine.index + 1} / ${quizEngine.questions.length}`;

    const updateLivePoints = () => {
        const isExam = typeof quizFeedbackMode !== "undefined" && quizFeedbackMode === "exam";
        livePointsNode.hidden = isExam;
        livePointsNode.innerText = isExam ? "" : `Points : ${quizEngine.stats.points}`;
    };
    updateLivePoints();

    const reportToggle = document.getElementById("question-report-toggle");
    const reportForm = document.getElementById("question-report-form");
    reportForm?.reset();
    reportForm?.querySelectorAll("input, select, textarea").forEach(field => field.disabled = false);
    const reportSubmit = document.getElementById("question-report-submit");
    reportSubmit?.removeAttribute("disabled");
    const reportCancel = document.getElementById("question-report-cancel");
    if (reportCancel) reportCancel.innerText = "Annuler le signalement";
    reportToggle?.removeAttribute("disabled");
    if (reportToggle) reportToggle.innerText = "Signaler une erreur";
    const reportCount = document.getElementById("question-report-count");
    if (reportCount) reportCount.innerText = "0";
    const reportTheme = document.getElementById("question-report-theme");
    const reportPosition = document.getElementById("question-report-position");
    const reportQuestion = document.getElementById("question-report-question");
    if (reportTheme) reportTheme.innerText = "—";
    if (reportPosition) reportPosition.innerText = "—";
    if (reportQuestion) reportQuestion.innerText = "Aucune question sélectionnée.";
    const reportStatus = document.getElementById("question-report-status");
    if (reportStatus) reportStatus.innerText = "";
    const answerStatus = document.getElementById("quiz-answer-status");
    if (answerStatus) answerStatus.innerText = "";

    questionNode.innerText = q.q;
    optionsGrid.innerHTML = "";

    // Génération des options
    let pendingExamAnswer;
    answers.forEach((optionText, index) => {
        const btn = document.createElement("button");
        btn.className = "btn";
        btn.innerText = optionText;

        btn.onclick = async () => {
            if (isQuizTimeExpired(activeQuizRunId)) return;
            if (questionTransitionLocked) return;
            if (typeof quizFeedbackMode !== "undefined" && quizFeedbackMode === "exam") {
                Array.from(optionsGrid.children).forEach(option => option.classList.remove("selected"));
                skip.classList.remove("selected");
                btn.classList.add("selected");
                pendingExamAnswer = index;
                nextQuestion.innerText = quizEngine.index + 1 < quizEngine.questions.length
                    ? "Question suivante"
                    : "Voir le bilan";
                nextQuestion.disabled = false;
                return;
            }
            questionTransitionLocked = true;
            verrouillerOptions();
            let correction;
            try {
                correction = await gradeSupabaseQuestionAnswer(q.id, index);
            } catch (error) {
                console.error("Correction de la réponse impossible.", error);
                questionTransitionLocked = false;
                Array.from(optionsGrid.children).forEach(option => option.disabled = false);
                skip.disabled = false;
                if (answerStatus) answerStatus.innerText = String(error?.message || "").includes("QUESTION_COOLDOWN")
                    ? "Cette question a déjà été corrigée récemment. Réessayez dans 24 heures."
                    : "Correction serveur indisponible. Vérifiez votre connexion et réessayez.";
                return;
            }
            if (isQuizTimeExpired(activeQuizRunId)) return;
            if (answerStatus) answerStatus.innerText = "";
            playAnswerSound(correction.isCorrect);
            if (!correction.isCorrect) {
                reviewItems.push({
                    type: "wrong",
                    question: q.q,
                    selected: optionText,
                    correct: correction.correctAnswer || answers[correction.correctIndex]
                });
            }
            const encore = quizEngine.answer(index, correction.isCorrect);
            updateLivePoints();
            try {
                marquerBoutons(index, correction.isCorrect, correction.correctIndex);
            } catch (error) {
                console.warn("Marquage des réponses indisponible.", error);
            }
            nextQuestion.innerText = encore ? "Question suivante" : "Voir le bilan";
            nextQuestion.disabled = false;
        };

        optionsGrid.appendChild(btn);
    });

    // Bouton skip
    skip.disabled = false;
    skip.onclick = async () => {
        if (isQuizTimeExpired(activeQuizRunId)) return;
        if (questionTransitionLocked) return;
        if (typeof quizFeedbackMode !== "undefined" && quizFeedbackMode === "exam") {
            Array.from(optionsGrid.children).forEach(option => option.classList.remove("selected"));
            skip.classList.add("selected");
            pendingExamAnswer = null;
            nextQuestion.innerText = quizEngine.index + 1 < quizEngine.questions.length
                ? "Question suivante"
                : "Voir le bilan";
            nextQuestion.disabled = false;
            return;
        }
        questionTransitionLocked = true;
        verrouillerOptions();
        let correction;
        try {
            correction = await gradeSupabaseQuestionAnswer(q.id, null);
        } catch (error) {
            console.error("Correction de la question passée impossible.", error);
            questionTransitionLocked = false;
            Array.from(optionsGrid.children).forEach(option => option.disabled = false);
            skip.disabled = false;
            if (answerStatus) answerStatus.innerText = "Correction serveur indisponible. Vérifiez votre connexion et réessayez.";
            return;
        }
        if (isQuizTimeExpired(activeQuizRunId)) return;
        if (answerStatus) answerStatus.innerText = "";
        reviewItems.push({
            type: "skipped",
            question: q.q,
            correct: correction.correctAnswer || answers[correction.correctIndex]
        });
        const encore = quizEngine.answer(null, false);
        updateLivePoints();
        try {
            marquerBoutons(null, false, correction.correctIndex);
        } catch (error) {
            console.warn("Marquage des réponses indisponible.", error);
        }
        nextQuestion.innerText = encore ? "Question suivante" : "Voir le bilan";
        nextQuestion.disabled = false;
    };
    nextQuestion.onclick = async () => {
        if (isQuizTimeExpired(activeQuizRunId)) return;
        if (typeof quizFeedbackMode !== "undefined" && quizFeedbackMode === "exam") {
            if (questionTransitionLocked || nextQuestion.disabled || pendingExamAnswer === undefined) return;
            questionTransitionLocked = true;
            verrouillerOptions();
            if (pendingExamAnswer === null) {
                let correction;
                try {
                    correction = await gradeSupabaseQuestionAnswer(q.id, null);
                } catch (error) {
                    console.error("Correction de la question passée impossible.", error);
                    questionTransitionLocked = false;
                    Array.from(optionsGrid.children).forEach(option => option.disabled = false);
                    skip.disabled = false;
                    nextQuestion.disabled = false;
                    if (answerStatus) answerStatus.innerText = "Correction serveur indisponible. Vérifiez votre connexion et réessayez.";
                    return;
                }
                if (isQuizTimeExpired(activeQuizRunId)) return;
                reviewItems.push({
                    type: "skipped",
                    question: q.q,
                    correct: correction.correctAnswer || answers[correction.correctIndex]
                });
                quizEngine.answer(null, false);
            } else {
                let correction;
                try {
                    correction = await gradeSupabaseQuestionAnswer(q.id, pendingExamAnswer);
                } catch (error) {
                    console.error("Correction de la réponse impossible.", error);
                    questionTransitionLocked = false;
                    Array.from(optionsGrid.children).forEach(option => option.disabled = false);
                    skip.disabled = false;
                    nextQuestion.disabled = false;
                    if (answerStatus) answerStatus.innerText = "Correction serveur indisponible. Vérifiez votre connexion et réessayez.";
                    return;
                }
                if (isQuizTimeExpired(activeQuizRunId)) return;
                if (!correction.isCorrect) {
                    reviewItems.push({
                        type: "wrong",
                        question: q.q,
                        selected: answers[pendingExamAnswer],
                        correct: correction.correctAnswer || answers[correction.correctIndex]
                    });
                }
                quizEngine.answer(pendingExamAnswer, correction.isCorrect);
            }
            pendingExamAnswer = undefined;
            if (answerStatus) answerStatus.innerText = "";
            updateLivePoints();
            nextQuestion.disabled = true;
            if (quizEngine.index < quizEngine.questions.length) {
                afficherSituation(activeQuizRunId);
                return;
            }
            void Promise.resolve(bilanFinal(activeQuizRunId)).catch(error => {
                console.error("Finalisation du quiz impossible.", error);
            });
            return;
        }
        if (!questionTransitionLocked || nextQuestion.disabled) return;
        nextQuestion.disabled = true;
        const encore = quizEngine.index < quizEngine.questions.length;
        if (encore) {
            afficherSituation(activeQuizRunId);
            return;
        }
        void Promise.resolve(bilanFinal(activeQuizRunId)).catch(error => {
            console.error("Finalisation du quiz impossible.", error);
        });
    };
}

// =========================================================
// VERROUILLAGE DES OPTIONS
// =========================================================

function verrouillerOptions() {
    document.querySelectorAll("#options-grid .btn, #skip-btn")
        .forEach(btn => btn.disabled = true);
}

// =========================================================
// MARQUAGE VISUEL DES RÉPONSES
// =========================================================

function marquerBoutons(selected, correct, correctIndex = null) {
    const btns = document.querySelectorAll("#options-grid .btn");

    if (typeof quizFeedbackMode !== "undefined" && quizFeedbackMode === "exam") {
        if (btns[selected]) {
            btns[selected].classList.add("selected");
        }
        return;
    }

    if (selected !== null && btns[selected]) {
        btns[selected].classList.add(correct ? "correct" : "incorrect");
    }
    if (!correct && btns[correctIndex]) {
        btns[correctIndex].classList.add("correct");
    }
}

function getRandomMotivationalPhrase(note) {
    const bands = [
        {
            title: "Mission non validée",
            description: "Constat de rupture des lignes, invitant à revoir les bases et à utiliser la revue tactique.",
            phrases: [
                ["La ligne de défense a cédé au combat.", " Un retour immédiat aux fondamentaux du BM4 est indispensable."],
                ["Bilan critique au CENTAC.", " Le plan de combat doit être entièrement repris avant de relancer l'offensive."],
                ["Cibles manquées trop nombreuses.", " Effectuez un repli stratégique pour étudier la revue tactique."],
                ["Mission non validée.", " La reconquête du terrain exigera une discipline stricte et une refonte de votre stratégie."],
                ["L'impact global est insuffisant.", " Sécurisez vos connaissances avant de retourner dans la zone de confrontation."]
            ]
        },
        {
            title: "Seuil de tolérance",
            description: "Le candidat frôle la validation mais la position reste fragile et les erreurs coûtent cher.",
            phrases: [
                ["La ligne de front progresse, mais la position reste fragile.", " Forcez la décision au prochain assaut."],
                ["Le profil tactique est visible, mais l’impact doit être plus net.", " Évitez les tirs précipités."],
                ["Une base de combat intéressante, mais le bilan de destruction reste trop juste.", " Restez concentré."],
                ["Vous tenez la ligne de justesse.", " Consolidez vos acquis pour ne pas vous faire déborder."],
                ["La stratégie est présente, l’exécution reste à parfaire.", " Poussez la précision pour sécuriser la zone."]
            ]
        },
        {
            title: "Objectif atteint",
            description: "La mission est validée, le niveau réglementaire est là, mais il y a encore une marge de progression.",
            phrases: [
                ["Le niveau d'engagement au CENTAC est validé.", " Vos choix tactiques font plier l'adversaire."],
                ["Objectifs de destruction atteints.", " La position est tenue, maintenez cette intensité."],
                ["Manœuvre réussie sur l’ensemble de la zone.", " Vous démontrez une maîtrise correcte du référentiel."],
                ["L'offensive est un succès.", " Votre discipline de tir vous permet de sécuriser le terrain."],
                ["Mission accomplie.", " Le secteur est sous contrôle, continuez à perfectionner vos trajectoires."]
            ]
        },
        {
            title: "Domination du terrain",
            description: "Tu domines ton sujet et infliges de lourds dégâts à l'adversaire avec une belle régularité.",
            phrases: [
                ["Une démonstration de force sur le terrain.", " Vous transformez l’initiative en domination nette."],
                ["Manœuvre solide et hautement maîtrisée.", " L'objectif est atteint avec une efficacité remarquable."],
                ["Le terrain est sous votre contrôle.", " Votre précision tactique ne laisse que peu de répit à l'ennemi."],
                ["Discipline et efficacité validées.", " Vous imposez votre rythme et dictez le combat dans la zone."],
                ["Bilan de destruction hautement positif.", " Vos choix stratégiques s'avèrent redoutables."]
            ]
        },
        {
            title: "Excellence tactique",
            description: "Félicitations maximales pour les majors d'élite qui affichent un score parfait ou quasi-parfait.",
            phrases: [
                ["Excellence tactique démontrée.", " Vous maîtrisez le combat de haute intensité au rang de Major."],
                ["Cibles détruites avec une précision chirurgicale.", " Le CENTAC salue une manœuvre parfaite."],
                ["Destruction totale des objectifs.", " Vous avez surclassé la simulation sur tous les thèmes."],
                ["Sang-froid et rigueur absolue.", " Vous incarnez l'élite de la préparation opérationnelle du BM4."],
                ["Victoire majeure.", " Votre plan de bataille est un modèle d'école pour le commandement."]
            ]
        }
    ];

    const band = note < 8 ? bands[0]
        : note < 10 ? bands[1]
            : note <= 12 ? bands[2]
                : note <= 15 ? bands[3]
                    : bands[4];
    const [emphasis, continuation] = band.phrases[Math.floor(Math.random() * band.phrases.length)];
    return { title: band.title, description: band.description, emphasis, continuation };
}

// =========================================================
// BILAN FINAL
// =========================================================

async function bilanFinal(quizRunId = typeof currentQuizRunId === "number" ? currentQuizRunId : 0) {
    const activeQuizRunId = typeof currentQuizRunId === "number" ? currentQuizRunId : quizRunId;
    if (quizRunId !== activeQuizRunId) return;
    stopQuizTimer();
    const isCurrentQuizRun = () =>
        (typeof currentQuizRunId === "number" ? currentQuizRunId : activeQuizRunId) === quizRunId;

    try {
        if (finalizedQuizRunId === quizRunId) return;
        finalizedQuizRunId = quizRunId;

        const setResultText = (ids, value) => {
            const target = ids
                .map(id => document.getElementById(id))
                .find(Boolean);
            if (target) target.innerText = value;
        };

        const total = scoring.getQuestionCount(quizEngine.stats, quizEngine.questions.length);
        const note = scoring.computeFinal(quizEngine.stats, total);
        const email = currentCandidateEmail || currentAuthenticatedAccount?.email || "Candidat inconnu";
        const account = currentAuthenticatedAccount || getAccounts()[email];
        const candidateId = String(account?.id || (email !== "Candidat inconnu" ? email : "candidat-inconnu"));
        const label = getCandidateLabel(account, candidateId);
        const playedAt = new Date();
        const attemptId = typeof currentQuizAttemptId === "string" && currentQuizAttemptId
            ? currentQuizAttemptId
            : createRecordId();
        const resultRecord = {
            id: attemptId,
            attemptId,
            candidateId,
            label,
            email: email === "Candidat inconnu" ? "" : email,
            name: account?.name || "",
            theme: selectedTheme,
            feedbackMode: quizFeedbackMode,
            score: note,
            correct: quizEngine.stats.correct,
            wrong: quizEngine.stats.wrong,
            skipped: quizEngine.stats.skipped,
            total,
            date: playedAt.toLocaleString("fr-FR"),
            createdAt: playedAt.toISOString()
        };
        const storedResults = getResults();
        const fallbackResult = normalizeResultRecord({ ...resultRecord, synced: false });
        const rankingResults = storedResults.some(result => result.id === resultRecord.id)
            ? storedResults
            : [fallbackResult, ...storedResults];

        uiController.switchScreen("result-screen");

        setResultText(["score-display", "final-score"], `${note.toFixed(2)} / 20`);
        setResultText(["stat-correct"], quizEngine.stats.correct);
        setResultText(["stat-wrong"], quizEngine.stats.wrong);
        setResultText(["stat-skipped"], quizEngine.stats.skipped);
        const progressionStatus = document.getElementById("result-progression");
        if (progressionStatus) progressionStatus.textContent = "";
        const motivationElement = document.getElementById("result-motivation");
        if (motivationElement) {
            const feedback = getRandomMotivationalPhrase(note);
            const title = motivationElement.querySelector(".result-motivation-title");
            const description = motivationElement.querySelector(".result-motivation-description");
            const emphasis = motivationElement.querySelector(".result-motivation-emphasis");
            const continuation = motivationElement.querySelector(".result-motivation-continuation");
            if (title && description && emphasis && continuation) {
                title.textContent = feedback.title;
                description.textContent = feedback.description;
                emphasis.textContent = feedback.emphasis;
                continuation.textContent = feedback.continuation;
            }
        }

        const evolutionButton = document.getElementById("btn-evolution-result");
        const isGlobalCampaign = selectedTheme === "all";
        evolutionButton?.classList.toggle("hidden", !isGlobalCampaign);
        evolutionButton?.setAttribute("aria-hidden", String(!isGlobalCampaign));
        if (!isGlobalCampaign) {
            document.getElementById("global-evolution-section")?.classList.add("hidden");
        }

        try {
            renderGlobalRanking(rankingResults);
        } catch (error) {
            console.warn("Rendu du classement indisponible.", error);
        }

        try {
            renderReview();
        } catch (error) {
            console.warn("Rendu de la revue indisponible.", error);
        }

        try {
            const resultSynced = await saveResult(resultRecord);
            if (!isCurrentQuizRun()) return;
            if ([10, 20, 30, 40, 50].includes(total) && typeof verifierProgression === "function") {
                if (!resultSynced) {
                    if (progressionStatus) progressionStatus.textContent = "Résultat en attente de validation serveur. La progression sera actualisée après synchronisation.";
                } else {
                    void verifierProgression(quizEngine.stats.points, total, account?.id)
                        .then(progression => {
                            if (isCurrentQuizRun() && progressionStatus) progressionStatus.textContent = progression.message;
                        })
                        .catch(error => {
                            console.warn("Lecture de la progression impossible.", error);
                            if (isCurrentQuizRun() && progressionStatus) progressionStatus.textContent = "Progression momentanément indisponible.";
                        });
                }
            }
            if (typeof loadPublicGlobalRanking === "function") {
                try {
                    await loadPublicGlobalRanking();
                } catch (error) {
                    console.warn("Actualisation du classement indisponible.", error);
                }
            }
            try {
                renderGlobalRanking(getResults());
            } catch (error) {
                console.warn("Actualisation du classement indisponible.", error);
            }
        } catch (error) {
            console.warn("Synchronisation distante du résultat indisponible.", error);
            if (!isCurrentQuizRun()) return;
            if (typeof loadPublicGlobalRanking === "function") {
                try {
                    await loadPublicGlobalRanking();
                } catch (rankingError) {
                    console.warn("Actualisation du classement indisponible.", rankingError);
                }
            }
            try {
                renderGlobalRanking(getResults());
            } catch (rankingError) {
                console.warn("Actualisation du classement indisponible.", rankingError);
            }
        }
    } catch (error) {
        if (finalizedQuizRunId === quizRunId) {
            finalizedQuizRunId = -1;
        }
        throw error;
    }
}

function renderReview() {
    const section = document.getElementById("review-section");
    const list = document.getElementById("review-list");
    if (!section || !list) return;
    list.innerHTML = "";
    section.classList.toggle("hidden", reviewItems.length === 0);

    reviewItems.forEach(item => {
        const article = document.createElement("article");
        const title = document.createElement("strong");
        const question = document.createElement("div");
        const answers = document.createElement("div");

        article.className = `review-item ${item.type}`;
        title.innerText = item.type === "wrong" ? "Réponse fausse" : "Question passée";
        question.innerText = item.question;
        answers.className = "review-answers";

        if (item.type === "wrong") {
            const selectedAnswer = document.createElement("div");
            const correction = document.createElement("div");
            selectedAnswer.className = "review-answer review-answer-selected";
            correction.className = "review-answer review-answer-correction";
            selectedAnswer.innerText = `Votre réponse : ${item.selected}`;
            correction.innerText = item.correct
                ? `Correction : ${item.correct}`
                : "La correction détaillée n’est pas transmise au navigateur.";
            answers.append(selectedAnswer, correction);
        } else {
            const correctAnswer = document.createElement("div");
            correctAnswer.className = "review-answer review-answer-correction";
            correctAnswer.innerText = item.correct
                ? `Réponse : ${item.correct}`
                : "Correction détaillée non disponible.";
            answers.appendChild(correctAnswer);
        }

        article.append(title, question, answers);
        list.appendChild(article);
    });
}

// =========================================================
// NOUVELLE MISSION
// =========================================================

if (typeof document !== "undefined") {
    startStartupProgress();
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initializeApp);
    } else {
        initializeApp();
    }
}

// =========================================================
// EXPORT DES FONCTIONS POUR LE SONAR
// =========================================================

export { startQuiz };

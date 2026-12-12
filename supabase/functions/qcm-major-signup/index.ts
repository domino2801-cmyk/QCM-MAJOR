
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const origins = new Set([
  "https://qcm-major.fr",
  "https://www.qcm-major.fr"
]);

const cors = (origin: string | null) => ({
  "Access-Control-Allow-Origin":
    origin && origins.has(origin) ? origin : "https://qcm-major.fr",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
});

const response = (
  body: Record<string, unknown>,
  status: number,
  origin: string | null
) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors(origin), "Content-Type": "application/json" }
});

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function validEmail(value: string): boolean {
  const parts = value.split("@");
  return value.length <= 254 &&
    parts.length === 2 &&
    parts[0].length > 0 &&
    parts[1].includes(".") &&
    !Array.from(value).some(char => char.charCodeAt(0) <= 32);
}

function passwordError(value: string): string | null {
  if (value.length < 12) return "Le code doit contenir au moins 12 caractères.";
  if (value.length > 128) return "Le code est trop long.";
  if (!/[A-Z]/.test(value)) return "Ajoutez au moins une majuscule.";
  if (!/[a-z]/.test(value)) return "Ajoutez au moins une minuscule.";
  if (!/[0-9]/.test(value)) return "Ajoutez au moins un chiffre.";
  if (!/[^A-Za-z0-9]/.test(value)) return "Ajoutez au moins un caractère spécial.";
  if (Array.from(value).some(char =>
    char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127
  )) return "Les espaces ne sont pas autorisés.";

  const lower = value.toLowerCase();

  if ([
    "123456789012", "1234567890", "azertyuiop12",
    "qwertyuiop12", "password123!", "motdepasse1!",
    "bienvenue123!", "admin123456!"
  ].includes(lower)) return "Ce code est trop prévisible.";

  for (let i = 3; i < value.length; i++) {
    if (
      value[i] === value[i - 1] &&
      value[i] === value[i - 2] &&
      value[i] === value[i - 3]
    ) return "Évitez les répétitions de caractères.";
  }

  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|erty|azerty)/i.test(value)) {
    return "Évitez les suites prévisibles.";
  }

  return null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors(origin) });
  }

  if (req.method !== "POST") {
    return response({ error: "Méthode non autorisée." }, 405, origin);
  }

  if (origin && !origins.has(origin)) {
    return response({ error: "Origine non autorisée." }, 403, origin);
  }

  let stage = "configuration";

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const resendKey = Deno.env.get("RESEND_API_KEY");

    if (!supabaseUrl || !serviceKey) {
      console.error("QCM signup configuration incomplete", {
        supabaseUrl: !!supabaseUrl,
        serviceKey: !!serviceKey,
        resendKey: !!resendKey
      });

      return response({
        error: "Configuration serveur incomplète.",
        code: "SIGNUP_CONFIGURATION_ERROR",
        stage
      }, 500, origin);
    }

    stage = "lecture_requete";

    let body: Record<string, unknown>;

    try {
      body = await req.json();
    } catch {
      return response({ error: "Requête invalide." }, 400, origin);
    }

    const email = String(body.email ?? "").trim().toLowerCase();
    const action = String(body.action ?? "signup").trim().toLowerCase();

    if (action === "signup" && !resendKey) {
      return response({
        error: "Configuration du service d’envoi e-mail incomplète.",
        code: "SIGNUP_CONFIGURATION_ERROR",
        stage
      }, 500, origin);
    }
    const password = String(body.password ?? "");
    const name = String(body.name ?? "").trim();
    const specialty = String(body.specialty ?? "").trim();
    const concours = String(body.concours ?? "BM4").trim().toUpperCase();
    const voie = body.voie == null || body.voie === ""
      ? null
      : String(body.voie).trim().toUpperCase();
    const annee = body.annee == null || body.annee === ""
      ? null
      : Number(body.annee);

    stage = "validation_donnees";

    if (!validEmail(email)) {
      return response({ error: "Adresse e-mail invalide." }, 400, origin);
    }

    if (action === "signup") {
      const invalidPassword = passwordError(password);
  
      if (invalidPassword) {
        return response({ error: invalidPassword }, 400, origin);
      }
  
      if (
        !name || name.length > 80 ||
        !specialty || specialty.length > 60
      ) {
        return response({
          error: "Les informations du profil sont incomplètes."
        }, 400, origin);
      }
  
      if (!["BM4", "ODS", "EMIA"].includes(concours)) {
        return response({ error: "Concours invalide." }, 400, origin);
      }
  
      if (
        concours === "BM4" &&
        (!Number.isInteger(annee) || annee! < 2000 || annee! > 2100)
      ) {
        return response({
          error: "Année de session BM4 invalide."
        }, 400, origin);
      }
  
      if (concours !== "BM4" && !voie) {
        return response({
          error: "La voie du concours est obligatoire."
        }, 400, origin);
      }
  
      } else if (action !== "resend_otp") {
      return response({ error: "Action non reconnue." }, 400, origin);
    }

    stage = "initialisation_supabase";

    const client = createClient(supabaseUrl, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });

    const ip = (req.headers.get("x-forwarded-for") ?? "unknown")
      .split(",")[0].trim();

    if (action === "resend_otp") {
      stage = "renvoi_otp_anti_abus";
      const emailHash = await sha256("email:" + email);
      const ipHash = await sha256("ip:" + ip);
      const consumeResendLimit = async (keyHash: string, limit: number) => {
        let result;
        for (let attempt = 0; attempt < 3; attempt++) {
          result = await client.rpc("qcm_major_consume_signup_limit", {
            p_key_hash: keyHash,
            p_limit: limit,
            p_window_seconds: 900
          });
          if (!result.error || result.error.code !== "PGRST303" || attempt === 2) return result;
          await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
        }
        return result!;
      };
      const [emailLimit, ipLimit] = await Promise.all([
        consumeResendLimit(emailHash, 3),
        consumeResendLimit(ipHash, 12)
      ]);
      if (emailLimit.error || ipLimit.error) {
        console.error("QCM OTP resend anti-abuse check failed", {
          emailCode: emailLimit.error?.code ?? null,
          ipCode: ipLimit.error?.code ?? null
        });
        return response({
          error: "Le contrôle anti-abus est momentanément indisponible. Réessayez plus tard.",
          code: "OTP_RESEND_RATE_LIMIT_ERROR"
        }, 503, origin);
      }
      if (emailLimit.data !== true || ipLimit.data !== true) {
        return response({
          error: "Trop de demandes de code. Réessayez dans 15 minutes.",
          code: "OTP_RESEND_RATE_LIMITED"
        }, 429, origin);
      }

      stage = "renvoi_otp";
      const resendResponse = await fetch(`${supabaseUrl}/auth/v1/resend`, {
        method: "POST",
        headers: {
          "apikey": serviceKey,
          "Authorization": "Bearer " + serviceKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ type: "signup", email })
      });
      if (!resendResponse.ok) {
        const detail = await resendResponse.text().catch(() => "");
        console.error("QCM OTP resend rejected", {
          status: resendResponse.status,
          detail: detail.slice(0, 250)
        });
        if (resendResponse.status === 429) {
          return response({
            error: "Le service e-mail impose un délai avant un nouvel envoi. Patientez quelques minutes.",
            code: "OTP_RESEND_PROVIDER_RATE_LIMITED"
          }, 429, origin);
        }
        return response({
          error: "Le renvoi du code n’a pas abouti. Vérifiez la configuration d’envoi e-mail ou contactez le support.",
          code: "OTP_RESEND_DELIVERY_ERROR"
        }, 502, origin);
      }
      return response({
        success: true,
        message: "Demande de renvoi traitée."
      }, 200, origin);
    }

    if (action !== "signup") {
      return response({ error: "Action non reconnue." }, 400, origin);
    }

    stage = "verification_anti_abus";

    const emailHash = await sha256("email:" + email);
    const ipHash = await sha256("ip:" + ip);

    // PostgREST peut renvoyer ponctuellement PGRST303 (validation JWT)
    // sur un nœud désynchronisé. On ne contourne jamais le contrôle :
    // on rejoue uniquement cet échec d'authentification transitoire.
    const consumeSignupLimit = async (keyHash: string, limit: number) => {
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        result = await client.rpc("qcm_major_consume_signup_limit", {
          p_key_hash: keyHash,
          p_limit: limit,
          p_window_seconds: 900
        });
        if (!result.error || result.error.code !== "PGRST303" || attempt === 2) {
          return result;
        }
        console.warn("QCM signup transient PostgREST JWT validation failure; retrying", {
          attempt: attempt + 1
        });
        await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
      }
      return result!;
    };

    const [emailLimit, ipLimit] = await Promise.all([
      consumeSignupLimit(emailHash, 3),
      consumeSignupLimit(ipHash, 12)
    ]);

    if (emailLimit.error || ipLimit.error) {
      console.error("QCM signup anti-abuse RPC failure", {
        emailCode: emailLimit.error?.code ?? null,
        ipCode: ipLimit.error?.code ?? null
      });

      return response({
        error: "Vérification anti-abus indisponible.",
        code: "SIGNUP_RATE_LIMIT_ERROR",
        stage
      }, 503, origin);
    }

    if (emailLimit.data !== true || ipLimit.data !== true) {
      return response({
        error: "Trop de tentatives. Réessayez dans 15 minutes."
      }, 429, origin);
    }

    stage = "verification_pseudo";

    // Vérification exacte, insensible à la casse, sur les deux colonnes historiques.
    const escapedPseudo = name.replace(/[\\%_"]/g, character => "\\" + character);
    const pseudoPattern = '"' + escapedPseudo + '"';
    const [currentPseudo, legacyPseudo] = await Promise.all([
      client.from("profiles").select("id").ilike("pseudo", pseudoPattern).limit(1),
      client.from("profiles").select("id").ilike("Pseudo", pseudoPattern).limit(1)
    ]);

    if (currentPseudo.error || legacyPseudo.error) {
      console.error("QCM signup pseudo lookup failed", {
        currentCode: currentPseudo.error?.code ?? null,
        legacyCode: legacyPseudo.error?.code ?? null
      });
      return response({
        error: "La vérification du pseudo est momentanément indisponible. Réessayez.",
        code: "PSEUDO_CHECK_UNAVAILABLE",
        stage
      }, 503, origin);
    }

    if ((currentPseudo.data?.length ?? 0) > 0 || (legacyPseudo.data?.length ?? 0) > 0) {
      return response({
        error: "Ce pseudo est déjà utilisé. Choisissez un autre pseudo.",
        code: "PSEUDO_ALREADY_EXISTS",
        stage
      }, 409, origin);
    }

    stage = "generation_otp";

    const { data, error } = await client.auth.admin.generateLink({
      type: "signup",
      email,
      password,
      options: {
        data: { name, pseudo: name, specialty, concours, voie, annee }
      }
    });

    if (error) {
      console.error("QCM signup OTP generation rejected", {
        code: error.code ?? null,
        status: error.status ?? null
      });

      const errorCode = String(error.code ?? "").toLowerCase();
      const errorMessage = String(error.message ?? "").toLowerCase();
      const isWeakPassword = errorCode === "weak_password" ||
        errorMessage.includes("weak password") ||
        errorMessage.includes("password is too weak");
      const isExistingAccount = /already|registered|exists/i.test(error.message);

      if (isWeakPassword) {
        return response({
          error: "Ce code de reconnaissance est refusé par Supabase car il est trop faible ou figure parmi des codes compromis. Choisissez un code unique, différent de vos autres mots de passe.",
          code: "SIGNUP_WEAK_PASSWORD"
        }, 400, origin);
      }

      const status = isExistingAccount ? 409 : 400;

      return response({
        error: status === 409
          ? "Un compte existe déjà pour cette adresse. Connectez-vous ou utilisez la récupération du code."
          : "Impossible de préparer la confirmation e-mail. Réessayez avec un autre code de reconnaissance si le problème persiste.",
        code: "SIGNUP_OTP_GENERATION_ERROR"
      }, status, origin);
    }


    // If OTP generation or delivery fails, remove the newly-created, still-unconfirmed
    // Auth identity. This prevents a failed first attempt from reserving the email.
    const rollbackUnconfirmedSignup = async () => {
      const createdUserId = data?.user?.id;
      if (!createdUserId) return false;
      const { error: deleteError } = await client.auth.admin.deleteUser(createdUserId, false);
      if (deleteError) {
        console.error("QCM signup rollback failed", {
          userId: createdUserId,
          code: deleteError.code ?? null
        });
        return false;
      }
      // Clear only the email-based rate-limit key after successful rollback.
      // Keep the IP-based limit in place to preserve abuse protection.
      const { error: rateLimitCleanupError } = await client
        .from("qcm_major_signup_rate_limits")
        .delete()
        .eq("key_hash", emailHash);
      if (rateLimitCleanupError) {
        console.error("QCM signup rollback rate-limit cleanup failed", {
          code: rateLimitCleanupError.code ?? null
        });
        return false;
      }
      return true;
    };

    const otp = data?.properties?.email_otp;

    if (!otp) {
      console.error("QCM signup OTP missing", {
        hasData: !!data,
        hasProperties: !!data?.properties
      });

      const rolledBack = await rollbackUnconfirmedSignup();
      return response({
        error: rolledBack
          ? "Le code OTP n'a pas pu être généré. Aucun compte incomplet n'a été conservé ; vous pouvez recommencer."
          : "Le code OTP n'a pas pu être généré et le nettoyage automatique doit être vérifié par le support.",
        code: rolledBack ? "SIGNUP_OTP_MISSING" : "SIGNUP_CLEANUP_REQUIRED",
        stage
      }, 502, origin);
    }

    stage = "envoi_resend";

    let mail: Response;

    try {
      mail = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + resendKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: "QCM-MAJOR <CONTACT@qcm-major.fr>",
          to: [email],
          subject: "Votre code de confirmation QCM-MAJOR",
          text:
            "Votre code de confirmation QCM-MAJOR est : " + otp +
            "\n\nCe code est personnel et à usage unique. " +
            "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message."
        })
      });
    } catch (mailError) {
      console.error("QCM signup Resend network failure", {
        error: mailError instanceof Error
          ? mailError.message.slice(0, 300)
          : "Erreur réseau inconnue"
      });

      const rolledBack = await rollbackUnconfirmedSignup();
      return response({
        error: rolledBack
          ? "Le service d'envoi e-mail est momentanément indisponible. Le compte incomplet a été annulé ; vous pouvez recommencer."
          : "L'envoi e-mail a échoué et le nettoyage du compte doit être vérifié par le support.",
        code: rolledBack ? "SIGNUP_RESEND_NETWORK_ERROR" : "SIGNUP_CLEANUP_REQUIRED",
        stage
      }, 502, origin);
    }

    if (!mail.ok) {
      const detail = await mail.text().catch(() => "");

      console.error("QCM signup Resend rejected", {
        status: mail.status,
        detail: detail.slice(0, 300)
      });

      const rolledBack = await rollbackUnconfirmedSignup();
      return response({
        error: rolledBack
          ? "L'envoi du code a échoué. Le compte incomplet a été annulé ; vous pouvez recommencer."
          : "L'envoi du code a échoué et le nettoyage du compte doit être vérifié par le support.",
        code: rolledBack ? "SIGNUP_RESEND_ERROR" : "SIGNUP_CLEANUP_REQUIRED",
        stage
      }, 502, origin);
    }

    console.info("QCM signup completed", {
      stage: "termine"
    });

    return response({
      success: true,
      email
    }, 200, origin);

  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : String(error);

    console.error("QCM signup unexpected failure", {
      stage,
      error: message.slice(0, 500)
    });

    return response({
      error: "Erreur interne lors de la création du compte.",
      code: "SIGNUP_INTERNAL_ERROR",
      stage
    }, 500, origin);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/qcm-major-signup/index.ts", import.meta.url), "utf8");

test("OTP resend button is present and wired to its handler", () => {
  assert.match(html, /id="otp-resend-btn"[^>]*>Renvoyer le code OTP/);
  assert.match(js, /function handleOtpResend\(\)/);
  assert.match(js, /getPendingSignup\(\)/);
  assert.match(js, /action: "resend_otp", email/);
  assert.match(js, /otp-resend-btn.*addEventListener\("click", handleOtpResend\)/);
});

test("OTP resend preserves candidate details and never requests the recognition code", () => {
  assert.match(js, /Vos informations candidat sont conservées/);
  assert.match(js, /setPendingSignup\(\{ name, email, specialty, concours, voie, annee \}\)/);
  const resendHandler = js.slice(js.indexOf("async function handleOtpResend"), js.indexOf('document.getElementById("otp-form")'));
  assert.doesNotMatch(resendHandler, /password|code de reconnaissance/i);
});

test("OTP resend has server-side anti-abuse limits for email and IP", () => {
  assert.match(edge, /action === "resend_otp"/);
  assert.match(edge, /consumeResendLimit\(emailHash, 3\)/);
  assert.match(edge, /consumeResendLimit\(ipHash, 12\)/);
  assert.match(edge, /p_window_seconds: 900/);
  assert.match(edge, /OTP_RESEND_RATE_LIMITED/);
  assert.match(edge, /auth\/v1\/resend/);
});

test("OTP resend reports provider and rate-limit errors clearly", () => {
  assert.match(js, /Trop de demandes de code/);
  assert.match(js, /Le renvoi du code est momentanément indisponible/);
  assert.match(edge, /OTP_RESEND_PROVIDER_RATE_LIMITED/);
  assert.match(edge, /OTP_RESEND_DELIVERY_ERROR/);
});

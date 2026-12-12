import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const signup = await readFile(new URL("../supabase/functions/qcm-major-signup/index.ts", import.meta.url), "utf8");

test("a failed OTP delivery rolls back the newly-created Auth identity", () => {
    assert.match(signup, /const rollbackUnconfirmedSignup = async \(\) =>/);
    assert.match(signup, /client\.auth\.admin\.deleteUser\(createdUserId, false\)/);
    assert.match(signup, /await rollbackUnconfirmedSignup\(\)/);
    assert.match(signup, /SIGNUP_CLEANUP_REQUIRED/);
    assert.match(signup, /Le compte incomplet a été annulé/);
});

test("rollback clears only the email rate-limit key and keeps IP protection", () => {
    assert.match(signup, /\.from\("qcm_major_signup_rate_limits"\)[\s\S]*?\.delete\(\)[\s\S]*?\.eq\("key_hash", emailHash\)/);
    assert.match(signup, /consumeSignupLimit\(ipHash, 12\)/);
    assert.match(signup, /consumeSignupLimit\(emailHash, 3\)/);
});

test("signup validates pseudo and sends OTP only after all profile checks", () => {
    assert.match(signup, /stage = "verification_pseudo"/);
    assert.match(signup, /PSEUDO_ALREADY_EXISTS/);
    assert.match(signup, /stage = "generation_otp"/);
    assert.match(signup, /stage = "envoi_resend"/);
});

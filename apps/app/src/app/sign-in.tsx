import { router } from "expo-router";
import { useState } from "react";
import { Body, Button, ErrorText, Field, Screen, Title } from "@/components/ui.tsx";
import { authClient } from "@/lib/auth.ts";
import { config } from "@/lib/config.ts";
import { telemetry } from "@/lib/telemetry.ts";

/** Back to where the person was; signing in is never a wall (docs/adr/0032-app-open-before-sign-in.md). */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

/**
 * Passwordless sign-in: email → one-time code → signed in (docs/adr/0004-auth-better-auth.md).
 * Opened only when someone chooses to sign in or does something that needs an account.
 */
export default function SignIn() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setBusy(true);
    setError(null);
    const { error: e } = await authClient.emailOtp.sendVerificationOtp({
      email: email.trim(),
      type: "sign-in",
    });
    setBusy(false);
    if (e) {
      setError(e.message ?? "Couldn't send the code.");
      return;
    }
    telemetry.capture("sign_in_code_requested", {});
    setStep("code");
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const { error: e } = await authClient.signIn.emailOtp({
      email: email.trim(),
      otp: code.trim(),
    });
    setBusy(false);
    if (e) {
      setError(e.message ?? "That code didn't work.");
      return;
    }
    telemetry.capture("signed_in", { method: "email_otp" });
    leave();
  }

  return (
    <Screen>
      <Title>Sign in to {config.appName}</Title>
      {step === "email" ? (
        <>
          <Body muted>We&apos;ll email you a 6-digit code. No password needed.</Body>
          <Field
            label="Email"
            testID="email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder="you@example.com"
            onSubmitEditing={() => void sendCode()}
          />
          <Button
            testID="send-code"
            label="Email me a code"
            loading={busy}
            disabled={!email.includes("@")}
            onPress={() => void sendCode()}
          />
        </>
      ) : (
        <>
          <Body muted>Enter the code we sent to {email}.</Body>
          <Field
            label="Code"
            testID="code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            onSubmitEditing={() => void verify()}
          />
          <Button
            testID="verify"
            label="Sign in"
            loading={busy}
            disabled={code.trim().length !== 6}
            onPress={() => void verify()}
          />
          <Button
            label="Use a different email"
            variant="secondary"
            onPress={() => {
              setStep("email");
            }}
          />
        </>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button testID="not-now" label="Not now" variant="secondary" onPress={leave} />
    </Screen>
  );
}

import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Platform, Pressable } from "react-native";
import { Body, Button, ErrorText, Field, Screen } from "@/components/ui.tsx";
import { authClient } from "@/lib/auth.ts";
import { canOpenDebugMenu } from "@/lib/debug-access.ts";
import { userMessage } from "@/lib/errors.ts";
import { config } from "@/lib/config.ts";
import { telemetry } from "@/lib/telemetry.ts";

function confirm(title: string, message: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      {
        text: "Cancel",
        style: "cancel",
        onPress: () => {
          resolve(false);
        },
      },
      {
        text: "Continue",
        style: "destructive",
        onPress: () => {
          resolve(true);
        },
      },
    ]);
  });
}

export default function Settings() {
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteStep, setDeleteStep] = useState<"idle" | "code">("idle");
  const [code, setCode] = useState("");
  const taps = useRef(0);
  const email = session?.user.email ?? "";

  async function signOut() {
    await authClient.signOut();
    telemetry.capture("signed_out", {});
    telemetry.reset();
    queryClient.clear();
  }

  // App-store requirement: deleting the account deletes the server data. Deletion needs a fresh
  // sign-in (Better Auth refuses sessions older than a day), so we confirm with an emailed code.
  async function startDelete() {
    const ok = await confirm(
      "Delete your account?",
      "This permanently deletes your account and data. We'll email you a code to confirm.",
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    const { error: e } = await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" });
    setBusy(false);
    if (e) {
      setError(userMessage(e));
      return;
    }
    setDeleteStep("code");
  }

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    const verified = await authClient.signIn.emailOtp({ email, otp: code.trim() });
    if (verified.error) {
      setBusy(false);
      setError(userMessage(verified.error));
      return;
    }
    const { error: e } = await authClient.deleteUser();
    setBusy(false);
    if (e) {
      setError(userMessage(e));
      return;
    }
    telemetry.capture("account_deleted", {});
    telemetry.reset();
    queryClient.clear();
  }

  // Hidden debug menu: tap the version 7 times (docs/DEBUGGING.md).
  function onVersionTap() {
    taps.current += 1;
    if (taps.current >= 7 && canOpenDebugMenu(session?.user)) {
      taps.current = 0;
      telemetry.capture("debug_menu_opened", {});
      router.push("/debug");
    }
  }

  return (
    <Screen>
      {session ? (
        <>
          <Body>Signed in as {email}</Body>
          <Button
            testID="sign-out"
            label="Sign out"
            variant="secondary"
            onPress={() => void signOut()}
          />
        </>
      ) : (
        <>
          <Body muted>You&apos;re not signed in.</Body>
          <Button
            testID="settings-sign-in"
            label="Sign in"
            onPress={() => {
              router.push("/sign-in");
            }}
          />
        </>
      )}
      {!session ? null : deleteStep === "idle" ? (
        <Button
          testID="delete-account"
          label="Delete account"
          variant="danger"
          loading={busy}
          onPress={() => void startDelete()}
        />
      ) : (
        <>
          <Body muted>Enter the code we sent to {email} to permanently delete your account.</Body>
          <Field
            label="Code"
            testID="delete-code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            maxLength={6}
          />
          <Button
            testID="confirm-delete"
            label="Delete my account"
            variant="danger"
            loading={busy}
            disabled={code.trim().length !== 6}
            onPress={() => void confirmDelete()}
          />
          <Button
            label="Cancel"
            variant="secondary"
            onPress={() => {
              setDeleteStep("idle");
            }}
          />
        </>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Pressable testID="version" onPress={onVersionTap}>
        <Body muted>
          {config.appName} {config.appVersion} ({config.gitSha.slice(0, 7)})
        </Body>
      </Pressable>
    </Screen>
  );
}

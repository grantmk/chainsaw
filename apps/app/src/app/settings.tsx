import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Platform, Pressable } from "react-native";
import { Body, Button, ErrorText, Screen } from "@/components/ui.tsx";
import { authClient } from "@/lib/auth.ts";
import { config } from "@/lib/config.ts";
import { userMessage } from "@/lib/errors.ts";
import { telemetry } from "@/lib/telemetry.ts";

function confirm(title: string, message: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "Delete", style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}

export default function Settings() {
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const taps = useRef(0);

  async function signOut() {
    await authClient.signOut();
    telemetry.capture("signed_out", {});
    telemetry.reset();
    queryClient.clear();
  }

  // Required by the App Store and Google Play: deleting the account deletes the server data.
  async function deleteAccount() {
    const ok = await confirm(
      "Delete your account?",
      "This permanently deletes your account and data. It can't be undone.",
    );
    if (!ok) return;
    setBusy(true);
    const { error: e } = await authClient.deleteUser();
    setBusy(false);
    if (e) return setError(userMessage(e));
    telemetry.capture("account_deleted", {});
    telemetry.reset();
    queryClient.clear();
  }

  // Hidden debug menu: tap the version 7 times. Always available outside production;
  // in production only for admins (docs/DEBUGGING.md).
  function onVersionTap() {
    taps.current += 1;
    const isAdmin = (session?.user as { role?: string } | undefined)?.role === "admin";
    if (taps.current >= 7 && (config.appEnv !== "production" || isAdmin)) {
      taps.current = 0;
      telemetry.capture("debug_menu_opened", {});
      router.push("/debug");
    }
  }

  return (
    <Screen>
      <Body>Signed in as {session?.user.email}</Body>
      <Button
        testID="sign-out"
        label="Sign out"
        variant="secondary"
        onPress={() => void signOut()}
      />
      <Button
        testID="delete-account"
        label="Delete account"
        variant="danger"
        loading={busy}
        onPress={() => void deleteAccount()}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Pressable testID="version" onPress={onVersionTap}>
        <Body muted>
          {config.appName} {config.appVersion} ({config.gitSha.slice(0, 7)})
        </Body>
      </Pressable>
    </Screen>
  );
}

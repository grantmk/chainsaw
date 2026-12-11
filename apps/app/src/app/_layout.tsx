import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth.ts";
import { canOpenDebugMenu } from "@/lib/debug-access.ts";
import { telemetry } from "@/lib/telemetry.ts";
import { useUpgradeStore } from "@/lib/upgrade.ts";

void SplashScreen.preventAutoHideAsync();
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });

export default function RootLayout() {
  const { data: session, isPending } = authClient.useSession();
  const upgradeRequired = useUpgradeStore((s) => s.required);
  const userId = session?.user.id;
  // Wait for the first session check only. Unmounting the stack on later refetches (sign-in,
  // sign-out, account deletion) would throw people back to the home screen.
  const [loaded, setLoaded] = useState(false);
  if (!isPending && !loaded) setLoaded(true);

  useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);

  // Tie analytics and errors to the signed-in user (docs/DEBUGGING.md).
  useEffect(() => {
    if (userId) telemetry.identify(userId);
  }, [userId]);

  if (!loaded) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={upgradeRequired}>
          <Stack.Screen name="update-required" />
        </Stack.Protected>
        {/* Open to everyone: people see the app before any sign-in (docs/adr/0032-app-open-before-sign-in.md). */}
        <Stack.Protected guard={!upgradeRequired}>
          <Stack.Screen name="index" />
          <Stack.Screen name="settings" options={{ headerShown: true, title: "Settings" }} />
          {/* Opened only when someone chooses to sign in or does something that needs an account;
              it goes back to where they were once they're signed in. */}
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        {/* Needs an account. Put a screen behind sign-in only if it is useless without one; most
            screens stay open and ask for sign-in at the action that needs it. The debug menu also
            needs a role, not just the hidden gesture: on web anyone could type /debug. */}
        <Stack.Protected
          guard={!upgradeRequired && Boolean(session) && canOpenDebugMenu(session?.user)}
        >
          <Stack.Screen name="debug" options={{ headerShown: true, title: "Debug" }} />
        </Stack.Protected>
      </Stack>
    </QueryClientProvider>
  );
}

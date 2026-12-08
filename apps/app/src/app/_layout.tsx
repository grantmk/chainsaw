import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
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

  useEffect(() => {
    if (!isPending) void SplashScreen.hideAsync();
  }, [isPending]);

  // Tie analytics and errors to the signed-in user (docs/DEBUGGING.md).
  useEffect(() => {
    if (userId) telemetry.identify(userId);
  }, [userId]);

  if (isPending) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={upgradeRequired}>
          <Stack.Screen name="update-required" />
        </Stack.Protected>
        <Stack.Protected guard={!upgradeRequired && !session}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Protected guard={!upgradeRequired && Boolean(session)}>
          <Stack.Screen name="index" />
          <Stack.Screen name="settings" options={{ headerShown: true, title: "Settings" }} />
        </Stack.Protected>
        {/* Guarded by role, not just the hidden gesture: on web anyone could type /debug. */}
        <Stack.Protected
          guard={!upgradeRequired && Boolean(session) && canOpenDebugMenu(session?.user)}
        >
          <Stack.Screen name="debug" options={{ headerShown: true, title: "Debug" }} />
        </Stack.Protected>
      </Stack>
    </QueryClientProvider>
  );
}

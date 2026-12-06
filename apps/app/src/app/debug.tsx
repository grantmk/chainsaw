import * as Clipboard from "expo-clipboard";
import { ScrollView } from "react-native";
import { Body, Button, Screen } from "@/components/ui.tsx";
import { authClient } from "@/lib/auth.ts";
import { config } from "@/lib/config.ts";
import { useDebugStore } from "@/lib/debug-store.ts";
import { telemetry } from "@/lib/telemetry.ts";

/** Everything support needs for a bug report, plus a way to test the error pipeline. */
export default function Debug() {
  const { data: session } = authClient.useSession();
  const requests = useDebugStore((s) => s.requests);

  const diagnostics = {
    app: config.appName,
    env: config.appEnv,
    version: config.appVersion,
    gitSha: config.gitSha,
    channel: config.channel,
    apiUrl: config.apiUrl,
    userId: session?.user.id ?? null,
    recentRequests: requests.slice(0, 10),
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {Object.entries(diagnostics)
          .filter(([k]) => k !== "recentRequests")
          .map(([k, v]) => (
            <Body key={k}>
              {k}: {typeof v === "string" ? v : JSON.stringify(v)}
            </Body>
          ))}
        <Body muted>Recent requests</Body>
        {requests.map((r) => (
          <Body key={r.requestId} muted>
            {r.method} {r.path} · {r.requestId}
          </Body>
        ))}
        <Button
          testID="copy-diagnostics"
          label="Copy diagnostics"
          onPress={() => void Clipboard.setStringAsync(JSON.stringify(diagnostics, null, 2))}
        />
        <Button
          label="Send test error"
          variant="secondary"
          onPress={() => {
            telemetry.captureException(new Error("Test error from the debug menu"), {
              source: "debug_menu",
            });
          }}
        />
      </ScrollView>
    </Screen>
  );
}

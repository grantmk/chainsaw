import { useEffect } from "react";
import { Body, Screen, Title } from "@/components/ui.tsx";
import { config } from "@/lib/config.ts";
import { telemetry } from "@/lib/telemetry.ts";

/** Shown when the API answers 426: this app version is no longer supported (docs/PUBLISHING.md). */
export default function UpdateRequired() {
  useEffect(() => {
    telemetry.capture("update_required_shown", { appVersion: config.appVersion });
  }, []);
  return (
    <Screen>
      <Title>Please update {config.appName}</Title>
      <Body>
        This version ({config.appVersion}) is no longer supported. Update to the latest version to
        keep going.
      </Body>
    </Screen>
  );
}

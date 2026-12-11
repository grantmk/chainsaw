import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Body, Button, ErrorText, Screen, Title } from "@/components/ui.tsx";
import { api } from "@/lib/api.ts";
import { authClient } from "@/lib/auth.ts";
import { userMessage } from "@/lib/errors.ts";

/** Open to everyone: the app is usable before any sign-in (docs/adr/0032-app-open-before-sign-in.md). */
export default function Home() {
  const { data: session } = authClient.useSession();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.me(), enabled: Boolean(session) });

  return (
    <Screen>
      <Title>{me.data ? `Hello, ${me.data.user.name || me.data.user.email}` : "Hello"}</Title>
      {me.error ? <ErrorText>{userMessage(me.error)}</ErrorText> : null}
      <Body muted>This is the starting screen. Your app&apos;s features go here.</Body>
      {session ? null : (
        <Button
          testID="open-sign-in"
          label="Sign in"
          onPress={() => {
            router.push("/sign-in");
          }}
        />
      )}
      <Button
        testID="open-settings"
        label="Settings"
        variant="secondary"
        onPress={() => {
          router.push("/settings");
        }}
      />
    </Screen>
  );
}

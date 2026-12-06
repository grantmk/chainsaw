import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Body, Button, ErrorText, Screen, Title } from "@/components/ui.tsx";
import { api } from "@/lib/api.ts";
import { userMessage } from "@/lib/errors.ts";

export default function Home() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.me() });

  return (
    <Screen>
      <Title>{me.data ? `Hello, ${me.data.user.name || me.data.user.email}` : "Hello"}</Title>
      {me.error ? <ErrorText>{userMessage(me.error)}</ErrorText> : null}
      <Body muted>This is the starting screen. Your app&apos;s features go here.</Body>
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

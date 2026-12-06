// Step 2: hand the thinking work to the person's coding agent (docs/adr/0028 "Hand-off").
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Play } from "lucide-react";
import { useState } from "react";
import type { AgentsResponse, IdeaResponse } from "../../shared/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useTerminals } from "../terminal/terminals.tsx";

export function IdeaStep() {
  const queryClient = useQueryClient();
  const { show } = useTerminals();
  const idea = useQuery({
    queryKey: ["idea"],
    queryFn: () => api<IdeaResponse>("GET", "/api/idea"),
    retry: false,
  });
  const agents = useQuery({
    queryKey: ["agents"],
    queryFn: () => api<AgentsResponse>("GET", "/api/agents"),
  });
  const [copied, setCopied] = useState(false);

  if (idea.error) {
    const message =
      idea.error instanceof ApiError ? idea.error.message : "Couldn't load the prompt.";
    return (
      <Alert>
        <AlertTitle>{message}</AlertTitle>
      </Alert>
    );
  }
  const prompt = idea.data?.prompt ?? "";
  const installed = agents.data?.installed ?? [];
  const chosen = agents.data?.chosen ?? null;

  const choose = async (id: string) => {
    queryClient.setQueryData(
      ["agents"],
      await api<AgentsResponse>("PUT", "/api/agents/chosen", { id }),
    );
  };
  const handOff = async () => {
    const { name } = await api<{ name: string }>("POST", "/api/agents/hand-off", {
      prompt,
      label: "Idea",
    });
    await show(name);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Shape the idea with your agent</CardTitle>
          <CardDescription>
            Your coding agent grills the idea with you, records the words you use in GLOSSARY.md,
            then writes the spec in docs/SPEC.md. This step is done when that file exists.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <pre
            className="whitespace-pre-wrap rounded-md bg-muted p-3 text-sm"
            data-testid="idea-prompt"
          >
            {prompt}
          </pre>
          {installed.length === 0 ? (
            <Alert>
              <AlertTitle>No coding agent found</AlertTitle>
              <AlertDescription>
                Install Claude Code, Codex, Cursor Agent or Gemini CLI, then reload this page. Or
                copy the prompt into whichever agent you use.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={chosen ?? undefined}
                onValueChange={(id) => {
                  void choose(id);
                }}
              >
                <SelectTrigger className="w-48" aria-label="Agent">
                  <SelectValue placeholder="Pick an agent" />
                </SelectTrigger>
                <SelectContent>
                  {installed.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button onClick={() => void handOff()} disabled={!prompt || !chosen}>
                <Play className="size-4" /> Hand to agent
              </Button>
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(prompt).then(() => {
                setCopied(true);
              });
            }}
          >
            <Copy className="size-4" /> {copied ? "Copied" : "Copy prompt"}
          </Button>
          <p className="text-xs text-muted-foreground">
            The command is typed into a new terminal below, but not started: read it, then press
            Enter.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

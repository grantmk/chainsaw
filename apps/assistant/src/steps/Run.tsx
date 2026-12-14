// The Run step: every part of the app as a card with buttons; chainsaw runs the work in the
// background and the card says what it's doing (docs/adr/0037).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  SEARCH_PART,
  type PartState,
  type PartStatus,
  type RunResponse,
} from "../../shared/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/api";

export const BUSY: PartState[] = ["starting", "stopping", "working"];

export function RunStep() {
  const { data } = useQuery({
    queryKey: ["run"],
    queryFn: () => api<RunResponse>("GET", "/api/run"),
    refetchInterval: (query) =>
      query.state.data?.parts.some((p) => BUSY.includes(p.state)) ? 1000 : 4000,
  });
  if (!data) return <p className="text-sm text-muted-foreground">Looking at this computer…</p>;
  return (
    <div className="space-y-4">
      {data.parts
        // The Search terms step shows its own part.
        .filter((part) => part.id !== SEARCH_PART)
        .map((part) => (
          <PartCard key={part.id} part={part} />
        ))}
    </div>
  );
}

function PartCard({ part }: { part: PartStatus }) {
  const queryClient = useQueryClient();
  const [showLog, setShowLog] = useState(false);
  const act = useMutation({
    mutationFn: (action: string) => api("POST", `/api/run/${part.id}/${action}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["run"] }),
  });
  const busy = BUSY.includes(part.state);
  // A failure or a finding opens the details by itself.
  const autoLog = part.state === "failed" || part.notice !== null;
  const refused = act.error instanceof ApiError ? act.error.message : null;

  return (
    <Card data-testid={`part-${part.id}`}>
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle>{part.title}</CardTitle>
          <StateBadge kind={part.kind} state={part.state} />
        </div>
        <CardDescription>{part.description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {part.unavailable && (
          <Alert>
            <AlertTitle>Not on this computer yet</AlertTitle>
            <AlertDescription>{part.unavailable}</AlertDescription>
          </Alert>
        )}
        {part.hint && (
          <p className="text-sm" data-testid="hint">
            {part.hint}
          </p>
        )}
        {busy && part.activity && (
          <p className="flex items-center gap-2 text-sm" data-testid="activity">
            <Loader2 className="size-4 animate-spin" /> {part.activity}…
          </p>
        )}
        {part.error && (
          <Alert variant="destructive">
            <AlertTitle>That didn't work</AlertTitle>
            <AlertDescription>{part.error}</AlertDescription>
          </Alert>
        )}
        {part.notice && (
          <Alert>
            <AlertTitle>{part.notice}</AlertTitle>
          </Alert>
        )}
        {refused && <p className="text-sm text-destructive">{refused}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {part.links.map((link) => (
            <Button key={link.url} asChild>
              <a href={link.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" /> {link.label}
              </a>
            </Button>
          ))}
          {part.actions.map((action) => (
            <Button
              key={action.id}
              variant={action.primary && part.links.length === 0 ? "default" : "outline"}
              disabled={act.isPending}
              onClick={() => {
                act.mutate(action.id);
              }}
            >
              {action.label}
            </Button>
          ))}
          {part.log.length > 0 && !autoLog && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setShowLog(!showLog);
              }}
            >
              {showLog ? "Hide details" : "Show details"}
            </Button>
          )}
        </div>
        {part.links.some((l) => l.note) && (
          <ul className="text-xs text-muted-foreground">
            {part.links
              .filter((l) => l.note)
              .map((l) => (
                <li key={l.url}>
                  {l.label}: {l.note}
                </li>
              ))}
          </ul>
        )}
        {(showLog || autoLog) && part.log.length > 0 && <Log lines={part.log} />}
      </CardContent>
    </Card>
  );
}

export function Log({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [lines]);
  return (
    <pre
      ref={ref}
      data-testid="log"
      className="max-h-64 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap"
    >
      {lines.join("\n")}
    </pre>
  );
}

const LABELS: Record<PartState, string> = {
  stopped: "Stopped",
  starting: "Starting",
  running: "Running",
  stopping: "Stopping",
  working: "Working",
  done: "Finished",
  failed: "Failed",
};

function StateBadge({ kind, state }: { kind: PartStatus["kind"]; state: PartState }) {
  if (state === "running" || state === "done") {
    return <Badge className="bg-success text-white">{LABELS[state]}</Badge>;
  }
  if (state === "failed") return <Badge variant="destructive">{LABELS[state]}</Badge>;
  if (state === "stopped" && kind === "task") return null;
  return <Badge variant={BUSY.includes(state) ? "secondary" : "outline"}>{LABELS[state]}</Badge>;
}

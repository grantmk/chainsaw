// The Provision step (docs/adr/0047): what will be set up in the owner's accounts, in words. Set up
// makes everything free; anything that costs money or changes the live domain waits here for
// the owner's approval of its exact terms. Steps waiting on the owner say exactly what to do.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { PlanEntry, PlanState, ProvisionStatus } from "../../shared/api.ts";
import { LinkButton } from "@/components/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/api";

const STATES: Record<
  PlanState,
  { label: string; variant: "default" | "secondary" | "outline" | "destructive" }
> = {
  done: { label: "Done", variant: "default" },
  todo: { label: "To do", variant: "secondary" },
  approval: { label: "Needs your OK", variant: "outline" },
  waiting: { label: "Waiting on you", variant: "outline" },
  blocked: { label: "Later", variant: "outline" },
  failed: { label: "Problem", variant: "destructive" },
};

export function ProvisionStep() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["provision"],
    queryFn: async () => {
      const next = await api<ProvisionStatus>("GET", "/api/provision");
      // A run just ended: the step list's status may have changed with it.
      if (queryClient.getQueryData<ProvisionStatus>(["provision"])?.running && !next.running) {
        await queryClient.invalidateQueries({ queryKey: ["steps"] });
      }
      return next;
    },
    // While it runs, show progress as it happens.
    refetchInterval: (query) => (query.state.data?.running ? 1000 : false),
  });
  const done = async (data: ProvisionStatus) => {
    queryClient.setQueryData(["provision"], data);
    await queryClient.invalidateQueries({ queryKey: ["steps"] });
  };
  const check = useMutation({
    mutationFn: () => api<ProvisionStatus>("POST", "/api/provision/check"),
    onSuccess: done,
  });
  const start = useMutation({
    mutationFn: (approved: string[]) =>
      api<ProvisionStatus>("POST", "/api/provision/start", { approved }),
    onSuccess: done,
  });

  if (status.error) {
    return (
      <p className="text-sm text-destructive">
        {status.error instanceof ApiError ? status.error.message : "Couldn't load the plan."}
      </p>
    );
  }
  if (!status.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  const s = status.data;
  const busy = s.running || check.isPending || start.isPending;
  const approvals = s.plan.filter((e) => e.state === "approval" && e.gate);
  const allDone = s.plan.length > 0 && s.plan.every((e) => e.state === "done");

  return (
    <div className="space-y-4">
      {/* First on the page: nothing that costs money happens until the owner says yes here. */}
      {!busy &&
        approvals.map((e) => (
          <Alert key={e.id} data-testid="provision-approval">
            <AlertTitle>{e.title}</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{e.gate?.ask}</p>
              <Button
                onClick={() => {
                  start.mutate(e.gate ? [e.gate.id] : []);
                }}
              >
                Yes, go ahead
              </Button>
            </AlertDescription>
          </Alert>
        ))}

      <Card>
        <CardHeader>
          <CardTitle>Set up your accounts</CardTitle>
          <CardDescription>
            Puts your domain on Cloudflare, makes a deploy key and a firewall, then your server and
            its name in DNS. Anything that costs money or changes your live domain waits for you to
            say yes here. Running it again is safe: it only makes what's missing.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() => {
                start.mutate([]);
              }}
            >
              {s.running && <Loader2 className="size-4 animate-spin" />}
              {s.running ? "Setting up…" : "Set up"}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                check.mutate();
              }}
            >
              {check.isPending && <Loader2 className="size-4 animate-spin" />}
              Check
            </Button>
          </div>
          {s.running && s.progress.length > 0 && (
            <ul
              className="space-y-1 text-sm text-muted-foreground"
              data-testid="provision-progress"
            >
              {s.progress.map((line, i) => (
                <li key={`${String(i)}:${line}`}>{line}</li>
              ))}
            </ul>
          )}
          {!s.running && s.changed.length > 0 && (
            <div className="text-sm" data-testid="provision-changed">
              <p className="font-medium">Just now:</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {s.changed.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {s.problem && (
            <Alert variant="destructive">
              <AlertTitle>Couldn't go on</AlertTitle>
              <AlertDescription>{s.problem}</AlertDescription>
            </Alert>
          )}
          {allDone && (
            <p className="text-sm font-medium">
              Everything here is set up. Your server is ready for the first release.
            </p>
          )}
        </CardContent>
      </Card>

      {s.plan.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Press Check to see what will be set up. Nothing changes until you press Set up.
        </p>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>The steps</CardTitle>
            {s.checkedAt && (
              <CardDescription>{`Checked ${new Date(s.checkedAt).toLocaleString()}.`}</CardDescription>
            )}
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {s.plan.map((e) => (
                <PlanRow key={e.id} entry={e} />
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PlanRow({ entry }: { entry: PlanEntry }) {
  const state = STATES[entry.state];
  return (
    <li className="flex flex-col gap-1" data-testid={`provision-${entry.id}`}>
      <div className="flex items-center gap-2">
        <span className="font-medium">{entry.title}</span>
        <Badge variant={state.variant}>{state.label}</Badge>
      </div>
      <p
        className={
          entry.state === "failed" ? "text-sm text-destructive" : "text-sm text-muted-foreground"
        }
      >
        {entry.detail}
      </p>
      {entry.link && (
        <div>
          <LinkButton href={entry.link}>Open Cloudflare</LinkButton>
        </div>
      )}
    </li>
  );
}

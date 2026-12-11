import { useState, type SyntheticEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ApiError } from "@chainsaw/api-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-muted-foreground text-sm font-normal">{label}</CardTitle>
      </CardHeader>
      <CardContent className="text-3xl font-semibold" data-testid={`stat-${label}`}>
        {value ?? "…"}
      </CardContent>
    </Card>
  );
}

export function Dashboard() {
  const stats = useQuery({ queryKey: ["admin-stats"], queryFn: () => api.admin.stats() });
  return (
    <div className="flex flex-col gap-6 p-4">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Users" value={stats.data?.users} />
        <Stat label="New this week" value={stats.data?.newUsers7d} />
        <Stat label="Banned" value={stats.data?.bannedUsers} />
        <Stat label="Failed emails this week" value={stats.data?.failedEmails7d} />
      </div>
      <Lookup />
      <p className="text-muted-foreground text-sm">
        Charts, funnels and session replays are in PostHog.
      </p>
    </div>
  );
}

/** Paste an error code from a user (ERR-3F9A1C2B) or a request ID from the logs. */
export function Lookup({ initial = "" }: { initial?: string }) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (value.trim()) void navigate(`/lookup/${encodeURIComponent(value.trim())}`);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Look up an error code or request ID</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex gap-2" onSubmit={onSubmit}>
          <Input
            placeholder="ERR-3F9A1C2B"
            value={value}
            data-testid="lookup-input"
            onChange={(e) => {
              setValue(e.target.value);
            }}
          />
          <Button type="submit" data-testid="lookup-submit">
            Look up
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function LookupResult({ id }: { id: string }) {
  const result = useQuery({
    queryKey: ["admin-request", id],
    queryFn: () => api.admin.request(id),
    retry: false,
  });
  return (
    <div className="flex flex-col gap-4 p-4">
      <Lookup initial={id} />
      {result.error ? (
        <p className="text-destructive">
          {result.error instanceof ApiError ? result.error.message : String(result.error)}
        </p>
      ) : null}
      {result.data ? (
        <Card>
          <CardHeader>
            <CardTitle>Records for {result.data.query}…</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm" data-testid="lookup-result">
            {result.data.audit.length + result.data.emails.length === 0 ? (
              <p>
                Nothing in the database. Search the API logs for this request ID: every log line
                carries it (docs/DEBUGGING.md).
              </p>
            ) : null}
            {result.data.emails.map((e) => (
              <div key={e.id}>
                {new Date(e.createdAt).toLocaleString()} · email to {e.to} ({e.template}):{" "}
                {e.status} {e.error ?? ""} · request {e.requestId}
              </div>
            ))}
            {result.data.audit.map((a) => (
              <div key={a.id}>
                {new Date(a.createdAt).toLocaleString()} · {a.actorEmail ?? "someone"} did{" "}
                {a.action} on {a.targetId ?? "-"} · request {a.requestId}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

// The Search terms step: connect Search Console once, press Get search terms, read what to write
// about (docs/adr/0038). chainsaw search-terms runs in the background on the Assistant's runner.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Idea, SearchTermsReport, Term } from "@chainsaw/cli/search-console/report";
import { IDEA_LABELS } from "@chainsaw/cli/search-console/report";
import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  SEARCH_DAYS,
  SEARCH_PART,
  type PartStatus,
  type RunResponse,
  type SearchConsoleStatus,
  type SearchDays,
} from "../../shared/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/api";
import { BUSY, Log } from "./Run.tsx";

const ENABLE_API = "https://console.cloud.google.com/apis/library/searchconsole.googleapis.com";
const CREATE_ACCOUNT = "https://console.cloud.google.com/iam-admin/serviceaccounts/create";

function LinkButton({ href, children }: { href: string; children: string }) {
  return (
    <Button asChild variant="outline">
      <a href={href} target="_blank" rel="noreferrer">
        <ExternalLink className="size-4" /> {children}
      </a>
    </Button>
  );
}

/** A file input behind a button. */
function FilePicker({
  label,
  accept,
  onFile,
  variant = "default",
  testId,
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
  variant?: "default" | "outline" | "link";
  testId: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        data-testid={testId}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />
      <Button variant={variant} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

function base64(bytes: ArrayBuffer): string {
  const all = new Uint8Array(bytes);
  let text = "";
  for (let i = 0; i < all.length; i += 0x8000) {
    text += String.fromCharCode(...all.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

export function SearchTermsStep() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["search-console"],
    queryFn: () => api<SearchConsoleStatus>("GET", "/api/search-console"),
  });
  const run = useQuery({
    queryKey: ["run"],
    queryFn: () => api<RunResponse>("GET", "/api/run"),
    refetchInterval: (query) =>
      query.state.data?.parts.some((p) => p.id === SEARCH_PART && BUSY.includes(p.state))
        ? 1000
        : 4000,
  });
  const part = run.data?.parts.find((p) => p.id === SEARCH_PART);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["search-console"] }),
      queryClient.invalidateQueries({ queryKey: ["run"] }),
      queryClient.invalidateQueries({ queryKey: ["steps"] }),
    ]);

  const check = useMutation({
    mutationFn: () => api<SearchConsoleStatus>("GET", "/api/search-console?check=1"),
    onSuccess: (data) => queryClient.setQueryData(["search-console"], data),
  });
  const saveKey = useMutation({
    mutationFn: async (file: File) =>
      api("PUT", "/api/search-console/key", { contents: await file.text() }),
    onSuccess: refresh,
  });
  const forget = useMutation({
    mutationFn: () => api("DELETE", "/api/search-console/key"),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: async (file: File) =>
      api("PUT", "/api/search-console/export", {
        name: file.name,
        base64: base64(await file.arrayBuffer()),
      }),
    onSettled: refresh,
  });

  // The report appears once a run finishes.
  // Whenever a run has finished (not busy, new output), read the report again. Watching for the
  // busy-to-idle change alone misses runs that start and end between two polls.
  const finished =
    part && !BUSY.includes(part.state) ? `${part.state}:${String(part.log.length)}` : null;
  useEffect(() => {
    if (!finished) return;
    void queryClient.invalidateQueries({ queryKey: ["search-console"] });
    void queryClient.invalidateQueries({ queryKey: ["steps"] });
  }, [finished, queryClient]);

  if (!status.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  const s = status.data;
  const error = (m: { error: unknown }) => (m.error instanceof ApiError ? m.error.message : null);

  return (
    <div className="space-y-4">
      <ConnectCard
        status={s}
        checking={check.isPending}
        onCheck={() => {
          check.mutate();
        }}
        onKey={(file) => {
          saveKey.mutate(file);
        }}
        keyError={error(saveKey)}
        onExport={(file) => {
          upload.mutate(file);
        }}
        exportError={error(upload)}
      />
      {part && (s.key !== null || part.log.length > 0) && (
        <GetCard
          part={part}
          hasKey={s.key !== null}
          onForget={() => {
            forget.mutate();
          }}
        />
      )}
      {s.report && <Report report={s.report} />}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
        });
      }}
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function ConnectCard(props: {
  status: SearchConsoleStatus;
  checking: boolean;
  onCheck: () => void;
  onKey: (file: File) => void;
  keyError: string | null;
  onExport: (file: File) => void;
  exportError: string | null;
}) {
  const { status } = props;
  const connected = status.key !== null && status.property !== null;
  return (
    <Card data-testid="connect">
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle>Connect Search Console</CardTitle>
          {connected && <Badge className="bg-success text-white">Connected</Badge>}
        </div>
        <CardDescription>
          {connected
            ? `Reading ${status.property ?? ""} as ${status.key?.email ?? ""}.`
            : "Google Search Console knows which searches show your website. Give chainsaw a read-only key once; it never leaves this computer."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!connected && (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">1. Make a read-only key in Google Cloud</h3>
              <p className="text-sm text-muted-foreground">
                Turn on the Search Console API, then create a service account (any name, no roles).
                Open it, go to Keys, press Add key, then Create new key, and choose JSON. Your
                browser downloads the key file.
              </p>
              <div className="flex flex-wrap gap-2">
                <LinkButton href={ENABLE_API}>Turn on the Search Console API</LinkButton>
                <LinkButton href={CREATE_ACCOUNT}>Create a service account</LinkButton>
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">2. Choose the key file</h3>
              <FilePicker
                label={status.key ? "Choose a different key file" : "Choose the key file"}
                accept=".json,application/json"
                onFile={props.onKey}
                testId="key-file"
                variant={status.key ? "outline" : "default"}
              />
              {props.keyError && (
                <p className="text-sm text-destructive" data-testid="key-error">
                  {props.keyError}
                </p>
              )}
            </section>
            {status.key && (
              <section className="space-y-2">
                <h3 className="text-sm font-medium">3. Let it read your site</h3>
                <p className="text-sm text-muted-foreground">
                  In Search Console's users page, check your website is the one picked at the top
                  left, then press Add user, paste this email and choose Restricted.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-muted px-2 py-1 text-sm" data-testid="key-email">
                    {status.key.email}
                  </code>
                  <CopyButton text={status.key.email} />
                  <LinkButton href={status.usersPage}>Open Search Console users</LinkButton>
                </div>
                <Button onClick={props.onCheck} disabled={props.checking}>
                  {props.checking && <Loader2 className="size-4 animate-spin" />}
                  Check the connection
                </Button>
              </section>
            )}
          </>
        )}
        {status.problem && (
          <Alert variant="destructive">
            <AlertTitle>Not connected yet</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{status.problem.message}</p>
              {status.problem.link && (
                <a
                  className="underline"
                  href={status.problem.link}
                  target="_blank"
                  rel="noreferrer"
                >
                  {status.problem.linkLabel ?? "Open it"}
                </a>
              )}
            </AlertDescription>
          </Alert>
        )}
        {!connected && (
          <section className="space-y-2 border-t pt-4">
            <p className="text-sm text-muted-foreground">
              No Google Cloud, or it won't let you make keys? In Search Console open Performance,
              press Export, choose Download CSV, then choose that file here.
            </p>
            <FilePicker
              label="Use a Search Console export"
              accept=".zip,.csv"
              onFile={props.onExport}
              testId="export-file"
              variant="outline"
            />
            {props.exportError && (
              <p className="text-sm text-destructive" data-testid="export-error">
                {props.exportError}
              </p>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  );
}

function GetCard({
  part,
  hasKey,
  onForget,
}: {
  part: PartStatus;
  hasKey: boolean;
  onForget: () => void;
}) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<SearchDays>(90);
  const [showLog, setShowLog] = useState(false);
  const act = useMutation({
    mutationFn: (action: string) => api("POST", `/api/run/${SEARCH_PART}/${action}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["run"] }),
  });
  const busy = BUSY.includes(part.state);
  const autoLog = part.state === "failed";
  return (
    <Card data-testid={`part-${SEARCH_PART}`}>
      <CardHeader>
        <CardTitle>Get search terms</CardTitle>
        <CardDescription>
          Google's numbers stop three days ago. The first weeks after launch show little.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {hasKey && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border" role="group" aria-label="How far back">
              {SEARCH_DAYS.map((d) => (
                <Button
                  key={d}
                  variant={d === days ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={d === days}
                  onClick={() => {
                    setDays(d);
                  }}
                >
                  {d} days
                </Button>
              ))}
            </div>
            <Button
              disabled={busy || act.isPending}
              onClick={() => {
                act.mutate(`d${String(days)}`);
              }}
            >
              Get search terms
            </Button>
            <Button variant="link" size="sm" onClick={onForget}>
              Forget the key
            </Button>
          </div>
        )}
        {busy && part.activity && (
          <p className="flex items-center gap-2 text-sm" data-testid="activity">
            <Loader2 className="size-4 animate-spin" /> {part.activity}…
          </p>
        )}
        {part.error && (
          <Alert variant="destructive">
            <AlertTitle>That didn't work</AlertTitle>
            <AlertDescription>
              {part.log
                .findLast((l) => l.startsWith("✖"))
                ?.slice(1)
                .trim() ?? part.error}
            </AlertDescription>
          </Alert>
        )}
        {part.notice && !busy && (
          <Alert>
            <AlertTitle>{part.notice}</AlertTitle>
          </Alert>
        )}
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
        {(showLog || autoLog) && part.log.length > 0 && <Log lines={part.log} />}
      </CardContent>
    </Card>
  );
}

const n = (value: number) => Math.round(value).toLocaleString();

function Report({ report }: { report: SearchTermsReport }) {
  const [brand, setBrand] = useState(false);
  const where =
    report.source === "api"
      ? `${report.window.start} to ${report.window.end}`
      : "the dates chosen in the export";
  return (
    <div className="space-y-4" data-testid="report">
      <Card>
        <CardHeader>
          <CardTitle>Write about these</CardTitle>
          <CardDescription>
            {n(report.totals.clicks)} clicks from {n(report.totals.impressions)} impressions,{" "}
            {where}.
            {report.ai &&
              ` In Google's AI features: ${n(report.ai.clicks)} clicks from ${n(report.ai.impressions)} impressions.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {report.ideas.length === 0 && (
            <p className="text-sm text-muted-foreground">Nothing to suggest yet.</p>
          )}
          {report.ideas.map((idea) => (
            <IdeaRow key={`${idea.kind}-${idea.lead}`} idea={idea} />
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Every search</CardTitle>
            {report.branded.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                aria-pressed={brand}
                onClick={() => {
                  setBrand(!brand);
                }}
              >
                {brand ? "Show the other searches" : "Show your brand's searches"}
              </Button>
            )}
          </div>
          <CardDescription>
            {brand
              ? report.brandMethod === "google"
                ? "Google marked these as searches for your brand."
                : "These contain your app's name."
              : "Searches for your brand are listed separately."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TermTable terms={brand ? report.branded : report.terms} />
        </CardContent>
      </Card>
      {report.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IdeaRow({ idea }: { idea: Idea }) {
  return (
    <div className="space-y-1 rounded-md border p-3" data-testid="idea">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{IDEA_LABELS[idea.kind]}</Badge>
        <span className="font-medium">{idea.lead}</span>
        <span className="text-xs text-muted-foreground">
          {n(idea.impressions)} impressions · {n(idea.clicks)} clicks · position{" "}
          {idea.position.toFixed(1)}
        </span>
      </div>
      <p className="text-sm">{idea.why}</p>
      {idea.terms.length > 1 && (
        <p className="text-xs text-muted-foreground">Also: {idea.terms.slice(1).join("; ")}</p>
      )}
      {idea.page && (
        <a className="text-xs underline" href={idea.page} target="_blank" rel="noreferrer">
          {idea.page}
        </a>
      )}
    </div>
  );
}

type Column = "query" | "clicks" | "impressions" | "ctr" | "position";
const COLUMNS: { id: Column; label: string }[] = [
  { id: "query", label: "Search" },
  { id: "clicks", label: "Clicks" },
  { id: "impressions", label: "Impressions" },
  { id: "ctr", label: "CTR" },
  { id: "position", label: "Position" },
];

function TermTable({ terms }: { terms: Term[] }) {
  const [sort, setSort] = useState<{ by: Column; up: boolean }>({ by: "clicks", up: false });
  const sorted = [...terms].sort((a, b) => {
    const x = a[sort.by];
    const y = b[sort.by];
    const order = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return sort.up ? order : -order;
  });
  if (!terms.length) return <p className="text-sm text-muted-foreground">No searches.</p>;
  return (
    <div className="max-h-[32rem] overflow-auto">
      <table className="w-full text-sm" data-testid="terms">
        <thead className="sticky top-0 bg-background">
          <tr className="border-b text-left">
            {COLUMNS.map((c) => (
              <th key={c.id} className={c.id === "query" ? "py-2" : "py-2 text-right"}>
                <button
                  className="font-medium hover:underline"
                  onClick={() => {
                    setSort({ by: c.id, up: sort.by === c.id ? !sort.up : c.id === "position" });
                  }}
                >
                  {c.label}
                  {sort.by === c.id ? (sort.up ? " ↑" : " ↓") : ""}
                </button>
              </th>
            ))}
            <th className="py-2 pl-4 text-left font-medium">Page</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((t) => (
            <tr key={t.query} className="border-b last:border-0">
              <td className="py-1.5">{t.query}</td>
              <td className="text-right tabular-nums">{n(t.clicks)}</td>
              <td className="text-right tabular-nums">{n(t.impressions)}</td>
              <td className="text-right tabular-nums">{(t.ctr * 100).toFixed(1)}%</td>
              <td className="text-right tabular-nums">{t.position.toFixed(1)}</td>
              <td className="max-w-64 truncate pl-4 text-xs text-muted-foreground">
                {t.topPage ?? ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The Keys step (docs/adr/0039): connect Infisical once, then paste each service's key. It goes
// straight to Infisical and is checked with one read-only call; this page never sees it again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import {
  INFISICAL_REGION_URLS,
  type KeyActionResponse,
  type KeyRow,
  type KeysStatus,
} from "../../shared/api.ts";
import { CopyButton, FilePicker, LinkButton } from "@/components/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api";

type Region = keyof typeof INFISICAL_REGION_URLS;

const errorOf = (m: { error: unknown; data?: KeyActionResponse | undefined }) =>
  m.data && !m.data.ok ? m.data.error : m.error instanceof ApiError ? m.error.message : null;

export function KeysStep() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["keys"],
    queryFn: () => api<KeysStatus>("GET", "/api/keys"),
  });
  const after = async (data: KeyActionResponse) => {
    if (data.ok) queryClient.setQueryData(["keys"], data.keys);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["steps"] }),
      queryClient.invalidateQueries({ queryKey: ["accounts"] }),
    ]);
  };
  const checkAll = useMutation({
    mutationFn: () => api<KeyActionResponse>("POST", "/api/keys/check"),
    onSuccess: after,
  });

  if (status.error) {
    return (
      <p className="text-sm text-destructive">
        {status.error instanceof ApiError ? status.error.message : "Couldn't load the keys."}
      </p>
    );
  }
  if (!status.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  const s = status.data;

  return (
    <div className="space-y-4">
      <InfisicalCard status={s} onChange={after} />
      {s.connection && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {s.missing.length === 0
                ? "Every key this app needs works."
                : `Still needed: ${s.missing.join(", ")}.`}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                checkAll.mutate();
              }}
              disabled={checkAll.isPending}
            >
              {checkAll.isPending && <Loader2 className="size-4 animate-spin" />}
              Check all keys
            </Button>
          </div>
          {errorOf(checkAll) && <p className="text-sm text-destructive">{errorOf(checkAll)}</p>}
          {s.keys.map((k) => (
            <KeyCard key={k.id} spec={k} onSaved={after} />
          ))}
        </>
      )}
    </div>
  );
}

function InfisicalCard({
  status,
  onChange,
}: {
  status: KeysStatus;
  onChange: (data: KeyActionResponse) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [region, setRegion] = useState<Region>("us");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const connect = useMutation({
    mutationFn: () =>
      api<KeyActionResponse>("PUT", "/api/keys/infisical", { region, clientId, clientSecret }),
    onSuccess: async (data) => {
      if (data.ok) setClientSecret("");
      await onChange(data);
    },
  });
  const reuse = useMutation({
    mutationFn: () => api<KeyActionResponse>("PUT", "/api/keys/infisical", { reuse: true }),
    onSuccess: onChange,
  });
  const forget = useMutation({
    mutationFn: () => api("DELETE", "/api/keys/infisical"),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const { connection } = status;
  const home = connection?.domain ?? INFISICAL_REGION_URLS[region];

  return (
    <Card data-testid="infisical">
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle>Infisical</CardTitle>
          {connection && <Badge className="bg-success text-white">Connected</Badge>}
        </div>
        <CardDescription>
          {connection
            ? `Keys are saved in Infisical at ${connection.domain}: the GitHub key in this app's own project, the rest once in "chainsaw shared keys", which every app on this computer uses. ${
                connection.storedIn === "file"
                  ? "This computer has no keychain, so the sign-in is kept in a file only you can read."
                  : "The sign-in is kept in this computer's keychain, for all your apps."
              }`
            : "Infisical keeps your keys safe, so the agent can use them without ever showing them. chainsaw signs in to it with an identity you make once."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {status.problem && (
          <Alert variant="destructive">
            <AlertTitle>Can't read Infisical right now</AlertTitle>
            <AlertDescription>{status.problem}</AlertDescription>
          </Alert>
        )}
        {connection ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton href={home}>Open Infisical</LinkButton>
            <Button
              variant="ghost"
              onClick={() => {
                forget.mutate();
              }}
            >
              Forget on this computer
            </Button>
            <p className="basis-full text-xs text-muted-foreground">
              Forgetting signs out every app on this computer. The keys stay in Infisical.
            </p>
          </div>
        ) : (
          <>
            {status.savedSignIn && (
              <section className="space-y-2 rounded-md border p-4" data-testid="infisical-reuse">
                <h3 className="text-sm font-medium">This computer is already signed in</h3>
                <p className="text-sm text-muted-foreground">
                  {`Another app on this computer connected to Infisical at ${status.savedSignIn.domain}. Connect this one with the same sign-in: the keys you saved there come with it, and only this app's GitHub key is asked for again.`}
                </p>
                <Button
                  onClick={() => {
                    reuse.mutate();
                  }}
                  disabled={reuse.isPending}
                >
                  {reuse.isPending && <Loader2 className="size-4 animate-spin" />}
                  Connect this app
                </Button>
                {errorOf(reuse) && <p className="text-sm text-destructive">{errorOf(reuse)}</p>}
                <p className="pt-2 text-sm text-muted-foreground">
                  Or use a different Infisical identity:
                </p>
              </section>
            )}
            <section className="space-y-2">
              <h3 className="text-sm font-medium">1. Sign up, or sign in</h3>
              <p className="text-sm text-muted-foreground">
                Choose where Infisical keeps your data. Pick EU if your company is in Europe.
              </p>
              <div className="flex flex-wrap items-center gap-2" role="radiogroup">
                {(["us", "eu"] as const).map((r) => (
                  <Button
                    key={r}
                    role="radio"
                    aria-checked={region === r}
                    variant={region === r ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setRegion(r);
                    }}
                  >
                    {r === "us" ? "United States" : "Europe"}
                  </Button>
                ))}
                <LinkButton href={INFISICAL_REGION_URLS[region]}>Open Infisical</LinkButton>
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">2. Make an identity for chainsaw</h3>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                <li>
                  Open Organization → Access Control → Identities, press Create Identity, name it
                  chainsaw, and give it the Admin role.
                </li>
                <li>
                  Open it, find Universal Auth, and press Add Client Secret. Copy the Client ID and
                  the Client Secret: the secret is shown only once.
                </li>
              </ol>
            </section>
            <section className="space-y-3">
              <h3 className="text-sm font-medium">3. Paste them here</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="infisical-client-id">Client ID</Label>
                  <Input
                    id="infisical-client-id"
                    autoComplete="off"
                    value={clientId}
                    onChange={(e) => {
                      setClientId(e.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="infisical-client-secret">Client Secret</Label>
                  <Input
                    id="infisical-client-secret"
                    type="password"
                    autoComplete="off"
                    value={clientSecret}
                    onChange={(e) => {
                      setClientSecret(e.target.value);
                    }}
                  />
                </div>
              </div>
              <Button
                onClick={() => {
                  connect.mutate();
                }}
                disabled={connect.isPending || !clientId.trim() || !clientSecret.trim()}
              >
                {connect.isPending && <Loader2 className="size-4 animate-spin" />}
                Connect
              </Button>
              {errorOf(connect) && (
                <p className="text-sm text-destructive" data-testid="infisical-error">
                  {errorOf(connect)}
                </p>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function KeyCard({
  spec,
  onSaved,
}: {
  spec: KeyRow;
  onSaved: (data: KeyActionResponse) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api<KeyActionResponse>("PUT", `/api/keys/${spec.id}`, { values }),
    onSuccess: async (data) => {
      if (data.ok) {
        setValues({});
        setFiles({});
      }
      await onSaved(data);
    },
  });
  const stored = spec.fields.every((f) => f.stored);
  const complete = spec.fields.every((f) => (values[f.name] ?? "").trim() !== "");
  const set = (name: string, value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
  };

  return (
    <Card data-testid={`key-${spec.id}`}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle className="text-base">{spec.service}</CardTitle>
          <KeyBadge spec={spec} />
        </div>
        {spec.group && <CardDescription>{spec.group}: one of these is enough.</CardDescription>}
        {spec.result && (
          <p
            className={
              spec.result.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"
            }
            data-testid={`key-${spec.id}-detail`}
          >
            {spec.result.detail}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {spec.howTo.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={spec.link}>{`Open ${spec.service}`}</LinkButton>
          {spec.copy && <CopyButton text={spec.copy.text} label={spec.copy.label} />}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {spec.fields.map((f) => {
            const id = `${spec.id}-${f.name}`;
            const placeholder = f.stored ? "Saved. Paste to replace it." : "";
            return (
              <div key={f.name} className="space-y-1">
                <Label htmlFor={id}>{f.label}</Label>
                {f.file ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <FilePicker
                      label={
                        files[f.name] ? "Choose a different file" : `Choose the ${f.file} file`
                      }
                      accept={f.file}
                      variant="outline"
                      testId={id}
                      onFile={(file) => {
                        void file.text().then((text) => {
                          set(f.name, text);
                          setFiles((v) => ({ ...v, [f.name]: file.name }));
                        });
                      }}
                    />
                    <span className="text-xs text-muted-foreground">
                      {files[f.name] ?? (f.stored ? "Saved." : "")}
                    </span>
                  </div>
                ) : (
                  <Input
                    id={id}
                    type={f.secret ? "password" : "text"}
                    autoComplete="off"
                    placeholder={placeholder}
                    value={values[f.name] ?? ""}
                    onChange={(e) => {
                      set(f.name, e.target.value);
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
        <Button
          onClick={() => {
            save.mutate();
          }}
          disabled={save.isPending || !complete}
        >
          {save.isPending && <Loader2 className="size-4 animate-spin" />}
          {stored ? "Replace and check" : "Save and check"}
        </Button>
        {errorOf(save) && <p className="text-sm text-destructive">{errorOf(save)}</p>}
      </CardContent>
    </Card>
  );
}

function KeyBadge({ spec }: { spec: KeyRow }) {
  if (spec.result?.ok) {
    return (
      <Badge className="bg-success text-white">
        <CheckCircle2 className="size-3" /> Works
      </Badge>
    );
  }
  if (spec.result) {
    return (
      <Badge variant="destructive">
        <XCircle className="size-3" /> Doesn't work
      </Badge>
    );
  }
  if (spec.fields.some((f) => f.stored))
    return <Badge variant="secondary">Saved, not checked</Badge>;
  return <Badge variant="outline">Not saved</Badge>;
}

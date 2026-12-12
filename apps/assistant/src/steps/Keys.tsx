// The Keys step (docs/adr/0039, 0042): make this computer's key once, then paste each service's key.
// It's saved encrypted in the app's file in the computer's key store (0043) and checked with one read-only call; this page
// never sees it again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import {
  type CreateLockResponse,
  type KeyActionResponse,
  type KeyRow,
  type KeysStatus,
  type MoveStoreResponse,
} from "../../shared/api.ts";
import { CopyButton, FilePicker, LinkButton } from "@/components/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api";

const errorOf = (m: {
  error: unknown;
  data?: { ok: true } | { ok: false; error: string } | undefined;
}) => (m.data && !m.data.ok ? m.data.error : m.error instanceof ApiError ? m.error.message : null);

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
      <LockCard status={s} onChange={after} />
      {s.lock.recipient !== null && s.lock.recoveryConfirmed && (
        <StoreCard status={s} onChange={after} />
      )}
      {s.lock.recipient !== null && s.lock.recoveryConfirmed && !s.problem && (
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

function LockCard({
  status,
  onChange,
}: {
  status: KeysStatus;
  onChange: (data: KeyActionResponse) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [recovery, setRecovery] = useState<string | null>(null);
  const [restoreWith, setRestoreWith] = useState("");
  const shown = async (data: CreateLockResponse) => {
    if (data.ok) {
      setRecovery(data.recoveryKey);
      queryClient.setQueryData(["keys"], data.keys);
    }
    await queryClient.invalidateQueries({ queryKey: ["steps"] });
  };
  const create = useMutation({
    mutationFn: () => api<CreateLockResponse>("POST", "/api/keys/lock"),
    onSuccess: shown,
  });
  const reveal = useMutation({
    mutationFn: () => api<CreateLockResponse>("POST", "/api/keys/lock/reveal"),
    onSuccess: shown,
  });
  const confirm = useMutation({
    mutationFn: () => api<KeyActionResponse>("PUT", "/api/keys/lock/recovery-saved"),
    onSuccess: async (data) => {
      if (data.ok) setRecovery(null);
      await onChange(data);
    },
  });
  const restore = useMutation({
    mutationFn: () => api<KeyActionResponse>("PUT", "/api/keys/lock", { recoveryKey: restoreWith }),
    onSuccess: async (data) => {
      if (data.ok) setRestoreWith("");
      await onChange(data);
    },
  });
  const { lock } = status;
  const ready = lock.recipient !== null && lock.recoveryConfirmed;

  const restoreForm = (
    <section className="space-y-2" data-testid="lock-restore">
      <h3 className="text-sm font-medium">Already have a recovery key?</h3>
      <p className="text-sm text-muted-foreground">
        On a new computer, or after a reinstall: paste the recovery key you saved, and this computer
        can open your apps' keys again. If they're in a synced folder, choose that folder below
        afterwards.
      </p>
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Recovery key"
          type="password"
          autoComplete="off"
          className="max-w-md"
          placeholder="AGE-SECRET-KEY-1…"
          value={restoreWith}
          onChange={(e) => {
            setRestoreWith(e.target.value);
          }}
        />
        <Button
          variant="outline"
          onClick={() => {
            restore.mutate();
          }}
          disabled={restore.isPending || !restoreWith.trim()}
        >
          {restore.isPending && <Loader2 className="size-4 animate-spin" />}
          Restore
        </Button>
      </div>
      {errorOf(restore) && <p className="text-sm text-destructive">{errorOf(restore)}</p>}
    </section>
  );

  return (
    <Card data-testid="lock">
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle>This computer's key</CardTitle>
          {ready && <Badge className="bg-success text-white">Ready</Badge>}
        </div>
        <CardDescription>
          {ready
            ? `This app's keys are saved in one encrypted file, which only this computer's key opens. ${
                lock.storedIn === "file"
                  ? "This computer has no keychain, so the key is kept in a file only you can read."
                  : "The key is kept in this computer's keychain and opens every app's file here; each app's keys stay in their own file."
              }`
            : "Your keys are saved encrypted, in one place on this computer with a file for each app. One key on this computer opens them, and nobody else, no company included, can read them."}
        </CardDescription>
      </CardHeader>
      <CardContent className={ready && !status.problem ? "hidden" : "space-y-5"}>
        {status.problem && (
          <Alert variant="destructive">
            <AlertTitle>Can't open this app's keys</AlertTitle>
            <AlertDescription>{status.problem}</AlertDescription>
          </Alert>
        )}
        {lock.recipient === null && (
          <>
            <section className="space-y-2">
              <Button
                onClick={() => {
                  create.mutate();
                }}
                disabled={create.isPending}
              >
                {create.isPending && <Loader2 className="size-4 animate-spin" />}
                Make this computer's key
              </Button>
              {errorOf(create) && <p className="text-sm text-destructive">{errorOf(create)}</p>}
            </section>
            {restoreForm}
          </>
        )}
        {lock.recipient !== null && !lock.recoveryConfirmed && (
          <section className="space-y-3" data-testid="lock-recovery">
            <h3 className="text-sm font-medium">Save your recovery key</h3>
            <p className="text-sm text-muted-foreground">
              It's the only way to open your keys if this computer is lost, and to open them on
              another computer. Put it in your password manager, or print it. Anyone who has it can
              read your keys, so don't paste it anywhere else.
            </p>
            {recovery ? (
              <div className="flex flex-wrap items-center gap-2">
                <code
                  className="rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all"
                  data-testid="recovery-key"
                >
                  {recovery}
                </code>
                <CopyButton text={recovery} label="Copy" />
              </div>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  reveal.mutate();
                }}
                disabled={reveal.isPending}
              >
                Show the recovery key
              </Button>
            )}
            <Button
              onClick={() => {
                confirm.mutate();
              }}
              disabled={confirm.isPending || !recovery}
            >
              I've saved it somewhere safe
            </Button>
            {errorOf(confirm) && <p className="text-sm text-destructive">{errorOf(confirm)}</p>}
          </section>
        )}
        {(status.problem ?? null) !== null && lock.recipient !== null && restoreForm}
      </CardContent>
    </Card>
  );
}
function StoreCard({
  status,
  onChange,
}: {
  status: KeysStatus;
  onChange: (data: KeyActionResponse) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [path, setPath] = useState("");
  const [setAside, setSetAside] = useState<string[]>([]);
  const move = useMutation({
    mutationFn: (target: string | null) =>
      api<MoveStoreResponse>("PUT", "/api/keys/store", { target }),
    onSuccess: (data) => {
      if (data.ok) {
        setPath("");
        setSetAside(data.setAside);
        queryClient.setQueryData(["keys"], data.keys);
      }
    },
  });
  const resolve = useMutation({
    mutationFn: (choice: { name: string; keep: "this" | "other" }) =>
      api<KeyActionResponse>("PUT", "/api/keys/conflict", choice),
    onSuccess: onChange,
  });
  const { store } = status;

  return (
    <Card data-testid="key-store">
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle className="text-base">Where your keys are kept</CardTitle>
          {store.synced && <Badge className="bg-success text-white">Backed up</Badge>}
        </div>
        <CardDescription>
          {`Every app on this computer keeps its keys in its own file in one folder: ${store.dir}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {store.conflicts.map((name) => (
          <Alert key={name} variant="destructive" data-testid="key-conflict">
            <AlertTitle>Two versions of this app's keys</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{`Your sync service saved another computer's version beside this one: ${name}. Pick which to keep; the other is deleted.`}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    resolve.mutate({ name, keep: "this" });
                  }}
                >
                  Keep this one
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    resolve.mutate({ name, keep: "other" });
                  }}
                >
                  Keep the other
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ))}
        {errorOf(resolve) && <p className="text-sm text-destructive">{errorOf(resolve)}</p>}
        {setAside.length > 0 && (
          <Alert>
            <AlertTitle>Some keys were already there</AlertTitle>
            <AlertDescription>
              {`The synced folder already had keys for ${setAside.join(", ")}, saved by another computer, so those are used now. This computer's copies are still in its own ~/.chainsaw/keys folder.`}
            </AlertDescription>
          </Alert>
        )}
        {!store.synced && (
          <Alert data-testid="key-store-unsynced">
            <AlertTitle>Only on this computer</AlertTitle>
            <AlertDescription>
              If this computer is lost, these keys go with it: the recovery key opens them but
              doesn't bring them back. Keep them in a folder your sync service backs up. It only
              ever sees them encrypted.
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {store.syncFolders.map((folder) => (
            <Button
              key={folder.path}
              variant="outline"
              title={folder.path}
              disabled={move.isPending || store.dir.startsWith(folder.path)}
              onClick={() => {
                move.mutate(folder.path);
              }}
            >
              {`Keep them in ${folder.name}`}
            </Button>
          ))}
          {store.synced && (
            <Button
              variant="ghost"
              disabled={move.isPending}
              onClick={() => {
                move.mutate(null);
              }}
            >
              Move them back to this computer
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="Another synced folder"
            className="max-w-md"
            placeholder={
              store.syncFolders.length
                ? "Or paste another folder's path"
                : "Paste the path of a folder your sync service backs up"
            }
            value={path}
            onChange={(e) => {
              setPath(e.target.value);
            }}
          />
          <Button
            variant="outline"
            disabled={move.isPending || !path.trim()}
            onClick={() => {
              move.mutate(path.trim());
            }}
          >
            {move.isPending && <Loader2 className="size-4 animate-spin" />}
            Use this folder
          </Button>
        </div>
        {errorOf(move) && <p className="text-sm text-destructive">{errorOf(move)}</p>}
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

// Step 1: the app's details, written to chainsaw.config.ts on Save & continue (docs/adr/0027).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Lock, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  appConfigSchema,
  deriveIdentity,
  DESCRIPTION_MAX,
  DESTINATIONS,
  identityInputsOf,
  placeholders,
  STORE_DESTINATIONS,
  STORE_NAME_MAX,
  type AppConfig,
  type DerivedIdentity,
  type Destination,
} from "@chainsaw/config/app";
import type {
  ConfigResponse,
  Details as DetailsValues,
  DomainCheck,
  SaveResponse,
} from "../../shared/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

export const DESTINATION_LABELS: Record<Destination, { title: string; hint: string }> = {
  ios: { title: "iOS App Store", hint: "iPhone and iPad" },
  android: { title: "Google Play", hint: "Android phones and tablets" },
  macAppStore: { title: "Mac App Store", hint: "Sandboxed, reviewed by Apple" },
  macDirect: { title: "Mac download", hint: "Signed and notarized, from your website" },
  microsoftStore: { title: "Microsoft Store", hint: "Windows 10 and 11" },
  windowsDirect: { title: "Windows download", hint: "Signed installer, from your website" },
  web: { title: "Web app", hint: `In the browser, at app.<your domain>` },
};

const DOMAIN_KEYS = ["app", "api", "admin", "downloads", "media", "updates"] as const;
const DERIVED_KEYS = [
  "slug",
  "scheme",
  "bundleId",
  "androidPackage",
  "windowsIdentity",
  "emailFrom",
  ...DOMAIN_KEYS.map((k) => `domains.${k}` as const),
] as const;
type DerivedKey = (typeof DERIVED_KEYS)[number];

const DERIVED_LABELS: Record<DerivedKey, { label: string; hint?: string; permanent?: boolean }> = {
  slug: { label: "Slug", hint: "Names servers, buckets and databases" },
  scheme: { label: "Link scheme", hint: "Opens the app from links (scheme://)" },
  bundleId: { label: "Apple bundle ID", permanent: true },
  androidPackage: { label: "Android package", permanent: true },
  windowsIdentity: { label: "Windows identity", hint: "Partner Center may assign its own" },
  emailFrom: { label: "Email sender" },
  "domains.app": { label: "Web app" },
  "domains.api": { label: "API" },
  "domains.admin": { label: "Admin" },
  "domains.downloads": { label: "Downloads" },
  "domains.media": { label: "Media" },
  "domains.updates": { label: "Updates" },
};

interface Form {
  name: string;
  description: string;
  destinations: Destination[];
  org: string;
  domain: string;
  /** Derived values the person typed over; everything else follows the inputs. */
  overrides: Partial<Record<DerivedKey, string>>;
}

function flatten(identity: DerivedIdentity): Record<DerivedKey, string> {
  const { domains, ...rest } = identity;
  const flat: Record<string, string> = {
    slug: rest.slug,
    scheme: rest.scheme,
    bundleId: rest.bundleId,
    androidPackage: rest.androidPackage,
    windowsIdentity: rest.windowsIdentity,
    emailFrom: rest.emailFrom,
  };
  for (const key of DOMAIN_KEYS) flat[`domains.${key}`] = domains[key];
  return flat;
}

function formFrom(config: AppConfig): Form {
  const inputs = identityInputsOf(config);
  const derived = flatten(deriveIdentity(inputs));
  const saved = flatten(config);
  const overrides: Form["overrides"] = {};
  for (const key of DERIVED_KEYS) if (saved[key] !== derived[key]) overrides[key] = saved[key];
  return {
    name: config.name,
    description: config.description,
    destinations: [...config.destinations],
    org: inputs.org,
    domain: inputs.domain,
    overrides,
  };
}

function valuesOf(form: Form): Record<DerivedKey, string> {
  const derived = flatten(deriveIdentity(form));
  return { ...derived, ...form.overrides };
}

function detailsOf(form: Form): DetailsValues {
  const v = valuesOf(form);
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    destinations: DESTINATIONS.filter((d) => form.destinations.includes(d)),
    slug: v.slug,
    scheme: v.scheme,
    bundleId: v.bundleId,
    androidPackage: v.androidPackage,
    windowsIdentity: v.windowsIdentity,
    emailFrom: v.emailFrom,
    domains: {
      site: form.domain.trim().toLowerCase(),
      app: v["domains.app"],
      api: v["domains.api"],
      admin: v["domains.admin"],
      downloads: v["domains.downloads"],
      media: v["domains.media"],
      updates: v["domains.updates"],
    },
  };
}

const ORG = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*)+$/;

export function DetailsStep({ onSaved }: { onSaved: () => void }) {
  const { data, refetch } = useQuery({
    queryKey: ["config"],
    queryFn: () => api<ConfigResponse>("GET", "/api/config"),
    refetchOnWindowFocus: false,
  });
  if (!data) return <p className="text-muted-foreground">Reading chainsaw.config.ts…</p>;
  if (!data.ok) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{data.error}</AlertTitle>
        <AlertDescription>
          <ul className="list-disc pl-4">
            {data.issues.map((i) => (
              <li key={i.path}>
                <code>{i.path}</code>: {i.message}
              </li>
            ))}
          </ul>
          <p className="mt-2">Fix chainsaw.config.ts by hand (or ask your agent), then reload.</p>
          <Button className="mt-2" variant="outline" onClick={() => void refetch()}>
            Reload
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <DetailsForm
      // Re-mount from the file whenever it's reloaded, so hand edits show up.
      key={JSON.stringify(data.config)}
      config={data.config}
      onReload={() => void refetch()}
      onSaved={onSaved}
    />
  );
}

function DetailsForm(props: { config: AppConfig; onReload: () => void; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(() => formFrom(props.config));
  const [serverIssues, setServerIssues] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);

  const details = detailsOf(form);
  const values = valuesOf(form);
  const candidate: AppConfig = { ...props.config, ...details };
  const issues: Record<string, string> = {};
  for (const issue of appConfigSchema.safeParse(candidate).error?.issues ?? []) {
    issues[issue.path.map(String).join(".")] ??= issue.message;
  }
  if (!ORG.test(form.org)) issues.org = "must look like com.yourcompany";
  Object.assign(issues, serverIssues);
  const stale = new Set(placeholders(candidate).map((p) => p.field));
  const store = form.destinations.some((d) => STORE_DESTINATIONS.includes(d));
  const errorCount = Object.keys(issues).length;

  const update = (change: Partial<Form>) => {
    setForm((f) => ({ ...f, ...change }));
    setServerIssues({});
    setSaved(null);
  };
  const setOverride = (key: DerivedKey, value: string | undefined) => {
    setForm((f) => {
      const others = Object.entries(f.overrides).filter(([k]) => k !== key);
      const overrides: Form["overrides"] = Object.fromEntries(
        value === undefined ? others : [...others, [key, value]],
      );
      return { ...f, overrides };
    });
    setSaved(null);
  };

  const save = async () => {
    setSaving(true);
    try {
      const result = await api<SaveResponse>("PUT", "/api/config/details", details);
      if (!result.ok) {
        setServerIssues(Object.fromEntries(result.issues.map((i) => [i.path, i.message])));
        return;
      }
      setSaved(result.changed);
      await queryClient.invalidateQueries({ queryKey: ["steps"] });
      props.onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>Your app</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field
            id="name"
            label="App name"
            error={issues.name}
            stale={stale.has("name")}
            aside={store ? `${String(form.name.length)}/${String(STORE_NAME_MAX)}` : undefined}
          >
            <Input
              id="name"
              value={form.name}
              onChange={(e) => {
                update({ name: e.target.value });
              }}
            />
          </Field>
          <Field
            id="description"
            label="One-line description"
            hint="The starting point for store subtitles and your website's description."
            error={issues.description}
            stale={stale.has("description")}
            aside={`${String(form.description.length)}/${String(DESCRIPTION_MAX)}`}
          >
            <Textarea
              id="description"
              rows={2}
              value={form.description}
              onChange={(e) => {
                update({ description: e.target.value });
              }}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Where people get it</CardTitle>
          <CardDescription>
            Tick every place you plan to publish. You can change this later; nothing is deleted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {DESTINATIONS.map((d) => (
              <label
                key={d}
                className="flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/50"
              >
                <Checkbox
                  aria-label={DESTINATION_LABELS[d].title}
                  checked={form.destinations.includes(d)}
                  onCheckedChange={(checked) => {
                    update({
                      destinations:
                        checked === true
                          ? [...form.destinations, d]
                          : form.destinations.filter((x) => x !== d),
                    });
                  }}
                />
                <span>
                  <span className="block text-sm font-medium">{DESTINATION_LABELS[d].title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {DESTINATION_LABELS[d].hint}
                  </span>
                </span>
              </label>
            ))}
            <div className="flex items-start gap-3 rounded-md border border-dashed p-3">
              <Checkbox aria-label="Marketing website" checked disabled />
              <span>
                <span className="block text-sm font-medium">Marketing website</span>
                <span className="block text-xs text-muted-foreground">
                  Required: hosts your privacy policy, terms and support page.
                </span>
              </span>
            </div>
          </div>
          {issues.destinations && <ErrorText>{issues.destinations}</ErrorText>}
          <p className="text-xs text-muted-foreground">
            The admin dashboard is always included: account deletion and support need it.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Identity</CardTitle>
          <CardDescription>
            The rest of the app's identifiers are worked out from these.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field
            id="org"
            label="Organisation identifier"
            hint="Your company's domain, reversed: acme.com becomes com.acme."
            error={issues.org}
          >
            <Input
              id="org"
              placeholder="com.acme"
              value={form.org}
              onChange={(e) => {
                update({ org: e.target.value.trim().toLowerCase() });
              }}
            />
          </Field>
          <Field
            id="domain"
            label="Primary domain"
            hint="Your website. You don't need to own it yet."
            error={issues["domains.site"]}
            stale={stale.has("domains")}
          >
            <DomainInput
              value={form.domain}
              onChange={(domain) => {
                update({ domain });
              }}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Worked out for you</CardTitle>
          <CardDescription>Edit any of these if you need something different.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {DERIVED_KEYS.map((key) => {
            const meta = DERIVED_LABELS[key];
            const field = key.split(".")[0] as keyof AppConfig;
            return (
              <Field
                key={key}
                id={key}
                label={meta.label}
                hint={meta.hint}
                error={issues[key]}
                stale={stale.has(field) && field !== "domains"}
                permanent={meta.permanent}
                aside={
                  key in form.overrides ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setOverride(key, undefined);
                      }}
                    >
                      <RotateCcw className="size-3" /> Reset
                    </button>
                  ) : undefined
                }
              >
                <Input
                  id={key}
                  className="font-mono text-sm"
                  value={values[key]}
                  onChange={(e) => {
                    setOverride(key, e.target.value);
                  }}
                />
              </Field>
            );
          })}
        </CardContent>
      </Card>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t bg-background/95 py-3 backdrop-blur">
        <Button type="submit" disabled={saving || errorCount > 0}>
          Save &amp; continue
        </Button>
        <Button type="button" variant="ghost" onClick={props.onReload}>
          Reload from file
        </Button>
        {errorCount > 0 && (
          <span className="text-sm text-destructive">
            {errorCount === 1 ? "1 field needs fixing" : `${String(errorCount)} fields need fixing`}
          </span>
        )}
        {saved && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground" role="status">
            <Check className="size-4 text-success" />
            {saved.length === 0
              ? "Nothing changed."
              : `Saved chainsaw.config.ts (${saved.join(", ")}). Not committed: commit when you're ready.`}
          </span>
        )}
      </div>
    </form>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return <p className="text-sm text-destructive">{children}</p>;
}

function Field(props: {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  stale?: boolean | undefined;
  permanent?: boolean | undefined;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={props.id} className="flex items-center gap-1.5">
          {props.label}
          {props.permanent && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
              <Lock className="size-3" /> permanent after the first store release
            </span>
          )}
        </Label>
        {props.aside && <span className="text-xs text-muted-foreground">{props.aside}</span>}
      </div>
      <div
        className={cn(
          props.error && "[&_input]:border-destructive [&_textarea]:border-destructive",
        )}
      >
        {props.children}
      </div>
      {props.error ? (
        <ErrorText>{props.error}</ErrorText>
      ) : props.stale ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">Still the template's value.</p>
      ) : props.hint ? (
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      ) : null}
    </div>
  );
}

function DomainInput(props: { value: string; onChange: (value: string) => void }) {
  const [checked, setChecked] = useState<DomainCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      setChecked(await api<DomainCheck>("GET", `/api/domains/${encodeURIComponent(props.value)}`));
    } finally {
      setChecking(false);
    }
  };
  const result = checked?.domain === props.value.trim().toLowerCase() ? checked : null;
  const affiliate = result?.registrars.some((r) => r.affiliate) ?? false;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          id="domain"
          placeholder="acme.app"
          value={props.value}
          onChange={(e) => {
            props.onChange(e.target.value.trim().toLowerCase());
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={checking || !props.value}
          onClick={() => void check()}
        >
          {checking ? "Checking…" : "Check availability"}
        </Button>
      </div>
      {result && (
        <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm" data-testid="domain-result">
          <p className="flex items-center gap-2">
            <Badge
              variant={result.status === "available" ? "default" : "secondary"}
              className={cn(result.status === "available" && "bg-success text-white")}
            >
              {result.status === "available"
                ? "Available"
                : result.status === "registered"
                  ? "Registered"
                  : "Couldn't tell"}
            </Badge>
            <span className="text-muted-foreground">
              {result.status === "registered"
                ? "Someone owns it. If that's you, carry on."
                : (result.detail ?? `${result.domain} looks free to register.`)}
            </span>
          </p>
          {result.status !== "registered" && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              Register it:
              {result.registrars.map((r) => (
                <a
                  key={r.name}
                  href={r.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  {r.name}
                  {r.note && <span className="text-muted-foreground">({r.note})</span>}
                  <ExternalLink className="size-3" />
                </a>
              ))}
            </p>
          )}
          {affiliate && (
            <p className="text-xs text-muted-foreground">
              Some of these are affiliate links: the template's maintainer may earn a commission.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Wherever you buy it, provisioning moves its DNS to Cloudflare.
          </p>
        </div>
      )}
    </div>
  );
}

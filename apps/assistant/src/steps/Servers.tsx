// The Servers step (docs/adr/0040): pick a provider, a place and a size for staging and production
// from the provider's live price list. Saving writes chainsaw.config.ts; nothing is bought here.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import {
  bigEnough,
  recommend,
  type Provider,
  type ServerCatalog,
  type ServerOffer,
  type ServerRole,
} from "@chainsaw/cli/servers/catalog";
import type { ServersActionResponse, ServersStatus } from "../../shared/api.ts";
import { LinkButton } from "@/components/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";

const ZONES: Record<string, string> = {
  europe: "Europe",
  americas: "Americas",
  "asia-pacific": "Asia-Pacific",
  other: "Elsewhere",
};

export function ServersStep({ onKeys }: { onKeys: () => void }) {
  const [provider, setProvider] = useState<Provider | null>(null);
  const status = useQuery({
    queryKey: ["servers", provider],
    queryFn: () =>
      api<ServersStatus>("GET", `/api/servers${provider ? `?provider=${provider}` : ""}`),
  });

  if (status.error) {
    return (
      <p className="text-sm text-destructive">
        {status.error instanceof ApiError ? status.error.message : "Couldn't load the servers."}
      </p>
    );
  }
  if (!status.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  const s = status.data;
  const anyReady = s.providers.some((p) => p.ready);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Provider</CardTitle>
          <CardDescription>
            {`One server runs staging, production and the release controller to start with. Prices come live from your account${
              s.provider === "hetzner"
                ? ", with any VAT you pay and a public IPv4 address."
                : s.provider === "digitalocean"
                  ? ", in US dollars before any tax."
                  : "."
            }`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Provider">
            {s.providers.map((p) => (
              <Button
                key={p.provider}
                variant={s.provider === p.provider ? "default" : "outline"}
                aria-pressed={s.provider === p.provider}
                disabled={!p.ready}
                onClick={() => {
                  setProvider(p.provider);
                }}
              >
                {p.name}
                {!p.ready && <span className="text-xs font-normal">(no key yet)</span>}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {s.providers.map((p) => (
              <LinkButton key={p.provider} href={p.url}>
                {`${p.name} prices`}
              </LinkButton>
            ))}
          </div>
          {s.providers.some((p) => p.affiliate) && (
            <p className="text-xs text-muted-foreground">
              Some of these links earn the chainsaw template's maintainer a commission, at no cost
              to you.
            </p>
          )}
          {!anyReady && (
            <Alert>
              <AlertTitle>A server key comes first</AlertTitle>
              <AlertDescription>
                <p>{s.problem}</p>
                <Button className="mt-2" variant="outline" onClick={onKeys}>
                  Go to Keys
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {anyReady && s.problem && (
            <Alert variant="destructive">
              <AlertTitle>Can't read the price list right now</AlertTitle>
              <AlertDescription>{s.problem}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
      {s.catalog && s.provider && (
        <Choice
          // A new provider or a fresh save starts the form from what's saved.
          key={`${s.provider}:${JSON.stringify(s.saved)}`}
          status={s}
          catalog={s.catalog}
        />
      )}
    </div>
  );
}

function Choice({ status, catalog }: { status: ServersStatus; catalog: ServerCatalog }) {
  const queryClient = useQueryClient();
  const saved = status.saved?.provider === catalog.provider ? status.saved : null;
  const suggestion = status.suggested;
  // A saved place that's no longer for sale falls back to the suggestion.
  const savedPlaceOnSale = catalog.locations.some((l) => l.id === saved?.location);
  const [location, setLocation] = useState(
    (savedPlaceOnSale ? saved?.location : undefined) ??
      suggestion?.shared?.location ??
      catalog.locations[0]?.id ??
      "",
  );
  const [separate, setSeparate] = useState(saved?.staging !== undefined);
  const [production, setProduction] = useState<string | null>(saved?.production ?? null);
  const [staging, setStaging] = useState<string | null>(saved?.staging ?? null);
  const [smaller, setSmaller] = useState(false);

  const architecture = suggestion?.architecture ?? "x86";
  const pick = (role: ServerRole): string | null =>
    recommend(
      { ...catalog, locations: catalog.locations.filter((l) => l.id === location) },
      { zone: "other", architecture, role },
    )?.offer ?? null;
  const productionRole: ServerRole = separate ? "production" : "shared";
  const priced = (id: string | null) =>
    catalog.offers.find((o) => o.id === id && o.prices[location] !== undefined) ?? null;
  const chosenProduction = priced(production) ?? priced(pick(productionRole));
  const chosenStaging = separate ? (priced(staging) ?? priced(pick("staging"))) : null;
  const money = new Intl.NumberFormat(undefined, { style: "currency", currency: catalog.currency });
  const total = (chosenProduction?.prices[location] ?? 0) + (chosenStaging?.prices[location] ?? 0);
  const place = catalog.locations.find((l) => l.id === location);
  const suggestedPlace = catalog.locations.find((l) => l.id === suggestion?.shared?.location);

  const save = useMutation({
    mutationFn: () =>
      api<ServersActionResponse>("PUT", "/api/servers", {
        provider: catalog.provider,
        location,
        production: chosenProduction?.id ?? "",
        staging: separate ? (chosenStaging?.id ?? "") : null,
      }),
    onSuccess: async (data) => {
      if (data.ok) queryClient.setQueryData(["servers", catalog.provider], data.servers);
      await queryClient.invalidateQueries({ queryKey: ["steps"] });
      await queryClient.invalidateQueries({ queryKey: ["servers"] });
    },
  });
  const error =
    save.data && !save.data.ok
      ? save.data.error
      : save.error instanceof ApiError
        ? save.error.message
        : null;
  // Not "Saved" while the step asks to save again (the domain changed since).
  const isSaved =
    saved !== null &&
    status.current &&
    saved.location === location &&
    saved.production === chosenProduction?.id &&
    (saved.staging ?? null) === (chosenStaging?.id ?? null);
  const names = separate
    ? `${status.hostnames.production} (production) and ${status.hostnames.staging} (staging)`
    : status.hostnames.production;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Where</CardTitle>
          <CardDescription>
            {suggestedPlace
              ? `Close to most of your users is best. Suggested: ${suggestedPlace.name}, from your PostHog region.`
              : "Close to most of your users is best."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Label htmlFor="server-location" className="sr-only">
            Location
          </Label>
          <Select value={location} onValueChange={setLocation}>
            <SelectTrigger id="server-location" aria-label="Location" className="w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {catalog.locations.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {`${l.name} · ${ZONES[l.zone] ?? l.zone}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Size</CardTitle>
          <CardDescription>
            {`Suggested: at least ${String(status.floors.shared.vcpus)} vCPU and ${String(
              status.floors.shared.memoryGb,
            )} GB for one server; a separate staging server needs ${String(
              status.floors.staging.vcpus,
            )} vCPU and ${String(status.floors.staging.memoryGb)} GB. ${
              architecture === "arm"
                ? "This computer is Arm, so Arm servers build fastest."
                : "This computer is x86, so x86 servers build fastest."
            }`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-6">
            <div className="flex items-center gap-2">
              <Checkbox
                id="separate-staging"
                checked={separate}
                onCheckedChange={(checked) => {
                  setSeparate(checked === true);
                }}
              />
              <Label htmlFor="separate-staging">A separate server for staging</Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="smaller-sizes"
                checked={smaller}
                onCheckedChange={(checked) => {
                  setSmaller(checked === true);
                }}
              />
              <Label htmlFor="smaller-sizes">Show smaller sizes too</Label>
            </div>
          </div>
          <SizeTable
            title={separate ? "Production server" : "Server"}
            name="production-size"
            catalog={catalog}
            location={location}
            role={productionRole}
            smaller={smaller}
            chosen={chosenProduction?.id ?? null}
            suggested={pick(productionRole)}
            onChoose={setProduction}
            money={money}
          />
          {separate && (
            <SizeTable
              title="Staging server"
              name="staging-size"
              catalog={catalog}
              location={location}
              role="staging"
              smaller={smaller}
              chosen={chosenStaging?.id ?? null}
              suggested={pick("staging")}
              onChoose={setStaging}
              money={money}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <p className="text-sm" data-testid="servers-summary">
            {chosenProduction && place
              ? `${separate ? "Two servers" : "One server"} in ${place.name}: about ${money.format(
                  total,
                )} a month. ${separate ? "They'll be called" : "It'll be called"} ${names}.`
              : "Nothing is for sale here right now: pick another place."}
          </p>
          {status.needsDomain && (
            <Alert>
              <AlertDescription>
                Save the Details step with your own domain first: the server is named after it.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                save.mutate();
              }}
              disabled={
                save.isPending ||
                status.needsDomain ||
                !chosenProduction ||
                (separate && !chosenStaging)
              }
            >
              {save.isPending && <Loader2 className="size-4 animate-spin" />}
              Save choice
            </Button>
            {isSaved && <Badge className="bg-success text-white">Saved</Badge>}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Saving writes chainsaw.config.ts. Nothing is bought yet: the Provision step creates the
            server once you approve the cost.
          </p>
        </CardContent>
      </Card>
    </>
  );
}

function SizeTable({
  title,
  name,
  catalog,
  location,
  role,
  smaller,
  chosen,
  suggested,
  onChoose,
  money,
}: {
  title: string;
  name: string;
  catalog: ServerCatalog;
  location: string;
  role: ServerRole;
  smaller: boolean;
  chosen: string | null;
  suggested: string | null;
  onChoose: (id: string) => void;
  money: Intl.NumberFormat;
}) {
  const priceOf = (o: ServerOffer) => o.prices[location] ?? Number.POSITIVE_INFINITY;
  const rows = catalog.offers
    .filter(
      (o) => o.prices[location] !== undefined && (smaller || bigEnough(o, role) || o.id === chosen),
    )
    .sort((a, b) => priceOf(a) - priceOf(b));
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{title}</legend>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing big enough is for sale here. Tick "Show smaller sizes too" or pick another place.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="p-2 font-normal">Size</th>
                <th className="p-2 font-normal">CPU</th>
                <th className="p-2 font-normal">Memory</th>
                <th className="p-2 font-normal">Disk</th>
                <th className="p-2 text-right font-normal">A month</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const id = `${name}-${o.id}`;
                return (
                  <tr key={o.id} className="border-t">
                    <td className="p-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          id={id}
                          name={name}
                          checked={chosen === o.id}
                          onChange={() => {
                            onChoose(o.id);
                          }}
                        />
                        <label htmlFor={id} className="font-medium">
                          {o.label}
                        </label>
                        {o.id === suggested && <Badge variant="secondary">Suggested</Badge>}
                        {!bigEnough(o, role) && (
                          <span className="text-xs text-muted-foreground">
                            smaller than suggested
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-2">
                      {`${String(o.vcpus)} vCPU · ${o.architecture === "arm" ? "Arm" : "x86"}${
                        o.dedicated ? " · dedicated" : ""
                      }`}
                    </td>
                    <td className="p-2">{`${String(o.memoryGb)} GB`}</td>
                    <td className="p-2">{`${String(o.diskGb)} GB`}</td>
                    <td className="p-2 text-right">{money.format(priceOf(o))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </fieldset>
  );
}

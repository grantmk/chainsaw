// The Look step (docs/adr/0045): two brand colours and one square picture. Every icon is made from
// the picture as soon as it's chosen, and the previews below are those very files.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { LookActionResponse, LookPreview, LookStatus, SaveColours } from "../../shared/api.ts";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FilePicker } from "@/components/actions";
import { api, ApiError, base64 } from "@/lib/api";

const HEX = /^#[0-9A-Fa-f]{6}$/;

const COLOURS: { key: keyof SaveColours; label: string; hint: string }[] = [
  { key: "primary", label: "Main colour", hint: "Buttons, links and the splash screen." },
  { key: "background", label: "Icon background", hint: "Shows behind your picture on every icon." },
];

export function LookStep() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["look"],
    queryFn: () => api<LookStatus>("GET", "/api/look"),
    retry: false,
  });
  // Colours being edited; null shows the saved ones.
  const [draft, setColours] = useState<SaveColours | null>(null);

  const done = (result: LookActionResponse) => {
    if (result.ok) queryClient.setQueryData(["look"], result.look);
    void queryClient.invalidateQueries({ queryKey: ["steps"] });
  };
  const saveColours = useMutation({
    mutationFn: (brand: SaveColours) => api<LookActionResponse>("PUT", "/api/look/colours", brand),
    onSuccess: (result) => {
      done(result);
      if (result.ok) setColours(null);
    },
  });
  const saveIcon = useMutation({
    mutationFn: async (file: File) =>
      api<LookActionResponse>("PUT", "/api/look/icon", {
        base64: base64(await file.arrayBuffer()),
      }),
    onSuccess: done,
  });

  if (status.error) {
    const message =
      status.error instanceof ApiError ? status.error.message : "Couldn't read the app's look.";
    return (
      <Alert>
        <AlertTitle>{message}</AlertTitle>
      </Alert>
    );
  }
  if (!status.data) return <p className="text-sm text-muted-foreground">Looking…</p>;
  const colours = draft ?? status.data.brand;

  const valid = HEX.test(colours.primary) && HEX.test(colours.background);
  const changed =
    colours.primary !== status.data.brand.primary ||
    colours.background !== status.data.brand.background;
  const iconError = saveIcon.data?.ok === false ? saveIcon.data.error : null;
  const colourError = saveColours.data?.ok === false ? saveColours.data.error : null;
  const failed = saveIcon.error ?? saveColours.error;
  const busy = saveIcon.isPending || saveColours.isPending;
  const version = status.data.iconVersion;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Your icon</CardTitle>
          <CardDescription>
            One square picture: a PNG of at least 1024 × 1024 pixels, or an SVG. Every icon is made
            from it: iPhone, Android, the web and desktop. Keep the important part away from the
            edges, because Android trims icons to a circle or a rounded square.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <FilePicker
              label={version ? "Choose a different picture" : "Choose a picture"}
              accept=".png,.svg,image/png,image/svg+xml"
              onFile={(file) => {
                saveIcon.mutate(file);
              }}
              testId="icon-file"
              variant={version ? "outline" : "default"}
            />
            {busy && (
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Making the icons…
              </span>
            )}
          </div>
          {iconError && (
            <p className="text-sm text-destructive" data-testid="icon-error">
              {iconError}
            </p>
          )}
          {failed && (
            <p className="text-sm text-destructive">
              {failed instanceof ApiError ? failed.message : "Something went wrong."}
            </p>
          )}
          {version && <Previews version={version} colours={colours} />}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Colours</CardTitle>
          <CardDescription>Saved in chainsaw.config.ts as the app's brand colours.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {COLOURS.map(({ key, label, hint }) => (
            <div key={key} className="flex items-center gap-3">
              <input
                type="color"
                aria-label={`${label} picker`}
                value={HEX.test(colours[key]) ? colours[key] : "#000000"}
                onChange={(e) => {
                  setColours({ ...colours, [key]: e.target.value.toUpperCase() });
                }}
                className="h-9 w-12 cursor-pointer rounded border bg-transparent"
              />
              <div className="space-y-1">
                <Label htmlFor={`colour-${key}`}>{label}</Label>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              <Input
                id={`colour-${key}`}
                className="ml-auto w-32 font-mono"
                value={colours[key]}
                aria-invalid={!HEX.test(colours[key])}
                onChange={(e) => {
                  setColours({ ...colours, [key]: e.target.value.trim() });
                }}
              />
            </div>
          ))}
          {!valid && (
            <p className="text-sm text-destructive">
              Write each colour as # and six letters or digits, like #4F46E5.
            </p>
          )}
          {colourError && <p className="text-sm text-destructive">{colourError}</p>}
          <Button
            disabled={!valid || !changed || busy}
            onClick={() => {
              saveColours.mutate(colours);
            }}
          >
            Save colours
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function src(name: LookPreview, version: string): string {
  return `/api/look/preview/${name}?v=${encodeURIComponent(version)}`;
}

/** The made icons as people will meet them. Colours not yet saved show where they can. */
function Previews({ version, colours }: { version: string; colours: SaveColours }) {
  return (
    <div className="grid grid-cols-2 gap-6 pt-2 sm:grid-cols-4" data-testid="icon-previews">
      <Preview label="iPhone">
        <img
          alt="iPhone icon"
          src={src("icon.png", version)}
          className="size-20 rounded-[22%] shadow"
        />
      </Preview>
      <Preview label="Android">
        <div
          className="relative size-20 overflow-hidden rounded-full shadow"
          style={{ backgroundColor: colours.background }}
        >
          {/* The foreground is 108 units wide; a launcher shows the middle 72. */}
          <img
            alt="Android icon"
            src={src("android-icon-foreground.png", version)}
            className="absolute left-1/2 top-1/2 size-[150%] max-w-none -translate-x-1/2 -translate-y-1/2"
          />
        </div>
      </Preview>
      <Preview label="Opening screen">
        <div
          className="flex h-28 w-14 items-center justify-center rounded-lg border shadow"
          style={{ backgroundColor: colours.primary }}
        >
          <img alt="Opening screen picture" src={src("splash-icon.png", version)} className="w-8" />
        </div>
      </Preview>
      <Preview label="Browser tab">
        <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs shadow-sm">
          <img alt="Browser tab icon" src={src("favicon.png", version)} className="size-4" />
          <span className="text-muted-foreground">Your app</span>
        </div>
      </Preview>
    </div>
  );
}

function Preview({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className="flex flex-col items-center gap-2">
      <div className="flex h-28 items-center">{children}</div>
      <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}

// Step 2: this folder's own GitHub repository, made with the person's own `gh` login (docs/adr/0030).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, LogIn, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { GitHubResponse, RepoActionResponse } from "../../shared/api.ts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useTerminals } from "../terminal/terminals.tsx";

export function GitHubStep({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const { show } = useTerminals();
  const github = useQuery({
    queryKey: ["github"],
    queryFn: () => api<GitHubResponse>("GET", "/api/github"),
  });
  const [owner, setOwner] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [isPublic, setIsPublic] = useState(false);
  const [existing, setExisting] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = github.data;
  if (!data) {
    return github.error ? (
      <Alert>
        <AlertTitle>Couldn't check GitHub.</AlertTitle>
      </Alert>
    ) : null;
  }
  const chosenOwner = owner ?? data.owners[0] ?? "";
  const chosenName = name ?? data.suggestedName;

  const recheck = async () => {
    await queryClient.invalidateQueries({ queryKey: ["github"] });
  };
  const act = async (path: string, body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<RepoActionResponse>("POST", path, body);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      queryClient.setQueryData(["github"], result.github);
      await queryClient.invalidateQueries({ queryKey: ["steps"] });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const signIn = async () => {
    // Typed, not run: the person presses Enter and follows gh's browser sign-in.
    const { name: session } = await api<{ name: string }>("POST", "/api/terminals", {
      label: "GitHub",
      text: "gh auth login",
    });
    await show(session);
  };

  if (data.repo) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>This app's repository</CardTitle>
          <CardDescription>
            <code>origin</code> is{" "}
            <a
              className="inline-flex items-center gap-1 underline"
              href={data.repo.url}
              target="_blank"
              rel="noreferrer"
              data-testid="repo-link"
            >
              {data.repo.name} <ExternalLink className="size-3" />
            </a>
            .{" "}
            {data.upstream ? (
              <>
                Template updates come from <code>upstream</code> ({data.upstream}).
              </>
            ) : null}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {data.otherOrigin && (
        <Alert>
          <AlertTitle>
            <code>origin</code> points somewhere else: {data.otherOrigin}
          </AlertTitle>
          <AlertDescription>
            Rename or remove it first (<code>git remote rename origin old-origin</code>), then check
            again.
          </AlertDescription>
        </Alert>
      )}

      {data.cli === "missing" && (
        <Alert>
          <AlertTitle>The GitHub CLI isn't installed</AlertTitle>
          <AlertDescription>
            Install it with <code>{data.installHint}</code>, then check again.
          </AlertDescription>
        </Alert>
      )}

      {data.cli === "signed-out" && (
        <Alert>
          <AlertTitle>Sign in to GitHub</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              The GitHub CLI isn't signed in. Sign in once in a terminal; it opens your browser.
            </p>
            <Button size="sm" onClick={() => void signIn()}>
              <LogIn className="size-4" /> Sign in in a terminal
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {data.cli !== "ready" && (
        <Button variant="outline" onClick={() => void recheck()}>
          <RefreshCw className="size-4" /> Check again
        </Button>
      )}

      {data.cli === "ready" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Create a repository</CardTitle>
              <CardDescription>
                {data.originIsTemplate
                  ? "This folder still points at the chainsaw template. Its link moves to upstream, so you can pull template updates later, and the new repository becomes origin."
                  : "The new repository becomes origin for this folder."}{" "}
                {data.hasCommits
                  ? "The current branch is pushed to it."
                  : "There are no commits yet: commit, then git push -u origin HEAD."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="repo-owner">Owner</Label>
                  <Select value={chosenOwner} onValueChange={setOwner}>
                    <SelectTrigger id="repo-owner" aria-label="Owner">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {data.owners.map((o) => (
                        <SelectItem key={o} value={o}>
                          {o}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="repo-name">Name</Label>
                  <Input
                    id="repo-name"
                    value={chosenName}
                    onChange={(e) => {
                      setName(e.target.value);
                    }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="repo-public"
                  checked={isPublic}
                  onCheckedChange={(checked) => {
                    setIsPublic(checked === true);
                  }}
                />
                <Label htmlFor="repo-public">Public (anyone can see the code)</Label>
              </div>
              <Button
                disabled={busy || !chosenOwner || !chosenName}
                onClick={() =>
                  void act("/api/github/create", {
                    owner: chosenOwner,
                    name: chosenName,
                    visibility: isPublic ? "public" : "private",
                  })
                }
              >
                Create {isPublic ? "public" : "private"} repository {chosenOwner}/{chosenName}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Or use one you already have</CardTitle>
              <CardDescription>
                An empty repository you made on github.com, as <code>owner/name</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-3">
              <Input
                aria-label="Existing repository"
                className="w-72"
                placeholder="acme/notes"
                value={existing}
                onChange={(e) => {
                  setExisting(e.target.value);
                }}
              />
              <Button
                variant="outline"
                disabled={busy || !existing.trim()}
                onClick={() => void act("/api/github/link", { repo: existing })}
              >
                Use this repository
              </Button>
            </CardContent>
          </Card>
        </>
      )}

      {error && (
        <Alert variant="destructive" data-testid="github-error">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      )}
    </div>
  );
}

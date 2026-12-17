// The Assistant's shell: steps on the left, the current step, terminals docked underneath.
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import type { StepId, StepStatus } from "../shared/api.ts";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AccountsStep } from "./steps/Accounts.tsx";
import { DetailsStep } from "./steps/Details.tsx";
import { GitHubStep } from "./steps/GitHub.tsx";
import { IdeaStep } from "./steps/Idea.tsx";
import { KeysStep } from "./steps/Keys.tsx";
import { LookStep } from "./steps/Look.tsx";
import { RunStep } from "./steps/Run.tsx";
import { SearchTermsStep } from "./steps/SearchTerms.tsx";
import { ServersStep } from "./steps/Servers.tsx";
import { ProvisionStep } from "./steps/Provision.tsx";
import { TerminalPanel } from "./terminal/TerminalPanel.tsx";
import { TerminalsProvider } from "./terminal/terminals.tsx";

const SUMMARIES: Record<StepId, string> = {
  details: "Name, description, where it's published, and the identifiers that follow from them.",
  github:
    "This app's own repository on GitHub, so your work is backed up and your agent can file issues.",
  idea: "Your coding agent grills the idea with you and writes the spec.",
  look: "Brand colours, app icon and splash screen.",
  accounts:
    "Apple, Google, Microsoft and the other accounts you need. Some take weeks to verify, so start early.",
  keys: "Your service keys, saved encrypted on this computer for the agent to provision with.",
  servers:
    "Where your app runs online: a provider, a place near your users and a size, priced live from your account.",
  run: "Start, stop and open every part of the app on this computer. chainsaw does the work in the background; each card says what it's doing.",
  provision:
    "Sets up your domain, deploy key, firewall and server from your keys, asking before anything costs money.",
  ship: "Build, test and release with chainsaw ship.",
  search:
    "The Google searches that bring people to your website, and which articles to write next.",
};

function currentStep(): StepId {
  const hash = location.hash.slice(1);
  return hash in SUMMARIES ? (hash as StepId) : "details";
}

export function App() {
  const [step, setStep] = useState<StepId>(currentStep);
  useEffect(() => {
    const onHash = () => {
      setStep(currentStep());
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
    };
  }, []);
  const go = (id: StepId) => {
    window.history.pushState(null, "", `#${id}`);
    setStep(id);
  };

  const { data: steps } = useQuery({
    queryKey: ["steps"],
    queryFn: () => api<StepStatus[]>("GET", "/api/steps"),
    refetchInterval: 5000,
  });
  const current = steps?.find((s) => s.id === step);

  return (
    <TerminalsProvider>
      <div className="flex h-screen flex-col">
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Steps" className="w-60 shrink-0 overflow-y-auto border-r p-4">
            <p className="mb-6 font-mono text-lg font-semibold tracking-tight">chainsaw</p>
            <ol className="space-y-1">
              {(steps ?? []).map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={s.id === step ? "step" : undefined}
                    onClick={() => {
                      go(s.id);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                      s.id === step ? "bg-secondary font-medium" : "hover:bg-muted",
                      s.status === "coming" && "text-muted-foreground",
                    )}
                  >
                    <StatusIcon status={s.status} />
                    <span className="w-4 text-muted-foreground">{i + 1}</span>
                    {s.title}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <main className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl space-y-6 p-8">
              <header className="space-y-2">
                <div className="flex items-center gap-3">
                  <h1 className="text-2xl font-semibold tracking-tight">{current?.title}</h1>
                  {current && <StatusBadge status={current.status} />}
                </div>
                <p className="text-muted-foreground">{SUMMARIES[step]}</p>
                {current?.status === "todo" && current.reasons.length > 0 && (
                  <div className="text-sm" data-testid="not-done">
                    <p className="font-medium">Not done yet:</p>
                    <ul className="list-disc pl-5 text-muted-foreground">
                      {current.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </header>
              {step === "details" && (
                <DetailsStep
                  onSaved={() => {
                    go("github");
                  }}
                />
              )}
              {step === "github" && (
                <GitHubStep
                  onDone={() => {
                    go("idea");
                  }}
                />
              )}
              {step === "idea" && <IdeaStep />}
              {step === "look" && <LookStep />}
              {step === "accounts" && (
                <AccountsStep
                  onKeys={() => {
                    go("keys");
                  }}
                />
              )}
              {step === "keys" && <KeysStep />}
              {step === "servers" && (
                <ServersStep
                  onKeys={() => {
                    go("keys");
                  }}
                />
              )}
              {step === "run" && <RunStep />}
              {step === "provision" && <ProvisionStep />}
              {step === "search" && <SearchTermsStep />}
              {current?.status === "coming" && (
                <p className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">
                  This step is coming next. Until then, <code>/chainsaw-kickoff</code> in your
                  coding agent covers it.
                </p>
              )}
            </div>
          </main>
        </div>
        <TerminalPanel />
      </div>
    </TerminalsProvider>
  );
}

function StatusIcon({ status }: { status: StepStatus["status"] }) {
  if (status === "done") return <CheckCircle2 aria-label="done" className="size-4 text-success" />;
  if (status === "coming") return <Clock aria-label="coming next" className="size-4" />;
  return <Circle aria-label="to do" className="size-4" />;
}

function StatusBadge({ status }: { status: StepStatus["status"] }) {
  if (status === "done") return <Badge className="bg-success text-white">Done</Badge>;
  if (status === "coming") return <Badge variant="secondary">Coming next</Badge>;
  return <Badge variant="outline">To do</Badge>;
}

import { describe, expect, it } from "vitest";
import { agentCommand, chosenAgent, KNOWN_AGENTS } from "./agents.ts";
import { checkDomain, type Fetch } from "./domain.ts";
import { isBusy, multiplexerEnv, sessionPrefix, shellFlavour } from "./terminals/multiplexer.ts";
import { tmuxInstallHint } from "./terminals/plain.ts";
import { tmuxProgramName } from "./terminals/tmux.ts";

const bootstrap = { services: [[["app", "dev"], ["https://rdap.example/"]]] };

function fakeFetch(domainStatus: number): Fetch {
  return (url) =>
    Promise.resolve(
      url.includes("iana.org")
        ? new Response(JSON.stringify(bootstrap))
        : new Response("{}", { status: domainStatus }),
    );
}

describe("checkDomain (RDAP)", () => {
  it("reports available on 404 and registered on 200", async () => {
    expect((await checkDomain("acme.app", fakeFetch(404))).status).toBe("available");
    expect((await checkDomain("acme.app", fakeFetch(200))).status).toBe("registered");
  });

  it("says unknown for TLDs without RDAP, errors and invalid names", async () => {
    expect((await checkDomain("acme.zz", fakeFetch(404))).status).toBe("unknown");
    expect((await checkDomain("acme.app", fakeFetch(503))).status).toBe("unknown");
    expect((await checkDomain("not a domain", fakeFetch(404))).status).toBe("unknown");
  });

  it("links registrars with the domain filled in, Cloudflare marked at cost", async () => {
    const { registrars } = await checkDomain("acme.app", fakeFetch(404));
    expect(registrars.map((r) => r.name)).toEqual(["Namecheap", "Porkbun", "Cloudflare"]);
    expect(registrars.every((r) => r.url.includes("acme.app"))).toBe(true);
    expect(registrars[2]?.note).toMatch(/at cost/);
  });
});

describe("agents", () => {
  const [claude, , , gemini] = KNOWN_AGENTS;

  it("prefers the remembered agent, else the first installed", () => {
    expect(chosenAgent([...KNOWN_AGENTS], "codex")).toBe("codex");
    expect(chosenAgent([...KNOWN_AGENTS], "gone")).toBe("claude");
    expect(chosenAgent([], undefined)).toBeNull();
  });

  it("quotes the prompt for the shell and keeps Gemini interactive", () => {
    if (!claude || !gemini) throw new Error("agents missing");
    expect(agentCommand(claude, "it's $HOME", "posix")).toBe(`claude 'it'\\''s $HOME'`);
    expect(agentCommand(gemini, "hi", "posix")).toBe("gemini -i 'hi'");
  });

  it("quotes for PowerShell on Windows: single quotes doubled, nothing expanded", () => {
    if (!claude) throw new Error("agents missing");
    expect(agentCommand(claude, "it's $env:HOME `n", "powershell")).toBe(
      "claude 'it''s $env:HOME `n'",
    );
  });
});

describe("terminal sessions", () => {
  it("are named after the checkout folder plus a hash of its path", () => {
    expect(sessionPrefix("/home/me/Acme Notes")).toMatch(/^chainsaw-acme-notes-[0-9a-f]{6}$/);
    expect(sessionPrefix("/a/app")).not.toBe(sessionPrefix("/b/app"));
  });

  it("count as busy when something other than a shell is running", () => {
    expect(isBusy("zsh")).toBe(false);
    expect(isBusy("-bash")).toBe(false);
    expect(isBusy("claude")).toBe(true);
    expect(isBusy("node")).toBe(true);
    // psmux reports Windows image names.
    expect(isBusy("pwsh.exe")).toBe(false);
    expect(isBusy("PowerShell.exe")).toBe(false);
    expect(isBusy("cmd.exe")).toBe(false);
    expect(isBusy("claude.exe")).toBe(true);
  });

  it("start without the variables that make tmux/psmux refuse to nest", () => {
    const env = {
      PATH: "/bin",
      SHELL: "/bin/zsh",
      TMUX: "/tmp/tmux-1/default,1,0",
      TMUX_PANE: "%1",
      PSMUX_ACTIVE: "1",
      PSMUX_SESSION: "work",
    };
    expect(multiplexerEnv(env, "linux")).toEqual({
      PATH: "/bin",
      SHELL: "/bin/zsh",
      TERM: "xterm-256color",
    });
    // psmux would start $SHELL (e.g. Git Bash's) instead of PowerShell.
    expect(multiplexerEnv(env, "win32")).toEqual({ PATH: "/bin", TERM: "xterm-256color" });
  });

  it("use psmux in PowerShell on Windows, tmux elsewhere", () => {
    expect(tmuxProgramName("win32")).toBe("psmux");
    expect(tmuxProgramName("darwin")).toBe("tmux");
    expect(shellFlavour("win32")).toBe("powershell");
    expect(shellFlavour("linux")).toBe("posix");
    expect(tmuxInstallHint("win32")).toMatch(/^winget install psmux/);
  });
});

// One terminal session in the browser: xterm.js drawing, a WebSocket to the server's pty.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import type { TerminalClientMessage } from "../../shared/api.ts";

const LIGHT = { background: "#ffffff", foreground: "#1f1f1f", cursor: "#1f1f1f" };
const DARK = { background: "#171717", foreground: "#e5e5e5", cursor: "#e5e5e5" };

export function XTerm({ name, onEnded }: { name: string; onEnded: () => void }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const dark = document.documentElement.classList.contains("dark");
    const term = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 13,
      cursorBlink: true,
      theme: dark ? DARK : LIGHT,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();

    const params = new URLSearchParams({ cols: String(term.cols), rows: String(term.rows) });
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/api/terminals/${name}/attach?${params}`);
    const send = (message: TerminalClientMessage) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };
    ws.onmessage = (event: MessageEvent<string>) => {
      term.write(event.data);
    };
    ws.onclose = (event) => {
      if (event.code === 4000 || event.code === 4404) {
        term.write("\r\n\x1b[2m[session ended]\x1b[0m\r\n");
        onEnded();
      }
    };
    const input = term.onData((data) => {
      send({ type: "input", data });
    });
    const resize = new ResizeObserver(() => {
      fit.fit();
      send({ type: "resize", cols: term.cols, rows: term.rows });
    });
    resize.observe(element);
    term.focus();

    return () => {
      resize.disconnect();
      input.dispose();
      ws.close();
      term.dispose();
    };
  }, [name, onEnded]);

  return <div ref={host} className="h-full w-full" data-testid={`xterm-${name}`} />;
}

// The terminal panel docked under every step (docs/adr/0028, 0029): tabs are tmux (psmux) sessions that keep
// running when this page closes.
import { ChevronDown, ChevronUp, Copy, MoreHorizontal, Plus, TerminalSquare } from "lucide-react";
import { useCallback, useState } from "react";
import type { TerminalSession } from "../../shared/api.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useTerminals } from "./terminals.tsx";
import { XTerm } from "./XTerm.tsx";

const SOFT_LIMIT = 8;

export function TerminalPanel() {
  const { data, active, setActive, open, setOpen, show, refresh } = useTerminals();
  const [renaming, setRenaming] = useState<TerminalSession | null>(null);
  const [ending, setEnding] = useState<TerminalSession | null>(null);
  const sessions = data?.sessions ?? [];

  const create = async () => {
    const { name } = await api<{ name: string }>("POST", "/api/terminals", { label: "Terminal" });
    await show(name);
  };
  const end = async (session: TerminalSession) => {
    await api("DELETE", `/api/terminals/${session.name}`);
    setEnding(null);
    await refresh();
  };
  const onEnded = useCallback(() => {
    void refresh();
  }, [refresh]);

  return (
    <section
      aria-label="Terminals"
      className={cn("flex flex-col border-t bg-background", open ? "h-[42vh]" : "h-10")}
    >
      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
        <TerminalSquare className="mr-1 size-4 text-muted-foreground" />
        {sessions.map((session) => (
          <div
            key={session.name}
            className={cn(
              "flex items-center rounded-md text-sm",
              session.name === active ? "bg-secondary" : "hover:bg-muted",
            )}
          >
            <button
              type="button"
              className="px-2 py-1"
              onClick={() => {
                setActive(session.name);
                setOpen(true);
              }}
            >
              {session.label}
              {session.busy && (
                <span className="ml-1 text-muted-foreground">· {session.command}</span>
              )}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label={`${session.label} menu`}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  onSelect={() => {
                    setRenaming(session);
                  }}
                >
                  Rename
                </DropdownMenuItem>
                {session.attachCommand && (
                  <DropdownMenuItem
                    onSelect={() => {
                      void navigator.clipboard.writeText(session.attachCommand ?? "");
                    }}
                  >
                    <Copy className="size-3.5" /> Copy attach command
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => {
                    if (session.busy) setEnding(session);
                    else void end(session);
                  }}
                >
                  End session
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
        <Button variant="ghost" size="sm" onClick={() => void create()} aria-label="New terminal">
          <Plus className="size-4" />
        </Button>
        <div className="ml-auto flex items-center">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={open ? "Hide terminals" : "Show terminals"}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
          </Button>
        </div>
      </div>

      {open && (
        <div className="flex min-h-0 flex-1 flex-col">
          {data?.mode === "plain" && (
            <Alert className="rounded-none border-x-0 border-t-0 py-2">
              <AlertDescription>
                These terminals stop when the Assistant stops. For terminals that keep running,
                install {data.program}: <code>{data.installHint}</code>
              </AlertDescription>
            </Alert>
          )}
          {sessions.length >= SOFT_LIMIT && (
            <p className="px-3 py-1 text-xs text-muted-foreground">
              {sessions.length} terminals are open; end the ones you're done with.
            </p>
          )}
          <div className="min-h-0 flex-1 p-2">
            {active ? (
              <XTerm key={active} name={active} onEnded={onEnded} />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                <Button variant="outline" onClick={() => void create()}>
                  <Plus className="size-4" /> Open a terminal in this project
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <RenameDialog
        session={renaming}
        onClose={() => {
          setRenaming(null);
        }}
        onSaved={refresh}
      />
      <Dialog
        open={ending !== null}
        onOpenChange={(next) => {
          if (!next) setEnding(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End “{ending?.label}”?</DialogTitle>
            <DialogDescription>
              <code>{ending?.command}</code> is still running in it. Ending the session stops it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setEnding(null);
              }}
            >
              Keep it
            </Button>
            <Button variant="destructive" onClick={() => ending && void end(ending)}>
              End session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RenameDialog(props: {
  session: TerminalSession | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [label, setLabel] = useState("");
  const { session } = props;
  const save = async () => {
    if (!session || !label.trim()) return;
    await api("PATCH", `/api/terminals/${session.name}`, { label: label.trim() });
    await props.onSaved();
    props.onClose();
  };
  return (
    <Dialog
      open={session !== null}
      onOpenChange={(next) => {
        if (next) setLabel(session?.label ?? "");
        else props.onClose();
      }}
    >
      <DialogContent
        onOpenAutoFocus={() => {
          setLabel(session?.label ?? "");
        }}
      >
        <DialogHeader>
          <DialogTitle>Rename terminal</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Input
            aria-label="Terminal name"
            maxLength={40}
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
            }}
          />
          <DialogFooter className="mt-4">
            <Button type="submit">Rename</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

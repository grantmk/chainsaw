// Shared state for the terminal panel: which tab is showing, and opening tabs from any step.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { TerminalsResponse } from "../../shared/api.ts";
import { api } from "@/lib/api";

interface TerminalsContext {
  data: TerminalsResponse | undefined;
  active: string | null;
  setActive: (name: string | null) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Shows a session that was just created (by a hand-off or the + button). */
  show: (name: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const Context = createContext<TerminalsContext | null>(null);

export function TerminalsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["terminals"],
    queryFn: () => api<TerminalsResponse>("GET", "/api/terminals"),
    refetchInterval: 3000,
  });
  const [chosen, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["terminals"] });
  }, [queryClient]);

  const show = useCallback(
    async (name: string) => {
      await refresh();
      setActive(name);
      setOpen(true);
    },
    [refresh],
  );

  // Fall back to the first session when the chosen one is gone (ended elsewhere).
  const sessions = data?.sessions ?? [];
  const active = sessions.some((s) => s.name === chosen) ? chosen : (sessions[0]?.name ?? null);

  const value = useMemo(
    () => ({ data, active, setActive, open, setOpen, show, refresh }),
    [data, active, open, show, refresh],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTerminals(): TerminalsContext {
  const context = useContext(Context);
  if (!context) throw new Error("useTerminals needs <TerminalsProvider>");
  return context;
}

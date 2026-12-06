import { create } from "zustand";

export interface RecentRequest {
  requestId: string;
  method: string;
  path: string;
  at: string;
}

/** The last few API requests, shown in the debug menu so bug reports can include request IDs. */
export const useDebugStore = create<{
  requests: RecentRequest[];
  record(r: Omit<RecentRequest, "at">): void;
}>((set) => ({
  requests: [],
  record: (r) => {
    set((s) => ({
      requests: [{ ...r, at: new Date().toISOString() }, ...s.requests].slice(0, 20),
    }));
  },
}));

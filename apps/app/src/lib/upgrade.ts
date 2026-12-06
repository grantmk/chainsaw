import { create } from "zustand";

/** Set when the API answers 426: the root layout then shows the "please update" screen. */
export const useUpgradeStore = create<{ required: boolean; markRequired(): void }>((set) => ({
  required: false,
  markRequired: () => {
    set({ required: true });
  },
}));

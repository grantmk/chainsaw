import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App.tsx";
import { queryClient } from "./lib/query.ts";
import "./index.css";
// The app's own favicon, made on the Assistant's Look step (docs/adr/0045). Imported, so Vite serves
// it in development and fingerprints it in the build.
import favicon from "../../app/assets/images/favicon.png";

const icon = document.createElement("link");
icon.rel = "icon";
icon.type = "image/png";
icon.href = favicon;
document.head.append(icon);

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

// App identity: the one file to edit when starting a new app from chainsaw (docs/ARCHITECTURE.md).
// Everything else (Expo config, Tauri config, Kamal, emails, provisioning) reads from here.
import { defineConfig } from "@chainsaw/config";

export default defineConfig({
  name: "My App",
  description: "One line about what the app does.",
  // ios | android | macAppStore | macDirect | microsoftStore | windowsDirect | web
  // (the marketing site and admin dashboard are always included)
  destinations: [
    "ios",
    "android",
    "macAppStore",
    "macDirect",
    "microsoftStore",
    "windowsDirect",
    "web",
  ],
  slug: "my-app",
  scheme: "myapp",
  bundleId: "com.example.myapp",
  androidPackage: "com.example.myapp",
  windowsIdentity: "Example.MyApp",
  domains: {
    site: "example.com",
    app: "app.example.com",
    api: "api.example.com",
    admin: "admin.example.com",
    downloads: "downloads.example.com",
    media: "media.example.com",
    updates: "updates.example.com",
  },
  emailFrom: "My App <hello@example.com>",
  posthogRegion: "eu", // "us" | "eu": asked when the app is set up
  brand: { primary: "#4F46E5", background: "#FFFFFF" },
  servers: { staging: "server.example.com", production: "server.example.com" },
});

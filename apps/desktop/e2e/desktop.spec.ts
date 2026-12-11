/**
 * The built desktop app (Windows: WebView2), driven over the Chrome DevTools protocol. Run after
 * `pnpm --filter @chainsaw/desktop build --channel windows-direct --debug --no-bundle`, with the API,
 * worker and Mailpit up. WebView2 opens a debugging port when asked through
 * WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS; macOS's WKWebView has no such port, so this is Windows only.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";

const CDP_PORT = 9333;
// DESKTOP_EXE: test an installed build instead of the debug one.
const exe =
  process.env.DESKTOP_EXE ??
  fileURLToPath(new URL("../src-tauri/target/debug/desktop.exe", import.meta.url));
const envFile = new URL("../../../.env", import.meta.url);
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const mailpit =
  process.env.MAILPIT_URL ?? `http://localhost:${env.MAILPIT_UI_PORT ?? "8025"}/api/v1`;

test.skip(process.platform !== "win32" || !existsSync(exe), "needs the Windows debug build");

let app: ChildProcess | undefined;
let browser: Browser | undefined;

test.afterAll(async () => {
  await browser?.close();
  if (app?.pid) spawn("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
});

async function latestCode(to: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const list = (await (await fetch(`${mailpit}/messages`)).json()) as {
      messages: { ID: string; To: { Address: string }[] }[];
    };
    const message = list.messages.find((m) => m.To[0]?.Address === to);
    if (message) {
      const full = (await (await fetch(`${mailpit}/message/${message.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(full.Text)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email arrived for ${to}`);
}

async function connect(): Promise<Page> {
  for (let i = 0; i < 60; i++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(CDP_PORT)}`);
      const page = browser.contexts()[0]?.pages()[0];
      if (page) return page;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The desktop app's webview never opened its debugging port");
}

test("the desktop app signs in with an emailed code and stays signed in with its token", async () => {
  await fetch(`${mailpit}/messages`, { method: "DELETE" });
  app = spawn(exe, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${String(CDP_PORT)}`,
    },
  });
  const page = await connect();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await expect(page.getByText("This is the starting screen.", { exact: false })).toBeVisible();
  // It's the web build inside Tauri, from the desktop app's own origin.
  expect(new URL(page.url()).hostname).toBe("tauri.localhost");

  await page.getByTestId("open-sign-in").click();
  await page.getByTestId("email").fill("user@example.com");
  await page.getByTestId("send-code").click();
  await page.getByTestId("code").fill(await latestCode("user@example.com"));
  await page.getByTestId("verify").click();
  await expect(page.getByText("Hello, Sam User")).toBeVisible();

  // Signed in with the bearer token (the API's cookie isn't sent to another site), and it survives a reload.
  expect(await page.evaluate(() => localStorage.getItem("chainsaw.bearer"))).toBeTruthy();
  await page.reload();
  await expect(page.getByText("Hello, Sam User")).toBeVisible();

  await page.getByTestId("open-settings").click();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("settings-sign-in")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("chainsaw.bearer"))).toBeNull();
  expect(errors).toEqual([]);
});

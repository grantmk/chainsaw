import { expect, test } from "vitest";
import { apiUrlFor } from "./api-url.ts";

test("a phone on the same Wi-Fi reaches the API at the computer's address", () => {
  expect(apiUrlFor("http://localhost:3000", "192.168.1.20:8081", "android")).toBe(
    "http://192.168.1.20:3000",
  );
  expect(apiUrlFor("http://127.0.0.1:3000", "192.168.1.20:8081", "ios")).toBe(
    "http://192.168.1.20:3000",
  );
});

test("over the cable the phone's localhost is forwarded, so it stays", () => {
  expect(apiUrlFor("http://localhost:3000", "localhost:8081", "android")).toBe(
    "http://localhost:3000",
  );
});

test("through the app's tunnel (dev.<domain>), the API is its dev-api.<domain> twin", () => {
  expect(apiUrlFor("http://localhost:3000", "dev.example.com", "ios")).toBe(
    "https://dev-api.example.com",
  );
});

test("an address that isn't localhost is used as it is", () => {
  expect(apiUrlFor("https://api.example.com", "dev.example.com", "ios")).toBe(
    "https://api.example.com",
  );
});

test("something unreadable keeps the configured address instead of stopping the app", () => {
  expect(apiUrlFor("not a url", "192.168.1.20:8081", "android")).toBe("not a url");
  expect(apiUrlFor("http://localhost:3000", "[fe80::1%wlan0]:8081", "android")).toBe(
    "http://localhost:3000",
  );
});

test("the browser and a build without a development server keep the configured address", () => {
  expect(apiUrlFor("http://localhost:3000", "192.168.1.20:8081", "web")).toBe(
    "http://localhost:3000",
  );
  expect(apiUrlFor("http://localhost:3000", undefined, "android")).toBe("http://localhost:3000");
});

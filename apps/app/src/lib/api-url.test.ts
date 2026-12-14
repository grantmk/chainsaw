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

test("an address that isn't localhost (the tunnel's) is used as it is", () => {
  expect(apiUrlFor("https://dev-api.example.com", "dev.example.com", "ios")).toBe(
    "https://dev-api.example.com",
  );
});

test("the browser and a build without a development server keep the configured address", () => {
  expect(apiUrlFor("http://localhost:3000", "192.168.1.20:8081", "web")).toBe(
    "http://localhost:3000",
  );
  expect(apiUrlFor("http://localhost:3000", undefined, "android")).toBe("http://localhost:3000");
});

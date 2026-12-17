// Cloudflare for provisioning (docs/adr/0047): the app's zone and DNS records, through
// api.cloudflare.com/client/v4 with the saved account token.
import { z } from "zod";
import type { FetchLike } from "../keys/fake-fetch.ts";
import { ProvisionError } from "./engine.ts";

const API = "https://api.cloudflare.com/client/v4";

const envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).optional(),
  result: z.unknown().optional(),
});

export const zoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  name_servers: z.array(z.string()).default([]),
});
export type CloudflareZone = z.infer<typeof zoneSchema>;

export const recordSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  content: z.string(),
  proxied: z.boolean().optional(),
});
export type DnsRecord = z.infer<typeof recordSchema>;

export function cloudflare(accountId: string, token: string, fetch: FetchLike) {
  async function call<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown) {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ProvisionError(
        "Couldn't reach Cloudflare: check this computer's internet connection, then try again.",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProvisionError(
        "Cloudflare didn't let the saved key do this: edit the token on Cloudflare to add Zone · Zone · Edit and Zone · DNS · Edit, then try again.",
      );
    }
    const parsed = envelope.safeParse(await response.json().catch(() => null));
    if (!response.ok || !parsed.success || !parsed.data.success) {
      const said = parsed.success ? parsed.data.errors?.[0]?.message : undefined;
      throw new ProvisionError(
        said
          ? `Cloudflare said: ${said.replace(/\.$/, "")}.`
          : `Cloudflare answered ${String(response.status)}: try again in a minute.`,
      );
    }
    const result = schema.safeParse(parsed.data.result);
    if (!result.success) {
      throw new ProvisionError("Cloudflare sent something unexpected: try again in a minute.");
    }
    return result.data;
  }

  return {
    async findZone(domain: string): Promise<CloudflareZone | null> {
      const zones = await call(
        z.array(zoneSchema),
        "GET",
        `/zones?name=${encodeURIComponent(domain)}&account.id=${encodeURIComponent(accountId)}`,
      );
      return zones.find((zone) => zone.name === domain) ?? null;
    },
    addZone: (domain: string) =>
      call(zoneSchema, "POST", "/zones", {
        name: domain,
        account: { id: accountId },
        type: "full",
      }),
    records: (zoneId: string, name: string) =>
      call(
        z.array(recordSchema),
        "GET",
        `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`,
      ),
    addRecord: (zoneId: string, record: { type: string; name: string; content: string }) =>
      call(recordSchema, "POST", `/zones/${zoneId}/dns_records`, {
        ...record,
        proxied: false,
        ttl: 1,
        comment: "chainsaw: server",
      }),
    updateRecord: (
      zoneId: string,
      id: string,
      record: { type: string; name: string; content: string },
    ) =>
      call(recordSchema, "PATCH", `/zones/${zoneId}/dns_records/${id}`, {
        ...record,
        proxied: false,
      }),
  };
}

export type Cloudflare = ReturnType<typeof cloudflare>;

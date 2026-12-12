// The Assistant's own settings. These belong to whoever maintains this copy of the chainsaw
// template, not to the app being built (docs/adr/0027). Forks: put your affiliate links here.

export interface RegistrarLink {
  name: string;
  /** `{domain}` is replaced with the domain being checked. */
  url: string;
  /** True when the link carries an affiliate ID (shows the commission disclosure). */
  affiliate: boolean;
  note?: string;
}

export interface HostingLink {
  provider: "hetzner" | "digitalocean";
  name: string;
  /** The provider's price list. */
  url: string;
  /** True when the link carries an affiliate ID (shows the commission disclosure). */
  affiliate: boolean;
}

export interface AssistantConfig {
  /** First port tried; the next free one is used if it's taken. */
  port: number;
  registrars: RegistrarLink[];
  /** Price-list links on the Servers step, one per provider it supports. */
  hosts: HostingLink[];
}

export const assistantConfig: AssistantConfig = {
  port: 4870,
  /** Where "Register it" links go on the Details step. Order is display order. */
  registrars: [
    {
      name: "Namecheap",
      url: "https://www.namecheap.com/domains/registration/results/?domain={domain}",
      affiliate: false,
    },
    {
      name: "Porkbun",
      url: "https://porkbun.com/checkout/search?q={domain}",
      affiliate: false,
    },
    {
      name: "Cloudflare",
      url: "https://domains.cloudflare.com/?domain={domain}",
      affiliate: false,
      note: "at cost, no affiliate",
    },
  ],
  hosts: [
    {
      provider: "hetzner",
      name: "Hetzner",
      url: "https://www.hetzner.com/cloud",
      affiliate: false,
    },
    {
      provider: "digitalocean",
      name: "DigitalOcean",
      url: "https://www.digitalocean.com/pricing/droplets",
      affiliate: false,
    },
  ],
};

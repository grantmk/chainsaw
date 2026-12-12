import type { Site } from "./client.ts";

/** The site's Search Console property, best first: the Domain property covers every form. */
export function chooseProperty(sites: Site[], domain: string): Site | undefined {
  const wanted = [
    `sc-domain:${domain}`,
    `https://${domain}/`,
    `https://www.${domain}/`,
    `http://${domain}/`,
    `http://www.${domain}/`,
  ];
  const usable = sites.filter((s) => s.permissionLevel !== "siteUnverifiedUser");
  for (const url of wanted) {
    const found = usable.find((s) => s.siteUrl.toLowerCase() === url.toLowerCase());
    if (found) return found;
  }
  return undefined;
}

/** Search Console's "Users and permissions" page for a property. */
export function usersPageUrl(siteUrl: string): string {
  return `https://search.google.com/search-console/users?resource_id=${encodeURIComponent(siteUrl)}`;
}

/** Where to add a property when there is none yet. */
export const ADD_PROPERTY_URL = "https://search.google.com/search-console/welcome";

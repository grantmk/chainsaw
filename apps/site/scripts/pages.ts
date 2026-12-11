/**
 * The pages every app's marketing site starts with (docs/adr/0021). Created once by `pnpm site:up`;
 * after that they're content, edited in WordPress. The legal pages are drafts to finish before
 * launch (the provisioning agent drafts them from the app's answers, docs/PROVISIONING.md).
 */
import type { AppConfig } from "@chainsaw/config";

export interface SitePage {
  slug: string;
  title: string;
  content: (config: AppConfig) => string;
}

const paragraph = (text: string) => `<!-- wp:paragraph --><p>${text}</p><!-- /wp:paragraph -->`;
const heading = (text: string) =>
  `<!-- wp:heading --><h2 class="wp-block-heading">${text}</h2><!-- /wp:heading -->`;

export const SITE_PAGES: readonly SitePage[] = [
  {
    slug: "home",
    title: "Home",
    content: (c) =>
      [
        heading(`Why ${c.name}`),
        paragraph(`${c.description} Replace this with what makes ${c.name} worth installing.`),
      ].join("\n"),
  },
  {
    slug: "download",
    title: "Download",
    content: (c) =>
      [
        paragraph(`Get ${c.name} on every device.`),
        "<!-- wp:shortcode -->[chainsaw_app_links]<!-- /wp:shortcode -->",
        "<!-- wp:shortcode -->[chainsaw_download]<!-- /wp:shortcode -->",
      ].join("\n"),
  },
  {
    slug: "support",
    title: "Support",
    content: (c) =>
      paragraph(
        `Need help with ${c.name}? Email ${/<([^>]+)>/.exec(c.emailFrom)?.[1] ?? "us"}. If the app showed an error code (like ERR-3F9A1C2B), include it.`,
      ),
  },
  {
    slug: "privacy-policy",
    title: "Privacy Policy",
    content: (c) => paragraph(`Draft: ${c.name}'s privacy policy goes here before launch.`),
  },
  {
    slug: "terms",
    title: "Terms",
    content: (c) => paragraph(`Draft: ${c.name}'s terms of use go here before launch.`),
  },
];

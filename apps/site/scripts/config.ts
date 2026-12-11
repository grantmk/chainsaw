// `pnpm --filter @chainsaw/site config`: writes the plugin's site-config.json from chainsaw.config.ts.
import { writeFileSync } from "node:fs";
import appConfig from "../../../chainsaw.config.ts";
import { siteConfig } from "./site-config.ts";

const out = new URL("../mu-plugins/chainsaw-site/site-config.json", import.meta.url);
writeFileSync(out, `${JSON.stringify(siteConfig(appConfig), null, 2)}\n`);
console.log(`Wrote ${out.pathname}`);

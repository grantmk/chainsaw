// Browser-safe entry: the app identity schema and helpers, without the server env schema.
export {
  appConfigSchema,
  brandSchema,
  DESCRIPTION_MAX,
  DESTINATIONS,
  STORE_DESTINATIONS,
  STORE_NAME_MAX,
  type AppConfig,
  type Destination,
} from "./app-config.ts";
export * from "./identity.ts";
export * from "./template.ts";
export { appLinks, type AppLink } from "./links.ts";

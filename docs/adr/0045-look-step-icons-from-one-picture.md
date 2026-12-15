# 0045. The Look step: every icon made from one picture and the brand colours

- **Status:** Accepted
- **Date:** 2026-12-15

## Context

Step 4 of the Assistant, Look ("Brand colours, app icon and splash screen"), was a placeholder. An app built from chainsaw shipped the template's icons: Expo's default images in `apps/app/assets/images/`, Expo's layered Icon Composer icon for iPhone (`assets/expo.icon`), and Tauri's default desktop set in `apps/desktop/src-tauri/icons/`. Changing them meant knowing about a dozen files across three tools and their size, opacity and safe-zone rules. The owner never types commands ([0037](0037-owner-runs-everything-from-the-assistant.md)), so this had to be a page.

The brand colours were already in `chainsaw.config.ts` (`brand.primary`, `brand.background`), read by the app's theme, the splash screen and Android's adaptive icon, but nothing on the Assistant edited them.

## Decision

1. **One square picture is the source of every icon**: `apps/app/assets/brand/icon.png` (at least 1024 × 1024) or `icon.svg`. It sits in the app's own folder ([0031](0031-copied-template-with-ownership-split.md)), so template updates never replace it.
2. **`makeIcons` in `tools/chainsaw/src/look/`** makes the rest from it and the brand colours, and the Assistant runs it whenever the picture or the colours change (`chainsaw icons` runs it for agents and scripts):
   - Expo's files in `apps/app/assets/images/`, drawn with **sharp**: `icon.png` (1024, opaque, the background colour behind see-through parts, as the App Store requires), Android's adaptive layers (the picture in the middle 72 of 108 units, which a launcher always shows; a solid background layer), a monochrome layer for themed icons (the picture's outline, or for an opaque picture, everything that differs from its corner colour), `splash-icon.png` and a 48-pixel `favicon.png`. Expo's prebuild makes every platform size from these, as before.
   - The desktop set with **Tauri's own `tauri icon`** (`@tauri-apps/cli`'s `run`), into `apps/desktop/src-tauri/icons/`, now app-owned too.
   - Once the app has its own picture, `app.config.ts` points iPhone at `images/icon.png` instead of the template's Icon Composer icon.
3. **The Look page** has a picture chooser, the two colours (a colour picker and a hex field each, saved to `chainsaw.config.ts`), and previews served from the made files: iPhone, Android (round mask over the background colour), the opening screen and a browser tab. A picture that won't make good icons (not PNG or SVG, not square, too small) is turned down with the reason, and nothing is saved.
4. **The step is done** when the app has its own picture. The colours have working defaults, so they don't hold the step back.

## Alternatives considered

- **Expo's prebuild alone.** It resizes `icon.png` for each platform, but doesn't make Android's adaptive layers, the monochrome layer or the desktop set, and doesn't flatten a see-through picture for the App Store.
- **Tauri's `tauri icon` for everything.** It makes Tauri's own mobile folders, not Expo's files, and doesn't use the brand colours.
- **Icon-generator websites or Expo's Icon Composer.** Manual, outside the Assistant, and Icon Composer needs a Mac.
- **jimp** (pure JavaScript, already a dependency of Expo's tools). Slower and can't draw SVG; sharp ships prebuilt binaries for Windows, macOS and Linux and needs no install script.

## Consequences

- The template itself has no picture, so the Look step shows "to do" there, and the template's icons stay as they are.
- A picture made for iPhone (artwork to the edges) loses its corners on Android's circle; the page says to keep the important part away from the edges.
- On Windows, `tauri icon` sometimes failed to write its subfolders over its own earlier output, so it writes into a fresh temporary folder that is then copied into place.
- Store screenshots, the marketing site's logo and the admin's favicon aren't covered yet.

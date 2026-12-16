# 0046. Store screenshots in device frames, and the app's icon on the marketing site and admin

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

[0045](0045-look-step-icons-from-one-picture.md) made every app and desktop icon from one picture, and left three places out: store screenshots, the marketing site's logo and the admin's favicon.

The owner decided on 2026-12-15 that the screenshots themselves are the app's agent's job: only it knows the app's screens, and it can drive the simulator, emulator and web build. chainsaw only has to provide the newest device frame and a way to put a screenshot in it.

Frames found:

- **react-mockframe** (npm, MIT, updated October 2026): iPhone 18 Pro and 17, Pixel 10, Galaxy S25, iPad Pro and Mini, MacBook Pro. The frames are drawn in CSS from Apple's published bezel measurements, with no Apple artwork, so the licence covers them.
- **device-frames-media** (PNG frames with masks and screen offsets for dozens of devices): no licence, so nothing may be copied from it.
- **bunlongheng/frames** (MIT): Apple devices only, no model names, PNGs of unstated origin.
- **fastlane frameit**: needs Ruby and ImageMagick, and its frames stop at the iPhone 14 generation.

## Decision

1. **`chainsaw frame <png...> --size <size>`** (`tools/chainsaw/src/look/frame.ts`) renders react-mockframe's frame around each screenshot with React's server renderer, then captures it with headless Chromium (Playwright, already used for the e2e tests). The frame sits on the brand's main colour, with an optional caption above it in the icon background colour. The output is the size each store asks for:

   | Size | Pixels | Frame |
   | --- | --- | --- |
   | `app-store-iphone` | 1320 × 2868 (6.9", the one size Apple requires) | iPhone 18 Pro |
   | `app-store-ipad` | 2064 × 2752 (13") | iPad Pro |
   | `play-phone` | 1080 × 1920 (9:16) | Pixel 10 |
   | `mac-app-store` | 2880 × 1800 (16:10) | MacBook Pro |

   `--device` and `--color` pick any other frame and colour the package has. Newer devices arrive with package updates.
2. **The kickoff skill's last step** tells the app's agent to take the screenshots with Maestro or Playwright, frame them, write captions from the spec, and show the owner. `docs/PUBLISHING.md` says the same.
3. **The marketing site:** `makeIcons` also writes `apps/site/theme/assets/icon.png` (512, see-through kept) and `apple-touch-icon.png` (180, on the background colour) into the app-owned theme. The must-use plugin shows the icon beside the site's name and adds the icon links. If someone sets WordPress's own Site Icon or Logo in wp-admin, the plugin leaves them alone.
4. **The admin** imports the app's `favicon.png` in `main.tsx`, so Vite serves it in development and fingerprints it in the build. A `<link>` to the file from `index.html` worked only in the build: the dev server served the page instead.

## Consequences

- The frames look like the newest devices without our repo holding anyone's artwork. They are drawings, not photographs.
- The site's logo is the app icon at 32 pixels. A wordmark logo needs WordPress's own Logo setting.
- The site's e2e tests run one at a time, because the icon test adds stand-in files to the theme folder and removes them after.

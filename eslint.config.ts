// Shared ESLint flat config for the whole monorepo (ESLint finds it from any package).
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/.expo/**",
      "**/expo-env.d.ts",
      "**/.maestro/**",
      "**/test-results/**",
      "**/playwright-report/**",
      // Shadcn Admin Kit and shadcn/ui, copied in by the shadcn CLI (docs/adr/0024): vendor code we
      // update from upstream, not code we write.
      "apps/admin/src/components/**",
      "apps/admin/src/hooks/**",
      // The WordPress plugin's browser script, served as-is by WordPress (CLAUDE.md exceptions).
      "apps/site/mu-plugins/**",
      // Rust build output and Tauri's generated files.
      "apps/desktop/src-tauri/target/**",
      "apps/desktop/src-tauri/gen/**",
    ],
  },
  js.configs.recommended,
  // Type-aware rules: no `any`, written or leaking in from a library (no-unsafe-*).
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-explicit-any": "error",
      // Numbers read fine in messages; objects and unions with undefined still don't.
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      // Prefix with _ to mark intentionally unused (e.g. Express's 4-argument error handler).
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  // Tests: mocks are unbound by design, async stubs needn't await, and `t?.stop()` in afterAll
  // guards a beforeAll that failed.
  {
    files: ["**/*.test.ts", "**/test/**/*.ts", "**/e2e/**/*.ts"],
    rules: {
      "@typescript-eslint/unbound-method": "off",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
    },
  },
  // React: hooks rules catch the bugs agents most often write (stale deps, conditional hooks).
  {
    files: [
      "apps/app/**/*.{ts,tsx}",
      "apps/assistant/src/**/*.tsx",
      "apps/admin/src/**/*.tsx",
      "packages/emails/**/*.tsx",
    ],
    ...reactHooks.configs.flat["recommended-latest"],
    languageOptions: { globals: { ...globals.browser } },
  },
  prettier,
);

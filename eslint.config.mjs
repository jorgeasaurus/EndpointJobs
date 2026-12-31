import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";

const production = ["src/**/*.{ts,tsx}", "scripts/**/*.ts"];
const tests = ["**/*.test.{ts,tsx}", "scripts/audits/**", "scripts/audit-user-stories*", "tests/**", "e2e/**"];

// Files that are mostly reviewed data. Their length is the data, not logic.
const dataTables = [
  "scripts/job-refresh/providers/{workday-sites,curated-jobs,curated-linkedin-jobs}.ts",
  "src/lib/{job-taxonomy,map-location,metro-areas}.ts"
];

const size = (max) => ["error", { max, skipBlankLines: true, skipComments: true }];

const eslintConfig = [
  ...nextVitals,
  ...nextTypescript,
  {
    // .claude/** holds vendored agent skills, not app code.
    ignores: [".next/**", "node_modules/**", "out/**", "dist/**", "coverage/**", "public/maplibre/**", ".claude/**"]
  },
  // An unused disable comment hides a rule that no longer needs hiding.
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    // Guardrails for generated code: keep each unit small enough to review, and make
    // the compiler, not a cast or a default branch, prove that every case is handled.
    files: production,
    ignores: tests,
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      complexity: ["error", 10],
      "max-depth": ["error", 3],
      "max-lines": size(400),
      "max-lines-per-function": size(60),
      "max-nested-callbacks": ["error", 3],
      "max-params": ["error", 4],
      "no-else-return": ["error", { allowElseIf: false }],
      "no-nested-ternary": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "@typescript-eslint/switch-exhaustiveness-check": ["error", {
        allowDefaultCaseForExhaustiveSwitch: false,
        considerDefaultExhaustiveForUnions: false,
        requireDefaultForNonUnion: true
      }],
      "no-restricted-syntax": ["error",
        {
          selector: "TSAsExpression > TSAsExpression",
          message: "A chained assertion launders a type. Parse the value instead."
        },
        {
          selector: "TSTypePredicate",
          message: "A hand-written type guard is an unchecked cast. Parse with zod, or narrow a tagged union."
        }
      ]
    }
  },
  // One component reads as one screen of markup, so it gets a larger budget.
  { files: ["src/**/*.tsx"], ignores: tests, rules: { "max-lines-per-function": size(150) } },
  { files: dataTables, rules: { "max-lines": "off" } }
];

export default eslintConfig;

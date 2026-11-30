import { defineConfig } from "vitest/config";

// The refresh budget panel times Lua refreshes: it runs alone, after every other test file.
const BUDGET_PANEL = "addon/test/preciseLua.test.ts";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "tests", include: ["addon/test/**/*.test.ts", "tools/**/*.test.ts"], exclude: ["**/node_modules/**", BUDGET_PANEL], sequence: { groupOrder: 0 } } },
      { test: { name: "budget", include: [BUDGET_PANEL], sequence: { groupOrder: 1 } } },
    ],
  },
});

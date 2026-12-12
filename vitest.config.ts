/// <reference types="vitest/config" />

import { getViteConfig } from "astro/config";

export default getViteConfig({
  resolve: {
    alias: {
      "@": decodeURIComponent(new URL("./src", import.meta.url).pathname)
    }
  },
  test: {
    environment: "node",
    dir: "tests/unit",
    include: ["**/*.test.ts"]
  }
});

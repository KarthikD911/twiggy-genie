import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
    // Integration files share one hosted catalogue. One checkout test briefly
    // closes R001, which would break Genie carts that use D0001 or D0005.
    fileParallelism: false,
  },
});

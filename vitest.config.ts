import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/api/setup-global.ts"],
    // os testes da API compartilham um banco: um arquivo por vez
    fileParallelism: false,
  },
});

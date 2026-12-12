// Tests run with the repo root's vitest: npx vitest run --root container/mcp-servers/checkin
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});

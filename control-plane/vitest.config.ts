import {defineConfig} from 'vitest/config';
export default defineConfig({test:{environment:'node',include:['control-plane/tests/**/*.test.ts','tests/**/*.test.ts'],pool:'forks',fileParallelism:false,globalSetup:['./tests/support/postgres-setup.ts'],testTimeout:20000,hookTimeout:60000}});

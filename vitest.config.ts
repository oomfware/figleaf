import { gjs } from '@oomfware/vitest-plugin-gjs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [gjs()],
	test: {
		include: ['src/**/*.test.ts'],
	},
});

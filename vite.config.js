import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the front end only. To run the API functions locally as well,
// use `npx netlify dev` (see README.md).
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist' },
});

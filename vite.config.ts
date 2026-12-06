import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 16384,
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules\/(react|react-dom|scheduler)\//,
              priority: 30,
            },
            {
              name: 'lucide-icons',
              test: /node_modules\/lucide-react/,
              minShareCount: 2,
              priority: 20,
            },
            {
              name: 'viewer-shared',
              test: /src\/(components\/FormatEncodingControls|utils\/(clipboard|highlightText|domSearch))/,
              minShareCount: 2,
              priority: 15,
            },
          ],
        },
      },
    },
  },
});

import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  entry: ['src/index.html', 'src/styles/main.css'],
  project: ['src/**/*.{ts,css}', 'e2e/**/*.ts'],
  ignoreBinaries: [
    'cz', // commitizen CLI
  ],
  ignoreExportsUsedInFile: true,
};

export default config;

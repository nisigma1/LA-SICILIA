import { build } from 'esbuild';
const release = process.argv.includes('--release');
const localEdition = process.argv.includes('--la-offline');
const installerQa = process.argv.includes('--la-installer-qa');
if (installerQa && (!release || !localEdition)) throw Error('Offline QA requires the release-mode LA offline bundle');
await build({
  entryPoints: { main: 'electron/main/index.ts', preload: 'electron/preload/index.ts' },
  outdir: 'dist-electron', outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['electron', 'better-sqlite3'], sourcemap: !release,
  define: { FOX_RELEASE: String(release), LA_OFFLINE_EDITION: String(localEdition), LA_INSTALLER_QA: String(installerQa) },
  minifySyntax: release,
});

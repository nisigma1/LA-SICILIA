import { build } from 'esbuild';
import {validateUpdateConfig} from '../electron/main/laUpdateProtocol.ts';
const release = process.argv.includes('--release');
const localEdition = process.argv.includes('--la-offline');
const installerQa = process.argv.includes('--la-installer-qa');
const receiptPrinting = localEdition && (!installerQa || process.argv.includes('--la-receipt-printing'));
const feedSigning = process.argv.includes('--la-update-feed');
const update = (feedSigning || process.argv.includes('--la-update-release'))
  ? validateUpdateConfig({feed:process.env.LA_UPDATE_FEED_URL, publicKey:process.env.LA_UPDATE_PUBLIC_KEY,
      signer:feedSigning ? null : process.env.FOX_SIGNER_SUBJECT, sequence:Number(process.env.LA_UPDATE_SEQUENCE)})
  : null;
if (installerQa && (!release || !localEdition)) throw Error('Offline QA requires the release-mode LA offline bundle');
if(update && (!release || !localEdition || installerQa)) throw Error('Updates require the packaged LA SICILIA release');
await build({
  entryPoints: { main: 'electron/main/index.ts', preload: 'electron/preload/index.ts' },
  outdir: 'dist-electron', outExtension: { '.js': '.cjs' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['electron', 'better-sqlite3'], sourcemap: !release,
  define: { FOX_RELEASE: String(release), LA_OFFLINE_EDITION: String(localEdition), LA_INSTALLER_QA: String(installerQa), LA_RECEIPT_PRINTING: String(receiptPrinting), LA_DESKTOP_UPDATE: JSON.stringify(update) },
  minifySyntax: release,
});

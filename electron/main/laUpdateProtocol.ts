import {createPublicKey, verify} from 'node:crypto';

export const laUpdateAppId = 'com.malerastudio.lasicilia.pos';
export const laUpdateSchema = 11;
export const laUpdateReleaseBase = 'https://github.com/nisigma1/LA-SICILIA/releases';
export const maxUpdateBytes = 300 * 1024 * 1024;
export const maxDescriptorBytes = 16 * 1024;

export interface LaUpdateConfig {
  feed: string;
  publicKey: string;
  signer: string | null;
  sequence: number;
}

export interface LaUpdateDescriptor {
  format: 1;
  appId: typeof laUpdateAppId;
  schema: typeof laUpdateSchema;
  sequence: number;
  commit: string;
  sourceSha256: string;
  version: string;
  url: string;
  bytes: number;
  sha256: string;
}

function httpsUrl(value: unknown): URL {
  if (typeof value !== 'string' || value.length > 2048) throw Error('Invalid update URL');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw Error('Untrusted update URL');
  return url;
}

export function validateUpdateConfig(config: LaUpdateConfig): LaUpdateConfig {
  httpsUrl(config.feed);
  if (!Number.isSafeInteger(config.sequence) || config.sequence < 1 ||
      (config.signer !== null && (typeof config.signer !== 'string' || !config.signer.trim() || config.signer.length > 512)) ||
      (config.signer === null && config.feed !== `${laUpdateReleaseBase}/latest/download/la-sicilia-update.json`) ||
      typeof config.publicKey !== 'string' || config.publicKey.length > 1024 ||
      !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(config.publicKey) ||
      createPublicKey(config.publicKey).asymmetricKeyType !== 'ed25519') throw Error('Invalid LA SICILIA update configuration');
  return config;
}

export function readUpdateDescriptor(raw: Buffer, config: LaUpdateConfig): LaUpdateDescriptor {
  if (raw.length > maxDescriptorBytes) throw Error('Update descriptor too large');
  const envelope = JSON.parse(raw.toString('utf8'));
  if (!envelope || typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(envelope.payload) ||
      !/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature)) throw Error('Invalid update signature envelope');
  const payload = Buffer.from(envelope.payload, 'base64');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (!verify(null, payload, config.publicKey, signature)) throw Error('Update signature failed');
  const info = JSON.parse(payload.toString('utf8')) as LaUpdateDescriptor;
  if (!info || info.format !== 1 || info.appId !== laUpdateAppId || info.schema !== laUpdateSchema ||
      !Number.isSafeInteger(info.sequence) || info.sequence < 1 ||
      typeof info.commit !== 'string' || !/^[a-f0-9]{40}$/.test(info.commit) ||
      typeof info.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(info.sourceSha256) ||
      typeof info.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(info.sha256) ||
      typeof info.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(info.version) ||
      !Number.isSafeInteger(info.bytes) || info.bytes < 1024 || info.bytes > maxUpdateBytes) throw Error('Invalid LA SICILIA update descriptor');
  const asset = httpsUrl(info.url);
  if (asset.origin !== httpsUrl(config.feed).origin ||
      !asset.pathname.endsWith(`/LA-SICILIA-MALERA-POS-Setup-${info.version}-x64.exe`)) throw Error('Unexpected LA SICILIA installer URL');
  if (config.signer === null && asset.href !== `${laUpdateReleaseBase}/download/la-update-${info.sequence}/LA-SICILIA-MALERA-POS-Setup-${info.version}-x64.exe`)
    throw Error('Unexpected LA SICILIA release channel');
  return info;
}

import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { b64, scopeSchema, sha256, suite } from '../shared/protocol.ts';
import type { Scope } from '../shared/protocol.ts';
import { walletSettings } from './payments.ts';

export type Settings = ReturnType<typeof settings>;

export function settings(env: NodeJS.ProcessEnv, forcedMode?: string) {
  const scope = scopeSchema.parse({
    mode: forcedMode ?? env.PAYMENT_MODE ?? 'demo',
    issuer: env.ISSUER_ID ?? 'blindpost',
    inbox: env.INBOX_ID ?? 'research-qa',
    epoch: env.CREDIT_EPOCH ?? 'build-weekend',
  });
  const port = z.coerce.number().int().min(1).max(65535).parse(env.PORT ?? 3000);
  const host = z.enum(['127.0.0.1', '0.0.0.0', '::1']).parse(env.HOST ?? '127.0.0.1');
  const origin = env.APP_ORIGIN ?? (env.CODEX_PREVIEW_HOST ? `https://${env.CODEX_PREVIEW_HOST}` : `http://localhost:${port}`);
  const url = new URL(origin);
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('Set APP_ORIGIN to an HTTP(S) origin without a path');
  const validUntil = Date.parse(env.CREDIT_VALID_UNTIL ?? '2027-03-01T00:00:00Z');
  if (!Number.isSafeInteger(validUntil) || validUntil <= 0) throw new Error('Set CREDIT_VALID_UNTIL to a valid ISO date');
  const minConfirmations = z.coerce.number().int().min(1).max(30).parse(env.MIN_CONFIRMATIONS ?? 1);
  const adminSecret = z.string().min(24).max(512).regex(/^[\x21-\x7e]+$/).optional().parse(env.ADMIN_SECRET || undefined);
  const root = resolve(env.DATA_DIR ?? '.blindpost');
  return {
    scope, port, host, origin, validUntil, minConfirmations, adminSecret,
    directory: join(root, scope.mode, scope.issuer, scope.inbox, scope.epoch),
    dist: resolve(env.UI_DIR ?? 'dist'),
    wallet: walletSettings(env),
  };
}

// Publish a complete private file atomically even if two workers start together.
function storeIfAbsent(path: string, content: Uint8Array | string) {
  const temp = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  writeFileSync(temp, content, { mode: 0o600, flag: 'wx' });
  try {
    try { linkSync(temp, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  } finally {
    unlinkSync(temp);
  }
}

export async function loadIssuer(directory: string, scope: Scope, configuredSecret?: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const keyPath = join(directory, 'issuer.pkcs8');
  if (!existsSync(keyPath)) {
    if (existsSync(join(directory, 'inbox.sqlite'))) throw new Error('Restore the issuer key for this database before starting');
    const generated = await suite.generateKey({ modulusLength: 3072, publicExponent: Uint8Array.of(1, 0, 1) });
    storeIfAbsent(keyPath, new Uint8Array(await crypto.subtle.exportKey('pkcs8', generated.privateKey)));
  }
  const key = await crypto.subtle.importKey('pkcs8', new Uint8Array(readFileSync(keyPath)),
    { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['sign']);
  const { n, e } = await crypto.subtle.exportKey('jwk', key);
  const verifyKey = await crypto.subtle.importKey('jwk', { kty: 'RSA', n, e, ext: true },
    { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify']);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey('spki', verifyKey));

  const secretPath = join(directory, 'admin.secret');
  if (!configuredSecret && !existsSync(secretPath)) storeIfAbsent(secretPath, b64(randomBytes(32)) + '\n');
  const secret = configuredSecret ?? readFileSync(secretPath, 'utf8').trim();
  return { key, verifyKey, scope, publicKey: b64(publicBytes), keyId: b64(await sha256(publicBytes)), secret, secretPath };
}

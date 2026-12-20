import { RSABSSA } from '@cloudflare/blindrsa-ts';
import { base64urlnopad } from '@scure/base';
import { z } from 'zod';

export const suite = RSABSSA.SHA384.PSS.Randomized();
export const ALGORITHM = 'RSABSSA-SHA384-PSS-Randomized';
export const RSA_BYTES = 384;
export const PRICE_ZAT = 100_000;
export const MAX_MESSAGE_BYTES = 2_000;
export const MAX_CREDENTIAL_BYTES = 4_096;
export const INVOICE_TTL = 30 * 60 * 1000;
export const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);
export const mode = z.enum(['demo', 'testnet']);
export const scopeSchema = z.strictObject({ mode, issuer: id, inbox: id, epoch: id });
export type Scope = z.infer<typeof scopeSchema>;
export const configSchema = z.strictObject({
  ...scopeSchema.shape,
  algorithm: z.literal(ALGORITHM),
  keyId: z.string().length(43),
  publicKey: z.string().max(800),
  validUntil: z.number().int().positive(),
  priceZat: z.literal(PRICE_ZAT),
  invoiceMs: z.literal(INVOICE_TTL),
  minConfirmations: z.number().int().positive(),
});
export type PublicConfig = z.infer<typeof configSchema>;

export const credentialSchema = z.strictObject({
  version: z.literal(1),
  keyId: z.string().length(43),
  preparedMessage: z.string().max(384),
  signature: z.string().length(512),
});
export type Credential = z.infer<typeof credentialSchema>;

export type Invoice = {
  orderId: string;
  address: string;
  amount: string;
  memo: string;
  uri: string;
  expiresAt: number;
};
export type PaymentStatus = 'awaiting' | 'confirming' | 'confirmed' | 'issued' | 'expired' | 'unavailable';
export type OrderStatus = { state: PaymentStatus; confirmations: number };

export const b64 = (bytes: Uint8Array) => base64urlnopad.encode(bytes);
export function bytes(value: string, length?: number): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url');
  const data = new Uint8Array(base64urlnopad.decode(value));
  if (b64(data) !== value || (length !== undefined && data.length !== length)) {
    throw new Error('Invalid base64url length or encoding');
  }
  return data;
}
export async function sha256(data: BufferSource): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}
export const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

function scopedFields(scope: Scope) {
  return [scope.mode, scope.issuer, scope.inbox, scope.epoch];
}
export function canonicalToken(scope: Scope, serial: string) {
  bytes(serial, 32);
  return utf8.encode(JSON.stringify(['blindpost/v1', ...scopedFields(scope), serial]));
}
export function parsePrepared(prepared: Uint8Array) {
  if (prepared.length < 80 || prepared.length > 280) throw new Error('Invalid prepared message size');
  const data = prepared.subarray(32);
  const [, modeValue, issuer, inbox, epoch, serial] = z.tuple([
    z.literal('blindpost/v1'), mode, id, id, id, z.string().length(43),
  ]).parse(JSON.parse(decoder.decode(data)));
  const scope = { mode: modeValue, issuer, inbox, epoch };
  if (b64(canonicalToken(scope, serial)) !== b64(data)) {
    throw new Error('Noncanonical credit');
  }
  return { scope, serial };
}
export function sameScope(a: Scope, b: Scope) {
  return scopedFields(a).every((value, i) => value === scopedFields(b)[i]);
}
export function creditFingerprint(scope: Scope, serial: string) {
  return sha256(utf8.encode(JSON.stringify(['blindpost-spend/v1', ...scopedFields(scope), serial])));
}

export async function importPublicKey(config: PublicConfig) {
  if (config.algorithm !== ALGORITHM) throw new Error('Unsupported issuer key');
  const spki = bytes(config.publicKey);
  if (b64(await sha256(spki)) !== config.keyId) throw new Error('Issuer key fingerprint does not match');
  const key = await crypto.subtle.importKey('spki', spki, { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify']);
  const algorithm = key.algorithm as RsaHashedKeyAlgorithm;
  if (algorithm.modulusLength !== RSA_BYTES * 8 || b64(algorithm.publicExponent) !== 'AQAB') {
    throw new Error('Unsupported issuer key parameters');
  }
  return key;
}

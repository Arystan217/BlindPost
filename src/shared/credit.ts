import { b64, bytes, canonicalToken, importPublicKey, random, RSA_BYTES, sha256, suite } from './protocol.ts';
import type { Credential, PublicConfig } from './protocol.ts';

export type PendingCredit = {
  config: PublicConfig;
  prepared: string;
  inverse: string;
  blinded: string;
  secret: string;
};

export async function prepareCredit(config: PublicConfig): Promise<PendingCredit> {
  const key = await importPublicKey(config);
  const prepared = suite.prepare(canonicalToken(config, b64(random(32))));
  const { blindedMsg, inv } = await suite.blind(key, prepared);
  return { config, prepared: b64(prepared), inverse: b64(inv), blinded: b64(blindedMsg), secret: b64(random(32)) };
}
export async function orderRequest(pending: PendingCredit) {
  return { keyId: pending.config.keyId, blinded: pending.blinded, recoveryHash: b64(await sha256(bytes(pending.secret, 32))) };
}
export async function finalizeCredit(pending: PendingCredit, blindSignature: string): Promise<Credential> {
  const key = await importPublicKey(pending.config);
  const prepared = bytes(pending.prepared);
  const signature = await suite.finalize(key, prepared, bytes(blindSignature, RSA_BYTES), bytes(pending.inverse, RSA_BYTES));
  if (!(await suite.verify(key, signature, prepared))) throw new Error('Credit signature failed verification');
  return { version: 1, keyId: pending.config.keyId, preparedMessage: pending.prepared, signature: b64(signature) };
}

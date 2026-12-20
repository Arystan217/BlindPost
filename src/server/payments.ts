import { readFileSync } from 'node:fs';
import { bech32m } from '@scure/base';
import { z } from 'zod';
import { b64, PRICE_ZAT, utf8 } from '../shared/protocol.ts';

// A disposable Orchard-only testnet address used exclusively to render example requests.
export const DEMO_ADDRESS = 'utest1h7qs3n5gzxcuny0mntl78fal0fyzk568q23n4l4ff5kpl6nvtt4ya9tyh5h8xx5fnpj7m92uul3n99sn87vxh0uahdvly4t48um3narv';
const MEMO = /^BP1:[A-Za-z0-9_-]{22}$/;
const integer = z.number().int().nonnegative();
const hash = z.string().regex(/^[0-9a-f]{64}$/);

export type PaymentTarget = { address: string; height: number };
export type PaymentOrder = {
  address: string;
  memo: string;
  amount: number;
  height: number;
  expiresAt: number;
};
export type Payment = {
  network: 'demo' | 'testnet';
  txid: string;
  pool: 'orchard' | 'ironwood';
  index: number;
  amount: number;
  height: number;
  confirmations: number;
};
export interface PaymentSource {
  target(): Promise<PaymentTarget>;
  inspect(order: PaymentOrder): Promise<Payment | null>;
}

export function testnetUa(address: string) {
  const decoded = bech32m.decode(address, 256);
  if (decoded.prefix !== 'utest' || address !== address.toLowerCase() || decoded.words.length < 90) {
    throw new Error('Expected a canonical testnet Unified Address');
  }
  return address;
}
export function formatAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Invalid zatoshi amount');
  const value = BigInt(amount);
  const fraction = String(value % 100_000_000n).padStart(8, '0').replace(/0+$/, '');
  return String(value / 100_000_000n) + (fraction ? '.' + fraction : '');
}
export function paymentUri(address: string, amount: number, memo: string) {
  if (!MEMO.test(memo)) throw new Error('Invalid invoice memo');
  return `zcash:${testnetUa(address)}?amount=${formatAmount(amount)}&memo=${b64(utf8.encode(memo))}&label=BlindPost`;
}

const noteSchema = z.object({
  txid: hash,
  pool: z.enum(['orchard', 'ironwood']),
  outindex: integer.max(0xffff_ffff),
  category: z.literal('receive'),
  change: z.literal(false),
  outgoing: z.literal(false),
  status: z.enum(['waiting', 'mined']),
  confirmations: integer,
  walletconflicts: z.array(hash).length(0),
  amountZat: integer,
  address: z.string(),
  memo: z.string().regex(/^(?:[0-9a-fA-F]{2}){1,512}$/),
  memoStr: z.string().optional(),
  blockheight: integer.optional(),
  blocktime: integer.optional(),
  blockhash: hash.optional(),
});
type Note = z.infer<typeof noteSchema>;

export function matchNote(raw: unknown, order: PaymentOrder, target: PaymentTarget, network: Payment['network']): Payment | null {
  const parsed = noteSchema.safeParse(raw);
  if (!parsed.success) return null;
  const note = parsed.data;
  if (note.address !== target.address || order.address !== target.address || note.amountZat !== order.amount) return null;
  const expectedMemo = Buffer.from(order.memo, 'utf8');
  const memo = Buffer.from(note.memo, 'hex');
  if (!memo.subarray(0, expectedMemo.length).equals(expectedMemo) ||
      memo.subarray(expectedMemo.length).some(byte => byte !== 0) ||
      (note.memoStr !== undefined && note.memoStr !== order.memo)) return null;

  if (!hasEligibleHeight(note, order, target)) return null;
  return {
    network, txid: note.txid, pool: note.pool, index: note.outindex, amount: note.amountZat,
    height: note.blockheight ?? 0, confirmations: note.confirmations,
  };
}
function hasEligibleHeight(note: Note, order: PaymentOrder, target: PaymentTarget) {
  if (note.status === 'waiting') return note.confirmations === 0 && note.blockheight === undefined && note.blockhash === undefined;
  const height = note.blockheight;
  return height !== undefined && height > order.height && height <= target.height &&
    note.blockhash !== undefined && note.blocktime !== undefined && note.blocktime > 0 &&
    note.blocktime * 1000 <= order.expiresAt && note.confirmations === target.height - height + 1;
}

export class DemoPayments implements PaymentSource {
  async target() { return { address: DEMO_ADDRESS, height: 1 }; }
  async inspect() { return null; }
  async simulate(order: PaymentOrder, confirmations: number, txid: string, now: number) {
    const target = { address: DEMO_ADDRESS, height: 1 + confirmations };
    const event = {
      txid, pool: 'orchard', outindex: 0, category: 'receive', change: false, outgoing: false,
      status: 'mined', confirmations, walletconflicts: [], blockhash: '0'.repeat(64), blockheight: 2,
      blocktime: Math.floor(now / 1000), address: DEMO_ADDRESS, amountZat: PRICE_ZAT,
      memo: Buffer.from(order.memo).toString('hex').padEnd(1024, '0'), memoStr: order.memo,
    };
    return matchNote(event, order, target, 'demo');
  }
}

type WalletRpcSettings = { url?: string; user?: string; password?: string; cookieFile?: string; address?: string };
const rpcEnvelope = z.object({ id: z.literal('blindpost'), result: z.unknown(), error: z.unknown().optional() });
const chainSchema = z.object({
  chain: z.literal('test'), blocks: integer.positive(), headers: integer.positive(),
  initialblockdownload: z.literal(false), warnings: z.literal('').optional(),
});
const addressSchema = z.object({
  address: z.string(), ismine: z.literal(true), isvalid_orchard: z.literal(true),
  receiver_types: z.tuple([z.literal('orchard')]),
});
const walletSchema = z.object({ fetch_memos: z.literal(true).optional() });

async function rpc(config: WalletRpcSettings, method: string, params: unknown[] = []) {
  const url = new URL(config.url ?? 'http://127.0.0.1:18232/');
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) throw new Error('Wallet RPC must use local loopback');
  const credential = config.cookieFile
    ? readFileSync(config.cookieFile, 'utf8').trim()
    : config.user && config.password && !config.user.includes(':') ? `${config.user}:${config.password}` : '';
  if (!/^[^:\r\n]+:[^\r\n]+$/.test(credential)) throw new Error('Wallet RPC authentication is missing');
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
    headers: { Authorization: 'Basic ' + Buffer.from(credential).toString('base64'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '1.0', id: 'blindpost', method, params }),
  });
  if (!response.ok) throw new Error('Wallet RPC failed');
  const envelope = rpcEnvelope.parse(await response.json());
  if (envelope.error != null || envelope.result === undefined) throw new Error('Wallet returned an RPC error');
  return envelope.result;
}

const PAGE_SIZE = 100;
const LIST_PAGES = 8;
export class ZecdPayments implements PaymentSource {
  private cached?: { at: number; target: PaymentTarget; notes: unknown[] };
  private polling?: Promise<{ target: PaymentTarget; notes: unknown[] }>;

  constructor(privateConfig: WalletRpcSettings) {
    this.config = privateConfig;
  }
  private readonly config: WalletRpcSettings;

  async target() { return (await this.snapshot()).target; }

  async inspect(order: PaymentOrder) {
    const { target, notes } = await this.snapshot();
    let best: Payment | null = null;
    for (const note of notes) {
      const matched = matchNote(note, order, target, 'testnet');
      if (matched && (!best || matched.confirmations > best.confirmations)) best = matched;
    }
    return best;
  }

  private async snapshot() {
    if (this.cached && Date.now() - this.cached.at < 5000) return this.cached;
    if (!this.polling) {
      this.polling = this.readSnapshot().then(result => {
        this.cached = { ...result, at: Date.now() };
        return result;
      }).catch(() => {
        this.cached = undefined;
        throw new Error('Testnet wallet unavailable or not synchronized');
      }).finally(() => { this.polling = undefined; });
    }
    return this.polling;
  }

  private async readSnapshot() {
    const address = testnetUa(this.config.address ?? '');
    const [chainResult, addressResult, walletResult] = await Promise.all([
      rpc(this.config, 'getblockchaininfo'),
      rpc(this.config, 'getaddressinfo', [address]),
      rpc(this.config, 'getwalletinfo'),
    ]);
    const chain = chainSchema.parse(chainResult);
    const owned = addressSchema.parse(addressResult);
    walletSchema.parse(walletResult);
    if (chain.blocks !== chain.headers || owned.address !== address) throw new Error('Wallet is not ready');

    const notes: unknown[] = [];
    for (let page = 0; page < LIST_PAGES; page++) {
      const result = z.array(z.unknown()).max(PAGE_SIZE).parse(
        await rpc(this.config, 'z_listtransactions', [PAGE_SIZE, page * PAGE_SIZE, true]),
      );
      notes.push(...result);
      if (result.length < PAGE_SIZE) break;
    }
    return { target: { address, height: chain.blocks }, notes };
  }
}

export function walletSettings(env: NodeJS.ProcessEnv): WalletRpcSettings {
  return {
    url: env.ZECD_RPC_URL, user: env.ZECD_RPC_USER, password: env.ZECD_RPC_PASSWORD,
    cookieFile: env.ZECD_COOKIE_FILE, address: env.TESTNET_RECEIVING_UA,
  };
}

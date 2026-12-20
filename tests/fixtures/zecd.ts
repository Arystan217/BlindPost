import { DEMO_ADDRESS } from '../../src/server/payments.ts';

// Synthetic notes shaped like zecd 0.10.0 z_listtransactions receive entries.
export const address = DEMO_ADDRESS;
export const memo = 'BP1:AAAAAAAAAAAAAAAAAAAAAA';
export const minedAt = 1_800_000_000;
export const target = { address, height: 3_650_020 };
export const order = { address, memo, height: 3_650_015, amount: 100_000, expiresAt: minedAt * 1000 + 60_000 };
export const incoming = {
  txid: 'a'.repeat(64), pool: 'orchard', outindex: 3, category: 'receive',
  change: false, outgoing: false, status: 'mined', confirmations: 3, walletconflicts: [],
  address, amountZat: 100_000, blockheight: 3_650_018, blocktime: minedAt, blockhash: 'b'.repeat(64),
  memo: Buffer.from(memo).toString('hex').padEnd(1024, '0'), memoStr: memo,
};

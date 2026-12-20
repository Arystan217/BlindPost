import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { formatAmount, matchNote, paymentUri, ZecdPayments } from '../src/server/payments.ts';
import { bytes } from '../src/shared/protocol.ts';
import { address, incoming, memo, order, target } from './fixtures/zecd.ts';

test('ZIP-321 serializes integer zatoshis and exact memo; refuses a wrong network or invalid checksum', () => {
  const uri = new URL(paymentUri(address, 100_000, memo));
  assert.equal(uri.protocol, 'zcash:');
  assert.equal(uri.pathname, address);
  assert.equal(uri.searchParams.get('amount'), '0.001');
  assert.equal(new TextDecoder().decode(bytes(uri.searchParams.get('memo')!)), memo);
  assert.equal(formatAmount(1), '0.00000001');
  assert.equal(formatAmount(123456789), '1.23456789');
  assert.throws(() => formatAmount(1.1));
  assert.throws(() => paymentUri(address.replace(/^utest/, 'u'), 100_000, memo));
  assert.throws(() => paymentUri(address.slice(0, -1) + 'q', 100_000, memo));
  assert.throws(() => paymentUri(address, 100_000, 'BP1:abc'));
});

test('normalizes Orchard and Ironwood, exact unpadded or zero-padded memo and identifiable output', () => {
  const result = matchNote(incoming, order, target, 'testnet');
  assert.deepEqual(result, { network: 'testnet', pool: 'orchard', txid: incoming.txid, index: 3,
    amount: 100_000, height: incoming.blockheight, confirmations: 3 });
  assert.equal(matchNote({ ...incoming, pool: 'ironwood', memo: Buffer.from(memo).toString('hex').toUpperCase(), memoStr: undefined }, order, target, 'testnet')?.pool, 'ironwood');
  assert.equal(matchNote({ ...incoming, status: 'waiting', confirmations: 0,
    blockheight: undefined, blockhash: undefined, blocktime: undefined }, order, target, 'testnet')?.confirmations, 0);
});

const rejections: Record<string, object> = {
  underpayment: { amountZat: 99_999 }, overpayment: { amountZat: 100_001 },
  'decimal-only amount': { amountZat: undefined, amount: 0.001 },
  'non-integer amount': { amountZat: 100_000.1 }, 'other memo': { memo: 'FF' + incoming.memo.slice(2) },
  'nonzero memo suffix': { memo: incoming.memo.slice(0, -2) + '01' },
  'invalid hex': { memo: 'ffg' }, 'inconsistent memo text': { memoStr: memo + ' ' },
  'missing raw memo': { memo: undefined }, 'other recipient': { address: 'somewhere-else' },
  'transparent pool': { pool: 'transparent' }, 'nonconfigured pool': { pool: 'sapling' },
  'missing index': { outindex: undefined }, 'negative index': { outindex: -1 },
  'change output': { change: true }, outgoing: { outgoing: true }, send: { category: 'send' },
  expired: { status: 'expired' }, conflicted: { walletconflicts: ['b'.repeat(64)] },
  'zero confirmations on mined': { confirmations: 0 }, 'waiting but confirmed': { status: 'waiting' },
  'inconsistent confirmations': { confirmations: 100 }, 'missing block hash': { blockhash: undefined },
  'before creation tip': { blockheight: order.height, confirmations: 6 },
  'after expiration': { blocktime: order.expiresAt / 1000 + 1 }, 'missing txid': { txid: '' },
};
for (const [label, fields] of Object.entries(rejections)) {
  test(`note rejects ${label}`, () => assert.equal(matchNote({ ...incoming, ...fields }, order, target, 'testnet'), null));
}

test('authenticated zecd transport paginates, checks chain/ownership/readiness, and fails closed', async t => {
  let chain = 'test';
  let ismine = true;
  let receiverTypes = ['orchard'];
  let sync = true;
  let memos = true;
  let unauthorized = false;
  const calls: unknown[][] = [];
  const fixture = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    const { id, method, params } = JSON.parse(Buffer.concat(parts).toString());
    calls.push([method, ...params]);
    if (unauthorized || request.headers.authorization !== 'Basic ' + Buffer.from('wallet:fixture').toString('base64')) {
      response.writeHead(401).end();
      return;
    }
    const byMethod: Record<string, unknown> = {
      getblockchaininfo: { chain, initialblockdownload: !sync, warnings: '', blocks: target.height, headers: target.height },
      getaddressinfo: { address, ismine, isvalid_orchard: true, receiver_types: receiverTypes },
      getwalletinfo: memos ? {} : { fetch_memos: false },
      z_listtransactions: params[1] === 0 ? Array.from({ length: 100 }, () => ({})) : [incoming],
    };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ id, error: null, result: byMethod[method] }));
  });
  await new Promise<void>(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => { fixture.close(); });
  const url = `http://127.0.0.1:${(fixture.address() as AddressInfo).port}/`;
  const adapter = () => new ZecdPayments({ url, user: 'wallet', password: 'fixture', address });
  const first = adapter();
  const [tip, payment] = await Promise.all([first.target(), first.inspect(order)]);
  assert.equal(tip.height, target.height);
  assert.equal(payment?.index, 3);
  assert.deepEqual(calls.filter(([method]) => method === 'z_listtransactions'), [
    ['z_listtransactions', 100, 0, true], ['z_listtransactions', 100, 100, true],
  ]);
  assert.equal(calls.filter(([method]) => method === 'getblockchaininfo').length, 1);
  for (const change of [
    () => { chain = 'main'; }, () => { chain = 'test'; ismine = false; },
    () => { ismine = true; receiverTypes = ['orchard', 'transparent']; },
    () => { receiverTypes = ['orchard']; sync = false; },
    () => { sync = true; memos = false; }, () => { memos = true; unauthorized = true; },
  ]) {
    change();
    await assert.rejects(adapter().target(), /wallet unavailable/i);
  }
  fixture.close();
  await assert.rejects(adapter().target(), /wallet unavailable/i);
});

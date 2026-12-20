import { ZecdPayments, walletSettings } from '../src/server/payments.ts';

try {
  const target = await new ZecdPayments(walletSettings(process.env)).target();
  console.log(JSON.stringify({ network: 'testnet', ready: true, scannedHeight: target.height, receiverPolicy: 'owned Orchard-only UA' }));
} catch {
  console.error('Testnet wallet unavailable. Check loopback RPC credentials, wallet sync, memo fetching and the configured owned Orchard-only testnet address.');
  process.exitCode = 1;
}

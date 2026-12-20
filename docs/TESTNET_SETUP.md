# Live Zcash testnet setup

The adapter targets zecd's authenticated JSON-RPC. Use **zecd 0.11.0-rc1** or a compatible newer version that understands the current testnet consensus rules. The stable 0.10.0 release reached testnet but refused branch `42e13092`. Use the [release assets and checksum manifest](https://github.com/zecrocks/zecd/releases/tag/v0.11.0-rc1) for your platform. The Linux x86_64 archive was checked against the release's SHA256SUMS.

## 1. Prepare an independent testnet receiver

The following commands use a fresh testnet wallet. Store the generated phrase only in a private local place if you need to recover that wallet. Production credentials and personal wallets are outside this demo. The example points at the Zcash Foundation testnet lightwalletd service.

```sh
zecd --testnet --server https://testnet.lwd.zfnd.org:443 chain-info

umask 077
mkdir -p ./private-test-wallet
zecd --testnet --datadir ./private-test-wallet \
  --server https://testnet.lwd.zfnd.org:443 init --wallet default \
  > ./private-test-wallet/init.private.log 2>&1

zecd --testnet --datadir ./private-test-wallet \
  --server https://testnet.lwd.zfnd.org:443 \
  --rpcbind 127.0.0.1 --rpcport 18232
```

zecd creates an RPC cookie at `./private-test-wallet/.cookie`. Its default memo fetching must stay enabled. You may use a dedicated watch-only account initialized from the disposable receiver's UFVK if your operator setup supports it. The observed test used a disposable spending-capable receiver with read-only application calls. The app never requests wallet keys or spending methods. A restricted wallet RPC account with only the documented read methods is appropriate when supported.

In another terminal, request a fresh Orchard-only Unified Address with this read/derive RPC. Keep the cookie private.

```sh
python3 - <<'PY'
import base64, json
from pathlib import Path
from urllib.request import Request, urlopen

cookie = Path("private-test-wallet/.cookie").read_bytes().strip()
def rpc(method, params):
    data = json.dumps({"jsonrpc": "1.0", "id": "setup", "method": method, "params": params}).encode()
    headers = {"Content-Type": "application/json", "Authorization": "Basic " + base64.b64encode(cookie).decode()}
    with urlopen(Request("http://127.0.0.1:18232/", data, headers), timeout=8) as response:
        result = json.load(response)
    if result["error"]:
        raise SystemExit("Wallet RPC failed")
    return result["result"]
chain = rpc("getblockchaininfo", [])
if chain["chain"] != "test" or chain["initialblockdownload"] or chain["blocks"] != chain["headers"]:
    raise SystemExit("Wait until the testnet wallet is synchronized")
address = rpc("getnewaddress", ["", "orchard"])
info = rpc("getaddressinfo", [address])
if not info["ismine"] or info["receiver_types"] != ["orchard"]:
    raise SystemExit("Receiver is not an owned Orchard-only account address")
print(address)
PY
```

## 2. Start BlindPost in testnet mode

Set these fields in your private `.env` and keep the RPC loopback-only.

```dotenv
PAYMENT_MODE=testnet
APP_ORIGIN=http://localhost:3000
ZECD_RPC_URL=http://127.0.0.1:18232/
ZECD_COOKIE_FILE=./private-test-wallet/.cookie
TESTNET_RECEIVING_UA=<owned Orchard-only address from setup>
MIN_CONFIRMATIONS=3
```

```sh
npm ci
npm run build
npm run check:testnet
npm run start:testnet
```

If the readiness probe fails briefly as the tip advances or a memo is fetched, wait for wallet sync and retry. Check the network, exact address, ownership, memo fetching and file path if it persists. You can configure `ZECD_RPC_USER` and `ZECD_RPC_PASSWORD` as an alternative to the cookie. The server validates the address checksum and network prefix, then asks the wallet to confirm ownership, exact normalized address and Orchard-only receiver policy.

The app requests `getblockchaininfo`, `getaddressinfo`, `getwalletinfo` and up to eight pages of 100 per-output `z_listtransactions` records. A shared snapshot caps concurrent wallet polling and caches a successful result for up to five seconds. Heavy unrelated wallet history can push a matching output out of range. Use a dedicated receiver for this workflow.

## 3. Pay from a separate disposable wallet

1. Fund the disposable sender with test TAZ from the [Valar testnet faucet](https://faucet.testnet.valargroup.dev/) or another approved test source. Respect its rate limits and wait for spendable balance. zecd's default third-party confirmation depth is 10, plus the spend anchor.
2. Create the invoice after BlindPost reports the wallet ready. Open its ZIP-321 link or paste the exact address, `0.001` TAZ and raw `BP1:…` memo into a testnet wallet that supports shielded notes. Ensure the sender pays the network fee separately. For a separate zecd sender, `sendtoaddress` accepts the memo as hex in argument 12. See [zecd sending RPC](https://zecd.org/rpc/sending.html).
3. Wait for the configured confirmations and observe **Payment confirmed**. Claim and save the credit, then redeem it in a different browser context. See [test results](TEST_RESULTS.md) for observed evidence.

Orchard and Ironwood are distinct value pools that use the same Orchard receiver type. BlindPost accepts the documented incoming shielded labels for that receiver and rejects transparent outputs. It accepts standard raw memo byte encodings with zero padding. It rejects amount mismatches, missing memos and late payments. An order must reach the required confirmations and be observed before its displayed expiration. Leave the invoice open or actively check its status while the payment confirms. The server never switches testnet to simulation.

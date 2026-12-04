# aidyor-x402-example

[![M8ven Score](https://m8ven.ai/badge/mcp/struja007-alt-aidyor-x402-example-tz747h)](https://m8ven.ai/mcp/struja007-alt-aidyor-x402-example-tz747h?s=readme)

An AI agent that checks a token for scams **before** it buys, paying $0.05 per scan in USDC over [x402](https://x402.org). No API key, no signup, no account.

[AIDYOR](https://aidyor.app) detects honeypots, rug pulls and scam tokens across 9 chains: Ethereum, BSC, Solana, Polygon, Arbitrum, Base, Avalanche, Fantom and Optimism.

## How it works

1. Your agent calls `GET https://aidyor.app/api/x402/scan?address=<token>&chain=<chain>`.
2. The server answers `402 Payment Required` with the price (`$0.05`, USDC on Base).
3. The x402 client signs a USDC payment and retries automatically.
4. You get the risk report back as JSON.

Failed requests are not charged.

## Quick start

Requires Node 20+.

```bash
git clone https://github.com/Struja007-alt/aidyor-x402-example
cd aidyor-x402-example
npm install
export EVM_PRIVATE_KEY=0x...   # a DEDICATED wallet holding a few dollars of USDC on Base
npx tsx agent.ts 0xTOKEN_ADDRESS base
```

> **Use a throwaway wallet.** Fund it with a few dollars only. Never use a key that holds real funds.

## `agent.ts`

The full file is in this repo. The core of it:

```ts
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const [address, chain = "base"] = process.argv.slice(2);
if (!address) throw new Error("Usage: npx tsx agent.ts <token-address> [chain]");

const signer = privateKeyToAccount(process.env.EVM_PRIVATE_KEY as `0x${string}`);
const client = new x402Client();
registerExactEvmScheme(client, { signer });
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const url = `https://aidyor.app/api/x402/scan?address=${address}&chain=${chain}`;
const res = await fetchWithPayment(url);
if (!res.ok) throw new Error(`Scan failed: HTTP ${res.status}`);
console.log(JSON.stringify(await res.json(), null, 2));
```

The repo version also checks the price first and refuses to pay more than a cap (default $0.10, set with `AIDYOR_MAX_ATOMIC`).

## Use the result in your agent

```ts
const report = await res.json();
// Inspect `report` for the risk fields and decide your own threshold.
// Skip the trade unless the result is clearly safe.
```

Run one scan and look at the real JSON to see which fields to use. Treat any unknown or failed result as a reason not to trade.

## Try it without paying

Calling the endpoint with plain `curl` returns the `402` challenge, so you can see the price and terms for free:

```bash
curl -i "https://aidyor.app/api/x402/scan?address=0x0000000000000000000000000000000000000000&chain=base"
```

## Use it from Claude, Cursor and other MCP clients

See the companion [`aidyor-mcp`](./aidyor-mcp) server. It exposes a free `aidyor_scan_price` tool and a paid `aidyor_scan_token` tool with a built-in max-price guard.

## Links

- Website: https://aidyor.app
- OpenAPI: https://aidyor.app/openapi.json
- x402 protocol: https://x402.org
- Discovery: [x402scan](https://www.x402scan.com/server/d3fdb4e2-bc3d-4195-a9aa-5b5dbfffad6e)

## Disclaimer

AIDYOR reports are risk signals, not guarantees. Always do your own research.

## License

MIT

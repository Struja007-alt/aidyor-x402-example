/**
 * Scan a token with AIDYOR before trading it. Pays $0.05 USDC (Base) via x402.
 *
 * Usage:
 *   export EVM_PRIVATE_KEY=0x...        # DEDICATED wallet with a few dollars of USDC on Base
 *   npx tsx agent.ts <token-address> [chain]
 */
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const ENDPOINT = process.env.AIDYOR_X402_URL ?? "https://aidyor.app/api/x402/scan";
const MAX_ATOMIC = BigInt(process.env.AIDYOR_MAX_ATOMIC ?? "100000"); // $0.10 cap (USDC has 6 decimals)

const [address, chain = "base"] = process.argv.slice(2);
if (!address) {
  console.error("Usage: npx tsx agent.ts <token-address> [chain]");
  process.exit(1);
}

const key = process.env.EVM_PRIVATE_KEY;
if (!key) {
  console.error("Set EVM_PRIVATE_KEY to a dedicated low-balance wallet.");
  process.exit(1);
}

const url = new URL(ENDPOINT);
url.searchParams.set("address", address);
url.searchParams.set("chain", chain);

// 1) Free look at the price first. Refuse to pay more than the cap.
const probe = await fetch(url);
if (probe.status === 402) {
  const header = probe.headers.get("payment-required");
  const challenge = header
    ? JSON.parse(Buffer.from(header, "base64").toString("utf8"))
    : await probe.json();
  const accept = challenge?.accepts?.[0];
  const atomic = BigInt(accept?.amount ?? accept?.maxAmountRequired ?? "0");
  if (atomic === 0n || atomic > MAX_ATOMIC) {
    console.error(`Refusing to pay: unexpected price (${atomic} atomic units).`);
    process.exit(1);
  }
  console.error(`Price: $${(Number(atomic) / 1e6).toFixed(4)} USDC. Paying...`);
}

// 2) Pay and fetch the report.
const signer = privateKeyToAccount(key as `0x${string}`);
const client = new x402Client();
registerExactEvmScheme(client, { signer });
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const res = await fetchWithPayment(url.toString());
if (!res.ok) {
  console.error(`Scan failed: HTTP ${res.status}`);
  console.error((await res.text()).slice(0, 300));
  process.exit(1);
}

const report = await res.json();
console.log(JSON.stringify(report, null, 2));

// 3) Your trading logic goes here. Check the real response fields first.
// if (report.<riskField> !== "<safe value>") { skip the trade }

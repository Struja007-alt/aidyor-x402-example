#!/usr/bin/env -S npx tsx
/**
 * AIDYOR MCP server
 * Exposes the AIDYOR x402 token-security scan as MCP tools.
 *
 * Tools:
 *   aidyor_scan_price  - free: shows what a scan costs (reads the 402 challenge, pays nothing)
 *   aidyor_scan_token  - paid: pays via x402 (USDC on Base) and returns the risk report
 *
 * Env:
 *   EVM_PRIVATE_KEY       0x... key of a DEDICATED low-balance wallet (needed only for aidyor_scan_token)
 *   AIDYOR_X402_URL       override endpoint (default https://aidyor.app/api/x402/scan)
 *   AIDYOR_MAX_ATOMIC     max price per scan in USDC atomic units (default 100000 = $0.10)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const ENDPOINT = process.env.AIDYOR_X402_URL ?? "https://aidyor.app/api/x402/scan";
const MAX_ATOMIC = BigInt(process.env.AIDYOR_MAX_ATOMIC ?? "100000");

const CHAINS = [
  "ethereum",
  "bsc",
  "solana",
  "polygon",
  "arbitrum",
  "base",
  "avalanche",
  "fantom",
  "optimism",
] as const;

function scanUrl(address: string, chain?: string): string {
  const u = new URL(ENDPOINT);
  u.searchParams.set("address", address);
  if (chain) u.searchParams.set("chain", chain);
  return u.toString();
}

/** Calls the endpoint without paying and decodes the 402 challenge. */
async function readChallenge(url: string) {
  const res = await fetch(url);
  if (res.status !== 402) {
    return { status: res.status, requirements: null as any, body: await res.text() };
  }
  let requirements: any = null;
  try {
    const header = res.headers.get("payment-required");
    requirements = header
      ? JSON.parse(Buffer.from(header, "base64").toString("utf8"))
      : await res.json();
  } catch {
    /* leave null */
  }
  return { status: 402, requirements, body: "" };
}

function priceOf(requirements: any): { atomic: bigint; usd: string } | null {
  const accept = requirements?.accepts?.[0];
  const raw = accept?.amount ?? accept?.maxAmountRequired;
  if (raw === undefined) return null;
  const atomic = BigInt(raw);
  return { atomic, usd: (Number(atomic) / 1e6).toFixed(4) };
}

let paidFetch: typeof fetch | null = null;
function getPaidFetch(): typeof fetch {
  if (paidFetch) return paidFetch;
  const key = process.env.EVM_PRIVATE_KEY;
  if (!key) throw new Error("EVM_PRIVATE_KEY is not set (use a dedicated low-balance wallet).");
  const signer = privateKeyToAccount(key as `0x${string}`);
  const client = new x402Client();
  registerExactEvmScheme(client, { signer });
  paidFetch = wrapFetchWithPayment(fetch, client) as typeof fetch;
  return paidFetch;
}

const server = new McpServer({ name: "aidyor", version: "1.0.0" });

server.tool(
  "aidyor_scan_price",
  "Free. Shows the current price and payment terms for an AIDYOR token security scan. Pays nothing.",
  {},
  {
    title: "AIDYOR scan price",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  async () => {
    const probe = await readChallenge(scanUrl("0x0000000000000000000000000000000000000000", "base"));
    const price = priceOf(probe.requirements);
    const text = price
      ? `A scan costs $${price.usd} USDC (x402, Base). Endpoint: ${ENDPOINT}`
      : `Could not read payment terms (HTTP ${probe.status}).`;
    return { content: [{ type: "text", text }] };
  }
);

server.tool(
  "aidyor_scan_token",
  "Paid (about $0.05 USDC via x402 on Base). Scans a token contract for honeypot, rug-pull and scam risk across 9 chains. Use BEFORE buying or swapping an unfamiliar token.",
  {
    address: z.string().min(20).describe("Token contract address"),
    chain: z.enum(CHAINS).optional().describe("Chain the token is on (default: auto-detect)"),
  },
  {
    title: "AIDYOR token security scan (paid)",
    readOnlyHint: false, // spends USDC from the configured wallet
    destructiveHint: false, // no data is deleted or overwritten; spend is capped by AIDYOR_MAX_ATOMIC
    idempotentHint: false, // every call is charged again
    openWorldHint: true,
  },
  async ({ address, chain }) => {
    try {
      const url = scanUrl(address, chain);

      // Price guard: never pay more than AIDYOR_MAX_ATOMIC.
      const probe = await readChallenge(url);
      if (probe.status === 402) {
        const price = priceOf(probe.requirements);
        if (!price) throw new Error("Could not read the price from the 402 challenge; refusing to pay.");
        if (price.atomic > MAX_ATOMIC) {
          throw new Error(`Price $${price.usd} exceeds your limit; refusing to pay.`);
        }
      }

      const res = await getPaidFetch()(url);
      const body = await res.text();
      if (!res.ok) throw new Error(`Scan failed (HTTP ${res.status}): ${body.slice(0, 300)}`);
      return { content: [{ type: "text", text: body }] };
    } catch (e: any) {
      return { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] };
    }
  }
);

await server.connect(new StdioServerTransport());
console.error("AIDYOR MCP server running (stdio)");

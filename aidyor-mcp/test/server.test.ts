import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Local stub that behaves like a paywalled x402 endpoint (always answers 402).
let stub: http.Server;
let stubUrl = "";
let amount = "50000"; // $0.05 in USDC atomic units

before(async () => {
  stub = http.createServer((_req, res) => {
    const challenge = {
      x402Version: 2,
      accepts: [{ scheme: "exact", network: "eip155:8453", amount }],
    };
    res.writeHead(402, {
      "payment-required": Buffer.from(JSON.stringify(challenge)).toString("base64"),
    });
    res.end("{}");
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/scan`;
});

after(() => {
  stub.close();
});

// Starts the real server (no wallet key, stub endpoint) and connects an MCP client.
async function connect() {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.AIDYOR_X402_URL = stubUrl;
  delete env.EVM_PRIVATE_KEY;
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({ command: "npx", args: ["tsx", "index.ts"], env })
  );
  return client;
}

const text = (res: any): string => res.content?.[0]?.text ?? "";

test("lists both tools with all four annotation hints set", async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["aidyor_scan_price", "aidyor_scan_token"]);
    for (const t of tools) {
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
        assert.equal(typeof (t.annotations as any)?.[hint], "boolean", `${t.name} missing ${hint}`);
      }
    }
  } finally {
    await client.close();
  }
});

test("aidyor_scan_price reads the price from the 402 challenge", async () => {
  amount = "50000";
  const client = await connect();
  try {
    const res = await client.callTool({ name: "aidyor_scan_price", arguments: {} });
    assert.match(text(res), /\$0\.0500/);
  } finally {
    await client.close();
  }
});

test("aidyor_scan_token refuses to pay without EVM_PRIVATE_KEY", async () => {
  amount = "50000";
  const client = await connect();
  try {
    const res: any = await client.callTool({
      name: "aidyor_scan_token",
      arguments: { address: "0x" + "1".repeat(40), chain: "base" },
    });
    assert.equal(res.isError, true);
    assert.match(text(res), /EVM_PRIVATE_KEY/);
  } finally {
    await client.close();
  }
});

test("aidyor_scan_token refuses when the price exceeds the cap", async () => {
  amount = "900000"; // $0.90, above the default $0.10 cap
  const client = await connect();
  try {
    const res: any = await client.callTool({
      name: "aidyor_scan_token",
      arguments: { address: "0x" + "1".repeat(40), chain: "base" },
    });
    assert.equal(res.isError, true);
    assert.match(text(res), /exceeds your limit/);
  } finally {
    await client.close();
  }
});

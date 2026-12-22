import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import type { Signer } from "@4evergent/stellar";
import type { AddressInfo } from "node:net";
import { createApiServer } from "../src/index.js";
import { DevAuthProvider } from "@4evergent/shared";
import { EXECUTION_STATUSES, InMemoryExecutionStore } from "@4evergent/database";
import type { ExecutionRecord, ExecutionStatus } from "@4evergent/database";

// Offline tests: in-process HTTP server + in-memory execution store.
// Issue #108 — GET /executions and GET /agents/:id/executions accept ?status=,
// filter in the store query (not over a fetched page), and reject unknown
// values with 400.

class MockSigner implements Signer {
  private id: string;
  constructor(id: string) {
    this.id = id.startsWith("G") ? id : `G${id.padEnd(55, "A").slice(0, 55)}`;
  }
  getAccountId(): string {
    return this.id;
  }
  getNetworkPassphrase(): string {
    return "Test SDF Network ; September 2015";
  }
  async sign(transaction: any): Promise<any> {
    transaction.signatures = [{ hint: Buffer.from("mock"), signature: Buffer.from("sig") }];
    return transaction;
  }
}

class RecordingExecutionStore extends InMemoryExecutionStore {
  calls: string[] = [];

  async listByOwner(ownerId: string, limit?: number, offset?: number): Promise<ExecutionRecord[]> {
    this.calls.push(`listByOwner:${ownerId}:${limit}:${offset}`);
    return super.listByOwner(ownerId, limit, offset);
  }

  async listByAgent(agentId: string, limit?: number, offset?: number): Promise<ExecutionRecord[]> {
    this.calls.push(`listByAgent:${agentId}:${limit}:${offset}`);
    return super.listByAgent(agentId, limit, offset);
  }

  async listByStatus(ownerId: string, status: ExecutionStatus, limit?: number, offset?: number): Promise<ExecutionRecord[]> {
    this.calls.push(`listByStatus:${ownerId}:${status}:${limit}:${offset}`);
    return super.listByStatus(ownerId, status, limit, offset);
  }

  async listByAgentStatus(agentId: string, status: ExecutionStatus, limit?: number, offset?: number): Promise<ExecutionRecord[]> {
    this.calls.push(`listByAgentStatus:${agentId}:${status}:${limit}:${offset}`);
    return super.listByAgentStatus(agentId, status, limit, offset);
  }
}

function makeExecution(overrides: Partial<ExecutionRecord>): ExecutionRecord {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    ownerId: "test",
    agentId: "test-agent",
    approvalId: null,
    activityId: null,
    intent: {
      type: "payment",
      asset: "XLM",
      destination: Keypair.random().publicKey(),
      amount: "1",
      reason: "status filter test",
    },
    status: "queued",
    policyDecision: null,
    simulationResult: null,
    txHash: null,
    submittedHash: null,
    error: null,
    attempt: 0,
    nextRetryAt: null,
    startedAt: null,
    completedAt: null,
    errorClass: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function seed(
  store: InMemoryExecutionStore,
  opts: { ownerId: string; agentId: string; status: ExecutionStatus; count: number; baseMs: number },
) {
  for (let i = 0; i < opts.count; i++) {
    const ts = new Date(opts.baseMs + i).toISOString();
    await store.record(
      makeExecution({
        ownerId: opts.ownerId,
        agentId: opts.agentId,
        status: opts.status,
        createdAt: ts,
        updatedAt: ts,
      }),
    );
  }
}

function agent(id: string, ownerId: string) {
  const now = new Date().toISOString();
  return {
    id,
    displayName: id,
    description: "test agent",
    ownerId,
    stellarAddress: Keypair.random().publicKey(),
    capabilities: ["payment"],
    status: "active" as const,
    createdAt: now,
    updatedAt: now,
    active: true,
    metadata: {},
  };
}

async function startServer(executionStore: InMemoryExecutionStore) {
  const server = await createApiServer({
    port: 0,
    horizonUrl: "https://horizon-testnet.stellar.org",
    signer: new MockSigner("test-agent"),
    authProvider: new DevAuthProvider({ defaultOwnerId: "test" }),
    executionStore,
  });
  server.registerAgent(agent("test-agent", "test"));
  server.registerAgent(agent("second-agent", "test"));
  server.registerAgent(agent("other-agent", "someone-else"));

  return new Promise<{ baseUrl: string; close: () => Promise<void> }>((resolve) => {
    const http = server.server.listen(0, "127.0.0.1", () => {
      const addr = http.address() as AddressInfo;
      resolve({ baseUrl: `http://127.0.0.1:${addr.port}`, close: () => server.close() });
    });
  });
}

async function get(baseUrl: string, path: string) {
  const res = await fetch(`${baseUrl}${path}`, { keepalive: false });
  return { status: res.status, body: await res.json() };
}

test("GET /executions?status=failed returns only failed executions via the store status query", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 3, baseMs: base });
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "queued", count: 4, baseMs: base + 1000 });

    const res = await get(baseUrl, "/executions?status=failed");
    assert.equal(res.status, 200);
    assert.equal(res.body.executions.length, 3);
    for (const e of res.body.executions) assert.equal(e.status, "failed");
    assert.equal(res.body.hasMore, false);
    assert.deepEqual(store.calls, ["listByStatus:test:failed:51:0"]);
  } finally {
    await close();
  }
});

test("GET /executions?status= filters in the store: more matches than one page are all reachable", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    // 120 newer non-matching rows sit in front of 60 older failed rows. Post-filtering
    // the first unfiltered page would find zero failed executions.
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 60, baseMs: base });
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "confirmed", count: 120, baseMs: base + 10_000 });

    const page1 = await get(baseUrl, "/executions?status=failed&limit=50");
    assert.equal(page1.status, 200);
    assert.equal(page1.body.executions.length, 50);
    assert.equal(page1.body.hasMore, true);
    for (const e of page1.body.executions) assert.equal(e.status, "failed");

    const page2 = await get(baseUrl, "/executions?status=failed&limit=50&offset=50");
    assert.equal(page2.status, 200);
    assert.equal(page2.body.executions.length, 10);
    assert.equal(page2.body.hasMore, false);
    for (const e of page2.body.executions) assert.equal(e.status, "failed");

    const ids = new Set([...page1.body.executions, ...page2.body.executions].map((e: ExecutionRecord) => e.id));
    assert.equal(ids.size, 60, "pages must not overlap");
  } finally {
    await close();
  }
});

test("GET /executions?status= composes with limit: limit applies to the filtered set", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "dead_letter", count: 5, baseMs: base });
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "queued", count: 5, baseMs: base + 1000 });

    const res = await get(baseUrl, "/executions?status=dead_letter&limit=2");
    assert.equal(res.status, 200);
    assert.equal(res.body.executions.length, 2);
    assert.equal(res.body.hasMore, true);
    for (const e of res.body.executions) assert.equal(e.status, "dead_letter");
    // Newest-first within the filtered set.
    assert.ok(res.body.executions[0].updatedAt > res.body.executions[1].updatedAt);
  } finally {
    await close();
  }
});

test("GET /executions?status= returns an empty list when nothing matches", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "queued", count: 3, baseMs: Date.now() });

    const res = await get(baseUrl, "/executions?status=cancelled");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.executions, []);
    assert.equal(res.body.hasMore, false);
  } finally {
    await close();
  }
});

test("GET /executions?status= keeps owner isolation", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 2, baseMs: base });
    await seed(store, { ownerId: "someone-else", agentId: "other-agent", status: "failed", count: 7, baseMs: base + 1000 });

    const res = await get(baseUrl, "/executions?status=failed");
    assert.equal(res.status, 200);
    assert.equal(res.body.executions.length, 2);
    for (const e of res.body.executions) assert.equal(e.ownerId, "test");
  } finally {
    await close();
  }
});

test("GET /agents/:id/executions?status=dead_letter returns only that agent's matching executions", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "dead_letter", count: 3, baseMs: base });
    await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 2, baseMs: base + 1000 });
    await seed(store, { ownerId: "test", agentId: "second-agent", status: "dead_letter", count: 4, baseMs: base + 2000 });

    const res = await get(baseUrl, "/agents/test-agent/executions?status=dead_letter");
    assert.equal(res.status, 200);
    assert.equal(res.body.agentId, "test-agent");
    assert.equal(res.body.executions.length, 3);
    for (const e of res.body.executions) {
      assert.equal(e.status, "dead_letter");
      assert.equal(e.agentId, "test-agent");
    }
    assert.deepEqual(store.calls, ["listByAgentStatus:test-agent:dead_letter:51:0"]);
  } finally {
    await close();
  }
});

test("GET /agents/:id/executions?status= on another owner's agent returns 404", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    await seed(store, { ownerId: "someone-else", agentId: "other-agent", status: "failed", count: 3, baseMs: Date.now() });

    const res = await get(baseUrl, "/agents/other-agent/executions?status=failed");
    assert.equal(res.status, 404);
    assert.equal(store.calls.length, 0);
  } finally {
    await close();
  }
});

for (const path of ["/executions", "/agents/test-agent/executions"]) {
  test(`GET ${path}?status=<unknown> returns 400 naming the accepted values`, async () => {
    const store = new RecordingExecutionStore();
    const { baseUrl, close } = await startServer(store);
    try {
      await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 2, baseMs: Date.now() });

      for (const bad of ["not_a_status", "FAILED", ""]) {
        const res = await get(baseUrl, `${path}?status=${encodeURIComponent(bad)}`);
        assert.equal(res.status, 400, `status=${JSON.stringify(bad)} must be rejected`);
        assert.equal(res.body.code, "VALIDATION_ERROR");
        for (const s of EXECUTION_STATUSES) assert.match(res.body.error, new RegExp(`\\b${s}\\b`));
      }
      assert.equal(store.calls.length, 0, "no store query for an invalid status");
    } finally {
      await close();
    }
  });

  test(`GET ${path} without status keeps the unfiltered store path`, async () => {
    const store = new RecordingExecutionStore();
    const { baseUrl, close } = await startServer(store);
    try {
      const base = Date.parse("2026-01-01T00:00:00.000Z");
      await seed(store, { ownerId: "test", agentId: "test-agent", status: "failed", count: 2, baseMs: base });
      await seed(store, { ownerId: "test", agentId: "test-agent", status: "queued", count: 3, baseMs: base + 1000 });

      const res = await get(baseUrl, path);
      assert.equal(res.status, 200);
      assert.equal(res.body.executions.length, 5);
      assert.equal(res.body.hasMore, false);
      assert.equal(store.calls.length, 1);
      assert.match(store.calls[0]!, path === "/executions" ? /^listByOwner:test:51:0$/ : /^listByAgent:test-agent:51:0$/);
    } finally {
      await close();
    }
  });
}

test("every ExecutionStatus value is accepted", async () => {
  const store = new RecordingExecutionStore();
  const { baseUrl, close } = await startServer(store);
  try {
    for (const s of EXECUTION_STATUSES) {
      const res = await get(baseUrl, `/executions?status=${s}`);
      assert.equal(res.status, 200, `status=${s}`);
    }
  } finally {
    await close();
  }
});

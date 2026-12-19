import { test } from "node:test";
import assert from "node:assert/strict";
import { DevAuthProvider } from "../src/dev-auth.js";

test("DevAuthProvider: no header returns the default owner", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: { "known-key-123": "mapped-owner" },
  });

  const result = await provider.authenticate({ headers: {} });

  assert.deepEqual(result, { subject: "dev-user", ownerId: "default-owner" });
});

test("DevAuthProvider: known key returns the mapped owner and apikey prefix subject", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: { "known-key-123": "mapped-owner" },
  });

  const result = await provider.authenticate({
    headers: { authorization: "Bearer known-key-123" },
  });

  assert.deepEqual(result, { subject: "apikey:known-ke", ownerId: "mapped-owner" });
});

test("DevAuthProvider: unknown key falls through to the default owner", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: { "known-key-123": "mapped-owner" },
  });

  const result = await provider.authenticate({
    headers: { authorization: "Bearer unknown-key" },
  });

  assert.deepEqual(result, { subject: "dev-user", ownerId: "default-owner" });
});

test("DevAuthProvider: array-valued authorization header uses the first value", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: { "known-key-123": "mapped-owner" },
  });

  const result = await provider.authenticate({
    headers: { authorization: ["Bearer known-key-123", "Bearer unknown-key"] },
  });

  assert.deepEqual(result, { subject: "apikey:known-ke", ownerId: "mapped-owner" });
});

test("DevAuthProvider: empty apiKeys config returns the default owner", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: {},
  });

  const result = await provider.authenticate({
    headers: { authorization: "Bearer any-key" },
  });

  assert.deepEqual(result, { subject: "dev-user", ownerId: "default-owner" });
});

test("DevAuthProvider: non-Bearer header returns the default owner", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
    apiKeys: { "known-key-123": "mapped-owner" },
  });

  const result = await provider.authenticate({
    headers: { authorization: "Basic known-key-123" },
  });

  assert.deepEqual(result, { subject: "dev-user", ownerId: "default-owner" });
});

test("DevAuthProvider: omitted apiKeys config returns the default owner", async () => {
  const provider = new DevAuthProvider({
    defaultOwnerId: "default-owner",
  });

  const result = await provider.authenticate({
    headers: { authorization: "Bearer known-key-123" },
  });

  assert.deepEqual(result, { subject: "dev-user", ownerId: "default-owner" });
});

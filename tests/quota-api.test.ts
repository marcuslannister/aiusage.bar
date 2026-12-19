import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { loadProvider } from "../src/api.ts";
import { host, requestURL } from "./helpers.ts";

host();

test("Claude status line reads only the snapshot, even when it is missing or expired", async () => {
  const now = Math.floor(Date.now() / 1000);
  const data = {
    updated_at: now - 120,
    five_hour: { used_percentage: 0, resets_at: now + 60 },
    seven_day: { used_percentage: 42, resets_at: now + 3600 },
  };
  const reads: string[] = [];
  let content = JSON.stringify(data);
  let forbidden = 0;
  const deny = () => {
    forbidden++;
    throw new Error("Unexpected credential or network access");
  };
  const originalFetch = globalThis.fetch;
  Object.assign($metrix, {
    readFile: async (path: string) => {
      reads.push(path);
      if (!content) throw new Error("ENOENT");
      return content;
    },
    secret: deny,
    readCredential: deny,
  });
  globalThis.fetch = deny;
  try {
    const load = () => loadProvider("claude", { claudeStatusLine: true });
    const usage = await load();
    assert.equal(usage.reportedAt, data.updated_at * 1000);
    assert.deepEqual(
      usage.windows.map((w) => w.used),
      [0, 42],
    );
    assert.equal(usage.windows[1]?.resetsAt, data.seven_day.resets_at * 1000);
    data.five_hour.resets_at = now - 1;
    content = JSON.stringify(data);
    assert.deepEqual(
      (await load()).windows.map((w) => w.key),
      ["seven_day"],
    );
    data.seven_day.resets_at = now - 1;
    for (content of [JSON.stringify(data), "{", ""]) {
      assert.equal((await load()).windows.length, 0);
    }
    assert.deepEqual(reads, Array(5).fill("~/.cache/claude-code/rate-limits.json"));
    assert.equal(forbidden, 0);
  } finally {
    globalThis.fetch = originalFetch;
    host();
  }
});

test("keeps Gemini quota windows beyond the seventh", async () => {
  Object.assign($metrix, {
    readFile: undefined,
    files: {
      read: async () => new TextEncoder().encode(JSON.stringify({ access_token: "fixture" })),
    },
  });
  globalThis.fetch = async (url) =>
    Response.json(
      (url instanceof Request ? url.url : url.toString()).includes("retrieveUserQuota")
        ? {
            buckets: Array.from({ length: 8 }, (_, i) => ({
              modelId: `gemini-model-${i}`,
              remainingFraction: i === 7 ? 0.01 : 0.8,
            })),
          }
        : {},
    );
  const usage = await loadProvider("gemini");
  assert.equal(usage.status, "ok");
  assert.equal(usage.windows.length, 8);
  assert.equal(Math.round(usage.windows[0]!.used), 99);
});

test("uses the new Claude account after a credential change and parses extended fields", async () => {
  let raw = JSON.stringify({
    claudeAiOauth: {
      accessToken: "old",
      refreshToken: "old-refresh",
      expiresAt: 1,
      subscriptionType: "max",
    },
  });
  Object.assign($metrix, {
    secret: (name: string) => (name === "claude" ? raw : ""),
    readFile: async () => {
      throw new Error("ENOENT");
    },
    readCredential: undefined,
  });
  globalThis.fetch = async (url, init) => {
    if (requestURL(url).endsWith("/oauth/token"))
      return Response.json({ access_token: "old-renewed", expires_in: 3600 });
    const access = new Headers(init?.headers).get("Authorization");
    return Response.json({
      five_hour: { utilization: access === "Bearer new" ? 70 : 10 },
      seven_day: { utilization: 25 },
      seven_day_sonnet: { utilization: 40 },
      seven_day_oauth_apps: { utilization: 15 },
      extra_usage: { is_enabled: true, used_credits: 1250, monthly_limit: 5000 },
    });
  };
  const first = await loadProvider("claude");
  assert.equal(first.status, "ok");
  assert.equal(first.plan, "Max");
  assert.equal(first.windows[0]?.used, 10);
  assert.ok(first.windows.some((w) => w.name === "Sonnet" && w.used === 40));
  assert.ok(first.windows.some((w) => w.name === "OAuth apps" && w.used === 15));
  assert.equal(first.extras?.[0]?.value, "$12.50 / $50");
  assert.equal(first.extras?.[0]?.used, 25);

  raw = JSON.stringify({ accessToken: "new" });
  const current = await loadProvider("claude");
  assert.equal(current.status, "ok");
  assert.equal(current.windows[0]?.used, 70);
});

test("falls back from credentials file to macOS Keychain for Claude", async () => {
  const calls: Array<{ service: string; account: string }> = [];
  Object.assign($metrix, {
    userName: "alice",
    secret: () => "",
    caniuse: async () => true,
    readFile: async () => {
      throw new Error("ENOENT");
    },
    readCredential: async (service: string, account: string) => {
      calls.push({ service, account });
      if (account === "alice") {
        return JSON.stringify({
          claudeAiOauth: { accessToken: "kc-token", subscriptionType: "pro" },
        });
      }
      throw new Error("not found");
    },
  });
  globalThis.fetch = async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer kc-token");
    return Response.json({ five_hour: { utilization: 33 } });
  };
  const usage = await loadProvider("claude");
  assert.equal(usage.status, "ok");
  assert.equal(usage.plan, "Pro");
  assert.equal(usage.windows[0]?.used, 33);
  assert.deepEqual(calls, [{ service: "Claude Code-credentials", account: "alice" }]);
});

test("reads Codex token, optional account ID, code review, additional limits, and credits", async () => {
  let tokens: Record<string, string> = {
    access_token: "old",
    refresh_token: "old-refresh",
    account_id: "old-account",
  };
  let readPath = "";
  Object.assign($metrix, {
    readFile: async (path: string) => {
      readPath = path;
      return JSON.stringify({ tokens });
    },
  });
  globalThis.fetch = async (url, init) => {
    if (requestURL(url).endsWith("/oauth/token"))
      return Response.json({ access_token: "old-renewed", expires_in: 3600 });
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") === "Bearer old") return new Response(null, { status: 401 });
    const isNew =
      headers.get("Authorization") === "Bearer new" && headers.get("chatgpt-account-id") === null;
    return Response.json({
      plan_type: isNew ? "chatgpt_plus" : "prolite",
      rate_limit: {
        primary_window: { used_percent: isNew ? 70 : 10, limit_window_seconds: 18000 },
      },
      code_review_rate_limit: {
        primary_window: { used_percent: 45, limit_window_seconds: 604800 },
      },
      additional_rate_limits: [
        {
          limit_name: "Codex Spark",
          rate_limit: { primary_window: { used_percent: 22, limit_window_seconds: 18000 } },
        },
      ],
      credits: { has_credits: true, balance: 123.45 },
    });
  };
  const first = await loadProvider("codex", { codexAuth: "~/custom/codex.json" });
  assert.equal(readPath, "~/custom/codex.json");
  assert.equal(first.name, "Codex");
  assert.equal(first.plan, "Pro Lite");
  assert.equal(first.windows[0]?.used, 10);
  assert.ok(first.windows.some((w) => w.name === "Code review" && w.used === 45));
  assert.ok(first.windows.some((w) => w.name === "Codex Spark" && w.used === 22));
  assert.equal(first.extras?.[0]?.value, "123.45");

  // Account ID is optional in newer Codex auth files.
  tokens = { access_token: "new", refresh_token: "new-refresh" };
  const current = await loadProvider("codex");
  assert.equal(current.status, "ok");
  assert.equal(current.plan, "Plus");
  assert.equal(current.windows[0]?.used, 70);
});

test("missing local credentials from Go host readFile classify as missing, not error", async () => {
  Object.assign($metrix, {
    readFile: async (path: string) => {
      throw new Error(`script: $metrix.readFile("${path}"): open ${path}: file does not exist`);
    },
  });
  const codex = await loadProvider("codex");
  assert.equal(codex.status, "missing");
  assert.equal(codex.windows.length, 0);
});

test("skips macOS Keychain lookup on non-darwin platforms", async () => {
  const prevPlatform = $metrix.platform;
  let called = false;
  try {
    Object.assign($metrix, {
      platform: "linux",
      secret: () => "",
      readFile: async () => {
        throw new Error("ENOENT");
      },
      readCredential: async () => {
        called = true;
        return JSON.stringify({ claudeAiOauth: { accessToken: "should-not-read" } });
      },
    });
    const usage = await loadProvider("claude");
    assert.equal(usage.status, "missing");
    assert.equal(called, false);
  } finally {
    Object.assign($metrix, { platform: prevPlatform });
  }
});

test("localizes built-in provider errors in English with no Chinese text and redacts echoed tokens", async () => {
  const CJK = /[\u4e00-\u9fff]/;

  // Missing / invalid credentials across providers in English mode produce zero Chinese text.
  Object.assign($metrix, {
    platform: "linux",
    secret: () => "",
    readFile: async () => {
      throw new Error("ENOENT");
    },
    readCredential: undefined,
  });
  for (const id of ["claude", "codex", "gemini", "grok"] as const) {
    const res = await loadProvider(id, {}, "en");
    assert.equal(res.status, "missing");
    assert.doesNotMatch(res.error ?? "", CJK);
    assert.doesNotMatch(res.hint ?? "", CJK);
  }

  // Rate-limited and empty responses stay English and redact tokens echoed in HTTP error bodies.
  const leakedToken = "sk-ant-oat01-super-secret-value";
  Object.assign($metrix, {
    secret: (name: string) => (name === "claude" ? leakedToken : ""),
  });
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: `Rejected Bearer ${leakedToken} and {"access_token":"jwt-secret-999"}`,
      }),
      { status: 500 },
    );
  const failed = await loadProvider("claude", {}, "en");
  assert.equal(failed.status, "error");
  assert.doesNotMatch(failed.error ?? "", CJK);
  assert.doesNotMatch(failed.error ?? "", /sk-ant-oat01-super-secret-value/);
  assert.doesNotMatch(failed.error ?? "", /jwt-secret-999/);
  assert.match(failed.error ?? "", /HTTP 500/);

  globalThis.fetch = async () => new Response("slow down", { status: 429 });
  const limited = await loadProvider("claude", {}, "en");
  assert.equal(limited.status, "error");
  assert.doesNotMatch(limited.error ?? "", CJK);
  assert.match(limited.error ?? "", /rate limit/i);

  globalThis.fetch = async () => Response.json({});
  const empty = await loadProvider("claude", {}, "en");
  assert.equal(empty.status, "error");
  assert.doesNotMatch(empty.error ?? "", CJK);
});

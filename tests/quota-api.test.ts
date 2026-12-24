import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { loadProvider } from "../src/api.ts";
import { host, requestURL, type FetchInput } from "./helpers.ts";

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
const oauth = (name: string, expiresAt: number) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: name, refreshToken: `${name}-refresh`, expiresAt },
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

test("uses a live Keychain token when the Claude credentials file has expired", async () => {
  let keychain = oauth("keychain", Date.now() + 3_600_000);
  Object.assign($metrix, {
    userName: "alice",
    secret: () => "",
    caniuse: async () => true,
    readFile: async () => oauth("file", 1),
    readCredential: async () => keychain,
  });
  const requests: string[] = [];
  globalThis.fetch = async (url, init) => {
    if (requestURL(url).endsWith("/oauth/token")) {
      requests.push(`renew ${(init!.body as URLSearchParams).get("refresh_token")}`);
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    requests.push(new Headers(init?.headers).get("Authorization") ?? "");
    return Response.json({ five_hour: { utilization: 33 } });
  };
  const usage = await loadProvider("claude");
  assert.equal(usage.status, "ok");
  assert.deepEqual(requests, ["Bearer keychain"]);

  // An expired Keychain token does not replace the file: Claude Code owns its refresh token.
  keychain = oauth("keychain-expired", 1);
  requests.length = 0;
  await loadProvider("claude");
  assert.deepEqual(requests, ["renew file-refresh"]);
});

const SIGN_IN_AGAIN = "登录已过期，请运行 claude 重新登录";

// Fake Claude sign-in. Each test uses its own file token, because the renewal cache outlives a test.
function claudeHost(file: string, keychain: (account: string) => string) {
  const log = {
    keychainReads: 0,
    requests: [] as string[],
    rejected: "",
    renewalStatus: 200,
    // Usage API status for each access token that does not succeed.
    usage: {} as Record<string, number>,
    // Body of each failed response.
    body: "",
  };
  Object.assign($metrix, {
    userName: "alice",
    secret: () => "",
    caniuse: async () => true,
    readFile: async () => file,
    readCredential: async (_service: string, account: string) => {
      log.keychainReads++;
      return keychain(account);
    },
  });
  globalThis.fetch = async (url, init) => {
    if (requestURL(url).endsWith("/oauth/token")) {
      const refresh = (init!.body as URLSearchParams).get("refresh_token");
      log.requests.push(`renew ${refresh}`);
      if (log.renewalStatus !== 200) {
        return new Response(log.body || null, { status: log.renewalStatus });
      }
      return Response.json({ access_token: `${refresh}-renewed`, expires_in: 3600 });
    }
    const bearer = new Headers(init?.headers).get("Authorization") ?? "";
    log.requests.push(bearer);
    const token = bearer.slice("Bearer ".length);
    const status = token === log.rejected ? 401 : log.usage[token];
    if (status) return new Response(log.body || null, { status });
    return Response.json({ five_hour: { utilization: 33 } });
  };
  return log;
}

test("never renews with the Keychain refresh token that replaced an expired file", async () => {
  const log = claudeHost(oauth("file-401", 1), () => oauth("keychain-401", Date.now() + 3_600_000));
  log.rejected = "keychain-401";
  const usage = await loadProvider("claude", {}, "zh");
  assert.equal(usage.error, SIGN_IN_AGAIN);
  assert.deepEqual(log.requests, ["Bearer keychain-401"]);
});

test("reads the Keychain when the Claude credentials file holds empty tokens", async () => {
  const empty = JSON.stringify({
    claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0 },
  });
  const log = claudeHost(empty, () => oauth("keychain-empty-file", Date.now() + 3_600_000));
  const usage = await loadProvider("claude");
  assert.equal(usage.status, "ok");
  assert.deepEqual(log.requests, ["Bearer keychain-empty-file"]);
});

const USE_CLAUDE_CODE = "令牌已过期，使用一次 Claude Code 即可续期";

// Claude Code's own record with an expired access token.
const expired = (refreshToken: string, refreshTokenExpiresAt = Date.now() + 36_000_000) =>
  JSON.stringify({
    claudeAiOauth: { accessToken: "kc", refreshToken, expiresAt: 1, refreshTokenExpiresAt },
  });

for (const [name, keychain, message] of [
  ["can still renew", expired("kc-refresh"), USE_CLAUDE_CODE],
  ["has an expired renewal token", expired("kc-refresh", 1), SIGN_IN_AGAIN],
  ["has no renewal token", expired(""), SIGN_IN_AGAIN],
] as const) {
  test(`reports what to do when an old file is refused and Claude Code ${name}`, async () => {
    const log = claudeHost(oauth(`stale ${name}`, 1), () => keychain);
    log.renewalStatus = 400;
    const usage = await loadProvider("claude", {}, "zh");
    assert.equal(usage.error, message);
    assert.deepEqual(log.requests, [`renew stale ${name}-refresh`]);
  });

  test(`never renews the Keychain token without a file when Claude Code ${name}`, async () => {
    const log = claudeHost("", () => keychain);
    Object.assign($metrix, {
      readFile: async () => {
        throw new Error("ENOENT");
      },
    });
    const usage = await loadProvider("claude", {}, "zh");
    assert.equal(usage.error, message);
    assert.deepEqual(log.requests, []);
  });
}

test("reports what to do when the credentials file is empty and the Keychain token expired", async () => {
  const empty = JSON.stringify({ claudeAiOauth: { accessToken: "", expiresAt: 0 } });
  const log = claudeHost(empty, () => expired("kc-refresh"));
  const usage = await loadProvider("claude", {}, "zh");
  assert.equal(usage.error, USE_CLAUDE_CODE);
  assert.deepEqual(log.requests, []);
});

test("keeps the real error when the old file renewal hits an outage", async () => {
  const log = claudeHost(oauth("stale-outage", 1), () => expired("kc-refresh"));
  log.renewalStatus = 500;
  const usage = await loadProvider("claude");
  assert.equal(usage.error, "HTTP 500");
});

test("ignores auth status text in the body of a failed renewal", async () => {
  const log = claudeHost(oauth("stale-body", 1), () => expired("kc-refresh"));
  log.renewalStatus = 500;
  log.body = "upstream HTTP 400 invalid_grant";
  const usage = await loadProvider("claude", {}, "en");
  assert.equal(usage.error, "HTTP 500: upstream HTTP 400 invalid_grant");
  assert.deepEqual(log.requests, ["renew stale-body-refresh"]);
});
test("keeps a user-selected Claude credentials file ahead of the Keychain", async () => {
  const log = claudeHost(oauth("custom", 1), () => oauth("other", Date.now() + 3_600_000));
  const usage = await loadProvider("claude", { claudeCredentials: "~/work/claude.json" });
  assert.equal(usage.status, "ok");
  assert.deepEqual(log.requests, ["renew custom-refresh", "Bearer custom-refresh-renewed"]);
  assert.equal(log.keychainReads, 0);
});

test("reads the Keychain again only after the renewed file token expires", async () => {
  let keychain = "";
  const log = claudeHost(oauth("cached", 1), () => keychain);
  await loadProvider("claude");
  assert.deepEqual(log.requests, ["renew cached-refresh", "Bearer cached-refresh-renewed"]);

  keychain = oauth("keychain-later", Date.now() + 36_000_000);
  log.keychainReads = 0;
  log.requests.length = 0;
  await loadProvider("claude");
  assert.deepEqual(log.requests, ["Bearer cached-refresh-renewed"]);
  assert.equal(log.keychainReads, 0);

  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 7_200_000);
  try {
    log.requests.length = 0;
    await loadProvider("claude");
    assert.deepEqual(log.requests, ["Bearer keychain-later"]);
  } finally {
    clock.mockRestore();
  }
});

test("ignores a Keychain record that has no access token", async () => {
  let second = oauth("second", Date.now() + 3_600_000);
  const log = claudeHost(oauth("no-access", 1), (account) => (account === "alice" ? "{}" : second));
  await loadProvider("claude");
  assert.deepEqual(log.requests, ["Bearer second"]);

  second = "{}";
  log.requests.length = 0;
  const usage = await loadProvider("claude");
  assert.equal(usage.status, "ok");
  assert.deepEqual(log.requests, ["renew no-access-refresh", "Bearer no-access-refresh-renewed"]);
});

test("goes on to the Keychain when the Claude credentials file is only white space", async () => {
  const log = claudeHost(" \n", () => oauth("blank", Date.now() + 3_600_000));
  await loadProvider("claude");
  Object.assign($metrix, {
    readFile: undefined,
    files: { read: async () => new TextEncoder().encode(" \n") },
  });
  await loadProvider("claude");
  assert.deepEqual(log.requests, ["Bearer blank", "Bearer blank"]);
});

test("drops a rejected token in memory when a renewal does not fix it", async () => {
  const cases = [
    { name: "renewal-refused", renewalStatus: 400, next: "Bearer recovery" },
    { name: "still-rejected", renewalStatus: 200, next: "Bearer recovery" },
    // An outage keeps the token: its refresh token can be newer than the one in the file.
    { name: "outage", renewalStatus: 503, next: "Bearer outage-refresh-renewed" },
  ];
  for (const { name, renewalStatus, next } of cases) {
    let keychain = "";
    const log = claudeHost(oauth(name, 1), () => keychain);
    await loadProvider("claude");

    keychain = oauth("recovery", Date.now() + 3_600_000);
    log.rejected = `${name}-refresh-renewed`;
    log.renewalStatus = renewalStatus;
    assert.equal((await loadProvider("claude")).status, "ok", name);

    log.rejected = "";
    log.requests.length = 0;
    await loadProvider("claude");
    assert.deepEqual(log.requests, [next], name);
  }
});

const live = (name: string) => oauth(name, Date.now() + 3_600_000);

test("falls back to the Keychain when the server rejects a live default-file token", async () => {
  const log = claudeHost(live("repro"), () => live("kc-repro"));
  log.rejected = "repro";
  log.renewalStatus = 400;
  for (const poll of [1, 2]) {
    log.keychainReads = 0;
    log.requests.length = 0;
    const usage = await loadProvider("claude");
    assert.equal(usage.status, "ok", `poll ${poll}`);
    assert.equal(usage.windows[0]?.used, 33);
    assert.deepEqual(log.requests, ["Bearer repro", "renew repro-refresh", "Bearer kc-repro"]);
    assert.equal(log.keychainReads, 1);
  }
});

test("falls back to the Keychain when a rejected default-file token cannot renew", async () => {
  const log = claudeHost("bare-token", () => live("kc-bare"));
  log.rejected = "bare-token";
  const claudeCredentials = `/Users/${$metrix.userName}/.claude/.credentials.json`;
  const usage = await loadProvider("claude", { claudeCredentials });
  assert.equal(usage.status, "ok");
  assert.deepEqual(log.requests, ["Bearer bare-token", "Bearer kc-bare"]);
});

for (const [name, keychain, message] of [
  ["is missing", undefined, SIGN_IN_AGAIN],
  ["is empty", "", SIGN_IN_AGAIN],
  ["can still renew", expired("kc-refresh"), USE_CLAUDE_CODE],
  ["has an expired renewal token", expired("kc-refresh", 1), SIGN_IN_AGAIN],
] as const) {
  test(`reports what to do when a live file token is rejected and the Keychain record ${name}`, async () => {
    const log = claudeHost(live(`dead ${name}`), () => {
      if (keychain === undefined) throw new Error("not found");
      return keychain;
    });
    log.rejected = `dead ${name}`;
    log.renewalStatus = 400;
    const usage = await loadProvider("claude", {}, "zh");
    assert.equal(usage.error, message);
    assert.deepEqual(log.requests, [`Bearer dead ${name}`, `renew dead ${name}-refresh`]);
  });
}

test("keeps the outage error when a rejected token has no Keychain replacement", async () => {
  const log = claudeHost(live("dead-outage"), () => "");
  log.rejected = "dead-outage";
  log.renewalStatus = 503;
  const usage = await loadProvider("claude");
  assert.equal(usage.error, "HTTP 503");
});

test("stops when the server also rejects the Keychain token", async () => {
  const log = claudeHost(live("dead-both"), () => live("kc-dead"));
  log.usage = { "dead-both": 401, "kc-dead": 401 };
  log.renewalStatus = 400;
  const usage = await loadProvider("claude", {}, "zh");
  assert.equal(usage.error, SIGN_IN_AGAIN);
  assert.deepEqual(log.requests, ["Bearer dead-both", "renew dead-both-refresh", "Bearer kc-dead"]);
});

test("never replaces a rejected manual override or user-selected file with the Keychain", async () => {
  for (const source of ["override", "selected"]) {
    const log = claudeHost(live(source), () => live("kc-other"));
    if (source === "override") Object.assign($metrix, { secret: () => live(source) });
    log.rejected = source;
    log.renewalStatus = 400;
    const usage = await loadProvider(
      "claude",
      source === "selected" ? { claudeCredentials: "~/work/claude.json" } : {},
    );
    assert.equal(usage.error, "HTTP 400", source);
    assert.deepEqual(log.requests, [`Bearer ${source}`, `renew ${source}-refresh`]);
    assert.equal(log.keychainReads, 0);
  }
});

test("does not read the Keychain for a usage error other than 401", async () => {
  const cases: Array<[string, Record<string, number>]> = [
    ["limited", { limited: 429 }],
    ["broken", { broken: 500 }],
    // The renewal works and the usage API then fails.
    ["renewed", { renewed: 401, "renewed-refresh-renewed": 500 }],
  ];
  for (const [name, statuses] of cases) {
    const log = claudeHost(live(name), () => live("kc-unused"));
    log.usage = statuses;
    assert.equal((await loadProvider("claude")).status, "error", name);
    assert.equal(log.keychainReads, 0, name);
  }
});

test("reads the status of a failed response, not a status that its body names", async () => {
  const later = Date.now() + 3_600_000;
  // The expired Keychain record takes two reads, one for each account.
  const cases: Array<[string, number, Record<string, number>, number, number, number]> = [
    ["usage-500", later, { "usage-500": 500 }, 200, 500, 0],
    ["renewed-500", later, { "renewed-500": 401, "renewed-500-refresh-renewed": 500 }, 200, 500, 0],
    ["renewal-503", later, { "renewal-503": 401 }, 503, 503, 2],
    ["old-file-503", 1, {}, 503, 503, 2],
  ];
  for (const [name, expiresAt, usage, renewalStatus, status, reads] of cases) {
    const log = claudeHost(oauth(name, expiresAt), () => expired("kc-refresh"));
    Object.assign(log, { usage, renewalStatus, body: "upstream HTTP 401" });
    const { error } = await loadProvider("claude");
    assert.equal(error, `HTTP ${status}: upstream HTTP 401`, name);
    assert.equal(log.keychainReads, reads, name);
  }
});

test("does not reuse a rejected cached token for an identical Keychain record", async () => {
  const record = live("twin");
  const log = claudeHost(record, () => record);
  log.usage = { twin: 401 };
  await loadProvider("claude");

  // The renewed token is now rejected, the renewal is down, and the record's token works.
  log.usage = { "twin-refresh-renewed": 401 };
  log.renewalStatus = 503;
  log.requests.length = 0;
  assert.equal((await loadProvider("claude")).status, "ok");
  assert.deepEqual(log.requests, [
    "Bearer twin-refresh-renewed",
    "renew twin-refresh",
    "Bearer twin",
  ]);

  // The file keeps its renewed token.
  log.usage = {};
  log.requests.length = 0;
  await loadProvider("claude");
  assert.deepEqual(log.requests, ["Bearer twin-refresh-renewed"]);
});
test("treats the default path with an expanded ~ as the default path", async () => {
  const log = claudeHost(oauth("expanded", 1), () =>
    oauth("from-keychain", Date.now() + 3_600_000),
  );
  const home = `/Users/${$metrix.userName}`;
  await loadProvider("claude", { claudeCredentials: `${home}/.claude/.credentials.json` });
  assert.deepEqual(log.requests, ["Bearer from-keychain"]);

  log.requests.length = 0;
  await loadProvider("claude", { claudeCredentials: `${home}/work/.claude/.credentials.json` });
  assert.deepEqual(log.requests, ["renew expanded-refresh", "Bearer expanded-refresh-renewed"]);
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

test("uses the real HTTP status instead of matching status text in error bodies", async () => {
  const requests: string[] = [];
  const respond = (body: string | null, status: number) =>
    vi.stubGlobal("fetch", async (url: FetchInput) => {
      requests.push(requestURL(url));
      return new Response(body, { status });
    });
  Object.assign($metrix, {
    platform: "darwin",
    userName: "alice",
    secret: () => "",
    caniuse: async () => true,
    readFile: async () => oauth("body-status-claude", Date.now() + 3_600_000),
    readCredential: async () => {
      throw new Error("not found");
    },
  });
  respond("upstream HTTP 401 gateway error", 500);
  const claude = await loadProvider("claude", {}, "en");
  assert.equal(claude.status, "error");
  assert.match(claude.error ?? "", /^HTTP 500/);
  assert.deepEqual(requests, ["https://api.anthropic.com/api/oauth/usage"]);

  requests.length = 0;
  Object.assign($metrix, {
    readFile: async () =>
      JSON.stringify({
        tokens: { access_token: "body-status-codex", refresh_token: "body-status-refresh" },
      }),
  });
  respond("upstream HTTP 401 and HTTP 403 not found", 500);
  const codex = await loadProvider("codex", {}, "en");
  assert.equal(codex.status, "error");
  assert.match(codex.error ?? "", /^HTTP 500/);
  assert.doesNotMatch(codex.error ?? "", /session expired/i);
  assert.deepEqual(requests, ["https://chatgpt.com/backend-api/wham/usage"]);

  requests.length = 0;
  respond(null, 403);
  const refused = await loadProvider("codex", {}, "en");
  assert.equal(refused.status, "error");
  assert.match(refused.error ?? "", /session expired/i);
  assert.deepEqual(requests, ["https://chatgpt.com/backend-api/wham/usage"]);
});

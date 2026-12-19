import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  fetchRelay,
  loadRelay,
  loadRelayConfigs,
  parseGenericPayload,
  parseNewApiBody,
  parseOpenRouterPayload,
  parseSub2Api,
  readRelayTokens,
  RELAYS_STORAGE_KEY,
  writeRelayTokens,
} from "../src/relay.ts";
import { DAY, type RelayConfig } from "../src/types.ts";
import { capture, click, host, nodes, requestURL, text } from "./helpers.ts";

const baseRelay = (overrides: Partial<RelayConfig> = {}): RelayConfig => ({
  id: "relay-1",
  type: "sub2api",
  name: "Acme Relay",
  baseUrl: "https://relay.example.com",
  path: "/v1/usage",
  userId: "",
  ...overrides,
});

test("parses all four sub2api modes: subscription, quota, rate limits, and wallet balance", () => {
  const relay = baseRelay();

  const sub = parseSub2Api(relay, {
    isValid: true,
    planName: "Claude Team",
    remaining: 8,
    unit: "USD",
    subscription: {
      daily_usage_usd: 2,
      daily_limit_usd: 10,
      weekly_usage_usd: 20,
      weekly_limit_usd: 40,
      monthly_usage_usd: 60,
      monthly_limit_usd: 100,
      weekly_window_start: "2026-11-25T00:00:00Z",
      expires_at: "2026-12-31T00:00:00Z",
    },
  });
  assert.equal(sub.plan, "Claude Team");
  assert.equal(sub.windows.length, 3);
  assert.equal(sub.windows[0]?.used, 20);
  assert.equal(sub.windows[0]?.detail, "$2.00 / $10.00");
  assert.equal(sub.windows[1]?.resetsAt, Date.parse("2026-11-25T00:00:00Z") + 7 * DAY);
  assert.equal(sub.extras?.[0]?.value, "$8.00");

  const quota = parseSub2Api(relay, {
    isValid: true,
    quota: { used: 12.5, limit: 50, remaining: 37.5, unit: "USD" },
  });
  assert.equal(quota.windows[0]?.used, 25);
  assert.equal(quota.windows[0]?.detail, "$12.50 / $50.00");
  assert.equal(quota.extras?.[0]?.value, "$37.50");

  const rl = parseSub2Api(relay, {
    isValid: true,
    rate_limits: [
      { window: "5h", used: 3, limit: 10, remaining: 7, reset_at: "2026-11-29T18:00:00Z" },
      { window: "7d", used: 40, limit: 50, remaining: 10 },
    ],
  });
  assert.equal(rl.windows.length, 2);
  assert.equal(rl.windows[0]?.span, 5 * 3_600_000);
  assert.equal(rl.windows[0]?.used, 30);
  assert.equal(rl.windows[0]?.resetsAt, Date.parse("2026-11-29T18:00:00Z"));
  assert.equal(rl.windows[1]?.used, 80);

  const wallet = parseSub2Api(relay, {
    isValid: true,
    planName: "钱包余额",
    remaining: 18.4,
    unit: "USD",
  });
  assert.equal(wallet.windows.length, 0);
  assert.equal(wallet.plan, undefined);
  assert.equal(wallet.extras?.[0]?.value, "$18.40");
});

test("parses new-api account balance, token usage quota units, and subscription fallback", async () => {
  const relay = baseRelay({ type: "newapi", path: "/api/user/self", userId: "108" });

  // 1. /api/user/self account balance (500,000 quota = $1)
  const selfRes = parseNewApiBody(relay, {
    success: true,
    data: { quota: 2_500_000, used_quota: 750_000, status: 1, group: "vip" },
  });
  assert.equal(selfRes.plan, "vip");
  assert.equal(selfRes.extras?.[0]?.value, "$5.00");
  assert.equal(selfRes.extras?.[1]?.value, "$1.50");

  // 2. /api/usage/token (QuantumNous/new-api raw quota units)
  const tokenRes = parseNewApiBody(relay, {
    code: true,
    data: {
      object: "token_usage",
      name: "Work Key",
      total_granted: 1_000_000,
      total_used: 250_000,
      total_available: 750_000,
      unlimited_quota: false,
    },
  });
  assert.equal(tokenRes.plan, "Work Key");
  assert.equal(tokenRes.windows[0]?.used, 25);
  assert.equal(tokenRes.windows[0]?.detail, "$0.50 / $2.00");
  assert.equal(tokenRes.extras?.[0]?.value, "$1.50");

  // 3. Automatic fallback from /api/user/self to /dashboard/billing/subscription + usage
  const seenHeaders: Array<{ url: string; userHeader: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    const url = requestURL(input);
    const headers = new Headers(init?.headers);
    seenHeaders.push({ url, userHeader: headers.get("new-api-user") });
    if (url.endsWith("/api/user/self")) {
      return new Response(JSON.stringify({ success: false, message: "unauthorized" }), {
        status: 401,
      });
    }
    if (url.endsWith("/dashboard/billing/subscription")) {
      return Response.json({ hard_limit_usd: 20, access_until: 1798675200 });
    }
    if (url.endsWith("/dashboard/billing/usage")) {
      return Response.json({ total_usage: 550 }); // $5.50
    }
    return new Response(null, { status: 404 });
  };

  const fallback = await fetchRelay(relay, "sk-sub-key");
  assert.equal(fallback.status, "ok");
  assert.equal(fallback.windows[0]?.used, 27.5);
  assert.equal(fallback.windows[0]?.detail, "$5.50 / $20.00");
  assert.equal(fallback.extras?.[0]?.value, "$14.50");
  // /api/user/self sent New-Api-User; subscription endpoints must NOT send New-Api-User.
  assert.equal(seenHeaders[0]?.userHeader, "108");
  assert.equal(seenHeaders[1]?.userHeader, null);
  assert.equal(seenHeaders[2]?.userHeader, null);
});

test("parses OpenRouter key limits, credits enrichment, and generic relay", async () => {
  const orRelay = baseRelay({
    type: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai",
    path: "/api/v1/key",
  });

  // Period-limited key uses limit - limit_remaining for current-period percent
  const limited = parseOpenRouterPayload(orRelay, {
    data: { limit: 100, limit_remaining: 60, usage: 250, limit_reset: "monthly" },
  });
  assert.equal(limited.windows[0]?.used, 40);
  assert.equal(limited.windows[0]?.span, 30 * DAY);
  assert.equal(limited.windows[0]?.detail, "$40.00 / $100.00");
  assert.equal(limited.extras?.[0]?.value, "$60.00");

  // Unlimited key automatically queries /api/v1/credits
  globalThis.fetch = async (input) => {
    const url = requestURL(input);
    if (url.endsWith("/api/v1/key")) {
      return Response.json({ data: { limit: null, limit_remaining: null, usage: 3.5 } });
    }
    if (url.endsWith("/api/v1/credits")) {
      return Response.json({ data: { total_credits: 50, total_usage: 12.5 } });
    }
    return new Response(null, { status: 404 });
  };
  const enriched = await fetchRelay(orRelay, "sk-or-v1-test");
  assert.equal(enriched.windows[0]?.used, 25);
  assert.equal(enriched.extras?.[0]?.value, "$37.50");

  // Generic relay with CNY unit
  const gen = parseGenericPayload(baseRelay({ type: "generic", name: "CN Relay" }), {
    is_active: true,
    unit: "CNY",
    quota: { used: 30, limit: 100, remaining: 70 },
    extra: "月度套餐",
  });
  assert.equal(gen.windows[0]?.used, 30);
  assert.equal(gen.windows[0]?.detail, "¥30.00 / ¥100.00");
  assert.equal(gen.extras?.[0]?.value, "¥70.00");
  assert.equal(gen.extras?.[1]?.value, "月度套餐");
});

test("manages relay lifecycle with synchronous permission request, keychain secrets, and revoke", async () => {
  const { secrets } = host();
  const state = await import("../src/state.ts");
  state.resetRelayStateForTest([]);

  const requested: unknown[] = [];
  const revoked: unknown[] = [];
  let grantNext = false;
  Object.assign($metrix, {
    permissions: {
      request: async (spec: unknown) => {
        requested.push(spec);
        return { granted: grantNext };
      },
      list: async () => ({ network: [], dns: [] }),
      revoke: async (spec: unknown) => {
        revoked.push(spec);
      },
    },
  });

  // 1. Denied permission leaves state untouched
  state.openAddRelay();
  state.setRelayDraftType("sub2api");
  state.updateRelayDraft({
    name: "Private Relay",
    baseUrl: "http://10.0.0.5:8080/",
    token: "sk-secret-123",
  });
  assert.equal(await state.submitRelayForm("en"), false);
  assert.equal(state.formPhase, "editing");
  assert.match(state.formError, /permission/i);
  assert.equal(state.relays.length, 0);
  assert.deepEqual(readRelayTokens(), {});
  assert.deepEqual(requested[0], {
    network: [{ origin: "http://10.0.0.5:8080", fromURL: true, allowHTTP: true }],
  });

  // 2. Approved permission stores token in keychain secret (never in localStorage)
  grantNext = true;
  globalThis.fetch = async () => Response.json({ isValid: true, remaining: 42, unit: "USD" });
  assert.equal(await state.submitRelayForm("en"), true);
  assert.equal(state.formPhase, "closed");
  assert.equal(state.relays.length, 1);
  const saved = state.relays[0]!;
  assert.equal(saved.baseUrl, "http://10.0.0.5:8080");
  assert.equal(readRelayTokens()[saved.id], "sk-secret-123");
  const rawStorage = localStorage.getItem(RELAYS_STORAGE_KEY) ?? "";
  assert.ok(!rawStorage.includes("sk-secret-123"));
  assert.equal(loadRelayConfigs().length, 1);

  // 3. Editing without re-entering token keeps the saved secret
  state.openEditRelay(saved.id);
  state.updateRelayDraft({ name: "Renamed Relay" });
  assert.equal(await state.submitRelayForm("en"), true);
  assert.equal(state.relays[0]?.name, "Renamed Relay");
  assert.equal(readRelayTokens()[saved.id], "sk-secret-123");

  // 4. Rejects oversized keychain payload (> 2560 UTF-8 bytes)
  await assert.rejects(() => writeRelayTokens({ huge: "x".repeat(2600) }), /2560/);

  // 5. Deleting relay clears secret and revokes unused runtime permission
  await state.deleteRelay(saved.id);
  assert.equal(state.relays.length, 0);
  assert.equal(secrets.has("relayTokens"), false);
  assert.deepEqual(revoked[0], {
    network: [{ origin: "http://10.0.0.5:8080", fromURL: true, allowHTTP: true }],
  });
});

test("edits relays with masked credentials, keyboard submission and explicit deletion", async () => {
  const { secrets } = host();
  const state = await import("../src/state.ts");
  const { renderPanel } = await import("../src/views.ts");
  const relay = baseRelay();
  state.resetRelayStateForTest([relay]);
  secrets.set("relayTokens", JSON.stringify({ [relay.id]: "fixture-saved-token" }));
  state.openEditRelay(relay.id);
  const control = (key: string) =>
    nodes(renderPanel("en")).find((node) => node.props?.key === key)!;
  const panel = renderPanel("en");
  assert.doesNotMatch(JSON.stringify(panel), /fixture-saved-token/);
  assert.equal(control("relay-token").props?.password, true);
  assert.equal(control("relay-token").props?.value, "");
  assert.match(String(control("relay-token").props?.placeholder), /keep saved key/);
  (control("relay-type").props!.onChange as (index: number) => void)(1);
  assert.equal(control("relay-path").props?.value, "/api/user/self");
  assert.ok(control("relay-user-id"));
  await capture("aiusage-edit", renderPanel("en"));
  await capture("aiusage-edit-zh", renderPanel("zh"));
  let requests = 0;
  Object.assign($metrix, {
    permissions: {
      request: async () => {
        requests++;
        return { granted: false };
      },
    },
  });
  (control("relay-user-id").props!.onSubmit as () => void)();
  const busy = renderPanel("en");
  assert.equal(control("relay-save").props?.disabled, true);
  assert.equal(control("relay-type").props?.disabled, true);
  click(control("relay-save"));
  state.closeRelayForm();
  await Promise.resolve();
  assert.equal(requests, 1);
  assert.match(text(renderPanel("en")), /permission/);
  assert.equal(renderPanel("en").props?.preferredHeight, busy.props?.preferredHeight);
  click(control("relay-delete"));
  assert.equal(state.relays.length, 1);
  click(control("relay-confirm-delete"));
  assert.equal(state.relays.length, 0);
  await Promise.resolve();
  assert.equal(secrets.size, 0);
});

test("disables the relay refresh button in flight and masks echoed secrets in errors", async () => {
  const { secrets } = host();
  const state = await import("../src/state.ts");
  const { renderPanel } = await import("../src/views.ts");
  const relay = baseRelay();
  state.resetRelayStateForTest([relay]);
  secrets.set("relayTokens", JSON.stringify({ [relay.id]: "fixture-token" }));
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ error: "Rejected fixture-token" }, { status: 401 });
  };
  state.openDetail("relay:relay-1");
  const refreshButton = () =>
    nodes(renderPanel("en")).find((node) => node.props?.key === "detail-refresh:relay:relay-1")!;
  const request = state.refreshRelay(relay.id);
  assert.equal(refreshButton().props?.disabled, true);
  await state.refreshRelay(relay.id);
  await request;
  assert.equal(calls, 1);
  assert.equal(refreshButton().props?.disabled, false);
  assert.match(text(renderPanel("en")), /Rejected/);
  assert.doesNotMatch(JSON.stringify(renderPanel("en")), /fixture-token/);
});

test("localizes relay errors in English without Chinese text and isolates concurrent refresh vs refreshRelay", async () => {
  const CJK = /[\u4e00-\u9fff]/;
  const { secrets } = host();
  const relay = baseRelay();

  const missingKey = await loadRelay(relay, "", "en");
  assert.equal(missingKey.status, "error");
  assert.doesNotMatch(missingKey.error ?? "", CJK);

  const badUrl = await loadRelay(baseRelay({ baseUrl: "ftp://bad.example" }), "sk-test", "en");
  assert.doesNotMatch(badUrl.error ?? "", CJK);

  assert.throws(
    () => parseSub2Api(relay, { isValid: false }, "en"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.doesNotMatch(err.message, CJK);
      return true;
    },
  );
  assert.throws(
    () =>
      parseNewApiBody(relay, { success: true, data: { quota: 100, status: 2 } }, undefined, "en"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.doesNotMatch(err.message, CJK);
      return true;
    },
  );
  assert.throws(
    () => parseOpenRouterPayload(relay, {}, undefined, "en"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.doesNotMatch(err.message, CJK);
      return true;
    },
  );
  assert.throws(
    () => parseGenericPayload(relay, { is_active: false }, "en"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.doesNotMatch(err.message, CJK);
      return true;
    },
  );

  // Concurrent refresh() (slow, stale $10) must not overwrite a newer refreshRelay() ($99).
  const state = await import("../src/state.ts");
  state.resetRelayStateForTest([relay]);
  secrets.set("relayTokens", JSON.stringify({ [relay.id]: "sk-race" }));
  Object.assign($metrix, {
    platform: "linux",
    readFile: async () => {
      throw new Error("ENOENT");
    },
    readCredential: undefined,
  });

  let callCount = 0;
  let releaseSlowRefresh!: (res: Response) => void;
  const slowStarted = new Promise<void>((resolve) => {
    globalThis.fetch = async (input) => {
      const url = requestURL(input);
      if (url.includes("relay.example.com")) {
        callCount++;
        if (callCount === 1) {
          resolve();
          return new Promise<Response>((res) => {
            releaseSlowRefresh = res;
          });
        }
        return Response.json({ isValid: true, remaining: 99, unit: "USD" });
      }
      return new Response(null, { status: 404 });
    };
  });

  const allRefresh = state.refresh();
  await slowStarted;
  await state.refreshRelay(relay.id);
  const afterRelay = state.items.find((item) => item.id === `relay:${relay.id}`);
  assert.equal(afterRelay?.extras?.[0]?.value, "$99.00");

  releaseSlowRefresh(Response.json({ isValid: true, remaining: 10, unit: "USD" }));
  await allRefresh;
  const afterAll = state.items.find((item) => item.id === `relay:${relay.id}`);
  assert.equal(afterAll?.extras?.[0]?.value, "$99.00");
});

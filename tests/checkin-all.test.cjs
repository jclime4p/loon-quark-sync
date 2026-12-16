"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const runner = require("../checkin-all.cjs");

test("checkin-all CLI parser handles --check, --only, --skip, --delay-ms, --json, --list", () => {
  const parsed = runner.parseCliArgs(["--check", "--only", "quark,bilibili", "--skip=v2ex", "--delay-ms=0", "--json"]);
  assert.equal(parsed.checkOnly, true);
  assert.equal(parsed.json, true);
  assert.equal(parsed.delayMs, 0);
  assert.deepEqual([...parsed.only], ["quark", "bilibili"]);
  assert.deepEqual([...parsed.skip], ["v2ex"]);

  assert.throws(() => runner.parseCliArgs(["--only", "nonexistent"]), /未知平台/);
  assert.throws(() => runner.parseCliArgs(["--delay-ms", "-1"]), /毫秒数/);
  assert.throws(() => runner.parseCliArgs(["--bad"]), /未知参数/);
});

test("checkin-all runs only configured providers, isolates failures and skips unconfigured ones", async () => {
  const sleeps = [];
  const fakeProviders = [
    {
      id: "quark",
      name: "夸克网盘",
      defaultEnv: "QUARK_COOKIE",
      overrideEnv: "QUARK_ENV_NAME",
      run: async () => ({ state: "signed" }),
      format: () => "夸克签到成功"
    },
    {
      id: "alipan",
      name: "阿里云盘",
      defaultEnv: "ALIPAN_REFRESH_TOKEN",
      overrideEnv: "ALIPAN_ENV_NAME",
      run: async () => { throw new Error("token 过期"); },
      format: () => ""
    },
    {
      id: "v2ex",
      name: "V2EX",
      defaultEnv: "V2EX_COOKIE",
      overrideEnv: "V2EX_ENV_NAME",
      run: async () => ({ state: "signed" }),
      format: () => "V2EX 成功"
    }
  ];

  const report = await runner.runAll({
    env: {
      QUARK_COOKIE: "fake-quark",
      ALIPAN_REFRESH_TOKEN: "fake-alipan"
    },
    delayMs: 500,
    providers: fakeProviders,
    sleepImpl: async ms => { sleeps.push(ms); }
  });

  assert.equal(report.okCount, 1);
  assert.equal(report.failedCount, 1);
  assert.equal(report.skippedCount, 1);
  assert.deepEqual(sleeps, [500]);

  const text = runner.formatReport(report);
  assert.match(text, /\[OK\] 夸克网盘：夸克签到成功/);
  assert.match(text, /\[FAIL\] 阿里云盘：token 过期/);
  assert.match(text, /\[SKIP\] V2EX：未配置 V2EX_COOKIE/);
  assert.ok(!text.includes("fake-quark"));
  assert.ok(!text.includes("fake-alipan"));
});

test("checkin-all treats explicitly requested (--only) unconfigured provider as failure", async () => {
  const report = await runner.runAll({
    env: {},
    only: new Set(["quark"]),
    delayMs: 0
  });
  assert.equal(report.failedCount, 1);
  assert.equal(report.okCount, 0);
  assert.match(report.results[0].message, /未配置环境变量 QUARK_COOKIE/);
});

test("checkin-all auto-detects THERMO_TOKEN_* prefix accounts without bare THERMO_TOKEN", async () => {
  const report = await runner.runAll({
    env: { THERMO_TOKEN_2: "Bearer mock-thermo-2" },
    only: new Set(["thermo"]),
    checkOnly: true,
    delayMs: 0,
    fetchImpl: async () => ({ status: 200, text: async () => JSON.stringify({ code: 200, data: { integral: 321 } }) })
  });
  assert.equal(report.okCount, 1);
  assert.equal(report.failedCount, 0);
  assert.match(report.results[0].message, /321/);
});

test("checkin-all auto-scans multi-phone suffixed slots for all platforms and deduplicates identical credentials", async () => {
  const seenCookies = [];
  const report = await runner.runAll({
    env: {
      QUARK_COOKIE_A1B2C3: "__pus=p1; __puus=u1",
      QUARK_COOKIE_D4E5F6: "__pus=p2; __puus=u2",
      QUARK_COOKIE_DUP: "__pus=p1; __puus=u1"
    },
    only: new Set(["quark"]),
    checkOnly: true,
    delayMs: 0,
    fetchImpl: async (url, opts) => {
      seenCookies.push(opts.headers.Cookie);
      if (opts.headers.Cookie.includes("__pus=p2")) {
        return { ok: true, status: 200, headers: { getSetCookie: () => [] }, json: async () => ({ status: 401, code: 31001 }) };
      }
      return { ok: true, status: 200, headers: { getSetCookie: () => [] }, json: async () => ({ status: 200, code: 0, data: { cap_sign: { sign_daily: true } } }) };
    }
  });
  // Deduplicated 3 env vars into 2 unique credentials!
  assert.equal(seenCookies.length, 2);
  assert.equal(report.failedCount, 1);
  assert.match(report.results[0].message, /QUARK_COOKIE_A1B2C3\[OK\]/);
  assert.match(report.results[0].message, /QUARK_COOKIE_D4E5F6\[FAIL\]/);
});

test("sendNotifications notifies only on failure by default, supports Bark/Arcadia/Telegram/Webhook and blocks external HTTP", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, ...opts });
    return { ok: true, status: 200 };
  };

  const okReport = { okCount: 1, failedCount: 0, skippedCount: 0, results: [{ name: "夸克网盘", status: "ok", message: "成功" }] };
  const skipped = await runner.sendNotifications(okReport, { env: { BARK_URL: "https://api.day.app/FakeKey" }, fetchImpl });
  assert.deepEqual(skipped.sent, []);
  assert.equal(calls.length, 0);

  const failReport = {
    okCount: 1,
    failedCount: 1,
    skippedCount: 0,
    results: [
      { name: "夸克网盘", status: "ok", message: "成功" },
      { name: "赛默飞图书馆", status: "failed", message: "认证失效" }
    ]
  };
  const res = await runner.sendNotifications(failReport, {
    env: {
      BARK_URL: "https://api.day.app/FakeKey",
      ARCADIA_NOTIFY_TOKEN: "arc-tok",
      TG_BOT_TOKEN: "tg-tok",
      TG_CHAT_ID: "12345",
      NOTIFY_WEBHOOK_URL: "http://evil.example/insecure"
    },
    fetchImpl
  });
  assert.deepEqual(res.sent, ["bark", "arcadia", "telegram"]);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].channel, "webhook");
  assert.equal(calls[0].url, "https://api.day.app/FakeKey");
  assert.equal(calls[1].url, "http://127.0.0.1:5678/api/open/message/v1/create");
  assert.equal(calls[1].headers["api-token"], "arc-tok");
  assert.match(calls[0].body, /赛默飞图书馆.*认证失效/);
});

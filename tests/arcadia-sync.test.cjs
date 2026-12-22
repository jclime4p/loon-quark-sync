"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sync = require("../arcadia-sync.js");

const BASE_ARGS = {
  server: "https://panel.example",
  token: "arcadia-token-123",
  bark_url: "https://api.day.app/FakeBarkKey",
  auto_setup: true,
  checkin_cron: "20 8 * * *",
  notify: true,
  cooldown: 60,
  quark_enabled: true,
  quark_env: "QUARK_COOKIE",
  thermo_enabled: true,
  thermo_env: "THERMO_TOKEN",
  bilibili_enabled: true,
  bilibili_env: "BILIBILI_COOKIE",
  tieba_enabled: true,
  tieba_env: "TIEBA_COOKIE",
  v2ex_enabled: true,
  v2ex_env: "V2EX_COOKIE"
};

const good = result => ({ code: 1, type: "success", result });

function fixture(options = {}) {
  const store = options.store || new Map();
  const calls = [], notifications = [], donePayloads = [];
  const envs = new Map((options.envs || []).map(row => [row.type, { ...row }]));
  let crons = (options.crons || []).map(c => ({ ...c }));
  let nextId = 10, now = 100000;

  const ctx = {
    args: { ...BASE_ARGS, ...options.args },
    request: options.request === undefined ? null : options.request,
    response: options.responseEvent || null,
    scriptName: options.scriptName || "",
    read: key => store.get(key),
    write: (value, key) => { if (value === undefined) store.delete(key); else store.set(key, value); return true; },
    now: () => now,
    active: () => true,
    done: payload => donePayloads.push(payload),
    notify: message => notifications.push(message),
    http: async (method, request) => {
      calls.push({ method, ...request });
      if (options.httpOverride) {
        const custom = options.httpOverride(method, request, calls.length);
        if (custom) return custom;
      }
      const url = request.url;
      if (url === sync.PLATFORMS.quark.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ status: 200, code: 0, data: { cap_sign: { sign_daily: false } } }) };
      }
      if (url === sync.PLATFORMS.thermo.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 200, data: { id: 888, integral: 999 } }) };
      }
      if (url === sync.PLATFORMS.bilibili.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 0, data: { isLogin: true, mid: 12345 } }) };
      }
      if (url === sync.PLATFORMS.tieba.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ is_login: 1, tbs: "tbs123" }) };
      }
      if (url === sync.PLATFORMS.v2ex.validateUrl) {
        return { status: 200, headers: {}, body: "<html>每日登录奖励已领取</html>" };
      }
      if (url.includes("/env/v1/query")) {
        const name = new URL(url).searchParams.get("name");
        const matched = [...envs.values()].filter(row => row.type.includes(name));
        return { status: 200, headers: {}, body: JSON.stringify(good(matched.map(row => ({ category: "ordinary", data: row })))) };
      }
      if (url.endsWith("/env/v1/create")) {
        const payload = JSON.parse(request.body).data;
        envs.set(payload.type, { id: nextId++, group_id: 0, ...payload });
        return { status: 200, headers: {}, body: JSON.stringify(good({ count: 1 })) };
      }
      if (url.endsWith("/env/v1/update")) {
        const payload = JSON.parse(request.body).data;
        const old = envs.get(payload.type);
        envs.set(payload.type, { ...old, ...payload });
        return { status: 200, headers: {}, body: JSON.stringify(good({ count: 1 })) };
      }
      if (url.includes("/cron/v1/page")) {
        return { status: 200, headers: {}, body: JSON.stringify(good({ page: 1, size: 100, total: crons.length, list: crons })) };
      }
      if (url.endsWith("/cron/v1/create")) {
        const payload = JSON.parse(request.body);
        crons.push({ id: nextId++, ...payload });
        return { status: 200, headers: {}, body: JSON.stringify(good(true)) };
      }
      if (url.endsWith("/cron/v1/update")) {
        const payload = JSON.parse(request.body);
        crons = crons.map(c => c.id === payload.id ? { ...c, ...payload } : c);
        return { status: 200, headers: {}, body: JSON.stringify(good(true)) };
      }
      if (url.endsWith("/cron/v1/delete")) {
        const payload = JSON.parse(request.body);
        crons = crons.filter(c => c.id !== payload.id);
        return { status: 200, headers: {}, body: JSON.stringify(good(true)) };
      }
      throw new Error("unexpected url " + url);
    }
  };
  return { ctx, store, calls, notifications, donePayloads, envs, crons: () => crons, advance: ms => { now += ms; } };
}

test("arcadia-sync.plugin regexes match arcadia-sync.js PLATFORMS and use explicit v2 types", () => {
  const plugin = fs.readFileSync(path.resolve(__dirname, "..", "arcadia-sync.plugin"), "utf8");
  for (const p of Object.values(sync.PLATFORMS)) {
    assert.ok(p.match || p.responseMatch, `platform ${p.id} must define match or responseMatch`);
    if (p.match) assert.ok(plugin.includes(p.match.toString()), `missing match regex for ${p.id}`);
    if (p.responseMatch) assert.ok(plugin.includes(p.responseMatch.toString()), `missing response regex for ${p.id}`);
  }
  assert.match(plugin, /^server = input,"",type=string,/m);
  assert.match(plugin, /^token = input,"",type=string,/m);
  assert.match(plugin, /^auto_setup = switch,true,type=boolean,/m);
  assert.match(plugin, /^checkin_cron = input,"15 8 \* \* \*",type=string,/m);
});

test("one-tap init syncs BARK_URL, creates single self-updating checkin cron task, updates cron on manual init, and cleans legacy sync task", async () => {
  const f = fixture({
    scriptName: "Arcadia：一键初始化任务并测试连接",
    crons: [{ id: 99, name: sync.LEGACY_SYNC_TASK_NAME, cron: "5 8 * * *", shell: "old" }]
  });
  delete f.ctx.args.cooldown;
  await sync.run(f.ctx);
  assert.equal(f.envs.get("BARK_URL").value, "https://api.day.app/FakeBarkKey");
  assert.equal(f.crons().length, 1);
  assert.equal(f.crons()[0].name, sync.CHECKIN_TASK_NAME);
  assert.equal(f.crons()[0].cron, "20 8 * * *");
  assert.ok(f.crons()[0].shell.includes('pull --ff-only "$U" main'));
  assert.ok(f.crons()[0].shell.includes("gh-proxy.com"));
  assert.ok(f.crons()[0].shell.includes("timeout 15"));
  assert.ok(f.crons()[0].shell.includes('arcadia run "/arcadia/scripts/loon-quark-sync/checkin-all.cjs" --node'));
  assert.match(f.notifications[0], /Arcadia 连接正常.*Bark 推送已同步.*新建 1 个.*已清理旧拉库任务 1 个/);

  // Manual init with updated checkin_cron updates existing single task.
  f.ctx.args.checkin_cron = "30 9 * * *";
  await sync.run(f.ctx);
  assert.equal(f.crons().length, 1);
  assert.equal(f.crons()[0].cron, "30 9 * * *");
  assert.match(f.notifications[1], /更新 1 个/);
});

test("background HTTP capture NEVER calls /cron/v1/* endpoints (pure capture only)", async () => {
  const f = fixture({
    args: { checkin_cron: "15 13 * * *", thermo_env: undefined },
    crons: [{ id: 2, name: sync.CHECKIN_TASK_NAME, cron: "15 10 * * *", shell: "keep", active: 1 }],
    request: { url: "https://cmdebook.thermofisher.com.cn/weixin/app/list", headers: { Authorization: "Bearer phone2.tok" } }
  });
  await sync.run(f.ctx);
  assert.equal(f.crons()[0].cron, "15 10 * * *");
  assert.equal(f.calls.filter(c => c.url.includes("/cron/v1/")).length, 0);
});

test("re-login after token expiry updates the SAME bound slot in place without leaving orphan variables", async () => {
  const store = new Map();
  const f = fixture({
    store,
    args: { thermo_env: undefined, auto_setup: false },
    request: {
      url: "https://cmdebook.thermofisher.com.cn/weixin/app/list",
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbl93ZWl4aW5fdXNlcl9rZXkiOiJ1dWlkLTEifQ.sig1" }
    }
  });
  await sync.run(f.ctx);
  assert.equal(f.envs.size, 1);
  const [slotName] = [...f.envs.keys()];
  assert.match(slotName, /^THERMO_TOKEN_[A-F0-9]{6}$/);

  // Simulate token expiry and re-login later with a completely different JWT UUID!
  f.advance(61000);
  f.ctx.request = {
    url: "https://cmdebook.thermofisher.com.cn/weixin/app/list",
    headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbl93ZWl4aW5fdXNlcl9rZXkiOiJ1dWlkLTIifQ.sig2" }
  };
  await sync.run(f.ctx);
  // Still exactly 1 env var in Arcadia — updated in place!
  assert.equal(f.envs.size, 1);
  assert.ok(f.envs.get(slotName).value.endsWith(".sig2"));
  assert.match(f.notifications[1], new RegExp("已覆盖更新到 " + slotName));
});

test("6 concurrent cold-start requests create only 1 deterministic THERMO_TOKEN_* variable", async () => {
  const store = new Map();
  const sharedEnvs = new Map();
  let createCalls = 0;

  const makeCtx = () => ({
    args: {
      server: BASE_ARGS.server,
      token: BASE_ARGS.token,
      auto_setup: false,
      notify: true,
      cooldown: 60,
      thermo_enabled: true
    },
    request: {
      url: "https://cmdebook.thermofisher.com.cn/weixin/app/list",
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJsb2dpbl93ZWl4aW5fdXNlcl9rZXkiOiJ1c2VyLWEifQ.sig" }
    },
    response: null,
    read: key => store.get(key),
    write: (value, key) => { if (value === undefined) store.delete(key); else store.set(key, value); return true; },
    now: () => 100000,
    active: () => true,
    done: () => {},
    notify: () => {},
    http: async (method, request) => {
      await new Promise(r => setTimeout(r, 2));
      if (request.url === sync.PLATFORMS.thermo.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 200, data: { integral: 100 } }) };
      }
      if (request.url.includes("/env/v1/query")) {
        const name = new URL(request.url).searchParams.get("name");
        const matched = [...sharedEnvs.values()].filter(row => row.type.includes(name));
        return { status: 200, headers: {}, body: JSON.stringify(good(matched.map(row => ({ category: "ordinary", data: row })))) };
      }
      if (request.url.endsWith("/env/v1/create")) {
        createCalls++;
        const payload = JSON.parse(request.body).data;
        sharedEnvs.set(payload.type, { id: createCalls, group_id: 0, ...payload });
        return { status: 200, headers: {}, body: JSON.stringify(good({ count: 1 })) };
      }
      throw new Error("unexpected " + request.url);
    }
  });

  await Promise.all(Array.from({ length: 6 }, () => sync.run(makeCtx())));
  assert.equal(createCalls, 1);
  assert.equal(sharedEnvs.size, 1);
  const [createdKey] = [...sharedEnvs.keys()];
  assert.match(createdKey, /^THERMO_TOKEN_[A-F0-9]{6}$/);
});

test("reuses existing managed THERMO_TOKEN if the exact same token already exists in Arcadia", async () => {
  const token = "Bearer same.existing.tok";
  const f = fixture({
    args: { thermo_env: undefined, auto_setup: false },
    envs: [{ id: 1, group_id: 0, type: "THERMO_TOKEN", description: "loon-thermo-sync:v1", enable: 1, value: token }],
    request: { url: "https://cmdebook.thermofisher.com.cn/weixin/app/list", headers: { Authorization: token } }
  });
  await sync.run(f.ctx);
  assert.equal(f.envs.size, 1);
  assert.equal(f.calls.filter(c => c.url.endsWith("/env/v1/create")).length, 0);
  assert.match(f.notifications[0], /同步到 THERMO_TOKEN$/);
});

test("one-tap init degrades gracefully when token lacks cron permissions", async () => {
  const f = fixture({
    scriptName: "Arcadia：一键初始化任务并测试连接",
    httpOverride: (m, req) => req.url.includes("/cron/v1/") ? { status: 403, headers: {}, body: "{}" } : null
  });
  await sync.run(f.ctx);
  assert.match(f.notifications[0], /Arcadia 连接正常.*缺少 cron:query\/cron:manage 权限/);
});

test("captures and syncs all 5 platforms with single Arcadia config, seamlessly taking over legacy owner tags", async () => {
  const legacyEnvs = [
    { id: 1, group_id: 0, type: "QUARK_COOKIE", description: "loon-quark-sync:v1", enable: 1, value: "__pus=old; __puus=old" },
    { id: 2, group_id: 0, type: "THERMO_TOKEN", description: "loon-thermo-sync:v1", enable: 1, value: "Bearer old-tok" }
  ];
  const f = fixture({ envs: legacyEnvs });

  const cases = [
    { req: { url: "https://pan.quark.cn/account/info", headers: { Cookie: "__pus=p1; __puus=p2" } }, env: "QUARK_COOKIE", contains: "__pus=p1" },
    { req: { url: "https://cmdebook.thermofisher.com.cn/weixin/member", headers: { Authorization: "Bearer new.thermo" } }, resp: { status: 200, body: '{"code":200,"data":{"integral":123}}' }, env: "THERMO_TOKEN", contains: "Bearer new.thermo" },
    { req: { url: "https://api.bilibili.com/x/web-interface/nav", headers: { Cookie: "SESSDATA=s1; bili_jct=c1" } }, env: "BILIBILI_COOKIE", contains: "SESSDATA=s1" },
    { req: { url: "https://tieba.baidu.com/dc/common/tbs", headers: { Cookie: "BDUSS=bd123" } }, env: "TIEBA_COOKIE", contains: "BDUSS=bd123" },
    { req: { url: "https://www.v2ex.com/mission/daily", headers: { Cookie: "A2=v2a2" } }, env: "V2EX_COOKIE", contains: "A2=v2a2" }
  ];

  for (const item of cases) {
    f.ctx.request = item.req;
    f.ctx.response = item.resp || null;
    await sync.run(f.ctx);
    assert.ok(f.envs.get(item.env).value.includes(item.contains), `expected ${item.env} synced`);
  }

  // HTTP capture never touches cron endpoints (only manual init manages cron).
  assert.equal(f.crons().length, 0);

  const persisted = JSON.stringify([...f.store]);
  for (const secret of ["p1", "p2", "new.thermo", "SESSDATA=s1", "bd123", "v2a2", BASE_ARGS.token]) {
    assert.ok(!persisted.includes(secret), `secret leaked in store: ${secret}`);
  }
});

test("deterministic device_tag normalization handles ASCII and Chinese labels", () => {
  assert.equal(sync.normalizeDeviceSuffix("iphone-2"), "IPHONE_2");
  assert.match(sync.normalizeDeviceSuffix("老婆手机"), /^D[A-F0-9]{6}$/);
});

test("captures and syncs all 6 newly added platforms (JD, Alipan, Cloud189, NetEase, SF, Skland)", async () => {
  const f = fixture({
    args: {
      jd_enabled: true,
      alipan_enabled: true,
      cloud189_enabled: true,
      netease_enabled: true,
      sf_enabled: true,
      skland_enabled: true
    },
    httpOverride: (method, request) => {
      if (request.url === sync.PLATFORMS.jd.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ retcode: "1001" }) };
      }
      if (request.url === sync.PLATFORMS.jd.fallbackValidateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ retcode: 0, base: {} }) };
      }
      if (request.url.startsWith(sync.PLATFORMS.cloud189.validateUrl)) {
        return { status: 200, headers: {}, body: JSON.stringify({ sessionKey: "sk-ok", loginName: "u189" }) };
      }
      if (request.url === sync.PLATFORMS.netease.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 200, account: { id: 99 }, profile: { nickname: "n" } }) };
      }
      if (request.url === sync.PLATFORMS.skland.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ status: 0, data: { code: "c1", uid: "hg1" } }) };
      }
      return null;
    }
  });
  // Clear explicit envs so auto-binding and JD bare-env logic run!
  for (const k of ["quark_env", "thermo_env", "bilibili_env", "tieba_env", "v2ex_env"]) delete f.ctx.args[k];

  // 1) JD uses bare JD_COOKIE when unoccupied (matches home.m.jd.com & falls back to wq.jd.com validation)
  f.ctx.request = { url: "https://home.m.jd.com/myJd/newhome.action?sceneval=2", headers: { Cookie: "pt_key=jdkey1; pt_pin=jdpin1; other=1" } };
  f.ctx.response = null;
  await sync.run(f.ctx);
  assert.equal(f.envs.get("JD_COOKIE").value, "pt_key=jdkey1; pt_pin=jdpin1;");

  // 2) Alipan response capture (also supports api.alipan.com/token/refresh)
  f.ctx.request = { url: "https://api.alipan.com/token/refresh", headers: {} };
  f.ctx.response = { status: 200, body: JSON.stringify({ access_token: "acc", refresh_token: "ali_refresh_token_123456", user_id: "ali_u1" }) };
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("ALIPAN_REFRESH_TOKEN_") && v.value === "ali_refresh_token_123456"));

  // 3) Cloud189 request capture
  f.ctx.request = { url: "https://cloud.189.cn/api/portal/v2/getUserBriefInfo.action", headers: { Cookie: "COOKIE_LOGIN_USER=c189_tok" } };
  f.ctx.response = null;
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("CLOUD189_COOKIE_") && v.value.includes("COOKIE_LOGIN_USER=c189_tok")));

  // 4) NetEase request capture (works on mobile y.music.163.com/m/ without desktop mode)
  f.ctx.request = { url: "https://y.music.163.com/m/?from=web", headers: { Cookie: "MUSIC_U=ne_tok_123; __csrf=c1; extra=x" } };
  f.ctx.response = null;
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("NETEASE_COOKIE_") && v.value === "MUSIC_U=ne_tok_123; __csrf=c1"));

  // 5) SF Express response capture
  f.ctx.request = { url: "https://mcs-mimp-web.sf-express.com/mcs-mimp/commonPost/~memberNonactivity~x", headers: { Cookie: "sessionId=sf_sess_1" } };
  f.ctx.response = { status: 200, body: JSON.stringify({ success: true, obj: {} }) };
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("SF_COOKIE_") && v.value.includes("sessionId=sf_sess_1")));

  // 6) Skland response capture + grant validation
  f.ctx.request = { url: "https://web-api.skland.com/account/info/hg", headers: {} };
  f.ctx.response = { status: 200, body: JSON.stringify({ code: 0, data: { content: "skland_hg_token_12345" } }) };
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("SKLAND_TOKEN_") && v.value === "skland_hg_token_12345"));
});

test("disabled platform performs zero network calls and reset clears all platform caches", async () => {
  const f = fixture({
    args: { quark_enabled: false },
    request: { url: "https://pan.quark.cn/account/info", headers: { Cookie: "__pus=a; __puus=b" } }
  });
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 0);

  f.ctx.request = null;
  f.ctx.scriptName = "Arcadia：清除本机全部去重记录";
  const cfg = sync.config(BASE_ARGS);
  f.store.set(cfg.platformKey("quark"), '{"fingerprint":"x"}');
  f.store.set(cfg.baseKey + ":setup", '{"at":1}');
  await sync.run(f.ctx);
  assert.equal(f.store.has(cfg.platformKey("quark")), false);
  assert.equal(f.store.has(cfg.baseKey + ":setup"), false);
  assert.match(f.notifications[0], /已清除本机 16 个平台/);
});

test("captures Quark mobile App kps/sign/vcode credentials and gives clear guidance when web cap_sign is absent", async () => {
  const f = fixture({
    args: { quark_enabled: true },
    httpOverride: (method, request) => {
      if (request.url.startsWith("https://drive-m.quark.cn/1/clouddrive/capacity/growth/info") && request.url.includes("kps=kps123")) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 0, status: 200, data: { uid: "q99", cap_sign: { sign_daily: false } } }) };
      }
      if (request.url === sync.PLATFORMS.quark.validateUrl) {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 0, status: 200, data: { member_type: "NORMAL" } }) };
      }
      return null;
    }
  });
  delete f.ctx.args.quark_env;

  // Web cookie missing cap_sign guides user to Quark App instead of uploading unusable web cookie
  f.ctx.request = { url: "https://drive-pc.quark.cn/1/clouddrive/file/sort", headers: { Cookie: "__pus=p1; __puus=p2" } };
  f.ctx.response = null;
  await sync.run(f.ctx);
  assert.match(f.notifications[0], /cap_sign=false.*夸克 App/);
  assert.equal([...f.envs.keys()].some(k => k.startsWith("QUARK_COOKIE")), false);

  // Mobile App kps/sign/vcode succeeds and uploads cleanly
  f.ctx.now = () => 1700000200000;
  f.ctx.request = {
    url: "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=UCBrowser&fr=ios&kps=kps123&sign=sig456&vcode=789",
    headers: {}
  };
  await sync.run(f.ctx);
  assert.ok([...f.envs.entries()].some(([k, v]) => k.startsWith("QUARK_COOKIE_") && v.value === "kps=kps123; sign=sig456; vcode=789; pr=UCBrowser; fr=ios"));
});

test("captures SF long-lived redirect URL and prevents short-lived sessionId Cookie from downgrading it", async () => {
  const sfLongUrl = "https://mcs-mimp-web.sf-express.com/mcs-mimp/share/weChat/activityRedirect?source=mini&token=abc123";
  const f = fixture({
    args: { sf_enabled: true },
    httpOverride: (method, request) => {
      if (request.url === sfLongUrl) {
        return { status: 302, headers: { "Set-Cookie": "sessionId=fresh1; Path=/", Location: "https://mcs-mimp-web.sf-express.com/mcs-mimp/home" }, body: "" };
      }
      return null;
    }
  });
  delete f.ctx.args.sf_env;

  // 1) Long-lived redirect URL captured first
  f.ctx.request = { url: sfLongUrl, headers: {} };
  f.ctx.response = null;
  await sync.run(f.ctx);
  const sfEntry = [...f.envs.entries()].find(([k]) => k.startsWith("SF_COOKIE_"));
  assert.ok(sfEntry);
  assert.equal(sfEntry[1].value, sfLongUrl);

  // 2) Subsequent ~memberNonactivity~ response with short-lived sessionId must NOT overwrite the long-lived URL
  f.ctx.now = () => 1700000200000;
  f.ctx.request = { url: "https://mcs-mimp-web.sf-express.com/mcs-mimp/commonPost/~memberNonactivity~x", headers: { Cookie: "sessionId=short_lived_1h" } };
  f.ctx.response = { status: 200, body: JSON.stringify({ success: true, obj: {} }) };
  await sync.run(f.ctx);
  assert.equal(f.envs.get(sfEntry[0]).value, sfLongUrl);
});

test("captures OPPO Mall mini-program NEWOPPOSID + openid + activityId and validates detail endpoint", async () => {
  const f = fixture({
    args: { oppo_enabled: true },
    httpOverride: (method, request) => {
      if (request.url === "https://hd.opposhop.cn/api/cn/oapi/marketing/cumulativeSignIn/getSignInDetail?activityId=1838147945355288576") {
        return { status: 200, headers: {}, body: JSON.stringify({ code: 200, data: { todaySignIn: false, signInDayNum: 2 } }) };
      }
      return null;
    }
  });
  delete f.ctx.args.oppo_env;

  f.ctx.request = {
    url: "https://hd.opposhop.cn/api/cn/oapi/marketing/cumulativeSignIn/getSignInDetail?activityId=1838147945355288576",
    headers: {
      NEWOPPOSID: "oppo_sid_abc",
      openid: "wx_open_999",
      s_channel: "program_wx",
      Referer: "https://hd.opposhop.cn/bp/b371ce270f7509f0"
    }
  };
  f.ctx.response = null;
  await sync.run(f.ctx);
  const oppoEntry = [...f.envs.entries()].find(([k]) => k.startsWith("OPPO_COOKIE_"));
  assert.ok(oppoEntry);
  assert.equal(oppoEntry[1].value, "NEWOPPOSID=oppo_sid_abc; openid=wx_open_999; activityId=1838147945355288576; s_channel=program_wx; bp=b371ce270f7509f0");
});

test("captures Youth header, appends deduplicated Youth read bodies, and syncs Youth stay body on shared device slot", async () => {
  const f = fixture({
    args: { youth_enabled: true },
    httpOverride: (method, request) => {
      if (request.url === "https://kd.youth.cn/WebApi/NewTaskIos/getSign?uid=123456") {
        return { status: 200, headers: {}, body: JSON.stringify({ status: 1, data: { user: { score: 500 } } }) };
      }
      return null;
    }
  });
  delete f.ctx.args.youth_env;

  // 1) Task center header
  f.ctx.request = {
    url: "https://kd.youth.cn/WebApi/NewTaskIos/getTaskList?foo=1",
    headers: { Referer: "https://kd.youth.cn/h5/20190301taskcenter/ios/index.html?&uid=123456&cookie=ck_xyz789&cookie_id=cid555" }
  };
  f.ctx.response = null;
  await sync.run(f.ctx);
  const headerEntry = [...f.envs.entries()].find(([k]) => k.startsWith("YOUTH_HEADER_"));
  assert.ok(headerEntry);
  assert.equal(headerEntry[1].value, "&uid=123456&cookie=ck_xyz789&cookie_id=cid555");
  const suffix = headerEntry[0].slice("YOUTH_HEADER_".length);

  // 2) Two distinct article read bodies append cleanly with & under same suffix
  f.ctx.request = { url: "https://ios.baertt.com/v5/article/info/get.json?p=article_payload_one", headers: {} };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_READ_" + suffix).value, "p=article_payload_one");

  f.ctx.now = () => 105000;
  f.ctx.request = { url: "https://ios.baertt.com/v5/article/info/get.json?p=article_payload_two", headers: {} };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_READ_" + suffix).value, "p=article_payload_one&p=article_payload_two");

  // 2b) Video/article complete.json POST body also appends to YOUTH_READ
  f.ctx.now = () => 110000;
  f.ctx.request = { url: "https://ios.baertt.com/v5/article/complete.json", headers: {}, body: "p=video_payload_three" };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_READ_" + suffix).value, "p=article_payload_one&p=article_payload_two&p=video_payload_three");

  // 3) Stay duration body syncs under same suffix
  f.ctx.request = { url: "https://ios.baertt.com/v5/user/stay.json", headers: {}, body: "p=stay_payload_abc123" };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_TIME_" + suffix).value, "p=stay_payload_abc123");

  // 3b) Small-video Golden Egg toGetReward.json POST bodies append cleanly under same suffix
  f.ctx.now = () => 115000;
  f.ctx.request = { url: "https://kandian.wkandian.com/V5/CommonReward/toGetReward.json", headers: {}, body: "zqkd_param=egg_payload_one" };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_EGG_" + suffix).value, "zqkd_param=egg_payload_one");

  f.ctx.now = () => 120000;
  f.ctx.request = { url: "https://kandian.wkandian.com/V5/CommonReward/toGetReward.json", headers: {}, body: "zqkd_param=egg_payload_two" };
  await sync.run(f.ctx);
  assert.equal(f.envs.get("YOUTH_EGG_" + suffix).value, "zqkd_param=egg_payload_one&zqkd_param=egg_payload_two");

  // 4) One-tap init with youth_enabled=true auto-creates main + 2 multi-account Youth cron tasks
  f.ctx.request = null;
  f.ctx.scriptName = "Arcadia：一键初始化任务并测试连接";
  await sync.run(f.ctx);
  const cronNames = f.crons().map(c => c.name);
  assert.ok(cronNames.includes(sync.CHECKIN_TASK_NAME));
  assert.ok(cronNames.includes(sync.YOUTH_TASK_NAME));
  assert.ok(cronNames.includes(sync.YOUTH_READ_TASK_NAME));
  assert.equal(f.crons().find(c => c.name === sync.YOUTH_TASK_NAME).cron, "5 0,2,4,6,7,9,11,13,15,17,19,21,23 * * *");
  assert.equal(f.crons().find(c => c.name === sync.YOUTH_READ_TASK_NAME).cron, "*/15 7-23 * * *");
});

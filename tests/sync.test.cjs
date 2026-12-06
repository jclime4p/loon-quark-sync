"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const vm = require("node:vm");
const fs = require("node:fs");
const sync = require("../quark-sync.js");
const COOKIE = "__pus=fake-pus; __puus=fake-puus; extra=a=b";
const normalized = sync.cookie(COOKIE);
const ARGS = { enabled: true, server: "https://panel.example", token: "test-token", env_name: "QUARK_COOKIE", notify: true, cooldown: "60" };
const good = result => ({ code: 1, type: "success", result });

function fixture(options = {}) {
  const store = options.store || new Map();
  const calls = [], notifications = [], donePayloads = [];
  let rows = options.rows || [], done = 0, now = 100000;
  const ctx = {
    args: { ...ARGS, ...options.args },
    request: options.request === undefined ? { url: "https://pan.quark.cn/account/info?fr=pc", headers: { cOoKiE: COOKIE } } : options.request,
    scriptName: options.scriptName || "",
    read: key => store.get(key),
    write: (value, key) => { if (value === undefined) store.delete(key); else store.set(key, value); return true; },
    now: () => now,
    active: () => true,
    done: payload => { done++; donePayloads.push(payload); },
    notify: message => notifications.push(message),
    http: async (method, request) => {
      calls.push({ method, ...request });
      const custom = options.response && options.response(method, request, calls.length);
      if (custom) return custom;
      let body;
      if (request.url === sync.INFO) body = { status: 200, code: 0, data: { cap_sign: { sign_daily: false } } };
      else if (method === "get") body = good(rows);
      else {
        const payload = JSON.parse(request.body);
        if (request.url.endsWith("/create")) rows = [{ category: "ordinary", data: { ...payload.data, id: 7, group_id: 0 } }];
        else rows[0].data = { ...rows[0].data, ...payload.data };
        body = good({ count: 1 });
      }
      return { status: 200, headers: {}, body: JSON.stringify(body) };
    }
  };
  return { ctx, store, calls, notifications, donePayloads, rows: () => rows, done: () => done, advance: ms => { now += ms; } };
}

function row(value = COOKIE, extra = {}) {
  return { category: "ordinary", data: { id: 7, group_id: 0, type: "QUARK_COOKIE", description: sync.OWNER, enable: 1, value, ...extra } };
}

test("SHA-256 matches Node crypto, including Unicode and padding boundaries", () => {
  for (const value of ["", "abc", "夸克", "a".repeat(55), "b".repeat(56), "c".repeat(64), "d".repeat(4096)]) {
    assert.equal(sync.sha256(value), crypto.createHash("sha256").update(value).digest("hex"));
  }
});

test("cookie canonicalization preserves equals, allows benign duplicate non-auth keys, rejects duplicate auth/incomplete values", () => {
  assert.equal(sync.cookie(" extra=a=b; __puus=fake-puus;__pus=fake-pus;"), normalized);
  assert.equal(sync.cookie("cna=first; __pus=fake-pus; __puus=fake-puus; cna=second"), "__pus=fake-pus; __puus=fake-puus; cna=first");
  for (const bad of ["__pus=x", "__puus=x", COOKIE + "\n", COOKIE + "; __pus=other", COOKIE + "; __puus=other"]) {
    assert.throws(() => sync.cookie(bad));
  }
});

test("HTTPS config normalization, port bounds, cooldown bounds and ambiguous URL rejection", () => {
  assert.equal(sync.config(ARGS).base, "https://panel.example/api/open");
  assert.equal(sync.config({ ...ARGS, server: "https://panel.example:8443/prefix/api/open/" }).base, "https://panel.example:8443/prefix/api/open");
  assert.equal(sync.config({ ...ARGS, cooldown: undefined }).cooldown, 60000);
  for (const server of [
    "http://panel.example",
    "https://user:pass@panel.example",
    "https://panel.example/?token=x",
    "https://panel.example/#a",
    "https://panel.example\\@evil.test",
    "https://panel.example/../other",
    "https://panel.example:0",
    "https://panel.example:65536"
  ]) {
    assert.throws(() => sync.config({ ...ARGS, server }));
  }
  for (const cooldown of [0, 29, 3601, "abc"]) {
    assert.throws(() => sync.config({ ...ARGS, cooldown }));
  }
});

test("only exact Quark hosts and approved paths match", () => {
  for (const url of [
    "https://pan.quark.cn/account/info",
    "https://drive-pc.quark.cn/1/clouddrive/capacity/growth/info?pr=ucpro",
    "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info",
    "https://drive-pc.quark.cn/1/clouddrive/member?pr=ucpro",
    "https://drive-m.quark.cn/1/clouddrive/member"
  ]) {
    assert.equal(sync.MATCH.test(url), true);
  }
  for (const url of [
    "https://pan.quark.cn.evil.test/account/info",
    "https://drive-m.quark.cn/other",
    "https://pan.quark.cn/account/infoevil",
    "http://pan.quark.cn/account/info",
    "https://drive-pc.quark.cn/1/clouddrive/memberevil"
  ]) {
    assert.equal(sync.MATCH.test(url), false);
  }
});

test("creates an owned ordinary variable, verifies readback and stores no secrets", async () => {
  const f = fixture();
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 4);
  assert.equal(f.done(), 1);
  assert.deepEqual(f.donePayloads[0], {});
  const body = JSON.parse(f.calls[2].body);
  assert.equal(body.data.type, "QUARK_COOKIE");
  assert.equal(body.data.value, normalized);
  assert.equal(body.category, "ordinary");
  assert.equal(body.data.description, sync.OWNER);
  assert.ok(f.notifications[0].includes("已验证并同步"));
  const persisted = JSON.stringify([...f.store]);
  for (const secret of ["fake-pus", "fake-puus", ARGS.token]) assert.ok(!persisted.includes(secret));
  for (const call of f.calls) {
    assert.equal(call.insecure, false);
    assert.equal(call["auto-redirect"], false);
    assert.ok(call.timeout >= 1000 && call.timeout <= 4000);
  }
  assert.equal(f.calls[0].headers["api-token"], undefined);
  assert.equal(f.calls[0].headers.Referer, "https://pan.quark.cn/");
  assert.equal(f.calls[1].headers.Cookie, undefined);
  assert.equal("body" in f.calls[0], false);
});

test("dedupes reordered and volatile non-auth cookies; forced reset, session rotation and 24h recheck work", async () => {
  const f = fixture();
  await sync.run(f.ctx);
  f.ctx.request.headers.cOoKiE = "extra=a=b; __puus=fake-puus; __pus=fake-pus; isg=volatile1";
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 4);

  // Changing __puus triggers sync after cooldown.
  f.advance(61000);
  f.ctx.request.headers.cOoKiE = "__pus=fake-pus; __puus=rotated-puus; extra=a=b";
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 8);

  // 24h recheck runs even with unchanged auth cookies.
  f.advance(86400001);
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 10);

  // Manual reset clears state + notice throttle and returns generic payload.
  const request = f.ctx.request;
  f.store.set(sync.config(ARGS).key + ":notice", JSON.stringify({ at: f.ctx.now() }));
  f.ctx.request = null;
  f.ctx.scriptName = "夸克：清除去重记录后重新采集";
  await sync.run(f.ctx);
  assert.equal(f.store.has(sync.config(ARGS).key + ":notice"), false);
  assert.ok(f.donePayloads.at(-1).message.includes("去重记录已清除"));

  f.ctx.request = request;
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 12);
});

test("applies rotated Set-Cookie from Quark validation response before uploading", async () => {
  const f = fixture({
    response: (method, req) => req.url === sync.INFO ? {
      status: 200,
      headers: { "Set-Cookie": "__puus=fresh-puus; Path=/; Secure, ignore=abc" },
      body: JSON.stringify({ status: 200, code: 0, data: { cap_sign: { sign_daily: false } } })
    } : null
  });
  await sync.run(f.ctx);
  const uploaded = JSON.parse(f.calls[2].body).data.value;
  assert.ok(uploaded.includes("__puus=fresh-puus"));
  assert.ok(!uploaded.includes("ignore=abc"));
});

test("updates owned variables including placeholders or expired incomplete values and preserves metadata", async () => {
  for (const oldValue of ["__pus=old; __puus=old", "placeholder", "   ", "__pus=only"]) {
    const f = fixture({ rows: [row(oldValue, { tag_list: "keep" })] });
    await sync.run(f.ctx);
    assert.ok(f.calls[2].url.endsWith("/update"));
    assert.deepEqual(JSON.parse(f.calls[2].body).data, { id: 7, type: "QUARK_COOKIE", value: normalized });
    assert.equal(f.rows()[0].data.tag_list, "keep");
  }
});

test("refuses unmanaged, disabled, composite, multi-account and duplicate variables", async () => {
  const cases = [
    [row(COOKIE, { description: "manual" })],
    [row(COOKIE, { enable: 0 })],
    [{ ...row(), category: "composite" }],
    [row(COOKIE + "\n" + COOKIE)],
    [row(COOKIE + "&&" + COOKIE)],
    [row(COOKIE + "; __pus=second-account")],
    [row(), row()]
  ];
  for (const rows of cases) {
    const f = fixture({ rows });
    await sync.run(f.ctx);
    assert.equal(f.calls.filter(c => c.method === "post").length, 0);
    assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
  }
});

test("invalid Quark credential never reaches Arcadia; failed retries are throttled", async () => {
  const f = fixture({ response: () => ({ status: 200, headers: {}, body: '{"status":401,"code":31001}' }) });
  await sync.run(f.ctx); assert.equal(f.calls.length, 1);
  await sync.run(f.ctx); assert.equal(f.calls.length, 1);
  f.advance(61000); await sync.run(f.ctx); assert.equal(f.calls.length, 2);
});

test("invalid config error notifications are throttled via fallback notice key", async () => {
  const f = fixture({ args: { server: "" } });
  await sync.run(f.ctx);
  await sync.run(f.ctx);
  assert.equal(f.notifications.length, 1);
  assert.ok(f.notifications[0].includes("HTTPS"));
});

test("accepts string booleans and query-string $argument", async () => {
  const f = fixture({ args: { enabled: "true", notify: "false" } });
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 4);
  assert.equal(f.notifications.length, 0);

  const parsed = sync.parseArgs("enabled=true&server=https%3A%2F%2Fpanel.example&notify=false");
  assert.equal(parsed.enabled, "true");
  assert.equal(parsed.server, "https://panel.example");
  assert.equal(sync.parseBool(parsed.enabled, false), true);
  assert.equal(sync.parseBool(parsed.notify, true), false);
});

test("generic connection test checks Arcadia without mutating variables", async () => {
  const f1 = fixture({ request: null, scriptName: "夸克：测试 Arcadia 连接与状态" });
  await sync.run(f1.ctx);
  assert.equal(f1.calls.length, 1);
  assert.equal(f1.calls[0].method, "get");
  assert.ok(f1.notifications[0].includes("Arcadia 连接正常"));
  assert.ok(f1.notifications[0].includes("尚未创建"));
  assert.equal(f1.donePayloads[0].title, "夸克凭据同步 · 连接测试");

  // Also works via argument shape fallback when scriptName is absent.
  const store = new Map([[sync.config(ARGS).key, JSON.stringify({ fingerprint: "abc", syncedAt: 94000 })]]);
  const f2 = fixture({
    request: null,
    scriptName: "",
    store,
    rows: [row()],
    args: { server: ARGS.server, token: ARGS.token, env_name: ARGS.env_name, notify: true }
  });
  delete f2.ctx.args.enabled;
  delete f2.ctx.args.cooldown;
  await sync.run(f2.ctx);
  assert.equal(f2.calls.length, 1);
  assert.ok(f2.notifications[0].includes("已受管就绪"));
  assert.ok(f2.notifications[0].includes("6 秒前"));
});

test("does not mistake documented and current success codes for business errors", () => {
  assert.deepEqual(sync.unwrap({ type: "success", code: 0, result: [] }), []);
  assert.deepEqual(sync.unwrap({ type: "success", code: 1, result: [] }), []);
  for (const value of [{ type: "error", code: 0, result: [] }, { type: "error", code: 1 }, { code: 1, result: [] }, { type: "success", code: 4403, result: [] }]) {
    assert.throws(() => sync.unwrap(value));
  }
});

test("HTTP / business failures and mismatched readback give specific messages without leaking body", async () => {
  const cases = [
    [{ status: 302, body: "fake-secret" }, /重定向/],
    [{ status: 401, body: "fake-secret" }, /鉴权失败/],
    [{ status: 404, body: "fake-secret" }, /接口不存在/],
    [{ status: 502, body: "fake-secret" }, /服务异常/],
    [{ status: 200, body: "<html>fake-secret</html>" }, /非 JSON/],
    [{ status: 200, body: JSON.stringify({ type: "error", code: 0, message: "fake-secret" }) }, /业务响应失败/]
  ];
  for (const [errorResponse, pattern] of cases) {
    const f = fixture({ response: (m, req, n) => n === 2 ? errorResponse : null });
    await sync.run(f.ctx);
    assert.match(f.notifications[0], pattern);
    assert.ok(!f.notifications.join().includes("fake-secret"));
    assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
  }
  const f = fixture({ response: (m, req, n) => n === 4 ? { status: 200, headers: {}, body: JSON.stringify(good([])) } : null });
  await sync.run(f.ctx);
  assert.ok(f.notifications[0].includes("核对不一致"));
  assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
});

test("disabled collection, unknown source and missing Cookie perform no network calls", async () => {
  for (const mode of ["disabled", "source", "cookie"]) {
    const f = fixture();
    if (mode === "disabled") f.ctx.args.enabled = false;
    if (mode === "source") f.ctx.request.url = "https://other.example/account/info";
    if (mode === "cookie") f.ctx.request.headers = {};
    await sync.run(f.ctx);
    assert.equal(f.calls.length, 0);
    assert.equal(f.done(), 1);
  }
});

test("changed server or token does not reuse the previous destination's cache", () => {
  const key = sync.config(ARGS).key;
  assert.notEqual(key, sync.config({ ...ARGS, server: "https://new.example" }).key);
  assert.notEqual(key, sync.config({ ...ARGS, token: "new-token" }).key);
});

test("active lease skips a second invocation; timeout cannot start an upload", async () => {
  const f = fixture(); f.store.set(sync.config(ARGS).key + ":lock", JSON.stringify({ owner: "other", until: 200000 }));
  await sync.run(f.ctx); assert.equal(f.calls.length, 0);
  const g = fixture(); g.ctx.active = () => false; await sync.run(g.ctx); assert.equal(g.calls.length, 0);
});

test("unexpected transport exceptions cannot expose credentials in a notification", async () => {
  const f = fixture();
  f.ctx.http = async () => { throw new Error("url?token=test-token Cookie=" + COOKIE); };
  await sync.run(f.ctx);
  assert.equal(f.notifications.length, 1);
  assert.ok(!f.notifications[0].includes("test-token"));
  assert.ok(!f.notifications[0].includes("fake-pus"));
});

test("documented array data shape is supported and unrelated variable names are ignored", () => {
  const target = row();
  assert.equal(sync.selectEnv([{ category: "ordinary", data: [target.data] }], "QUARK_COOKIE").id, 7);
  assert.equal(sync.selectEnv([row(COOKIE, { type: "QUARK_COOKIE_BACKUP" })], "QUARK_COOKIE"), null);
});

test("Loon VM executes the callback HTTP adapter, clears watchdog, and surfaces transport error message", async () => {
  const source = fs.readFileSync(require.resolve("../quark-sync.js"), "utf8");
  const f = fixture();
  let finishes = 0, clears = 0, complete;
  const finished = new Promise(resolve => { complete = resolve; });
  const context = {
    $argument: ARGS, $request: f.ctx.request,
    $done: () => { finishes++; complete(); },
    $httpClient: Object.fromEntries(["get", "post"].map(method => [method, (options, callback) => {
      f.ctx.http(method, options).then(response => callback(null, { status: response.status, headers: response.headers }, response.body));
    }])),
    $persistentStore: { read: f.ctx.read, write: f.ctx.write },
    $notification: { post: (title, subtitle, message) => f.notifications.push(message) },
    setTimeout: () => 1, clearTimeout: () => { clears++; }
  };
  vm.runInNewContext(source, context);
  await finished;
  assert.equal(finishes, 1);
  assert.equal(clears, 1);
  assert.equal(f.calls.length, 4);
  assert.ok(f.notifications[0].includes("已验证并同步"));

  // Transport error from $httpClient surfaces public network message cleanly.
  const fErr = fixture();
  let completeErr;
  const finishedErr = new Promise(resolve => { completeErr = resolve; });
  vm.runInNewContext(source, {
    $argument: ARGS, $request: fErr.ctx.request,
    $done: () => { completeErr(); },
    $httpClient: { get: (options, cb) => cb("NSURLErrorTimedOut") },
    $persistentStore: { read: fErr.ctx.read, write: fErr.ctx.write },
    $notification: { post: (t, s, m) => fErr.notifications.push(m) },
    setTimeout: () => 1, clearTimeout: () => {}
  });
  await finishedErr;
  assert.equal(fErr.notifications[0], "网络请求失败或超时，请检查连接");
});

test("watchdog releases request; late validation response cannot upload", async () => {
  const source = fs.readFileSync(require.resolve("../quark-sync.js"), "utf8");
  const f = fixture();
  let timeout, callback, calls = 0, finishes = 0;
  const context = {
    $argument: ARGS, $request: f.ctx.request, $done: () => { finishes++; },
    $httpClient: { get: (options, cb) => { calls++; callback = cb; }, post: () => { calls++; } },
    $persistentStore: { read: f.ctx.read, write: f.ctx.write }, $notification: { post: () => {} },
    setTimeout: fn => { timeout = fn; return 1; }, clearTimeout: () => {}
  };
  vm.runInNewContext(source, context);
  timeout(); assert.equal(finishes, 1);
  callback(null, { status: 200, headers: {} }, JSON.stringify({ status: 200, code: 0, data: { cap_sign: { sign_daily: false } } }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1); assert.equal(finishes, 1);
});

test("Loon VM adapter finishes once, preserves original request, even with duplicate timeout", async () => {
  const source = fs.readFileSync(require.resolve("../quark-sync.js"), "utf8");
  let finishes = 0, timeout;
  const context = {
    $argument: { enabled: false }, $request: { url: "https://pan.quark.cn/account/info" },
    $done: result => { assert.equal(Object.keys(result).length, 0); finishes++; },
    $httpClient: {}, $persistentStore: {}, $notification: {},
    setTimeout: fn => { timeout = fn; return 1; }, clearTimeout: () => {}
  };
  vm.runInNewContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  timeout(); assert.equal(finishes, 1);
});

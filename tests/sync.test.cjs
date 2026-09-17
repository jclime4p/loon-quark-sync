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
  const calls = [], notifications = [];
  let rows = options.rows || [], done = 0, now = 100000;
  const ctx = {
    args: { ...ARGS, ...options.args }, request: { url: "https://pan.quark.cn/account/info?fr=pc", headers: { cOoKiE: COOKIE } },
    read: key => store.get(key), write: (value, key) => { if (value === undefined) store.delete(key); else store.set(key, value); return true; },
    now: () => now, active: () => true, done: () => { done++; }, notify: message => notifications.push(message),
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
      return { status: 200, body: JSON.stringify(body) };
    }
  };
  return { ctx, store, calls, notifications, rows: () => rows, done: () => done, advance: ms => { now += ms; } };
}
function row(value = COOKIE, extra = {}) { return { category: "ordinary", data: { id: 7, group_id: 0, type: "QUARK_COOKIE", description: sync.OWNER, enable: 1, value, ...extra } }; }

test("SHA-256 matches Node crypto, including Unicode and padding boundaries", () => {
  for (const value of ["", "abc", "夸克", "a".repeat(55), "b".repeat(56), "c".repeat(64), "d".repeat(4096)]) {
    assert.equal(sync.sha256(value), crypto.createHash("sha256").update(value).digest("hex"));
  }
});
test("cookie canonicalization preserves equals and rejects incomplete / multi-account values", () => {
  assert.equal(sync.cookie(" extra=a=b; __puus=fake-puus;__pus=fake-pus;"), normalized);
  for (const bad of ["__pus=x", "__puus=x", COOKIE + "\n", COOKIE + "; __pus=other"]) assert.throws(() => sync.cookie(bad));
});
test("HTTPS config normalization and ambiguous URL rejection", () => {
  assert.equal(sync.config(ARGS).base, "https://panel.example/api/open");
  assert.equal(sync.config({ ...ARGS, server: "https://panel.example/prefix/api/open/" }).base, "https://panel.example/prefix/api/open");
  for (const server of ["http://panel.example", "https://user:pass@panel.example", "https://panel.example/?token=x", "https://panel.example/#a", "https://panel.example\\@evil.test", "https://panel.example/../other"]) assert.throws(() => sync.config({ ...ARGS, server }));
});
test("only exact Quark hosts and approved paths match", () => {
  for (const url of ["https://pan.quark.cn.evil.test/account/info", "https://drive-m.quark.cn/other", "https://pan.quark.cn/account/infoevil", "http://pan.quark.cn/account/info"]) assert.equal(sync.MATCH.test(url), false);
});
test("creates an owned ordinary variable, verifies readback and stores no secrets", async () => {
  const f = fixture(); await sync.run(f.ctx);
  assert.equal(f.calls.length, 4); assert.equal(f.done(), 1);
  const body = JSON.parse(f.calls[2].body);
  assert.equal(body.data.type, "QUARK_COOKIE"); assert.equal(body.data.value, normalized);
  assert.equal(body.category, "ordinary"); assert.equal(body.data.description, sync.OWNER);
  assert.ok(f.notifications[0].includes("已验证并同步"));
  const persisted = JSON.stringify([...f.store]);
  for (const secret of ["fake-pus", "fake-puus", ARGS.token]) assert.ok(!persisted.includes(secret));
  for (const call of f.calls) { assert.equal(call.insecure, false); assert.equal(call["auto-redirect"], false); }
  assert.equal(f.calls[0].headers["api-token"], undefined);
  assert.equal(f.calls[1].headers.Cookie, undefined);
});
test("dedupes reordered cookies; forced reset and 24h recheck work", async () => {
  const f = fixture(); await sync.run(f.ctx);
  f.ctx.request.headers.cOoKiE = "extra=a=b; __puus=fake-puus; __pus=fake-pus";
  await sync.run(f.ctx); assert.equal(f.calls.length, 4);
  f.advance(86400001); await sync.run(f.ctx); assert.equal(f.calls.length, 6);
  const request = f.ctx.request; f.ctx.request = null; await sync.run(f.ctx);
  f.ctx.request = request; await sync.run(f.ctx); assert.equal(f.calls.length, 8);
});
test("updates only an owned variable and preserves its other metadata", async () => {
  const f = fixture({ rows: [row("__pus=old; __puus=old", { tag_list: "keep" })] }); await sync.run(f.ctx);
  assert.ok(f.calls[2].url.endsWith("/update"));
  assert.deepEqual(JSON.parse(f.calls[2].body).data, { id: 7, type: "QUARK_COOKIE", value: normalized });
  assert.equal(f.rows()[0].data.tag_list, "keep");
});
test("refuses unmanaged, disabled, composite, multi-account and duplicate variables", async () => {
  const cases = [[row(COOKIE, { description: "manual" })], [row(COOKIE, { enable: 0 })],
    [{ ...row(), category: "composite" }], [row(COOKIE + "\n" + COOKIE)], [row(), row()]];
  for (const rows of cases) {
    const f = fixture({ rows }); await sync.run(f.ctx);
    assert.equal(f.calls.filter(c => c.method === "post").length, 0);
    assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
  }
});
test("invalid Quark credential never reaches Arcadia; failed retries are throttled", async () => {
  const f = fixture({ response: () => ({ status: 200, body: '{"status":401,"code":31001}' }) });
  await sync.run(f.ctx); assert.equal(f.calls.length, 1);
  await sync.run(f.ctx); assert.equal(f.calls.length, 1);
  f.advance(61000); await sync.run(f.ctx); assert.equal(f.calls.length, 2);
});
test("does not mistake documented and current success codes for business errors", () => {
  assert.deepEqual(sync.unwrap({ type: "success", code: 0, result: [] }), []);
  assert.deepEqual(sync.unwrap({ type: "success", code: 1, result: [] }), []);
  for (const value of [{ type: "error", code: 0, result: [] }, { type: "error", code: 1 }, { code: 1, result: [] }, { type: "success", code: 4403, result: [] }]) assert.throws(() => sync.unwrap(value));
});
test("HTTP / business failures and mismatched readback never mark success or leak body", async () => {
  for (const errorResponse of [{ status: 302, body: "fake-secret" }, { status: 200, body: "<html>fake-secret</html>" }, { status: 200, body: JSON.stringify({ type: "error", code: 0, message: "fake-secret" }) }]) {
    const f = fixture({ response: (m, req, n) => n === 2 ? errorResponse : null });
    await sync.run(f.ctx); assert.ok(!f.notifications.join().includes("fake-secret"));
    assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
  }
  const f = fixture({ response: (m, req, n) => n === 4 ? { status: 200, body: JSON.stringify(good([])) } : null });
  await sync.run(f.ctx); assert.ok(f.notifications[0].includes("核对不一致"));
  assert.ok(![...f.store.values()].some(x => x.includes("fingerprint")));
});
test("disabled collection, unknown source and missing Cookie perform no network calls", async () => {
  for (const mode of ["disabled", "source", "cookie"]) {
    const f = fixture();
    if (mode === "disabled") f.ctx.args.enabled = false;
    if (mode === "source") f.ctx.request.url = "https://other.example/account/info";
    if (mode === "cookie") f.ctx.request.headers = {};
    await sync.run(f.ctx); assert.equal(f.calls.length, 0); assert.equal(f.done(), 1);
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
test("Loon VM executes the callback HTTP adapter and clears its watchdog", async () => {
  const source = fs.readFileSync(require.resolve("../quark-sync.js"), "utf8");
  const f = fixture();
  let finishes = 0, clears = 0;
  let complete;
  const finished = new Promise(resolve => { complete = resolve; });
  const context = {
    $argument: ARGS, $request: f.ctx.request,
    $done: () => { finishes++; complete(); },
    $httpClient: Object.fromEntries(["get", "post"].map(method => [method, (options, callback) => {
      f.ctx.http(method, options).then(response => callback(null, { status: response.status }, response.body));
    }])),
    $persistentStore: { read: f.ctx.read, write: f.ctx.write },
    $notification: { post: (title, subtitle, message) => f.notifications.push(message) },
    setTimeout: () => 1, clearTimeout: () => { clears++; }
  };
  vm.runInNewContext(source, context); await finished;
  assert.equal(finishes, 1); assert.equal(clears, 1); assert.equal(f.calls.length, 4);
  assert.ok(f.notifications[0].includes("已验证并同步"));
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
  callback(null, { status: 200 }, JSON.stringify({ status: 200, code: 0, data: { cap_sign: { sign_daily: false } } }));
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
  vm.runInNewContext(source, context); await new Promise(resolve => setImmediate(resolve));
  timeout(); assert.equal(finishes, 1);
});

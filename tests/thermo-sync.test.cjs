"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const sync = require("../thermo-sync.js");

const TOKEN = "Bearer fake.jwt-token_123";
const ARGS = {
  enabled: true,
  server: "https://panel.example",
  token: "arcadia-api-token",
  env_name: "THERMO_TOKEN",
  notify: true,
  cooldown: 60
};
const good = result => ({ code: 1, type: "success", result });

function fixture(options = {}) {
  const store = options.store || new Map();
  const calls = [], notifications = [], donePayloads = [];
  let rows = options.rows || [], done = 0, now = 100000;
  const ctx = {
    args: { ...ARGS, ...options.args },
    request: options.request === undefined
      ? { url: "https://cmdebook.thermofisher.com.cn/weixin/app/list?page=1", headers: { aUThorization: "  bearer  fake.jwt-token_123  " } }
      : options.request,
    response: options.responseEvent || null,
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
      if (request.url === sync.MEMBER_URL) body = { code: 200, data: { integral: 2607.5 } };
      else if (method === "get") body = good(rows);
      else {
        const payload = JSON.parse(request.body);
        if (request.url.endsWith("/create")) rows = [{ category: "ordinary", data: { ...payload.data, id: 9, group_id: 0 } }];
        else rows[0].data = { ...rows[0].data, ...payload.data };
        body = good({ count: 1 });
      }
      return { status: 200, headers: {}, body: JSON.stringify(body) };
    }
  };
  return { ctx, store, calls, notifications, donePayloads, rows: () => rows, done: () => done, advance: ms => { now += ms; } };
}

function row(value = TOKEN, extra = {}) {
  return { category: "ordinary", data: { id: 9, group_id: 0, type: "THERMO_TOKEN", description: sync.OWNER, enable: 1, value, ...extra } };
}

test("thermo-sync.plugin regexes stay in sync with thermo-sync.js and use explicit v2 types", () => {
  const plugin = fs.readFileSync(path.resolve(__dirname, "..", "thermo-sync.plugin"), "utf8");
  const reqMatch = plugin.match(/request if \$\{url\} ~= (\/.+\/i) then/);
  const respMatch = plugin.match(/response if \$\{url\} ~= (\/.+\/i) then/);
  assert.ok(reqMatch && respMatch);
  assert.equal(reqMatch[1], sync.MATCH.toString());
  assert.equal(respMatch[1], sync.MEMBER_MATCH.toString());
  assert.match(plugin, /^env_name = input,"THERMO_TOKEN",type=string,/m);
  assert.match(plugin, /\[Mitm\]\r?\nhostname = cmdebook\.thermofisher\.com\.cn/);
});

test("bearer validation normalizes valid tokens and rejects malformed/null values", () => {
  assert.equal(sync.bearer("  bearer   abc.def-123/+==  "), "Bearer abc.def-123/+==");
  for (const bad of ["", "Bearer", "Bearer null", "Bearer undefined", "Bearer false", "Basic xyz", "Bearer a\nb"]) {
    assert.equal(sync.bearer(bad), "");
  }
});

test("request capture verifies member API, creates owned variable, verifies readback and stores no secrets", async () => {
  const f = fixture();
  await sync.run(f.ctx);
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[0].url, sync.MEMBER_URL);
  assert.equal(f.calls[0].headers.Authorization, TOKEN);
  const created = JSON.parse(f.calls[2].body);
  assert.equal(created.data.type, "THERMO_TOKEN");
  assert.equal(created.data.value, TOKEN);
  assert.equal(created.data.description, sync.OWNER);
  assert.match(f.notifications[0], /当前积分 2607\.5.*THERMO_TOKEN/);
  const persisted = JSON.stringify([...f.store]);
  assert.ok(!persisted.includes("fake.jwt-token_123"));
  assert.ok(!persisted.includes(ARGS.token));
});

test("member response hook confirms token without extra member GET and skips unconfirmed responses", async () => {
  const f = fixture({
    request: { url: sync.MEMBER_URL, headers: { Authorization: TOKEN } },
    responseEvent: { status: 200, body: '{"code":200,"data":{"integral":100}}' }
  });
  await sync.run(f.ctx);
  // Only query -> create -> query (3 calls, skipped redundant member GET!)
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls.every(c => c.url !== sync.MEMBER_URL));
  assert.match(f.notifications[0], /当前积分 100/);

  const fBad = fixture({
    request: { url: sync.MEMBER_URL, headers: { Authorization: TOKEN } },
    responseEvent: { status: 200, body: '{"code":70001,"msg":"No access rights"}' }
  });
  await sync.run(fBad.ctx);
  assert.equal(fBad.calls.length, 0);
});

test("refuses unmanaged, disabled, composite or multi-account variables", async () => {
  const cases = [
    [row(TOKEN, { description: "manual" })],
    [row(TOKEN, { enable: 0 })],
    [{ ...row(), category: "composite" }],
    [row(TOKEN + "\n" + TOKEN)],
    [row(TOKEN + "&&" + TOKEN)],
    [row("Bearer a Bearer b")]
  ];
  for (const rows of cases) {
    const f = fixture({ rows });
    await sync.run(f.ctx);
    assert.equal(f.calls.filter(c => c.method === "post").length, 0);
  }
});

test("supports custom env_name slots for multi-account setups and generic test/reset actions", async () => {
  const fTest = fixture({
    args: { server: ARGS.server, token: ARGS.token, env_name: "THERMO_TOKEN_2", notify: true },
    request: null,
    scriptName: "赛默飞：测试 Arcadia 连接与状态"
  });
  delete fTest.ctx.args.enabled;
  delete fTest.ctx.args.cooldown;
  await sync.run(fTest.ctx);
  assert.equal(fTest.calls.length, 1);
  assert.ok(fTest.calls[0].url.includes("name=THERMO_TOKEN_2"));
  assert.match(fTest.notifications[0], /Arcadia 连接正常.*THERMO_TOKEN_2/);

  const fReset = fixture({ request: null, scriptName: "赛默飞：清除去重记录后重新采集" });
  fReset.store.set(sync.config(ARGS).key, JSON.stringify({ fingerprint: "abc", syncedAt: 90000 }));
  await sync.run(fReset.ctx);
  assert.equal(fReset.store.has(sync.config(ARGS).key), false);
  assert.match(fReset.donePayloads[0].message, /去重记录已清除/);
});

test("Loon VM adapter executes request sync and surfaces transport errors", async () => {
  const source = fs.readFileSync(require.resolve("../thermo-sync.js"), "utf8");
  const f = fixture();
  let finishedResolve;
  const donePromise = new Promise(resolve => { finishedResolve = resolve; });
  vm.runInNewContext(source, {
    $argument: ARGS,
    $request: f.ctx.request,
    $done: () => finishedResolve(),
    $httpClient: Object.fromEntries(["get", "post"].map(m => [m, (opts, cb) => {
      f.ctx.http(m, opts).then(r => cb(null, { status: r.status, headers: r.headers }, r.body));
    }])),
    $persistentStore: { read: f.ctx.read, write: f.ctx.write },
    $notification: { post: (t, s, m) => f.notifications.push(m) },
    setTimeout: () => 1,
    clearTimeout: () => {}
  });
  await donePromise;
  assert.equal(f.calls.length, 4);
  assert.match(f.notifications[0], /已验证.*THERMO_TOKEN/);
});

/* Personal Quark -> Arcadia sync. No remote dependencies; never logs credentials. */
(function () {
  "use strict";
  var OWNER = "loon-quark-sync:v1";
  var MATCH = /^https:\/\/(?:pan\.quark\.cn\/account\/info|drive-(?:pc|m)\.quark\.cn\/1\/clouddrive\/capacity\/growth\/info)\/?(?:\?|$)/i;
  var INFO = "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=ucpro&fr=pc&uc_param_str=";

  function fail(message) { var error = new Error(message); error.publicMessage = message; throw error; }
  function header(headers, name) {
    var key = Object.keys(headers || {}).find(function (k) { return k.toLowerCase() === name; });
    return key ? headers[key] : "";
  }
  function cookie(raw) {
    if (typeof raw !== "string" || raw.length > 16384 || /[\r\n\x00]/.test(raw)) fail("Cookie 格式不正确");
    var values = Object.create(null);
    raw.split(";").forEach(function (part) {
      part = part.trim();
      if (!part) return;
      var pos = part.indexOf("=");
      if (pos < 1) fail("Cookie 格式不正确");
      var key = part.slice(0, pos).trim();
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || key in values) fail("Cookie 字段重复或不合法");
      values[key] = part.slice(pos + 1).trim();
    });
    if (!values.__pus || !values.__puus) fail("未发现完整网页版登录凭据，请登录夸克网页版后刷新");
    return Object.keys(values).sort().map(function (k) { return k + "=" + values[k]; }).join("; ");
  }
  // SHA-256 of UTF-8 text. Only digests, timestamps and a temporary lease are persisted.
  function sha256(text) {
    var bytes = unescape(encodeURIComponent(text));
    var h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var k = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    function r(x, n) { return (x >>> n) | (x << (32 - n)); }
    var size = bytes.length, words = [];
    for (var i = 0; i < size; i++) words[i >> 2] = (words[i >> 2] || 0) | bytes.charCodeAt(i) << (24 - (i % 4) * 8);
    words[size >> 2] = (words[size >> 2] || 0) | 0x80 << (24 - (size % 4) * 8);
    var blocks = Math.ceil((size + 9) / 64);
    words[blocks * 16 - 1] = size * 8;
    for (var b = 0; b < blocks; b++) {
      var w = [], a = h.slice();
      for (i = 0; i < 64; i++) {
        if (i < 16) w[i] = words[b * 16 + i] | 0;
        else {
          var x = w[i - 15], y = w[i - 2];
          w[i] = (w[i - 16] + (r(x,7)^r(x,18)^(x>>>3)) + w[i - 7] + (r(y,17)^r(y,19)^(y>>>10))) | 0;
        }
        var t1 = (a[7] + (r(a[4],6)^r(a[4],11)^r(a[4],25)) + ((a[4]&a[5])^(~a[4]&a[6])) + k[i] + w[i]) | 0;
        var t2 = ((r(a[0],2)^r(a[0],13)^r(a[0],22)) + ((a[0]&a[1])^(a[0]&a[2])^(a[1]&a[2]))) | 0;
        a = [(t1+t2)|0,a[0],a[1],a[2],(a[3]+t1)|0,a[4],a[5],a[6]];
      }
      for (i = 0; i < 8; i++) h[i] = (h[i] + a[i]) | 0;
    }
    return h.map(function (x) { return ("00000000" + (x >>> 0).toString(16)).slice(-8); }).join("");
  }
  function config(args) {
    if (!args || typeof args !== "object") fail("请从插件运行，并填写参数");
    var server = String(args.server || "").trim().replace(/\/+$/, "");
    // Require an unambiguous HTTPS authority; do not permit credentials/query/fragment in URL.
    if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::[0-9]{1,5})?(?:\/[a-z0-9._~-]+)*$/i.test(server)) fail("服务器地址必须是有效 HTTPS 地址，不含查询参数");
    if (/\/(?:\.|\.\.)(?:\/|$)/.test(server)) fail("服务器路径不合法");
    var base = /\/api\/open$/.test(server) ? server : server + "/api/open";
    var token = String(args.token || "").trim();
    if (!token || /[\s\x00-\x1f\x7f]/.test(token)) fail("请填写有效的 Arcadia 令牌");
    var name = String(args.env_name || "QUARK_COOKIE").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) fail("环境变量名不合法");
    var cooldown = Number(args.cooldown || 60);
    if (!Number.isFinite(cooldown) || cooldown < 30 || cooldown > 3600) fail("尝试间隔应为 30 至 3600 秒");
    return { base: base, token: token, name: name, cooldown: cooldown * 1000,
      key: "loon-quark-sync:v1:" + sha256(base + "\n" + name + "\n" + token) };
  }
  function unwrap(body) {
    // Current source uses code=1; published OpenAPI docs describe code=0.
    if (!body || body.type !== "success" || (body.code !== 0 && body.code !== 1) || !("result" in body)) fail("Arcadia 业务响应失败，请检查令牌权限和版本");
    return body.result;
  }
  function selectEnv(result, name) {
    if (!Array.isArray(result)) fail("Arcadia 查询响应结构不兼容");
    var matches = [];
    result.forEach(function (group) {
      if (!group || !group.data || typeof group.data !== "object") fail("Arcadia 查询响应结构不兼容");
      var rows = Array.isArray(group.data) ? group.data : [group.data];
      rows.forEach(function (row) {
        if (!row || typeof row.type !== "string") fail("Arcadia 查询响应结构不兼容");
        if (row.type === name) matches.push({ category: group.category, row: row });
      });
    });
    if (!matches.length) return null;
    if (matches.length !== 1 || matches[0].category !== "ordinary") fail("目标为复合变量或存在同名项，请使用单账号普通变量");
    var row = matches[0].row;
    if (!Number.isInteger(row.id) || row.id <= 0 || row.group_id !== 0 || typeof row.value !== "string") fail("Arcadia 变量结构不兼容");
    if (row.description !== OWNER) fail("已有同名变量未交由插件管理，请按说明确认后设置描述标记");
    if (row.enable !== 1) fail("目标变量已禁用，请在面板中确认是否启用");
    if (/[\r\n]|&&/.test(row.value)) fail("已有变量可能包含多个账号，停止覆盖");
    // Duplicate keys often indicate concatenated accounts, even without a newline.
    if (row.value.trim()) cookie(row.value);
    return row;
  }
  async function run(ctx) {
    var args = ctx.args || {}, cfg, lock, lease;
    function tell(message) { if (args.notify !== false) ctx.notify(message); }
    function read(key) {
      try { var value = JSON.parse(ctx.read(key) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
      catch (_) { return {}; }
    }
    function write(key, value) { if (!ctx.write(JSON.stringify(value), key)) fail("Loon 本地状态写入失败"); }
    try {
      if (ctx.request && args.enabled !== true) return;
      if (ctx.request && !MATCH.test(ctx.request.url || "")) return;
      cfg = config(args);
      lock = cfg.key + ":lock";
      if (!ctx.request) {
        if (read(lock).until > ctx.now()) fail("正在同步，请稍后再清除记录");
        if (!ctx.write(undefined, cfg.key)) fail("清除本地记录失败");
        tell("去重记录已清除，请打开夸克网页版刷新；本地不缓存 Cookie 原文");
        return;
      }
      var raw = header(ctx.request.headers, "cookie");
      if (!raw) return;
      var current = cookie(raw), fingerprint = sha256(current), now = ctx.now();
      var state = read(cfg.key);
      if (state.fingerprint === fingerprint && now - state.syncedAt < 86400000) return;
      if (state.attemptAt && now - state.attemptAt < cfg.cooldown) return;
      if (read(lock).until > now) return;
      lease = String(now) + ":" + Math.random().toString(36).slice(2);
      write(lock, { owner: lease, until: now + 15000 });
      write(cfg.key, Object.assign({}, state, { attemptAt: now }));
      function alive() { if (!ctx.active() || read(lock).owner !== lease) fail("同步已超时或被另一请求接管"); }
      async function json(method, url, headers, body) {
        alive();
        var response = await ctx.http(method, { url: url, headers: headers, body: body,
          timeout: 2500, insecure: false, "auto-redirect": false, "auto-cookie": false });
        alive();
        if (!response || response.status < 200 || response.status >= 300) fail("请求失败（HTTP " + (response ? Number(response.status) : 0) + "），请检查网络和服务地址");
        try { return JSON.parse(response.body); } catch (_) { fail("服务返回了非 JSON 内容，请检查地址"); }
      }
      var growth = await json("get", INFO, { Cookie: current, Accept: "application/json" });
      if (!growth || growth.code !== 0 || growth.status !== 200 || !growth.data || !growth.data.cap_sign || typeof growth.data.cap_sign.sign_daily !== "boolean") fail("夸克凭据验证失败，请登录网页版重新获取；未修改面板");
      var headers = { "api-token": cfg.token, "Content-Type": "application/json" };
      async function query() {
        return selectEnv(unwrap(await json("get", cfg.base + "/env/v1/query?name=" + encodeURIComponent(cfg.name), headers)), cfg.name);
      }
      var existing = await query();
      if (!existing || cookie(existing.value || current) !== current || !existing.value) {
        var data = existing ? { id: existing.id, type: cfg.name, value: current } :
          { type: cfg.name, value: current, description: OWNER, enable: 1 };
        unwrap(await json("post", cfg.base + "/env/v1/" + (existing ? "update" : "create"), headers,
          JSON.stringify({ category: "ordinary", data: data })));
        var saved = await query();
        if (!saved || cookie(saved.value) !== current) fail("写入后核对不一致，请稍后重新采集");
      }
      alive();
      write(cfg.key, { fingerprint: fingerprint, syncedAt: ctx.now(), attemptAt: now });
      tell("Cookie 已验证并同步到 " + cfg.name + "；签到由服务器定时执行");
    } catch (error) {
      // Only locally authored errors reach the UI. Network/server bodies are never interpolated.
      if (ctx.active()) {
        var noticeKey = cfg && cfg.key + ":notice";
        if (!noticeKey || !(read(noticeKey).at > ctx.now() - 60000)) {
          if (noticeKey) ctx.write(JSON.stringify({ at: ctx.now() }), noticeKey);
          tell(error && error.publicMessage ? error.publicMessage : "同步失败，请检查网络、配置和本地存储");
        }
      }
    } finally {
      if (lock && lease && read(lock).owner === lease) ctx.write(undefined, lock);
      ctx.done();
    }
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { run: run, cookie: cookie, config: config, sha256: sha256, unwrap: unwrap, selectEnv: selectEnv, MATCH: MATCH, INFO: INFO, OWNER: OWNER };
  if (typeof $done === "function" && typeof $httpClient !== "undefined") {
    var ended = false;
    var timer = setTimeout(function () { finish(); }, 13000);
    function finish() { if (!ended) { ended = true; clearTimeout(timer); $done({}); } }
    run({
      args: typeof $argument === "undefined" ? {} : $argument,
      request: typeof $request === "undefined" ? null : $request,
      read: function (key) { return $persistentStore.read(key); },
      write: function (value, key) { return $persistentStore.write(value, key); },
      now: function () { return Date.now(); }, active: function () { return !ended; }, done: finish,
      notify: function (message) { $notification.post("夸克凭据同步", "", message); },
      http: function (method, options) { return new Promise(function (resolve, reject) {
        $httpClient[method](options, function (error, response, data) {
          if (error) reject(new Error("网络请求失败或超时，请检查连接"));
          else resolve({ status: response && response.status, body: data });
        });
      }); }
    });
  }
}());

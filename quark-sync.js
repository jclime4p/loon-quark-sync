/* Personal Quark -> Arcadia sync. No remote dependencies; never logs credentials. */
(function () {
  "use strict";
  var OWNER = "loon-quark-sync:v1";
  var MATCH = /^https:\/\/(?:pan\.quark\.cn\/account\/info|drive-(?:pc|m|h)\.quark\.cn\/1\/clouddrive\/(?:capacity\/growth\/(?:info|sign)|member|config|file\/sort|user\/info))\/?(?:\?|$)/i;
  var INFO = "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=ucpro&fr=pc&uc_param_str=";
  var QUARK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
  var CONFIG_NOTICE_KEY = "loon-quark-sync:v1:config:notice";
  var TOTAL_BUDGET_MS = 13000;
  var MAX_HTTP_TIMEOUT_MS = 4000;
  var MIN_HTTP_TIMEOUT_MS = 1000;
  var DEDUPE_TTL_MS = 86400000;

  function fail(message) {
    var error = new Error(message);
    error.publicMessage = message;
    throw error;
  }

  function parseBool(value, fallback) {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (value === 1) return true;
      if (value === 0) return false;
      return fallback;
    }
    if (typeof value === "string") {
      var text = value.trim().toLowerCase();
      if (text === "true" || text === "1") return true;
      if (text === "false" || text === "0") return false;
    }
    return fallback;
  }

  function parseArgs(raw) {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    if (typeof raw !== "string" || !raw.trim()) return {};
    var out = {};
    raw.split("&").forEach(function (pair) {
      if (!pair) return;
      var at = pair.indexOf("=");
      var key = at < 0 ? pair : pair.slice(0, at);
      var val = at < 0 ? "" : pair.slice(at + 1);
      try {
        key = decodeURIComponent(key.replace(/\+/g, " ")).trim();
        val = decodeURIComponent(val.replace(/\+/g, " "));
      } catch (_) {
        key = key.trim();
      }
      if (key) out[key] = val;
    });
    return out;
  }

  function header(headers, name) {
    var target = name.toLowerCase();
    var key = Object.keys(headers || {}).find(function (k) { return k.toLowerCase() === target; });
    return key ? headers[key] : "";
  }

  function parseCookieMap(raw) {
    if (typeof raw !== "string" || raw.length > 16384 || /[\r\n\x00]/.test(raw)) fail("Cookie 格式不正确");
    var values = Object.create(null);
    raw.split(";").forEach(function (part) {
      part = part.trim();
      if (!part) return;
      var pos = part.indexOf("=");
      if (pos < 1) fail("Cookie 格式不正确");
      var key = part.slice(0, pos).trim();
      var val = part.slice(pos + 1).trim();
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) fail("Cookie 字段不合法");
      if (key in values) {
        // Core auth cookies must never be duplicated; benign non-auth duplicates keep the first value per RFC 6265.
        if (key === "__pus" || key === "__puus") fail("Cookie 字段重复或不合法");
        return;
      }
      values[key] = val;
    });
    return values;
  }

  function formatCookie(values) {
    return Object.keys(values).sort().map(function (k) { return k + "=" + values[k]; }).join("; ");
  }

  function cookie(raw) {
    var values = parseCookieMap(raw);
    if (!values.__pus || !values.__puus) fail("未发现完整网页版登录凭据，请登录夸克网页版后刷新");
    return formatCookie(values);
  }

  function authFingerprint(values) {
    return sha256(values.__pus + "\n" + values.__puus);
  }

  function applySetCookies(values, headers) {
    var raw = header(headers, "set-cookie");
    if (!raw) return false;
    var lines = Array.isArray(raw) ? raw : String(raw).split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/);
    var rotated = false;
    lines.forEach(function (line) {
      var pair = String(line).split(";", 1)[0];
      var at = pair.indexOf("=");
      if (at < 1) return;
      var name = pair.slice(0, at).trim();
      var val = pair.slice(at + 1).trim();
      if (!val || /[\r\n\x00]/.test(val)) return;
      if ((name in values || name === "__pus" || name === "__puus") && values[name] !== val) {
        values[name] = val;
        rotated = true;
      }
    });
    return rotated;
  }

  function looksMultiAccount(value) {
    if (/[\r\n]|&&/.test(value)) return true;
    var pusCount = 0;
    var puusCount = 0;
    value.split(";").forEach(function (part) {
      var at = part.indexOf("=");
      if (at < 1) return;
      var key = part.slice(0, at).trim();
      if (key === "__pus") pusCount++;
      else if (key === "__puus") puusCount++;
    });
    return pusCount > 1 || puusCount > 1;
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
    var matched = /^https:\/\/(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:\/[a-z0-9._~-]+)*$/i.exec(server);
    if (!matched) fail("服务器地址必须是有效 HTTPS 地址，不含查询参数");
    if (matched[1] !== undefined) {
      var port = Number(matched[1]);
      if (port < 1 || port > 65535) fail("服务器端口号不合法");
    }
    if (/\/(?:\.|\.\.)(?:\/|$)/.test(server)) fail("服务器路径不合法");
    var base = /\/api\/open$/.test(server) ? server : server + "/api/open";
    var token = String(args.token || "").trim();
    if (!token || /[\s\x00-\x1f\x7f]/.test(token)) fail("请填写有效的 Arcadia 令牌");
    var name = String(args.env_name === undefined || args.env_name === null || String(args.env_name).trim() === "" ? "QUARK_COOKIE" : args.env_name).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) fail("环境变量名不合法");
    var rawCooldown = args.cooldown;
    var cooldown = (rawCooldown === undefined || rawCooldown === null || String(rawCooldown).trim() === "") ? 60 : Number(rawCooldown);
    if (!Number.isFinite(cooldown) || cooldown < 30 || cooldown > 3600) fail("尝试间隔应为 30 至 3600 秒");
    return {
      base: base,
      token: token,
      name: name,
      cooldown: cooldown * 1000,
      key: "loon-quark-sync:v1:" + sha256(base + "\n" + name + "\n" + token)
    };
  }

  function unwrap(body) {
    // Current source uses code=1; published OpenAPI docs describe code=0.
    if (!body || body.type !== "success" || (body.code !== 0 && body.code !== 1) || !("result" in body)) {
      fail("Arcadia 业务响应失败，请检查令牌权限和版本");
    }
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
    if (looksMultiAccount(row.value)) fail("已有变量可能包含多个账号，停止覆盖");
    return row;
  }

  function httpErrorMessage(service, status) {
    var code = Number(status) || 0;
    if (code >= 300 && code < 400) return service + " 返回重定向（HTTP " + code + "），请检查 HTTPS 地址";
    if (code === 401 || code === 403) {
      return service === "Arcadia"
        ? "Arcadia 鉴权失败（HTTP " + code + "），请检查令牌及 env:query、env:manage 权限"
        : "夸克凭据已失效（HTTP " + code + "），请重新登录网页版";
    }
    if (code === 404) return service + " 接口不存在（HTTP 404），请检查服务地址和版本";
    if (code >= 500) return service + " 服务异常（HTTP " + code + "），请稍后重试";
    return service + " 请求失败（HTTP " + code + "），请检查网络和服务地址";
  }

  function detectGenericAction(args, scriptName) {
    if (args && typeof args.action === "string") {
      var explicit = args.action.trim().toLowerCase();
      if (explicit === "test" || explicit === "reset") return explicit;
    }
    var name = String(scriptName || "");
    if (name.indexOf("测试") !== -1) return "test";
    if (name.indexOf("清除") !== -1) return "reset";
    if (args && !("enabled" in args) && !("cooldown" in args)) return "test";
    return "reset";
  }

  function formatAge(ms) {
    var sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 60) return sec + " 秒前";
    var min = Math.floor(sec / 60);
    if (min < 60) return min + " 分钟前";
    var hour = Math.floor(min / 60);
    if (hour < 48) return hour + " 小时前";
    return Math.floor(hour / 24) + " 天前";
  }

  function safeCanonical(raw) {
    try { return cookie(raw); } catch (_) { return null; }
  }

  async function run(ctx) {
    var args = parseArgs(ctx.args);
    var notifyEnabled = parseBool(args.notify, true);
    var isRequest = Boolean(ctx.request);
    var startedAt = ctx.now();
    var cfg, lock, lease, genericResult;

    function tell(message, title) {
      if (!isRequest) genericResult = { title: title || "夸克凭据同步", message: message };
      if (notifyEnabled) ctx.notify(message);
    }

    function read(key) {
      try {
        var value = JSON.parse(ctx.read(key) || "{}");
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
      } catch (_) {
        return {};
      }
    }

    function write(key, value) {
      if (!ctx.write(JSON.stringify(value), key)) fail("Loon 本地状态写入失败");
    }

    function computeTimeout() {
      var remaining = TOTAL_BUDGET_MS - (ctx.now() - startedAt) - 500;
      if (remaining < MIN_HTTP_TIMEOUT_MS) fail("同步即将超时，已提前中止");
      return Math.min(MAX_HTTP_TIMEOUT_MS, remaining);
    }

    async function requestJson(service, method, url, headers, body, aliveCheck) {
      if (aliveCheck) aliveCheck();
      var options = {
        url: url,
        headers: headers,
        timeout: computeTimeout(),
        insecure: false,
        "auto-redirect": false,
        "auto-cookie": false
      };
      if (body !== undefined) options.body = body;
      var response = await ctx.http(method, options);
      if (aliveCheck) aliveCheck();
      if (!response || response.status < 200 || response.status >= 300) {
        fail(httpErrorMessage(service, response && response.status));
      }
      var data;
      try { data = JSON.parse(response.body); } catch (_) { fail(service + " 返回了非 JSON 内容，请检查地址"); }
      return { data: data, headers: response.headers || {} };
    }

    try {
      if (isRequest && !parseBool(args.enabled, false)) return;
      if (isRequest && !MATCH.test(ctx.request.url || "")) return;
      cfg = config(args);
      lock = cfg.key + ":lock";

      if (!isRequest) {
        var action = detectGenericAction(args, ctx.scriptName);
        if (action === "test") {
          var testHeaders = { "api-token": cfg.token, Accept: "application/json" };
          var queryRes = await requestJson("Arcadia", "get", cfg.base + "/env/v1/query?name=" + encodeURIComponent(cfg.name), testHeaders);
          var existingEnv = selectEnv(unwrap(queryRes.data), cfg.name);
          var localState = read(cfg.key);
          var localSummary = localState.syncedAt
            ? "本地上次同步于 " + formatAge(ctx.now() - localState.syncedAt)
            : "本地暂无同步记录";
          var envSummary = existingEnv
            ? "变量 " + cfg.name + " 已受管就绪"
            : "变量 " + cfg.name + " 尚未创建，首次采集将自动新建";
          tell("Arcadia 连接正常；" + envSummary + "；" + localSummary, "夸克凭据同步 · 连接测试");
          return;
        }
        if (read(lock).until > ctx.now()) fail("正在同步，请稍后再清除记录");
        if (!ctx.write(undefined, cfg.key)) fail("清除本地记录失败");
        ctx.write(undefined, cfg.key + ":notice");
        tell("去重记录已清除，请打开夸克网页版刷新；本地不缓存 Cookie 原文");
        return;
      }

      var raw = header(ctx.request.headers, "cookie");
      if (!raw) return;
      var cookieMap = parseCookieMap(raw);
      if (!cookieMap.__pus || !cookieMap.__puus) fail("未发现完整网页版登录凭据，请登录夸克网页版后刷新");
      var current = formatCookie(cookieMap);
      var fingerprint = authFingerprint(cookieMap);
      var now = ctx.now();
      var state = read(cfg.key);
      if (state.fingerprint === fingerprint && now - state.syncedAt < DEDUPE_TTL_MS) return;
      if (state.attemptAt && now - state.attemptAt < cfg.cooldown) return;
      if (read(lock).until > now) return;

      lease = String(now) + ":" + Math.random().toString(36).slice(2);
      write(lock, { owner: lease, until: now + 15000 });
      write(cfg.key, Object.assign({}, state, { attemptAt: now }));

      function alive() {
        if (!ctx.active() || read(lock).owner !== lease) fail("同步已超时或被另一请求接管");
      }

      var quarkRes = await requestJson("夸克", "get", INFO, {
        Cookie: current,
        Accept: "application/json",
        Referer: "https://pan.quark.cn/",
        "User-Agent": QUARK_UA
      }, undefined, alive);
      var growth = quarkRes.data;
      if (!growth || growth.code !== 0 || growth.status !== 200 || !growth.data || !growth.data.cap_sign || typeof growth.data.cap_sign.sign_daily !== "boolean") {
        fail("夸克凭据验证失败，请登录网页版重新获取；未修改面板");
      }
      if (applySetCookies(cookieMap, quarkRes.headers)) {
        current = formatCookie(cookieMap);
        fingerprint = authFingerprint(cookieMap);
      }

      var headers = { "api-token": cfg.token, "Content-Type": "application/json", Accept: "application/json" };
      async function query() {
        var res = await requestJson("Arcadia", "get", cfg.base + "/env/v1/query?name=" + encodeURIComponent(cfg.name), headers, undefined, alive);
        return selectEnv(unwrap(res.data), cfg.name);
      }

      var existing = await query();
      var existingCanonical = existing && existing.value ? safeCanonical(existing.value) : null;
      if (!existing || existingCanonical !== current) {
        var data = existing
          ? { id: existing.id, type: cfg.name, value: current }
          : { type: cfg.name, value: current, description: OWNER, enable: 1 };
        var writeRes = await requestJson(
          "Arcadia",
          "post",
          cfg.base + "/env/v1/" + (existing ? "update" : "create"),
          headers,
          JSON.stringify({ category: "ordinary", data: data }),
          alive
        );
        unwrap(writeRes.data);
        var saved = await query();
        if (!saved || safeCanonical(saved.value) !== current) fail("写入后核对不一致，请稍后重新采集");
      }

      alive();
      write(cfg.key, { fingerprint: fingerprint, syncedAt: ctx.now(), attemptAt: now });
      tell("Cookie 已验证并同步到 " + cfg.name + "；签到由服务器定时执行");
    } catch (error) {
      // Only locally authored errors reach the UI. Network/server bodies are never interpolated.
      if (ctx.active()) {
        var message = error && error.publicMessage ? error.publicMessage : "同步失败，请检查网络、配置和本地存储";
        if (!isRequest) {
          tell(message);
        } else {
          var noticeKey = cfg ? cfg.key + ":notice" : CONFIG_NOTICE_KEY;
          if (!(read(noticeKey).at > ctx.now() - 60000)) {
            ctx.write(JSON.stringify({ at: ctx.now() }), noticeKey);
            tell(message);
          }
        }
      }
    } finally {
      if (lock && lease && read(lock).owner === lease) ctx.write(undefined, lock);
      ctx.done(isRequest ? {} : (genericResult || {}));
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      run: run,
      cookie: cookie,
      config: config,
      sha256: sha256,
      unwrap: unwrap,
      selectEnv: selectEnv,
      parseBool: parseBool,
      parseArgs: parseArgs,
      applySetCookies: applySetCookies,
      looksMultiAccount: looksMultiAccount,
      MATCH: MATCH,
      INFO: INFO,
      OWNER: OWNER
    };
  }

  if (typeof $done === "function" && typeof $httpClient !== "undefined") {
    var isReq = typeof $request !== "undefined" && $request !== null;
    var ended = false;
    var timer = setTimeout(function () { finish({}); }, TOTAL_BUDGET_MS);
    function finish(payload) {
      if (!ended) {
        ended = true;
        clearTimeout(timer);
        $done(isReq ? {} : (payload && typeof payload === "object" ? payload : {}));
      }
    }
    run({
      args: typeof $argument === "undefined" ? {} : $argument,
      request: isReq ? $request : null,
      scriptName: typeof $script !== "undefined" && $script && typeof $script.name === "string" ? $script.name : "",
      read: function (key) { return $persistentStore.read(key); },
      write: function (value, key) { return $persistentStore.write(value, key); },
      now: function () { return Date.now(); },
      active: function () { return !ended; },
      done: finish,
      notify: function (message) { $notification.post("夸克凭据同步", "", message); },
      http: function (method, options) {
        return new Promise(function (resolve, reject) {
          $httpClient[method](options, function (error, response, data) {
            if (error) {
              var err = new Error("网络请求失败或超时，请检查连接");
              err.publicMessage = "网络请求失败或超时，请检查连接";
              reject(err);
            } else {
              resolve({
                status: response && response.status,
                headers: (response && response.headers) || {},
                body: data
              });
            }
          });
        });
      }
    });
  }
}());

/* Unified Loon -> Arcadia credential sync & auto-bootstrap (13 platforms). Zero remote deps; never logs credentials. */
(function () {
  "use strict";
  var OWNER = "loon-arcadia-sync:v1";
  var ACCEPTED_OWNERS = [OWNER, "loon-quark-sync:v1", "loon-thermo-sync:v1"];
  var DEVICE_ID_KEY = "loon-arcadia-sync:v1:device-id";
  var REPO_URL = "https://github.com/jclime4p/loon-quark-sync.git";
  var REPO_PATH = "jclime4p/loon-quark-sync.git";
  var REPO_DIR = "/arcadia/scripts/loon-quark-sync";
  var CRON_TAG = "loon-arcadia-sync";
  var LEGACY_SYNC_TASK_NAME = "自动更新签到仓库（loon-quark-sync）";
  var CHECKIN_TASK_NAME = "多平台每日自动签到（loon-quark-sync）";
  var REPO_URLS_INIT = 'D="' + REPO_DIR + '"; T=""; command -v timeout >/dev/null 2>&1 && T="timeout 15"; URLS="' + REPO_URL + ' https://gh-proxy.com/' + REPO_URL + ' https://ghproxy.net/' + REPO_URL + ' https://bgithub.xyz/' + REPO_PATH + '"; [ -n "$GH_PROXY" ] && URLS="${GH_PROXY%/}/' + REPO_URL + ' $URLS";';
  var CHECKIN_SHELL = REPO_URLS_INIT + ' if [ -d "$D/.git" ]; then for U in $URLS; do $T git -C "$D" pull --ff-only "$U" main && break; done || true; else for U in $URLS; do rm -rf "$D"; $T git clone --depth 1 "$U" "$D" && break; done; fi && arcadia run "' + REPO_DIR + '/checkin-all.cjs" --node';
  var YOUTH_TASK_NAME = "中青看点多账号定时任务（宝箱/转盘/领奖）";
  var YOUTH_TASK_CRON = "5 0,2,4,6,7,9,11,13,15,17,19,21,23 * * *";
  var YOUTH_TASK_SHELL = REPO_URLS_INIT + ' if [ ! -f "$D/scripts/youth-checkin.cjs" ]; then for U in $URLS; do rm -rf "$D"; $T git clone --depth 1 "$U" "$D" && break; done; fi && arcadia run "' + REPO_DIR + '/scripts/youth-checkin.cjs" --node';
  var YOUTH_READ_TASK_NAME = "中青看点多账号定时阅读（刷满60分钟+20篇）";
  var YOUTH_READ_TASK_CRON = "*/15 7-23 * * *";
  var YOUTH_READ_TASK_SHELL = REPO_URLS_INIT + ' if [ ! -f "$D/scripts/youth-read.cjs" ]; then for U in $URLS; do rm -rf "$D"; $T git clone --depth 1 "$U" "$D" && break; done; fi && arcadia run "' + REPO_DIR + '/scripts/youth-read.cjs" --node';

  var CONFIG_NOTICE_KEY = "loon-arcadia-sync:v1:config:notice";
  var TOTAL_BUDGET_MS = 13000;
  var MAX_HTTP_TIMEOUT_MS = 4000;
  var MIN_HTTP_TIMEOUT_MS = 1000;
  var DEDUPE_TTL_MS = 86400000;

  var UA_MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
  var UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
  var UA_WX = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI Language/zh_CN";

  var PLATFORMS = {
    quark: {
      id: "quark",
      label: "夸克",
      enabledArg: "quark_enabled",
      envArg: "quark_env",
      defaultEnv: "QUARK_COOKIE",
      match: /^https:\/\/(?:pan\.quark\.cn\/account\/info|drive-(?:pc|m|h)\.quark\.cn\/1\/clouddrive\/(?:capacity\/growth\/(?:info|sign)|member|config|file\/sort|user\/info))\/?(?:\?|$)/i,
      validateUrl: "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=ucpro&fr=pc&uc_param_str="
    },
    thermo: {
      id: "thermo",
      label: "赛默飞",
      enabledArg: "thermo_enabled",
      envArg: "thermo_env",
      defaultEnv: "THERMO_TOKEN",
      match: /^https:\/\/cmdebook\.thermofisher\.com\.cn(?::443)?\/weixin\//i,
      responseMatch: /^https:\/\/cmdebook\.thermofisher\.com\.cn(?::443)?\/weixin\/member\/?(?:\?|$)/i,
      validateUrl: "https://cmdebook.thermofisher.com.cn/weixin/member"
    },
    jd: {
      id: "jd",
      label: "京东",
      enabledArg: "jd_enabled",
      envArg: "jd_env",
      defaultEnv: "JD_COOKIE",
      preferBareEnv: true,
      match: /^https:\/\/(?:me-api\.jd\.com\/user_new\/info\/GetJDUserInfoUnion|home\.m\.jd\.com\/(?!.*\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf)(?:\?|$))|m\.jd\.com\/?(?:\?|$)|wq\.jd\.com\/user\/info\/QueryJDUserInfo|api\.m\.jd\.com\/client\.action(?:\?|$))/i,
      validateUrl: "https://me-api.jd.com/user_new/info/GetJDUserInfoUnion",
      fallbackValidateUrl: "https://wq.jd.com/user/info/QueryJDUserInfo?sceneval=2"
    },
    alipan: {
      id: "alipan",
      label: "阿里云盘",
      enabledArg: "alipan_enabled",
      envArg: "alipan_env",
      defaultEnv: "ALIPAN_REFRESH_TOKEN",
      responseMatch: /^https:\/\/(?:auth|api)\.(?:alipan|aliyundrive)\.com\/(?:v2\/(?:account|oauth)\/token|oauth\/token|token\/(?:get|refresh))\/?(?:\?|$)/i
    },
    cloud189: {
      id: "cloud189",
      label: "天翼云盘",
      enabledArg: "cloud189_enabled",
      envArg: "cloud189_env",
      defaultEnv: "CLOUD189_COOKIE",
      match: /^https:\/\/(?:cloud\.189\.cn\/api\/portal\/v2\/getUserBriefInfo\.action|api\.cloud\.189\.cn\/mkt\/userSign)/i,
      validateUrl: "https://cloud.189.cn/api/portal/v2/getUserBriefInfo.action"
    },
    netease: {
      id: "netease",
      label: "网易云音乐",
      enabledArg: "netease_enabled",
      envArg: "netease_env",
      defaultEnv: "NETEASE_COOKIE",
      match: /^https:\/\/(?:y\.)?music\.163\.com\/(?:(?:discover|my|m)?\/?(?:\?|$)|(?:weapi\/(?:w\/)?nuser\/account\/get|api\/nuser\/account\/get|weapi\/user\/))/i,
      validateUrl: "https://music.163.com/api/nuser/account/get"
    },
    sf: {
      id: "sf",
      label: "顺丰速运",
      enabledArg: "sf_enabled",
      envArg: "sf_env",
      defaultEnv: "SF_COOKIE",
      match: /^https:\/\/mcs-mimp-web\.sf-express\.com\/mcs-mimp\/share\/(?:weChat|app)\/(?:shareRedirect|activityRedirect|shareGiftReceiveRedirect)/i,
      responseMatch: /^https:\/\/mcs-mimp-web\.sf-express\.com\/mcs-mimp\/commonPost\/~memberNonactivity~/i
    },
    oppo: {
      id: "oppo",
      label: "OPPO商城",
      enabledArg: "oppo_enabled",
      envArg: "oppo_env",
      defaultEnv: "OPPO_COOKIE",
      match: /^https:\/\/(?:hd\.opposhop\.cn\/api|msec\.opposhop\.cn)\/cn\/oapi\/marketing\/cumulativeSignIn\/(?:getSignInDetail|signIn)\/?(?:\?|$)/i,
      validateUrl: "https://hd.opposhop.cn/api/cn/oapi/marketing/cumulativeSignIn/getSignInDetail"
    },
    youth: {
      id: "youth",
      label: "中青看点",
      enabledArg: "youth_enabled",
      envArg: "youth_env",
      defaultEnv: "YOUTH_HEADER",
      match: /^https?:\/\/kd\.youth\.cn\/(?:WebApi|TaskCenter|taskCenter|h5|wap|html|user)\/(?!.*\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf)(?:\?|$))/i,
      validateUrl: "https://kd.youth.cn/WebApi/NewTaskIos/getSign"
    },
    youth_read: {
      id: "youth_read",
      label: "中青阅读包",
      subOf: "youth",
      enabledArg: "youth_enabled",
      envArg: "youth_read_env",
      defaultEnv: "YOUTH_READ",
      appendDelim: "&",
      match: /^https?:\/\/(?:ios\.baertt\.com|kandian\.wkandian\.com)\/v5\/article\/(?:info(?:\/get)?(?:\.json)?\?|complete(?:\.json)?(?:\?|$))/i
    },
    youth_time: {
      id: "youth_time",
      label: "中青阅读时长",
      subOf: "youth",
      enabledArg: "youth_enabled",
      envArg: "youth_time_env",
      defaultEnv: "YOUTH_TIME",
      match: /^https?:\/\/(?:ios\.baertt\.com|kandian\.wkandian\.com)\/v5\/user\/(?:app_)?stay(?:\.json)?(?:\?|$)/i
    },
    youth_egg: {
      id: "youth_egg",
      label: "中青通用领奖包",
      subOf: "youth",
      enabledArg: "youth_enabled",
      envArg: "youth_egg_env",
      defaultEnv: "YOUTH_EGG",
      appendDelim: "&",
      match: /^https?:\/\/(?:ios\.baertt\.com|kandian\.wkandian\.com)\/v5\/CommonReward\/toGetReward(?:\.json)?(?:\?|$)/i
    },
    skland: {
      id: "skland",
      label: "森空岛",
      enabledArg: "skland_enabled",
      envArg: "skland_env",
      defaultEnv: "SKLAND_TOKEN",
      responseMatch: /^https:\/\/web-api\.skland\.com\/account\/info\/hg\/?(?:\?|$)/i,
      validateUrl: "https://as.hypergryph.com/user/oauth2/v2/grant"
    },
    bilibili: {
      id: "bilibili",
      label: "B站",
      enabledArg: "bilibili_enabled",
      envArg: "bilibili_env",
      defaultEnv: "BILIBILI_COOKIE",
      match: /^https:\/\/api\.bilibili\.com\/x\/web-interface\/nav\/?(?:\?|$)/i,
      validateUrl: "https://api.bilibili.com/x/web-interface/nav"
    },
    tieba: {
      id: "tieba",
      label: "贴吧",
      enabledArg: "tieba_enabled",
      envArg: "tieba_env",
      defaultEnv: "TIEBA_COOKIE",
      match: /^https:\/\/tieba\.baidu\.com\/(?:dc\/common\/tbs|mo\/q\/newmoindex)\/?(?:\?|$)/i,
      validateUrl: "https://tieba.baidu.com/dc/common/tbs"
    },
    v2ex: {
      id: "v2ex",
      label: "V2EX",
      enabledArg: "v2ex_enabled",
      envArg: "v2ex_env",
      defaultEnv: "V2EX_COOKIE",
      match: /^https:\/\/www\.v2ex\.com\/mission\/daily\/?(?:\?|$)/i,
      validateUrl: "https://www.v2ex.com/mission/daily"
    }
  };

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

  function normalizeDeviceSuffix(rawTag) {
    if (typeof rawTag !== "string" || !rawTag.trim()) return "";
    var trimmed = rawTag.trim();
    if (/^[A-Za-z0-9_-]{1,20}$/.test(trimmed)) {
      return trimmed.replace(/-/g, "_").toUpperCase();
    }
    return "D" + sha256(trimmed).slice(0, 6).toUpperCase();
  }

  function decodeBase64Url(str) {
    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var clean = String(str || "").replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
    var out = "";
    for (var i = 0; i < clean.length; i += 4) {
      var a = alphabet.indexOf(clean[i]);
      var b = alphabet.indexOf(clean[i + 1]);
      var c = i + 2 < clean.length ? alphabet.indexOf(clean[i + 2]) : -1;
      var d = i + 3 < clean.length ? alphabet.indexOf(clean[i + 3]) : -1;
      if (a < 0 || b < 0) break;
      out += String.fromCharCode((a << 2) | (b >> 4));
      if (c >= 0) out += String.fromCharCode(((b & 15) << 4) | (c >> 2));
      if (d >= 0) out += String.fromCharCode(((c & 3) << 6) | d);
    }
    return out;
  }

  function extractThermoIdentity(memberReply, token) {
    var data = memberReply && memberReply.data;
    if (data && typeof data === "object") {
      var keys = ["id", "memberId", "userId", "uid", "openId", "unionId", "phone", "mobile"];
      for (var i = 0; i < keys.length; i++) {
        var val = data[keys[i]];
        if ((typeof val === "number" && Number.isSafeInteger(val) && val > 0) ||
            (typeof val === "string" && val.trim() && val.length <= 128)) {
          return "member:" + String(val).trim();
        }
      }
    }
    var rawJwt = String(token || "").replace(/^Bearer[ \t]+/i, "");
    var parts = rawJwt.split(".");
    if (parts.length === 3) {
      try {
        var payload = JSON.parse(decodeBase64Url(parts[1]));
        var jwtKeys = ["userId", "sub", "id", "openId", "login_weixin_user_key"];
        for (var j = 0; j < jwtKeys.length; j++) {
          var jv = payload && payload[jwtKeys[j]];
          if (typeof jv === "string" && jv.trim()) return "jwt:" + jv.trim();
          if (typeof jv === "number" && Number.isFinite(jv)) return "jwt:" + String(jv);
        }
      } catch (_) {}
    }
    return "tok:" + token;
  }

  function deterministicSlotEnv(platform, cfg, accountIdentity, readFn, writeFn, deviceInfo) {
    if (cfg.explicitEnvs[platform.id]) return cfg.explicitEnvs[platform.id];
    if (cfg.deviceSuffix) return platform.defaultEnv + "_" + cfg.deviceSuffix;

    var boundKey = cfg.platformKey(platform.id) + ":bound-env";
    var boundEnv = "";
    try { boundEnv = String(readFn(boundKey) || "").trim(); } catch (_) {}
    if (/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(boundEnv) &&
        (boundEnv === platform.defaultEnv || boundEnv.indexOf(platform.defaultEnv + "_") === 0)) {
      return boundEnv;
    }

    var deviceId = "";
    try { deviceId = String(readFn(DEVICE_ID_KEY) || "").trim(); } catch (_) {}
    if (!/^[A-F0-9]{6}$/.test(deviceId)) {
      deviceId = sha256(String(deviceInfo || "") + ":" + platform.id + ":" + String(accountIdentity)).slice(0, 6).toUpperCase();
      try { writeFn(deviceId, DEVICE_ID_KEY); } catch (_) {}
    }
    return platform.defaultEnv + "_" + deviceId;
  }

  function parseCookieMap(raw, requiredKeys) {
    if (typeof raw !== "string" || raw.length > 16384 || /[\r\n\x00]/.test(raw)) fail("Cookie 格式不正确");
    var reqSet = {};
    (requiredKeys || []).forEach(function (k) { reqSet[k] = true; });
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
        if (reqSet[key]) fail("Cookie 字段重复或不合法");
        return;
      }
      values[key] = val;
    });
    return values;
  }

  function formatCookie(values) {
    return Object.keys(values).sort().map(function (k) { return k + "=" + values[k]; }).join("; ");
  }

  function applySetCookies(values, headers, coreKeys) {
    var raw = header(headers, "set-cookie");
    if (!raw) return false;
    var core = {};
    (coreKeys || []).forEach(function (k) { core[k] = true; });
    var lines = Array.isArray(raw) ? raw : String(raw).split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/);
    var rotated = false;
    lines.forEach(function (line) {
      var pair = String(line).split(";", 1)[0];
      var at = pair.indexOf("=");
      if (at < 1) return;
      var name = pair.slice(0, at).trim();
      var val = pair.slice(at + 1).trim();
      if (!val || /[\r\n\x00]/.test(val)) return;
      if ((name in values || core[name]) && values[name] !== val) {
        values[name] = val;
        rotated = true;
      }
    });
    return rotated;
  }

  function bearer(value) {
    if (typeof value !== "string" || value.length > 8192 || /[\r\n\x00]/.test(value)) return "";
    var match = /^Bearer[ \t]+([a-z0-9._~+\/-]+=*)$/i.exec(value.trim());
    if (!match || /^(null|undefined|false)$/i.test(match[1])) return "";
    return "Bearer " + match[1];
  }

  function validThermoMember(status, reply) {
    if (Number(status) !== 200 || !reply || Number(reply.code) !== 200 || !reply.data) return false;
    var integral = reply.data.integral;
    if (typeof integral === "number") return Number.isFinite(integral) && integral >= 0;
    return typeof integral === "string" && /^\d+(?:\.\d+)?$/.test(integral.trim());
  }

  function validCronExpr(expr) {
    if (typeof expr !== "string") return false;
    var parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) return false;
    return parts.every(function (p) { return /^[0-9*/,-]+$/.test(p); });
  }

  function validateHttpsUrl(raw, label) {
    var url = String(raw || "").trim().replace(/\/+$/, "");
    var matched = /^https:\/\/(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:\/[a-z0-9._~-]+)*$/i.exec(url);
    if (!matched) fail(label + "必须是有效 HTTPS 地址，不含查询参数");
    if (matched[1] !== undefined) {
      var port = Number(matched[1]);
      if (port < 1 || port > 65535) fail(label + "端口号不合法");
    }
    if (/\/(?:\.|\.\.)(?:\/|$)/.test(url)) fail(label + "路径不合法");
    return url;
  }

  function validateEnvName(raw, fallback) {
    var name = String(raw === undefined || raw === null || String(raw).trim() === "" ? fallback : raw).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) fail("环境变量名不合法：" + name);
    return name;
  }

  function config(args) {
    if (!args || typeof args !== "object") fail("请从插件运行，并填写参数");
    var server = validateHttpsUrl(args.server, "Arcadia 地址");
    var base = /\/api\/open$/.test(server) ? server : server + "/api/open";
    var token = String(args.token || "").trim();
    if (!token || /[\s\x00-\x1f\x7f]/.test(token)) fail("请填写有效的 Arcadia 令牌");

    var rawCooldown = args.cooldown;
    var cooldown = (rawCooldown === undefined || rawCooldown === null || String(rawCooldown).trim() === "") ? 60 : Number(rawCooldown);
    if (!Number.isFinite(cooldown) || cooldown < 30 || cooldown > 3600) fail("尝试间隔应为 30 至 3600 秒");

    var checkinCron = String(args.checkin_cron === undefined || args.checkin_cron === null || String(args.checkin_cron).trim() === "" ? "15 8 * * *" : args.checkin_cron).trim();
    if (!validCronExpr(checkinCron)) fail("每日签到时间必须是 5 段 Cron 表达式（例如 15 8 * * *）");

    var barkUrl = "";
    if (args.bark_url !== undefined && args.bark_url !== null && String(args.bark_url).trim() !== "") {
      barkUrl = validateHttpsUrl(args.bark_url, "Bark 推送地址");
    }

    var suffix = normalizeDeviceSuffix(args.device_tag);
    var explicitEnvs = {};
    var enabledMap = {};
    Object.keys(PLATFORMS).forEach(function (id) {
      var p = PLATFORMS[id];
      var explicit = args[p.envArg];
      if (explicit !== undefined && explicit !== null && String(explicit).trim() !== "") {
        explicitEnvs[id] = validateEnvName(explicit, p.defaultEnv);
      }
      enabledMap[id] = parseBool(args[p.enabledArg], false);
    });

    var baseHash = sha256(base + "\n" + token);
    return {
      base: base,
      token: token,
      cooldown: cooldown * 1000,
      autoSetup: parseBool(args.auto_setup, true),
      checkinCron: checkinCron,
      barkUrl: barkUrl,
      deviceSuffix: suffix,
      explicitEnvs: explicitEnvs,
      enabledMap: enabledMap,
      baseKey: "loon-arcadia-sync:v1:" + baseHash,
      platformKey: function (platformId) { return "loon-arcadia-sync:v1:" + baseHash + ":" + platformId; }
    };
  }

  function unwrap(body, requireResult) {
    var needResult = requireResult !== false;
    if (!body || body.type !== "success" || (body.code !== 0 && body.code !== 1) || (needResult && !("result" in body))) {
      fail("Arcadia 业务响应失败，请检查令牌权限和版本");
    }
    return body.result;
  }

  function looksMultiAccount(value, platformId) {
    if (/[\r\n]|&&/.test(value)) return true;
    if (platformId === "thermo") {
      var m = value.match(/\bBearer[ \t]+/gi);
      return !!(m && m.length > 1);
    }
    if (platformId === "bark" || platformId === "alipan" || platformId === "skland" || platformId === "youth" || platformId === "youth_read" || platformId === "youth_time") return false;
    var counts = {};
    value.split(";").forEach(function (part) {
      var at = part.indexOf("=");
      if (at < 1) return;
      var k = part.slice(0, at).trim();
      counts[k] = (counts[k] || 0) + 1;
    });
    return (counts.__pus > 1) || (counts.__puus > 1) || (counts.kps > 1) || (counts.pt_key > 1) || (counts.pt_pin > 1) ||
      (counts.COOKIE_LOGIN_USER > 1) || (counts.MUSIC_U > 1) || (counts.sessionId > 1) ||
      (counts.NEWOPPOSID > 1) || (counts.TOKENSID > 1) ||
      (counts.SESSDATA > 1) || (counts.BDUSS > 1) || (counts.A2 > 1);
  }

  function collectRows(result) {
    if (!Array.isArray(result)) fail("Arcadia 查询响应结构不兼容");
    var all = [];
    result.forEach(function (group) {
      if (!group || !group.data || typeof group.data !== "object") fail("Arcadia 查询响应结构不兼容");
      var rows = Array.isArray(group.data) ? group.data : [group.data];
      rows.forEach(function (row) {
        if (!row || typeof row.type !== "string") fail("Arcadia 查询响应结构不兼容");
        all.push({ category: group.category, row: row });
      });
    });
    return all;
  }

  function selectEnv(result, name, platformId) {
    var matches = collectRows(result).filter(function (entry) { return entry.row.type === name; });
    if (!matches.length) return null;
    if (matches.length !== 1 || matches[0].category !== "ordinary") fail("目标变量 " + name + " 为复合变量或存在同名项，请使用单账号普通变量");
    var row = matches[0].row;
    if (!Number.isInteger(row.id) || row.id <= 0 || row.group_id !== 0 || typeof row.value !== "string") fail("Arcadia 变量结构不兼容");
    if (ACCEPTED_OWNERS.indexOf(row.description) === -1) fail("变量 " + name + " 未交由插件管理，请将描述改为 " + OWNER + " 或更换设备标识");
    if (row.enable !== 1) fail("变量 " + name + " 已禁用，请在面板中确认是否启用");
    if (looksMultiAccount(row.value, platformId)) fail("变量 " + name + " 包含多个账号，停止覆盖");
    return row;
  }

  function findSameValueRow(result, baseEnvName, value) {
    var prefix = baseEnvName + "_";
    var entries = collectRows(result);
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var row = entry.row;
      if (entry.category !== "ordinary" || row.group_id !== 0 || row.enable !== 1) continue;
      if (ACCEPTED_OWNERS.indexOf(row.description) === -1) continue;
      if (row.type !== baseEnvName && row.type.indexOf(prefix) !== 0) continue;
      if (row.value === value) return row;
    }
    return null;
  }

  function extractJdPin(value) {
    var m = /(?:^|;\s*)pt_pin=([^;\r\n]+)/.exec(String(value || ""));
    return m ? m[1].trim() : "";
  }

  function extractQuarkMobileParams(url, headers) {
    var out = {};
    var qIdx = String(url || "").indexOf("?");
    if (qIdx >= 0) {
      var qStr = String(url).slice(qIdx + 1).split("#", 1)[0];
      qStr.split("&").forEach(function (pair) {
        if (!pair) return;
        var at = pair.indexOf("=");
        if (at < 1) return;
        var k = pair.slice(0, at);
        var v = pair.slice(at + 1);
        if (k === "kps" || k === "sign" || k === "vcode" || k === "pr" || k === "fr") {
          try { v = decodeURIComponent(v); } catch (_) {}
          v = v.trim();
          if (v && !/[\r\n\x00;]/.test(v)) out[k] = v;
        }
      });
    }
    if (!out.kps) out.kps = String(header(headers, "x-u-kps-wg") || "").trim();
    if (!out.sign) out.sign = String(header(headers, "x-u-sign-wg") || "").trim();
    if (!out.vcode) out.vcode = String(header(headers, "x-u-vcode") || "").trim();
    if (out.kps && out.sign && out.vcode) {
      return out;
    }
    return null;
  }

  function extractOppoCredential(url, headers) {
    var rawCookie = String(header(headers, "cookie") || "").trim();
    var cookieMap = rawCookie ? parseCookieMap(rawCookie, ["NEWOPPOSID", "TOKENSID"]) : Object.create(null);
    var newOppoSid = String(header(headers, "newopposid") || cookieMap.NEWOPPOSID || "").trim();
    var tokenSid = String(cookieMap.TOKENSID || "").trim();
    if (!newOppoSid && !tokenSid) return null;
    if (/[\r\n\x00;]/.test(newOppoSid) || /[\r\n\x00;]/.test(tokenSid)) fail("OPPO 凭据格式不正确");

    var openid = String(header(headers, "openid") || "").trim();
    if (/[\r\n\x00;]/.test(openid)) openid = "";
    var sChannel = String(header(headers, "s_channel") || "program_wx").trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sChannel)) sChannel = "program_wx";

    var activityId = "";
    var qIdx = String(url || "").indexOf("?");
    if (qIdx >= 0) {
      var qStr = String(url).slice(qIdx + 1).split("#", 1)[0];
      qStr.split("&").forEach(function (pair) {
        var at = pair.indexOf("=");
        if (at < 1) return;
        if (pair.slice(0, at) === "activityId") {
          var v = pair.slice(at + 1).trim();
          if (/^[0-9]{6,24}$/.test(v)) activityId = v;
        }
      });
    }

    var referer = String(header(headers, "referer") || "");
    var bpMatch = /\/bp\/([A-Za-z0-9_-]{6,64})/.exec(referer);
    var bp = bpMatch ? bpMatch[1] : "";

    var parts = [];
    if (newOppoSid) parts.push("NEWOPPOSID=" + newOppoSid);
    if (tokenSid) parts.push("TOKENSID=" + tokenSid);
    if (openid) parts.push("openid=" + openid);
    if (activityId) parts.push("activityId=" + activityId);
    parts.push("s_channel=" + sChannel);
    if (bp) parts.push("bp=" + bp);
    Object.keys(cookieMap).sort().forEach(function (k) {
      if (k === "NEWOPPOSID" || k === "TOKENSID" || k === "openid" || k === "activityId" || k === "s_channel" || k === "bp") return;
      parts.push(k + "=" + cookieMap[k]);
    });

    return {
      newOppoSid: newOppoSid,
      tokenSid: tokenSid,
      openid: openid,
      activityId: activityId,
      sChannel: sChannel,
      bp: bp,
      cookieHeader: rawCookie,
      value: parts.join("; ")
    };
  }

  function extractYouthHeader(url, headers, body) {
    var sources = [
      String(header(headers, "referer") || ""),
      String(url || ""),
      String(body || "")
    ];
    for (var i = 0; i < sources.length; i++) {
      var src = sources[i];
      if (!src) continue;
      var uidM = /(?:[?&]|^)uid=(\d{4,20})(?=[&#]|$)/.exec(src);
      var ckM = /(?:[?&]|^)cookie=([_a-zA-Z0-9.%-]{6,256})(?=[&#]|$)/.exec(src);
      var idM = /(?:[?&]|^)cookie_id=([_a-zA-Z0-9-]{4,128})(?=[&#]|$)/.exec(src);
      if (uidM && ckM && idM) {
        return {
          uid: uidM[1],
          canonical: "&uid=" + uidM[1] + "&cookie=" + ckM[1] + "&cookie_id=" + idM[1]
        };
      }
    }
    return null;
  }

  function extractCronList(result) {
    if (Array.isArray(result)) return result;
    if (result && typeof result === "object") {
      if (Array.isArray(result.list)) return result.list;
      if (Array.isArray(result.data)) return result.data;
    }
    return [];
  }

  function detectPlatform(url, isResponse) {
    var keys = Object.keys(PLATFORMS);
    for (var i = 0; i < keys.length; i++) {
      var p = PLATFORMS[keys[i]];
      if (isResponse) {
        if (p.responseMatch && p.responseMatch.test(url)) return p;
      } else if (p.match && p.match.test(url)) {
        return p;
      }
    }
    return null;
  }

  function detectGenericAction(args, scriptName) {
    if (args && typeof args.action === "string") {
      var explicit = args.action.trim().toLowerCase();
      if (explicit === "init" || explicit === "reset") return explicit;
    }
    var name = String(scriptName || "");
    if (name.indexOf("初始化") !== -1 || name.indexOf("测试") !== -1) return "init";
    if (name.indexOf("清除") !== -1) return "reset";
    if (args && !("cooldown" in args)) return "init";
    return "reset";
  }

  function httpErrorMessage(service, status) {
    var code = Number(status) || 0;
    if (code >= 300 && code < 400) return service + " 返回重定向（HTTP " + code + "），请检查 HTTPS 地址";
    if (code === 401 || code === 403) {
      return service === "Arcadia"
        ? "Arcadia 鉴权失败（HTTP " + code + "），请检查令牌权限"
        : service + " 登录态已失效（HTTP " + code + "）";
    }
    if (code === 404) return service + " 接口不存在（HTTP 404），请检查服务地址和版本";
    if (code >= 500) return service + " 服务异常（HTTP " + code + "），请稍后重试";
    return service + " 请求失败（HTTP " + code + "），请检查网络和服务地址";
  }

  async function run(ctx) {
    var args = parseArgs(ctx.args);
    var notifyEnabled = parseBool(args.notify, true);
    var isHttpEvent = Boolean(ctx.request);
    var isResponseEvent = Boolean(ctx.response);
    var startedAt = ctx.now();
    var cfg, lock, lease, genericResult;

    function tell(message, title) {
      if (!isHttpEvent) genericResult = { title: title || "Arcadia 凭据同步", message: message };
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

    async function requestRaw(service, method, url, headers, body, aliveCheck, allowStatus) {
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
      var status = response ? Number(response.status) : 0;
      if (!allowStatus && (status < 200 || status >= 300)) {
        fail(httpErrorMessage(service, status));
      }
      return { status: status, headers: (response && response.headers) || {}, body: response ? response.body : "" };
    }

    async function requestJson(service, method, url, headers, body, aliveCheck) {
      var res = await requestRaw(service, method, url, headers, body, aliveCheck, false);
      var data;
      try { data = JSON.parse(res.body); } catch (_) { fail(service + " 返回了非 JSON 内容，请检查地址"); }
      return { data: data, headers: res.headers, status: res.status };
    }

    async function upsertArcadiaEnv(envName, baseEnvName, value, platformId, aliveCheck, preferBareForJd, appendDelim) {
      var headers = { "api-token": cfg.token, "Content-Type": "application/json", Accept: "application/json" };
      async function queryByName(qName) {
        var res = await requestJson("Arcadia", "get", cfg.base + "/env/v1/query?name=" + encodeURIComponent(qName), headers, undefined, aliveCheck);
        return unwrap(res.data);
      }

      var queryKey = baseEnvName || envName;
      var initialResult = await queryByName(queryKey);
      if (baseEnvName && !appendDelim) {
        var alreadyHolding = findSameValueRow(initialResult, baseEnvName, value);
        if (alreadyHolding) {
          return { status: "unchanged", envName: alreadyHolding.type };
        }
      }

      // For JD, third-party repos like jdpro/KR read bare JD_COOKIE: use bare JD_COOKIE if free or same pt_pin.
      var targetName = envName;
      if (preferBareForJd && baseEnvName === "JD_COOKIE" && !cfg.explicitEnvs.jd && !cfg.deviceSuffix) {
        var bareMatches = collectRows(initialResult).filter(function (e) { return e.row.type === "JD_COOKIE"; });
        if (!bareMatches.length) {
          targetName = "JD_COOKIE";
        } else if (bareMatches.length === 1 && bareMatches[0].category === "ordinary" &&
                   ACCEPTED_OWNERS.indexOf(bareMatches[0].row.description) !== -1 &&
                   bareMatches[0].row.enable === 1 &&
                   extractJdPin(bareMatches[0].row.value) === extractJdPin(value)) {
          targetName = "JD_COOKIE";
        }
      }

      var existing = selectEnv(initialResult, targetName, platformId);
      if (!existing && queryKey !== targetName) {
        existing = selectEnv(await queryByName(targetName), targetName, platformId);
      }

      var nextValue = value;
      var itemCount = 1;
      if (appendDelim && existing && existing.value) {
        var existingItems = existing.value.split(appendDelim).map(function (s) { return s.trim(); }).filter(Boolean);
        if (existingItems.indexOf(value) !== -1) {
          return { status: "unchanged", envName: targetName, itemCount: existingItems.length };
        }
        existingItems.push(value);
        while (existingItems.length > 40 || existingItems.join(appendDelim).length > 15000) {
          existingItems.shift();
        }
        nextValue = existingItems.join(appendDelim);
        itemCount = existingItems.length;
      }

      if (!existing || existing.value !== nextValue) {
        var data = existing
          ? { id: existing.id, type: targetName, value: nextValue }
          : { type: targetName, value: nextValue, description: OWNER, enable: 1 };
        var writeRes = await requestJson(
          "Arcadia",
          "post",
          cfg.base + "/env/v1/" + (existing ? "update" : "create"),
          headers,
          JSON.stringify({ category: "ordinary", data: data }),
          aliveCheck
        );
        unwrap(writeRes.data);
        var saved = selectEnv(await queryByName(targetName), targetName, platformId);
        if (!saved || saved.value !== nextValue) fail("写入 " + targetName + " 后核对不一致，请稍后重试");
        return { status: existing ? "updated" : "created", envName: targetName, itemCount: itemCount };
      }
      return { status: "unchanged", envName: targetName, itemCount: itemCount };
    }

    async function ensureCronTasks(aliveCheck, forceUpdateCron) {
      var headers = { "api-token": cfg.token, "Content-Type": "application/json", Accept: "application/json" };
      var pageRes = await requestRaw("Arcadia", "get", cfg.base + "/cron/v1/page?page=1&size=100", headers, undefined, aliveCheck, true);
      if (pageRes.status === 401 || pageRes.status === 403) {
        return { ok: false, reason: "缺少 cron:query/cron:manage 权限（未自动建任务）" };
      }
      if (pageRes.status < 200 || pageRes.status >= 300) {
        return { ok: false, reason: "定时任务查询失败（HTTP " + pageRes.status + "）" };
      }
      var pageBody;
      try { pageBody = JSON.parse(pageRes.body); } catch (_) { return { ok: false, reason: "定时任务响应非 JSON" }; }
      if (!pageBody || pageBody.type !== "success" || (pageBody.code !== 0 && pageBody.code !== 1)) {
        return { ok: false, reason: "缺少 cron 权限或面板版本不兼容" };
      }

      var existingTasks = extractCronList(pageBody.result);
      var specs = [{ name: CHECKIN_TASK_NAME, cron: cfg.checkinCron, shell: CHECKIN_SHELL, syncCron: Boolean(forceUpdateCron) }];
      if (cfg.enabledMap.youth) {
        specs.push({ name: YOUTH_TASK_NAME, cron: YOUTH_TASK_CRON, shell: YOUTH_TASK_SHELL, syncCron: Boolean(forceUpdateCron) });
        specs.push({ name: YOUTH_READ_TASK_NAME, cron: YOUTH_READ_TASK_CRON, shell: YOUTH_READ_TASK_SHELL, syncCron: false });
      }
      var created = 0, updated = 0, ready = 0, cleaned = 0;

      for (var sIdx = 0; sIdx < specs.length; sIdx++) {
        var spec = specs[sIdx];
        var found = existingTasks.find(function (t) { return t && t.name === spec.name; });
        if (!found) {
          var createRes = await requestRaw(
            "Arcadia",
            "post",
            cfg.base + "/cron/v1/create",
            headers,
            JSON.stringify({ name: spec.name, cron: spec.cron, shell: spec.shell, active: 1, tags: CRON_TAG }),
            aliveCheck,
            true
          );
          if (createRes.status === 401 || createRes.status === 403) {
            return { ok: false, reason: "缺少 cron:manage 权限（未自动建任务）" };
          }
          var createBody;
          try { createBody = JSON.parse(createRes.body); } catch (_) { return { ok: false, reason: "创建任务返回非 JSON" }; }
          unwrap(createBody, false);
          created++;
        } else {
          var targetCron = spec.syncCron ? spec.cron : found.cron;
          if (found.cron !== targetCron || found.shell !== spec.shell) {
            var updateRes = await requestRaw(
              "Arcadia",
              "post",
              cfg.base + "/cron/v1/update",
              headers,
              JSON.stringify({ id: found.id, name: spec.name, cron: targetCron, shell: spec.shell, active: found.active === 0 ? 0 : 1, tags: found.tags || CRON_TAG }),
              aliveCheck,
              true
            );
            var updateBody;
            try { updateBody = JSON.parse(updateRes.body); } catch (_) { return { ok: false, reason: "更新任务返回非 JSON" }; }
            unwrap(updateBody, false);
            updated++;
          } else {
            ready++;
          }
        }
      }

      var legacyTasks = existingTasks.filter(function (t) { return t && t.name === LEGACY_SYNC_TASK_NAME && t.id !== undefined; });
      for (var j = 0; j < legacyTasks.length; j++) {
        try {
          var delRes = await requestRaw(
            "Arcadia",
            "post",
            cfg.base + "/cron/v1/delete",
            headers,
            JSON.stringify({ id: legacyTasks[j].id }),
            aliveCheck,
            true
          );
          if (delRes.status >= 200 && delRes.status < 300) cleaned++;
        } catch (_) {}
      }

      write(cfg.baseKey + ":setup", { at: ctx.now(), cron: cfg.checkinCron });
      return { ok: true, created: created, updated: updated, ready: ready, cleaned: cleaned };
    }

    try {
      if (isHttpEvent) {
        var matchedPlatform = detectPlatform(ctx.request.url || "", isResponseEvent);
        if (!matchedPlatform) return;
        if (!parseBool(args[matchedPlatform.enabledArg], false)) return;
      }

      cfg = config(args);

      if (!isHttpEvent) {
        var action = detectGenericAction(args, ctx.scriptName);
        if (action === "reset") {
          var cleared = 0;
          Object.keys(PLATFORMS).forEach(function (id) {
            var pKey = cfg.platformKey(id);
            if (read(pKey + ":lock").until > ctx.now()) fail("正在同步中，请稍后再清除记录");
            ctx.write(undefined, pKey);
            cleared++;
          });
          ctx.write(undefined, cfg.baseKey + ":setup");
          ctx.write(undefined, cfg.baseKey + ":notice");
          tell("已清除本机 " + cleared + " 个平台的去重缓存；重新打开对应页面/小程序即可立即同步");
          return;
        }

        var envCheckHeaders = { "api-token": cfg.token, Accept: "application/json" };
        var checkRes = await requestJson("Arcadia", "get", cfg.base + "/env/v1/query?name=QUARK_COOKIE", envCheckHeaders);
        unwrap(checkRes.data);

        var summaryParts = ["Arcadia 连接正常"];
        if (cfg.deviceSuffix) summaryParts.push("设备后缀：" + cfg.deviceSuffix);
        else summaryParts.push("槽位模式：自动绑定（多手机隔离）");

        if (cfg.barkUrl) {
          var barkState = await upsertArcadiaEnv("BARK_URL", null, cfg.barkUrl, "bark");
          summaryParts.push("Bark 推送" + (barkState.status === "unchanged" ? "已就绪" : "已同步"));
        }
        if (cfg.autoSetup) {
          var cronStatus = await ensureCronTasks(null, true);
          if (cronStatus.ok) {
            var ops = [];
            if (cronStatus.created) ops.push("新建 " + cronStatus.created + " 个");
            if (cronStatus.updated) ops.push("更新 " + cronStatus.updated + " 个");
            if (cronStatus.ready) ops.push("就绪 " + cronStatus.ready + " 个");
            if (cronStatus.cleaned) ops.push("已清理旧拉库任务 " + cronStatus.cleaned + " 个");
            summaryParts.push("定时任务(" + ops.join("/") + "，自动拉库并签到)");
          } else {
            summaryParts.push(cronStatus.reason);
          }
        }
        var enabledNames = Object.keys(PLATFORMS).filter(function (id) { return !PLATFORMS[id].subOf && cfg.enabledMap[id]; }).map(function (id) { return PLATFORMS[id].label; });
        summaryParts.push(enabledNames.length ? "已开启采集：" + enabledNames.join("/") : "尚未开启任何平台采集开关");
        tell(summaryParts.join("；"), "Arcadia 一键初始化");
        return;
      }

      var platform = detectPlatform(ctx.request.url || "", isResponseEvent);
      var pKey = cfg.platformKey(platform.id);
      lock = pKey + ":lock";

      var rawValue = "";
      var fingerprint = "";
      var accountIdentity = "";
      var extraMeta = { cookieMap: null, thermoReply: null, quarkMobile: null, sfKind: "", oppoMeta: null, youthMeta: null };

      if (platform.id === "quark") {
        var qm = extractQuarkMobileParams(ctx.request.url || "", ctx.request.headers);
        if (qm) {
          extraMeta.quarkMobile = qm;
          var qParts = ["kps=" + qm.kps, "sign=" + qm.sign, "vcode=" + qm.vcode];
          if (qm.pr && /^[A-Za-z0-9_-]{1,32}$/.test(qm.pr)) qParts.push("pr=" + qm.pr);
          if (qm.fr && /^[A-Za-z0-9_-]{1,32}$/.test(qm.fr)) qParts.push("fr=" + qm.fr);
          rawValue = qParts.join("; ");
          fingerprint = sha256("kps=" + qm.kps + "\nsign=" + qm.sign + "\nvcode=" + qm.vcode);
        } else {
          var qRawCookie = header(ctx.request.headers, "cookie");
          if (!qRawCookie) return;
          var qMap = parseCookieMap(qRawCookie, ["__pus", "__puus"]);
          if (!qMap.__pus || !qMap.__puus) return;
          extraMeta.cookieMap = qMap;
          rawValue = formatCookie(qMap);
          fingerprint = sha256("__pus=" + qMap.__pus + "\n__puus=" + qMap.__puus);
        }
      } else if (platform.id === "thermo") {
        if (isResponseEvent) {
          var thermoResp;
          try { thermoResp = JSON.parse(ctx.response.body); } catch (_) { return; }
          if (!validThermoMember(ctx.response.status, thermoResp)) return;
          extraMeta.thermoReply = thermoResp;
        }
        rawValue = bearer(header(ctx.request.headers, "authorization"));
        if (!rawValue) return;
        fingerprint = sha256(rawValue);
      } else if (platform.id === "alipan") {
        if (!isResponseEvent || Number(ctx.response.status) !== 200) return;
        var aliResp;
        try { aliResp = JSON.parse(ctx.response.body); } catch (_) { return; }
        if (!aliResp || typeof aliResp.refresh_token !== "string" || typeof aliResp.access_token !== "string") return;
        rawValue = aliResp.refresh_token.trim();
        if (!rawValue || rawValue.length < 16 || /[\s\r\n\x00]/.test(rawValue)) return;
        accountIdentity = aliResp.user_id ? "uid:" + String(aliResp.user_id) : rawValue;
        fingerprint = sha256(rawValue);
      } else if (platform.id === "oppo") {
        var om = extractOppoCredential(ctx.request.url || "", ctx.request.headers);
        if (!om) return;
        extraMeta.oppoMeta = om;
        rawValue = om.value;
        accountIdentity = om.openid ? ("wx:" + om.openid) : (om.newOppoSid || om.tokenSid);
        fingerprint = sha256((om.newOppoSid || om.tokenSid) + "\n" + om.openid + "\n" + om.activityId);
      } else if (platform.id === "youth") {
        var ym = extractYouthHeader(ctx.request.url || "", ctx.request.headers, ctx.request.body || "");
        if (!ym) return;
        extraMeta.youthMeta = ym;
        rawValue = ym.canonical;
        accountIdentity = "uid:" + ym.uid;
        fingerprint = sha256(ym.canonical);
      } else if (platform.id === "youth_read") {
        var yrUrl = String(ctx.request.url || "");
        var yrBody = "";
        if (/article\/info(?:\/get)?(?:\.json)?\?/i.test(yrUrl)) {
          var qPos = yrUrl.indexOf("?");
          if (qPos >= 0) yrBody = yrUrl.slice(qPos + 1).split("#", 1)[0].trim();
        } else {
          yrBody = String(ctx.request.body || "").trim();
        }
        if (!yrBody || yrBody.length < 8 || yrBody.length > 4096 || /[\s\r\n\x00]|&&/.test(yrBody)) return;
        rawValue = yrBody;
        accountIdentity = "youth_read";
        fingerprint = sha256("yr:" + yrBody);
      } else if (platform.id === "youth_time") {
        var ytBody = String(ctx.request.body || "").trim();
        if (!ytBody || ytBody.length < 8 || ytBody.length > 4096 || /[\r\n\x00]|&&/.test(ytBody)) return;
        rawValue = ytBody;
        accountIdentity = "youth_time";
        fingerprint = sha256("yt:" + ytBody);
      } else if (platform.id === "youth_egg") {
        var yeBody = String(ctx.request.body || "").trim();
        if (!yeBody || yeBody.length < 8 || yeBody.length > 4096 || /[\s\r\n\x00]|&&/.test(yeBody)) return;
        rawValue = yeBody;
        accountIdentity = "youth_egg";
        fingerprint = sha256("ye:" + yeBody);
      } else if (platform.id === "skland") {
        if (!isResponseEvent || Number(ctx.response.status) !== 200) return;
        var skResp;
        try { skResp = JSON.parse(ctx.response.body); } catch (_) { return; }
        if (!skResp || skResp.code !== 0 || !skResp.data || typeof skResp.data.content !== "string") return;
        rawValue = skResp.data.content.trim();
        if (!rawValue || rawValue.length < 12 || /[\s\r\n\x00]/.test(rawValue)) return;
        fingerprint = sha256(rawValue);
      } else if (platform.id === "sf") {
        if (!isResponseEvent) {
          var sfUrl = String(ctx.request.url || "").trim();
          if (!sfUrl || sfUrl.length > 16384 || /[\r\n\x00]|&&/.test(sfUrl)) return;
          rawValue = sfUrl;
          extraMeta.sfKind = "url";
          accountIdentity = "sfurl:" + sha256(sfUrl).slice(0, 12);
          fingerprint = sha256("sfurl=" + sfUrl);
        } else {
          if (Number(ctx.response.status) !== 200) return;
          var sfResp;
          try { sfResp = JSON.parse(ctx.response.body); } catch (_) { return; }
          if (!sfResp || sfResp.success !== true) return;
          var sfRawCookie = header(ctx.request.headers, "cookie");
          if (!sfRawCookie) return;
          var sfMap = parseCookieMap(sfRawCookie, ["sessionId"]);
          if (!sfMap.sessionId) return;
          rawValue = formatCookie(sfMap);
          extraMeta.sfKind = "cookie";
          accountIdentity = sfMap.sessionId;
          fingerprint = sha256("sessionId=" + sfMap.sessionId);
        }
      } else {
        var rawCookie = header(ctx.request.headers, "cookie");
        if (!rawCookie) return;
        var reqKeys = {
          quark: ["__pus", "__puus"],
          jd: ["pt_key", "pt_pin"],
          cloud189: ["COOKIE_LOGIN_USER"],
          netease: ["MUSIC_U"],
          bilibili: ["SESSDATA", "bili_jct"],
          tieba: ["BDUSS"],
          v2ex: ["A2"]
        }[platform.id];
        var map = parseCookieMap(rawCookie, reqKeys);
        for (var rIdx = 0; rIdx < reqKeys.length; rIdx++) {
          if (!map[reqKeys[rIdx]]) return;
        }
        extraMeta.cookieMap = map;
        if (platform.id === "jd") {
          rawValue = "pt_key=" + map.pt_key + "; pt_pin=" + map.pt_pin + ";";
        } else if (platform.id === "netease") {
          rawValue = map.__csrf ? ("MUSIC_U=" + map.MUSIC_U + "; __csrf=" + map.__csrf) : ("MUSIC_U=" + map.MUSIC_U);
        } else {
          rawValue = formatCookie(map);
        }
        fingerprint = sha256(reqKeys.map(function (k) { return k + "=" + map[k]; }).join("\n"));
      }

      var now = ctx.now();
      var state = read(pKey);
      if (platform.id === "sf" && extraMeta.sfKind === "cookie" && state.kind === "url") return;
      if (state.fingerprint === fingerprint && now - state.syncedAt < DEDUPE_TTL_MS) return;
      var effectiveCooldown = (platform.id === "youth_read" || platform.id === "youth_egg") ? Math.min(cfg.cooldown, 3000) : cfg.cooldown;
      if (!(platform.id === "sf" && extraMeta.sfKind === "url" && state.kind !== "url")) {
        if (state.attemptAt && now - state.attemptAt < effectiveCooldown) return;
      }
      if (read(lock).until > now) return;

      lease = String(now) + ":" + Math.random().toString(36).slice(2);
      write(lock, { owner: lease, until: now + 15000 });
      write(pKey, Object.assign({}, state, { attemptAt: now }));

      function alive() {
        if (!ctx.active() || read(lock).owner !== lease) fail("同步已超时或被另一请求接管");
      }

      if (platform.id === "quark") {
        var qValidateUrl = platform.validateUrl;
        var qHeaders = { Accept: "application/json", Referer: "https://pan.quark.cn/", "User-Agent": UA_DESKTOP };
        if (extraMeta.quarkMobile) {
          var mPr = extraMeta.quarkMobile.pr || "UCBrowser";
          var mFr = extraMeta.quarkMobile.fr || "android";
          qValidateUrl = "https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=" +
            encodeURIComponent(mPr) + "&fr=" + encodeURIComponent(mFr) + "&uc_param_str=&kps=" +
            encodeURIComponent(extraMeta.quarkMobile.kps) + "&sign=" +
            encodeURIComponent(extraMeta.quarkMobile.sign) + "&vcode=" +
            encodeURIComponent(extraMeta.quarkMobile.vcode);
        } else {
          qHeaders.Cookie = rawValue;
        }
        var qRes = await requestJson("夸克", "get", qValidateUrl, qHeaders, undefined, alive);
        var g = qRes.data;
        if (!g || g.code !== 0 || (g.status !== undefined && g.status !== 200) || !g.data) {
          var qDiag = "code=" + String(g && g.code !== undefined ? g.code : "?") +
            ", status=" + String(g && g.status !== undefined ? g.status : "?");
          fail("夸克凭据验证失败（" + qDiag + "），请重新获取");
        }
        if (!g.data.cap_sign || typeof g.data.cap_sign.sign_daily !== "boolean") {
          if (!extraMeta.quarkMobile) {
            fail("夸克网页版未返回签到字段（cap_sign=false）；请打开「夸克 App → 网盘 → 领空间/签到」自动抓取新版 kps/sign/vcode 凭据");
          }
          fail("夸克移动端凭据验证失败（cap_sign=false），请在夸克 App 签到页重试");
        }
        if (extraMeta.cookieMap && applySetCookies(extraMeta.cookieMap, qRes.headers, ["__pus", "__puus"])) {
          rawValue = formatCookie(extraMeta.cookieMap);
          fingerprint = sha256("__pus=" + extraMeta.cookieMap.__pus + "\n__puus=" + extraMeta.cookieMap.__puus);
        }
        accountIdentity = (g.data.uid || g.data.user_id)
          ? String(g.data.uid || g.data.user_id)
          : (extraMeta.quarkMobile ? extraMeta.quarkMobile.kps : extraMeta.cookieMap.__pus);
      } else if (platform.id === "thermo") {
        if (!extraMeta.thermoReply) {
          var tRes = await requestJson("赛默飞", "get", platform.validateUrl, {
            Authorization: rawValue, "App-Version": "2.0.53", "Api-Version": "1.0.0", "Call-Source": "wx-mini-program",
            Accept: "application/json", Referer: "https://servicewechat.com/wxb4c9df0572de2f09/57/page-frame.html", "User-Agent": UA_WX
          }, undefined, alive);
          if (!validThermoMember(tRes.status, tRes.data)) fail("赛默飞登录态验证失败，请重新登录小程序");
          extraMeta.thermoReply = tRes.data;
        }
        accountIdentity = extractThermoIdentity(extraMeta.thermoReply, rawValue);
      } else if (platform.id === "jd") {
        var jdOk = false;
        try {
          var jRes = await requestJson("京东", "get", platform.validateUrl, {
            Cookie: rawValue, Accept: "application/json", Referer: "https://home.m.jd.com/", "User-Agent": UA_MOBILE
          }, undefined, alive);
          jdOk = Boolean(jRes.data && String(jRes.data.retcode) === "0");
        } catch (_) {}
        if (!jdOk && platform.fallbackValidateUrl) {
          var jFb = await requestJson("京东", "get", platform.fallbackValidateUrl, {
            Cookie: rawValue, Accept: "application/json", Referer: "https://wqs.jd.com/", "User-Agent": UA_MOBILE
          }, undefined, alive);
          jdOk = Boolean(jFb.data && String(jFb.data.retcode) === "0");
        }
        if (!jdOk) {
          fail("京东凭据验证失败，请重新登录 m.jd.com");
        }
        accountIdentity = "pin:" + extraMeta.cookieMap.pt_pin;
      } else if (platform.id === "cloud189") {
        var cRes = await requestJson("天翼云盘", "get", platform.validateUrl + "?noCache=" + now, {
          Cookie: rawValue, Accept: "application/json;charset=UTF-8", Referer: "https://cloud.189.cn/", "User-Agent": UA_MOBILE
        }, undefined, alive);
        if (!cRes.data || typeof cRes.data.sessionKey !== "string" || !cRes.data.sessionKey.trim()) {
          fail("天翼云盘登录态验证失败，请重新登录网页版");
        }
        accountIdentity = cRes.data.loginName ? "user:" + String(cRes.data.loginName) : extraMeta.cookieMap.COOKIE_LOGIN_USER;
      } else if (platform.id === "netease") {
        var neRes = await requestJson("网易云音乐", "post", platform.validateUrl, {
          Cookie: rawValue, Accept: "application/json", Referer: "https://music.163.com/", "User-Agent": UA_DESKTOP
        }, "", alive);
        if (!neRes.data || neRes.data.code !== 200 || !neRes.data.account || !neRes.data.profile) {
          fail("网易云音乐登录态验证失败，请重新登录网页版");
        }
        accountIdentity = neRes.data.account.id ? "uid:" + String(neRes.data.account.id) : extraMeta.cookieMap.MUSIC_U;
      } else if (platform.id === "sf" && extraMeta.sfKind === "url") {
        var sfCheck = await requestRaw("顺丰速运", "get", rawValue, {
          Accept: "text/html,application/json", "User-Agent": UA_WX
        }, undefined, alive, true);
        var sfSetCookie = String(header(sfCheck.headers, "set-cookie") || "");
        var sfLoc = String(header(sfCheck.headers, "location") || "");
        var sfSameHostRedirect = sfCheck.status >= 300 && sfCheck.status < 400 && /^https:\/\/mcs-mimp-web\.sf-express\.com\//i.test(sfLoc);
        if (sfCheck.status < 200 || sfCheck.status >= 400 || (!sfSetCookie && !sfSameHostRedirect)) {
          fail("顺丰长效链接校验失败，请重新在顺丰 App/小程序进入「我的 → 会员/积分」");
        }
      } else if (platform.id === "oppo") {
        if (extraMeta.oppoMeta && extraMeta.oppoMeta.activityId) {
          var oHeaders = {
            Accept: "application/json, text/plain, */*",
            Referer: "https://hd.opposhop.cn/bp/" + (extraMeta.oppoMeta.bp || "b371ce270f7509f0"),
            Origin: "https://hd.opposhop.cn",
            s_channel: extraMeta.oppoMeta.sChannel,
            "User-Agent": UA_WX
          };
          if (extraMeta.oppoMeta.newOppoSid) oHeaders.NEWOPPOSID = extraMeta.oppoMeta.newOppoSid;
          if (extraMeta.oppoMeta.openid) oHeaders.openid = extraMeta.oppoMeta.openid;
          if (extraMeta.oppoMeta.cookieHeader) oHeaders.Cookie = extraMeta.oppoMeta.cookieHeader;
          var oRes = await requestJson(
            "OPPO商城",
            "get",
            platform.validateUrl + "?activityId=" + encodeURIComponent(extraMeta.oppoMeta.activityId),
            oHeaders,
            undefined,
            alive
          );
          if (!oRes.data || (oRes.data.code !== 200 && oRes.data.code !== 0) || !oRes.data.data) {
            fail("OPPO 商城登录态验证失败（code=" + String(oRes.data && oRes.data.code !== undefined ? oRes.data.code : "?") + "），请重新打开小程序签到页");
          }
        }
      } else if (platform.id === "youth") {
        var youthOk = false;
        try {
          var yRes = await requestJson("中青看点", "post", platform.validateUrl + "?uid=" + encodeURIComponent(extraMeta.youthMeta.uid), {
            Accept: "*/*",
            Referer: "https://kd.youth.cn/h5/20190301taskcenter/ios/index.html?" + rawValue,
            "User-Agent": UA_MOBILE,
            "X-Requested-With": "XMLHttpRequest"
          }, undefined, alive);
          youthOk = Boolean(yRes.data && Number(yRes.data.status) === 1 && yRes.data.data && yRes.data.data.user);
        } catch (_) {}
        if (!youthOk) {
          var yFb = await requestJson("中青看点", "get", "https://kd.youth.cn/wap/user/balance?" + rawValue, {
            Accept: "*/*",
            Referer: "https://kd.youth.cn/html/income/index.html/?" + rawValue,
            "User-Agent": UA_MOBILE,
            "X-Requested-With": "XMLHttpRequest"
          }, undefined, alive);
          youthOk = Boolean(yFb.data && Number(yFb.data.status) === 0);
        }
        if (!youthOk) {
          fail("中青看点登录态验证失败，请在中青看点 App 点「我的 → 提现/收益明细」重新获取");
        }
      } else if (platform.id === "skland") {
        var sRes = await requestJson("森空岛", "post", platform.validateUrl, {
          "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA_MOBILE
        }, JSON.stringify({ appCode: "4ca99fa6b56cc2ba", token: rawValue, type: 0 }), alive);
        if (!sRes.data || sRes.data.status !== 0 || !sRes.data.data || !sRes.data.data.code) {
          fail("森空岛凭据验证失败，请重新登录");
        }
        accountIdentity = sRes.data.data.uid ? "uid:" + String(sRes.data.data.uid) : rawValue;
      } else if (platform.id === "bilibili") {
        var bRes = await requestJson("B站", "get", platform.validateUrl, {
          Cookie: rawValue, Accept: "application/json", Referer: "https://www.bilibili.com/", "User-Agent": UA_MOBILE
        }, undefined, alive);
        if (!bRes.data || bRes.data.code !== 0 || !bRes.data.data || bRes.data.data.isLogin !== true) {
          fail("B 站登录态验证失败，请重新登录网页版");
        }
        accountIdentity = bRes.data.data.mid ? "mid:" + String(bRes.data.data.mid) : (extraMeta.cookieMap.DedeUserID || extraMeta.cookieMap.SESSDATA);
      } else if (platform.id === "tieba") {
        var tbRes = await requestJson("贴吧", "get", platform.validateUrl, {
          Cookie: rawValue, Accept: "application/json", Referer: "https://tieba.baidu.com/", "User-Agent": UA_MOBILE
        }, undefined, alive);
        if (!tbRes.data || tbRes.data.is_login !== 1 || !tbRes.data.tbs) {
          fail("贴吧登录态验证失败，请重新登录");
        }
        accountIdentity = extraMeta.cookieMap.BDUSS;
      } else if (platform.id === "v2ex") {
        var vRes = await requestRaw("V2EX", "get", platform.validateUrl, {
          Cookie: rawValue, Accept: "text/html", Referer: "https://www.v2ex.com/", "User-Agent": UA_MOBILE
        }, undefined, alive, true);
        if (vRes.status !== 200 || !/每日登录奖励已领取|mission\/daily\/redeem\?once=/.test(vRes.body || "")) {
          fail("V2EX 登录态验证失败或触发安全验证");
        }
        accountIdentity = extraMeta.cookieMap.A2;
      }

      var targetEnvName = deterministicSlotEnv(platform, cfg, accountIdentity, ctx.read, ctx.write, ctx.deviceInfo);
      var upsertRes = await upsertArcadiaEnv(targetEnvName, platform.defaultEnv, rawValue, platform.id, alive, platform.preferBareEnv, platform.appendDelim);

      alive();
      if (!cfg.explicitEnvs[platform.id] && !cfg.deviceSuffix) {
        try { ctx.write(upsertRes.envName, pKey + ":bound-env"); } catch (_) {}
      }
      write(pKey, { fingerprint: fingerprint, syncedAt: ctx.now(), attemptAt: now, kind: extraMeta.sfKind || undefined });
      if (upsertRes.status !== "unchanged" || !state.syncedAt) {
        if (platform.id === "youth_read") {
          tell("中青阅读包已追加同步（共 " + (upsertRes.itemCount || 1) + " 个）到 " + upsertRes.envName);
        } else if (platform.id === "youth_egg") {
          tell("中青通用领奖包已追加同步（共 " + (upsertRes.itemCount || 1) + " 个）到 " + upsertRes.envName);
        } else {
          var verb = upsertRes.status === "updated" ? "已覆盖更新到 " : "已同步到 ";
          tell(platform.label + "凭据验证通过，" + verb + upsertRes.envName);
        }
      }
    } catch (error) {
      if (ctx.active()) {
        var message = error && error.publicMessage ? error.publicMessage : "同步失败，请检查网络、配置和本地存储";
        if (!isHttpEvent) {
          tell(message);
        } else {
          var noticeKey = cfg ? cfg.baseKey + ":notice" : CONFIG_NOTICE_KEY;
          if (!(read(noticeKey).at > ctx.now() - 60000)) {
            ctx.write(JSON.stringify({ at: ctx.now() }), noticeKey);
            tell(message);
          }
        }
      }
    } finally {
      if (lock && lease && read(lock).owner === lease) ctx.write(undefined, lock);
      ctx.done(isHttpEvent ? {} : (genericResult || {}));
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      run: run,
      config: config,
      bearer: bearer,
      validThermoMember: validThermoMember,
      validCronExpr: validCronExpr,
      detectPlatform: detectPlatform,
      selectEnv: selectEnv,
      findSameValueRow: findSameValueRow,
      extractThermoIdentity: extractThermoIdentity,
      deterministicSlotEnv: deterministicSlotEnv,
      extractCronList: extractCronList,
      normalizeDeviceSuffix: normalizeDeviceSuffix,
      PLATFORMS: PLATFORMS,
      OWNER: OWNER,
      DEVICE_ID_KEY: DEVICE_ID_KEY,
      LEGACY_SYNC_TASK_NAME: LEGACY_SYNC_TASK_NAME,
      CHECKIN_TASK_NAME: CHECKIN_TASK_NAME,
      YOUTH_TASK_NAME: YOUTH_TASK_NAME,
      YOUTH_READ_TASK_NAME: YOUTH_READ_TASK_NAME
    };
  }

  if (typeof $done === "function" && typeof $httpClient !== "undefined") {
    var isReq = typeof $request !== "undefined" && $request !== null;
    var isResp = typeof $response !== "undefined" && $response !== null;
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
      response: isResp ? $response : null,
      deviceInfo: typeof $loon === "string" ? $loon : "",
      scriptName: typeof $script !== "undefined" && $script && typeof $script.name === "string" ? $script.name : "",
      read: function (key) { return $persistentStore.read(key); },
      write: function (value, key) { return $persistentStore.write(value, key); },
      now: function () { return Date.now(); },
      active: function () { return !ended; },
      done: finish,
      notify: function (message) { $notification.post("Arcadia 凭据同步", "", message); },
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

/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const ROOT = "https://drive-m.quark.cn/1/clouddrive/capacity/growth/";
const QUERY = "?pr=ucpro&fr=pc&uc_param_str=";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MEMBER_TYPES = new Set(["NORMAL", "VIP", "SVIP", "SUPER_VIP", "88VIP"]);
const QUARK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const QUARK_MOBILE_HOSTS = new Set(["drive-m.quark.cn", "drive-pc.quark.cn", "drive-h.quark.cn"]);

function credential(raw, envName = "QUARK_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  if (/^https:\/\//i.test(trimmed)) {
    let parsedUrl;
    try { parsedUrl = new URL(trimmed); } catch (_) { throw new Error(`${envName} 链接格式不正确`); }
    if (!QUARK_MOBILE_HOSTS.has(parsedUrl.hostname)) {
      throw new Error(`${envName} 必须是夸克官方网盘链接`);
    }
    const kps = (parsedUrl.searchParams.get("kps") || "").trim();
    const sign = (parsedUrl.searchParams.get("sign") || "").trim();
    const vcode = (parsedUrl.searchParams.get("vcode") || "").trim();
    if (!kps || !sign || !vcode) {
      throw new Error("夸克链接缺少 kps、sign 或 vcode 参数，请在夸克 App 签到页重新抓取");
    }
    const fields = new Map([["kps", kps], ["sign", sign], ["vcode", vcode]]);
    const pr = (parsedUrl.searchParams.get("pr") || "").trim();
    const fr = (parsedUrl.searchParams.get("fr") || "").trim();
    if (pr && /^[A-Za-z0-9_-]{1,32}$/.test(pr)) fields.set("pr", pr);
    if (fr && /^[A-Za-z0-9_-]{1,32}$/.test(fr)) fields.set("fr", fr);
    return fields;
  }

  const fields = new Map();
  for (const part of trimmed.split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new Error("Cookie 字段不合法或重复");
    }
    if (fields.has(name)) {
      if (name === "__pus" || name === "__puus" || name === "kps" || name === "sign" || name === "vcode") {
        throw new Error("Cookie 字段不合法或重复");
      }
      continue;
    }
    fields.set(name, value);
  }
  if (fields.get("kps") && fields.get("sign") && fields.get("vcode")) {
    return fields;
  }
  if (!fields.get("__pus") || !fields.get("__puus")) {
    throw new Error("缺少网页版 __pus/__puus 或移动端 kps/sign/vcode，请在手机重新采集");
  }
  return fields;
}

function extractSummary(data, isMobile = false) {
  if (!data || !data.cap_sign || typeof data.cap_sign.sign_daily !== "boolean") {
    throw new Error(
      isMobile
        ? "夸克签到状态结构已变更，停止执行"
        : "夸克网页版接口未返回签到字段（cap_sign）；请打开夸克 App 网盘签到页抓取新版 kps/sign/vcode 凭据"
    );
  }
  const capSign = data.cap_sign;
  const memberRaw = typeof data.member_type === "string" ? data.member_type.trim().toUpperCase() : "";
  return {
    signed: capSign.sign_daily,
    signProgress: Number.isInteger(capSign.sign_progress) && capSign.sign_progress >= 0 ? capSign.sign_progress : null,
    signTarget: Number.isInteger(capSign.sign_target) && capSign.sign_target > 0 ? capSign.sign_target : null,
    todayRewardBytes: Number.isFinite(capSign.sign_daily_reward) && capSign.sign_daily_reward >= 0 ? capSign.sign_daily_reward : null,
    totalCapacityBytes: Number.isFinite(data.total_capacity) && data.total_capacity >= 0 ? data.total_capacity : null,
    usedCapacityBytes: Number.isFinite(data.use_capacity) && data.use_capacity >= 0 ? data.use_capacity : null,
    memberType: MEMBER_TYPES.has(memberRaw) ? memberRaw : null
  };
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  const TiB = 1099511627776;
  const GiB = 1073741824;
  const MiB = 1048576;
  if (bytes >= TiB) return (bytes / TiB).toFixed(2) + " TiB";
  if (bytes >= GiB) return (bytes / GiB).toFixed(2) + " GiB";
  return (bytes / MiB).toFixed(2) + " MiB";
}

function formatSummaryLine(result) {
  const parts = [];
  if (result.state === "checked") {
    parts.push("夸克凭据有效；今日" + (result.signed ? "已签到" : "未签到") + "（仅检查）");
  } else if (result.state === "already-signed") {
    parts.push("夸克今日已签到，未重复提交");
  } else {
    parts.push("夸克签到成功，已查询确认");
  }
  const reward = result.state === "checked" ? (result.signed ? result.todayRewardBytes : null) : result.rewardBytes;
  if (reward !== null && reward !== undefined && Number.isFinite(reward)) {
    parts.push("容量奖励 " + (reward / 1048576).toFixed(2) + " MiB");
  }
  if (result.signProgress !== null && result.signTarget !== null) {
    parts.push("周期进度 " + result.signProgress + "/" + result.signTarget);
  }
  if (result.usedCapacityBytes !== null && result.totalCapacityBytes !== null) {
    parts.push("容量 " + formatSize(result.usedCapacityBytes) + " / " + formatSize(result.totalCapacityBytes));
  }
  if (result.memberType) {
    parts.push("等级 " + result.memberType);
  }
  return parts.join("；");
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.QUARK_ENV_NAME === "string" && env.QUARK_ENV_NAME.trim())
    ? env.QUARK_ENV_NAME.trim()
    : "QUARK_COOKIE";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
    } else {
      throw new Error("未知参数：" + arg);
    }
  }

  if (!ENV_NAME_RE.test(envName)) {
    throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  }

  return { checkOnly, json, help, envName };
}

async function checkin({ cookie, checkOnly = false, fetchImpl = globalThis.fetch, timeoutMs = 15000, envName = "QUARK_COOKIE" }) {
  const fields = credential(cookie, envName);
  const isMobile = Boolean(fields.get("kps") && fields.get("sign") && fields.get("vcode"));
  let cookieRotated = false;

  function buildQuery() {
    if (!isMobile) return QUERY;
    const pr = fields.get("pr") || "UCBrowser";
    const fr = fields.get("fr") || "android";
    return `?pr=${encodeURIComponent(pr)}&fr=${encodeURIComponent(fr)}&uc_param_str=&kps=${encodeURIComponent(fields.get("kps"))}&sign=${encodeURIComponent(fields.get("sign"))}&vcode=${encodeURIComponent(fields.get("vcode"))}`;
  }

  async function call(path, body) {
    let response;
    try {
      const headers = {
        Accept: "application/json",
        Referer: "https://pan.quark.cn/",
        Origin: "https://pan.quark.cn",
        "User-Agent": QUARK_UA
      };
      if (!isMobile) {
        headers.Cookie = Array.from(fields, ([key, value]) => key + "=" + value).join("; ");
      }
      if (body) headers["Content-Type"] = "application/json";
      response = await fetchImpl(ROOT + path + buildQuery(), {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("夸克请求超时，请检查网络连接");
      }
      throw new Error("夸克请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) {
        throw new Error("夸克鉴权失败（HTTP " + status + "）：凭据可能已过期，请在手机重新采集");
      }
      if (status === 429) {
        throw new Error("夸克请求过于频繁（HTTP 429），请稍后再试");
      }
      throw new Error("夸克请求失败：HTTP " + status);
    }

    // Accept cookie rotation only from the fixed HTTPS Quark endpoint, only known cookie names.
    if (!isMobile) {
      const setCookies = typeof response.headers?.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : (response.headers?.get("set-cookie") || "").split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/);
      for (const line of setCookies) {
        const pair = String(line).split(";", 1)[0];
        const at = pair.indexOf("=");
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1).trim();
        if (at > 0 && (fields.has(name) || name === "__pus" || name === "__puus") && value && !/[\r\n\x00]/.test(value)) {
          if (fields.get(name) !== value) {
            fields.set(name, value);
            cookieRotated = true;
          }
        }
      }
    }

    let result;
    try { result = await response.json(); } catch (_) { throw new Error("夸克响应不是 JSON"); }
    if (!result || (result.status !== undefined && result.status !== 200) || result.code !== 0 || !result.data || typeof result.data !== "object") {
      const codeInfo = Number.isFinite(result?.code) ? `（code=${result.code}）` : "";
      throw new Error(`夸克业务响应失败${codeInfo}：凭据可能已过期或签到接口已变更，请重新采集后检查`);
    }
    return result.data;
  }

  const before = await call("info");
  const beforeSummary = extractSummary(before, isMobile);
  if (checkOnly) {
    return { state: "checked", ...beforeSummary, cookieRotated };
  }
  if (beforeSummary.signed) {
    return { state: "already-signed", rewardBytes: beforeSummary.todayRewardBytes, ...beforeSummary, cookieRotated };
  }

  const signResult = await call("sign", { sign_cyclic: true });
  const after = await call("info");
  const afterSummary = extractSummary(after, isMobile);
  if (!afterSummary.signed) {
    throw new Error("签到提交后未确认已签到；请查看夸克页面，不自动重复提交");
  }
  const rewardBytes = Number.isFinite(signResult.sign_daily_reward)
    ? signResult.sign_daily_reward
    : afterSummary.todayRewardBytes;
  return { state: "signed", rewardBytes, ...afterSummary, cookieRotated };
}

const USAGE = "用法：node quark-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, credential, parseCliArgs, formatSummaryLine, formatSize };

if (require.main === module) {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error.message + "\n" + USAGE);
    process.exitCode = 1;
  }
  if (options) {
    if (options.help) {
      console.log(USAGE);
    } else {
      checkin({
        cookie: process.env[options.envName],
        checkOnly: options.checkOnly,
        envName: options.envName
      }).then(result => {
        if (options.json) {
          console.log(JSON.stringify({ envName: options.envName, ...result }));
        } else {
          console.log(formatSummaryLine(result));
        }
      }).catch(error => {
        if (options.json) {
          console.error(JSON.stringify({ error: error.message, envName: options.envName }));
        } else {
          console.error(error.message);
        }
        process.exitCode = 1;
      });
    }
  }
}

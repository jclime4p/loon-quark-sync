/* Run on Arcadia with Node.js >= 18. No npm dependencies (pure built-in node:crypto weapi). */
"use strict";
const crypto = require("node:crypto");

const ACCOUNT_URL = "https://music.163.com/weapi/nuser/account/get";
const SIGNIN_URL = "https://music.163.com/weapi/point/dailyTask";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const PRESET_KEY = Buffer.from("0CoJUm6Qyw8W8jud", "utf8");
const AES_IV = Buffer.from("0102030405060708", "utf8");
const RSA_EXP = BigInt("0x010001");
const RSA_MOD = BigInt(
  "0x00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725" +
  "152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312" +
  "ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424" +
  "d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7"
);
const BASE62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function modPow(base, exp, mod) {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function aesCbcBase64(text, keyBuf) {
  const cipher = crypto.createCipheriv("aes-128-cbc", keyBuf, AES_IV);
  return Buffer.concat([cipher.update(Buffer.from(text, "utf8")), cipher.final()]).toString("base64");
}

function weapiEncrypt(obj, fixedSecretKey) {
  const text = JSON.stringify(obj);
  let secretKey = fixedSecretKey;
  if (!secretKey) {
    const bytes = crypto.randomBytes(16);
    secretKey = Array.from(bytes, b => BASE62[b % 62]).join("");
  }
  const first = aesCbcBase64(text, PRESET_KEY);
  const params = aesCbcBase64(first, Buffer.from(secretKey, "utf8"));
  const reversedHex = Buffer.from(secretKey.split("").reverse().join(""), "utf8").toString("hex");
  const encSecKey = modPow(BigInt("0x" + reversedHex), RSA_EXP, RSA_MOD).toString(16).padStart(256, "0");
  return { params, encSecKey };
}

function credential(raw, envName = "NETEASE_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  if (!trimmed.includes("=") && !trimmed.includes(";")) {
    if (/\s/.test(trimmed) || trimmed.length < 16) {
      throw new Error(`${envName} 格式不正确，请填写包含 MUSIC_U 的 Cookie`);
    }
    return { cookieHeader: "MUSIC_U=" + trimmed, csrfToken: "" };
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
      if (name === "MUSIC_U") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("MUSIC_U")) {
    throw new Error("缺少网易云音乐 MUSIC_U，请重新登录网页版采集");
  }
  return {
    cookieHeader: Array.from(fields, ([key, value]) => key + "=" + value).join("; "),
    csrfToken: fields.get("__csrf") || ""
  };
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.NETEASE_ENV_NAME === "string" && env.NETEASE_ENV_NAME.trim())
    ? env.NETEASE_ENV_NAME.trim()
    : "NETEASE_COOKIE";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  return { checkOnly, json, help, envName };
}

async function checkin({ cookie, checkOnly = false, fetchImpl = globalThis.fetch, timeoutMs = 15000, envName = "NETEASE_COOKIE" }) {
  const { cookieHeader, csrfToken } = credential(cookie, envName);

  async function callWeapi(url, payload) {
    const encrypted = weapiEncrypt({ ...payload, csrf_token: csrfToken });
    const body = new URLSearchParams(encrypted).toString();
    let response;
    try {
      response = await fetchImpl(url + (csrfToken ? `?csrf_token=${encodeURIComponent(csrfToken)}` : ""), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          Referer: "https://music.163.com/",
          Origin: "https://music.163.com",
          "User-Agent": UA
        },
        body
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("网易云音乐请求超时，请检查网络连接");
      }
      throw new Error("网易云音乐请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) throw new Error(`网易云音乐鉴权失败（HTTP ${status}）`);
      if (status === 429) throw new Error("网易云音乐请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("网易云音乐请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("网易云音乐响应不是 JSON"); }
    return data;
  }

  const acc = await callWeapi(ACCOUNT_URL, {});
  if (!acc || acc.code !== 200 || !acc.account || !acc.profile) {
    throw new Error("网易云音乐登录态已失效，请重新获取 MUSIC_U");
  }
  const vipType = Number.isInteger(acc.account.vipType) ? acc.account.vipType : 0;

  if (checkOnly) {
    return { state: "checked", vipType, mobile: null, web: null, pointsGained: 0 };
  }

  let pointsGained = 0;
  async function signType(type) {
    const res = await callWeapi(SIGNIN_URL, { type });
    if (res && res.code === 200) {
      const pt = Number.isFinite(res.point) ? res.point : 0;
      pointsGained += pt;
      return { state: "signed", point: pt };
    }
    if (res && res.code === -2) {
      return { state: "already-signed", point: 0 };
    }
    if (res && res.code === 301) {
      throw new Error("网易云音乐需要重新登录（code=301）");
    }
    const codeInfo = Number.isFinite(res?.code) ? `（code=${res.code}）` : "";
    throw new Error(`网易云音乐签到失败${codeInfo}`);
  }

  const mobile = await signType(0);
  const web = await signType(1);
  const overall = (mobile.state === "signed" || web.state === "signed") ? "signed" : "already-signed";
  return { state: overall, vipType, mobile, web, pointsGained };
}

function formatSummaryLine(result) {
  const vip = result.vipType > 0 ? "（VIP）" : "";
  if (result.state === "checked") {
    return `网易云音乐凭据有效${vip}（仅检查，未触发签到）`;
  }
  const mText = result.mobile?.state === "signed" ? `成功(+${result.mobile.point})` : "已签";
  const wText = result.web?.state === "signed" ? `成功(+${result.web.point})` : "已签";
  if (result.state === "already-signed") {
    return `网易云音乐今日已签到${vip}；移动端：${mText}；网页端：${wText}`;
  }
  return `网易云音乐签到成功${vip}，共 +${result.pointsGained} 积分；移动端：${mText}；网页端：${wText}`;
}

const USAGE = "用法：node scripts/netease-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, credential, weapiEncrypt, parseCliArgs, formatSummaryLine };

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
        if (options.json) console.log(JSON.stringify({ envName: options.envName, ...result }));
        else console.log(formatSummaryLine(result));
      }).catch(error => {
        if (options.json) console.error(JSON.stringify({ error: error.message, envName: options.envName }));
        else console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}

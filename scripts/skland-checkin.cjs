/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const crypto = require("node:crypto");

const GRANT_URL = "https://as.hypergryph.com/user/oauth2/v2/grant";
const CRED_URL = "https://zonai.skland.com/api/v1/user/auth/generate_cred_by_code";
const BINDING_PATH = "/api/v1/game/player/binding";
const ATTENDANCE_PATH = "/api/v1/game/attendance";
const SKLAND_HOST = "https://zonai.skland.com";
const APP_CODE = "4ca99fa6b56cc2ba";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Skland/1.21.0 (com.hypergryph.skland; build:102100065; iOS 17.0.0; ) Alamofire/5.7.1";

function validateToken(raw, envName = "SKLAND_TOKEN") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const token = raw.trim();
  if (/\s/.test(token) || token.length < 12) {
    throw new Error(`${envName} 格式不正确，请填写鹰角通行证 token`);
  }
  return token;
}

function signSklandRequest({ path, queryOrBody = "", signToken, timestamp, did = "" }) {
  const ts = String(timestamp);
  const headerCA = JSON.stringify({
    platform: "3",
    timestamp: ts,
    dId: did,
    vName: "1.0.0"
  });
  const payload = path + queryOrBody + ts + headerCA;
  const hmacHex = crypto.createHmac("sha256", signToken).update(payload).digest("hex");
  const sign = crypto.createHash("md5").update(hmacHex).digest("hex");
  return {
    platform: "3",
    timestamp: ts,
    dId: did,
    vName: "1.0.0",
    sign
  };
}

function maskUid(uid) {
  const s = String(uid || "");
  if (s.length <= 4) return "***";
  return "***" + s.slice(-4);
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let envName = (env && typeof env.SKLAND_ENV_NAME === "string" && env.SKLAND_ENV_NAME.trim())
    ? env.SKLAND_ENV_NAME.trim()
    : "SKLAND_TOKEN";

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

async function checkin({
  token,
  checkOnly = false,
  fetchImpl = globalThis.fetch,
  nowSec = () => Math.floor(Date.now() / 1000) - 2,
  timeoutMs = 15000,
  envName = "SKLAND_TOKEN"
}) {
  const accountToken = validateToken(token, envName);

  async function callJson(url, { method = "GET", headers = {}, body } = {}) {
    let response;
    try {
      const reqHeaders = {
        Accept: "application/json",
        "User-Agent": UA,
        ...headers
      };
      if (body !== undefined) reqHeaders["Content-Type"] = "application/json; charset=utf-8";
      response = await fetchImpl(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: reqHeaders,
        ...(body !== undefined ? { body } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("森空岛请求超时，请检查网络连接");
      }
      throw new Error("森空岛请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) {
        throw new Error(`森空岛鉴权失败（HTTP ${status}），请重新获取 ${envName}`);
      }
      if (status === 429) throw new Error("森空岛请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("森空岛请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("森空岛响应不是 JSON"); }
    return data;
  }

  const grantRes = await callJson(GRANT_URL, {
    method: "POST",
    body: JSON.stringify({ appCode: APP_CODE, token: accountToken, type: 0 })
  });
  if (!grantRes || grantRes.status !== 0 || !grantRes.data || typeof grantRes.data.code !== "string" || !grantRes.data.code) {
    const codeInfo = Number.isFinite(grantRes?.status) ? `（status=${grantRes.status}）` : "";
    throw new Error(`鹰角通行证授权失败${codeInfo}，请重新获取 ${envName}`);
  }

  const credRes = await callJson(CRED_URL, {
    method: "POST",
    body: JSON.stringify({ kind: 1, code: grantRes.data.code })
  });
  if (!credRes || credRes.code !== 0 || !credRes.data || typeof credRes.data.cred !== "string" || typeof credRes.data.token !== "string") {
    throw new Error("森空岛换取 cred 失败，请检查账号状态");
  }
  const cred = credRes.data.cred;
  const signToken = credRes.data.token;

  async function callSigned(method, path, { query = "", bodyObj } = {}) {
    const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined;
    const signHeaders = signSklandRequest({
      path,
      queryOrBody: method === "GET" ? query : (bodyStr || ""),
      signToken,
      timestamp: nowSec()
    });
    const url = SKLAND_HOST + path + (query ? "?" + query : "");
    return callJson(url, {
      method,
      headers: { cred, ...signHeaders },
      body: bodyStr
    });
  }

  const bindingRes = await callSigned("GET", BINDING_PATH);
  if (!bindingRes || bindingRes.code !== 0 || !bindingRes.data || !Array.isArray(bindingRes.data.list)) {
    throw new Error("森空岛获取绑定角色失败");
  }

  const roles = [];
  for (const app of bindingRes.data.list) {
    if (!app || app.appCode !== "arknights" || !Array.isArray(app.bindingList)) continue;
    for (const item of app.bindingList) {
      if (item && item.uid && item.channelMasterId) {
        roles.push({
          uid: String(item.uid),
          gameId: String(item.channelMasterId),
          maskedUid: maskUid(item.uid)
        });
      }
    }
  }
  if (!roles.length) {
    throw new Error("森空岛未发现已绑定的明日方舟角色");
  }

  const results = [];
  for (const role of roles) {
    const query = `gameId=${encodeURIComponent(role.gameId)}&uid=${encodeURIComponent(role.uid)}`;
    const statusRes = await callSigned("GET", ATTENDANCE_PATH, { query });
    if (!statusRes || statusRes.code !== 0 || !statusRes.data || !Array.isArray(statusRes.data.calendar)) {
      throw new Error(`森空岛查询角色 ${role.maskedUid} 签到状态失败`);
    }
    const calendar = statusRes.data.calendar;
    const hasPendingToday = calendar.some(day => day && day.available === true && day.done === false);
    const alreadySigned = !hasPendingToday;

    if (checkOnly) {
      results.push({ uid: role.maskedUid, state: "checked", signed: alreadySigned, awardsCount: 0 });
      continue;
    }
    if (alreadySigned) {
      results.push({ uid: role.maskedUid, state: "already-signed", signed: true, awardsCount: 0 });
      continue;
    }

    const signRes = await callSigned("POST", ATTENDANCE_PATH, {
      bodyObj: { gameId: role.gameId, uid: role.uid }
    });
    if (!signRes || (signRes.code !== 0 && signRes.code !== 10001)) {
      const codeInfo = Number.isFinite(signRes?.code) ? `（code=${signRes.code}）` : "";
      throw new Error(`森空岛角色 ${role.maskedUid} 签到失败${codeInfo}`);
    }
    const awardsCount = Array.isArray(signRes.data?.awards) ? signRes.data.awards.length : 0;
    results.push({
      uid: role.maskedUid,
      state: signRes.code === 10001 ? "already-signed" : "signed",
      signed: true,
      awardsCount
    });
  }

  const overallState = checkOnly
    ? "checked"
    : (results.some(r => r.state === "signed") ? "signed" : "already-signed");

  return { state: overallState, roles: results };
}

function formatSummaryLine(result) {
  const details = result.roles.map(role => {
    if (role.state === "checked") return `${role.uid}(${role.signed ? "已签" : "未签"})`;
    if (role.state === "already-signed") return `${role.uid}(今日已签)`;
    return `${role.uid}(签到成功${role.awardsCount ? `，奖励 ${role.awardsCount} 项` : ""})`;
  });
  if (result.state === "checked") {
    return `森空岛凭据有效（仅检查）；明日方舟角色：${details.join("、")}`;
  }
  return `森空岛签到完成；明日方舟角色：${details.join("、")}`;
}

const USAGE = "用法：node scripts/skland-checkin.cjs [--check] [--env 变量名] [--json]";

module.exports = { checkin, validateToken, signSklandRequest, parseCliArgs, formatSummaryLine };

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
        token: process.env[options.envName],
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

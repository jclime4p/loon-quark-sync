/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const TBS_URL = "https://tieba.baidu.com/dc/common/tbs";
const LIKE_URL = "https://tieba.baidu.com/mo/q/newmoindex";
const SIGN_URL = "https://tieba.baidu.com/sign/add";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function credential(raw, envName = "TIEBA_COOKIE") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  // Support either full Cookie string or bare BDUSS value.
  if (!trimmed.includes("=") && !trimmed.includes(";")) {
    if (/\s/.test(trimmed) || trimmed.length < 16) {
      throw new Error(`${envName} 格式不正确，请填写包含 BDUSS 的 Cookie`);
    }
    return "BDUSS=" + trimmed;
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
      if (name === "BDUSS") throw new Error("Cookie 字段不合法或重复");
      continue;
    }
    fields.set(name, value);
  }
  if (!fields.get("BDUSS")) {
    throw new Error("缺少贴吧 BDUSS，请重新获取网页 Cookie");
  }
  return Array.from(fields, ([key, value]) => key + "=" + value).join("; ");
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let maxForums = 50;
  let delayMs = 800;
  let envName = (env && typeof env.TIEBA_ENV_NAME === "string" && env.TIEBA_ENV_NAME.trim())
    ? env.TIEBA_ENV_NAME.trim()
    : "TIEBA_COOKIE";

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
    } else if (arg === "--max") {
      if (i + 1 >= argv.length) throw new Error("参数 --max 缺少数值");
      maxForums = Number(argv[++i]);
    } else if (arg.startsWith("--max=")) {
      maxForums = Number(arg.slice("--max=".length));
    } else if (arg === "--delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --delay-ms 缺少数值");
      delayMs = Number(argv[++i]);
    } else if (arg.startsWith("--delay-ms=")) {
      delayMs = Number(arg.slice("--delay-ms=".length));
    } else {
      throw new Error("未知参数：" + arg);
    }
  }
  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  if (!Number.isInteger(maxForums) || maxForums < 1 || maxForums > 200) {
    throw new Error("参数 --max 应为 1 至 200 的整数");
  }
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 10000) {
    throw new Error("参数 --delay-ms 应为 0 至 10000 的毫秒数");
  }
  return { checkOnly, json, help, maxForums, delayMs, envName };
}

function defaultSleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

async function checkin({
  cookie,
  checkOnly = false,
  maxForums = 50,
  delayMs = 800,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  timeoutMs = 15000,
  envName = "TIEBA_COOKIE"
}) {
  const cookieHeader = credential(cookie, envName);

  async function callJson(url, { method = "GET", formBody } = {}) {
    let response;
    try {
      const headers = {
        Cookie: cookieHeader,
        Accept: "application/json, text/plain, */*",
        Referer: "https://tieba.baidu.com/",
        "User-Agent": UA
      };
      if (formBody !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
      response = await fetchImpl(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(formBody !== undefined ? { body: formBody } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error("贴吧请求超时，请检查网络连接");
      }
      throw new Error("贴吧请求失败：检查网络、TLS 或接口是否重定向");
    }

    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) throw new Error(`贴吧鉴权失败（HTTP ${status}），请重新获取 BDUSS`);
      if (status === 429) throw new Error("贴吧请求过于频繁（HTTP 429），请稍后再试");
      throw new Error("贴吧请求失败：HTTP " + status);
    }

    let data;
    try { data = await response.json(); } catch (_) { throw new Error("贴吧响应不是 JSON"); }
    return data;
  }

  const tbsRes = await callJson(TBS_URL);
  if (!tbsRes || tbsRes.is_login !== 1 || typeof tbsRes.tbs !== "string" || !tbsRes.tbs) {
    throw new Error("贴吧登录态已失效，请重新获取 BDUSS");
  }
  const tbs = tbsRes.tbs;

  const listRes = await callJson(LIKE_URL);
  if (!listRes || listRes.no !== 0 || !listRes.data || !Array.isArray(listRes.data.like_forum)) {
    throw new Error("获取贴吧关注列表失败，接口可能已变更");
  }

  const forums = listRes.data.like_forum.filter(item => item && typeof item.forum_name === "string" && item.forum_name.trim());
  const alreadySignedList = forums.filter(item => item.is_sign === 1 || item.is_sign === "1");
  const unsigned = forums.filter(item => item.is_sign !== 1 && item.is_sign !== "1");

  if (checkOnly) {
    return {
      state: "checked",
      totalForums: forums.length,
      alreadySigned: alreadySignedList.length,
      unsignedCount: unsigned.length,
      signedNow: 0,
      failedCount: 0,
      captchaStopped: false
    };
  }

  if (unsigned.length === 0) {
    return {
      state: "already-signed",
      totalForums: forums.length,
      alreadySigned: alreadySignedList.length,
      unsignedCount: 0,
      signedNow: 0,
      failedCount: 0,
      captchaStopped: false
    };
  }

  let signedNow = 0;
  let alreadySigned = alreadySignedList.length;
  let failedCount = 0;
  let captchaStopped = false;
  const batch = unsigned.slice(0, maxForums);

  for (let i = 0; i < batch.length; i++) {
    if (i > 0 && delayMs > 0) await sleepImpl(delayMs);
    const name = batch[i].forum_name.trim();
    const body = `ie=utf-8&kw=${encodeURIComponent(name)}&tbs=${encodeURIComponent(tbs)}`;
    const signRes = await callJson(SIGN_URL, { method: "POST", formBody: body });
    const code = Number(signRes?.no);
    if (code === 0) {
      signedNow++;
    } else if (code === 1101) {
      alreadySigned++;
    } else if (code === 2150040) {
      captchaStopped = true;
      failedCount += batch.length - i;
      break;
    } else {
      failedCount++;
    }
  }

  if (captchaStopped && signedNow === 0) {
    throw new Error("贴吧触发验证码风控（code=2150040），已立即停止执行");
  }

  const state = signedNow > 0 ? "signed" : (failedCount === 0 ? "already-signed" : "partial");
  if (state === "partial" && signedNow === 0 && failedCount > 0) {
    throw new Error(`贴吧签到全部失败（共 ${failedCount} 个未签贴吧）`);
  }

  return {
    state,
    totalForums: forums.length,
    alreadySigned,
    unsignedCount: Math.max(0, unsigned.length - signedNow),
    signedNow,
    failedCount,
    captchaStopped
  };
}

function formatSummaryLine(result) {
  if (result.state === "checked") {
    return `贴吧凭据有效（仅检查）；关注 ${result.totalForums} 个吧，已签 ${result.alreadySigned} 个，未签 ${result.unsignedCount} 个`;
  }
  if (result.state === "already-signed") {
    return `贴吧今日已全部签到（共 ${result.totalForums} 个关注贴吧）`;
  }
  const parts = [`贴吧本次新签 ${result.signedNow} 个，累计已签 ${result.alreadySigned + result.signedNow}/${result.totalForums} 个`];
  if (result.failedCount > 0) parts.push(`失败 ${result.failedCount} 个`);
  if (result.captchaStopped) parts.push("因触发验证码已提前停止");
  return parts.join("；");
}

const USAGE = "用法：node scripts/tieba-checkin.cjs [--check] [--max 50] [--delay-ms 800] [--env 变量名] [--json]";

module.exports = { checkin, credential, parseCliArgs, formatSummaryLine };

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
        maxForums: options.maxForums,
        delayMs: options.delayMs,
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

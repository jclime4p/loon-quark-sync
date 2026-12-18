/* Run on Arcadia with Node.js >= 18. No npm dependencies. Supports multi-account check-in. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const HOST = "https://cmdebook.thermofisher.com.cn";
const MEMBER_URL = HOST + "/weixin/member";
const APP_LIST_URL = HOST + "/weixin/app/list?pageNum=1&type=1&appCategoryId=0&pageSize=2000";
const PRODUCT_LIST_URL = HOST + "/weixin/product/list?pageNum=1&pageSize=1000";
const POOL_TTL = 7 * 86400000;
const MAX_ATTEMPTS = 8;
const MAX_TRANSIENT_RETRIES = 2;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const DEFAULT_ENV = "THERMO_TOKEN";
const DEFAULT_STATE_FILE = path.join(__dirname, ".thermo-state.json");

const FALLBACK_POOL = [
  8469, 8487, 8488, 8497, 8498, 8499, 8503,
  62, 265, 266, 267, 268, 269, 270, 271, 272, 558, 866, 961, 962, 277
];

function normalizeBearer(raw) {
  if (typeof raw !== "string" || raw.length > 8192 || /[\r\n\x00]/.test(raw)) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const withPrefix = /^Bearer[ \t]+/i.test(trimmed) ? trimmed : "Bearer " + trimmed;
  const match = /^Bearer[ \t]+([a-z0-9._~+\/-]+=*)$/i.exec(withPrefix);
  if (!match || /^(null|undefined|false)$/i.test(match[1])) return "";
  return "Bearer " + match[1];
}

function sanitizeLabel(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 32);
}

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

function parseTokenEntries(raw, envName) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const parts = raw
    .split(/\r?\n|&&/)
    .map(part => part.trim())
    .filter(Boolean);

  const entries = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    let label = "";
    let tokenPart = part;
    const hashPos = part.indexOf("#");
    if (hashPos > 0) {
      const candidateLabel = sanitizeLabel(part.slice(0, hashPos));
      const candidateToken = part.slice(hashPos + 1).trim();
      if (candidateLabel && candidateToken) {
        label = candidateLabel;
        tokenPart = candidateToken;
      }
    }
    const token = normalizeBearer(tokenPart);
    if (!token) {
      throw new Error(`环境变量 ${envName} 中第 ${i + 1} 项赛默飞 Token 格式不正确`);
    }
    const defaultLabel = parts.length > 1 ? `${envName}#${i + 1}` : envName;
    entries.push({
      label: label || defaultLabel,
      slotKey: `${envName}#${i + 1}`,
      envName,
      token
    });
  }
  return entries;
}

function collectAccounts(env = process.env, { envName = DEFAULT_ENV, scanPrefix = true } = {}) {
  const keys = [];
  if (env && typeof env[envName] === "string" && env[envName].trim()) {
    keys.push(envName);
  }
  if (scanPrefix && env) {
    const prefix = envName + "_";
    const extraKeys = Object.keys(env)
      .filter(k => k.startsWith(prefix) && ENV_NAME_RE.test(k) && typeof env[k] === "string" && env[k].trim())
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    keys.push(...extraKeys);
  }

  const seenTokens = new Set();
  const accounts = [];
  for (const key of keys) {
    const entries = parseTokenEntries(env[key], key);
    for (const entry of entries) {
      if (seenTokens.has(entry.token)) continue;
      seenTokens.add(entry.token);
      accounts.push(entry);
    }
  }
  return accounts;
}

function requestHeaders(token) {
  return {
    Authorization: token,
    "App-Version": "2.0.53",
    "Api-Version": "1.0.0",
    "Call-Source": "wx-mini-program",
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI Language/zh_CN",
    Referer: "https://servicewechat.com/wxb4c9df0572de2f09/57/page-frame.html"
  };
}

function validMember(status, reply) {
  if (Number(status) !== 200 || !reply || Number(reply.code) !== 200 || !reply.data) return false;
  const integral = reply.data.integral;
  if (typeof integral === "number") return Number.isFinite(integral) && integral >= 0;
  return typeof integral === "string" && /^\d+(?:\.\d+)?$/.test(integral.trim());
}

function extractStableMemberId(reply) {
  const data = reply && reply.data;
  if (!data || typeof data !== "object") return null;
  for (const key of ["id", "memberId", "userId", "uid"]) {
    const val = data[key];
    if ((typeof val === "number" && Number.isSafeInteger(val) && val > 0) ||
        (typeof val === "string" && val.trim() && val.length <= 128)) {
      return String(val).trim();
    }
  }
  return null;
}

function loginRejected(j, status) {
  return Number(status) === 401 || [401, 70001].includes(Number(j?.code)) ||
    /token.*(invalid|expired|失效|过期)|未登录|登录.*(失效|过期)|认证失败|^no access rights$/i.test(String(j?.msg || j?.message || ""));
}

function resultKind(j, status) {
  const msg = String(j?.msg || j?.message || "");
  if (loginRejected(j, status)) return "auth";
  if (/上限|封顶|已超过.*(次数|积分)|(?:次数|积分).*(?:已满|用完)|(?:今日|当天|当日|每日).*(?:最多|最高|已完成|已领取|已获得|已签到|已发放)|请勿重复签到/.test(msg)) return "limit";
  if (/已(?:经)?(?:被)?(?:浏览|查看|阅读|收藏|分享)|重复.*(?:浏览|查看|阅读|收藏|分享)|(?:浏览|查看|阅读|收藏|分享).*(?:过了|过该|过此|已存在)|already.*(?:view|read|collect|favorit|share)/i.test(msg)) return "duplicate";
  if (Number(status) >= 400) return "error";
  if (Number(j?.code) === 200 && Number(j?.data) > 0) return "success";
  if (Number(j?.code) === 200 && (j?.data === 0 || j?.data === "0")) return "zero";
  return "error";
}

function buildTasks() {
  return [
    { sceneId: 1, desc: "登录" },
    { sceneId: 3, desc: "分享" },
    { sceneId: 4, desc: "浏览PDF" },
    { sceneId: 5, desc: "收藏" },
    ...Array.from({ length: 5 }, (_, i) => ({ sceneId: 2, desc: `浏览 (${i + 1}/5)` }))
  ];
}

function emptyState() {
  return { version: 1, pool: [], poolTs: 0, usage: {} };
}

function loadState(stateFile) {
  if (!stateFile) return emptyState();
  try {
    const raw = fs.readFileSync(stateFile, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyState();
    const pool = Array.isArray(parsed.pool)
      ? [...new Set(parsed.pool.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))]
      : [];
    const poolTs = Number.isFinite(Number(parsed.poolTs)) ? Number(parsed.poolTs) : 0;
    const usage = parsed.usage && typeof parsed.usage === "object" && !Array.isArray(parsed.usage)
      ? parsed.usage
      : {};
    return { version: 1, pool, poolTs, usage };
  } catch (_) {
    return emptyState();
  }
}

function saveState(stateFile, state) {
  if (!stateFile) return false;
  try {
    const dir = path.dirname(stateFile);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = stateFile + ".tmp." + process.pid;
    const text = JSON.stringify(state);
    fs.writeFileSync(tmp, text, "utf8");
    try {
      fs.renameSync(tmp, stateFile);
    } catch (_) {
      fs.writeFileSync(stateFile, text, "utf8");
      try { fs.unlinkSync(tmp); } catch (_) {}
    }
    return true;
  } catch (_) {
    return false;
  }
}

function defaultSleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let explicitEnv = false;
  let scanPrefix = true;
  let delayMs = 2000;
  let accountDelayMs = 3000;
  let stateFile = (env && typeof env.THERMO_STATE_FILE === "string" && env.THERMO_STATE_FILE.trim())
    ? env.THERMO_STATE_FILE.trim()
    : DEFAULT_STATE_FILE;
  let envName = (env && typeof env.THERMO_ENV_NAME === "string" && env.THERMO_ENV_NAME.trim())
    ? env.THERMO_ENV_NAME.trim()
    : DEFAULT_ENV;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--no-scan") scanPrefix = false;
    else if (arg === "--no-state") stateFile = null;
    else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
      explicitEnv = true;
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
      explicitEnv = true;
    } else if (arg === "--state-file") {
      if (i + 1 >= argv.length) throw new Error("参数 --state-file 缺少文件路径");
      stateFile = argv[++i].trim();
    } else if (arg.startsWith("--state-file=")) {
      stateFile = arg.slice("--state-file=".length).trim();
    } else if (arg === "--delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --delay-ms 缺少数值");
      delayMs = Number(argv[++i]);
    } else if (arg.startsWith("--delay-ms=")) {
      delayMs = Number(arg.slice("--delay-ms=".length));
    } else if (arg === "--account-delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --account-delay-ms 缺少数值");
      accountDelayMs = Number(argv[++i]);
    } else if (arg.startsWith("--account-delay-ms=")) {
      accountDelayMs = Number(arg.slice("--account-delay-ms=".length));
    } else {
      throw new Error("未知参数：" + arg);
    }
  }

  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 15000) {
    throw new Error("参数 --delay-ms 应为 0 至 15000 的毫秒数");
  }
  if (!Number.isFinite(accountDelayMs) || accountDelayMs < 0 || accountDelayMs > 30000) {
    throw new Error("参数 --account-delay-ms 应为 0 至 30000 的毫秒数");
  }
  if (explicitEnv) scanPrefix = false;

  return { checkOnly, json, help, envName, scanPrefix, delayMs, accountDelayMs, stateFile };
}

async function checkin({
  accounts,
  env,
  envName = DEFAULT_ENV,
  scanPrefix = true,
  checkOnly = false,
  delayMs = 2000,
  accountDelayMs = 3000,
  stateFile = DEFAULT_STATE_FILE,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  randomImpl = Math.random,
  nowImpl = Date.now,
  timeoutMs = 15000
} = {}) {
  const list = Array.isArray(accounts)
    ? accounts
    : collectAccounts(env || process.env, { envName, scanPrefix });

  if (!list.length) {
    throw new Error(`未配置赛默飞 Token，请设置环境变量 ${envName}（多账号可配置 ${envName}_2 等或使用换行/&&分隔）`);
  }

  const state = loadState(stateFile);
  let stateDirty = false;
  let poolRefreshedThisRun = false;

  async function fetchRaw(url, { method = "GET", headers, body } = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        ...(body !== undefined ? { body } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        return { errorKind: "timeout", status: 0, text: "" };
      }
      return { errorKind: "network", status: 0, text: "" };
    }
    const status = Number(response.status) || 0;
    let text = "";
    try { text = await response.text(); } catch (_) {}
    return { errorKind: null, status, text };
  }

  async function fetchMember(headers) {
    const res = await fetchRaw(MEMBER_URL, { method: "GET", headers });
    let reply = null;
    try { reply = JSON.parse(res.text); } catch (_) {}
    if (loginRejected(reply, res.status)) {
      return { kind: "auth", integral: null, memberId: null };
    }
    if (res.errorKind) {
      return { kind: res.errorKind, integral: null, memberId: null };
    }
    if (!validMember(res.status, reply)) {
      return { kind: "unknown", integral: null, memberId: null };
    }
    return {
      kind: "ok",
      integral: Number(reply.data.integral),
      memberId: extractStableMemberId(reply)
    };
  }

  async function refreshPoolIfNeeded(headers) {
    if (poolRefreshedThisRun) return;
    if (state.pool.length > 0 && nowImpl() - state.poolTs < POOL_TTL) return;
    poolRefreshedThisRun = true;
    const ids = new Set();
    for (const url of [APP_LIST_URL, PRODUCT_LIST_URL]) {
      const res = await fetchRaw(url, { method: "GET", headers });
      if (!res.errorKind && res.status >= 200 && res.status < 300 && typeof res.text === "string") {
        const matches = res.text.match(/"id":(\d+),"cate"/g) || [];
        for (const item of matches) {
          const num = parseInt(item.match(/\d+/)[0], 10);
          if (Number.isSafeInteger(num) && num > 0) ids.add(num);
        }
      }
    }
    if (ids.size > 0) {
      state.pool = [...ids];
      state.poolTs = nowImpl();
      stateDirty = true;
    }
  }

  function getPool() {
    return state.pool.length > 0 ? state.pool : FALLBACK_POOL;
  }

  function ensureAccountUsage(accountKey) {
    if (!state.usage[accountKey] || typeof state.usage[accountKey] !== "object" || Array.isArray(state.usage[accountKey])) {
      state.usage[accountKey] = {};
    }
    return state.usage[accountKey];
  }

  function markUsed(accountKey, sceneId, id) {
    const accUsage = ensureAccountUsage(accountKey);
    if (!accUsage[sceneId] || typeof accUsage[sceneId] !== "object" || Array.isArray(accUsage[sceneId])) {
      accUsage[sceneId] = {};
    }
    accUsage[sceneId][id] = nowImpl();
    stateDirty = true;
  }

  const accountResults = [];

  for (let idx = 0; idx < list.length; idx++) {
    if (idx > 0 && accountDelayMs > 0) await sleepImpl(accountDelayMs);
    const account = list[idx];
    const headers = requestHeaders(account.token);

    const before = await fetchMember(headers);
    if (before.kind !== "ok") {
      const reason = {
        auth: "服务端未通过认证，请在小程序重新登录采集 Token",
        timeout: "会员接口请求超时",
        network: "会员接口连接失败",
        unknown: "会员接口返回异常"
      }[before.kind];
      accountResults.push({
        label: account.label,
        envName: account.envName,
        status: "failed",
        state: before.kind === "auth" ? "auth-failed" : "error",
        gained: 0,
        okTasks: 0,
        totalTasks: 9,
        failedTasks: 0,
        skippedTasks: 0,
        integral: null,
        message: reason
      });
      continue;
    }

    if (checkOnly) {
      accountResults.push({
        label: account.label,
        envName: account.envName,
        status: "ok",
        state: "checked",
        gained: 0,
        okTasks: 0,
        totalTasks: 9,
        failedTasks: 0,
        skippedTasks: 0,
        integral: before.integral,
        message: `登录态有效（当前积分 ${before.integral}，仅检查）`
      });
      continue;
    }

    await refreshPoolIfNeeded(headers);
    const pool = getPool();
    const accountKey = before.memberId
      ? sha256("member:" + before.memberId)
      : sha256("slot:" + account.slotKey);
    const accUsage = ensureAccountUsage(accountKey);
    const tasks = buildTasks();
    const attempted = {};
    const stoppedScenes = new Set();

    let gained = 0;
    let okTasks = 0;
    let failedTasks = 0;
    let skippedTasks = 0;
    let completedOrCappedScenes = 0;
    const errorBriefs = [];
    let authFailed = false;
    let hasRequested = false;

    for (let tIdx = 0; tIdx < tasks.length; tIdx++) {
      if (authFailed) break;
      const task = tasks[tIdx];
      if (stoppedScenes.has(task.sceneId)) {
        skippedTasks++;
        continue;
      }

      const tried = attempted[task.sceneId] || (attempted[task.sceneId] = new Set());
      const used = (accUsage[task.sceneId] && typeof accUsage[task.sceneId] === "object") ? accUsage[task.sceneId] : {};

      let attempts = 0;
      let transientRetries = 0;
      let doneTask = false;
      while (!doneTask && !authFailed) {
        const id = task.sceneId === 1
          ? 0
          : pool.find(value => !tried.has(value) &&
              (!used[value] || (task.sceneId === 3 && nowImpl() - used[value] >= POOL_TTL)));

        if (id === undefined || attempts >= MAX_ATTEMPTS) {
          stoppedScenes.add(task.sceneId);
          skippedTasks++;
          break;
        }

        if (hasRequested && delayMs > 0) {
          const jitter = Math.floor(randomImpl() * Math.min(2000, delayMs));
          await sleepImpl(delayMs + jitter);
        }
        hasRequested = true;
        if (task.sceneId !== 1) tried.add(id);
        attempts++;

        const url = `${HOST}/weixin/jifen/setIntegralScene?sceneId=${task.sceneId}&id=${id}&operateType=1`;
        const res = await fetchRaw(url, { method: "POST", headers, body: "{}" });
        if (res.status === 401) {
          authFailed = true;
          break;
        }
        if (res.errorKind) {
          if (transientRetries < MAX_TRANSIENT_RETRIES && attempts < MAX_ATTEMPTS) {
            transientRetries++;
            continue;
          }
          failedTasks++;
          errorBriefs.push(`场景${task.sceneId}:${res.errorKind}`);
          doneTask = true;
          break;
        }

        let payload = null;
        try { payload = JSON.parse(res.text); } catch (_) {}
        if (!payload || typeof payload !== "object") {
          const retryableHttp = res.status === 404 || res.status === 429 || res.status >= 500;
          if (retryableHttp && transientRetries < MAX_TRANSIENT_RETRIES && attempts < MAX_ATTEMPTS) {
            transientRetries++;
            continue;
          }
          failedTasks++;
          errorBriefs.push(`场景${task.sceneId}:HTTP${res.status}`);
          doneTask = true;
          break;
        }

        const kind = resultKind(payload, res.status);
        if (kind === "success") {
          okTasks++;
          gained += Number(payload.data);
          if (task.sceneId !== 1) markUsed(accountKey, task.sceneId, id);
          doneTask = true;
        } else if (kind === "duplicate" && task.sceneId !== 1) {
          markUsed(accountKey, task.sceneId, id);
          // Retry with another unused ID in the same task.
        } else if (kind === "auth") {
          authFailed = true;
        } else if (kind === "limit" || kind === "zero") {
          completedOrCappedScenes++;
          stoppedScenes.add(task.sceneId);
          doneTask = true;
        } else if (task.sceneId === 1 && res.status >= 200 && res.status < 300) {
          // Scene 1 (login reward) is auto-granted on login; a non-auth business notice is not a failure.
          completedOrCappedScenes++;
          stoppedScenes.add(task.sceneId);
          doneTask = true;
        } else {
          failedTasks++;
          const codeTag = payload.code !== undefined ? `code=${payload.code}` : `HTTP${res.status}`;
          errorBriefs.push(`场景${task.sceneId}(${codeTag})`);
          doneTask = true;
        }
      }
    }

    if (authFailed) {
      accountResults.push({
        label: account.label,
        envName: account.envName,
        status: "failed",
        state: "auth-failed",
        gained,
        okTasks,
        totalTasks: tasks.length,
        failedTasks,
        skippedTasks,
        integral: before.integral,
        message: "执行期间服务端认证失效，请重新登录小程序"
      });
      continue;
    }

    const after = await fetchMember(headers);
    const finalIntegral = after.kind === "ok" ? after.integral : before.integral;
    const allFailed = failedTasks > 0 && okTasks === 0 && completedOrCappedScenes === 0;
    const stateLabel = allFailed ? "failed" : (gained > 0 ? "signed" : "already-signed");
    const errNote = errorBriefs.length ? `，异常：${errorBriefs.slice(0, 3).join("/")}` : "";

    accountResults.push({
      label: account.label,
      envName: account.envName,
      status: allFailed ? "failed" : "ok",
      state: stateLabel,
      gained,
      okTasks,
      totalTasks: tasks.length,
      failedTasks,
      skippedTasks,
      integral: finalIntegral,
      message: `本次 +${gained} 分（加分 ${okTasks}/${tasks.length}，失败 ${failedTasks}，跳过 ${skippedTasks}${errNote}），当前积分 ${finalIntegral}`
    });
  }

  let stateSaved = false;
  if (stateDirty && stateFile) {
    stateSaved = saveState(stateFile, state);
  }

  const okCount = accountResults.filter(a => a.status === "ok").length;
  const failedCount = accountResults.filter(a => a.status === "failed").length;
  const totalGained = accountResults.reduce((sum, a) => sum + a.gained, 0);
  const overallState = checkOnly
    ? (failedCount > 0 ? "check-failed" : "checked")
    : (failedCount === accountResults.length ? "failed" : (totalGained > 0 ? "signed" : "already-signed"));

  return {
    state: overallState,
    totalAccounts: accountResults.length,
    okCount,
    failedCount,
    totalGained,
    poolSize: getPool().length,
    stateSaved,
    accounts: accountResults
  };
}

function formatSummaryLine(report) {
  const details = report.accounts.map(a => `${a.label}[${a.status === "ok" ? "OK" : "FAIL"}]: ${a.message}`);
  if (report.accounts.length === 1) {
    return `赛默飞（${report.accounts[0].label}）${report.accounts[0].message}`;
  }
  const head = report.state === "checked" || report.state === "check-failed"
    ? `赛默飞多账号检查（成功 ${report.okCount}/${report.totalAccounts}）`
    : `赛默飞多账号签到（成功 ${report.okCount}/${report.totalAccounts}，合计 +${report.totalGained} 分）`;
  return head + "；" + details.join(" | ");
}

const USAGE = "用法：node scripts/thermo-checkin.cjs [--check] [--env 变量名] [--no-scan] [--state-file 路径 | --no-state] [--delay-ms 2000] [--json]";

module.exports = {
  checkin,
  collectAccounts,
  parseTokenEntries,
  normalizeBearer,
  validMember,
  loginRejected,
  resultKind,
  parseCliArgs,
  formatSummaryLine,
  loadState,
  saveState,
  FALLBACK_POOL
};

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
        env: process.env,
        envName: options.envName,
        scanPrefix: options.scanPrefix,
        checkOnly: options.checkOnly,
        delayMs: options.delayMs,
        accountDelayMs: options.accountDelayMs,
        stateFile: options.stateFile
      }).then(report => {
        if (options.json) console.log(JSON.stringify(report));
        else console.log(formatSummaryLine(report));
        if (report.failedCount > 0) process.exitCode = 1;
      }).catch(error => {
        if (options.json) console.error(JSON.stringify({ error: error.message }));
        else console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}

/* Run on Arcadia with Node.js >= 18. No npm dependencies. Safe batched Zhongqing Kandian (中青看点) article/video reader with persisted cursor. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { parseReadBodies, resolvePairedEnv } = require("./youth-checkin.cjs");

const BAERTT_HOST = "https://ios.baertt.com/v5/";
const WKANDIAN_HOST = "https://kandian.wkandian.com/v5/";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const DEFAULT_STATE_FILE = path.join(__dirname, ".youth-state.json");
const UA_KDAPP = "KDApp/3.3.5 (iPhone; iOS 17.0; Scale/3.00)";

function defaultSleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

function sha256(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

function loadState(stateFile) {
  if (!stateFile) return { version: 1, cursors: {}, dead: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { version: 1, cursors: {}, dead: {} };
    return {
      version: 1,
      cursors: parsed.cursors && typeof parsed.cursors === "object" ? parsed.cursors : {},
      dead: parsed.dead && typeof parsed.dead === "object" ? parsed.dead : {}
    };
  } catch (_) {
    return { version: 1, cursors: {}, dead: {} };
  }
}

function saveState(stateFile, state) {
  if (!stateFile) return false;
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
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

function collectReadSlots(env = process.env, { envName = "YOUTH_READ", scanPrefix = true } = {}) {
  const keys = [];
  if (env && typeof env[envName] === "string" && env[envName].trim()) keys.push(envName);
  if (scanPrefix && env) {
    const prefix = envName + "_";
    const extras = Object.keys(env)
      .filter(k => k.startsWith(prefix) && ENV_NAME_RE.test(k) && typeof env[k] === "string" && env[k].trim())
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    keys.push(...extras);
  }
  return keys.map(k => ({
    envName: k,
    bodies: parseReadBodies(env[k]),
    timeBody: resolvePairedEnv(env, k.replace(/^YOUTH_READ/, "YOUTH_HEADER"), "YOUTH_TIME", "")
  })).filter(slot => slot.bodies.length > 0);
}

function parseCliArgs(argv, env = process.env) {
  let batch = 3;
  let delayMs = 25000;
  let infoDelayMs = 8000;
  let json = false;
  let help = false;
  let scanPrefix = true;
  let envName = (env && typeof env.YOUTH_READ_ENV_NAME === "string" && env.YOUTH_READ_ENV_NAME.trim())
    ? env.YOUTH_READ_ENV_NAME.trim()
    : "YOUTH_READ";
  let stateFile = (env && typeof env.YOUTH_STATE_FILE === "string" && env.YOUTH_STATE_FILE.trim())
    ? env.YOUTH_STATE_FILE.trim()
    : DEFAULT_STATE_FILE;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--no-scan") scanPrefix = false;
    else if (arg === "--no-state") stateFile = null;
    else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
      scanPrefix = false;
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
      scanPrefix = false;
    } else if (arg === "--batch") {
      if (i + 1 >= argv.length) throw new Error("参数 --batch 缺少数量");
      batch = Number(argv[++i]);
    } else if (arg.startsWith("--batch=")) {
      batch = Number(arg.slice("--batch=".length));
    } else if (arg === "--delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --delay-ms 缺少毫秒数");
      delayMs = Number(argv[++i]);
    } else if (arg.startsWith("--delay-ms=")) {
      delayMs = Number(arg.slice("--delay-ms=".length));
    } else if (arg === "--info-delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --info-delay-ms 缺少毫秒数");
      infoDelayMs = Number(argv[++i]);
    } else if (arg.startsWith("--info-delay-ms=")) {
      infoDelayMs = Number(arg.slice("--info-delay-ms=".length));
    } else if (arg === "--state-file") {
      if (i + 1 >= argv.length) throw new Error("参数 --state-file 缺少路径");
      stateFile = argv[++i].trim();
    } else if (arg.startsWith("--state-file=")) {
      stateFile = arg.slice("--state-file=".length).trim();
    } else {
      throw new Error("未知参数：" + arg);
    }
  }

  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  if (!Number.isInteger(batch) || batch < 1 || batch > 30) throw new Error("参数 --batch 应为 1 至 30 的整数");
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 60000) throw new Error("参数 --delay-ms 应为 0 至 60000");
  if (!Number.isFinite(infoDelayMs) || infoDelayMs < 0 || infoDelayMs > 30000) throw new Error("参数 --info-delay-ms 应为 0 至 30000");
  return { batch, delayMs, infoDelayMs, json, help, scanPrefix, envName, stateFile };
}

async function runBatchRead({
  env,
  envName = "YOUTH_READ",
  scanPrefix = true,
  batch = 3,
  delayMs = 25000,
  infoDelayMs = 8000,
  stateFile = DEFAULT_STATE_FILE,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  timeoutMs = 15000
} = {}) {
  const slots = collectReadSlots(env || process.env, { envName, scanPrefix });
  if (!slots.length) {
    throw new Error(`未配置中青看点阅读包 ${envName}，请在 Loon 开启中青看点采集后浏览几篇文章`);
  }

  const state = loadState(stateFile);
  let stateDirty = false;
  const slotReports = [];

  async function callApi(host, apiPath, { method = "POST", body } = {}) {
    const response = await fetchImpl(host + apiPath, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": UA_KDAPP,
        ...(body !== undefined ? { "Content-Type": "application/x-www-form-urlencoded" } : {})
      },
      ...(body !== undefined ? { body } : {})
    });
    if (!response.ok) return { ok: false, json: null };
    try { return { ok: true, json: await response.json() }; } catch (_) { return { ok: true, json: null }; }
  }

  for (const slot of slots) {
    const slotKey = sha256(slot.envName);
    const activeBodies = slot.bodies.filter(b => !state.dead[sha256(b)]);
    const pool = activeBodies.length ? activeBodies : slot.bodies;
    let cursor = Number.isInteger(state.cursors[slotKey]) ? state.cursors[slotKey] % pool.length : 0;

    const toRun = Math.min(batch, pool.length);
    let gained = 0;
    let readsDone = 0;
    let encryptedDone = 0;
    let deadMarked = 0;
    let stayMinutes = null;

    for (let i = 0; i < toRun; i++) {
      const body = pool[cursor % pool.length];
      cursor = (cursor + 1) % pool.length;
      state.cursors[slotKey] = cursor;
      stateDirty = true;

      if (i > 0 && delayMs > 0) await sleepImpl(delayMs);

      const isWkandian = body.startsWith("zqkd_param=");
      const host = isWkandian ? WKANDIAN_HOST : BAERTT_HOST;

      if (!isWkandian) {
        const infoRes = await callApi(host, "article/info/get.json?" + body, { method: "GET" });
        const info = infoRes.json;
        if (info && String(info.error_code) === "200007") {
          state.dead[sha256(body)] = Date.now();
          deadMarked++;
          continue;
        }
        if (infoDelayMs > 0) await sleepImpl(infoDelayMs);
      }

      const compRes = await callApi(host, "article/complete.json", { method: "POST", body });
      if (compRes.ok) {
        readsDone++;
        if (isWkandian && !compRes.json) encryptedDone++;
      }
      const res = compRes.json;
      if (res && String(res.error_code) === "0" && res.items) {
        const pts = typeof res.items.read_score === "number"
          ? res.items.read_score
          : (typeof res.items.score === "number" ? res.items.score : 0);
        if (pts > 0) gained += pts;
      }
      // Report stay duration during each article cycle until reaching 65+ min (covers 5min +50 & 60min +400 tasks).
      if (slot.timeBody && (stayMinutes === null || stayMinutes < 65)) {
        const stayHost = slot.timeBody.startsWith("zqkd_param=") ? WKANDIAN_HOST : BAERTT_HOST;
        const stayRes = (await callApi(stayHost, "user/stay.json", { method: "POST", body: slot.timeBody })).json;
        if (stayRes && Number(stayRes.error_code) === 0 && Number.isFinite(Number(stayRes.time))) {
          stayMinutes = Math.floor(Number(stayRes.time) / 60);
        }
      }
    }

    if (slot.timeBody && stayMinutes === null) {
      const stayHost = slot.timeBody.startsWith("zqkd_param=") ? WKANDIAN_HOST : BAERTT_HOST;
      const stayRes = (await callApi(stayHost, "user/stay.json", { method: "POST", body: slot.timeBody })).json;
      if (stayRes && Number(stayRes.error_code) === 0 && Number.isFinite(Number(stayRes.time))) {
        stayMinutes = Math.floor(Number(stayRes.time) / 60);
      }
    }

    slotReports.push({
      envName: slot.envName,
      poolSize: pool.length,
      readsDone,
      encryptedDone,
      gained,
      deadMarked,
      stayMinutes
    });
  }

  if (stateDirty && stateFile) saveState(stateFile, state);
  const totalGained = slotReports.reduce((s, r) => s + r.gained, 0);
  const totalReads = slotReports.reduce((s, r) => s + r.readsDone, 0);
  return { totalGained, totalReads, slots: slotReports };
}

function formatSummaryLine(report) {
  const details = report.slots.map(s => {
    const stay = s.stayMinutes !== null ? `，阅读时长 ${s.stayMinutes} 分钟` : "";
    const dead = s.deadMarked > 0 ? `，自动跳过失效包 ${s.deadMarked} 个` : "";
    const gainText = s.gained > 0
      ? ` +${s.gained} 青豆`
      : (s.encryptedDone > 0 ? "（新版加密响应，到账见收益明细）" : " +0 青豆");
    return `${s.envName}: 读 ${s.readsDone}/${s.poolSize} 篇${gainText}${stay}${dead}`;
  });
  const headGain = report.totalGained > 0
    ? `，+${report.totalGained} 青豆`
    : (report.slots.every(s => s.encryptedDone > 0) ? "（新版加密响应）" : "，+0 青豆");
  return `中青看点批量阅读完成（共读 ${report.totalReads} 次${headGain}）；${details.join(" | ")}`;
}

const USAGE = "用法：node scripts/youth-read.cjs [--batch 3] [--delay-ms 25000] [--info-delay-ms 8000] [--env YOUTH_READ] [--no-scan] [--state-file 路径] [--json]";

module.exports = { runBatchRead, collectReadSlots, parseCliArgs, formatSummaryLine };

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
      runBatchRead({
        env: process.env,
        envName: options.envName,
        scanPrefix: options.scanPrefix,
        batch: options.batch,
        delayMs: options.delayMs,
        infoDelayMs: options.infoDelayMs,
        stateFile: options.stateFile
      }).then(report => {
        if (options.json) console.log(JSON.stringify(report));
        else console.log(formatSummaryLine(report));
      }).catch(error => {
        if (options.json) console.error(JSON.stringify({ error: error.message }));
        else console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}

/* Unified Arcadia check-in runner with built-in failure notifications. Node.js >= 18, zero npm deps. */
"use strict";
const quark = require("./quark-checkin.cjs");
const thermo = require("./scripts/thermo-checkin.cjs");
const alipan = require("./scripts/alipan-checkin.cjs");
const cloud189 = require("./scripts/cloud189-checkin.cjs");
const netease = require("./scripts/netease-checkin.cjs");
const sf = require("./scripts/sf-checkin.cjs");
const oppo = require("./scripts/oppo-checkin.cjs");
const youth = require("./scripts/youth-checkin.cjs");
const bilibili = require("./scripts/bilibili-checkin.cjs");
const tieba = require("./scripts/tieba-checkin.cjs");
const skland = require("./scripts/skland-checkin.cjs");
const v2ex = require("./scripts/v2ex-checkin.cjs");

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const PROVIDERS = [
  {
    id: "quark",
    name: "夸克网盘",
    defaultEnv: "QUARK_COOKIE",
    overrideEnv: "QUARK_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => quark.checkin({ cookie: secret, checkOnly, fetchImpl, envName }),
    format: quark.formatSummaryLine
  },
  {
    id: "thermo",
    name: "赛默飞图书馆",
    defaultEnv: "THERMO_TOKEN",
    overrideEnv: "THERMO_ENV_NAME",
    isConfigured: (env, envName) => {
      if (!env) return false;
      if (typeof env[envName] === "string" && env[envName].trim()) return true;
      const prefix = envName + "_";
      return Object.keys(env).some(k => k.startsWith(prefix) && ENV_NAME_RE.test(k) && typeof env[k] === "string" && env[k].trim());
    },
    run: async ({ env, checkOnly, fetchImpl, sleepImpl, envName }) => {
      const report = await thermo.checkin({ env, envName, scanPrefix: true, checkOnly, fetchImpl, sleepImpl });
      if (report.failedCount > 0) {
        throw new Error(thermo.formatSummaryLine(report));
      }
      return report;
    },
    format: thermo.formatSummaryLine
  },
  {
    id: "alipan",
    name: "阿里云盘",
    defaultEnv: "ALIPAN_REFRESH_TOKEN",
    overrideEnv: "ALIPAN_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => alipan.checkin({ refreshToken: secret, checkOnly, fetchImpl, envName }),
    format: alipan.formatSummaryLine
  },
  {
    id: "cloud189",
    name: "天翼云盘",
    defaultEnv: "CLOUD189_COOKIE",
    overrideEnv: "CLOUD189_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => cloud189.checkin({ cookie: secret, checkOnly, fetchImpl, envName }),
    format: cloud189.formatSummaryLine
  },
  {
    id: "netease",
    name: "网易云音乐",
    defaultEnv: "NETEASE_COOKIE",
    overrideEnv: "NETEASE_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => netease.checkin({ cookie: secret, checkOnly, fetchImpl, envName }),
    format: netease.formatSummaryLine
  },
  {
    id: "sf",
    name: "顺丰速运",
    defaultEnv: "SF_COOKIE",
    overrideEnv: "SF_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => sf.checkin({ credential: secret, checkOnly, fetchImpl, envName }),
    format: sf.formatSummaryLine
  },
  {
    id: "oppo",
    name: "OPPO 商城",
    defaultEnv: "OPPO_COOKIE",
    overrideEnv: "OPPO_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => oppo.checkin({ credential: secret, checkOnly, fetchImpl, envName }),
    format: oppo.formatSummaryLine
  },
  {
    id: "youth",
    name: "中青看点",
    defaultEnv: "YOUTH_HEADER",
    overrideEnv: "YOUTH_ENV_NAME",
    run: ({ secret, env, checkOnly, fetchImpl, sleepImpl, envName }) => youth.checkin({
      header: secret,
      readBody: youth.resolvePairedEnv(env, envName, "YOUTH_READ", ""),
      timeBody: youth.resolvePairedEnv(env, envName, "YOUTH_TIME", ""),
      checkOnly,
      fetchImpl,
      sleepImpl,
      envName
    }),
    format: youth.formatSummaryLine
  },
  {
    id: "bilibili",
    name: "哔哩哔哩",
    defaultEnv: "BILIBILI_COOKIE",
    overrideEnv: "BILIBILI_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => bilibili.checkin({ cookie: secret, checkOnly, fetchImpl, envName }),
    format: bilibili.formatSummaryLine
  },
  {
    id: "tieba",
    name: "百度贴吧",
    defaultEnv: "TIEBA_COOKIE",
    overrideEnv: "TIEBA_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, sleepImpl, envName }) => tieba.checkin({ cookie: secret, checkOnly, fetchImpl, sleepImpl, envName }),
    format: tieba.formatSummaryLine
  },
  {
    id: "skland",
    name: "森空岛",
    defaultEnv: "SKLAND_TOKEN",
    overrideEnv: "SKLAND_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => skland.checkin({ token: secret, checkOnly, fetchImpl, envName }),
    format: skland.formatSummaryLine
  },
  {
    id: "v2ex",
    name: "V2EX",
    defaultEnv: "V2EX_COOKIE",
    overrideEnv: "V2EX_ENV_NAME",
    run: ({ secret, checkOnly, fetchImpl, envName }) => v2ex.checkin({ cookie: secret, checkOnly, fetchImpl, envName }),
    format: v2ex.formatSummaryLine
  }
];

const PROVIDER_IDS = new Set(PROVIDERS.map(p => p.id));

function parseList(raw, flagName) {
  const items = raw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!items.length) throw new Error(`参数 ${flagName} 不能为空`);
  for (const id of items) {
    if (!PROVIDER_IDS.has(id)) {
      throw new Error(`未知平台 "${id}"，可选：${Array.from(PROVIDER_IDS).join(", ")}`);
    }
  }
  return new Set(items);
}

function parseBoolEnv(raw) {
  if (typeof raw !== "string") return false;
  const val = raw.trim().toLowerCase();
  return val === "true" || val === "1" || val === "yes";
}

function parseCliArgs(argv) {
  let checkOnly = false;
  let json = false;
  let list = false;
  let help = false;
  let noNotify = false;
  let notifyAlways = false;
  let only = null;
  let skip = new Set();
  let delayMs = 1500;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--json") json = true;
    else if (arg === "--list") list = true;
    else if (arg === "--no-notify") noNotify = true;
    else if (arg === "--notify-always") notifyAlways = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--only") {
      if (i + 1 >= argv.length) throw new Error("参数 --only 缺少平台列表");
      only = parseList(argv[++i], "--only");
    } else if (arg.startsWith("--only=")) {
      only = parseList(arg.slice("--only=".length), "--only");
    } else if (arg === "--skip") {
      if (i + 1 >= argv.length) throw new Error("参数 --skip 缺少平台列表");
      skip = parseList(argv[++i], "--skip");
    } else if (arg.startsWith("--skip=")) {
      skip = parseList(arg.slice("--skip=".length), "--skip");
    } else if (arg === "--delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --delay-ms 缺少数值");
      delayMs = Number(argv[++i]);
    } else if (arg.startsWith("--delay-ms=")) {
      delayMs = Number(arg.slice("--delay-ms=".length));
    } else {
      throw new Error("未知参数：" + arg);
    }
  }

  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 30000) {
    throw new Error("参数 --delay-ms 应为 0 至 30000 的毫秒数");
  }

  return { checkOnly, json, list, help, noNotify, notifyAlways, only, skip, delayMs };
}

function resolveEnvName(provider, env) {
  const custom = env && typeof env[provider.overrideEnv] === "string" ? env[provider.overrideEnv].trim() : "";
  if (custom) {
    if (!ENV_NAME_RE.test(custom)) throw new Error(`${provider.overrideEnv} 不是合法的环境变量名`);
    return custom;
  }
  return provider.defaultEnv;
}

function defaultSleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

function isSafeNotifyUrl(raw, allowLocalHttp = false) {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    if (allowLocalHttp && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return true;
    return false;
  } catch (_) {
    return false;
  }
}

function buildNotificationPayload(report) {
  const failed = report.results.filter(r => r.status === "failed");
  const ok = report.results.filter(r => r.status === "ok");
  const hasFailure = failed.length > 0;
  const title = hasFailure
    ? `Arcadia 签到异常（失败 ${failed.length} / 成功 ${ok.length}）`
    : `Arcadia 签到完成（成功 ${ok.length}）`;
  const lines = [];
  for (const item of failed) lines.push(`❌ ${item.name}：${item.message}`);
  for (const item of ok) lines.push(`✅ ${item.name}：${item.message}`);
  return {
    title,
    content: lines.join("\n"),
    level: hasFailure ? "error" : "success",
    hasFailure
  };
}

async function sendNotifications(report, { env = process.env, notifyAlways = false, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  const shouldNotify = report.failedCount > 0 || notifyAlways || parseBoolEnv(env?.NOTIFY_ON_SUCCESS);
  if (!shouldNotify) return { sent: [], errors: [] };

  const payload = buildNotificationPayload(report);
  const sent = [];
  const errors = [];

  async function postChannel(name, url, headers, bodyObj, allowLocalHttp = false) {
    if (!isSafeNotifyUrl(url, allowLocalHttp)) {
      errors.push({ channel: name, message: "通知地址不安全或格式不正确（需 HTTPS）" });
      return;
    }
    try {
      const resp = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(bodyObj)
      });
      if (!resp.ok) {
        errors.push({ channel: name, message: `HTTP ${Number(resp.status) || 0}` });
      } else {
        sent.push(name);
      }
    } catch (_) {
      errors.push({ channel: name, message: "网络请求失败或超时" });
    }
  }

  const barkUrl = typeof env?.BARK_URL === "string" ? env.BARK_URL.trim().replace(/\/+$/, "") : "";
  if (barkUrl) {
    await postChannel("bark", barkUrl, {}, {
      title: payload.title,
      body: payload.content,
      group: "Arcadia签到",
      level: payload.hasFailure ? "timeSensitive" : "active"
    });
  }

  const arcadiaToken = typeof env?.ARCADIA_NOTIFY_TOKEN === "string" ? env.ARCADIA_NOTIFY_TOKEN.trim() : "";
  if (arcadiaToken) {
    const rawHost = typeof env?.ARCADIA_HOST === "string" && env.ARCADIA_HOST.trim()
      ? env.ARCADIA_HOST.trim().replace(/\/+$/, "")
      : "http://127.0.0.1:5678";
    const apiUrl = /\/api\/open$/.test(rawHost)
      ? rawHost + "/message/v1/create"
      : rawHost + "/api/open/message/v1/create";
    await postChannel("arcadia", apiUrl, { "api-token": arcadiaToken }, {
      title: payload.title,
      content: payload.content,
      type: payload.level
    }, true);
  }

  const tgToken = typeof env?.TG_BOT_TOKEN === "string" ? env.TG_BOT_TOKEN.trim() : "";
  const tgChat = typeof env?.TG_CHAT_ID === "string" ? env.TG_CHAT_ID.trim() : "";
  if (tgToken && tgChat) {
    await postChannel("telegram", `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`, {}, {
      chat_id: tgChat,
      text: `${payload.title}\n${payload.content}`
    });
  }

  const webhookUrl = typeof env?.NOTIFY_WEBHOOK_URL === "string" ? env.NOTIFY_WEBHOOK_URL.trim() : "";
  if (webhookUrl) {
    await postChannel("webhook", webhookUrl, {}, {
      title: payload.title,
      content: payload.content,
      level: payload.level,
      okCount: report.okCount,
      failedCount: report.failedCount,
      skippedCount: report.skippedCount
    });
  }

  return { sent, errors };
}

function discoverEnvSlots(env, baseName) {
  if (!env) return [];
  const keys = [];
  if (typeof env[baseName] === "string" && env[baseName].trim()) {
    keys.push(baseName);
  }
  const prefix = baseName + "_";
  const extra = Object.keys(env)
    .filter(k => k.startsWith(prefix) && ENV_NAME_RE.test(k) && typeof env[k] === "string" && env[k].trim())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  keys.push(...extra);

  const seenValues = new Set();
  const slots = [];
  for (const key of keys) {
    const val = env[key].trim();
    if (seenValues.has(val)) continue;
    seenValues.add(val);
    slots.push({ envName: key, secret: env[key] });
  }
  return slots;
}

function isAnyEnvConfigured(env, baseName) {
  return discoverEnvSlots(env, baseName).length > 0;
}

async function runAll({
  env = process.env,
  checkOnly = false,
  only = null,
  skip = new Set(),
  delayMs = 1500,
  providers = PROVIDERS,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep
} = {}) {
  const selected = providers.filter(p => (!only || only.has(p.id)) && !skip.has(p.id));
  const results = [];
  let ranCount = 0;

  for (const provider of selected) {
    let envName;
    try {
      envName = resolveEnvName(provider, env);
    } catch (error) {
      results.push({ id: provider.id, name: provider.name, status: "failed", message: error.message });
      continue;
    }

    const customMulti = typeof provider.isConfigured === "function";
    const slots = customMulti ? [] : discoverEnvSlots(env, envName);
    const configured = customMulti ? provider.isConfigured(env, envName) : slots.length > 0;

    if (!configured) {
      if (only && only.has(provider.id)) {
        results.push({
          id: provider.id,
          name: provider.name,
          envName,
          status: "failed",
          message: `未配置环境变量 ${envName}`
        });
      } else {
        results.push({
          id: provider.id,
          name: provider.name,
          envName,
          status: "skipped",
          message: `未配置 ${envName}，已跳过`
        });
      }
      continue;
    }

    if (ranCount > 0 && delayMs > 0) await sleepImpl(delayMs);
    ranCount++;

    if (customMulti || slots.length === 1) {
      const targetEnv = customMulti ? envName : slots[0].envName;
      const secret = customMulti ? (env ? env[envName] : undefined) : slots[0].secret;
      try {
        const detail = await provider.run({ env, secret, checkOnly, fetchImpl, sleepImpl, envName: targetEnv });
        results.push({
          id: provider.id,
          name: provider.name,
          envName: targetEnv,
          status: "ok",
          message: provider.format(detail),
          detail
        });
      } catch (error) {
        results.push({
          id: provider.id,
          name: provider.name,
          envName: targetEnv,
          status: "failed",
          message: error && error.message ? error.message : "未知错误"
        });
      }
      continue;
    }

    // Multiple suffixed accounts for this platform (e.g. QUARK_COOKIE_A1B2C3 + QUARK_COOKIE_D4E5F6).
    const subResults = [];
    for (let i = 0; i < slots.length; i++) {
      if (i > 0 && delayMs > 0) await sleepImpl(delayMs);
      const slot = slots[i];
      try {
        const detail = await provider.run({ env, secret: slot.secret, checkOnly, fetchImpl, sleepImpl, envName: slot.envName });
        subResults.push({ envName: slot.envName, status: "ok", message: provider.format(detail), detail });
      } catch (error) {
        subResults.push({ envName: slot.envName, status: "failed", message: error && error.message ? error.message : "未知错误" });
      }
    }
    const subOk = subResults.filter(s => s.status === "ok").length;
    const subFail = subResults.length - subOk;
    const summaryText = `多账号（成功 ${subOk}/${subResults.length}）；` +
      subResults.map(s => `${s.envName}[${s.status === "ok" ? "OK" : "FAIL"}]: ${s.message}`).join(" | ");
    results.push({
      id: provider.id,
      name: provider.name,
      envName,
      status: subFail > 0 ? "failed" : "ok",
      message: summaryText,
      accounts: subResults
    });
  }

  const okCount = results.filter(r => r.status === "ok").length;
  const failedCount = results.filter(r => r.status === "failed").length;
  const skippedCount = results.filter(r => r.status === "skipped").length;

  return {
    checkOnly,
    total: results.length,
    okCount,
    failedCount,
    skippedCount,
    results
  };
}

function formatReport(report) {
  const lines = [];
  for (const item of report.results) {
    if (item.status === "ok") lines.push(`[OK] ${item.name}：${item.message}`);
    else if (item.status === "failed") lines.push(`[FAIL] ${item.name}：${item.message}`);
    else lines.push(`[SKIP] ${item.name}：${item.message}`);
  }
  lines.push(`汇总：成功 ${report.okCount}，失败 ${report.failedCount}，跳过 ${report.skippedCount}`);
  return lines.join("\n");
}

const USAGE = [
  "用法：node checkin-all.cjs [--check] [--only quark,thermo] [--skip v2ex] [--delay-ms 1500] [--no-notify] [--notify-always] [--json] [--list]",
  "支持平台：" + PROVIDERS.map(p => `${p.id}(${p.defaultEnv})`).join("、"),
  "可选通知变量：BARK_URL、ARCADIA_NOTIFY_TOKEN、TG_BOT_TOKEN+TG_CHAT_ID、NOTIFY_WEBHOOK_URL（默认仅失败时通知，NOTIFY_ON_SUCCESS=true 可每日通知）"
].join("\n");

module.exports = { PROVIDERS, parseCliArgs, runAll, formatReport, sendNotifications, buildNotificationPayload, discoverEnvSlots };

if (require.main === module) {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message + "\n" + USAGE);
    process.exitCode = 1;
  }
  if (options) {
    if (options.help) {
      console.log(USAGE);
    } else if (options.list) {
      for (const p of PROVIDERS) {
        console.log(`${p.id.padEnd(10)} ${p.name.padEnd(8)} 默认变量：${p.defaultEnv}（可由 ${p.overrideEnv} 覆盖）`);
      }
    } else {
      runAll({
        env: process.env,
        checkOnly: options.checkOnly,
        only: options.only,
        skip: options.skip,
        delayMs: options.delayMs
      }).then(async report => {
        if (report.okCount === 0 && report.failedCount === 0) {
          const msg = "未检测到任何已配置的签到环境变量；可用 --list 查看支持的平台与变量名";
          if (options.json) console.error(JSON.stringify({ error: msg, ...report }));
          else console.error(msg);
          process.exitCode = 1;
          return;
        }
        let notifyResult = { sent: [], errors: [] };
        if (!options.noNotify && (!options.checkOnly || options.notifyAlways)) {
          notifyResult = await sendNotifications(report, {
            env: process.env,
            notifyAlways: options.notifyAlways
          });
        }
        if (options.json) {
          console.log(JSON.stringify({ ...report, notify: notifyResult }));
        } else {
          console.log(formatReport(report));
          if (notifyResult.sent.length) console.log(`[NOTIFY] 已推送通知：${notifyResult.sent.join("、")}`);
          for (const err of notifyResult.errors) console.error(`[NOTIFY-FAIL] ${err.channel}：${err.message}`);
        }
        if (report.failedCount > 0) process.exitCode = 1;
      }).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}

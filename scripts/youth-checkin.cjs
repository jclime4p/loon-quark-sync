/* Run on Arcadia with Node.js >= 18. No npm dependencies. Clean rewrite of Zhongqing Kandian (中青看点) daily tasks. */
"use strict";

const KD_HOST = "https://kd.youth.cn/";
const KD_REFERER_PREFIX = "https://kd.youth.cn/h5/20190301taskcenter/ios/index.html?";
const BAERTT_HOST = "https://ios.baertt.com/v5/";
const WKANDIAN_HOST = "https://kandian.wkandian.com/";
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const UA_IOS_WEB = "Mozilla/5.0 (iPhone; CPU iPhone OS 14_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const UA_KDAPP = "KDApp/3.3.5 (iPhone; iOS 17.0; Scale/3.00)";

function defaultSleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

function sanitizeLabel(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 48);
}

function parseYouthHeader(raw, envName = "YOUTH_HEADER") {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 4096 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error(`请配置单账号 ${envName}，不支持多账号拼接`);
  }
  const trimmed = raw.trim();
  const uidMatch = /(?:^|[?&])uid=(\d{4,20})(?=[&#]|$)/.exec(trimmed);
  const cookieMatch = /(?:^|[?&])cookie=([_a-zA-Z0-9.%-]{6,256})(?=[&#]|$)/.exec(trimmed);
  const cookieIdMatch = /(?:^|[?&])cookie_id=([_a-zA-Z0-9-]{4,128})(?=[&#]|$)/.exec(trimmed);
  if (!uidMatch || !cookieMatch || !cookieIdMatch) {
    throw new Error(`${envName} 缺少 uid、cookie 或 cookie_id，请在中青看点 App 打开任务中心重新采集`);
  }
  const uid = uidMatch[1];
  const cookie = cookieMatch[1];
  const cookieId = cookieIdMatch[1];
  return {
    uid,
    uidQuery: `uid=${uid}`,
    canonical: `&uid=${uid}&cookie=${cookie}&cookie_id=${cookieId}`
  };
}

function parseReadBodies(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const trimmed = raw.trim();
  const parts = trimmed.includes("\n")
    ? trimmed.split(/\r?\n/)
    : (trimmed.includes("&&") ? trimmed.split("&&") : trimmed.split("&"));
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const item = part.trim();
    if (!item || item.length < 8 || /[\r\n\x00]/.test(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function parseCliArgs(argv, env = process.env) {
  let checkOnly = false;
  let json = false;
  let help = false;
  let explicitEnv = false;
  let scanPrefix = true;
  let punchCard = !(env && String(env.YOUTH_PUNCH_CARD || "").trim().toLowerCase() === "false");
  let eggCount = (env && env.YOUTH_REWARD_COUNT !== undefined && String(env.YOUTH_REWARD_COUNT).trim() !== "")
    ? Number(env.YOUTH_REWARD_COUNT)
    : ((env && env.YOUTH_EGG_COUNT !== undefined && String(env.YOUTH_EGG_COUNT).trim() !== "")
      ? Number(env.YOUTH_EGG_COUNT)
      : 0);
  let rotaryCount = 10;
  let rotaryDelayMs = 8000;
  let envName = (env && typeof env.YOUTH_ENV_NAME === "string" && env.YOUTH_ENV_NAME.trim())
    ? env.YOUTH_ENV_NAME.trim()
    : "YOUTH_HEADER";
  let readEnvName = "";
  let timeEnvName = "";
  let eggEnvName = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") checkOnly = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--no-scan") scanPrefix = false;
    else if (arg === "--no-punch-card") punchCard = false;
    else if (arg === "--punch-card") punchCard = true;
    else if (arg === "--env") {
      if (i + 1 >= argv.length) throw new Error("参数 --env 缺少环境变量名");
      envName = argv[++i].trim();
      explicitEnv = true;
    } else if (arg.startsWith("--env=")) {
      envName = arg.slice("--env=".length).trim();
      explicitEnv = true;
    } else if (arg === "--read-env") {
      if (i + 1 >= argv.length) throw new Error("参数 --read-env 缺少环境变量名");
      readEnvName = argv[++i].trim();
    } else if (arg.startsWith("--read-env=")) {
      readEnvName = arg.slice("--read-env=".length).trim();
    } else if (arg === "--time-env") {
      if (i + 1 >= argv.length) throw new Error("参数 --time-env 缺少环境变量名");
      timeEnvName = argv[++i].trim();
    } else if (arg.startsWith("--time-env=")) {
      timeEnvName = arg.slice("--time-env=".length).trim();
    } else if (arg === "--egg-env") {
      if (i + 1 >= argv.length) throw new Error("参数 --egg-env 缺少环境变量名");
      eggEnvName = argv[++i].trim();
    } else if (arg.startsWith("--egg-env=")) {
      eggEnvName = arg.slice("--egg-env=".length).trim();
    } else if (arg === "--egg") {
      if (i + 1 >= argv.length) throw new Error("参数 --egg 缺少次数");
      eggCount = Number(argv[++i]);
    } else if (arg.startsWith("--egg=")) {
      eggCount = Number(arg.slice("--egg=".length));
    } else if (arg === "--rotary") {
      if (i + 1 >= argv.length) throw new Error("参数 --rotary 缺少次数");
      rotaryCount = Number(argv[++i]);
    } else if (arg.startsWith("--rotary=")) {
      rotaryCount = Number(arg.slice("--rotary=".length));
    } else if (arg === "--rotary-delay-ms") {
      if (i + 1 >= argv.length) throw new Error("参数 --rotary-delay-ms 缺少数值");
      rotaryDelayMs = Number(argv[++i]);
    } else if (arg.startsWith("--rotary-delay-ms=")) {
      rotaryDelayMs = Number(arg.slice("--rotary-delay-ms=".length));
    } else {
      throw new Error("未知参数：" + arg);
    }
  }

  if (!ENV_NAME_RE.test(envName)) throw new Error("环境变量名不合法，仅允许字母、数字和下划线");
  if (readEnvName && !ENV_NAME_RE.test(readEnvName)) throw new Error("参数 --read-env 不合法");
  if (timeEnvName && !ENV_NAME_RE.test(timeEnvName)) throw new Error("参数 --time-env 不合法");
  if (eggEnvName && !ENV_NAME_RE.test(eggEnvName)) throw new Error("参数 --egg-env 不合法");
  if (!Number.isInteger(eggCount) || eggCount < 0 || eggCount > 30) {
    throw new Error("参数 --egg 应为 0 至 30 的整数");
  }
  if (!Number.isInteger(rotaryCount) || rotaryCount < 0 || rotaryCount > 30) {
    throw new Error("参数 --rotary 应为 0 至 30 的整数");
  }
  if (!Number.isFinite(rotaryDelayMs) || rotaryDelayMs < 0 || rotaryDelayMs > 30000) {
    throw new Error("参数 --rotary-delay-ms 应为 0 至 30000 的毫秒数");
  }
  if (explicitEnv) scanPrefix = false;

  return { checkOnly, json, help, scanPrefix, punchCard, eggCount, envName, readEnvName, timeEnvName, eggEnvName, rotaryCount, rotaryDelayMs };
}

function collectHeaderEnvNames(env = process.env, { envName = "YOUTH_HEADER", scanPrefix = true } = {}) {
  const keys = [];
  if (env && typeof env[envName] === "string" && env[envName].trim()) keys.push(envName);
  if (scanPrefix && env) {
    const prefix = envName + "_";
    const extras = Object.keys(env)
      .filter(k => k.startsWith(prefix) && ENV_NAME_RE.test(k) && typeof env[k] === "string" && env[k].trim())
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    keys.push(...extras);
  }
  const seen = new Set();
  const out = [];
  for (const k of keys) {
    const val = env[k].trim();
    if (seen.has(val)) continue;
    seen.add(val);
    out.push(k);
  }
  return out;
}

function resolvePairedEnv(env, headerEnvName, baseName, explicitName) {
  if (!env) return "";
  if (explicitName && typeof env[explicitName] === "string" && env[explicitName].trim()) {
    return env[explicitName].trim();
  }
  if (headerEnvName && headerEnvName.startsWith("YOUTH_HEADER_")) {
    const suffix = headerEnvName.slice("YOUTH_HEADER_".length);
    const paired = baseName + "_" + suffix;
    if (typeof env[paired] === "string" && env[paired].trim()) return env[paired].trim();
  }
  if (typeof env[baseName] === "string" && env[baseName].trim()) return env[baseName].trim();
  return "";
}

function beijingHour(nowMs) {
  return new Date(nowMs + 8 * 3600000).getUTCHours();
}

async function checkin({
  header,
  readBody = "",
  timeBody = "",
  eggBody = "",
  checkOnly = false,
  punchCard = true,
  eggCount = 0,
  rotaryCount = 5,
  rotaryDelayMs = 8000,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  nowImpl = Date.now,
  timeoutMs = 15000,
  envName = "YOUTH_HEADER"
}) {
  const auth = parseYouthHeader(header, envName);
  const readList = parseReadBodies(readBody);
  const firstReadBody = readList[0] || "";
  const eggList = parseReadBodies(eggBody);
  const stayBody = typeof timeBody === "string" && timeBody.trim() && !/[\r\n\x00]/.test(timeBody.trim())
    ? timeBody.trim()
    : "";

  async function requestJson(url, { method = "POST", headers, body } = {}, stepLabel = "请求") {
    let response;
    try {
      const reqHeaders = { ...headers };
      if (body !== undefined && !reqHeaders["Content-Type"]) {
        reqHeaders["Content-Type"] = "application/x-www-form-urlencoded";
      }
      response = await fetchImpl(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: reqHeaders,
        ...(body !== undefined ? { body } : {})
      });
    } catch (error) {
      if (error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new Error(`中青看点「${stepLabel}」请求超时，请检查网络连接`);
      }
      throw new Error(`中青看点「${stepLabel}」请求失败：检查网络或 TLS`);
    }
    if (!response.ok) {
      const status = Number(response.status) || 0;
      if (status === 401 || status === 403) {
        throw new Error(`中青看点「${stepLabel}」鉴权失败（HTTP ${status}），请重新打开任务中心采集`);
      }
      throw new Error(`中青看点「${stepLabel}」请求失败：HTTP ${status}`);
    }
    try {
      return await response.json();
    } catch (_) {
      return null;
    }
  }

  function kdHeaders() {
    return {
      Accept: "*/*",
      Referer: KD_REFERER_PREFIX + auth.canonical,
      "User-Agent": UA_IOS_WEB,
      "X-Requested-With": "XMLHttpRequest"
    };
  }

  function kdUrl(apiPath) {
    const sep = apiPath.includes("?") ? (apiPath.endsWith("?") || apiPath.endsWith("&") ? "" : "&") : "?";
    return KD_HOST + apiPath + sep + auth.uidQuery;
  }

  async function kdCall(apiPath, { method = "POST", body, strict = false, stepLabel = apiPath } = {}) {
    try {
      return await requestJson(kdUrl(apiPath), { method, headers: kdHeaders(), body }, stepLabel);
    } catch (err) {
      if (strict) throw err;
      return null;
    }
  }

  async function baerttPost(apiPath, body, { wkandianPath } = {}) {
    if (!body) return null;
    const isWkandian = body.startsWith("zqkd_param=");
    const targetUrl = isWkandian
      ? WKANDIAN_HOST + (wkandianPath || ("v5/" + apiPath))
      : BAERTT_HOST + apiPath;
    try {
      return await requestJson(
        targetUrl,
        {
          method: "POST",
          headers: {
            "User-Agent": UA_KDAPP,
            "Content-Type": "application/x-www-form-urlencoded"
          },
          body
        },
        apiPath
      );
    } catch (_) {
      return null;
    }
  }

  async function appRewardPost(body) {
    if (!body) return { ok: false, status: 0, json: null, textLen: 0 };
    const isWkandian = body.startsWith("zqkd_param=");
    const targetUrl = isWkandian
      ? WKANDIAN_HOST + "V5/CommonReward/toGetReward.json"
      : BAERTT_HOST + "CommonReward/toGetReward.json";
    try {
      const response = await fetchImpl(targetUrl, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": UA_KDAPP,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body
      });
      const status = Number(response.status) || 0;
      if (!response.ok) return { ok: false, status, json: null, textLen: 0 };
      if (typeof response.text === "function") {
        const text = await response.text();
        let parsed = null;
        try { parsed = JSON.parse(text); } catch (_) {}
        return { ok: true, status, json: parsed, textLen: text.length };
      }
      try { return { ok: true, status, json: await response.json(), textLen: 0 }; } catch (_) { return { ok: true, status, json: null, textLen: 0 }; }
    } catch (_) {
      return { ok: false, status: 0, json: null, textLen: 0 };
    }
  }

  // 1. Verify login and inspect daily sign status
  const signInfo = await kdCall("WebApi/NewTaskIos/getSign", { method: "POST", strict: true, stepLabel: "账号校验" });
  if (!signInfo || Number(signInfo.status) !== 1 || !signInfo.data || !signInfo.data.user) {
    throw new Error("中青看点登录态无效或已过期，请在 App 进入任务中心重新采集 YOUTH_HEADER");
  }

  const user = signInfo.data.user;
  const startScore = Number.isFinite(Number(user.score)) ? Number(user.score) : null;
  const cash = user.money !== undefined ? String(user.money).trim() : "";
  const signDay = Number.isInteger(Number(signInfo.data.sign_day)) ? Number(signInfo.data.sign_day) : null;
  const alreadySigned = Boolean(signInfo.data.is_sign);

  if (checkOnly) {
    return {
      state: "checked",
      signed: alreadySigned,
      signDay,
      score: startScore,
      cash,
      gained: 0,
      todayTotal: null,
      details: []
    };
  }

  let gained = 0;
  const details = [];

  // 2. Daily sign-in (+ 7-day streak bonus & optional return bonus)
  let signedNow = false;
  if (!alreadySigned) {
    const signRes = await kdCall("WebApi/NewTaskIos/sign", { method: "POST", strict: true, stepLabel: "每日签到" });
    if (!signRes || Number(signRes.status) === 2) {
      throw new Error("中青看点签到失败：Cookie 已失效，请重新采集 YOUTH_HEADER");
    }
    if (Number(signRes.status) === 1) {
      signedNow = true;
      const pts = Number(signRes.score) || 0;
      gained += pts;
      details.push(`签到+${pts}`);
      if (firstReadBody) {
        const comRes = await baerttPost("mission/msgRed.json", firstReadBody);
        if (comRes && comRes.success === true && comRes.items && Number(comRes.items.score) > 0) {
          const cPts = Number(comRes.items.score);
          gained += cPts;
          details.push(`回访+${cPts}`);
        }
      }
      if (signDay === 6) {
        const sevRes = await kdCall("WebApi/PunchCard/luckdraw?", { method: "POST" });
        if (sevRes && Number(sevRes.code) === 1 && sevRes.data && Number(sevRes.data.score) > 0) {
          const sPts = Number(sevRes.data.score);
          gained += sPts;
          details.push(`七日连签+${sPts}`);
        }
      }
    }
  } else {
    details.push(`今日已签(连签${signDay ?? "?"}天)`);
  }

  // 3. Extra bonus tasks (timed red packet & extract tasks)
  const extraRes = await kdCall("WebApi/ShareNew/bereadExtraList", { method: "POST" });
  if (extraRes && Number(extraRes.status) === 1 && extraRes.data && Array.isArray(extraRes.data.taskList)) {
    for (const item of extraRes.data.taskList) {
      if (!item || Number(item.status) !== 1) continue;
      if (item.name === "计时红包") {
        const tp = await kdCall("WebApi/TimePacket/getReward", { method: "POST", body: auth.canonical });
        if (tp && Number(tp.code) === 1 && tp.data && Number(tp.data.score) > 0) {
          const pts = Number(tp.data.score);
          gained += pts;
          details.push(`计时红包+${pts}`);
        }
      } else if (item.action) {
        const ex = await kdCall("WebApi/ShareNew/execExtractTask", {
          method: "POST",
          body: `${auth.canonical}&action=${encodeURIComponent(String(item.action))}`
        });
        if (ex && Number(ex.status) === 1) {
          const pts = Number(item.score) || 0;
          if (pts > 0) {
            gained += pts;
            details.push(`${sanitizeLabel(item.name) || "额外任务"}+${pts}`);
          }
        }
      }
    }
  }

  // 4. Task center (claim completed task rewards, friend sign-in red packets, optional stay duration)
  const taskRes = await kdCall("WebApi/NewTaskIos/getTaskList?", { method: "POST" });
  if (taskRes && Number(taskRes.status) === 1) {
    const friendsRes = await kdCall("WebApi/ShareSignNew/getFriendActiveList", { method: "GET" });
    if (friendsRes && Number(friendsRes.error_code) === 0 && friendsRes.data && Array.isArray(friendsRes.data.active_list)) {
      let friendPts = 0;
      for (const friend of friendsRes.data.active_list) {
        if (friend && Number(friend.button) === 1 && friend.uid) {
          await sleepImpl(Math.min(1500, rotaryDelayMs || 0));
          const fRes = await kdCall(`WebApi/ShareSignNew/sendScoreV2?friend_uid=${encodeURIComponent(String(friend.uid))}`, { method: "GET" });
          if (fRes && Number(fRes.error_code) === 0 && Array.isArray(fRes.data) && fRes.data[0] && Number(fRes.data[0].score) > 0) {
            friendPts += Number(fRes.data[0].score);
          }
        }
      }
      if (friendPts > 0) {
        gained += friendPts;
        details.push(`好友红包+${friendPts}`);
      }
    }

    const dailyList = taskRes.list && Array.isArray(taskRes.list.daily) ? taskRes.list.daily : [];
    for (const daily of dailyList) {
      if (!daily) continue;
      if (String(daily.status) === "1" && daily.reward_action) {
        await sleepImpl(Math.min(500, rotaryDelayMs || 0));
        const actRes = await kdCall(`WebApi/NewTaskIos/sendTwentyScore?action=${encodeURIComponent(String(daily.reward_action))}`, { method: "GET" });
        if (actRes && Number(actRes.status) === 1 && Number(actRes.score) > 0) {
          const pts = Number(actRes.score);
          gained += pts;
          details.push(`${sanitizeLabel(daily.title) || "日常任务"}+${pts}`);
        }
      } else if (String(daily.status) === "0") {
        if (String(daily.id) === "7" && stayBody) {
          await baerttPost("user/stay.json", stayBody);
        } else if (daily.event === "task_daily_dividend") {
          await kdCall("u/7BqOu", { method: "POST" });
          const shareRes = await kdCall("WebApi/Promotion/shareRewardDoubleTwelve?", { method: "POST" });
          if (shareRes && String(shareRes.error_code) === "0" && Number(shareRes.data) > 0) {
            gained += Number(shareRes.data);
            details.push(`天天分红+${Number(shareRes.data)}`);
          }
          await kdCall("WebApi/Promotion/baseDoubleTwelve?", { method: "POST" });
        } else if (String(daily.id) === "10" && daily.reward_action) {
          // Watch welfare video (5/5, +150 beans bonus)
          for (let v = 0; v < 5; v++) {
            await sleepImpl(Math.min(4000, rotaryDelayMs || 0));
            await kdCall(`WebApi/NewTaskIos/recordNum?action=${encodeURIComponent(String(daily.reward_action))}`, { method: "GET" });
          }
          await sleepImpl(Math.min(500, rotaryDelayMs || 0));
          const vReward = await kdCall(`WebApi/NewTaskIos/sendTwentyScore?action=${encodeURIComponent(String(daily.reward_action))}`, { method: "GET" });
          if (vReward && Number(vReward.status) === 1 && Number(vReward.score) > 0) {
            gained += Number(vReward.score);
            details.push(`福利视频+${Number(vReward.score)}`);
          }
        }
      }
    }
  }

  // 4b. Early-morning PunchCard challenge (sign up at 09:00-23:59 BJ, check in whenever window status === 3)
  if (punchCard) {
    const pcQuery = auth.canonical.replace(/^&/, "");
    const pcMain = await kdCall(`WebApi/PunchCard/getMainData?${pcQuery}`, { method: "GET" });
    if (!pcMain) {
      details.push("打卡查询无响应");
    } else if (Number(pcMain.code) !== 1 || !pcMain.data || !pcMain.data.user) {
      const pcMsg = sanitizeLabel(String(pcMain.msg || pcMain.message || ""));
      details.push(`打卡查询异常(code=${pcMain.code ?? "?"}${pcMsg ? "," + pcMsg : ""})`);
    } else {
      const pcStatus = Number(pcMain.data.user.status);
      const bjHour = beijingHour(nowImpl());
      if (pcStatus === 3) {
        const doRes = await kdCall("WebApi/PunchCard/doCard?", { method: "POST" });
        if (doRes && Number(doRes.code) === 1) {
          details.push("早起打卡成功");
          await sleepImpl(Math.min(1000, rotaryDelayMs || 0));
          const shStart = await kdCall("WebApi/PunchCard/shareStart?", { method: "POST" });
          if (shStart && Number(shStart.code) === 1) {
            await sleepImpl(Math.min(2000, rotaryDelayMs || 0));
            const shEnd = await kdCall("WebApi/PunchCard/shareEnd?", { method: "POST" });
            if (shEnd && Number(shEnd.code) === 1 && shEnd.data && Number(shEnd.data.score) > 0) {
              const sPts = Number(shEnd.data.score);
              gained += sPts;
              details.push(`打卡分享+${sPts}`);
            }
          }
        } else {
          const doMsg = sanitizeLabel(String((doRes && (doRes.msg || doRes.message)) || ""));
          details.push(`早起打卡失败(${doMsg || ("code=" + (doRes ? doRes.code : "null"))})`);
        }
      } else if (pcStatus === 0 && bjHour >= 9 && (startScore === null || startScore >= 1000)) {
        const upRes = await kdCall("WebApi/PunchCard/signUp", { method: "POST" });
        if (upRes && Number(upRes.code) === 1) {
          details.push("早起打卡已报名(明早自动打卡)");
        } else {
          const upMsg = sanitizeLabel(String((upRes && (upRes.msg || upRes.message)) || ""));
          details.push(`打卡报名失败(${upMsg || ("code=" + (upRes ? upRes.code : "null"))})`);
        }
      } else if (pcStatus === 2) {
        details.push("早起打卡待明早打卡");
      } else if (pcStatus !== 0) {
        details.push(`打卡状态(${pcStatus})`);
      }
    }
  }

  // 5. Hourly red-packet chest + share article reward
  const boxRes = await kdCall("WebApi/invite/openHourRed", { method: "POST" });
  if (boxRes && Number(boxRes.code) === 1 && boxRes.data && Number(boxRes.data.score) > 0) {
    const pts = Number(boxRes.data.score);
    gained += pts;
    details.push(`时段宝箱+${pts}`);
    await kdCall("WebApi/invite/shareEnd", { method: "POST" });
    const artList = await kdCall("WebApi/ArticleTop/listsNewTag", { method: "POST" });
    if (artList && Number(artList.status) === 1 && artList.data && Array.isArray(artList.data.items)) {
      const targetArt = artList.data.items.find(a => a && String(a.status) === "1" && a.id);
      if (targetArt) {
        const sRes = await kdCall("WebApi/ShareNew/getShareArticleReward", {
          method: "POST",
          body: `${auth.canonical}&article_id=${encodeURIComponent(String(targetArt.id))}`
        });
        if (sRes && Number(sRes.status) === 1 && sRes.data && Number(sRes.data.score) > 0) {
          gained += Number(sRes.data.score);
          details.push(`分享+${Number(sRes.data.score)}`);
        }
      }
    }
  }

  // 6. Task-center ad video & optional read-body tasks (game video + 1 quick read)
  const adRes = await kdCall("taskCenter/getAdVideoReward", { method: "POST", body: "type=taskCenter" });
  if (adRes && Number(adRes.status) === 1 && Number(adRes.score) > 0) {
    const pts = Number(adRes.score);
    gained += pts;
    details.push(`视频任务+${pts}`);
  }
  if (firstReadBody) {
    const gRes = await baerttPost("Game/GameVideoReward.json", firstReadBody);
    if (gRes && gRes.success === true && gRes.items && Number(gRes.items.score) > 0) {
      const pts = Number(gRes.items.score);
      gained += pts;
      details.push(`激励视频+${pts}`);
    }
    const rRes = await baerttPost("article/complete.json", firstReadBody);
    if (rRes && rRes.items && Number(rRes.items.read_score) > 0) {
      const pts = Number(rRes.items.read_score);
      gained += pts;
      details.push(`阅读+${pts}`);
    }
  }

  // 7. Rotary wheel spins (with double-reward & chest reward)
  let rotaryGained = 0;
  let rotarySpins = 0;
  for (let k = 0; k < rotaryCount; k++) {
    if (k > 0 && rotaryDelayMs > 0) await sleepImpl(rotaryDelayMs);
    const rRes = await kdCall(`WebApi/RotaryTable/turnRotary?_=${nowImpl()}&`, { method: "POST", body: auth.canonical });
    if (!rRes || Number(rRes.status) !== 1 || !rRes.data) break;
    rotarySpins++;
    const pts = Number(rRes.data.score) || 0;
    rotaryGained += pts;
    const remainTurn = Number(rRes.data.remainTurn);
    const doubleNum = Number(rRes.data.doubleNum) || 0;
    if (pts > 0 && doubleNum > 0) {
      if (rotaryDelayMs > 0) await sleepImpl(rotaryDelayMs);
      const dRes = await kdCall(`WebApi/RotaryTable/toTurnDouble?_=${nowImpl()}&`, { method: "POST", body: auth.canonical });
      if (dRes && dRes.data && Number(dRes.data.is_double) === 1 && Number(dRes.data.score) > 0) {
        rotaryGained += Number(dRes.data.score);
      }
    }
    if (Array.isArray(rRes.data.chestOpen) && Number.isFinite(remainTurn)) {
      const doneTurns = 100 - remainTurn;
      for (let c = 0; c < Math.min(4, rRes.data.chestOpen.length); c++) {
        const chest = rRes.data.chestOpen[c];
        if (chest && doneTurns >= Number(chest.times) && Number(chest.received) === 0) {
          const cRes = await kdCall(`WebApi/RotaryTable/chestReward?_=${nowImpl()}&`, {
            method: "POST",
            body: `${auth.canonical}&num=${c + 1}`
          });
          if (cRes && Number(cRes.status) === 1 && cRes.data && Number(cRes.data.score) > 0) {
            rotaryGained += Number(cRes.data.score);
          }
        }
      }
    }
  }
  if (rotaryGained > 0) {
    gained += rotaryGained;
    details.push(`转盘(${rotarySpins}次)+${rotaryGained}`);
  }

  // 7b. CommonReward/toGetReward.json replay (runs AFTER rotary spins so 100/100 & other App task rewards can be claimed in the same run)
  if (eggList.length > 0 && eggCount > 0) {
    const toRun = Math.min(eggList.length, eggCount);
    const startIdx = eggList.length > toRun ? beijingHour(nowImpl()) % eggList.length : 0;
    let rewardPts = 0;
    let rewardOk = 0;
    let rewardEnc = 0;
    let rewardHits = 0;
    const rewardLens = [];
    for (let e = 0; e < toRun; e++) {
      if (e > 0 && rotaryDelayMs > 0) await sleepImpl(Math.min(2000, rotaryDelayMs));
      const payload = eggList[(startIdx + e) % eggList.length];
      const eRes = await appRewardPost(payload);
      if (!eRes.ok) continue;
      const ej = eRes.json;
      if (ej) {
        const pts = Number(
          (ej.items && (ej.items.score ?? ej.items.gold ?? ej.items.reward)) ??
          (ej.data && (ej.data.score ?? ej.data.gold ?? ej.data.reward)) ??
          ej.score ?? 0
        ) || 0;
        if (pts > 0) {
          rewardPts += pts;
          rewardOk++;
        } else if (ej.success === true || String(ej.error_code) === "0" || Number(ej.status) === 1) {
          rewardOk++;
        }
      } else {
        rewardEnc++;
        if (eRes.textLen >= 250) rewardHits++;
        if (eRes.textLen > 0) rewardLens.push(`${eRes.textLen}B`);
      }
    }
    if (rewardPts > 0) {
      gained += rewardPts;
      details.push(`通用领奖(${rewardOk}次)+${rewardPts}`);
    } else if (rewardEnc > 0 || rewardOk > 0) {
      const totalSub = rewardEnc + rewardOk;
      const lenNote = rewardLens.length ? `,响应${rewardLens.join("/")}` : "";
      if (rewardHits > 0) {
        details.push(`通用领奖(命中${rewardHits}/${totalSub}${lenNote})`);
      } else {
        details.push(`通用领奖(已提交${totalSub}次${lenNote})`);
      }
    }
  }

  // 8. Fetch today's balance summary
  let todayTotal = null;
  const balRes = await kdCall(`wap/user/balance?${auth.canonical}`, { method: "GET" });
  if (balRes && Number(balRes.status) === 0 && Array.isArray(balRes.history) && balRes.history[0] && balRes.history[0].score !== undefined) {
    todayTotal = Number(balRes.history[0].score);
  }

  return {
    state: (signedNow || gained > 0) ? "signed" : "already-signed",
    signed: true,
    signDay: signedNow && signDay !== null ? signDay + 1 : signDay,
    score: startScore !== null ? startScore + gained : null,
    cash,
    gained,
    todayTotal: Number.isFinite(todayTotal) ? todayTotal : null,
    details
  };
}

function formatSummaryLine(result) {
  const parts = [];
  if (result.state === "checked") {
    parts.push("中青看点凭据有效；今日" + (result.signed ? "已签到" : "未签到") + "（仅检查）");
  } else if (result.gained > 0) {
    parts.push(`中青看点任务完成，本次 +${result.gained} 青豆`);
  } else {
    parts.push("中青看点今日已完成");
  }
  if (result.details && result.details.length) parts.push(result.details.join(" / "));
  if (result.todayTotal !== null) parts.push(`今日合计 ${result.todayTotal} 青豆`);
  if (result.score !== null) parts.push(`总青豆 ${result.score}` + (result.cash ? `（约 ${result.cash} 元）` : ""));
  return parts.join("；");
}

async function checkinAll({
  env = process.env,
  envName = "YOUTH_HEADER",
  scanPrefix = true,
  readEnvName = "",
  timeEnvName = "",
  eggEnvName = "",
  checkOnly = false,
  punchCard = true,
  eggCount = 0,
  rotaryCount = 10,
  rotaryDelayMs = 8000,
  fetchImpl = globalThis.fetch,
  sleepImpl = defaultSleep,
  nowImpl = Date.now,
  timeoutMs = 15000
} = {}) {
  const names = collectHeaderEnvNames(env, { envName, scanPrefix });
  if (!names.length) {
    throw new Error(`未配置中青看点 ${envName}，请在 Loon 开启中青看点采集后进入任务中心`);
  }
  const accounts = [];
  for (let i = 0; i < names.length; i++) {
    const slot = names[i];
    if (i > 0 && rotaryDelayMs > 0) await sleepImpl(Math.min(3000, rotaryDelayMs));
    try {
      const result = await checkin({
        header: env[slot],
        readBody: resolvePairedEnv(env, slot, "YOUTH_READ", names.length === 1 ? readEnvName : ""),
        timeBody: resolvePairedEnv(env, slot, "YOUTH_TIME", names.length === 1 ? timeEnvName : ""),
        eggBody: [
          resolvePairedEnv(env, slot, "YOUTH_REWARD", ""),
          resolvePairedEnv(env, slot, "YOUTH_EGG", names.length === 1 ? eggEnvName : "")
        ].filter(Boolean).join("&"),
        checkOnly,
        punchCard,
        eggCount,
        rotaryCount,
        rotaryDelayMs,
        fetchImpl,
        sleepImpl,
        nowImpl,
        timeoutMs,
        envName: slot
      });
      accounts.push({ envName: slot, status: "ok", result, message: formatSummaryLine(result) });
    } catch (error) {
      accounts.push({ envName: slot, status: "failed", result: null, message: error && error.message ? error.message : String(error) });
    }
  }
  const okCount = accounts.filter(a => a.status === "ok").length;
  const failedCount = accounts.length - okCount;
  const totalGained = accounts.reduce((sum, a) => sum + (a.result ? a.result.gained : 0), 0);
  return { totalAccounts: accounts.length, okCount, failedCount, totalGained, accounts };
}

const USAGE = "用法：node scripts/youth-checkin.cjs [--check] [--egg 2] [--rotary 10] [--rotary-delay-ms 8000] [--no-punch-card] [--env 变量名] [--no-scan] [--read-env 变量名] [--time-env 变量名] [--egg-env 变量名] [--json]";

module.exports = { checkin, checkinAll, collectHeaderEnvNames, parseYouthHeader, parseReadBodies, resolvePairedEnv, parseCliArgs, formatSummaryLine };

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
      checkinAll({
        env: process.env,
        envName: options.envName,
        scanPrefix: options.scanPrefix,
        readEnvName: options.readEnvName,
        timeEnvName: options.timeEnvName,
        eggEnvName: options.eggEnvName,
        checkOnly: options.checkOnly,
        punchCard: options.punchCard,
        eggCount: options.eggCount,
        rotaryCount: options.rotaryCount,
        rotaryDelayMs: options.rotaryDelayMs
      }).then(report => {
        if (options.json) {
          console.log(JSON.stringify(report));
        } else if (report.totalAccounts === 1) {
          const item = report.accounts[0];
          if (item.status === "ok") console.log(item.message);
          else console.error(item.message);
        } else {
          console.log(`中青看点多账号任务（成功 ${report.okCount}/${report.totalAccounts}，合计 +${report.totalGained} 青豆）`);
          for (const item of report.accounts) {
            console.log(`[${item.status === "ok" ? "OK" : "FAIL"}] ${item.envName}: ${item.message}`);
          }
        }
        if (report.failedCount > 0) process.exitCode = 1;
      }).catch(error => {
        if (options.json) console.error(JSON.stringify({ error: error.message, envName: options.envName }));
        else console.error(error.message);
        process.exitCode = 1;
      });
    }
  }
}

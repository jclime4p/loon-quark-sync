"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const alipan = require("../scripts/alipan-checkin.cjs");
const cloud189 = require("../scripts/cloud189-checkin.cjs");
const netease = require("../scripts/netease-checkin.cjs");
const sf = require("../scripts/sf-checkin.cjs");
const oppo = require("../scripts/oppo-checkin.cjs");
const youth = require("../scripts/youth-checkin.cjs");
const youthRead = require("../scripts/youth-read.cjs");
const bilibili = require("../scripts/bilibili-checkin.cjs");
const tieba = require("../scripts/tieba-checkin.cjs");
const skland = require("../scripts/skland-checkin.cjs");
const v2ex = require("../scripts/v2ex-checkin.cjs");

function mockJsonFetch(queue) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, ...options });
      const item = queue.shift();
      assert.ok(item, "unexpected extra fetch to " + url);
      if (item.throwError) throw item.throwError;
      const status = item.status ?? 200;
      const hdrs = new Map(Object.entries(item.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: name => hdrs.get(name.toLowerCase()) ?? null },
        json: async () => item.json,
        text: async () => item.text ?? JSON.stringify(item.json ?? {})
      };
    }
  };
}

// --- Alipan ---
test("alipan: check-only refreshes token and verifies user without calling sign_in_list", async () => {
  const f = mockJsonFetch([
    { json: { access_token: "acc-1", refresh_token: "ref-token-1234567890" } },
    { json: { user_id: "u123" } }
  ]);
  const res = await alipan.checkin({ refreshToken: "ref-token-1234567890", checkOnly: true, fetchImpl: f.fetchImpl });
  assert.equal(res.state, "checked");
  assert.equal(res.tokenRotated, false);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1].url.includes("/v2/user/get"));
});

test("alipan: signs in, claims today's reward (or all with claimAll), detects token rotation", async () => {
  const f = mockJsonFetch([
    { json: { access_token: "acc-2", refresh_token: "new-ref-token-999999" } },
    {
      json: {
        success: true,
        result: {
          signInCount: 3,
          signInLogs: [
            { day: 1, status: "normal", isReward: true },
            { day: 2, status: "normal", isReward: false },
            { day: 3, status: "normal", isReward: false }
          ]
        }
      }
    },
    { json: { success: true, result: { name: "500MB容量", description: "永久" } } }
  ]);
  const res = await alipan.checkin({ refreshToken: "old-ref-token-123456", fetchImpl: f.fetchImpl });
  assert.equal(res.state, "signed");
  assert.equal(res.signInCount, 3);
  assert.deepEqual(res.claimedDays, [3]);
  assert.equal(res.tokenRotated, true);
  assert.match(alipan.formatSummaryLine(res), /500MB容量/);
  assert.ok(!alipan.formatSummaryLine(res).includes("new-ref-token"));
});

test("alipan: rejects multi-account / invalid tokens before network", async () => {
  for (const bad of [undefined, "short", "tok12345678901234\ntok2", "tok12345678901234&&tok2"]) {
    await assert.rejects(alipan.checkin({ refreshToken: bad, fetchImpl: () => { throw new Error("no net"); } }));
  }
});

test("alipan: degrades gracefully when sign_in_reward returns 403 Forbidden after check-in succeeded", async () => {
  const f = mockJsonFetch([
    { json: { access_token: "acc_tok", refresh_token: "valid_refresh_token_123456" } },
    {
      json: {
        success: true,
        result: {
          signInCount: 5,
          signInLogs: [{ day: 5, status: "normal", isReward: false }]
        }
      }
    },
    { status: 403, json: { code: "Forbidden", message: "请升级最新客户端访问" } }
  ]);
  const res = await alipan.checkin({ refreshToken: '"valid_refresh_token_123456"', fetchImpl: f.fetchImpl });
  assert.equal(res.state, "signed-pending-claim");
  assert.equal(res.signInCount, 5);
  assert.equal(res.rewardClientBlocked, true);
  assert.match(alipan.formatSummaryLine(res), /本月累计 5 天.*403 Forbidden/);
});

// --- Bilibili ---
test("bilibili: checks nav, verifies daily login and signs manga by default (handles HTTP 400 duplicate), supports opt-in live", async () => {
  const f = mockJsonFetch([
    { json: { code: 0, data: { isLogin: true, level_info: { current_level: 6 }, money: 123, vipStatus: 1 } } },
    { json: { code: 0, data: { login: true } } },
    { json: { code: 0, data: { status: 0, day_count: 10 } } },
    { json: { code: 0, data: {} } }
  ]);
  const res = await bilibili.checkin({ cookie: "SESSDATA=fake; bili_jct=csrf", fetchImpl: f.fetchImpl });
  assert.equal(res.state, "signed");
  assert.equal(res.dailyLogin, true);
  assert.equal(res.live, null);
  assert.equal(res.manga.state, "signed");
  assert.equal(res.manga.dayCount, 11);
  assert.equal(f.calls.length, 4);
  const line = bilibili.formatSummaryLine(res);
  assert.match(line, /LV6/);
  assert.match(line, /大会员/);
  assert.match(line, /主站每日登录 \+5 经验/);
  assert.match(line, /漫画：签到成功 累计 11 天/);

  // Duplicate ClockIn returning HTTP 400 invalid_argument is treated as already-signed
  const fDup = mockJsonFetch([
    { json: { code: 0, data: { isLogin: true, level_info: { current_level: 6 }, money: 123, vipStatus: 0 } } },
    { json: { code: 0, data: { login: true } } },
    { json: { code: 0, data: { status: 0, day_count: 10 } } },
    { status: 400, json: { code: "invalid_argument", msg: "clockin is duplicate" } }
  ]);
  const resDup = await bilibili.checkin({ cookie: "SESSDATA=fake; bili_jct=csrf", fetchImpl: fDup.fetchImpl });
  assert.equal(resDup.state, "already-signed");
  assert.equal(resDup.manga.state, "already-signed");
});

test("bilibili: check-only and HTTP 412 risk control behave safely", async () => {
  const f = mockJsonFetch([
    { json: { code: 0, data: { isLogin: true, level_info: { current_level: 5 }, money: 50, vipStatus: 0 } } },
    { json: { code: 0, data: { login: true } } },
    { json: { code: 0, data: { status: 1, day_count: 2 } } }
  ]);
  const res = await bilibili.checkin({ cookie: "SESSDATA=a; bili_jct=b", checkOnly: true, fetchImpl: f.fetchImpl });
  assert.equal(res.state, "checked");
  assert.equal(f.calls.length, 3);

  const f412 = mockJsonFetch([{ status: 412, json: {} }]);
  await assert.rejects(bilibili.checkin({ cookie: "SESSDATA=a; bili_jct=b", fetchImpl: f412.fetchImpl }), /412/);
});

// --- Tieba ---
test("tieba: signs unsigned forums with bare BDUSS or Cookie and stops cleanly on captcha", async () => {
  const sleeps = [];
  const f = mockJsonFetch([
    { json: { is_login: 1, tbs: "tbs123" } },
    {
      json: {
        no: 0,
        data: {
          like_forum: [
            { forum_name: "已签吧", is_sign: 1 },
            { forum_name: "前端", is_sign: 0 },
            { forum_name: "编程", is_sign: 0 }
          ]
        }
      }
    },
    { json: { no: 0 } },
    { json: { no: 1101 } }
  ]);
  const res = await tieba.checkin({
    cookie: "fake_bduss_1234567890",
    delayMs: 100,
    fetchImpl: f.fetchImpl,
    sleepImpl: async ms => { sleeps.push(ms); }
  });
  assert.equal(res.state, "signed");
  assert.equal(res.signedNow, 1);
  assert.equal(res.alreadySigned, 2);
  assert.deepEqual(sleeps, [100]);
  assert.ok(f.calls[2].headers.Cookie.startsWith("BDUSS="));

  const fCap = mockJsonFetch([
    { json: { is_login: 1, tbs: "tbs123" } },
    { json: { no: 0, data: { like_forum: [{ forum_name: "A", is_sign: 0 }] } } },
    { json: { no: 2150040 } }
  ]);
  await assert.rejects(
    tieba.checkin({ cookie: "BDUSS=fake_bduss_1234567890", delayMs: 0, fetchImpl: fCap.fetchImpl }),
    /验证码风控/
  );
});

// --- Skland ---
test("skland: computes deterministic HMAC-SHA256 + MD5 signature", () => {
  const sig = skland.signSklandRequest({
    path: "/api/v1/game/attendance",
    queryOrBody: '{"gameId":"1","uid":"123456"}',
    signToken: "secret-key",
    timestamp: 1700000000,
    did: ""
  });
  const headerCA = JSON.stringify({ platform: "3", timestamp: "1700000000", dId: "", vName: "1.0.0" });
  const expectedHmac = crypto.createHmac("sha256", "secret-key").update("/api/v1/game/attendance" + '{"gameId":"1","uid":"123456"}' + "1700000000" + headerCA).digest("hex");
  const expectedSign = crypto.createHash("md5").update(expectedHmac).digest("hex");
  assert.equal(sig.sign, expectedSign);
});

test("skland: exchanges token, signs arknights roles, masks UID in summary", async () => {
  const f = mockJsonFetch([
    { json: { status: 0, data: { code: "grant-code" } } },
    { json: { code: 0, data: { cred: "cred-val", token: "sign-token" } } },
    {
      json: {
        code: 0,
        data: {
          list: [
            { appCode: "arknights", bindingList: [{ uid: "987654321", channelMasterId: "1" }] }
          ]
        }
      }
    },
    { json: { code: 0, data: { calendar: [{ available: true, done: false }] } } },
    { json: { code: 0, data: { awards: [{ resource: { name: "龙门币" } }] } } }
  ]);
  const res = await skland.checkin({
    token: "hg-token-1234567890",
    fetchImpl: f.fetchImpl,
    nowSec: () => 1700000000
  });
  assert.equal(res.state, "signed");
  assert.equal(res.roles[0].uid, "***4321");
  assert.equal(res.roles[0].awardsCount, 1);
  assert.ok(!skland.formatSummaryLine(res).includes("987654321"));
  assert.ok(f.calls[4].headers.sign);
  assert.equal(f.calls[4].headers.cred, "cred-val");
});

// --- V2EX ---
test("v2ex: redeems once token, accepts safe same-origin 302, verifies signed status", async () => {
  const f = mockJsonFetch([
    { text: '<input onclick="location.href=\'/mission/daily/redeem?once=54321\'">' },
    { status: 302, headers: { location: "/mission/daily" }, text: "" },
    { text: "每日登录奖励已领取；已连续登录 12 天" }
  ]);
  const res = await v2ex.checkin({ cookie: "A2=fake-a2", fetchImpl: f.fetchImpl });
  assert.equal(res.state, "signed");
  assert.equal(res.consecutiveDays, 12);
  assert.equal(f.calls[1].url, "https://www.v2ex.com/mission/daily/redeem?once=54321");
  assert.match(v2ex.formatSummaryLine(res), /已连续登录 12 天/);
});

test("v2ex: stops cleanly on Cloudflare challenge, cross-host redirect or expired session", async () => {
  const fCf = mockJsonFetch([{ status: 403, headers: { "cf-mitigated": "challenge" }, text: "Just a moment..." }]);
  await assert.rejects(v2ex.checkin({ cookie: "A2=fake", fetchImpl: fCf.fetchImpl }), /安全验证或拦截/);

  const fEvil = mockJsonFetch([
    { text: "/mission/daily/redeem?once=111" },
    { status: 302, headers: { location: "https://evil.example/steal" }, text: "" }
  ]);
  await assert.rejects(v2ex.checkin({ cookie: "A2=fake", fetchImpl: fEvil.fetchImpl }), /非预期重定向/);

  const fLogin = mockJsonFetch([{ status: 302, headers: { location: "/signin?next=/mission/daily" }, text: "" }]);
  await assert.rejects(v2ex.checkin({ cookie: "A2=fake", fetchImpl: fLogin.fetchImpl }), /登录态已失效/);
});

// --- Cloud189 ---
test("cloud189: verifies session, signs in, reports bonus MB and supports bare COOKIE_LOGIN_USER", async () => {
  const f = mockJsonFetch([
    { json: { sessionKey: "sk-123" } },
    { json: { isSign: false, netdiskBonus: 20 } }
  ]);
  const res = await cloud189.checkin({ cookie: "fake_login_user_token_1234", fetchImpl: f.fetchImpl, nowImpl: () => 1700000000000 });
  assert.equal(res.state, "signed");
  assert.equal(res.bonusMb, 20);
  assert.ok(f.calls[0].headers.Cookie.startsWith("COOKIE_LOGIN_USER="));
  assert.match(cloud189.formatSummaryLine(res), /获得空间 20 MB/);

  const fCheck = mockJsonFetch([{ json: { sessionKey: "sk-123" } }]);
  const checked = await cloud189.checkin({ cookie: "COOKIE_LOGIN_USER=abc1234567890", checkOnly: true, fetchImpl: fCheck.fetchImpl });
  assert.equal(checked.state, "checked");
  assert.equal(fCheck.calls.length, 1);
});

// --- NetEase Cloud Music ---
test("netease: weapiEncrypt outputs valid AES params and 256-char RSA encSecKey; signs mobile & web", async () => {
  const enc = netease.weapiEncrypt({ type: 0 }, "1234567890abcdef");
  assert.ok(enc.params.length > 16);
  assert.match(enc.encSecKey, /^[0-9a-f]{256}$/);

  const f = mockJsonFetch([
    { json: { code: 200, account: { id: 1, vipType: 11 }, profile: { nickname: "n" } } },
    { json: { code: 200, point: 3 } },
    { json: { code: -2 } }
  ]);
  const res = await netease.checkin({ cookie: "MUSIC_U=fake_music_u_123456; __csrf=csrf1", fetchImpl: f.fetchImpl });
  assert.equal(res.state, "signed");
  assert.equal(res.pointsGained, 3);
  assert.equal(res.mobile.state, "signed");
  assert.equal(res.web.state, "already-signed");
  assert.match(netease.formatSummaryLine(res), /VIP.*共 \+3 积分/);
});

// --- SF Express ---
test("sf: computes deterministic MD5 signature, signs with Cookie or official URL and rejects foreign URL", async () => {
  const sig = sf.makeSignHeaders(1700000000000);
  const expected = crypto.createHash("md5").update("token=wwesldfs29aniversaryvdld29&timestamp=1700000000000&sysCode=MCS-MIMP-CORE").digest("hex");
  assert.equal(sig.signature, expected);

  const f = mockJsonFetch([
    { json: { success: true, obj: { hasFinishSign: 0, countDay: 5, integralTaskSignPackageVOList: [{ id: 1 }] } } }
  ]);
  const res = await sf.checkin({ credential: "sessionId=sf-sess-123", fetchImpl: f.fetchImpl, nowImpl: () => 1700000000000 });
  assert.equal(res.state, "signed");
  assert.equal(res.countDay, 5);
  assert.equal(res.packetsCount, 1);
  assert.equal(f.calls[0].headers.signature, expected);
  assert.match(sf.formatSummaryLine(res), /累计签到 5 天/);

  assert.throws(() => sf.parseCredential("https://evil.example/mcs-mimp/share"), /顺丰官方/);
});

// --- OPPO Mall ---
test("oppo: queries sign-in detail, signs in when unsigned, auto-discovers activityId and rejects missing auth", async () => {
  const f = mockJsonFetch([
    { json: { code: 200, data: { todaySignIn: false, signInDayNum: 3 } } },
    { json: { code: 200, data: { awardValue: 10, awardName: "积分", signInDayNum: 4 } } }
  ]);
  const res = await oppo.checkin({
    credential: "NEWOPPOSID=sid_fake_123; openid=wx_oid_1; activityId=1838147945355288576; s_channel=program_wx",
    fetchImpl: f.fetchImpl
  });
  assert.equal(res.state, "signed");
  assert.equal(res.signDays, 4);
  assert.equal(res.award, "积分 +10");
  assert.equal(f.calls[0].headers.NEWOPPOSID, "sid_fake_123");
  assert.equal(f.calls[0].headers.openid, "wx_oid_1");
  assert.match(oppo.formatSummaryLine(res), /OPPO 商城签到成功；奖励：积分 \+10；累计 4 天/);

  assert.equal(oppo.extractActivityIdFromHtml('{"activityId":"1900123456789012345"}'), "1900123456789012345");
  assert.throws(() => oppo.parseCredential("openid=wx1; activityId=123456"), /NEWOPPOSID 或 TOKENSID/);
});

// --- Zhongqing Kandian (Youth) ---
test("youth: signs in, claims timed packet/hourly box/ad video/rotary and reads balance", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", headers: options.headers || {}, body: options.body });
    const ok = json => ({ ok: true, status: 200, json: async () => json });
    if (url.includes("NewTaskIos/getSign")) {
      return ok({ status: 1, data: { is_sign: false, sign_day: 2, user: { score: 1000, money: "1.50" } } });
    }
    if (url.includes("NewTaskIos/sign")) return ok({ status: 1, score: 50, nextScore: 60 });
    if (url.includes("mission/msgRed.json")) return ok({ success: true, items: { score: 20 } });
    if (url.includes("bereadExtraList")) return ok({ status: 1, data: { taskList: [{ name: "计时红包", status: 1, score: 30 }] } });
    if (url.includes("TimePacket/getReward")) return ok({ code: 1, data: { score: 30 } });
    if (url.includes("getTaskList")) {
      return ok({
        status: 1,
        list: {
          daily: [
            { status: "1", action: "a1", reward_action: "r1", title: "分享" },
            { status: "0", id: "10", reward_action: "ad_vid_10", title: "看福利视频" }
          ]
        }
      });
    }
    if (url.includes("recordNum")) return ok({ status: 1 });
    if (url.includes("getFriendActiveList")) return ok({ error_code: 0, data: { active_list: [] } });
    if (url.includes("sendTwentyScore?action=ad_vid_10")) return ok({ status: 1, score: 150 });
    if (url.includes("sendTwentyScore")) return ok({ status: 1, score: 40 });
    if (url.includes("openHourRed")) return ok({ code: 1, data: { score: 25, time: 3600 } });
    if (url.includes("invite/shareEnd")) return ok({ code: 1 });
    if (url.includes("listsNewTag")) return ok({ status: 1, data: { items: [] } });
    if (url.includes("getAdVideoReward")) return ok({ status: 1, score: 15 });
    if (url.includes("GameVideoReward.json")) return ok({ success: true, items: { score: 10 } });
    if (url.includes("article/complete.json")) return ok({ error_code: "0", items: { read_score: 35 } });
    if (url.includes("turnRotary")) return ok({ status: 1, data: { score: 12, remainTurn: 99, doubleNum: 0, chestOpen: [] } });
    if (url.includes("wap/user/balance")) return ok({ status: 0, history: [{ score: 237 }] });
    return ok({ status: 0 });
  };

  const res = await youth.checkin({
    header: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
    readBody: "p=article_body_1&p=article_body_2",
    rotaryCount: 2,
    rotaryDelayMs: 0,
    fetchImpl,
    sleepImpl: async () => {}
  });
  assert.equal(res.state, "signed");
  assert.equal(res.gained, 50 + 20 + 30 + 40 + 150 + 25 + 15 + 10 + 35 + 24);
  assert.equal(res.todayTotal, 237);
  assert.match(youth.formatSummaryLine(res), /本次 \+399 青豆.*福利视频\+150.*今日合计 237 青豆/);
  assert.ok(calls[0].headers.Referer.includes("&uid=123456&cookie=ck_abc123&cookie_id=cid999"));

  // Multi-account checkinAll scans YOUTH_HEADER + YOUTH_HEADER_* automatically
  const multi = await youth.checkinAll({
    env: {
      YOUTH_HEADER: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
      YOUTH_HEADER_2: "&uid=654321&cookie=ck_def456&cookie_id=cid888"
    },
    rotaryCount: 1,
    rotaryDelayMs: 0,
    fetchImpl,
    sleepImpl: async () => {}
  });
  assert.equal(multi.totalAccounts, 2);
  assert.equal(multi.okCount, 2);

  // PunchCard: evening sign-up (23:05 BJ) & morning check-in + share (status=3)
  let signedUp = false, didCard = false;
  const pcFetch = async (url) => {
    const ok = json => ({ ok: true, status: 200, json: async () => json });
    if (url.includes("NewTaskIos/getSign")) return ok({ status: 1, data: { is_sign: true, sign_day: 3, user: { score: 2000, money: "2.00" } } });
    if (url.includes("PunchCard/getMainData")) return ok({ code: 1, data: { user: { status: signedUp ? 3 : 0 } } });
    if (url.includes("PunchCard/signUp")) { signedUp = true; return ok({ code: 1, msg: "ok" }); }
    if (url.includes("PunchCard/doCard")) { didCard = true; return ok({ code: 1, data: { card_time: "06:05" } }); }
    if (url.includes("PunchCard/shareStart")) return ok({ code: 1 });
    if (url.includes("PunchCard/shareEnd")) return ok({ code: 1, data: { score: 88 } });
    return ok({ status: 0 });
  };
  const nightMs = Date.UTC(2026, 11, 22, 15, 5, 0); // 23:05 Beijing
  const rNight = await youth.checkin({
    header: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
    rotaryCount: 0,
    rotaryDelayMs: 0,
    nowImpl: () => nightMs,
    fetchImpl: pcFetch,
    sleepImpl: async () => {}
  });
  assert.equal(signedUp, true);
  assert.ok(rNight.details.some(d => d.includes("早起打卡已报名")));

  const rMorning = await youth.checkin({
    header: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
    rotaryCount: 0,
    rotaryDelayMs: 0,
    fetchImpl: pcFetch,
    sleepImpl: async () => {}
  });
  assert.equal(didCard, true);
  assert.equal(rMorning.gained, 88);
  assert.ok(rMorning.details.includes("早起打卡成功"));

  // CommonReward/toGetReward.json replay: runs AFTER rotary spins, supports encrypted wkandian & plain baertt JSON
  const eggOrder = [];
  const eggFetch = async (url, options = {}) => {
    eggOrder.push({ url, body: options.body });
    if (url.includes("NewTaskIos/getSign")) return { ok: true, status: 200, json: async () => ({ status: 1, data: { is_sign: true, sign_day: 3, user: { score: 2000, money: "2.00" } } }) };
    if (url === "https://kandian.wkandian.com/V5/CommonReward/toGetReward.json") {
      const len = options.body && options.body.includes("22222") ? 364 : 128;
      return { ok: true, status: 200, text: async () => "x".repeat(len) };
    }
    if (url === "https://ios.baertt.com/v5/CommonReward/toGetReward.json") {
      return { ok: true, status: 200, json: async () => ({ success: true, items: { score: 35 } }) };
    }
    if (url.includes("getTaskList")) {
      return { ok: true, status: 200, json: async () => ({ status: 1, list: { daily: [{ status: "1", action: "", reward_action: "rotary_100", title: "抽奖赚" }] } }) };
    }
    if (url.includes("sendTwentyScore?action=rotary_100")) {
      return { ok: true, status: 200, json: async () => ({ status: 1, score: 200 }) };
    }
    if (url.includes("turnRotary")) {
      return { ok: true, status: 200, json: async () => ({ status: 1, data: { score: 10, remainTurn: 0, doubleNum: 0, chestOpen: [] } }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 0 }) };
  };
  const rEggEnc = await youth.checkinAll({
    env: {
      YOUTH_HEADER_E1: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
      YOUTH_EGG_E1: "zqkd_param=egg_enc_11111&zqkd_param=egg_enc_22222"
    },
    eggCount: 6,
    rotaryCount: 1,
    rotaryDelayMs: 0,
    punchCard: false,
    fetchImpl: eggFetch,
    sleepImpl: async () => {}
  });
  assert.equal(rEggEnc.okCount, 1);
  assert.equal(rEggEnc.accounts[0].result.gained, 210);
  assert.ok(rEggEnc.accounts[0].result.details.includes("通用领奖(命中1/2,响应128B/364B)"));
  assert.ok(rEggEnc.accounts[0].result.details.includes("抽奖赚+200"));
  const firstRewardIdx = eggOrder.findIndex(c => c.url.includes("toGetReward.json"));
  const rotaryIdx = eggOrder.findIndex(c => c.url.includes("turnRotary"));
  assert.ok(rotaryIdx > 0 && firstRewardIdx > rotaryIdx, "common reward replay must run after rotary spins");

  const rEggPlain = await youth.checkin({
    header: "&uid=123456&cookie=ck_abc123&cookie_id=cid999",
    eggBody: "p=egg_plain_11111",
    eggCount: 6,
    rotaryCount: 0,
    rotaryDelayMs: 0,
    punchCard: false,
    fetchImpl: eggFetch,
    sleepImpl: async () => {}
  });
  assert.equal(rEggPlain.gained, 235);
  assert.ok(rEggPlain.details.includes("通用领奖(1次)+35"));
  assert.equal(youth.parseCliArgs([], { YOUTH_EGG_COUNT: "0" }).eggCount, 0);
});

test("youth-read: batches articles with cursor, skips 200007 dead bodies and reports stay duration", async () => {
  const fetchImpl = async (url) => {
    const ok = json => ({ ok: true, status: 200, json: async () => json });
    if (url.includes("article/info/get.json?p=dead_art_0001")) return ok({ error_code: "200007", message: "invalid" });
    if (url.includes("article/info/get.json")) return ok({ error_code: 0, url: "https://x/123", description: "d", account: { name: "a" }, ctype: 0 });
    if (url.includes("article/complete.json")) return ok({ error_code: "0", items: { read_score: 40 } });
    if (url.includes("user/stay.json")) return ok({ error_code: 0, time: 1800 });
    return ok({});
  };
  const report = await youthRead.runBatchRead({
    env: {
      YOUTH_READ_A1: "p=dead_art_0001&p=live_art_0002&p=live_art_0003",
      YOUTH_TIME_A1: "p=stay_body_12345"
    },
    batch: 3,
    delayMs: 0,
    infoDelayMs: 0,
    stateFile: null,
    fetchImpl,
    sleepImpl: async () => {}
  });
  assert.equal(report.totalReads, 2);
  assert.equal(report.totalGained, 80);
  assert.equal(report.slots[0].deadMarked, 1);
  assert.equal(report.slots[0].stayMinutes, 30);
  assert.match(youthRead.formatSummaryLine(report), /\+80 青豆.*阅读时长 30 分钟/);
});

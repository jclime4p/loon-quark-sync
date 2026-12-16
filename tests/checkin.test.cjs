"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkin, credential, parseCliArgs, formatSummaryLine } = require("../quark-checkin.cjs");
const cookie = "__pus=fake; __puus=fake";

function mock(data) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, options) => {
      calls.push({ url, ...options });
      const item = data.shift();
      assert.ok(item, "unexpected additional request");
      if (item.throwError) throw item.throwError;
      const status = item.httpStatus || 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { getSetCookie: () => item.cookies || [] },
        json: async () => item.body || { status: 200, code: 0, data: item }
      };
    }
  };
}

test("check-only and already-signed paths never POST", async () => {
  for (const [checkOnly, signed] of [[true, false], [false, true]]) {
    const f = mock([{ cap_sign: { sign_daily: signed, sign_progress: 3, sign_target: 7, sign_daily_reward: 5242880 } }]);
    const result = await checkin({ cookie, checkOnly, fetchImpl: f.fetchImpl });
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].method, "GET");
    assert.equal(f.calls[0].headers.Referer, "https://pan.quark.cn/");
    assert.equal(result.state, checkOnly ? "checked" : "already-signed");
    assert.equal(result.signProgress, 3);
    assert.equal(result.signTarget, 7);
  }
});

test("signs once, carries rotated session cookie, verifies status and formats summary", async () => {
  const f = mock([
    { cap_sign: { sign_daily: false, sign_progress: 2, sign_target: 7 }, cookies: ["__puus=rotated; Path=/; Secure"] },
    { sign_daily_reward: 1048576 },
    {
      cap_sign: { sign_daily: true, sign_progress: 3, sign_target: 7, sign_daily_reward: 1048576 },
      use_capacity: 10737418240,
      total_capacity: 1099511627776,
      member_type: "88VIP"
    }
  ]);
  const result = await checkin({ cookie, fetchImpl: f.fetchImpl });
  assert.equal(result.state, "signed");
  assert.equal(result.rewardBytes, 1048576);
  assert.equal(result.cookieRotated, true);
  assert.equal(result.memberType, "88VIP");
  assert.deepEqual(f.calls.map(x => x.method), ["GET", "POST", "GET"]);
  assert.equal(f.calls[1].body, '{"sign_cyclic":true}');
  assert.ok(f.calls[1].headers.Cookie.includes("__puus=rotated"));
  assert.ok(f.calls.every(x => x.redirect === "error"));

  const summary = formatSummaryLine(result);
  assert.match(summary, /容量奖励 1\.00 MiB/);
  assert.match(summary, /周期进度 3\/7/);
  assert.match(summary, /10\.00 GiB \/ 1\.00 TiB/);
  assert.match(summary, /88VIP/);
});

test("failed login, HTTP errors, timeout and malformed state cannot trigger sign or leak secrets", async () => {
  for (const item of [
    { body: { status: 401, code: 31001, message: "secret" }, expected: /code=31001/ },
    { body: { status: 200, code: 0, data: {} }, expected: /未返回签到字段|状态结构已变更/ },
    { httpStatus: 401, expected: /鉴权失败（HTTP 401）/ },
    { httpStatus: 429, expected: /过于频繁（HTTP 429）/ },
    { throwError: Object.assign(new Error("timed out secret"), { name: "TimeoutError" }), expected: /请求超时/ }
  ]) {
    const f = mock([item]);
    await assert.rejects(
      checkin({ cookie, fetchImpl: f.fetchImpl }),
      error => item.expected.test(error.message) && !error.message.includes("secret")
    );
    assert.equal(f.calls.length, 1);
  }
});

test("untrusted member_type is ignored and never echoed", async () => {
  const f = mock([{ cap_sign: { sign_daily: true }, member_type: "INJECTED_SECRET" }]);
  const result = await checkin({ cookie, checkOnly: true, fetchImpl: f.fetchImpl });
  assert.equal(result.memberType, null);
  assert.ok(!formatSummaryLine(result).includes("INJECTED_SECRET"));
});

test("unconfirmed sign is a failure and never automatically repeated", async () => {
  const f = mock([{ cap_sign: { sign_daily: false } }, { sign_daily_reward: 0 }, { cap_sign: { sign_daily: false } }]);
  await assert.rejects(checkin({ cookie, fetchImpl: f.fetchImpl }), /未确认/);
  assert.equal(f.calls.length, 3);
});

test("rejects missing/multi-account/duplicate-auth credentials and allows benign duplicate non-auth keys", async () => {
  const parsed = credential("cna=first; __pus=a; __puus=b; cna=second");
  assert.equal(parsed.get("cna"), "first");
  assert.throws(() => credential("__pus=a; __puus=b; __pus=c"), /不合法或重复/);
  for (const value of [undefined, cookie + "\n" + cookie, cookie + "&&" + cookie]) {
    await assert.rejects(
      checkin({ cookie: value, fetchImpl: () => { throw new Error("should not execute"); } }),
      /单账号/
    );
  }
});

test("CLI argument parser supports --check, --env, QUARK_ENV_NAME, --json and rejects invalid args", () => {
  assert.deepEqual(parseCliArgs([], {}), { checkOnly: false, json: false, help: false, envName: "QUARK_COOKIE" });
  assert.deepEqual(parseCliArgs(["--check", "--json", "--env", "MY_QUARK"], {}), { checkOnly: true, json: true, help: false, envName: "MY_QUARK" });
  assert.deepEqual(parseCliArgs(["--env=ALT_COOKIE"], {}), { checkOnly: false, json: false, help: false, envName: "ALT_COOKIE" });
  assert.deepEqual(parseCliArgs([], { QUARK_ENV_NAME: "ENV_FROM_VAR" }), { checkOnly: false, json: false, help: false, envName: "ENV_FROM_VAR" });
  assert.equal(parseCliArgs(["-h"], {}).help, true);
  assert.throws(() => parseCliArgs(["--unknown"], {}), /未知参数/);
  assert.throws(() => parseCliArgs(["--env"], {}), /缺少环境变量名/);
  assert.throws(() => parseCliArgs(["--env", "BAD-NAME"], {}), /不合法/);
});

test("supports Quark mobile App kps/sign/vcode params and full URL credentials", async () => {
  const f = mock([
    { cap_sign: { sign_daily: false, sign_progress: 1, sign_target: 7 }, total_capacity: 100, use_capacity: 10, member_type: "VIP" },
    { sign_daily_reward: 2097152 },
    { cap_sign: { sign_daily: true, sign_progress: 2, sign_target: 7 }, total_capacity: 100, use_capacity: 10, member_type: "VIP" }
  ]);
  const res = await checkin({
    cookie: "kps=AA+BB==; sign=CC/DD==; vcode=1700000000; pr=UCBrowser; fr=ios",
    fetchImpl: f.fetchImpl
  });
  assert.equal(res.state, "signed");
  assert.equal(res.rewardBytes, 2097152);
  assert.match(f.calls[0].url, /kps=AA%2BBB%3D%3D&sign=CC%2FDD%3D%3D&vcode=1700000000/);
  assert.equal(f.calls[0].headers.Cookie, undefined);

  const parsedUrl = credential("https://drive-m.quark.cn/1/clouddrive/capacity/growth/info?pr=UCBrowser&fr=android&kps=k1&sign=s1&vcode=v1");
  assert.equal(parsedUrl.get("kps"), "k1");
  assert.equal(parsedUrl.get("sign"), "s1");
  assert.equal(parsedUrl.get("vcode"), "v1");
  assert.throws(() => credential("https://evil.example/info?kps=k1&sign=s1&vcode=v1"), /夸克官方网盘链接/);
});

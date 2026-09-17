"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkin } = require("../quark-checkin.cjs");
const cookie = "__pus=fake; __puus=fake";
function mock(data) {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => {
    calls.push({ url, ...options });
    const item = data.shift();
    assert.ok(item, "unexpected additional request");
    return { ok: true, status: 200, headers: { getSetCookie: () => item.cookies || [] },
      json: async () => item.body || { status: 200, code: 0, data: item } };
  } };
}
test("check-only and already-signed paths never POST", async () => {
  for (const [checkOnly, signed] of [[true, false], [false, true]]) {
    const f = mock([{ cap_sign: { sign_daily: signed } }]);
    const result = await checkin({ cookie, checkOnly, fetchImpl: f.fetchImpl });
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].method, "GET");
    assert.equal(result.state, checkOnly ? "checked" : "already-signed");
  }
});
test("signs once, carries rotated session cookie, verifies status after sign", async () => {
  const f = mock([{ cap_sign: { sign_daily: false }, cookies: ["__puus=rotated; Path=/; Secure"] },
    { sign_daily_reward: 1048576 }, { cap_sign: { sign_daily: true } }]);
  const result = await checkin({ cookie, fetchImpl: f.fetchImpl });
  assert.equal(result.state, "signed"); assert.equal(result.rewardBytes, 1048576);
  assert.deepEqual(f.calls.map(x => x.method), ["GET", "POST", "GET"]);
  assert.equal(f.calls[1].body, '{"sign_cyclic":true}');
  assert.ok(f.calls[1].headers.Cookie.includes("__puus=rotated"));
  assert.ok(f.calls.every(x => x.redirect === "error"));
});
test("failed login and malformed state cannot trigger sign", async () => {
  for (const body of [{ status: 401, code: 31001, message: "secret" }, { status: 200, code: 0, data: {} }]) {
    const f = mock([{ body }]);
    await assert.rejects(checkin({ cookie, fetchImpl: f.fetchImpl }), error => !error.message.includes("secret"));
    assert.equal(f.calls.length, 1);
  }
});
test("unconfirmed sign is a failure and never automatically repeated", async () => {
  const f = mock([{ cap_sign: { sign_daily: false } }, { sign_daily_reward: 0 }, { cap_sign: { sign_daily: false } }]);
  await assert.rejects(checkin({ cookie, fetchImpl: f.fetchImpl }), /未确认/);
  assert.equal(f.calls.length, 3);
});
test("rejects missing/multi-account credentials before network", async () => {
  for (const value of [undefined, cookie + "\n" + cookie, cookie + "&&" + cookie]) {
    await assert.rejects(checkin({ cookie: value, fetchImpl: () => { throw new Error("should not execute"); } }), /单账号/);
  }
});

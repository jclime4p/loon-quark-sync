"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const thermo = require("../scripts/thermo-checkin.cjs");

test("collectAccounts scans primary env, prefix envs, multiline and && entries, deduplicates tokens", () => {
  const accounts = thermo.collectAccounts({
    THERMO_TOKEN: "主号#Bearer tok-1\n副号#tok-2",
    THERMO_TOKEN_2: "Bearer tok-3&&手机2#tok-1",
    THERMO_TOKEN_10: "Bearer tok-10",
    UNRELATED: "ignored"
  });
  assert.deepEqual(
    accounts.map(a => [a.label, a.token]),
    [
      ["主号", "Bearer tok-1"],
      ["副号", "Bearer tok-2"],
      ["THERMO_TOKEN_2#1", "Bearer tok-3"],
      ["THERMO_TOKEN_10", "Bearer tok-10"]
    ]
  );
});

test("multi-account check-in isolates auth failures, persists hashed per-account ID usage and skips used IDs next run", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "thermo-state-"));
  const stateFile = path.join(tmpDir, "state.json");
  try {
    const postCallsByAuth = new Map();
    let poolCalls = 0;

    const fetchImpl = async (url, options = {}) => {
      const auth = options.headers.Authorization;
      if (url.endsWith("/weixin/member")) {
        if (auth === "Bearer expired-tok") {
          return { status: 200, text: async () => JSON.stringify({ code: 70001, msg: "No access rights" }) };
        }
        const memberId = auth === "Bearer acc1-tok" ? 1001 : 1002;
        return { status: 200, text: async () => JSON.stringify({ code: 200, data: { id: memberId, integral: 500 } }) };
      }
      if (url.includes("/weixin/app/list") || url.includes("/weixin/product/list")) {
        poolCalls++;
        return { status: 200, text: async () => '{"data":[{"id":101,"cate":1},{"id":102,"cate":1},{"id":103,"cate":1},{"id":104,"cate":1},{"id":105,"cate":1},{"id":106,"cate":1},{"id":107,"cate":1},{"id":108,"cate":1}]}' };
      }
      if (url.includes("/weixin/jifen/setIntegralScene")) {
        const parsed = new URL(url);
        const scene = Number(parsed.searchParams.get("sceneId"));
        const id = Number(parsed.searchParams.get("id"));
        const arr = postCallsByAuth.get(auth) || [];
        arr.push({ scene, id });
        postCallsByAuth.set(auth, arr);
        // Simulate acc1 hitting a duplicate on scene 4 id 101 -> should retry with 102!
        if (auth === "Bearer acc1-tok" && scene === 4 && id === 101) {
          return { status: 200, text: async () => JSON.stringify({ code: 10001, msg: "已经查看过该PDF" }) };
        }
        return { status: 200, text: async () => JSON.stringify({ code: 200, data: 10 }) };
      }
      throw new Error("unexpected url: " + url);
    };

    const env = {
      THERMO_TOKEN: "账号1#Bearer acc1-tok",
      THERMO_TOKEN_2: "失效号#Bearer expired-tok",
      THERMO_TOKEN_3: "账号3#Bearer acc3-tok"
    };

    const r1 = await thermo.checkin({
      env,
      delayMs: 0,
      accountDelayMs: 0,
      stateFile,
      fetchImpl,
      nowImpl: () => 1000000
    });

    assert.equal(r1.totalAccounts, 3);
    assert.equal(r1.okCount, 2);
    assert.equal(r1.failedCount, 1);
    assert.equal(r1.totalGained, 180);
    assert.equal(poolCalls, 2); // Refreshed once across all accounts!
    assert.equal(r1.stateSaved, true);

    // Verify acc1 retried scene 4: 101 (duplicate) -> 102 (success).
    const acc1Scene4 = postCallsByAuth.get("Bearer acc1-tok").filter(c => c.scene === 4).map(c => c.id);
    assert.deepEqual(acc1Scene4, [101, 102]);

    // Verify persisted state file contains ZERO plaintext tokens!
    const diskText = fs.readFileSync(stateFile, "utf8");
    for (const secret of ["acc1-tok", "expired-tok", "acc3-tok"]) {
      assert.ok(!diskText.includes(secret));
    }

    // Second run next day: acc1 uses NEW rotated token, same memberId=1001 -> must still skip 101 & 102 for scene 4!
    postCallsByAuth.clear();
    const r2 = await thermo.checkin({
      env: { THERMO_TOKEN: "账号1#Bearer acc1-tok" },
      delayMs: 0,
      accountDelayMs: 0,
      stateFile,
      fetchImpl,
      nowImpl: () => 1000000 + 86400000
    });
    assert.equal(r2.okCount, 1);
    assert.equal(poolCalls, 2); // Pool still fresh (< 7 days), no re-fetch!
    const nextScene4 = postCallsByAuth.get("Bearer acc1-tok").filter(c => c.scene === 4).map(c => c.id);
    assert.deepEqual(nextScene4, [103]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("check-only verifies all accounts without calling setIntegralScene or writing state", async () => {
  const calls = [];
  const res = await thermo.checkin({
    env: { THERMO_TOKEN: "Bearer tok-a", THERMO_TOKEN_2: "Bearer tok-b" },
    checkOnly: true,
    delayMs: 0,
    accountDelayMs: 0,
    stateFile: null,
    fetchImpl: async url => {
      calls.push(url);
      return { status: 200, text: async () => JSON.stringify({ code: 200, data: { integral: 888 } }) };
    }
  });
  assert.equal(res.state, "checked");
  assert.equal(res.okCount, 2);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(u => u.endsWith("/weixin/member")));
  assert.match(thermo.formatSummaryLine(res), /成功 2\/2/);
});

test("daily limit and zero-point responses stop that scene without marking ID permanently used", async () => {
  const calls = [];
  const res = await thermo.checkin({
    env: { THERMO_TOKEN: "Bearer tok-limit" },
    delayMs: 0,
    accountDelayMs: 0,
    stateFile: null,
    fetchImpl: async url => {
      if (url.endsWith("/weixin/member")) return { status: 200, text: async () => JSON.stringify({ code: 200, data: { integral: 100 } }) };
      if (url.includes("/list")) return { status: 200, text: async () => '{"data":[{"id":101,"cate":1},{"id":102,"cate":1}]}' };
      const scene = Number(new URL(url).searchParams.get("sceneId"));
      calls.push(scene);
      if (scene === 2) return { status: 200, text: async () => JSON.stringify({ code: 10001, msg: "已超过当日最高浏览次数" }) };
      return { status: 200, text: async () => JSON.stringify({ code: 200, data: 0 }) };
    }
  });
  // Scene 2 stops after 1st hit instead of making 5 calls; scenes 1,3,4,5 stop on 0 points.
  assert.deepEqual(calls, [1, 3, 4, 5, 2]);
  assert.equal(res.accounts[0].gained, 0);
  assert.equal(res.accounts[0].status, "ok");
});

test("already-signed account with scene 1 business notice reports OK instead of false FAIL", async () => {
  const res = await thermo.checkin({
    env: { THERMO_TOKEN: "Bearer tok-done" },
    delayMs: 0,
    accountDelayMs: 0,
    stateFile: null,
    fetchImpl: async url => {
      if (url.endsWith("/weixin/member")) return { status: 200, text: async () => JSON.stringify({ code: 200, data: { integral: 17397 } }) };
      if (url.includes("/list")) return { status: 200, text: async () => '{"data":[{"id":101,"cate":1}]}' };
      const scene = Number(new URL(url).searchParams.get("sceneId"));
      if (scene === 1) return { status: 200, text: async () => JSON.stringify({ code: 500, msg: "参数错误" }) };
      return { status: 200, text: async () => JSON.stringify({ code: 200, data: 0 }) };
    }
  });
  assert.equal(res.failedCount, 0);
  assert.equal(res.okCount, 1);
  assert.equal(res.accounts[0].status, "ok");
  assert.equal(res.accounts[0].state, "already-signed");
});

test("CLI parser validates flags and disables prefix scan when --env is explicitly specified", () => {
  assert.equal(thermo.parseCliArgs([], {}).scanPrefix, true);
  assert.equal(thermo.parseCliArgs(["--no-scan"], {}).scanPrefix, false);
  const custom = thermo.parseCliArgs(["--env", "MY_THERMO", "--check", "--no-state", "--json"], {});
  assert.equal(custom.envName, "MY_THERMO");
  assert.equal(custom.scanPrefix, false);
  assert.equal(custom.checkOnly, true);
  assert.equal(custom.stateFile, null);
  assert.equal(custom.json, true);
  assert.throws(() => thermo.parseCliArgs(["--env", "BAD-NAME"], {}), /不合法/);
  assert.throws(() => thermo.parseCliArgs(["--delay-ms", "99999"], {}), /毫秒数/);
});

test("retries transient non-JSON HTTP 404/5xx errors on setIntegralScene with next ID and recovers", async () => {
  const mk = body => ({ status: 200, text: async () => JSON.stringify(body) });
  let scene4Calls = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith("/weixin/member")) return mk({ code: 200, data: { id: 77, integral: 100 } });
    if (url.includes("/weixin/app/list")) return mk({ data: [{ id: 501, cate: 1 }, { id: 502, cate: 1 }, { id: 503, cate: 1 }, { id: 504, cate: 1 }, { id: 505, cate: 1 }, { id: 506, cate: 1 }] });
    if (url.includes("/weixin/product/list")) return mk({ data: [] });
    if (url.includes("sceneId=4&")) {
      scene4Calls++;
      if (scene4Calls === 1) return { status: 404, text: async () => "<html>404 Not Found</html>" };
    }
    return mk({ code: 200, data: 10 });
  };

  const report = await thermo.checkin({
    env: { THERMO_TOKEN: "Bearer retry_tok" },
    stateFile: null,
    delayMs: 0,
    accountDelayMs: 0,
    fetchImpl,
    sleepImpl: async () => {}
  });

  assert.equal(scene4Calls, 2);
  assert.equal(report.accounts[0].status, "ok");
  assert.equal(report.accounts[0].okTasks, 9);
  assert.equal(report.accounts[0].failedTasks, 0);
  assert.equal(report.accounts[0].gained, 90);
});

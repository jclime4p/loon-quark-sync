/* Run on Arcadia with Node.js >= 18. No npm dependencies. */
"use strict";
const ROOT = "https://drive-m.quark.cn/1/clouddrive/capacity/growth/";
const QUERY = "?pr=ucpro&fr=pc&uc_param_str=";

function credential(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 16384 || /[\r\n\x00]|&&/.test(raw)) {
    throw new Error("请配置单账号 QUARK_COOKIE，不支持多账号拼接");
  }
  const fields = new Map();
  for (const part of raw.split(";")) {
    if (!part.trim()) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    if (at < 1 || fields.has(name) || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new Error("Cookie 字段不合法或重复");
    fields.set(name, part.slice(at + 1).trim());
  }
  if (!fields.get("__pus") || !fields.get("__puus")) throw new Error("缺少网页版 __pus 或 __puus，请在手机重新采集");
  return fields;
}

async function checkin({ cookie, checkOnly = false, fetchImpl = globalThis.fetch }) {
  const fields = credential(cookie);
  async function call(path, body) {
    let response;
    try {
      response = await fetchImpl(ROOT + path + QUERY, {
        method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { Cookie: Array.from(fields, ([key, value]) => key + "=" + value).join("; "),
          "Content-Type": "application/json", Accept: "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch (_) { throw new Error("夸克请求失败：检查网络、TLS 或接口是否重定向"); }
    if (!response.ok) throw new Error("夸克请求失败：HTTP " + Number(response.status));
    // Accept cookie rotation only from the fixed HTTPS Quark endpoint, only known cookie names.
    const setCookies = typeof response.headers?.getSetCookie === "function" ? response.headers.getSetCookie() :
      (response.headers?.get("set-cookie") || "").split(/,(?=\s*[\w-]+=)/);
    for (const line of setCookies) {
      const pair = line.split(";", 1)[0];
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (at > 0 && fields.has(name) && value && !/[\r\n\x00]/.test(value)) fields.set(name, value);
    }
    let result;
    try { result = await response.json(); } catch (_) { throw new Error("夸克响应不是 JSON"); }
    if (!result || result.status !== 200 || result.code !== 0 || !result.data || typeof result.data !== "object") {
      throw new Error("夸克业务响应失败：凭据可能已过期或签到接口已变更，请重新采集后检查");
    }
    return result.data;
  }
  function signed(data) {
    if (!data.cap_sign || typeof data.cap_sign.sign_daily !== "boolean") throw new Error("夸克签到状态结构已变更，停止执行");
    return data.cap_sign.sign_daily;
  }
  const before = await call("info");
  const already = signed(before);
  if (checkOnly) return { state: "checked", signed: already };
  if (already) return { state: "already-signed" };
  const result = await call("sign", { sign_cyclic: true });
  const after = await call("info");
  if (!signed(after)) throw new Error("签到提交后未确认已签到；请查看夸克页面，不自动重复提交");
  return { state: "signed", rewardBytes: Number.isFinite(result.sign_daily_reward) ? result.sign_daily_reward : null };
}

module.exports = { checkin, credential };
if (require.main === module) {
  const unknown = process.argv.slice(2).filter(arg => arg !== "--check");
  if (unknown.length) { console.error("用法：node quark-checkin.cjs [--check]"); process.exitCode = 1; }
  else checkin({ cookie: process.env.QUARK_COOKIE, checkOnly: process.argv.includes("--check") }).then(result => {
    if (result.state === "checked") console.log("夸克凭据有效；今日" + (result.signed ? "已签到" : "未签到") + "（仅检查）");
    else if (result.state === "already-signed") console.log("夸克今日已签到，未重复提交");
    else console.log("夸克签到成功，已查询确认" + (result.rewardBytes === null ? "" : "；容量奖励 " + (result.rewardBytes / 1048576).toFixed(2) + " MiB"));
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

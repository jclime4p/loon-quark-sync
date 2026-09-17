"use strict";
const fs = require("node:fs");
const path = require("node:path");
const base = process.argv[2];
try {
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || /["\r\n]/.test(base)) throw new Error();
} catch (_) {
  console.error("用法：node tools/build-plugin.cjs https://你的静态文件地址/目录");
  process.exit(1);
}
const root = path.resolve(__dirname, "..");
const output = path.join(root, "dist");
fs.mkdirSync(output, { recursive: true });
const scriptURL = base.replace(/\/+$/, "") + "/quark-sync.js";
const template = fs.readFileSync(path.join(root, "quark-sync.plugin"), "utf8");
const published = template.replace(/script\("(?:https:\/\/[^"\r\n]+\/)?quark-sync\.js",/g, 'script("' + scriptURL + '",');
fs.writeFileSync(path.join(output, "quark-sync.plugin"), published);
fs.copyFileSync(path.join(root, "quark-sync.js"), path.join(output, "quark-sync.js"));
console.log("已生成 dist/quark-sync.plugin 和 dist/quark-sync.js；尚未发布到服务器。");

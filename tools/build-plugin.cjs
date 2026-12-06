"use strict";
const fs = require("node:fs");
const path = require("node:path");

const SCRIPT_RE = /script\("(?:https:\/\/[^"\r\n]+\/|[A-Za-z0-9._/-]+\/)?quark-sync\.js",/g;
const USAGE = [
  "用法：",
  "  远程静态托管：node tools/build-plugin.cjs https://你的静态文件地址/目录 [--out 目录]",
  "  本地测试配置：node tools/build-plugin.cjs --local [本地脚本路径] [--out 目录]"
].join("\n");

function resolveScriptTarget(argv) {
  let mode = null;
  let targetArg = null;
  let outDir = null;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--local") {
      if (mode) throw new Error("参数冲突，只能选择远程地址或 --local 之一");
      mode = "local";
      if (i + 1 < argv.length && !argv[i + 1].startsWith("-")) {
        targetArg = argv[++i];
      }
    } else if (arg === "--out") {
      if (i + 1 >= argv.length) throw new Error("参数 --out 缺少目录路径");
      outDir = argv[++i];
    } else if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
    } else if (arg.startsWith("-")) {
      throw new Error("未知参数：" + arg);
    } else {
      if (mode) throw new Error("多余的位置参数：" + arg);
      mode = "remote";
      targetArg = arg;
    }
  }

  if (help) return { help: true };
  if (!mode) throw new Error("请提供 HTTPS 静态文件目录或 --local");

  let scriptTarget;
  if (mode === "local") {
    const localPath = (targetArg || "quark-sync.js").trim();
    if (
      !localPath ||
      /["\\\r\n\x00]/.test(localPath) ||
      /^[a-z]+:\/\//i.test(localPath) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(localPath) ||
      !localPath.endsWith(".js")
    ) {
      throw new Error("本地脚本路径不合法，应为指向 .js 的相对路径（例如 quark-sync.js）");
    }
    scriptTarget = localPath;
  } else {
    let url;
    try {
      url = new URL(targetArg);
    } catch (_) {
      throw new Error("远程地址必须是有效的 HTTPS URL");
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      /["\r\n]/.test(targetArg)
    ) {
      throw new Error("远程地址必须为不含凭据、查询参数和锚点的 HTTPS URL");
    }
    scriptTarget = targetArg.replace(/\/+$/, "") + "/quark-sync.js";
  }

  return { help: false, mode, scriptTarget, outDir };
}

function buildPlugin({ root = path.resolve(__dirname, ".."), outDir, scriptTarget }) {
  const output = outDir ? path.resolve(root, outDir) : path.join(root, "dist");
  const templatePath = path.join(root, "quark-sync.plugin");
  const scriptPath = path.join(root, "quark-sync.js");
  const template = fs.readFileSync(templatePath, "utf8");

  let replacedCount = 0;
  const published = template.replace(SCRIPT_RE, () => {
    replacedCount++;
    return 'script("' + scriptTarget + '",';
  });

  if (replacedCount === 0) {
    throw new Error("未在 quark-sync.plugin 中找到可替换的 quark-sync.js 脚本引用");
  }

  fs.mkdirSync(output, { recursive: true });
  const pluginOut = path.join(output, "quark-sync.plugin");
  const scriptOut = path.join(output, "quark-sync.js");
  fs.writeFileSync(pluginOut, published);
  fs.copyFileSync(scriptPath, scriptOut);

  return { pluginOut, scriptOut, replacedCount, scriptTarget };
}

module.exports = { buildPlugin, resolveScriptTarget, USAGE };

if (require.main === module) {
  try {
    const parsed = resolveScriptTarget(process.argv.slice(2));
    if (parsed.help) {
      console.log(USAGE);
    } else {
      const result = buildPlugin({ outDir: parsed.outDir, scriptTarget: parsed.scriptTarget });
      const relPlugin = path.relative(process.cwd(), result.pluginOut);
      const relScript = path.relative(process.cwd(), result.scriptOut);
      console.log(
        `已生成 ${relPlugin} 和 ${relScript}（已更新 ${result.replacedCount} 处脚本引用为 ${result.scriptTarget}）；尚未发布到服务器。`
      );
    }
  } catch (error) {
    console.error(error.message + "\n" + USAGE);
    process.exit(1);
  }
}

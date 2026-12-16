"use strict";
const fs = require("node:fs");
const path = require("node:path");

const PLUGINS = {
  arcadia: { pluginFile: "arcadia-sync.plugin", scriptFile: "arcadia-sync.js" },
  quark: { pluginFile: "quark-sync.plugin", scriptFile: "quark-sync.js" },
  thermo: { pluginFile: "thermo-sync.plugin", scriptFile: "thermo-sync.js" }
};

const USAGE = [
  "用法：",
  "  远程静态托管：node tools/build-plugin.cjs [--plugin arcadia|quark|thermo|all] https://你的静态文件地址/目录 [--out 目录]",
  "  本地测试配置：node tools/build-plugin.cjs [--plugin arcadia|quark|thermo|all] --local [本地脚本路径] [--out 目录]"
].join("\n");

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveScriptTarget(argv) {
  let mode = null;
  let targetArg = null;
  let outDir = null;
  let pluginName = "quark";
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--plugin") {
      if (i + 1 >= argv.length) throw new Error("参数 --plugin 缺少名称（quark | thermo | all）");
      pluginName = argv[++i].trim().toLowerCase();
    } else if (arg.startsWith("--plugin=")) {
      pluginName = arg.slice("--plugin=".length).trim().toLowerCase();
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
  if (pluginName !== "all" && !PLUGINS[pluginName]) {
    throw new Error(`未知插件 "${pluginName}"，可选：arcadia、quark、thermo、all`);
  }
  if (!mode) throw new Error("请提供 HTTPS 静态文件目录或 --local");

  const targets = pluginName === "all" ? Object.keys(PLUGINS) : [pluginName];
  if (mode === "local" && pluginName === "all" && targetArg && targetArg.endsWith(".js")) {
    throw new Error("--plugin all 搭配 --local 时不能指定单个 .js 文件，请省略路径或只填目录前缀");
  }

  const resolvedTargets = [];
  for (const name of targets) {
    const spec = PLUGINS[name];
    let scriptTarget;
    if (mode === "local") {
      let localPath;
      if (!targetArg) {
        localPath = spec.scriptFile;
      } else if (pluginName === "all") {
        localPath = targetArg.replace(/\/+$/, "") + "/" + spec.scriptFile;
      } else {
        localPath = targetArg.trim();
      }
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
      scriptTarget = targetArg.replace(/\/+$/, "") + "/" + spec.scriptFile;
    }
    resolvedTargets.push({ plugin: name, scriptTarget });
  }

  return {
    help: false,
    mode,
    pluginName,
    scriptTarget: resolvedTargets[0].scriptTarget,
    targets: resolvedTargets,
    outDir
  };
}

function buildPlugin({ root = path.resolve(__dirname, ".."), plugin = "quark", outDir, scriptTarget }) {
  const spec = PLUGINS[plugin];
  if (!spec) throw new Error(`未知插件 "${plugin}"`);
  const output = outDir ? path.resolve(root, outDir) : path.join(root, "dist");
  const templatePath = path.join(root, spec.pluginFile);
  const scriptPath = path.join(root, spec.scriptFile);
  const template = fs.readFileSync(templatePath, "utf8");

  const scriptRe = new RegExp(
    'script\\("(?:https:\\/\\/[^"\\r\\n]+\\/|[A-Za-z0-9._/-]+\\/)?' + escapeRegex(spec.scriptFile) + '",',
    "g"
  );

  let replacedCount = 0;
  const published = template.replace(scriptRe, () => {
    replacedCount++;
    return 'script("' + scriptTarget + '",';
  });

  if (replacedCount === 0) {
    throw new Error(`未在 ${spec.pluginFile} 中找到可替换的 ${spec.scriptFile} 脚本引用`);
  }

  fs.mkdirSync(output, { recursive: true });
  const pluginOut = path.join(output, spec.pluginFile);
  const scriptOut = path.join(output, spec.scriptFile);
  fs.writeFileSync(pluginOut, published);
  fs.copyFileSync(scriptPath, scriptOut);

  return { plugin, pluginOut, scriptOut, replacedCount, scriptTarget };
}

module.exports = { buildPlugin, resolveScriptTarget, PLUGINS, USAGE };

if (require.main === module) {
  try {
    const parsed = resolveScriptTarget(process.argv.slice(2));
    if (parsed.help) {
      console.log(USAGE);
    } else {
      for (const item of parsed.targets) {
        const result = buildPlugin({ plugin: item.plugin, outDir: parsed.outDir, scriptTarget: item.scriptTarget });
        const relPlugin = path.relative(process.cwd(), result.pluginOut);
        const relScript = path.relative(process.cwd(), result.scriptOut);
        console.log(
          `已生成 ${relPlugin} 和 ${relScript}（已更新 ${result.replacedCount} 处脚本引用为 ${result.scriptTarget}）；尚未发布到服务器。`
        );
      }
    }
  } catch (error) {
    console.error(error.message + "\n" + USAGE);
    process.exit(1);
  }
}

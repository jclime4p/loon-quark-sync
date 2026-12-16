"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sync = require("../quark-sync.js");
const { buildPlugin, resolveScriptTarget } = require("../tools/build-plugin.cjs");

test("plugin URL match regex stays in sync with quark-sync.js MATCH and uses explicit v2 types", () => {
  const plugin = fs.readFileSync(path.resolve(__dirname, "..", "quark-sync.plugin"), "utf8");
  const matchLine = plugin.match(/request if \$\{url\} ~= (\/.+\/i) then/);
  assert.ok(matchLine, "plugin must contain request URL match regex");
  assert.equal(matchLine[1], sync.MATCH.toString());
  assert.match(plugin, /^enabled = switch,false,type=boolean,/m);
  assert.match(plugin, /^server = input,"",type=string,/m);
  assert.match(plugin, /^token = input,"",type=string,/m);
  assert.match(plugin, /^env_name = input,"QUARK_COOKIE",type=string,/m);
  assert.match(plugin, /^notify = switch,true,type=boolean,/m);
  assert.match(plugin, /^cooldown = input,60,type=number,/m);
});

test("buildPlugin replaces all script targets for remote HTTPS and --local modes", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quark-sync-build-"));
  try {
    const remote = resolveScriptTarget(["https://cdn.example.com/loon/"]);
    assert.equal(remote.scriptTarget, "https://cdn.example.com/loon/quark-sync.js");
    const remoteOut = path.join(tmpDir, "remote");
    const remoteRes = buildPlugin({ outDir: remoteOut, scriptTarget: remote.scriptTarget });
    assert.equal(remoteRes.replacedCount, 3);
    const remotePlugin = fs.readFileSync(remoteRes.pluginOut, "utf8");
    assert.equal((remotePlugin.match(/script\("https:\/\/cdn\.example\.com\/loon\/quark-sync\.js",/g) || []).length, 3);
    assert.ok(fs.existsSync(remoteRes.scriptOut));

    const local = resolveScriptTarget(["--local", "scripts/quark-sync.js"]);
    assert.equal(local.scriptTarget, "scripts/quark-sync.js");
    const localOut = path.join(tmpDir, "local");
    const localRes = buildPlugin({ outDir: localOut, scriptTarget: local.scriptTarget });
    assert.equal(localRes.replacedCount, 3);
    const localPlugin = fs.readFileSync(localRes.pluginOut, "utf8");
    assert.equal((localPlugin.match(/script\("scripts\/quark-sync\.js",/g) || []).length, 3);

    const thermoAll = resolveScriptTarget(["--plugin", "all", "--local"]);
    assert.equal(thermoAll.targets.length, 3);
    const allOut = path.join(tmpDir, "all");
    for (const item of thermoAll.targets) {
      const built = buildPlugin({ plugin: item.plugin, outDir: allOut, scriptTarget: item.scriptTarget });
      assert.ok(built.replacedCount >= 3);
      assert.ok(fs.existsSync(built.pluginOut));
      assert.ok(fs.existsSync(built.scriptOut));
    }
    const thermoPlugin = fs.readFileSync(path.join(allOut, "thermo-sync.plugin"), "utf8");
    assert.equal((thermoPlugin.match(/script\("thermo-sync\.js",/g) || []).length, 4);
    const arcadiaPlugin = fs.readFileSync(path.join(allOut, "arcadia-sync.plugin"), "utf8");
    assert.equal((arcadiaPlugin.match(/script\("arcadia-sync\.js",/g) || []).length, 15);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveScriptTarget rejects unsafe URLs, local traversal paths and conflicting options", () => {
  for (const args of [
    [],
    ["http://cdn.example.com/loon"],
    ["https://user:pass@cdn.example.com/loon"],
    ["https://cdn.example.com/loon?a=1"],
    ["https://cdn.example.com/loon#frag"],
    ["--local", "../evil.js"],
    ["--local", "https://cdn.example.com/quark-sync.js"],
    ["--local", "quark-sync.txt"],
    ["--local", "quark-sync.js", "https://cdn.example.com/loon"],
    ["--out"]
  ]) {
    assert.throws(() => resolveScriptTarget(args));
  }
});

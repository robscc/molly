#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { seedBuiltins } from "../skills/builtins.js";

const MOLLY_DIR = ".molly";
const SETTINGS_FILE = "settings.json";

const TEMPLATE_SETTINGS = {
  // Runtime data root (sessions, memory, skills, uploads, …). Empty = ./data.
  // Set an absolute path to keep runtime artifacts out of the repo.
  dataDir: "",
  model: {
    default: "aliyun/qwen3.7-max[1M]",
    available: [
      "aliyun/qwen3.7-max[1M]",
      "aliyun/qwen3.6-plus",
      "aliyun/glm-5.1",
      "aliyun/deepseek-v4-pro",
      "aliyun/deepseek-v4-flash"
    ],
    auth: {
      token: "",
      baseUrl: "",
      authHeader: ""
    }
  },
  dingtalk: {
    appKey: "",
    appSecret: ""
  },
  langfuse: {
    enabled: false,
    publicKey: "",
    secretKey: "",
    baseUrl: ""
  },
  github: {
    token: ""
  },
  webSearch: {
    apiToken: ""
  },
  obsidian: {
    vaultPath: "",
    researchDir: "Molly/Research",
    memoryDir: "Molly/Memory",
    wikiDir: "Molly/Wiki",
    rawDir: "Molly/Raw",
    syncMemory: false
  },
  toolEnv: {},
  mcpServers: {}
};

const rl = createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(query: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(query, (answer) => {
      resolve(answer.trim());
    });
  });
}

/**
 * Deep merge two objects. Values from `source` override `target`
 * only when source value is non-empty (non-empty string, non-false boolean,
 * non-empty array, non-null object).
 *
 * For arrays, source replaces target entirely if non-empty.
 */
export function deepMerge(target: Record<string, any>, source: Record<string, any>): Record<string, any> {
  const result = { ...target };

  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    const tgtVal = target[key];

    if (srcVal === undefined) continue;

    // Non-empty string overrides
    if (typeof srcVal === "string") {
      if (srcVal !== "") {
        result[key] = srcVal;
      } else if (tgtVal === undefined) {
        result[key] = srcVal; // fill in missing key with empty
      }
      continue;
    }

    // Boolean: source overrides only if true, or target is missing
    if (typeof srcVal === "boolean") {
      if (srcVal || tgtVal === undefined) {
        result[key] = srcVal;
      }
      continue;
    }

    // Array: source replaces if non-empty
    if (Array.isArray(srcVal)) {
      if (srcVal.length > 0) {
        result[key] = srcVal;
      } else if (tgtVal === undefined) {
        result[key] = srcVal;
      }
      continue;
    }

    // Object: recurse
    if (typeof srcVal === "object" && srcVal !== null) {
      result[key] = deepMerge(
        typeof tgtVal === "object" && tgtVal !== null && !Array.isArray(tgtVal) ? tgtVal : {},
        srcVal,
      );
      continue;
    }

    result[key] = srcVal;
  }

  return result;
}

/**
 * Load existing settings.json, returning {} if not found or invalid.
 */
function loadExistingSettings(settingsPath: string): Record<string, any> {
  if (!existsSync(settingsPath)) return {};
  try {
    return JSON.parse(readFileSync(settingsPath, "utf-8"));
  } catch {
    return {};
  }
}

/** Mask a secret value for display (e.g., "sk-sp-D.HX..." → "sk-sp-***") */
export function maskValue(value: string, showChars: number = 6): string {
  if (!value) return "(未设置)";
  if (value.length <= showChars) return "***";
  return value.slice(0, showChars) + "***";
}

async function init() {
  console.log("🐱 Molly 初始化工具\n");

  const mollyPath = join(process.cwd(), MOLLY_DIR);
  const settingsPath = join(mollyPath, SETTINGS_FILE);

  // Load existing settings for merge
  const existing = loadExistingSettings(settingsPath);
  const isUpdate = Object.keys(existing).length > 0;

  if (existsSync(mollyPath)) {
    if (isUpdate) {
      console.log(`📂 检测到已有配置: ${settingsPath}`);
      console.log(`   按 Enter 保留现有值，输入新值覆盖\n`);
    } else {
      console.log(`⚠️  .molly 目录已存在: ${mollyPath}`);
    }
  } else {
    console.log(`📁 创建 .molly 目录: ${mollyPath}`);
    mkdirSync(mollyPath, { recursive: true });
  }

  // Start with existing settings merged over template
  const settings = deepMerge(
    JSON.parse(JSON.stringify(TEMPLATE_SETTINGS)),
    existing,
  ) as typeof TEMPLATE_SETTINGS;

  console.log("📝 配置信息\n");

  // Model configuration
  console.log("🤖 模型配置");
  const currentToken = settings.model.auth.token;
  const authToken = await question(`  API Token [${maskValue(currentToken)}]: `);
  if (authToken) {
    settings.model.auth.token = authToken;
  }

  const currentBaseUrl = settings.model.auth.baseUrl || "(默认)";
  const baseUrl = await question(`  Base URL [${currentBaseUrl}]: `);
  if (baseUrl) {
    settings.model.auth.baseUrl = baseUrl;
  }

  const defaultModel = await question(`  默认模型 [${settings.model.default}]: `);
  if (defaultModel) {
    settings.model.default = defaultModel;
  }

  // DingTalk configuration
  console.log("\n💬 钉钉配置（可选，用于钉钉机器人）");
  const currentAppKey = settings.dingtalk.appKey;
  const appKey = await question(`  App Key [${maskValue(currentAppKey)}]: `);
  if (appKey) {
    settings.dingtalk.appKey = appKey;
  }

  const currentAppSecret = settings.dingtalk.appSecret;
  const appSecret = await question(`  App Secret [${maskValue(currentAppSecret)}]: `);
  if (appSecret) {
    settings.dingtalk.appSecret = appSecret;
  }

  // Langfuse configuration
  console.log("\n📊 Langfuse 配置（可选，用于追踪和调试）");
  const langfuseStatus = settings.langfuse.enabled ? "已启用" : "未启用";
  const langfuseEnabled = await question(`  启用 Langfuse？[${langfuseStatus}] (y/n/Enter): `);
  if (langfuseEnabled.toLowerCase() === "y") {
    settings.langfuse.enabled = true;

    const currentPubKey = settings.langfuse.publicKey;
    const publicKey = await question(`  Public Key [${maskValue(currentPubKey)}]: `);
    if (publicKey) {
      settings.langfuse.publicKey = publicKey;
    }

    const currentSecKey = settings.langfuse.secretKey;
    const secretKey = await question(`  Secret Key [${maskValue(currentSecKey)}]: `);
    if (secretKey) {
      settings.langfuse.secretKey = secretKey;
    }

    const currentLgBaseUrl = settings.langfuse.baseUrl || "(默认)";
    const langfuseBaseUrl = await question(`  Base URL [${currentLgBaseUrl}]: `);
    if (langfuseBaseUrl) {
      settings.langfuse.baseUrl = langfuseBaseUrl;
    }
  } else if (langfuseEnabled.toLowerCase() === "n") {
    settings.langfuse.enabled = false;
  }

  // GitHub configuration
  console.log("\n🐙 GitHub 配置（可选，用于技能安装）");
  console.log("  配置 GitHub Personal Access Token 可以避免 API 速率限制");
  console.log("  未认证: 60 请求/小时 | 已认证: 5000 请求/小时");
  const currentGhToken = settings.github.token;
  const githubToken = await question(`  GitHub Token [${maskValue(currentGhToken)}]: `);
  if (githubToken) {
    settings.github.token = githubToken;
  }

  // Web Search configuration
  console.log("\n🔍 Web Search 配置（可选，用于 Deep Research）");
  console.log("  配置阿里云百炼 WebSearch API Token 启用 /deep 深度研究功能");
  console.log("  申请地址: https://bailian.console.aliyun.com/");
  const currentApiToken = settings.webSearch.apiToken;
  const apiToken = await question(`  Aliyun WebSearch API Token [${maskValue(currentApiToken)}]: `);
  if (apiToken) {
    settings.webSearch.apiToken = apiToken;
  }

  // Obsidian configuration
  console.log("\n📓 Obsidian 配置（可选，用于知识库集成）");
  console.log("  配置后研究报告自动保存到 Obsidian Vault");
  const currentVault = settings.obsidian.vaultPath || "(未设置)";
  const vaultPath = await question(`  Vault 路径 [${currentVault}]: `);
  if (vaultPath) {
    settings.obsidian.vaultPath = vaultPath;
  }

  if (settings.obsidian.vaultPath) {
    const currentResDir = settings.obsidian.researchDir;
    const researchDir = await question(`  报告目录 [${currentResDir}]: `);
    if (researchDir) {
      settings.obsidian.researchDir = researchDir;
    }

    const currentMemDir = settings.obsidian.memoryDir;
    const memoryDir = await question(`  笔记目录 [${currentMemDir}]: `);
    if (memoryDir) {
      settings.obsidian.memoryDir = memoryDir;
    }

    const syncStatus = settings.obsidian.syncMemory ? "已启用" : "未启用";
    const syncMemory = await question(`  双向同步笔记？[${syncStatus}] (y/n/Enter): `);
    if (syncMemory.toLowerCase() === "y") {
      settings.obsidian.syncMemory = true;
    } else if (syncMemory.toLowerCase() === "n") {
      settings.obsidian.syncMemory = false;
    }
  }

  // Remove empty obsidian section if vaultPath not set
  if (!settings.obsidian.vaultPath) {
    delete (settings as any).obsidian;
  }

  // Remove empty webSearch section if no key
  if (!settings.webSearch.apiToken) {
    delete (settings as any).webSearch;
  }

  // Write settings file
  console.log("\n💾 写入配置文件...");
  const settingsJson = JSON.stringify(settings, null, 2);
  writeFileSync(settingsPath, settingsJson, "utf-8");
  console.log(`✅ 配置文件已${isUpdate ? "更新" : "创建"}: ${settingsPath}`);

  // Create .gitignore for sensitive data
  const gitignorePath = join(mollyPath, ".gitignore");
  const gitignoreContent = "settings.json\ncredentials.json\n";
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, gitignoreContent, "utf-8");
    console.log(`✅ .gitignore 已创建（保护敏感配置）`);
  } else {
    // Ensure credentials.json is in .gitignore
    const existing = readFileSync(gitignorePath, "utf-8");
    if (!existing.includes("credentials.json")) {
      writeFileSync(gitignorePath, existing + "\ncredentials.json\n", "utf-8");
      console.log(`✅ .gitignore 已更新（添加 credentials.json）`);
    }
  }

  // Seed built-in default skills
  console.log("\n📦 安装默认技能...");
  try {
    const seeded = await seedBuiltins();
    if (seeded.length > 0) {
      for (const name of seeded) {
        console.log(`  ✅ ${name}`);
      }
    } else {
      console.log("  (已存在，跳过)");
    }
  } catch (err) {
    console.warn(`  ⚠️  默认技能安装失败: ${err instanceof Error ? err.message : String(err)}`);
  }

  console.log("\n🎉 初始化完成！");
  console.log("\n📖 下一步:");
  console.log("  1. 编辑 .molly/settings.json 完善配置");
  console.log("  2. 运行 'npm run dev:cli' 启动客户端");
  console.log("  3. 运行 'npm run dev:bot' 启动钉钉机器人");

  rl.close();
}

init().catch((error) => {
  console.error("❌ 初始化失败:", error);
  rl.close();
  process.exit(1);
});

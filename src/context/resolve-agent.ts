import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

type RoutingRule = {
  match: Record<string, string>;
  agent: string;
};

type RoutingConfig = {
  defaultAgent: string;
  rules: RoutingRule[];
};

export async function resolveAgentName(
  dataDir: string,
  conversationId: string,
): Promise<string> {
  const routingPath = join(dataDir, "routing.json");
  if (!existsSync(routingPath)) return "default";

  const config: RoutingConfig = JSON.parse(
    await readFile(routingPath, "utf-8"),
  );

  for (const rule of config.rules) {
    if (rule.match.conversationId === conversationId) {
      return rule.agent;
    }
  }

  return config.defaultAgent;
}

export async function loadAgentPrompt(
  dataDir: string,
  agentName: string,
): Promise<string> {
  const agentPath = join(dataDir, "agents", `${agentName}.md`);
  if (!existsSync(agentPath)) {
    const defaultPath = join(dataDir, "agents", "default.md");
    if (!existsSync(defaultPath)) {
      return "You are Molly, a helpful personal assistant.";
    }
    return readFile(defaultPath, "utf-8");
  }
  return readFile(agentPath, "utf-8");
}

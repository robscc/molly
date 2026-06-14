import type { ContextHook } from "../types.js";
import { resolveAgentName, loadAgentPrompt } from "../resolve-agent.js";

const resolveAgent: ContextHook = async (state) => {
  const agentName = await resolveAgentName(state.config.configDir, state.conversationId);
  const agentPrompt = await loadAgentPrompt(state.config.configDir, agentName);
  return { ...state, agentName, agentPrompt };
};

export default resolveAgent;

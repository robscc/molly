import { authFetch } from "../auth.js";
import type { CommandContext } from "./types.js";
import { sysMessage, API_BASE, formatFetchError } from "./types.js";

/** Status glyph for an MCP server's connection state. */
function statusIcon(status?: string): string {
  if (status === "connected") return "●";
  if (status === "failed" || status === "needs-auth") return "✗";
  if (status === undefined) return "·";
  return "○"; // pending / disabled / other
}

/** /mcp — list configured MCP servers and live connection status */
export function handleMcp(ctx: CommandContext) {
  const { dispatch, state } = ctx;

  authFetch(`${API_BASE}/api/mcp?sessionId=${encodeURIComponent(state.sessionId)}`)
    .then((r) => r.json())
    .then((data: any) => {
      if (data.error) {
        dispatch(sysMessage(`Failed to list MCP servers: ${data.error}`, true));
        return;
      }
      const servers = data.servers || [];
      if (servers.length === 0) {
        dispatch(sysMessage(
          'No MCP servers configured.\n\nAdd servers under "mcpServers" in .molly/settings.json.',
        ));
        return;
      }

      const lines = servers.map((s: any) => {
        const icon = statusIcon(s.status);
        const tag = s.source === "builtin" ? "[builtin]" : "[user]";
        const status = s.status ? ` (${s.status})` : "";
        const tools = typeof s.toolCount === "number" ? ` · ${s.toolCount} tool(s)` : "";
        const target = s.target ? `\n      ${s.target}` : "";
        return `  ${icon} ${s.name} ${tag} ${s.transport}${status}${tools}${target}`;
      }).join("\n");

      const note = data.hasLiveStatus
        ? ""
        : "\n\n(Connection status appears after the first query in this session.)";

      dispatch(sysMessage(`MCP Servers:\n${lines}${note}`));
    })
    .catch((err) =>
      dispatch(sysMessage(`Failed to list MCP servers: ${formatFetchError(err)}`, true)),
    );
}

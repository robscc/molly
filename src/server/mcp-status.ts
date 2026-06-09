/**
 * MCP Status — tracks live MCP server connection state per session.
 *
 * Populated from the SDK `system/init` message (which carries
 * `mcp_servers: {name, status}[]` and the full `tools[]` list). Per-server
 * tool counts are derived by matching tool names against the
 * `mcp__<server>__<tool>` naming convention. Read by the /mcp command and
 * the dashboard MCP tab.
 */

export interface McpServerLiveStatus {
  name: string;
  /** Connection status reported by the SDK: connected | failed | pending | needs-auth | disabled */
  status: string;
  /** Number of tools this server contributed to the prompt */
  toolCount: number;
}

export interface McpStatusSnapshot {
  timestamp: number;
  servers: McpServerLiveStatus[];
}

/** Latest init snapshot per session (overwritten each query). */
const snapshotMap = new Map<string, McpStatusSnapshot>();

/**
 * Record the MCP server snapshot from an SDK init message.
 * `initServers` is `mcp_servers` from the init message; `allTools` is its
 * full `tools` list (we filter for `mcp__<name>__` prefixes per server).
 */
export function recordMcpStatus(
  sessionId: string,
  initServers: { name: string; status: string }[],
  allTools: string[],
): void {
  const servers: McpServerLiveStatus[] = initServers.map((s) => {
    const prefix = `mcp__${s.name}__`;
    const toolCount = allTools.filter((t) => t.startsWith(prefix)).length;
    return { name: s.name, status: s.status, toolCount };
  });
  snapshotMap.set(sessionId, { timestamp: Date.now(), servers });
}

/** Get the latest MCP status snapshot for a session, or null if none yet. */
export function getMcpStatus(sessionId: string): McpStatusSnapshot | null {
  return snapshotMap.get(sessionId) ?? null;
}

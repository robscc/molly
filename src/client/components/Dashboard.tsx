import React, { useState, useEffect, useCallback } from "react";
import { Box, Text, useInput } from "ink";
import { authFetch } from "../auth.js";
import type { CoCopilotOverview } from "../../features/co-copilot/protocol.js";
import type { CronOverview } from "../../features/cron/protocol.js";

interface DashboardProps {
  sessionId: string;
  sessionAlias: string;
  currentModel: string;
  onClose: () => void;
}

interface ContextCategory {
  name: string;
  label: string;
  tokens: number;
  items?: number;
  detail?: string;
}

interface DashboardData {
  context: {
    model: string;
    contextWindow: number;
    categories: ContextCategory[];
    totalEstimated: number;
    usagePercent: number;
    suggestions: string[];
    lastUsage?: { inputTokens: number; outputTokens: number };
  };
  wiki: {
    enabled: boolean;
    totalPages: number;
    totalLinks: number;
    totalTags: number;
    uniqueTags: string[];
    pagesByDir: Record<string, number>;
    orphans: number;
    lastIndexed: string | null;
  } | null;
  retrieval: {
    totalQueries: number;
    hits: number;
    totalResults: number;
    avgResultsPerHit: number;
    hitRate: number;
    lastQueryTime: number;
    lastHitTime: number;
  };
  usageHistory: Array<{
    timestamp: number;
    inputTokens: number;
    outputTokens: number;
    cacheCreationTokens: number;
    cacheReadTokens: number;
    model: string;
  }>;
  globalStats: {
    totalQueries: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCacheCreationTokens: number;
    totalCacheReadTokens: number;
    sessionCount: number;
  };
  workflow?: {
    current: {
      workflowId: string;
      task: string;
      phase: string;
      steps: Array<{
        id: string;
        title: string;
        status: string;
        subagentType?: string;
        metrics?: { totalTokens: number; toolUses: number; durationMs: number; lastToolName?: string };
      }>;
    } | null;
    history: Array<{
      workflowId: string;
      task: string;
      outcome: string;
      modifiedDuringApproval: boolean;
      stepCount: number;
      totalTokens: number;
      durationMs: number;
      timestamp: number;
    }>;
    stats: {
      total: number;
      completed: number;
      completionRate: number;
      redirectRate: number;
      avgDurationMs: number;
      avgSteps: number;
    };
    /** All active workflows across sessions — only present for owner (full scope) callers. */
    global?: Array<{
      sessionId: string;
      workflowId: string;
      task: string;
      phase: string;
      steps: Array<{ id: string; title: string; status: string; subagentType?: string }>;
    }>;
  };
  mcp?: {
    servers: Array<{
      name: string;
      source: "builtin" | "user";
      transport: "stdio" | "http" | "sse" | "sdk";
      target?: string;
      status?: string;
      toolCount?: number;
    }>;
    hasLiveStatus: boolean;
    timestamp: number | null;
  };
  coCopilot?: CoCopilotOverview | null;
  cron?: CronOverview | null;
  timestamp: number;
}

const TABS = [
  { id: "usage", label: "Token Usage", icon: "📊" },
  { id: "context", label: "Context", icon: "🧠" },
  { id: "wiki", label: "Wiki", icon: "📚" },
  { id: "workflow", label: "Workflow", icon: "🧭" },
  { id: "mcp", label: "MCP", icon: "🔌" },
  { id: "cocopilot", label: "Co-Copilot", icon: "🤝" },
  { id: "cron", label: "Cron Jobs", icon: "⏰" },
] as const;

type TabId = (typeof TABS)[number]["id"];

const API_BASE = "http://localhost:7890";

/** Format token count for display */
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** Format relative time */
function fmtTime(ts: number): string {
  if (!ts) return "Never";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/** Render a horizontal bar */
function Bar({ value, max, width = 20, color = "cyan" }: { value: number; max: number; width?: number; color?: string }) {
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  const filled = Math.round(pct * width);
  const bar = "█".repeat(filled) + "░".repeat(width - filled);
  return <Text color={color}>{bar}</Text>;
}

export function Dashboard({ sessionId, sessionAlias, currentModel, onClose }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabId>("usage");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({
        sessionId,
        conversationId: sessionAlias,
        model: currentModel,
      });
      const res = await authFetch(`${API_BASE}/api/dashboard?${params}`);
      if (!res.ok) throw new Error(`Server error: ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [sessionId, sessionAlias, currentModel]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Keyboard navigation
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "p")) {
      onClose();
      return;
    }
    if (key.tab || input === "q") {
      const idx = TABS.findIndex((t) => t.id === activeTab);
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
      return;
    }
    if (input === "1") setActiveTab("usage");
    if (input === "2") setActiveTab("context");
    if (input === "3") setActiveTab("wiki");
    if (input === "4") setActiveTab("workflow");
    if (input === "5") setActiveTab("mcp");
    if (input === "6") setActiveTab("cocopilot");
    if (input === "7") setActiveTab("cron");
    if (input === "r") fetchData();
  });

  if (loading && !data) {
    return (
      <Box flexDirection="column" height="100%" borderStyle="double" borderColor="cyan" paddingX={1}>
        <Box justifyContent="center" paddingTop={2}>
          <Text color="cyan">⏳ Loading dashboard data...</Text>
        </Box>
      </Box>
    );
  }

  if (error && !data) {
    return (
      <Box flexDirection="column" height="100%" borderStyle="double" borderColor="red" paddingX={1}>
        <Box justifyContent="center" paddingTop={2}>
          <Text color="red">❌ Error: {error}</Text>
        </Box>
        <Box justifyContent="center">
          <Text dimColor>Press </Text>
          <Text color="white" bold>R</Text>
          <Text dimColor> to retry, </Text>
          <Text color="white" bold>Esc</Text>
          <Text dimColor> to close</Text>
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" height="100%" borderStyle="double" borderColor="cyan" paddingX={1}>
      {/* Header */}
      <Box justifyContent="space-between">
        <Box>
          <Text color="cyan" bold>
            Molly Dashboard
          </Text>
          <Text dimColor> — {sessionAlias}</Text>
        </Box>
        <Text dimColor>
          <Text color="gray">Esc</Text> close{" "}
          <Text color="gray">Tab</Text> switch{" "}
          <Text color="gray">R</Text> refresh
        </Text>
      </Box>

      {/* Tabs */}
      <Box marginTop={1} marginBottom={1}>
        {TABS.map((tab, idx) => {
          const isActive = tab.id === activeTab;
          return (
            <Box key={tab.id} marginRight={2}>
              <Text color={isActive ? "cyan" : "gray"} bold={isActive}>
                {isActive ? "▸ " : "  "}
                {tab.icon} {tab.label}
              </Text>
              <Text color="gray" dimColor>
                {" "}
                ({idx + 1})
              </Text>
            </Box>
          );
        })}
      </Box>

      <Box flexDirection="column" flexGrow={1}>
        {data && activeTab === "usage" && <UsageTab data={data} />}
        {data && activeTab === "context" && <ContextTab data={data} />}
        {data && activeTab === "wiki" && <WikiTab data={data} />}
        {data && activeTab === "workflow" && <WorkflowTab data={data} />}
        {data && activeTab === "mcp" && <McpTab data={data} />}
        {data && activeTab === "cocopilot" && <CoCopilotTab data={data} />}
        {data && activeTab === "cron" && <CronTab data={data} />}
      </Box>

      {/* Footer */}
      <Box marginTop={1}>
        <Text dimColor>
          Last updated: {data ? new Date(data.timestamp).toLocaleTimeString() : "—"}
        </Text>
      </Box>
    </Box>
  );
}

// ─── Tab 1: Token Usage ────────────────────────────────────────────────────────

function UsageTab({ data }: { data: DashboardData }) {
  const { usageHistory, globalStats } = data;

  const totalTokens = globalStats.totalInputTokens + globalStats.totalOutputTokens;
  const maxTokens = usageHistory.length > 0
    ? Math.max(...usageHistory.map((e) => e.inputTokens + e.outputTokens), 1)
    : 1;

  return (
    <Box flexDirection="column">
      {/* Global Stats */}
      <Box borderStyle="single" borderColor="green" paddingX={1}>
        <Box flexDirection="column">
          <Text color="green" bold>
            Session Overview
          </Text>
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Text color="gray" dimColor>Total queries:   </Text>
              <Text color="white" bold>{globalStats.totalQueries}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Total tokens:    </Text>
              <Text color="green">{fmt(totalTokens)}</Text>
              <Text color="gray" dimColor> (in: </Text>
              <Text color="green">{fmt(globalStats.totalInputTokens)}</Text>
              <Text color="gray" dimColor> → out: </Text>
              <Text color="blue">{fmt(globalStats.totalOutputTokens)}</Text>
              <Text color="gray" dimColor>)</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Cache tokens:    </Text>
              <Text color="cyan">{fmt(globalStats.totalCacheReadTokens)}</Text>
              <Text color="gray" dimColor>↓ read / </Text>
              <Text color="magenta">{fmt(globalStats.totalCacheCreationTokens)}</Text>
              <Text color="gray" dimColor>↑ write</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Active sessions: </Text>
              <Text color="white">{globalStats.sessionCount}</Text>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Usage Trend */}
      <Box borderStyle="single" borderColor="yellow" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="yellow" bold>
            Usage Trend (Last {usageHistory.length} queries)
          </Text>
          {usageHistory.length === 0 ? (
            <Box marginTop={1}>
              <Text dimColor italic>No usage data yet. Start a conversation to see trends.</Text>
            </Box>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {usageHistory.map((entry, idx) => {
                const total = entry.inputTokens + entry.outputTokens;
                const barWidth = 20;
                const inPct = total > 0 ? entry.inputTokens / total : 0.5;
                const filled = Math.round((total / maxTokens) * barWidth);
                const inFilled = Math.round(filled * inPct);
                const outFilled = filled - inFilled;
                const empty = barWidth - filled;

                const time = new Date(entry.timestamp);
                const timeStr = `${time.getHours().toString().padStart(2, "0")}:${time.getMinutes().toString().padStart(2, "0")}`;

                return (
                  <Box key={idx}>
                    <Text color="gray" dimColor>{timeStr} </Text>
                    <Text color="green">{"█".repeat(inFilled)}</Text>
                    <Text color="blue">{"█".repeat(outFilled)}</Text>
                    <Text color="gray" dimColor>{"░".repeat(empty)}</Text>
                    <Text dimColor> {fmt(total)}</Text>
                  </Box>
                );
              })}
              <Box marginTop={1}>
                <Text color="green">█</Text>
                <Text dimColor> Input  </Text>
                <Text color="blue">█</Text>
                <Text dimColor> Output</Text>
              </Box>
            </Box>
          )}
        </Box>
      </Box>

      {/* Last Query */}
      {data.context.lastUsage && (
        <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
          <Box flexDirection="column">
            <Text color="gray" bold>Last Query</Text>
            <Box marginTop={1}>
              <Text dimColor>Input: </Text>
              <Text color="green">{fmt(data.context.lastUsage.inputTokens)}</Text>
              <Text dimColor> → Output: </Text>
              <Text color="blue">{fmt(data.context.lastUsage.outputTokens)}</Text>
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
}

// ─── Tab 2: Context Usage ──────────────────────────────────────────────────────

function ContextTab({ data }: { data: DashboardData }) {
  const { context } = data;
  const { model, contextWindow, categories, totalEstimated, usagePercent, suggestions } = context;

  const windowStr = contextWindow >= 1_000_000
    ? `${(contextWindow / 1_000_000).toFixed(0)}M`
    : `${(contextWindow / 1_000).toFixed(0)}k`;

  const barColor = usagePercent > 80 ? "red" : usagePercent > 50 ? "yellow" : "green";
  const statusIcon = usagePercent > 80 ? "🔴" : usagePercent > 50 ? "🟡" : "🟢";

  const maxLabelLen = Math.max(...categories.map((c) => c.label.length));
  const maxTokens = Math.max(...categories.map((c) => c.tokens), 1);

  return (
    <Box flexDirection="column">
      {/* Overview bar */}
      <Box borderStyle="single" borderColor={barColor} paddingX={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Box justifyContent="space-between">
            <Box>
              <Text color={barColor} bold>{statusIcon} {model}</Text>
            </Box>
            <Text color={barColor}>
              {fmt(totalEstimated)} / {windowStr} ({usagePercent.toFixed(1)}%)
            </Text>
          </Box>
          <Box marginTop={1}>
            <Bar value={totalEstimated} max={contextWindow} width={40} color={barColor} />
          </Box>
        </Box>
      </Box>

      {/* Category breakdown */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>Breakdown</Text>
          <Box flexDirection="column" marginTop={1}>
            {categories.map((cat) => {
              const pct = totalEstimated > 0 ? (cat.tokens / totalEstimated) * 100 : 0;
              const itemInfo = cat.items !== undefined ? ` (${cat.items} items)` : "";
              return (
                <Box key={cat.name}>
                  <Text color="gray" dimColor>{cat.label.padEnd(maxLabelLen)} </Text>
                  <Bar value={cat.tokens} max={maxTokens} width={15} color={pct > 40 ? "yellow" : "cyan"} />
                  <Text dimColor> {fmt(cat.tokens).padStart(6)} ({pct.toFixed(0).padStart(3)}%)</Text>
                  <Text color="gray" dimColor>{itemInfo}</Text>
                </Box>
              );
            })}
          </Box>
        </Box>
      </Box>

      {/* Suggestions */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>Suggestions</Text>
          <Box flexDirection="column" marginTop={1}>
            {suggestions.map((s, i) => (
              <Text key={i} color="yellow" dimColor>• {s}</Text>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

// ─── Tab 3: Wiki Stats ─────────────────────────────────────────────────────────

function WikiTab({ data }: { data: DashboardData }) {
  const { wiki, retrieval } = data;

  if (!wiki) {
    return (
      <Box flexDirection="column">
        <Box borderStyle="single" borderColor="gray" paddingX={1}>
          <Box flexDirection="column">
            <Text color="gray" bold>📚 Wiki Status</Text>
            <Box marginTop={1}>
              <Text dimColor>Wiki is not configured. Set up Obsidian vault in .molly/settings.json to enable wiki features.</Text>
            </Box>
          </Box>
        </Box>
        {retrieval.totalQueries > 0 && <RetrievalStats retrieval={retrieval} />}
      </Box>
    );
  }

  const hitRatePct = (retrieval.hitRate * 100).toFixed(1);
  const hitBarColor = retrieval.hitRate > 0.7 ? "green" : retrieval.hitRate > 0.4 ? "yellow" : "red";

  return (
    <Box flexDirection="column">
      {/* Wiki Overview */}
      <Box borderStyle="single" borderColor="magenta" paddingX={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="magenta" bold>Wiki Overview</Text>
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Text color="gray" dimColor>Documents:   </Text>
              <Text color="white" bold>{wiki.totalPages}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Links:       </Text>
              <Text color="cyan">{wiki.totalLinks}</Text>
              <Text color="gray" dimColor> (avg {(wiki.totalPages > 0 ? wiki.totalLinks / wiki.totalPages : 0).toFixed(1)}/page)</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Tags:        </Text>
              <Text color="yellow">{wiki.totalTags}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Orphans:     </Text>
              <Text color={wiki.orphans > 0 ? "yellow" : "green"}>{wiki.orphans}</Text>
              <Text color="gray" dimColor> (pages with no incoming links)</Text>
            </Box>
            {wiki.lastIndexed && (
              <Box>
                <Text color="gray" dimColor>Last indexed:</Text>
                <Text color="gray"> {fmtTime(new Date(wiki.lastIndexed).getTime())}</Text>
              </Box>
            )}
          </Box>
        </Box>
      </Box>

      {/* Retrieval Stats */}
      <RetrievalStats retrieval={retrieval} />

      {/* Directory Breakdown */}
      {Object.keys(wiki.pagesByDir).length > 0 && (
        <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
          <Box flexDirection="column" flexGrow={1}>
            <Text color="white" bold>Directory Breakdown</Text>
            <Box flexDirection="column" marginTop={1}>
              {Object.entries(wiki.pagesByDir)
                .sort((a, b) => b[1] - a[1])
                .map(([dir, count]) => (
                  <Box key={dir}>
                    <Text color="gray" dimColor>{dir.padEnd(25)} </Text>
                    <Bar value={count} max={wiki.totalPages} width={10} color="magenta" />
                    <Text dimColor> {count}</Text>
                  </Box>
                ))}
            </Box>
          </Box>
        </Box>
      )}

      {/* Top Tags */}
      {wiki.uniqueTags.length > 0 && (
        <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
          <Box flexDirection="column" flexGrow={1}>
            <Text color="white" bold>Top Tags</Text>
            <Box marginTop={1} flexWrap="wrap">
              {wiki.uniqueTags.slice(0, 15).map((tag, i) => (
                <Text key={i} color="yellow">
                  #{tag}{" "}
                </Text>
              ))}
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
}

function RetrievalStats({ retrieval }: { retrieval: DashboardData["retrieval"] }) {
  const hitRatePct = (retrieval.hitRate * 100).toFixed(1);
  const hitBarColor = retrieval.hitRate > 0.7 ? "green" : retrieval.hitRate > 0.4 ? "yellow" : "red";

  return (
    <Box borderStyle="single" borderColor="blue" paddingX={1} marginTop={1}>
      <Box flexDirection="column" flexGrow={1}>
        <Text color="blue" bold>Retrieval Performance</Text>
        {retrieval.totalQueries === 0 ? (
          <Box marginTop={1}>
            <Text dimColor italic>No retrieval data yet.</Text>
          </Box>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            <Box>
              <Text color="gray" dimColor>Hit rate:    </Text>
              <Bar value={retrieval.hits} max={retrieval.totalQueries} width={15} color={hitBarColor} />
              <Text color={hitBarColor} bold> {hitRatePct}%</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Queries:     </Text>
              <Text color="white">{retrieval.totalQueries}</Text>
              <Text color="gray" dimColor> ({retrieval.hits} hits)</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Avg results: </Text>
              <Text color="cyan">{retrieval.avgResultsPerHit.toFixed(1)}</Text>
              <Text color="gray" dimColor> per hit</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Last query:  </Text>
              <Text color="gray">{fmtTime(retrieval.lastQueryTime)}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Last hit:    </Text>
              <Text color="gray">{fmtTime(retrieval.lastHitTime)}</Text>
            </Box>
          </Box>
        )}
      </Box>
    </Box>
  );
}

/** Format ms duration compactly. */
function fmtDur(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}

function WorkflowTab({ data }: { data: DashboardData }) {
  const wf = data.workflow;
  if (!wf) {
    return <Text color="gray">No workflow data.</Text>;
  }
  const { current, history, stats } = wf;
  const global = wf.global;

  return (
    <Box flexDirection="column">
      {/* Current workflow */}
      <Box borderStyle="single" borderColor="blue" paddingX={1} flexDirection="column">
        <Text color="white" bold>Current Workflow</Text>
        {current ? (
          <Box flexDirection="column" marginTop={1}>
            <Text color="cyan">{current.task}</Text>
            <Text dimColor>phase: {current.phase} · {current.steps.length} steps</Text>
            <Box flexDirection="column" marginTop={1}>
              {current.steps.map((s) => (
                <Text key={s.id} color={s.status === "completed" ? "green" : s.status === "running" ? "yellow" : s.status === "failed" || s.status === "killed" ? "red" : "gray"}>
                  {"  "}{s.id}{s.subagentType ? ` [${s.subagentType}]` : ""} — {s.status}
                  {s.metrics ? <Text dimColor> ({fmt(s.metrics.totalTokens)} tok{s.metrics.lastToolName ? `, ▸${s.metrics.lastToolName}` : ""})</Text> : null}
                </Text>
              ))}
            </Box>
          </Box>
        ) : (
          <Text color="gray" dimColor>None active. Start one with /workflow &lt;task&gt;.</Text>
        )}
      </Box>

      {/* Global active workflows (owner-only) */}
      {global && (
        <Box borderStyle="single" borderColor="magenta" paddingX={1} marginTop={1} flexDirection="column">
          <Text color="magenta" bold>All Active Workflows (owner view) · {global.length}</Text>
          {global.length === 0 ? (
            <Text color="gray" dimColor>No active workflows in any session.</Text>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {global.map((w) => {
                const done = w.steps.filter((s) => s.status === "completed").length;
                const running = w.steps.filter((s) => s.status === "running").length;
                return (
                  <Box key={w.workflowId} flexDirection="column" marginBottom={1}>
                    <Text color="cyan">{w.task.slice(0, 70)}</Text>
                    <Text dimColor>
                      {"  "}session {w.sessionId.slice(0, 8)} · phase {w.phase} · {w.steps.length} steps
                      {" "}({done} done{running ? `, ${running} running` : ""})
                    </Text>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      )}

      {/* Aggregate stats */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1} flexDirection="column">
        <Text color="white" bold>History Stats</Text>
        <Box marginTop={1} flexDirection="column">
          <Text><Text color="gray">Total runs:    </Text>{stats.total}</Text>
          <Text><Text color="gray">Completion:    </Text><Text color="green">{(stats.completionRate * 100).toFixed(0)}%</Text> ({stats.completed}/{stats.total})</Text>
          <Text><Text color="gray">Redirect rate: </Text><Text color="yellow">{(stats.redirectRate * 100).toFixed(0)}%</Text> (plans modified at approval)</Text>
          <Text><Text color="gray">Avg duration:  </Text>{fmtDur(stats.avgDurationMs)}</Text>
          <Text><Text color="gray">Avg steps:     </Text>{stats.avgSteps.toFixed(1)}</Text>
        </Box>
      </Box>

      {/* Recent runs */}
      {history.length > 0 && (
        <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1} flexDirection="column">
          <Text color="white" bold>Recent Runs</Text>
          <Box marginTop={1} flexDirection="column">
            {history.slice().reverse().map((h) => (
              <Text key={h.workflowId} color="gray">
                {h.outcome === "completed" ? "✅" : h.outcome === "failed" ? "❌" : h.outcome === "stopped" ? "⏹" : "⤼"}{" "}
                <Text color="white">{h.task.slice(0, 40)}</Text>
                <Text dimColor> · {h.stepCount} steps · {fmt(h.totalTokens)} tok · {fmtDur(h.durationMs)} · {fmtTime(h.timestamp)}</Text>
              </Text>
            ))}
          </Box>
        </Box>
      )}

      {/* Context health (reuse from context analyzer) */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1} flexDirection="column">
        <Text color="white" bold>Context Health</Text>
        <Box marginTop={1}>
          <Text color="gray">Window usage: </Text>
          <Bar value={data.context.usagePercent} max={100} width={20} color={data.context.usagePercent > 80 ? "red" : "cyan"} />
          <Text> {data.context.usagePercent.toFixed(0)}%</Text>
        </Box>
      </Box>
    </Box>
  );
}

// ─── Tab 5: MCP Servers ────────────────────────────────────────────────────────

/** Color for an MCP connection state. */
function mcpStatusColor(status?: string): string {
  if (status === "connected") return "green";
  if (status === "failed" || status === "needs-auth") return "red";
  if (status === undefined) return "gray";
  return "yellow"; // pending / disabled / other
}

/** Glyph for an MCP connection state. */
function mcpStatusIcon(status?: string): string {
  if (status === "connected") return "●";
  if (status === "failed" || status === "needs-auth") return "✗";
  if (status === undefined) return "·";
  return "○";
}

function McpTab({ data }: { data: DashboardData }) {
  const mcp = data.mcp;

  if (!mcp || mcp.servers.length === 0) {
    return (
      <Box flexDirection="column">
        <Box borderStyle="single" borderColor="gray" paddingX={1}>
          <Box flexDirection="column">
            <Text color="gray" bold>🔌 MCP Servers</Text>
            <Box marginTop={1}>
              <Text dimColor>
                No MCP servers configured. Add servers under "mcpServers" in .molly/settings.json.
              </Text>
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  const connected = mcp.servers.filter((s) => s.status === "connected").length;
  const totalTools = mcp.servers.reduce((sum, s) => sum + (s.toolCount ?? 0), 0);
  const maxNameLen = Math.max(...mcp.servers.map((s) => s.name.length), 4);

  return (
    <Box flexDirection="column">
      {/* Overview */}
      <Box borderStyle="single" borderColor="cyan" paddingX={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="cyan" bold>MCP Overview</Text>
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Text color="gray" dimColor>Servers: </Text>
              <Text color="white" bold>{mcp.servers.length}</Text>
              <Text color="gray" dimColor> ({connected} connected)</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>Tools:   </Text>
              <Text color="cyan">{totalTools}</Text>
            </Box>
            {!mcp.hasLiveStatus && (
              <Box>
                <Text dimColor italic>Status appears after the first query in this session.</Text>
              </Box>
            )}
          </Box>
        </Box>
      </Box>

      {/* Server list */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>Servers</Text>
          <Box flexDirection="column" marginTop={1}>
            {mcp.servers.map((s) => (
              <Box key={s.name} flexDirection="column">
                <Box>
                  <Text color={mcpStatusColor(s.status)}>{mcpStatusIcon(s.status)} </Text>
                  <Text color="white">{s.name.padEnd(maxNameLen)} </Text>
                  <Text color="gray" dimColor>{s.source === "builtin" ? "[builtin] " : "[user]    "}</Text>
                  <Text color="cyan">{s.transport.padEnd(5)}</Text>
                  {s.status ? <Text color={mcpStatusColor(s.status)}> {s.status}</Text> : null}
                  {typeof s.toolCount === "number" ? <Text dimColor> · {s.toolCount} tool(s)</Text> : null}
                </Box>
                {s.target ? <Text color="gray" dimColor>{"    "}{s.target}</Text> : null}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

// ─── Tab 6: Co-Copilot ─────────────────────────────────────────────────────────

const KIND_ICON: Record<string, string> = {
  error: "🐞",
  knowledge: "📌",
  topic: "🔭",
  todo: "✅",
};

function CoCopilotTab({ data }: { data: DashboardData }) {
  const co = data.coCopilot;
  if (!co) {
    return (
      <Box flexDirection="column">
        <Box borderStyle="single" borderColor="gray" paddingX={1}>
          <Box flexDirection="column">
            <Text color="gray" bold>🤝 Co-Copilot</Text>
            <Box marginTop={1}>
              <Text dimColor>
                暂无数据。用 /co-copilot analyze 分析主会话,或在 .molly/settings.json 开启 coCopilot.enabled。
              </Text>
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  const k = co.countsByKind;
  return (
    <Box flexDirection="column">
      {/* Overview */}
      <Box borderStyle="single" borderColor="magenta" paddingX={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="magenta" bold>Co-Copilot 概览</Text>
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Text color="gray" dimColor>经验:    </Text>
              <Text color="white">🐞 {k.error || 0}  📌 {k.knowledge || 0}  🔭 {k.topic || 0}  ✅ {k.todo || 0}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>待审核:  </Text>
              <Text color={co.pending > 0 ? "yellow" : "green"} bold>{co.pending}</Text>
              <Text color="gray" dimColor> (用 /co-copilot review 查看)</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>调度器:  </Text>
              <Text color={co.schedulerEnabled ? "green" : "gray"}>{co.schedulerEnabled ? "开" : "关"}</Text>
              <Text color="gray" dimColor> · 每 {Math.round(co.intervalMs / 60000)}min</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>主会话:  </Text>
              <Text color="cyan">{co.targetSession ?? "(无)"}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>上次分析:</Text>
              <Text color="gray"> {co.lastAnalysisAt ? fmtTime(co.lastAnalysisAt) : "从未"}</Text>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Open todos */}
      <Box borderStyle="single" borderColor="yellow" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="yellow" bold>待办 ({co.openTodos.length})</Text>
          {co.openTodos.length === 0 ? (
            <Box marginTop={1}><Text dimColor italic>无未完成待办。</Text></Box>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {co.openTodos.slice(0, 8).map((t) => (
                <Text key={t.id} color="white">{"  "}✅ {t.title}</Text>
              ))}
            </Box>
          )}
        </Box>
      </Box>

      {/* Recent experiences */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>最近经验</Text>
          {co.recent.length === 0 ? (
            <Box marginTop={1}><Text dimColor italic>暂无经验。</Text></Box>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {co.recent.slice(0, 10).map((e) => (
                <Box key={e.id}>
                  <Text>{KIND_ICON[e.kind] ?? "•"} </Text>
                  <Text color="gray" dimColor>{e.id.slice(0, 8)} </Text>
                  <Text color={e.status === "pending" ? "yellow" : e.status === "promoted" ? "green" : "white"}>
                    {e.title.slice(0, 60)}
                  </Text>
                  <Text color="gray" dimColor> [{e.status}]</Text>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}

// ─── Tab 7: Cron Jobs ──────────────────────────────────────────────────────────

const RUN_ICON: Record<string, string> = {
  success: "✓",
  error: "✗",
  running: "…",
};

function CronTab({ data }: { data: DashboardData }) {
  const cron = data.cron;
  if (!cron) {
    return (
      <Box flexDirection="column">
        <Box borderStyle="single" borderColor="gray" paddingX={1}>
          <Box flexDirection="column">
            <Text color="gray" bold>⏰ Cron Jobs</Text>
            <Box marginTop={1}>
              <Text dimColor>
                暂无数据。用 /cron add 新建任务,或在 .molly/settings.json 开启 cron.enabled。
              </Text>
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  const s = cron.stats;
  const rate = s.totalRuns ? Math.round((s.successRuns / s.totalRuns) * 100) : 0;
  return (
    <Box flexDirection="column">
      {/* Overview */}
      <Box borderStyle="single" borderColor="cyan" paddingX={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="cyan" bold>Cron 概览</Text>
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Text color="gray" dimColor>调度器:  </Text>
              <Text color={cron.schedulerEnabled ? "green" : "gray"}>{cron.schedulerEnabled ? "开" : "关"}</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>任务:    </Text>
              <Text color="white">{s.totalJobs} (启用 {s.enabledJobs})</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>运行:    </Text>
              <Text color="white">{s.totalRuns} </Text>
              <Text color="green">✓{s.successRuns}</Text>
              <Text color="gray"> / </Text>
              <Text color={s.errorRuns > 0 ? "red" : "gray"}>✗{s.errorRuns}</Text>
              <Text color="gray" dimColor> · 成功率 {rate}%</Text>
            </Box>
            <Box>
              <Text color="gray" dimColor>上次运行:</Text>
              <Text color="gray"> {s.lastRunAt ? fmtTime(s.lastRunAt) : "从未"}</Text>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Jobs */}
      <Box borderStyle="single" borderColor="blue" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>任务 ({cron.jobs.length})</Text>
          {cron.jobs.length === 0 ? (
            <Box marginTop={1}><Text dimColor italic>暂无任务。用 /cron add 新建。</Text></Box>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {cron.jobs.slice(0, 8).map((j) => (
                <Box key={j.id} flexDirection="column">
                  <Box>
                    <Text color={j.enabled ? "green" : "gray"}>{j.enabled ? "●" : "○"} </Text>
                    <Text color="gray" dimColor>{j.id.slice(0, 8)} </Text>
                    <Text color="white">{j.name.slice(0, 48)}</Text>
                    <Text color="gray" dimColor> [{j.contextMode === "persistent" ? "persist" : "fresh"}]</Text>
                  </Box>
                  <Text color="gray" dimColor>
                    {"     "}{j.schedule} · next {j.nextRunAt ? new Date(j.nextRunAt).toLocaleString() : "—"} · last {RUN_ICON[j.lastStatus ?? ""] ?? "·"} {j.lastRunAt ? fmtTime(j.lastRunAt) : "—"}
                  </Text>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      </Box>

      {/* Recent runs */}
      <Box borderStyle="single" borderColor="gray" paddingX={1} marginTop={1}>
        <Box flexDirection="column" flexGrow={1}>
          <Text color="white" bold>最近执行 ({cron.recentRuns.length})</Text>
          {cron.recentRuns.length === 0 ? (
            <Box marginTop={1}><Text dimColor italic>暂无执行记录。</Text></Box>
          ) : (
            <Box flexDirection="column" marginTop={1}>
              {cron.recentRuns.slice(0, 10).map((r) => {
                const dur = r.durationMs != null ? `${(r.durationMs / 1000).toFixed(1)}s` : "—";
                const tok = r.usage ? `${fmt(r.usage.inputTokens + r.usage.outputTokens)}` : "—";
                return (
                  <Box key={r.id}>
                    <Text color={r.status === "success" ? "green" : r.status === "error" ? "red" : "yellow"}>
                      {RUN_ICON[r.status] ?? "·"}{" "}
                    </Text>
                    <Text color="gray" dimColor>{fmtTime(r.startedAt)} </Text>
                    <Text color="white">{r.jobName.slice(0, 28)} </Text>
                    <Text color="gray" dimColor>· {dur} · {tok}tok</Text>
                    {r.status === "error" && r.error ? (
                      <Text color="red" dimColor> · {r.error.slice(0, 40)}</Text>
                    ) : null}
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}

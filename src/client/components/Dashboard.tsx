import React, { useState, useEffect, useCallback } from "react";
import { Box, Text, useInput } from "ink";
import { authFetch } from "../auth.js";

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
    lastUsage?: { inputTokens: number; outputTokens: number; cost: number };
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
    cost: number;
    model: string;
  }>;
  globalStats: {
    totalQueries: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCost: number;
    sessionCount: number;
  };
  timestamp: number;
}

const TABS = [
  { id: "usage", label: "Token Usage", icon: "📊" },
  { id: "context", label: "Context", icon: "🧠" },
  { id: "wiki", label: "Wiki", icon: "📚" },
] as const;

type TabId = (typeof TABS)[number]["id"];

const API_BASE = "http://localhost:7890";

/** Format token count for display */
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** Format cost */
function fmtCost(n: number): string {
  if (n < 0.0001) return "$0.0000";
  return `$${n.toFixed(4)}`;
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
              <Text color="gray" dimColor>Total cost:      </Text>
              <Text color="yellow" bold>{fmtCost(globalStats.totalCost)}</Text>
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
                    <Text color="yellow" dimColor> {fmtCost(entry.cost)}</Text>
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
              <Text dimColor> | Cost: </Text>
              <Text color="yellow">{fmtCost(data.context.lastUsage.cost)}</Text>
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

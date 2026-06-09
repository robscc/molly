import React from "react";
import { Box, Text } from "ink";
import type { WorkflowStep } from "../protocol.js";

interface WorkflowProgressProps {
  steps: WorkflowStep[];
  /** Execution batches (step ids) for parallel lane grouping. */
  batches?: string[][];
  /** Live streaming output text per stepId (subagent "what it's saying"). */
  outputs?: Record<string, string>;
}

const STATUS_ICON: Record<WorkflowStep["status"], string> = {
  pending: "⏸",
  running: "⏳",
  completed: "✅",
  failed: "❌",
  killed: "⏹",
  paused: "⏸",
  skipped: "⤼",
};

const STATUS_COLOR: Record<WorkflowStep["status"], string> = {
  pending: "gray",
  running: "yellow",
  completed: "green",
  failed: "red",
  killed: "red",
  paused: "yellow",
  skipped: "gray",
};

function fmtMetrics(step: WorkflowStep): string {
  const m = step.metrics;
  if (!m) return "";
  const parts: string[] = [];
  if (m.totalTokens) parts.push(`${m.totalTokens} tok`);
  if (m.toolUses) parts.push(`${m.toolUses} tools`);
  if (m.durationMs) parts.push(`${(m.durationMs / 1000).toFixed(1)}s`);
  if (m.lastToolName) parts.push(`▸ ${m.lastToolName}`);
  return parts.join(" · ");
}

/**
 * Live workflow execution panel. When batches are known, steps are grouped into
 * parallel lanes (steps in the same batch run concurrently); otherwise a flat
 * list. Each step shows status, subagent type, and live metrics (tokens / tool
 * count / elapsed / current tool).
 */
export function WorkflowProgress({ steps, batches, outputs }: WorkflowProgressProps) {
  if (steps.length === 0) return null;

  const done = steps.filter((s) => s.status === "completed").length;
  const byId = new Map(steps.map((s) => [s.id, s]));

  // Build lanes: each batch is a lane of concurrent steps. Any steps not covered
  // by a batch (e.g. lazily-minted execution ids) form a trailing lane.
  const lanes: { label: string; steps: WorkflowStep[] }[] = [];
  const covered = new Set<string>();
  if (batches && batches.length) {
    batches.forEach((batch, i) => {
      const laneSteps = batch.map((id) => byId.get(id)).filter((s): s is WorkflowStep => !!s);
      laneSteps.forEach((s) => covered.add(s.id));
      if (laneSteps.length) lanes.push({ label: `批次 ${i + 1}${laneSteps.length > 1 ? " ∥" : ""}`, steps: laneSteps });
    });
  }
  const uncovered = steps.filter((s) => !covered.has(s.id));
  if (uncovered.length) {
    lanes.push({ label: lanes.length ? "其他" : "步骤", steps: uncovered });
  }

  const renderStep = (step: WorkflowStep) => {
    const metrics = fmtMetrics(step);
    // Live output preview: last non-empty line of the subagent's stream.
    const out = outputs?.[step.id];
    const lastLine = out
      ? out.split("\n").map((l) => l.trim()).filter(Boolean).slice(-1)[0]
      : undefined;
    return (
      <Box key={step.id} flexDirection="column">
        <Text color={STATUS_COLOR[step.status]}>
          {STATUS_ICON[step.status]}{" "}
          <Text color="cyan">{step.id}</Text>
          {step.subagentType ? <Text color="magenta"> [{step.subagentType}]</Text> : null}
          {" "}
          <Text color="white">{step.title}</Text>
        </Text>
        {(metrics || step.detail || step.error) && (
          <Text dimColor>
            {"    "}
            {metrics}
            {step.detail ? `${metrics ? " · " : ""}${step.detail}` : ""}
            {step.error ? <Text color="red"> ⚠ {step.error}</Text> : null}
          </Text>
        )}
        {step.status === "running" && lastLine && (
          <Text dimColor italic>
            {"    ▸ "}
            {lastLine.slice(0, 100)}
          </Text>
        )}
      </Box>
    );
  };

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1}>
      <Box marginBottom={1}>
        <Text bold color="blue">
          🧭 工作流执行 ({done}/{steps.length})
        </Text>
      </Box>
      {lanes.map((lane, i) => (
        <Box key={i} flexDirection="column" marginBottom={lanes.length > 1 ? 1 : 0}>
          {lanes.length > 1 && <Text dimColor>{lane.label}</Text>}
          {lane.steps.map(renderStep)}
        </Box>
      ))}
    </Box>
  );
}

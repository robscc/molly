import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { WorkflowPlan, PlanDecision } from "../protocol.js";

interface PlanReviewProps {
  plan: WorkflowPlan;
  onDecision: (decision: PlanDecision, feedback?: string) => void;
}

const ACTIONS: { key: PlanDecision; label: string; color: string }[] = [
  { key: "approve", label: "批准并执行", color: "green" },
  { key: "modify", label: "修改(提意见后重新规划)", color: "yellow" },
  { key: "cancel", label: "取消", color: "red" },
];

/**
 * Plan approval panel. Shows the proposed steps (with parallel batches) and lets
 * the user approve / request changes / cancel. "修改" switches to a feedback
 * entry line; Enter submits the feedback as a modify decision.
 */
export function PlanReview({ plan, onDecision }: PlanReviewProps) {
  const [selected, setSelected] = useState(0);
  const [feedbackMode, setFeedbackMode] = useState(false);
  const [feedback, setFeedback] = useState("");

  useInput((input, key) => {
    if (feedbackMode) {
      if (key.return) {
        onDecision("modify", feedback.trim() || undefined);
      } else if (key.escape) {
        setFeedbackMode(false);
        setFeedback("");
      } else if (key.backspace || key.delete) {
        setFeedback((f) => f.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setFeedback((f) => f + input);
      }
      return;
    }

    if (key.upArrow) {
      setSelected((p) => (p > 0 ? p - 1 : ACTIONS.length - 1));
    } else if (key.downArrow) {
      setSelected((p) => (p < ACTIONS.length - 1 ? p + 1 : 0));
    } else if (key.return) {
      const action = ACTIONS[selected];
      if (action.key === "modify") setFeedbackMode(true);
      else onDecision(action.key);
    } else if (input >= "1" && input <= "3") {
      const action = ACTIONS[parseInt(input) - 1];
      if (action.key === "modify") setFeedbackMode(true);
      else onDecision(action.key);
    }
  });

  // Map step id → batch index for a compact parallel view.
  const batchOf = new Map<string, number>();
  plan.batches?.forEach((batch, i) => batch.forEach((id) => batchOf.set(id, i)));

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">🧭 工作流计划 — 请审批</Text>
      </Box>

      <Box marginBottom={1}>
        <Text color="white">任务:{plan.task}</Text>
      </Box>

      <Box flexDirection="column" marginBottom={1}>
        {plan.steps.map((step) => {
          const b = batchOf.get(step.id);
          return (
            <Text key={step.id} color="gray">
              {"  "}
              <Text color="cyan">{step.id}</Text>
              {step.subagentType ? <Text color="magenta"> [{step.subagentType}]</Text> : null}
              {" "}{step.title}
              {step.dependsOn?.length ? <Text dimColor> (依赖 {step.dependsOn.join(", ")})</Text> : null}
              {b !== undefined ? <Text dimColor> · 批次{b + 1}</Text> : null}
            </Text>
          );
        })}
      </Box>

      {plan.batches && plan.batches.length > 0 && (
        <Box marginBottom={1}>
          <Text dimColor>
            并行批次:{plan.batches.map((batch, i) => `[${batch.join(",")}]`).join(" → ")}
          </Text>
        </Box>
      )}

      {feedbackMode ? (
        <Box flexDirection="column">
          <Text color="yellow">修改意见(Enter 提交,Esc 取消):</Text>
          <Text color="white">{"> "}{feedback}<Text inverse> </Text></Text>
        </Box>
      ) : (
        <>
          <Box flexDirection="column" marginBottom={1}>
            {ACTIONS.map((action, index) => (
              <Text key={action.key} color={index === selected ? action.color : "gray"}>
                {index === selected ? "▶ " : "  "}
                <Text color="yellow">{index + 1}.</Text> {action.label}
              </Text>
            ))}
          </Box>
          <Box>
            <Text dimColor>↑↓ 选择 • Enter 确认 • 1-3 快捷选择</Text>
          </Box>
        </>
      )}
    </Box>
  );
}

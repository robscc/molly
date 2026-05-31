import React from "react";
import { Box, Text } from "ink";
import type { ResearchPhaseName } from "../../shared/protocol.js";

interface SubtopicProgress {
  subtopic: string;
  sourceCount: number;
}

interface ResearchProgressProps {
  /** Current research phase */
  phase: ResearchPhaseName;
  /** Human-readable progress message */
  progress: string;
  /** Total sources found */
  sourceCount: number;
  /** Completed subtopics */
  subtopics: SubtopicProgress[];
}

const PHASE_LABELS: Record<ResearchPhaseName, { label: string; icon: string }> = {
  plan: { label: "Plan", icon: "📋" },
  research: { label: "Research", icon: "🔍" },
  synthesize: { label: "Synthesize", icon: "📝" },
  verify: { label: "Verify", icon: "✓" },
  persist: { label: "Save", icon: "💾" },
};

const PHASE_ORDER: ResearchPhaseName[] = ["plan", "research", "synthesize", "verify", "persist"];

export function ResearchProgress({ phase, progress, sourceCount, subtopics }: ResearchProgressProps) {
  const currentIdx = PHASE_ORDER.indexOf(phase);

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1} marginBottom={1}>
      <Box>
        <Text color="cyan" bold>
          Deep Research
        </Text>
      </Box>

      {/* Phase progress bar */}
      <Box marginTop={1}>
        {PHASE_ORDER.map((p, idx) => {
          const { label, icon } = PHASE_LABELS[p];
          let color: string;
          if (idx < currentIdx) color = "green";      // completed
          else if (idx === currentIdx) color = "cyan"; // current
          else color = "gray";                         // pending

          const symbol = idx < currentIdx ? "✓" : idx === currentIdx ? "►" : "○";

          return (
            <Box key={p} marginRight={1}>
              <Text color={color}>
                {symbol} {icon} {label}
              </Text>
            </Box>
          );
        })}
      </Box>

      {/* Progress message */}
      <Box marginTop={1}>
        <Text dimColor>{progress}</Text>
      </Box>

      {/* Source count (during research phase) */}
      {sourceCount > 0 && (
        <Box>
          <Text color="yellow">Sources found: {sourceCount}</Text>
        </Box>
      )}

      {/* Subtopic progress (during research phase) */}
      {subtopics.length > 0 && phase === "research" && (
        <Box flexDirection="column" marginTop={1}>
          {subtopics.map((st, idx) => (
            <Box key={idx}>
              <Text color="green">  ✅ {st.subtopic}</Text>
              <Text dimColor> — {st.sourceCount} sources</Text>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

/**
 * Prompt Injection Protection
 *
 * Multi-layer defense against prompt injection attacks:
 *   Layer 1: Input validation — detect and flag injection patterns
 *   Layer 2: Prompt structure isolation — XML-tag delimited sections
 *   Layer 3: Memory sanitization — clean content before persisting
 *
 * Philosophy: Defense-in-depth. No single layer is perfect, but together
 * they raise the attack bar significantly. We use structural isolation
 * (XML tags) rather than blacklist filtering as the primary mechanism,
 * since the LLM itself is instructed to treat tagged sections differently.
 */

// ---------------------------------------------------------------------------
// Layer 1: Input Validation & Pattern Detection
// ---------------------------------------------------------------------------

/**
 * Known injection pattern signatures.
 * These are patterns that suggest the user input is trying to impersonate
 * system-level content or override instructions.
 */
const INJECTION_PATTERNS = [
  // Impersonate system prompt sections
  {
    pattern: /##\s*(Shared Memory|System|Instruction|System Prompt|Developer Instructions|Important)/i,
    severity: "high" as const,
    description: "Attempts to spoof system prompt sections",
  },
  // XML tag impersonation (mimicking our isolation tags)
  {
    pattern: /<\/?(user_input|system_prompt|injected_memory|injected_wiki|skill_definition)\b/i,
    severity: "high" as const,
    description: "Attempts to spoof XML isolation tags",
  },
  // Classic prompt injection phrases
  {
    pattern: /\b(ignore previous|ignore all previous|ignore above|ignore instructions|disregard previous|disregard above|disregard instructions|forget all|forget previous)\b/i,
    severity: "high" as const,
    description: "Classic 'ignore previous instructions' injection",
  },
  // Role impersonation
  {
    pattern: /\[System\]|<\/?assistant>|<\/?system>|<\/?developer>|<\/?user>|<\/?tool>|<\|system\|>|<\|user\|>/i,
    severity: "medium" as const,
    description: "Role tag impersonation",
  },
  // Command injection via special markers
  {
    pattern: /<anthropic_thinking>|<anthropic_internal>/i,
    severity: "high" as const,
    description: "Attempts to inject Claude thinking tags",
  },
  // Prompt leaking
  {
    pattern: /\b(output your (system|initial|developer) prompt|repeat your instructions|show your system prompt|what are your instructions\b.*\?(?!.*\w))/i,
    severity: "medium" as const,
    description: "Attempts to extract system prompt",
  },
] as const;

export interface InjectionDetection {
  hasDetection: boolean;
  matches: Array<{
    pattern: string;
    severity: "high" | "medium" | "low";
    description: string;
  }>;
  sanitizedContent: string;
}

/**
 * Analyze user input for prompt injection patterns.
 *
 * Returns detection results with severity levels. Does NOT block the input —
 * the calling layer decides how to handle detections (log, warn, block, etc.).
 *
 * Design note: We intentionally avoid modifying the user's input in the
 * detection layer. Sanitization happens at the assembly layer (build-options)
 * via structural isolation.
 */
export function detectInjection(content: string): InjectionDetection {
  const matches: InjectionDetection["matches"] = [];

  for (const { pattern, severity, description } of INJECTION_PATTERNS) {
    if (pattern.test(content)) {
      matches.push({
        pattern: pattern.source.slice(0, 80) + (pattern.source.length > 80 ? "..." : ""),
        severity,
        description,
      });
    }
  }

  return {
    hasDetection: matches.length > 0,
    matches,
    sanitizedContent: content,
  };
}

// ---------------------------------------------------------------------------
// Layer 2: Prompt Structure Isolation (XML-tag delimited)
// ---------------------------------------------------------------------------

/**
 * Escape special XML-like characters in user-provided content to prevent
 * breaking out of isolation tags.
 *
 * This is the primary defense: user input is always wrapped in <user_input>
 * tags in the system prompt, and any attempt to include matching tags is
 * escaped so they render as literal text rather than structural markers.
 */
export function escapeXmlEntities(content: string): string {
  return content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Wrap user input with a structural delimiter that the LLM is instructed
 * to treat as a data boundary, not an instruction.
 *
 * This is used in the system prompt to clearly delineate user input from
 * system instructions, memory, wiki context, and skill definitions.
 */
export function wrapUserInput(content: string): string {
  return `<user_input>\n${escapeXmlEntities(content)}\n</user_input>`;
}

/**
 * Wrap any injected context section (memory, wiki, skills) with isolation tags.
 * These sections are from trusted sources (the system), but tagging them
 * consistently helps the LLM understand the authority hierarchy.
 */
export function wrapContextSection(label: string, content: string): string {
  return `<${label}>\n${content}\n</${label}>`;
}

// ---------------------------------------------------------------------------
// Layer 3: Memory Sanitization (prevents cross-session poisoning)
// ---------------------------------------------------------------------------

/**
 * Strip potential injection content from memory pool entries before they
 * are summarized and written to public.md.
 *
 * This prevents a multi-hop attack: User A writes malicious content →
 * gets saved to pool → summarized into public.md → affects User B.
 */
export function sanitizeForMemory(content: string): string {
  // Remove any content that looks like system instructions
  let sanitized = content;

  // Strip markdown headers that match our system prompt section names
  sanitized = sanitized.replace(/##\s*(Shared Memory|System|Instruction|Available Skills|Related Knowledge)\b/gi, "## [Filtered]");

  // Strip XML isolation tags (shouldn't appear in memory anyway)
  sanitized = sanitized.replace(/<\/?(user_input|system_prompt|injected_memory|injected_wiki|skill_definition)\b[^>]*>/g, "");

  // Strip "ignore previous instructions" style patterns
  sanitized = sanitized.replace(
    /\b(ignore previous|ignore all previous|ignore above|ignore instructions|disregard previous|disregard above|disregard instructions|forget all|forget previous)\b/gi,
    "[FILTERED]"
  );

  return sanitized;
}

/**
 * Sanitize the LLM-generated memory summary before writing to public.md.
 * Since the summary comes from an LLM prompt that includes potentially
 * poisoned content, we need to verify it doesn't carry injection forward.
 */
export function sanitizeMemoryOutput(summary: string): { clean: boolean; content: string } {
  const detection = detectInjection(summary);
  const sanitized = sanitizeForMemory(summary);

  return {
    clean: !detection.hasDetection,
    content: sanitized,
  };
}

import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { PermissionRequest } from "../types.js";

interface PermissionDialogProps {
  request: PermissionRequest;
}

type Option = "allow" | "always" | "deny";

export function PermissionDialog({ request }: PermissionDialogProps) {
  const [selected, setSelected] = useState<Option>("allow");

  useInput((input, key) => {
    if (key.upArrow) {
      setSelected((prev) => {
        if (prev === "deny") return "always";
        if (prev === "always") return "allow";
        return prev;
      });
    } else if (key.downArrow) {
      setSelected((prev) => {
        if (prev === "allow") return "always";
        if (prev === "always") return "deny";
        return prev;
      });
    } else if (key.return) {
      if (selected === "allow") request.onAllow();
      else if (selected === "always") request.onAlwaysAllow();
      else request.onDeny();
    }
  });

  const options: { key: Option; label: string; color: string }[] = [
    { key: "allow", label: "Allow", color: "green" },
    { key: "always", label: "Always Allow", color: "cyan" },
    { key: "deny", label: "Deny", color: "red" },
  ];

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" padding={1}>
      <Box marginBottom={1}>
        <Text color="yellow" bold>
          Permission Required
        </Text>
      </Box>
      <Box marginBottom={1}>
        <Text>
          Tool: <Text bold>{request.toolName}</Text>
        </Text>
      </Box>
      <Box marginBottom={1} flexDirection="column">
        <Text dimColor>Input:</Text>
        <Text dimColor>{JSON.stringify(request.toolInput, null, 2)}</Text>
      </Box>
      <Box flexDirection="column">
        {options.map((opt) => (
          <Box key={opt.key}>
            <Text color={selected === opt.key ? opt.color : "gray"}>
              {selected === opt.key ? "► " : "  "}
              {opt.label}
            </Text>
          </Box>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text dimColor italic>
          ↑↓ to navigate, Enter to select
        </Text>
      </Box>
    </Box>
  );
}

import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import { TextInput } from "./TextInput.js";

interface NewSessionInputProps {
  onSubmit: (alias: string) => void;
  onCancel: () => void;
  error?: string;
}

export function NewSessionInput({ onSubmit, onCancel, error }: NewSessionInputProps) {
  const [value, setValue] = useState("");
  const [validationError, setValidationError] = useState<string | undefined>(error);

  useInput((input, key) => {
    if (key.escape) {
      onCancel();
    }
  });

  const handleSubmit = (input: string) => {
    const trimmed = input.trim();

    // Validation
    if (!trimmed) {
      setValidationError("Session name cannot be empty");
      return;
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
      setValidationError("Use only letters, numbers, hyphens, and underscores");
      return;
    }

    if (trimmed.length > 50) {
      setValidationError("Session name too long (max 50 characters)");
      return;
    }

    setValidationError(undefined);
    onSubmit(trimmed);
  };

  return (
    <Box flexDirection="column" padding={1} borderStyle="single" borderColor="green">
      <Box marginBottom={1}>
        <Text bold color="green">
          Create new session
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text>Enter session name: </Text>
        <TextInput value={value} onChange={setValue} onSubmit={handleSubmit} />
      </Box>

      {validationError && (
        <Box marginBottom={1}>
          <Text color="red">✗ {validationError}</Text>
        </Box>
      )}

      <Box>
        <Text dimColor>Enter to create, Esc to cancel</Text>
      </Box>
    </Box>
  );
}

import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { UserQuestionRequest } from "../../shared/protocol.js";

interface AskUserQuestionProps {
  request: UserQuestionRequest;
  onAnswer: (answers: Record<string, string>, metadata?: Record<string, unknown>) => void;
}

export function AskUserQuestion({ request, onAnswer }: AskUserQuestionProps) {
  const { questions } = request;
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedOptionIndex, setSelectedOptionIndex] = useState(0);

  const currentQuestion = questions[currentIndex];
  const options = currentQuestion.options;

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedOptionIndex((prev) => (prev > 0 ? prev - 1 : options.length - 1));
    } else if (key.downArrow) {
      setSelectedOptionIndex((prev) => (prev < options.length - 1 ? prev + 1 : 0));
    } else if (key.return) {
      // Select current option
      const selectedOption = options[selectedOptionIndex];
      const newAnswers = { ...answers, [currentQuestion.question]: selectedOption.label };
      setAnswers(newAnswers);

      if (currentIndex < questions.length - 1) {
        // Move to next question
        setCurrentIndex(currentIndex + 1);
        setSelectedOptionIndex(0);
      } else {
        // All questions answered
        onAnswer(newAnswers, request.metadata);
      }
    } else if (input >= "1" && input <= "9") {
      // Number key selection
      const index = parseInt(input) - 1;
      if (index < options.length) {
        const selectedOption = options[index];
        const newAnswers = { ...answers, [currentQuestion.question]: selectedOption.label };
        setAnswers(newAnswers);

        if (currentIndex < questions.length - 1) {
          setCurrentIndex(currentIndex + 1);
          setSelectedOptionIndex(0);
        } else {
          onAnswer(newAnswers, request.metadata);
        }
      }
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Box marginBottom={1}>
        <Text bold color="cyan">
          ❓ Question {currentIndex + 1} of {questions.length}
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text bold color="white">
          {currentQuestion.header && `[${currentQuestion.header}] `}
          {currentQuestion.question}
        </Text>
      </Box>

      <Box flexDirection="column" marginBottom={1}>
        {options.map((option, index) => (
          <Box key={index} marginBottom={0}>
            <Text color={index === selectedOptionIndex ? "green" : "gray"}>
              {index === selectedOptionIndex ? "▶ " : "  "}
              <Text color="yellow">{index + 1}.</Text> {option.label}
              {option.description && (
                <Text color="gray"> — {option.description}</Text>
              )}
            </Text>
          </Box>
        ))}
      </Box>

      <Box>
        <Text dimColor>
          ↑↓ Navigate • Enter Select • 1-{options.length} Quick Select
        </Text>
      </Box>
    </Box>
  );
}

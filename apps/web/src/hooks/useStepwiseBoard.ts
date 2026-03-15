import { useState } from 'react';

export interface BlackboardState {
  problem_statement: string;
  written_steps: string[];
}

export interface BlackboardUpdate {
  problem_statement: string;
  append_steps: string[];
}

export function useStepwiseBoard(initial: BlackboardState | null = null) {
  const [board, setBoard] = useState<BlackboardState | null>(initial);

  const applyUpdate = (update: BlackboardUpdate) => {
    setBoard((prev) => {
      const newProblem = update.problem_statement || '';
      const newSteps = update.append_steps || [];

      if (!prev) {
        return { problem_statement: newProblem, written_steps: newSteps };
      }

      // If problem changed significantly (and is not empty), reset steps
      if (newProblem && newProblem !== prev.problem_statement) {
        return { problem_statement: newProblem, written_steps: newSteps };
      }

      // Otherwise append steps ONLY if they aren't already the last step
      // AI sometimes sends the same step multiple times due to retry/thinking logic
      const filteredSteps = newSteps.filter(step => 
        prev.written_steps.length === 0 || 
        prev.written_steps[prev.written_steps.length - 1] !== step
      );

      return {
        problem_statement: newProblem || prev.problem_statement,
        written_steps: [...prev.written_steps, ...filteredSteps],
      };
    });
  };

  return {
    board,
    applyUpdate,
    setBoard,
  };
}

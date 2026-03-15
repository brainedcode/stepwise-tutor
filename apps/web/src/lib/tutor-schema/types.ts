export type TutorUiAction =
  | 'show_problem'
  | 'ask_try_step'
  | 'reveal_hint'
  | 'reveal_next_step'
  | 'show_final_answer'
  | 'ask_for_clearer_image';

export type TutorAttemptStatus = 'not_attempted' | 'correct' | 'partially_correct' | 'incorrect';
export type TutorConfidenceLevel = 'low' | 'medium' | 'high';

export interface TutorProblem {
  raw_text: string;
  clean_text: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  concept_tags: string[];
  problem_type?: string;
}

export interface TutorStep {
  id: string;
  title: string;
  instruction: string;
  visual: string;
  student_action: string;
  hint: string;
  expected_answer_pattern: string;
  revealed: boolean;
}

export interface TutorBoard {
  current_step_index: number;
  total_steps: number;
  steps: TutorStep[];
}

export interface TutorStudentState {
  attempt_status: TutorAttemptStatus;
  likely_mistake_type: string;
  needs_encouragement: boolean;
  confidence_level: TutorConfidenceLevel;
}

export interface TutorFinalAnswer {
  value: string;
  explanation_short: string;
  visible: boolean;
}

export interface BlackboardState {
  problem_statement: string;
  written_steps: string[];
}


export type TutorWorkflowState =
  | 'waiting_for_problem'
  | 'problem_detected'
  | 'generating_plan'
  | 'step_ready'
  | 'waiting_for_student_attempt'
  | 'feedback_on_attempt'
  | 'reveal_next_step'
  | 'final_check'
  | 'celebration'
  | 'unclear_image';

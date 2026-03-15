import type { BlackboardUpdate } from '../../hooks/useStepwiseBoard';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function validateTutorBoardPayload(payload: unknown): payload is BlackboardUpdate {
  if (!isObj(payload)) return false;
  
  if (typeof payload.problem_statement !== 'string') {
    return false;
  }
  
  if (!Array.isArray(payload.append_steps)) {
    return false;
  }

  return true;
}

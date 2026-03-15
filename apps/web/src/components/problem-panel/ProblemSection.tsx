import type { BlackboardState } from '../../hooks/useStepwiseBoard';
import { MathText } from '../MathText';

interface Props {
  board: BlackboardState | null;
}

export function ProblemSection({ board }: Props) {
  return (
    <div className="board-block">
      <div className="board-label">Problem</div>
      <div className="blackboard-problem">
        {board?.problem_statement
          ? <MathText text={board.problem_statement} />
          : 'Capture or attach a problem to begin.'}
      </div>
    </div>
  );
}

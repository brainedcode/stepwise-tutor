import { useRef } from 'react';
import type { BlackboardState } from '../../hooks/useStepwiseBoard';
import { MathText } from '../MathText';

interface Props {
  board: BlackboardState | null;
}

export function TeacherBoardSection({ board }: Props) {
  const steps = board?.written_steps ?? [];
  const hasSteps = steps.length > 0;
  const currentStep = hasSteps ? steps[steps.length - 1] : null;
  const completedSteps = hasSteps ? steps.slice(0, -1) : [];

  // Track previous step count to detect when a new step is added
  const prevStepCountRef = useRef(0);
  const isNewStep = steps.length > prevStepCountRef.current;
  prevStepCountRef.current = steps.length;

  return (
    <div className="board-block">
      <div className="board-label">Current Step</div>
      <div className="current-step-helper">Let&apos;s solve one part at a time.</div>

      {!currentStep ? (
        <div className="blackboard-placeholder">
          Your current teaching step will appear here after you capture or attach a problem.
        </div>
      ) : (
        // key={steps.length} remounts the card on each new step, re-triggering the CSS animation
        <div key={steps.length} className={`current-step-card${isNewStep ? ' step-writing' : ''}`}>
          {/* Strip any "Step N:" prefix the AI wrote and replace with the real index */}
          <div className="current-step-title">
            <span className="step-number">Step {steps.length}:</span>
          </div>
          <div className="current-step-body">
            <MathText text={currentStep.replace(/^step\s*\d+\s*:\s*/i, '')} />
          </div>
        </div>
      )}

      {completedSteps.length > 0 && (
        <details className="completed-steps-accordion">
          <summary>
            <span className="completed-steps-label">Completed Steps</span>
            <span className="completed-steps-count">({completedSteps.length})</span>
          </summary>
          <ul className="step-cards completed-steps-list">
            {completedSteps.map((step, index) => {
              const body = step.replace(/^step\s*\d+\s*:\s*/i, '');
              return (
                <li key={index} className="step-card">
                  <span className="step-number">Step {index + 1}:</span>{' '}
                  <MathText text={body} />
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

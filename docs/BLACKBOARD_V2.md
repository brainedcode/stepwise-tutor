# Blackboard StepWise V2

## Branch
- `feature/blackboard-stepwise-v2`

## Architecture plan
- Keep websocket/session transport and camera ingestion from V1.
- Add strict schema-first tutor payload pipeline (`tutor_schema.py`, `tutor_parser.py`, `prompting.py`).
- Replace right-side chat transcript with state-driven Teacher Blackboard components.
- Keep debug logs hidden in developer console and API logs.

## Updated structure
- `apps/web/src/components/problem-panel/*`
- `apps/web/src/components/teacher-board/*`
- `apps/web/src/components/student-turn/*`
- `apps/web/src/components/hints/*`
- `apps/web/src/components/final-answer/*`
- `apps/web/src/hooks/useTutorSession.ts`
- `apps/web/src/hooks/useStepwiseBoard.ts`
- `apps/web/src/lib/tutor-schema/*`
- `apps/web/src/lib/tutor-state/*`
- `apps/web/src/lib/prompting/*`
- `apps/web/src/lib/ocr/*`
- `apps/web/src/lib/debug/*`
- `apps/api/tutor_schema.py`
- `apps/api/tutor_parser.py`
- `apps/api/prompting.py`

## Tutoring state model
- waiting_for_problem
- problem_detected
- generating_plan
- step_ready
- waiting_for_student_attempt
- feedback_on_attempt
- reveal_next_step
- final_check
- celebration
- unclear_image

## Student attempt flow
1. Student reads current visible step.
2. Student enters attempt in **Your Turn**.
3. App sends attempt for evaluation and classifies likely mistake type.
4. App shows targeted hint or next step without dumping final answer.

## Hint flow
- Hidden by default.
- Reveal one hint at a time using `revealNextHint`.

## Final answer flow
- Hidden by default.
- Reveal only by explicit request or model action.

## Voice behavior
- Narrates only currently visible problem + revealed current step content.
- Hidden steps and hidden final answer are excluded.

## OCR unclear image handling
- If model returns `ui_action=ask_for_clearer_image`, UI enters unclear image panel.
- Student is prompted to capture a clearer image.

## Acceptance checklist
- [x] No chat transcript shown in student UI.
- [x] Problem appears at top of board.
- [x] Steps reveal progressively.
- [x] Final answer hidden by default.
- [x] Student can submit attempt.
- [x] Hints can be revealed independently.
- [x] Voice narration limited to visible content.
- [x] Invalid JSON does not render raw in UI.
- [x] Unclear image state shown.
- [x] Grade-aware context sent to prompt builder.

## Migration notes
- V2 introduces `tutor.board` websocket payload.
- Existing `tutor.text` remains available for debug logging.
- API retry logic requests one model retry when invalid JSON is detected.

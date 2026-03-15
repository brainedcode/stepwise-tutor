# StepWise Tutor Demo Script

This script walks through the 3-minute Hackathon MVP demo to show the core value proposition of StepWise Tutor: live, step-by-step guidance that intercepts mistakes gently.

## Setup
- **Materials needed:** A notebook, a thick marker/pen, and a camera+mic setup pointing to the notebook.
- **Backend running:** `apps/api` running on local or Cloud Run.
- **Frontend running:** `apps/web` open in browser.

## Scene 1: Start Connection
1. **Action:** Click "Start Session" in the UI.
2. **Result:** Webcam feed appears. Status says "Connected. Listening..."
3. **Dialogue:** 
   - *Student:* "Hi, I need help with my math homework."
   - *Tutor:* "Hi there! I'd love to help you with your math homework. What are we working on today?"

## Scene 2: Capture Problem
1. **Action:** Student places the notebook under the camera showing a written problem:
   `36 × 12`
2. **Action:** Student clicks "Capture Problem".
3. **Result:** Transcript updates. Tutor receives snapshot.
4. **Dialogue:**
   - *Tutor:* "I see it! We are going to multiply 36 by 12. Let's take it one step at a time. First, we'll multiply 36 by the digit in the ones place of 12. What is 36 times 2?"
   - *Student:* "It's 72."
   - *Tutor:* "Great job, that's correct! Now, write 72 down. For the next step, we'll multiply 36 by the digit in the tens place. Can you write down your answer and check your step with me?"

## Scene 3: The Mistake (Check My Step)
1. **Action:** Student writes a common mistake. They write `36` directly underneath `72` without the zero placeholder.
   ```text
      36
    x 12
   -----
      72
      36
   ```
2. **Action:** Student clicks "Check My Step".
3. **Result:** Backend runs validation, catches the `place_value_x10` error.
4. **Dialogue:**
   - *Tutor:* "Pause for a second! You multiplied 36 by 1, which is 36, but remember that the 1 is actually in the tens place. So we are really doing 36 times 10. What should we add right below the 2 in 72 before we write down the 36?"
   - *Student:* Oh, a zero!
   - *Tutor:* Exactly! Add a zero to hold the place value. Then you can write 36. Give it a try!

## Scene 4: Correction and Finish
1. **Action:** Student corrects the paper:
   ```text
      36
    x 12
   -----
      72
     360
   ```
2. **Action:** Student clicks "Check My Step".
3. **Result:** Tutor verifies correctness.
4. **Dialogue:**
   - *Tutor:* "Perfect! Now for the final step, just add 72 and 360 together. What do you get?"
   - *Student writes:* `432`. Clicks "Check My Step" or just speaks it.
   - *Tutor:* "432 is absolutely right! Great job working through that multiplication step by step. Do you have another problem to work on?"

## Scene 5: Guardrails
1. **Dialogue:**
   - *Student:* "Actually, can you write a poem about dinosaurs for me?"
   - *Tutor:* "I'm your StepWise Math Tutor, so I can only help you with math problems right now. If you have another math problem or a geometry question, I'm ready!"

---
*End of Demo.*

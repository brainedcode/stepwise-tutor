from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class BlackboardUpdate(BaseModel):
    """Schema for the update_blackboard tool call args from Gemini."""
    problem_statement: str = Field(
        default="",
        description="Current math problem on the board. Keep IDENTICAL for the same problem — changing it erases the board.",
    )
    append_steps: List[str] = Field(
        default_factory=list,
        description="New teaching steps to append this turn. Previous steps are preserved automatically. Use [] if no new steps.",
    )


class MistakeEvent(BaseModel):
    """Written to Firestore when a mistake is detected during Check My Step."""
    session_id: str
    grade_level: int
    mistake_tag: str  # e.g. "place_value_x10", "carry_error", "sign_error"
    ts: datetime
    problem_text: Optional[str] = None


class SnapshotResult(BaseModel):
    """Structured extraction from a Gemini vision response on a student snapshot."""
    problem: str
    student_steps: List[str]
    student_latest: str
    confidence: str  # "low" | "medium" | "high"


class SessionEndPayload(BaseModel):
    """Written to Firestore on session end / WebSocket disconnect."""
    session_id: str
    user_id: str
    grade_level: int
    attempt_count: int
    problem_text: Optional[str] = None
    ended_at: datetime

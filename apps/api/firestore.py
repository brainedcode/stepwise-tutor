import os
import logging
from google.cloud import firestore
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

# Initialize Firestore DB (Stubbed if not configured)
db = None
try:
    if os.environ.get("GOOGLE_CLOUD_PROJECT") or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        db = firestore.Client()
        logger.info("Firestore client initialized successfully.")
    else:
        logger.warning("Firestore configuration not found. Skipping Firestore Initialization.")
except Exception as e:
    logger.error(f"Error initializing Firestore: {e}")

def record_mistake(session_id: str, grade: int, mistake_tag: str, problem_text: str = "") -> None:
    """Append a mistake tag to the student's recent_interventions array."""
    if db is None:
        logger.info(f"[Firestore stub] record_mistake: session={session_id} tag={mistake_tag}")
        return

    try:
        doc_ref = db.collection("students").document(session_id)
        entry: dict = {"ts": datetime.now(timezone.utc), "mistake_tag": mistake_tag}
        if problem_text:
            entry["problem_text"] = problem_text
        doc_ref.set(
            {"grade_level": grade, "recent_interventions": firestore.ArrayUnion([entry])},
            merge=True,
        )
        logger.info(f"Firestore: recorded mistake '{mistake_tag}' for session {session_id}")
    except Exception as e:
        logger.error(f"Firestore record_mistake failed: {e}")


def flush_session(
    session_id: str,
    user_id: str,
    grade_level: int,
    attempt_count: int,
    problem_text: str | None,
) -> None:
    """Write a session summary document on session end / WS disconnect."""
    if db is None:
        logger.info(
            f"[Firestore stub] flush_session: session={session_id} attempts={attempt_count}"
        )
        return

    try:
        doc_ref = (
            db.collection("students")
            .document(session_id)
            .collection("sessions")
            .document(session_id)
        )
        doc_ref.set({
            "user_id": user_id,
            "grade_level": grade_level,
            "attempt_count": attempt_count,
            "problem_text": problem_text,
            "ended_at": datetime.now(timezone.utc),
        })
        logger.info(f"Firestore: flushed session summary for {session_id}")
    except Exception as e:
        logger.error(f"Firestore flush_session failed: {e}")

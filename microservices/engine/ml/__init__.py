"""UniTik Python ML package facade."""

from .fraud import SKLEARN_AVAILABLE, score_booking_fraud
from .surge import recommend_surge_pricing
from .turnout import predict_event_turnout

ML_BACKEND = "scikit-learn" if SKLEARN_AVAILABLE else "stdlib-zscore"

__all__ = [
    "ML_BACKEND",
    "SKLEARN_AVAILABLE",
    "predict_event_turnout",
    "recommend_surge_pricing",
    "score_booking_fraud",
]
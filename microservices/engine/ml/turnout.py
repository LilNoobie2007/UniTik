"""Predictive event turnout & gate staffing resource forecaster."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

from .coerce import to_float, to_int


def predict_event_turnout(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Forecast final seats booked, no-show-adjusted turnout, and gate staffing."""
    capacity = max(0, to_int(payload.get("capacity"), 0))
    sold = max(0, to_int(payload.get("sold"), 0))
    page_views = max(0, to_int(payload.get("page_views"), 0))
    waitlist = max(0, to_int(payload.get("waitlist_waiting"), 0))
    days_left = max(0.0, to_float(payload.get("days_until_event"), 0.0))
    avg_price = max(0.0, to_float(payload.get("avg_price"), 0.0))
    observed_check_in_pct = payload.get("observed_check_in_rate_pct")

    timeline_raw = payload.get("booking_timeline")
    daily_counts: List[int] = []
    if isinstance(timeline_raw, list):
        for pt in timeline_raw[-14:]:
            if isinstance(pt, dict):
                daily_counts.append(max(0, to_int(pt.get("bookings"), 0)))

    if daily_counts:
        recent = daily_counts[-7:]
        weights = [float(i + 1) for i in range(len(recent))]
        weighted_velocity = sum(c * w for c, w in zip(recent, weights)) / sum(weights)
    elif page_views > 0 and sold == 0 and days_left > 0:
        weighted_velocity = max(0.2, (page_views * 0.04) / max(1.0, days_left))
    else:
        weighted_velocity = 0.0

    remaining = max(0, capacity - sold)
    if capacity <= 0:
        projected_bookings = sold
        uncapped_demand = sold + waitlist
    elif remaining == 0:
        projected_bookings = capacity
        uncapped_demand = sold + int(round(waitlist * 0.65))
    else:
        raw_future = weighted_velocity * min(days_left, 60.0)
        waitlist_boost = waitlist * 0.60
        projected_future = raw_future + waitlist_boost
        uncapped_demand = int(round(sold + projected_future))
        projected_bookings = min(capacity, int(round(sold + projected_future)))

    show_prior = 0.86 if avg_price > 0 else 0.72
    if observed_check_in_pct is not None and sold >= 10:
        obs = max(0.0, min(1.0, to_float(observed_check_in_pct, 0.0) / 100.0))
        show_rate = round(0.65 * obs + 0.35 * show_prior, 3) if obs > 0.0 else show_prior
    else:
        show_rate = show_prior

    projected_turnout = int(round(projected_bookings * show_rate))
    sellout_days: Optional[float] = None
    if remaining == 0 and capacity > 0:
        sellout_days = 0.0
    elif remaining > 0 and weighted_velocity > 0.05:
        sellout_days = round(remaining / weighted_velocity, 1)

    recommended_scanners = max(1, math.ceil(max(1, projected_turnout) / 120))
    recommended_help_desks = max(1, math.ceil(max(1, projected_turnout) / 350))

    if len(daily_counts) >= 5:
        confidence = "high"
    elif len(daily_counts) >= 2 or sold >= 5:
        confidence = "medium"
    else:
        confidence = "low"

    return {
        "ok": True,
        "daily_velocity": round(weighted_velocity, 2),
        "projected_bookings": projected_bookings,
        "uncapped_demand": uncapped_demand,
        "expected_show_rate_pct": round(show_rate * 100.0, 1),
        "projected_turnout": projected_turnout,
        "estimated_sellout_days": sellout_days,
        "recommended_scanners": recommended_scanners,
        "recommended_help_desks": recommended_help_desks,
        "confidence": confidence,
        "model": "python-weighted-velocity-v1",
    }
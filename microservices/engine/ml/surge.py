"""Bounded dynamic surge pricing elasticity engine (0.90x–1.50x)."""

from __future__ import annotations

from typing import Any, Dict, List

from .coerce import to_float, to_int


def recommend_surge_pricing(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Recommend bounded dynamic pricing while leaving free campus passes at ₹0."""
    base_price = max(0.0, to_float(payload.get("base_price"), 0.0))
    capacity = max(0, to_int(payload.get("capacity"), 0))
    sold = max(0, to_int(payload.get("sold"), 0))
    waitlist = max(0, to_int(payload.get("waitlist_waiting"), 0))
    days_left = max(0.0, to_float(payload.get("days_until_event"), 0.0))
    daily_velocity = max(0.0, to_float(payload.get("daily_velocity"), 0.0))

    if base_price <= 0.0:
        return {
            "ok": True,
            "base_price": 0.0,
            "suggested_price": 0.0,
            "multiplier": 1.0,
            "delta_pct": 0.0,
            "demand_tier": "free",
            "scarcity_score": 0.0,
            "demand_pressure": 0.0,
            "reason": "Free campus tier — keep at ₹0 or add a paid VIP/Early Bird tier to use dynamic pricing.",
            "model": "python-surge-elasticity-v1",
        }

    fill_rate = float(sold) / float(capacity) if capacity > 0 else 0.0
    remaining = max(0, capacity - sold)
    needed_daily = float(remaining) / max(1.0, days_left) if days_left > 0 else float(remaining)
    demand_pressure = 2.0 if remaining == 0 else min(2.0, daily_velocity / max(0.5, needed_daily))

    scarcity = min(1.0, fill_rate + (min(waitlist, 50) / 100.0))
    multiplier = 1.0
    reasons: List[str] = []

    if waitlist > 0:
        wl_bump = min(0.20, 0.06 + (waitlist / 80.0))
        multiplier += wl_bump
        reasons.append(f"{waitlist} queued on waitlist")

    if fill_rate >= 0.85:
        multiplier += 0.18
        reasons.append(f"{round(fill_rate * 100)}% seats filled (high scarcity)")
    elif fill_rate >= 0.65:
        multiplier += 0.08
        reasons.append(f"{round(fill_rate * 100)}% seats filled")

    if demand_pressure >= 1.35 and remaining > 0:
        multiplier += 0.10
        reasons.append("booking pace ahead of schedule")
    elif fill_rate < 0.20 and 0.0 < days_left <= 5.0 and waitlist == 0:
        multiplier -= 0.10
        reasons.append("slow fill with under 5 days left")

    multiplier = max(0.90, min(1.50, multiplier))
    raw_price = base_price * multiplier
    suggested_price = max(10.0, round(raw_price / 10.0) * 10.0)
    delta_pct = round(((suggested_price - base_price) / base_price) * 100.0, 1)

    if multiplier >= 1.25:
        demand_tier = "surge"
    elif multiplier >= 1.08:
        demand_tier = "high"
    elif multiplier < 0.98:
        demand_tier = "soft"
    else:
        demand_tier = "steady"

    reason_text = "; ".join(reasons) if reasons else "balanced demand and remaining capacity"

    return {
        "ok": True,
        "base_price": round(base_price, 2),
        "suggested_price": round(suggested_price, 2),
        "multiplier": round(multiplier, 2),
        "delta_pct": delta_pct,
        "demand_tier": demand_tier,
        "scarcity_score": round(scarcity, 2),
        "demand_pressure": round(demand_pressure, 2),
        "reason": reason_text.capitalize() + ".",
        "model": "python-surge-elasticity-v1",
    }
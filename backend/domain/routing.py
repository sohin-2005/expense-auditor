"""Audixa Multi-Lane Approval Matrix Router.

Implements the configurable routing matrix from §4 Step 4 of the Audixa Automation Blueprint:
- Routes claims based on Claim Total (in INR) × Risk Band (Low/Medium/High).
- Enforces non-negotiable rules: hard stops ALWAYS route to human reviewers; low-risk < ₹2,000 can auto-approve.
- Manages 10% post-hoc sampling draw for auto-approved claims.
"""
import random
import logging
from typing import Dict, Any, List, Tuple, Optional

from domain.state_machine import AUTO_APPROVED, PENDING_MANAGER, PENDING_FINANCE, PENDING_CFO

logger = logging.getLogger(__name__)


def route_claim_by_matrix(
    claim_total_inr: float,
    risk_band: str,
    has_hard_stops: bool = False,
    is_preapproved_trip: bool = False,
    rules: Optional[List[Dict[str, Any]]] = None,
    sampling_rate: float = 0.10,
    submitter_role: str = "employee",
    has_cfo_in_company: bool = False,
) -> Dict[str, Any]:
    """Determine the approval lane, target state, and required review steps for a claim.
    
    Args:
        claim_total_inr: Total claim amount converted to base currency.
        risk_band: 'Low', 'Medium', or 'High'.
        has_hard_stops: True if any severe rule violations (e.g. category block, duplicate) exist.
        is_preapproved_trip: If True, moves one column to the left (e.g. Medium -> Low).
        rules: Optional custom company approval matrix rules.
        sampling_rate: Post-hoc sample draw probability (default 10%).
        submitter_role: Role of the person filing the claim ('employee', 'manager', 'finance').
        has_cfo_in_company: True if at least one active 'cfo' profile exists in the company.
    """
    clean_submitter_role = str(submitter_role or "employee").strip().lower()

    # Governance rule: Manager and Finance team claims NEVER self-approve or route
    # back to peer queues; they escalate to CFO / higher-level review.
    if clean_submitter_role == "finance":
        return {
            "lane": "cfo",
            "target_state": PENDING_CFO,
            "required_steps": ["cfo"],
            "is_auto_approved": False,
            "is_sampled": False,
            "reason": "Finance team claim: routed to CFO / Executive approval",
        }

    if clean_submitter_role == "manager":
        if has_cfo_in_company:
            return {
                "lane": "cfo",
                "target_state": PENDING_CFO,
                "required_steps": ["cfo"],
                "is_auto_approved": False,
                "is_sampled": False,
                "reason": "Manager claim: routed to CFO / Executive approval",
            }
        return {
            "lane": "finance",
            "target_state": PENDING_FINANCE,
            "required_steps": ["finance"],
            "is_auto_approved": False,
            "is_sampled": False,
            "reason": "Manager claim: routed to Finance approval (no CFO appointed yet)",
        }

    # Rule 1: Hard stops always bypass auto-approval and require Finance review
    if has_hard_stops:
        return {
            "lane": "finance",
            "target_state": PENDING_FINANCE,
            "required_steps": ["manager", "finance"],
            "is_auto_approved": False,
            "is_sampled": False,
            "reason": "Hard stop policy violation or duplicate detected: routed directly to Finance review",
        }

    # Adjust effective risk band if pre-approved trip envelope
    effective_band = risk_band
    if is_preapproved_trip:
        if risk_band == "Medium":
            effective_band = "Low"
        elif risk_band == "High":
            effective_band = "Medium"

    # Match against Approval Matrix Rules
    steps = ["manager"]
    if claim_total_inr < 2000:
        if effective_band == "Low":
            steps = ["auto"]
        elif effective_band == "Medium":
            steps = ["manager"]
        else:
            steps = ["manager", "finance"]
    elif claim_total_inr <= 10000:
        if effective_band in {"Low", "Medium"}:
            steps = ["manager"]
        else:
            steps = ["manager", "finance"]
    elif claim_total_inr <= 50000:
        steps = ["manager", "finance"]
    else:
        steps = ["manager", "finance", "cfo" if has_cfo_in_company else "senior_mgmt"]

    # Auto-Approval Path
    if "auto" in steps:
        # Check if pulled for post-hoc 10% sampling audit
        is_sampled = random.random() < sampling_rate
        return {
            "lane": "auto",
            "target_state": AUTO_APPROVED,
            "required_steps": [],
            "is_auto_approved": True,
            "is_sampled": is_sampled,
            "reason": "Low-risk claim under 2,000: qualified for touchless auto-approval" + (
                " (flagged for post-hoc random sample audit)" if is_sampled else ""
            ),
        }

    # Human Approval Lanes
    first_step = steps[0]
    if first_step in {"cfo", "senior_mgmt"}:
        target_state = PENDING_CFO
    elif first_step == "finance":
        target_state = PENDING_FINANCE
    else:
        target_state = PENDING_MANAGER

    return {
        "lane": first_step,
        "target_state": target_state,
        "required_steps": steps,
        "is_auto_approved": False,
        "is_sampled": False,
        "reason": f"Routed to {first_step.title()} based on amount ({claim_total_inr:,.2f}) and risk ({effective_band})",
    }

import os
from datetime import datetime

from fastapi import APIRouter, HTTPException

from backend.sms import send_sms


def emergency_alert() -> dict:
    # The number comes from the server's own settings, never from the request:
    # otherwise anyone who can reach the API could text any number on this account.
    phone = os.getenv("EMERGENCY_PHONE")
    if not phone:
        return {"success": False, "message": "no EMERGENCY_PHONE is set in .env"}

    result = send_sms(
        phone,
        f"🚨 EMERGENCY ALERT\nUser needs immediate assistance!\n\nTime: {datetime.now():%H:%M:%S}",
    )
    if not result["success"]:
        return {"success": result["success"], "message": result["error"]}
    return {"success": True, "message": result["message"]}


router = APIRouter()


@router.post("/api/emergency")
def alert():
    result = emergency_alert()
    if not result["success"]:
        status = 504 if result["success"] is None else 502
        raise HTTPException(status, result["message"])
    return {"message": result["message"]}

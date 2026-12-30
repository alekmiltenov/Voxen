import os
from datetime import datetime

from backend.sms import send_sms


def emergency_alert() -> dict:
    # The number comes from the server's own settings, never from the request:
    # otherwise anyone who can reach the API could text any number on this account.
    phone = os.getenv("EMERGENCY_PHONE")
    if not phone:
        return {"success": False, "message": "Alert NOT sent: no EMERGENCY_PHONE is set in .env"}

    result = send_sms(
        phone,
        f"🚨 EMERGENCY ALERT\nUser needs immediate assistance!\n\nTime: {datetime.now():%H:%M:%S}",
    )
    if not result["success"]:
        reason = result.get("error") or result["message"]
        return {"success": False, "message": f"Alert NOT sent: {reason}"}
    return {"success": True, "message": result["message"]}

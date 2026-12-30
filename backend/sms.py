"""Sends a text message with Twilio and reports only what is known about it."""

import os
import time

_FAILED = {"failed", "undelivered", "canceled"}
_CHECK_AFTER_SECONDS = (0.5, 1, 1.5, 2)


def _reason(error_code, text) -> str:
    if str(error_code) == "21608":
        return "Twilio trial accounts can only text numbers that were verified in the Twilio Console."
    return text or "Twilio gave no reason"


def make_client(sid, token):
    from twilio.http.http_client import TwilioHttpClient
    from twilio.rest import Client

    return Client(sid, token, http_client=TwilioHttpClient(timeout=10))


def send_sms(to_phone: str, message: str) -> dict:
    account_sid = os.getenv("ACCOUNT_SID")
    auth_token = os.getenv("AUTH_TOKEN")
    messaging_service_sid = os.getenv("MESSAGING_SERVICE_SID")
    if not all([account_sid, auth_token, messaging_service_sid]):
        return {
            "success": False,
            "message": "SMS not sent",
            "error": "Twilio is not set up (ACCOUNT_SID, AUTH_TOKEN and MESSAGING_SERVICE_SID in .env)",
        }

    client = make_client(account_sid, auth_token)
    try:
        sms = client.messages.create(
            messaging_service_sid=messaging_service_sid, body=message, to=to_phone
        )
    except Exception as e:  # noqa: BLE001 - never expose account details
        # str(e) can contain the account number, e.msg is only Twilio's sentence.
        text = getattr(e, "msg", None) or "Twilio could not be reached"
        return {
            "success": False,
            "message": "SMS not sent",
            "error": _reason(getattr(e, "code", None), text),
        }

    # Twilio accepts a message first and finds out a moment later whether it can be delivered.
    for seconds in _CHECK_AFTER_SECONDS:
        if sms.status == "delivered" or sms.status in _FAILED:
            break
        time.sleep(seconds)
        try:
            sms = client.messages(sms.sid).fetch()
        except Exception:  # noqa: BLE001, S112 - delivery remains unknown
            continue  # It was accepted. Not being able to ask again does not change that.

    if sms.status in _FAILED or sms.error_code:
        return {
            "success": False,
            "message": "SMS not delivered",
            "error": _reason(sms.error_code, sms.error_message),
        }
    if sms.status == "delivered":
        return {"success": True, "message": "SMS delivered"}
    return {
        "success": True,
        "message": "SMS accepted, but delivery is not confirmed yet",
    }

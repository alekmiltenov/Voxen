import pytest
from fastapi import HTTPException

from backend import emergency


def alert(monkeypatch, phone, sms_result):
    sent = []
    if phone:
        monkeypatch.setenv("EMERGENCY_PHONE", phone)
    else:
        monkeypatch.delenv("EMERGENCY_PHONE", raising=False)
    monkeypatch.setattr(
        emergency, "send_sms", lambda to, text: sent.append(to) or sms_result
    )
    return emergency.emergency_alert(), sent


def test_a_failed_sms_is_never_reported_as_sent(monkeypatch):
    result, _ = alert(
        monkeypatch,
        "+15550100",
        {"success": False, "message": "SMS not sent", "error": "no credit"},
    )
    assert result == {"success": False, "message": "no credit"}


@pytest.mark.parametrize("success, status", [(False, 502), (None, 504)])
def test_the_status_says_whether_it_is_certain(monkeypatch, success, status):
    alert(monkeypatch, "+15550100", {"success": success, "error": "the reason"})
    with pytest.raises(HTTPException) as error:
        emergency.alert()
    assert (error.value.status_code, error.value.detail) == (status, "the reason")


def test_without_a_configured_number_nothing_is_sent(monkeypatch):
    result, sent = alert(monkeypatch, None, {"success": True, "message": "sent"})
    assert not result["success"] and sent == []


def test_the_alert_goes_to_the_configured_number(monkeypatch):
    result, sent = alert(
        monkeypatch, "+15550100", {"success": True, "message": "SMS delivered"}
    )
    assert result == {"success": True, "message": "SMS delivered"} and sent == [
        "+15550100"
    ]

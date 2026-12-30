import ssl
from types import SimpleNamespace

import pytest
import requests
from twilio.base.exceptions import TwilioRestException
from urllib3.exceptions import (
    MaxRetryError,
    NameResolutionError,
    ProtocolError,
    ProxyError,
    SSLError,
)

from backend import sms


@pytest.fixture
def twilio(monkeypatch):
    """Replaces Twilio with one that goes through the given states, one per question."""
    for name in ("ACCOUNT_SID", "AUTH_TOKEN", "MESSAGING_SERVICE_SID"):
        monkeypatch.setenv(name, "test")
    clock = SimpleNamespace(now=0.0)
    clock.monotonic = lambda: clock.now
    clock.sleep = lambda seconds: setattr(clock, "now", clock.now + seconds)
    monkeypatch.setattr(sms, "time", clock)

    def play(*states):
        states = list(states)

        def answer(**_):
            state = states.pop(0) if len(states) > 1 else states[0]
            if isinstance(state, TimeoutError):
                clock.sleep(play.http.timeout)
            if isinstance(state, Exception):
                raise state
            status, code = state if isinstance(state, tuple) else (state, None)
            return SimpleNamespace(
                sid="SM1",
                status=status,
                error_code=code,
                error_message="unreachable phone",
            )

        class Messages:
            create = staticmethod(answer)

            def __call__(self, sid):
                return SimpleNamespace(fetch=answer)

        play.http = SimpleNamespace(timeout=10)
        client = SimpleNamespace(messages=Messages(), http_client=play.http)
        monkeypatch.setattr(sms, "make_client", lambda *_: client)
        return sms.send_sms("+15550100", "help")

    play.clock = clock
    return play


def test_a_message_that_fails_after_it_was_accepted_is_a_failure(twilio):
    result = twilio("queued", "sent", ("undelivered", 30003))
    assert not result["success"] and result["error"] == "unreachable phone"


def test_delivered_is_only_said_when_twilio_says_so(twilio):
    assert twilio("queued", "sent", "delivered") == {
        "success": True,
        "message": "SMS delivered",
    }
    assert "not confirmed" in twilio("queued")["message"]


def test_losing_the_connection_after_sending_does_not_mean_not_sent(twilio):
    result = twilio("queued", ConnectionError("gone"))
    assert result["success"] and "not confirmed" in result["message"]


def test_a_silent_twilio_does_not_keep_the_person_waiting(twilio):
    assert "not confirmed" in twilio("queued", TimeoutError())["message"]
    assert twilio.clock.now < 6


def test_a_refused_message_gives_the_reason_without_account_details(twilio):
    url = "/Accounts/AC-secret/Messages"
    result = twilio(TwilioRestException(400, url, "The number is not valid", 21211))
    assert result["success"] is False and result["error"] == "The number is not valid"


@pytest.mark.parametrize(
    "lost",
    [
        requests.ReadTimeout("private"),
        requests.ConnectionError(ProtocolError("Connection aborted.")),
        requests.exceptions.SSLError(
            MaxRetryError(None, "/", SSLError(ssl.SSLError()))
        ),
        TwilioRestException(503, "/Accounts/AC-secret/Messages", "Unavailable"),
    ],
)
def test_a_lost_answer_is_never_called_not_sent(twilio, lost):
    result = twilio(lost)
    assert result["success"] is None
    assert result["error"] == (
        "Twilio did not answer. Nobody knows whether the SMS went out."
    )


@pytest.mark.parametrize(
    "reason",
    [
        NameResolutionError("api.twilio.com", None, OSError()),
        ProxyError("Unable to connect to proxy", OSError()),
        SSLError(ssl.SSLCertVerificationError()),
    ],
)
def test_without_a_connection_it_is_certain_that_nothing_went_out(twilio, reason):
    result = twilio(requests.ConnectionError(MaxRetryError(None, "/", reason)))
    assert result["success"] is False and "could not be reached" in result["error"]


def test_without_twilio_nothing_is_sent(monkeypatch):
    monkeypatch.delenv("AUTH_TOKEN", raising=False)
    result = sms.send_sms("+15550100", "help")
    assert not result["success"] and "not set up" in result["error"]

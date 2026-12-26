# SPDX-License-Identifier: Apache-2.0
"""The MAC covers the bytes on the wire, before decoding or normalization."""

import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Mapping

TIMESTAMP = "x-live-meeting-timestamp"
NONCE = "x-live-meeting-nonce"
SIGNATURE = "x-live-meeting-signature"
HEADERS = (TIMESTAMP, NONCE, SIGNATURE)
WINDOW_SECONDS = 30


def valid_id(value: object) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 256
        and not re.search(r"[\s\x00-\x1f\x7f-\x9f\ud800-\udfff\ufeff]", value)
        and len(value.encode("utf-16-le")) <= 512
    )


class Signer:
    def __init__(self, secret: bytes):
        self._secret = secret
        self._seen: dict[str, int] = {}
        self._swept = 0

    def _mac(self, method: str, path: str, ts: str, nonce: str, body: bytes) -> str:
        digest = hashlib.sha256(body).hexdigest()
        message = f"{method.upper()}\n{path}\n{ts}\n{nonce}\n{digest}".encode()
        return hmac.digest(self._secret, message, "sha256").hex()

    def sign(self, method: str, path: str, body: bytes) -> dict[str, str]:
        ts, nonce = str(int(time.time())), secrets.token_hex(16)
        return {TIMESTAMP: ts, NONCE: nonce, SIGNATURE: self._mac(method, path, ts, nonce, body)}

    def verify(self, method: str, path: str, body: bytes, headers: Mapping[str, str]) -> bool:
        ts, nonce, mac = (headers.get(key, "") for key in HEADERS)
        now = int(time.time())
        if (
            not re.fullmatch("[1-9][0-9]{0,10}", ts)
            or not valid_id(nonce)
            or not re.fullmatch("[0-9a-f]{64}", mac)
            or abs(now - int(ts)) > WINDOW_SECONDS
            or not hmac.compare_digest(self._mac(method, path, ts, nonce, body), mac)
        ):
            return False
        # One event loop, no suspension between lookup and consumption. Keep
        # future-dated nonces until the end of THEIR entire acceptance window.
        if now != self._swept:
            self._seen = {n: until for n, until in self._seen.items() if until >= now}
            self._swept = now
        if nonce in self._seen or len(self._seen) >= 65536:
            return False
        self._seen[nonce] = int(ts) + WINDOW_SECONDS
        return True

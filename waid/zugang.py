# SPDX-License-Identifier: GPL-3.0-only
"""Passwortschutz für Waid, nur wenn man ihn einschaltet.

Gespeichert ist nur eine Prüfsumme (scrypt), dazu die Prüfsummen der angemeldeten Browser. Vergessen? Die Datei
zugang.json in STATE_DIRECTORY löschen, dann ist der Schutz aus. Anfragen vom Rechner selbst brauchen kein Passwort."""
import hashlib
import hmac
import http.cookies
import json
import os
import secrets
import threading
import time

import telescopius

NAME, LANG, GERAETE = "waid", 8, 30  # Name des Cookies, kürzestes Passwort, so viele Browser bleiben angemeldet
BREMSE = 1.0  # Sekunden nach einem falschen Passwort, eins nach dem anderen
LOKAL = ("127.0.0.1", "::1")
OFFEN = ("/anmelden", "/app.css", "/tablet.css", "/nacht.js", "/logo.svg", "/logo-180.png", "/app.webmanifest", "/status.webmanifest")
SCHLOSS, RATEN = threading.Lock(), threading.Lock()


def _pfad():
    return os.path.join(telescopius.SICHERUNG, "zugang.json")


def _lies():
    """None: kein Schutz. Ist die Datei da, aber unlesbar, bleibt der Schutz an und niemand kommt hinein."""
    try:
        with open(_pfad(), encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return {}


def _schreib(d):
    os.makedirs(telescopius.SICHERUNG, exist_ok=True)
    with open(os.open(_pfad() + ".neu", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(_pfad() + ".neu", _pfad())


def _summe(passwort, salz):
    return hashlib.scrypt(passwort.encode(), salt=bytes.fromhex(salz), n=2 ** 14, r=8, p=1).hex()


def _kurz(marke):
    return hashlib.sha256(marke.encode()).hexdigest()


def an():
    return _lies() is not None


def erlaubt(adresse, cookie):
    d = _lies()
    if d is None or adresse in LOKAL:
        return True
    try:
        marke = http.cookies.SimpleCookie(cookie or "")[NAME].value
    except (KeyError, http.cookies.CookieError):
        return False
    return any(isinstance(m, str) and hmac.compare_digest(m, _kurz(marke)) for m in d.get("marken", []))


def _pruefe(passwort):
    with RATEN:
        d = _lies() or {}
        try:
            if isinstance(passwort, str) and len(passwort) <= 200 and hmac.compare_digest(_summe(passwort, d["salz"]), d["summe"]):
                return
        except (KeyError, TypeError, ValueError):
            pass
        time.sleep(BREMSE)
    raise telescopius.Fehler("Das Passwort stimmt nicht.")


def melde_an(passwort):
    """Gibt die Marke für das Cookie zurück."""
    _pruefe(passwort)
    marke = secrets.token_urlsafe(32)
    with SCHLOSS:
        d = _lies()
        if d is not None:
            d["marken"] = [*d.get("marken", []), _kurz(marke)][-GERAETE:]
            _schreib(d)
    return marke


def stelle(alt, neu):
    """neu als Text schaltet ein oder ändert, None schaltet aus. Alle anderen Browser müssen sich danach neu anmelden."""
    if neu is not None and (not isinstance(neu, str) or not LANG <= len(neu) <= 200):
        raise telescopius.Fehler(f"Das neue Passwort braucht mindestens {LANG} Zeichen.")
    if an():
        _pruefe(alt)
    with SCHLOSS:
        if neu is None:
            if os.path.exists(_pfad()):
                os.remove(_pfad())
            return None
        marke, salz = secrets.token_urlsafe(32), secrets.token_hex(16)
        _schreib({"salz": salz, "summe": _summe(neu, salz), "marken": [_kurz(marke)]})
    return marke

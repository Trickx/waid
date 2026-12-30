# SPDX-License-Identifier: GPL-3.0-only
"""Rundumbild des Aufstellorts für die 3D-Ansicht. Es liegt nur in STATE_DIRECTORY, denn es zeigt meist das eigene Zuhause.

Lage wie bei Stellarium (landscape.ini, type = spherical): Ohne Drehung ist der linke Bildrand Osten,
angle_rotatez dreht ihn weiter nach Süden, maptex_top und maptex_bottom sind die Höhen des oberen und unteren Randes."""
import json
import math
import os
import threading
import time

import telescopius

GRENZE = 32 * 1024 * 1024
VORGABE = {"dreh": 0.0, "oben": 90.0, "unten": -90.0}
SCHLOSS = threading.Lock()


def _pfad(name):
    return os.path.join(telescopius.SICHERUNG, name)


def _art(daten):
    if daten[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if daten[:4] == b"RIFF" and daten[8:12] == b"WEBP":
        return "image/webp"
    return "image/jpeg" if daten[:3] == b"\xff\xd8\xff" else None


def _lage(d):
    """Prüft Drehung und Ränder. Was fehlt, bleibt weg."""
    erg = {}
    for k, grenze in (("dreh", 360), ("oben", 90), ("unten", 90)):
        if k in d:
            try:
                w = float(d[k])
            except (TypeError, ValueError):
                raise telescopius.Fehler("Die Lage des Panoramas ist keine Zahl.")
            if not math.isfinite(w) or abs(w) > grenze:
                raise telescopius.Fehler("Die Lage des Panoramas ist ungültig.")
            erg[k] = w
    return erg


def _schreib(name, daten):
    os.makedirs(telescopius.SICHERUNG, exist_ok=True)
    with open(os.open(_pfad(name) + ".neu", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
        f.write(daten)
    os.replace(_pfad(name) + ".neu", _pfad(name))


def stand():
    try:
        with open(_pfad("panorama.json"), encoding="utf-8") as f:
            d = json.load(f)
        if os.path.isfile(_pfad("panorama.bild")):
            return {"da": True, "v": int(d["v"]), **{k: float(d[k]) for k in VORGABE}}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {"da": False}


def bild():
    """Bild und Art, None ohne Panorama."""
    try:
        with open(_pfad("panorama.bild"), "rb") as f:
            daten = f.read()
    except OSError:
        return None
    return (daten, _art(daten)) if _art(daten) else None


def nimm(daten, lage):
    if _art(daten) is None:
        raise telescopius.Fehler("Das Panorama muss ein PNG, WebP oder JPEG sein.")
    lage = {**VORGABE, **_lage(lage)}
    if lage["oben"] <= lage["unten"]:
        raise telescopius.Fehler("Der obere Rand des Panoramas liegt nicht über dem unteren.")
    with SCHLOSS:
        _schreib("panorama.bild", daten)
        _schreib("panorama.json", json.dumps({"v": int(time.time() * 1000), **lage}).encode())


def tu(d):
    """Dreht oder löscht das Panorama."""
    with SCHLOSS:
        if d.get("was") == "weg":
            for name in ("panorama.json", "panorama.bild"):
                try:
                    os.remove(_pfad(name))
                except FileNotFoundError:
                    pass
            return
        s = stand()
        if not s["da"]:
            raise telescopius.Fehler("Es gibt noch kein Panorama.")
        if "dreh" not in d:
            raise ValueError("dreh")
        _schreib("panorama.json", json.dumps({**{k: s[k] for k in ("v", *VORGABE)}, **_lage({"dreh": d["dreh"]})}).encode())

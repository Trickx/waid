# SPDX-License-Identifier: GPL-3.0-only
"""Misst, wie hell das letzte Bild von INDIGO ist. INDIGO selbst gibt keinen Mittelwert aus."""
import re
import struct
import sys
import urllib.request
from array import array

import telescopius

PFAD = re.compile(r"/blob/0x[0-9a-fA-F]{1,16}\.raw")
GRENZE = 400 * 1024 * 1024
# Signatur: (Kanäle, Typ für array, größter Wert)
ARTEN = {b"RAW1": (1, "B", 255), b"RAW2": (1, "H", 65535), b"RAW3": (3, "B", 255), b"RAW6": (3, "H", 65535)}


def hole(pfad):
    if not PFAD.fullmatch(pfad):
        raise telescopius.Fehler("INDIGO hat kein RAW-Bild geliefert.")
    host, port = telescopius.INDIGO
    try:
        with urllib.request.urlopen(f"http://{host}:{port}{pfad}", timeout=30) as r:
            daten = r.read(GRENZE + 1)
    except OSError as e:
        raise telescopius.Fehler(f"Das Bild ließ sich nicht von INDIGO laden ({e}).")
    if len(daten) > GRENZE:
        raise telescopius.Fehler("Das Bild ist zu groß.")
    return daten


def miss(daten):
    """Median je Farbkanal als Anteil am größten Wert. Ein Farbsensor hat vier Kanäle im 2×2-Raster."""
    art = ARTEN.get(daten[:4])
    if art is None or len(daten) < 12:
        raise telescopius.Fehler("INDIGO hat kein lesbares RAW-Bild geliefert.")
    kanaele, typ, voll = art
    breite, hoehe = struct.unpack("<II", daten[4:12])
    zeile = breite * kanaele * array(typ).itemsize
    if breite < 2 or hoehe < 2 or len(daten) < 12 + zeile * hoehe:
        raise telescopius.Fehler("Das Bild ist unvollständig.")
    # Rund 60000 Werte je Kanal genügen. Gerade Schritte bleiben im Farbraster.
    dy, dx = max(2, hoehe // 250 // 2 * 2), max(2, breite // 250 // 2 * 2)
    werte = {}
    for y in range(0, hoehe - 1, dy):
        for v in (0, 1):
            anfang = 12 + (y + v) * zeile
            reihe = array(typ, daten[anfang:anfang + zeile])
            if sys.byteorder == "big":
                reihe.byteswap()
            if kanaele == 1:
                for h in (0, 1):
                    werte.setdefault((v, h), array(typ)).extend(reihe[h::dx])
            else:
                for f in range(3):
                    werte.setdefault(f, array(typ)).extend(reihe[f::3 * dx])
    mediane = [sorted(w)[len(w) // 2] / voll for w in werte.values()]
    return {"hell": max(mediane), "dunkel": min(mediane), "voll": voll}

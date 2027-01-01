# SPDX-License-Identifier: GPL-3.0-only
"""Misst, wie hell das letzte Bild von INDIGO ist. INDIGO selbst gibt keinen Mittelwert aus."""
import base64
import json
import math
import os
import re
import struct
import subprocess
import sys
import threading
import urllib.request
import zlib
from array import array

if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import telescopius  # noqa: E402

PFAD = re.compile(r"/blob/0x[0-9a-fA-F]{1,16}\.(raw|fits)")
JPEG = re.compile(r"/blob/0x[0-9a-fA-F]{1,16}\.jpe?g")
FARBMUSTER = re.compile(rb"BAYERPAT='([RGB]{4})'")  # hängt INDIGO bei RAW hinten an
GRENZE = 400 * 1024 * 1024
FRIST = 60  # Sekunden für die Werte eines Bildes
# Signatur: (Kanäle, Typ für array, größter Wert)
ARTEN = {b"RAW1": (1, "B", 255), b"RAW2": (1, "H", 65535), b"RAW3": (3, "B", 255), b"RAW6": (3, "H", 65535)}


def hole(pfad, muster=PFAD):
    if not muster.fullmatch(pfad):
        raise telescopius.Fehler("INDIGO hat kein lesbares Bild geliefert.")
    host, port = telescopius.INDIGO
    try:
        with urllib.request.urlopen(f"http://{host}:{port}{pfad}", timeout=30) as r:
            daten = r.read(GRENZE + 1)
    except OSError as e:
        raise telescopius.Fehler(f"Das Bild ließ sich nicht von INDIGO laden ({e}).")
    if len(daten) > GRENZE:
        raise telescopius.Fehler("Das Bild ist zu groß.")
    return daten


def vorschau(pfad):
    """Reicht das Vorschaubild durch. Direkt von INDIGO darf der Browser es zeigen, aber nicht auswerten."""
    daten = hole(pfad, JPEG)
    if daten[:3] != b"\xff\xd8\xff":
        raise telescopius.Fehler("INDIGO hat kein Vorschaubild geliefert.")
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


def fits_kopf(daten):
    kopf, i = {}, 0
    while i + 80 <= min(len(daten), 2880 * 100):
        k = daten[i:i + 80].decode("ascii", "replace")
        i += 80
        if k[:8].rstrip() == "END":
            return kopf, (i + 2879) // 2880 * 2880
        if k[8:10] == "= ":
            w = k[10:]
            kopf[k[:8].rstrip()] = w.split("'")[1].strip() if w.lstrip().startswith("'") else w.split("/")[0].strip()
    raise telescopius.Fehler("Der FITS-Kopf ist unvollständig.")


def pixel(daten):
    """Liest ein FITS- oder RAW-Bild. „null“ ist auf jeden Wert zu addieren, damit Zählwerte der Kamera herauskommen."""
    tief, muster, ab, null = 1, "", 12, 0
    if daten[:6] == b"SIMPLE":
        k, ab = fits_kopf(daten)
        try:
            bit, breite, hoehe = int(k["BITPIX"]), int(k["NAXIS1"]), int(k["NAXIS2"])
            tief, null = int(k.get("NAXIS3", 1)), int(float(k.get("BZERO", 0)))
        except (KeyError, ValueError):
            raise telescopius.Fehler("Der FITS-Kopf ist nicht lesbar.")
        muster, typ, verschachtelt = k.get("BAYERPAT", "").upper(), {8: "B", 16: "h"}.get(bit), False
        tauschen = sys.byteorder == "little"
    else:
        art = ARTEN.get(daten[:4])
        if art is None or len(daten) < 12:
            raise telescopius.Fehler("Dieses Bildformat kann Waid nicht auswerten.")
        tief, typ, _ = art
        breite, hoehe = struct.unpack("<II", daten[4:12])
        verschachtelt, tauschen = tief == 3, sys.byteorder == "big"
    if typ is None or tief not in (1, 3) or breite < 2 or hoehe < 2:
        raise telescopius.Fehler("Dieses Bildformat kann Waid nicht auswerten.")
    a = array(typ)
    n = breite * hoehe * tief
    if len(daten) < ab + n * a.itemsize:
        raise telescopius.Fehler("Das Bild ist unvollständig.")
    ende = ab + n * a.itemsize
    a.frombytes(memoryview(daten)[ab:ende])
    if daten[:6] != b"SIMPLE" and tief == 1:
        m = FARBMUSTER.search(daten, ende, ende + 500)
        muster = m.group(1).decode() if m else ""
    if tauschen and a.itemsize > 1:
        a.byteswap()
    return {"a": a, "breite": breite, "hoehe": hoehe, "tief": tief, "muster": muster if len(muster) == 4 and set(muster) == set("RGB") else "",
            "null": null, "voll": {"B": 255, "h": 32767, "H": 65535}[typ], "verschachtelt": verschachtelt}


def statistik(daten):
    """Min, Max, Mittel, Median und Anteil gesättigter Pixel in Prozent je Farbe aus einem FITS- oder RAW-Bild, in Zählwerten der Kamera."""
    p = pixel(daten)
    a, breite, hoehe, tief, muster, null, voll, verschachtelt = (p[k] for k in ("a", "breite", "hoehe", "tief", "muster", "null", "voll", "verschachtelt"))
    # Je Farbe: Liste aus (erste Zeile, Zeilenschritt, Anfang in der Zeile, Schritt)
    if tief == 3:
        teile = {f: [(0, 1, i, 3)] if verschachtelt else [(i * hoehe, 1, 0, 1)] for i, f in enumerate("RGB")}
    elif muster:
        teile = {f: [(i // 2, 2, i % 2, 2) for i in range(4) if muster[i] == f] for f in "RGB"}
    else:
        teile = {"": [(0, 1, 0, 1)]}
    laenge, erg = breite * (3 if verschachtelt else 1), []
    for f, stuecke in teile.items():
        klein, gross, probe, satt, zahl = [], [], array(a.typecode), 0, 0
        for anfang, dz, h, dx in stuecke:
            for i, z in enumerate(range(anfang, anfang // hoehe * hoehe + hoehe, dz)):
                reihe = a[z * laenge + h:(z + 1) * laenge:dx]
                klein.append(min(reihe))
                gross.append(max(reihe))
                zahl += len(reihe)
                if gross[-1] == voll:
                    satt += reihe.count(voll)
                if i % 16 == 0:  # für Mittel und Median reicht jede 16. Zeile
                    probe.extend(reihe[i // 16 % 4::4])
        s = sorted(probe)
        erg.append({"n": f, "min": min(klein) + null, "max": max(gross) + null,
                    "mittel": round(sum(s) / len(s)) + null, "median": s[len(s) // 2] + null, "satt": round(100 * satt / zahl, 4)})
    return {"breite": breite, "hoehe": hoehe, "bit": a.itemsize * 8, "kanaele": erg}


_schloss, _letztes = threading.Lock(), (None, None)


def bildwerte(pfad):
    """Rechnet jedes Bild nur einmal, auch wenn mehrere Geräte zusehen."""
    global _letztes
    if not PFAD.fullmatch(pfad):
        raise telescopius.Fehler("INDIGO hat kein lesbares Bild geliefert.")
    with _schloss:
        try:  # in einem eigenen Prozess, damit der Dienst derweil antwortet
            e = subprocess.run([sys.executable, "-I", "-B", os.path.abspath(__file__), pfad, *map(str, _letztes[0] or ())], stdin=subprocess.DEVNULL, capture_output=True, timeout=FRIST, check=False)
            erg = json.loads(e.stdout)
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            raise telescopius.Fehler(f"Die Auswertung ist gescheitert ({type(e).__name__}).")
        if "fehler" in erg:
            raise telescopius.Fehler(erg["fehler"])
        if "werte" in erg:
            _letztes = tuple(erg["key"]), erg["werte"]
        return _letztes[1]


def _bildwerte(pfad, *bekannt):
    """Dasselbe Bild noch einmal: dann genügt dem Dienst, was er schon hat."""
    daten = hole(pfad)
    key = [len(daten), zlib.crc32(daten)]
    return {"key": key} if [str(k) for k in key] == list(bekannt) else {"key": key, "werte": statistik(daten)}


def uebersicht(daten, n=260):
    """Das ganze Bild verkleinert und gestreckt, als Quadrat mit schwarzem Rand: zum Ansehen, wenn sich nichts messen lässt."""
    try:
        p = pixel(daten)
    except telescopius.Fehler:
        return {}
    if p["tief"] != 1:
        return {}
    a, breite, hoehe = p["a"], p["breite"], p["hoehe"]
    f = max(1.0, max(breite, hoehe) / n)
    b, h, s = min(n, int(breite / f)), min(n, int(hoehe / f)), max(1, int(f / 2) * 2)  # gerade, damit alle Farben zählen
    werte = []
    for y in range(h):
        o = int(y * f)
        reihen = [a[(o + j) * breite:(o + j + 1) * breite] for j in ((0, s // 2 | 1, s - 1) if s > 2 else range(s))]
        for x in range(b):
            u = int(x * f)
            werte.append(sum(sum(q[u:u + s]) for q in reihen) / (len(reihen) * s))
    folge = sorted(werte)
    mitte = folge[len(folge) // 2]
    streu = max(p["voll"] / 4096, 1.48 * sorted(abs(v - mitte) for v in werte)[len(werte) // 2])
    unten, oben = mitte - 2 * streu, max(folge[int(.999 * (len(folge) - 1))], mitte + 12 * streu)
    aus, links, rand = bytearray(n * n), (n - b) // 2, (n - h) // 2
    for i, v in enumerate(werte):
        aus[(rand + i // b) * n + links + i % b] = max(0, min(255, int(255 * math.sqrt(max(0.0, v - unten) / (oben - unten)))))
    return {"n": n, "bild": base64.b64encode(aus).decode()}


if __name__ == "__main__":
    os.nice(5)
    try:
        print(json.dumps(_bildwerte(*sys.argv[1:])))
    except telescopius.Fehler as fehler:
        print(json.dumps({"fehler": str(fehler)}))

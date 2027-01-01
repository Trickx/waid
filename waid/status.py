# SPDX-License-Identifier: GPL-3.0-only
"""Der Stand der Anlage auf einen Blick, für die Statusseite am Handy. Nur lesen, aus dem, was Waid ohnehin beobachtet."""
import time

import bildkontrolle
import hausmelder
import kuehlung
import mitteilungen
from mitteilungen import EREIGNISSE, KAMERA, SEQUENZ, _zahl

STILL = 20.0         # Sekunden ohne Prüfung, dann gelten die Werte nicht mehr
GILT = 12 * 3600000  # ms: So lange zählt, wie die letzte Aufnahme ausging, und so lange ist das letzte Bild noch eines dieser Nacht
SCHLECHT = {"fehler": "mit einem Fehler abgebrochen", "vorzeitig": "nach einem Fehler vorzeitig beendet", "unbekannt": "beendet, während INDIGO nicht erreichbar war"}


def _stoerungen(m):
    """Was gerade gemeldet ist, nach Ernst der Lage. Der zählt auch, wenn die Mitteilung dazu leiser gestellt oder aus ist."""
    erg = {"dringend": [], "wichtig": [], "still": []}
    for k, a in list(m.akt.items()):
        if a.get("gemeldet") and a.get("text"):
            art = EREIGNISSE[k if isinstance(k, str) else k[0]][2]
            l = erg[art if art in ("dringend", "still") else "wichtig"]
            if a["text"] not in l:
                l.append(a["text"])
    return erg["dringend"], erg["wichtig"], erg["still"]


def _ampel(m, da, laeuft, jetzt):
    """Farbe, Überschrift, Zeilen darunter und Zeitpunkt, auf den sie sich beziehen."""
    schwer, warnung, hinweis = _stoerungen(m)
    aus, r = m.ausgang or {}, kuehlung.RAMPE.stand()
    if jetzt - aus.get("um", 0) > GILT:
        aus = {}
    was = ("Die Sequenz" if aus.get("sequenz") else "Die Aufnahme") + (f" ({aus['was']})" if aus.get("was") else "")
    if schwer:
        return "stoerung", "Störung", schwer + warnung + hinweis, None
    if not da:
        return "achtung", "INDIGO fehlt", ["Waid hat keine Verbindung zu INDIGO."] + warnung, None
    if warnung:
        return "achtung", "Achtung", warnung + hinweis, None
    if laeuft:
        return "gut", "Alles läuft", hinweis, None
    if aus.get("ergebnis") in SCHLECHT:
        return "stoerung", "Abgebrochen", [f"{was} wurde {SCHLECHT[aus['ergebnis']]}."] + hinweis, aus["um"]
    if r["laeuft"]:
        return "ruhe", "Kamera", [r.get("text") or "Die Temperatur wird verändert."] + hinweis, None
    if aus.get("ergebnis") == "fertig":
        return "gut", "Fertig", [was + " ist durch."] + hinweis, aus["um"]
    if aus:
        return "ruhe", "Angehalten", [was + " wurde von Hand beendet."] + hinweis, aus["um"]
    return "ruhe", "Bereit", hinweis or ["Es läuft keine Aufnahme."], None


def _rest(m, w, sequenz):
    """Sekunden, die noch zu belichten sind, gerechnet wie auf der großen Seite. Dithern und Flip kommen dazu."""
    i = lambda f, n: _zahl(m._i(w, f, n)) or 0  # noqa: E731
    if sequenz:
        return max(0, i(SEQUENZ, "EXPOSURE_TOTAL") - i(SEQUENZ, "EXPOSURE")) or None
    s = KAMERA, "AGENT_IMAGER_STATS"
    if i(s, "FRAMES") <= 0:
        return None
    return max(0, i(s, "FRAMES") - i(s, "FRAME")) * i((KAMERA, "AGENT_IMAGER_BATCH"), "EXPOSURE") + i(s, "EXPOSURE")


def _letztes(jetzt):
    """Werte des zuletzt vermessenen Lights, die Sterngröße in Bogensekunden, sonst in Pixeln."""
    l = bildkontrolle.KONTROLLE.bilder
    b = l[-1] if l else None
    if not b or jetzt - b["t"] > GILT:
        return None
    g = _zahl(b.get("groesse"))
    return {"um": b["t"], "groesse": None if g is None else round(g * (b.get("masstab") or 1), 2), "einheit": "″" if b.get("masstab") else " px", "sterne": b.get("sterne")}


def stand():
    m, jetzt = mitteilungen.MITTEILUNGEN, int(time.time() * 1000)
    ind = m.ind
    z = hausmelder.zustand(m)
    da = ind is not None and time.monotonic() - m.takt < STILL
    if not da:  # lieber nichts zeigen als etwas Altes
        z = {k: v if k in ("speicherziel", "frei") else None for k, v in z.items()}
    farbe, titel, zeilen, um = _ampel(m, da, bool(z["aufnahme"] or da and m.auf), jetzt)
    rest = _rest(m, ind.werte, z["sequenz"]) if da and z["aufnahme"] else None
    return {"farbe": farbe, "titel": titel, "zeilen": zeilen, "um": um, "fertig": None if rest is None else jetzt + int(rest * 1000), "letztes": _letztes(jetzt),
            **{k: z[k] for k in ("aufnahme", "sequenz", "objekt", "bild", "guiding", "rms", "meridian", "pier", "nachfuehrung", "geparkt", "sensor", "kuehlleistung", "speicherziel", "frei")}}

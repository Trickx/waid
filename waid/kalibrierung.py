# SPDX-License-Identifier: GPL-3.0-only
"""Räumt nach einer Serie von Kalibrierbildern auf, auch wenn keine Seite mehr offen ist.

Der Browser startet die Serie und legt vorher unter „kal“ im Stand der Session ab, was in INDIGO eingestellt war. Ist sie vorbei,
stellt Waid hier Bildtyp, Anzahl, Belichtung und Objektname zurück und notiert, ob alle Bilder da sind. Zurückgestellt wird nur,
was noch so steht, wie die Serie es eingestellt hat. Was seitdem jemand anders geändert hat, bleibt."""
import math
import sys
import time

KAMERA = "Imager Agent"
PROZESS, SERIE, STATISTIK = (KAMERA, "AGENT_START_PROCESS"), (KAMERA, "AGENT_IMAGER_BATCH"), (KAMERA, "AGENT_IMAGER_STATS")
TYP, OBJEKT, TEMPERATUR = (KAMERA, "CCD_FRAME_TYPE"), (KAMERA, "CCD_LOCAL_MODE"), (KAMERA, "CCD_TEMPERATURE")
SEQUENZ = ("Scripting Agent", "SEQUENCE_STATE")
BEOBACHTET = (PROZESS, SERIE, STATISTIK, TYP, OBJEKT, TEMPERATUR, SEQUENZ)
TAKT = 1.0      # so oft wird der Stand der Session gelesen
RUHE = 4.0      # so lange nach dem letzten Bild. bildkontrolle.py zählt bis 3 s danach noch ein Light, wenn der Bildtyp schon zurückgestellt ist
START = 30.0    # so lange darf der Browser vom Merken bis zum Start brauchen
MESSUNG = 60.0  # so lange darf eine Flat-Messung zwischen zwei Testbildern ruhen, sie läuft im Browser
NOCHMAL = 5.0   # Abstand der Versuche, wenn INDIGO nicht folgt


def _zahl(x):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


def _gleich(a, b):
    a, b = _zahl(a), _zahl(b)
    return a is not None and b is not None and math.isclose(a, b, rel_tol=1e-3, abs_tol=1e-6)


class Aufraeumer:
    """Hört über die Verbindung von autofokus.py mit."""

    def __init__(self, lies, beende):
        """lies liefert den Stand der Session. beende(um, ergebnis) schließt die Serie dort ab, ergebnis ist None nach einer Messung."""
        self.lies, self.beende = lies, beende
        self.serie, self.lief, self.ruhe, self.gelesen, self.gesendet, self.ergebnis = None, False, 0.0, -TAKT, None, None

    def pruefe(self, ind):
        w, jetzt = ind.werte, time.monotonic()
        belegt = any(w.get(f, {}).get("state") == "Busy" for f in (PROZESS, SEQUENZ))
        if belegt or any(f not in w for f in (PROZESS, SERIE, STATISTIK)):
            self.lief, self.ruhe, self.gesendet = self.lief or belegt, jetzt, None
        if jetzt - self.gelesen < TAKT:
            return
        self.gelesen, k = jetzt, self.lies().get("kal")
        if not isinstance(k, dict):
            self.serie = None
            return
        if self.serie != (k.get("um"),):
            self.serie, self.lief, self.ruhe, self.gesendet = (k.get("um"),), belegt, jetzt, None
        if jetzt - self.ruhe < (MESSUNG if k.get("messung") else RUHE if self.lief else START):
            return
        if self.gesendet is None:
            self.ergebnis = None if k.get("messung") else self._ergebnis(w, k)
        offen = self._offen(w, k)
        if not offen:
            self.beende(k.get("um"), self.ergebnis)
        elif self.gesendet is None or jetzt - self.gesendet >= NOCHMAL:
            if self.gesendet is None:
                sys.stderr.write("Kalibrierbilder: stelle zurück " + ", ".join(f[1] for _, f, _ in offen) + "\n")
            self.gesendet = jetzt
            for art, f, items in offen:
                ind._sende({f"new{art}Vector": {"device": f[0], "name": f[1], "items": [{"name": n, "value": v} for n, v in items.items()]}})

    def _ergebnis(self, w, k):
        """Sind alle Bilder da? Ohne beobachteten Lauf zählt es nur, wenn die Serie wenigstens eingestellt war."""
        da, soll, serie = _zahl(w[STATISTIK]["items"].get("FRAME")) or 0, _zahl(k.get("anzahl")), w[SERIE]["items"]
        ok = soll is not None and w[PROZESS]["state"] == "Ok" and da >= soll and (
            self.lief or _gleich(serie.get("COUNT"), soll) and _gleich(serie.get("EXPOSURE"), k.get("zeit")))
        # FRAME ist die Nummer des laufenden Bildes, nach einem Abbruch also des angefangenen
        return {"ok": ok, "da": int(da) if self.lief or ok else 0, "temp": _zahl(w.get(TEMPERATUR, {}).get("items", {}).get("TEMPERATURE"))}

    @staticmethod
    def _offen(w, k):
        """Was noch von der Serie stammt und anders war, als (Art, Eigenschaft, Werte)."""
        offen, serie = [], w[SERIE]["items"]
        if isinstance(k.get("art"), str) and k["art"] != "LIGHT" and w.get(TYP, {}).get("items", {}).get(k["art"]) is True:
            offen.append(("Switch", TYP, {"LIGHT": True}))
        alt = {n: _zahl(k.get(n)) for n in ("COUNT", "EXPOSURE")}
        # Bei der Messung wechselt die Belichtung von Bild zu Bild, es ist aber immer nur eins.
        von_uns = _gleich(serie.get("COUNT"), 1) if k.get("messung") else _gleich(serie.get("COUNT"), k.get("anzahl")) and _gleich(serie.get("EXPOSURE"), k.get("zeit"))
        if von_uns and None not in alt.values() and not all(_gleich(serie.get(n), v) for n, v in alt.items()):
            offen.append(("Number", SERIE, alt))
        name = w.get(OBJEKT, {}).get("items", {}).get("OBJECT")
        if isinstance(k.get("OBJECT"), str) and isinstance(k.get("objekt"), str) and name == k["objekt"] != k["OBJECT"]:
            offen.append(("Text", OBJEKT, {"OBJECT": k["OBJECT"]}))
        return offen

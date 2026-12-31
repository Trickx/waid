# SPDX-License-Identifier: GPL-3.0-only
"""Vergleicht bei jedem Plate Solve den Himmel mit dem, was die Montierung meldet, und zwar vor dem Sync.

Am meisten sagt der erste seit dem Verbinden: Danach hat der Sync die Abweichung ausgeglichen. SynScan-Montierungen melden zusätzlich
den unkorrigierten Schrittzähler, dort zählt jeder. Waid liest nur mit und stellt nichts ein. Alles in Grad, RA als Winkel der Achse."""
import datetime
import math

SOLVER, MONTIERUNG = ("Platesolver Agent", "Astrometry Agent", "ASTAP Agent"), "Mount Agent"
WCS, START = "AGENT_PLATESOLVER_WCS", "AGENT_START_PROCESS"
WAHL, ORT, ROH, SEITE = ((MONTIERUNG, n) for n in ("FILTER_MOUNT_LIST", "MOUNT_EQUATORIAL_COORDINATES", "MOUNT_RAW_COORDINATES", "MOUNT_SIDE_OF_PIER"))
BREITE = MONTIERUNG, "MOUNT_GEOGRAPHIC_COORDINATES"
FRAGEN = (*((s, n) for s in SOLVER for n in (WCS, START)), WAHL, ORT, ROH, SEITE, BREITE)
UNTERWEGS = 3, 4    # WCS.STATE: INDIGO synchronisiert oder schwenkt. Die Lösung steht dann schon da, die Montierung noch still
POLNAH = 85         # Grad: Näher am Pol sagt ein Unterschied in RA nichts mehr


def _zahl(w, f, name):
    v = w.get(f, {}).get("items", {}).get(name)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) else None


def _gewaehlt(w, f):
    return next((k for k, v in w.get(f, {}).get("items", {}).items() if v is True and k != "NONE"), "")


def _halbkreis(x):
    return (x + 180) % 360 - 180


def zaehler(ra, dec, wahr_ra, wahr_dec, ost):
    """Fehler des Schrittzählers je Achse, wie NULLEN.vergleiche in neustart.js. Von beiden Seiten der Säule gilt die nähere."""
    achse = lambda d, o: 180 - d if o else d  # noqa: E731
    wege = [(_halbkreis((ra - wahr_ra) * 15 + (0 if o == ost else -180 if o else 180)), _halbkreis(achse(wahr_dec, o) - achse(dec, ost))) for o in (ost, not ost)]
    a, d = min(wege, key=lambda x: abs(x[0]))
    return {"ra": round(a, 3), "dec": round(d, 3)} if abs(a) <= 45 and abs(d) <= 100 else None


def _nacht(ms):
    return (datetime.datetime.fromtimestamp(ms / 1000) - datetime.timedelta(hours=12)).date()


class Abweichung:
    def __init__(self, lies, aendere, buch):
        """lies gibt den Stand der Session, aendere ändert ihn, buch schreibt ins Ereignisbuch."""
        self.lies, self.aendere, self.buch, self.vorher = lies, aendere, buch, {}

    def neu(self):
        """Neue Verbindung zu INDIGO: Was davor war, sagt nichts mehr."""
        self.vorher = {}

    def ereignis(self, w, f, jetzt):
        """Nach jeder Nachricht von INDIGO, jetzt in Millisekunden."""
        if f == WAHL and f in w and w[f].get("state") != "Busy" and not _gewaehlt(w, WAHL):
            if self.lies().get("abw"):
                self.aendere({"abw": None})  # getrennt: Nach dem Verbinden zählt der erste wieder neu
        if f[1] != WCS or f[0] not in SOLVER or f not in w:
            return
        neu = w[f].get("state"), _zahl(w, f, "STATE")
        alt, self.vorher[f] = self.vorher.get(f), neu
        if not alt or alt[0] != "Busy" or alt[1] in UNTERWEGS or not (neu[0] == "Ok" or neu[0] == "Busy" and neu[1] in UNTERWEGS):
            return
        if w.get((f[0], START), {}).get("state") == "Busy":  # sonst ein Bild von Hand, das nicht vom Himmel sein muss
            self._miss(w, f, jetzt)

    def _miss(self, w, f, jetzt):
        mont, ra, dec = _gewaehlt(w, WAHL), _zahl(w, ORT, "RA"), _zahl(w, ORT, "DEC")
        wahr_ra, wahr_dec = _zahl(w, f, "RA"), _zahl(w, f, "DEC")
        if not mont or None in (ra, dec, wahr_ra, wahr_dec) or not (_zahl(w, f, "WIDTH") or 0) > 0 or _zahl(w, f, "EPOCH") != 2000:
            return
        if max(abs(dec), abs(wahr_dec)) > POLNAH or w[ORT].get("state") == "Busy":
            return
        d = {"t": jetzt, "ra": round(_halbkreis((ra - wahr_ra) * 15), 3), "dec": round(dec - wahr_dec, 3)}
        seite, roh = _gewaehlt(w, SEITE), (_zahl(w, ROH, "RA"), _zahl(w, ROH, "DEC"))
        if "synscan" in mont.lower() and seite and None not in roh and (_zahl(w, BREITE, "LATITUDE") or 0) > 0:
            d["zaehler"] = zaehler(*roh, wahr_ra, wahr_dec, seite == "EAST")
        alt = self.lies().get("abw") or {}
        erster = alt.get("erster")
        if alt.get("mont") != mont or not isinstance(erster, dict) or _nacht(erster.get("t", 0)) != _nacht(jetzt):
            erster = d
        self.aendere({"abw": {"mont": mont, "erster": erster, "letzter": d}})
        self.buch("platesolve", montierung=mont, erster=erster is d, abweichung_ra=d["ra"], abweichung_dec=d["dec"], zaehler=d.get("zaehler"), pier=seite or None)

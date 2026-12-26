# SPDX-License-Identifier: GPL-3.0-only
"""Misst jedes Light während der Aufnahme: Sterngröße, Zahl der Sterne und Helligkeit des Himmels.

INDIGO misst Sterne nur beim Autofokus und in der Vorschau, nicht in der Serie. Waid hört hier nur zu und warnt nicht.
Gerechnet wird in einem eigenen Prozess mit kleinster Priorität, immer nur ein Bild. Kommen Bilder schneller, fallen welche aus."""
import json
import math
import os
import subprocess
import sys
import threading
import time

if __name__ == "__main__":  # „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helligkeit  # noqa: E402
import telescopius  # noqa: E402

KAMERA = "Imager Agent"
START, BILD = (KAMERA, "AGENT_START_PROCESS"), (KAMERA, "CCD_IMAGE")
FILTER = KAMERA, "AGENT_WHEEL_FILTER"
FRAGEN = START, BILD, FILTER, (KAMERA, "CCD_FRAME_TYPE"), (KAMERA, "AGENT_IMAGER_BATCH"), (KAMERA, "CCD_LENS_FOV"), (KAMERA, "CCD_GAIN")
NACHT = 14 * 3600   # so weit reicht der Verlauf zurück
HOECHSTENS = 2000   # Bilder im Verlauf
FRIST = 120         # Sekunden für ein Bild
STERNE = 300        # so viele Sterne werden vermessen, gezählt werden alle
KASTEN, KREIS, RING = 8, 36, 50  # in Zellen aus 2×2 Pixeln: halber Ausschnitt, Messkreis und Himmelsring als Radius²
PLATZ = [(dx, dy, dx * dx + dy * dy) for dy in range(-KASTEN, KASTEN + 1) for dx in range(-KASTEN, KASTEN + 1)]


def _mitte(werte):
    return sorted(werte)[len(werte) // 2]


def messe(daten):
    """Sterngröße (HFD in Pixeln, Median), Zahl der Sterne und Median des Himmels in Zählwerten.

    Gesucht wird auf einem Pixel je 2×2-Zelle, bei Farbkameras auf Grün. Vermessen wird die ganze Zelle, also alle Farben
    zusammen, sonst fiele nicht auf, wenn nur eine Farbe unscharf ist."""
    p = helligkeit.pixel(daten)
    a, breite, voll, null = p["a"], p["breite"], p["voll"], p["null"]
    b, h = breite // 2, p["hoehe"] // 2
    if p["tief"] != 1 or min(b, h) < 4 * KASTEN:
        raise telescopius.Fehler("In diesem Bildformat kann Waid keine Sterne messen.")
    g = max(0, p["muster"].find("G"))
    # Himmel je Pixel der Zelle, denn jede Farbe hat ihren eigenen
    sy, sx = max(1, h // 300), max(1, b // 400) * 2
    proben = [[v for y in range(0, h, sy) for v in a[(2 * y + i // 2) * breite + i % 2:(2 * y + i // 2 + 1) * breite:sx]] for i in range(4)]
    himmel = [_mitte(x) for x in proben]
    m = himmel[g]
    streuung = max(1.0, 1.4826 * _mitte([abs(v - m) for v in proben[g]]))
    grenze, satt = m + 12 * streuung, voll - (voll - m) * .08
    neben = [(f, himmel[(g // 2 + dy) % 2 * 2 + (g % 2 + dx) % 2]) for f, dy, dx in ((-1, 0, 1), (1, 0, 1), (-breite, 1, 0), (breite, 1, 0))]
    funde, oben, zeile = [], None, a[g // 2 * breite + g % 2:(g // 2 + 1) * breite:2]
    for y in range(h - 1):
        unten = a[(2 * y + 2 + g // 2) * breite + g % 2:(2 * y + 3 + g // 2) * breite:2]
        if oben is not None and KASTEN <= y < h - KASTEN and max(zeile) > grenze:
            for x in range(KASTEN, b - KASTEN):
                v = zeile[x]
                if v > grenze and v >= zeile[x - 1] and v > zeile[x + 1] and v >= oben[x] and v > unten[x]:
                    i = (2 * y + g // 2) * breite + 2 * x + g % 2
                    # Ein heißes Pixel steht allein, ein Stern leuchtet auch in die Pixel daneben.
                    if sum(a[i + f] - u for f, u in neben) > .5 * (v - m):
                        funde.append((v, x, y))
        oben, zeile = zeile, unten
    groessen = []
    for v, x, y in sorted((f for f in funde if f[0] < satt), reverse=True)[:2 * STERNE]:
        if len(groessen) == STERNE:
            break
        zellen = []
        for dy in range(-KASTEN, KASTEN + 1):
            i = 2 * (y + dy) * breite + 2 * (x - KASTEN)
            o, u = a[i:i + 4 * KASTEN + 2], a[i + breite:i + breite + 4 * KASTEN + 2]
            if abs(dy) < 3 and max(max(o), max(u)) >= satt:
                break  # in einer Farbe ausgebrannt
            zellen += [o[k] + o[k + 1] + u[k] + u[k + 1] for k in range(0, 4 * KASTEN + 2, 2)]
        else:
            grund = _mitte([w for w, (_, _, r) in zip(zellen, PLATZ) if r >= RING])
            innen = [(dx, dy, w - grund) for w, (dx, dy, r) in zip(zellen, PLATZ) if r <= KREIS]
            summe = sum(w for _, _, w in innen)
            if summe <= 0:
                continue
            cx, cy = sum(dx * w for dx, _, w in innen) / summe, sum(dy * w for _, dy, w in innen) / summe
            if abs(cx) < 1.5 and abs(cy) < 1.5:  # sonst liegt ein zweiter Stern im Kreis
                groessen.append(4 * sum(w * math.hypot(dx - cx, dy - cy) for dx, dy, w in innen) / summe)
    return {"groesse": round(_mitte(groessen), 3) if len(groessen) >= 10 else None, "sterne": len(funde), "himmel": m + null}


def _zahl(x):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


class Kontrolle:
    def __init__(self):
        self.schloss, self.neu, self.aus = threading.Lock(), threading.Event(), threading.Event()
        self.auftrag, self.rechnet, self.vorher, self.serie = None, False, None, 0.0
        try:
            with open(self._datei(), encoding="utf-8") as f:
                self.bilder = [b for b in json.load(f) if isinstance(b, dict) and _zahl(b.get("t"))]
        except (OSError, ValueError, TypeError):
            self.bilder = []

    @staticmethod
    def _datei():
        return os.path.join(telescopius.SICHERUNG, "bildkontrolle.json")

    def stand(self):
        with self.schloss:
            return {"rechnet": self.rechnet, "bilder": self.bilder}

    def ereignis(self, w, f, jetzt=None):
        """Nach jeder Nachricht von INDIGO. Merkt sich ein fertiges Light, das neueste gewinnt."""
        jetzt = jetzt or time.monotonic()
        i = lambda n, k: w.get((KAMERA, n), {}).get("items", {}).get(k)  # noqa: E731
        if w.get(START, {}).get("state") == "Busy" and i(START[1], "EXPOSURE") is True:
            self.serie = jetzt
        if f != BILD:
            return
        zustand, vorher = w.get(BILD, {}).get("state"), self.vorher
        self.vorher = zustand
        # Das letzte Bild kann kurz nach dem Ende der Serie kommen.
        if zustand != "Ok" or vorher in (None, "Ok") or not self.serie or jetzt - self.serie > 3 or i(START[1], "FOCUSING") is True or i("CCD_FRAME_TYPE", "LIGHT") is not True:
            return
        pfad = str(i("CCD_IMAGE", "IMAGE") or "")
        if not helligkeit.PFAD.fullmatch(pfad):
            return
        filter_ = next((k for k, v in w.get(FILTER, {}).get("items", {}).items() if v is True), "")
        with self.schloss:
            self.auftrag = pfad, {"t": int(time.time() * 1000), "zeit": _zahl(i("AGENT_IMAGER_BATCH", "EXPOSURE")), "filter": filter_,
                                  "gain": _zahl(i("CCD_GAIN", "GAIN")), "masstab": (_zahl(i("CCD_LENS_FOV", "PIXEL_SCALE_WIDTH")) or 0) * 3600 or None}
        self.neu.set()

    def rechne(self):
        """Vermisst das wartende Bild."""
        with self.schloss:
            auftrag, self.auftrag, self.rechnet = self.auftrag, None, self.auftrag is not None
        if not auftrag:
            return
        pfad, d = auftrag
        beginn = time.monotonic()
        try:
            e = subprocess.run([sys.executable, "-I", "-B", os.path.abspath(__file__), pfad], stdin=subprocess.DEVNULL, capture_output=True, timeout=FRIST, check=False)
            if e.returncode:
                raise ValueError(e.stderr.decode("utf-8", "replace").strip()[-300:])
            d.update(json.loads(e.stdout), dauer=round(time.monotonic() - beginn, 1))
            with self.schloss:
                self.bilder = [b for b in self.bilder if d["t"] - b["t"] < NACHT * 1000][1 - HOECHSTENS:] + [d]
                text = json.dumps(self.bilder)
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            with open(self._datei() + ".neu", "w", encoding="utf-8") as f:
                f.write(text)
            os.replace(self._datei() + ".neu", self._datei())
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            sys.stderr.write(f"Bildkontrolle: {e}\n")
        finally:
            with self.schloss:
                self.rechnet = False

    # ---------- Zuhören ----------
    def starte(self):
        for ziel in (self._lauf, self._rechner):
            threading.Thread(target=ziel, daemon=True).start()

    def _rechner(self):
        while not self.aus.is_set():
            self.neu.wait()
            self.neu.clear()
            self.rechne()

    def _lauf(self):
        while not self.aus.is_set():
            ind = None
            try:
                ind = telescopius.Indigo()
                ind.bei = lambda f: self.ereignis(ind.werte, f)
                self.vorher, gefragt = None, 0.0
                while not self.aus.is_set():
                    if time.monotonic() - gefragt >= 2:  # INDIGO trennt, wer 5 s lang nichts sendet
                        gefragt = time.monotonic()
                        for f in FRAGEN:
                            if f == START or f not in ind.werte:
                                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": f[0], "name": f[1]}})
                    ind._lies(1, 1, lambda: False)
                    del ind.meldungen[:]
            except telescopius.Fehler:
                pass
            except Exception as e:  # noqa: BLE001  der Beobachter darf nicht für immer verstummen
                sys.stderr.write(f"Bildkontrolle: {e!r}\n")
            if ind is not None:
                ind.s.close()
            self.aus.wait(10)


KONTROLLE = Kontrolle()

if __name__ == "__main__":
    os.nice(19)
    try:
        print(json.dumps(messe(helligkeit.hole(sys.argv[1]))))
    except telescopius.Fehler as fehler:
        sys.exit(str(fehler))

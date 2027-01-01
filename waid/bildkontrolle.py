# SPDX-License-Identifier: GPL-3.0-only
"""Misst jedes Light während der Aufnahme: Sterngröße, Zahl der Sterne, Helligkeit des Himmels und Drift.

INDIGO misst Sterne nur beim Autofokus und in der Vorschau, nicht in der Serie, und schaltet das Lösen jedes Bildes beim Start
einer Serie aus. Die Drift ergibt sich darum aus dem Vergleich der Sterne mit dem ersten Bild. Waid hört hier nur zu und warnt nicht.
Gerechnet wird in einem eigenen Prozess mit kleinster Priorität, immer nur ein Bild. Kommen Bilder schneller, fallen welche aus."""
import json
import math
import os
import re
import subprocess
import sys
import threading
import time

if __name__ == "__main__":  # „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import abweichung  # noqa: E402
import helligkeit  # noqa: E402
import telescopius  # noqa: E402

KAMERA = "Imager Agent"
START, BILD = (KAMERA, "AGENT_START_PROCESS"), (KAMERA, "CCD_IMAGE")
FILTER, SEQUENZ = (KAMERA, "AGENT_WHEEL_FILTER"), ("Scripting Agent", "SEQUENCE_STATE")
ORT = "Mount Agent", "MOUNT_EQUATORIAL_COORDINATES"
DATEI, RAD = (KAMERA, "CCD_IMAGE_FILE"), (KAMERA, "WHEEL_SLOT_NAME")
FRAGEN = START, BILD, FILTER, SEQUENZ, (KAMERA, "CCD_FRAME_TYPE"), (KAMERA, "AGENT_IMAGER_BATCH"), (KAMERA, "CCD_LENS_FOV"), (KAMERA, "CCD_GAIN"), ORT, DATEI, RAD, (KAMERA, "CCD_LOCAL_MODE")
FLIPTEST = "Flip-Test"  # Objektname in flip.js: Die Bilder entstehen bei Tag mit Deckel und zählen nicht
FLIPBILD = .11      # Sekunden: Dieses Bild löst in der Nachtsequenz nur den Flip aus, siehe nachtsequenz.js
NACHT = 14 * 3600   # so weit reicht der Verlauf zurück
HOECHSTENS = 2000   # Bilder im Verlauf
FRIST = 120         # Sekunden für ein Bild
STERNE = 300        # so viele Sterne werden vermessen, gezählt werden alle
MUSTER = 80         # so viele helle Sterne dienen zum Vergleich zweier Bilder
WEITER = 900        # Sekunden: So alt darf das letzte Bild sein, damit ein Lauf nach einem Neustart von Waid weitergeht
PAUSE = 3 * 3600    # danach beginnt die Drift bei einem neuen ersten Bild
KASTEN, KREIS, RING = 8, 36, 50  # in Zellen aus 2×2 Pixeln: halber Ausschnitt, Messkreis und Himmelsring als Radius²
PLATZ = [(dx, dy, dx * dx + dy * dy) for dy in range(-KASTEN, KASTEN + 1) for dx in range(-KASTEN, KASTEN + 1)]


def _mitte(werte):
    return sorted(werte)[len(werte) // 2]


def messe(daten):
    """Sterngröße (HFD in Pixeln, Median), Zahl der Sterne, Median des Himmels in Zählwerten und Orte der hellsten Sterne.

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
    groessen, orte = [], []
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
                orte.append((round(2 * (x + cx), 1), round(2 * (y + cy), 1)))
    return {"groesse": round(_mitte(groessen), 3) if len(groessen) >= 10 else None, "sterne": len(funde), "himmel": m + null, "feld": [2 * b, 2 * h], "orte": orte[:MUSTER]}


def versatz(erstes, bild):
    """Um wie viele Pixel liegen die Sterne woanders als im ersten Bild? None, wenn es ein anderes Feld ist.

    Alle Paare beider Bilder stimmen über den Versatz ab. Nach dem Meridianflip steht das Bild auf dem Kopf."""
    if erstes["feld"] != bild["feld"] or min(len(erstes["orte"]), len(bild["orte"])) < 10:
        return None
    b, h = bild["feld"]
    weite, bestes = 12, (0, None)
    for kopf in (False, True):
        paare = [((b - x if kopf else x) - u, (h - y if kopf else y) - v) for x, y in bild["orte"] for u, v in erstes["orte"]]
        stimmen = {}
        for dx, dy in paare:
            i, j = int(dx // weite), int(dy // weite)
            for f in ((i, j), (i - 1, j), (i, j - 1), (i - 1, j - 1)):  # Fenster von 2×2 Feldern, sonst teilt eine Grenze die Stimmen
                stimmen[f] = stimmen.get(f, 0) + 1
        f = max(stimmen, key=stimmen.get)
        if stimmen[f] > bestes[0]:
            nah = [p for p in paare if 0 <= p[0] - f[0] * weite < 2 * weite and 0 <= p[1] - f[1] * weite < 2 * weite]
            bestes = stimmen[f], [round(_mitte([p[k] for p in nah]), 1) for k in (0, 1)]
    zufall = len(erstes["orte"]) * len(bild["orte"]) * (2 * weite) ** 2 / (b * h)
    return bestes[1] if bestes[0] >= max(8, zufall + 6 * math.sqrt(zufall)) else None


def _zahl(x):
    return float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


class Kontrolle:
    def __init__(self):
        self.schloss, self.neu, self.aus = threading.Lock(), threading.Event(), threading.Event()
        self.auftrag, self.rechnet, self.vorher, self.serie = None, False, None, 0.0
        self.bei_light = None  # bekommt Pfad, Belichtung und Ort der Montierung jedes fertigen Lights
        self.datei = None  # Name der zuletzt gespeicherten Datei und wann
        self.abweichung = None  # hört auf derselben Verbindung mit, siehe abweichung.py
        self.umstand, self.bei_bild = None, None  # fragt beim fertigen Bild den Stand der Anlage ab, und bekommt ihn mit den Messwerten zurück
        self.erstes, self.anderes = None, None  # Sterne des ersten Bildes, und eines, das nicht dazu passt
        try:
            with open(self._datei(), encoding="utf-8") as f:
                self.bilder = [b for b in json.load(f) if isinstance(b, dict) and _zahl(b.get("t"))]
        except (OSError, ValueError, TypeError):
            self.bilder = []
        # Eine Sequenz oder einfache Serie ist ein Lauf, benannt nach ihrem Beginn. Jedes Bild gehört zu einem.
        self.lauf, self.aktiv, self.ruhe = self.bilder[-1].get("lauf") if self.bilder else None, None, None

    @staticmethod
    def _datei():
        return os.path.join(telescopius.SICHERUNG, "bildkontrolle.json")

    def stand(self, ab=None):
        """Der ganze Verlauf, oder nur die Bilder nach dem mit der Zeit „ab“. Kennt Waid das nicht, kommt wieder alles."""
        with self.schloss:
            erg, l = {"rechnet": self.rechnet, "lauf": self.lauf}, self.bilder
        n = next((n for n in range(len(l), 0, -1) if l[n - 1]["t"] == ab), None) if ab is not None else None
        return {**erg, "bilder": l} if n is None else {**erg, "ab": ab, "anzahl": len(l), "bilder": l[n:]}

    def _verfolge(self, w, jetzt):
        """Beginnt einen neuen Lauf, wenn nach einer Ruhe eine Sequenz oder Serie anläuft. Die Teile einer Sequenz bleiben ein Lauf."""
        start = w.get(START, {})
        if w.get(SEQUENZ, {}).get("state") == "Busy" or start.get("state") == "Busy" and start.get("items", {}).get("EXPOSURE") is True:
            # Startet Waid während einer Aufnahme neu, geht der alte Lauf weiter.
            weiter = self.aktiv is None and self.lauf and self.bilder and time.time() * 1000 - self.bilder[-1]["t"] < WEITER * 1000
            if not self.aktiv and not weiter:
                with self.schloss:
                    self.lauf = int(time.time() * 1000)
            self.aktiv, self.ruhe = True, None
        elif START in w:
            # Nach einer neuen Verbindung kommen die Werte einzeln an, ohne den der Sequenz zählt die Ruhe erst nach einer Weile.
            self.ruhe = self.ruhe or jetzt
            if SEQUENZ in w or jetzt - self.ruhe > 10:
                self.aktiv = False

    def ereignis(self, w, f, jetzt=None):
        """Nach jeder Nachricht von INDIGO. Merkt sich ein fertiges Light, das neueste gewinnt."""
        jetzt = jetzt or time.monotonic()
        i = lambda n, k: w.get((KAMERA, n), {}).get("items", {}).get(k)  # noqa: E731
        if w.get(START, {}).get("state") == "Busy" and i(START[1], "EXPOSURE") is True:
            self.serie = jetzt
        self._verfolge(w, jetzt)
        if f == DATEI and w.get(DATEI, {}).get("state") == "Ok":
            name = os.path.basename(str(i("CCD_IMAGE_FILE", "FILE") or ""))
            self.datei = (name, jetzt) if name not in ("", "None") else None
        if f != BILD:
            return
        zustand, vorher = w.get(BILD, {}).get("state"), self.vorher
        self.vorher = zustand
        # Das letzte Bild kann kurz nach dem Ende der Serie kommen.
        if zustand != "Ok" or vorher in (None, "Ok") or not self.serie or jetzt - self.serie > 3 or i(START[1], "FOCUSING") is True or i("CCD_FRAME_TYPE", "LIGHT") is not True:
            return
        if i("CCD_LOCAL_MODE", "OBJECT") == FLIPTEST:
            return
        if abs((_zahl(i("AGENT_IMAGER_BATCH", "EXPOSURE")) or 0) - FLIPBILD) < 1e-6:
            return
        pfad = str(i("CCD_IMAGE", "IMAGE") or "")
        if not helligkeit.PFAD.fullmatch(pfad):
            return
        filter_ = next((k for k, v in w.get(FILTER, {}).get("items", {}).items() if v is True), "")
        stand = self.umstand() if self.umstand else None
        if stand is not None:
            # INDIGO speichert zuerst und schickt dann das Bild. Ein älterer Name gehört nicht dazu.
            nr = re.search(r"\d+$", filter_)
            stand.update(datei=self.datei[0] if self.datei and jetzt - self.datei[1] < 5 else None, filtername=nr and w.get(RAD, {}).get("items", {}).get("SLOT_NAME_" + nr[0]))
        self.datei = None
        with self.schloss:
            verdraengt = self.auftrag
            self.auftrag = pfad, {"t": int(time.time() * 1000), "lauf": self.lauf, "zeit": _zahl(i("AGENT_IMAGER_BATCH", "EXPOSURE")), "filter": filter_,
                                  "gain": _zahl(i("CCD_GAIN", "GAIN")), "masstab": (_zahl(i("CCD_LENS_FOV", "PIXEL_SCALE_WIDTH")) or 0) * 3600 or None, "umstand": stand}
        self.neu.set()
        if verdraengt:  # wird nicht mehr vermessen, war aber da
            self._buche(verdraengt[1], "nicht gemessen, das nächste Bild kam zu schnell")
        if self.bei_light:
            try:
                ort = w.get(ORT, {}).get("items", {})
                self.bei_light(pfad, _zahl(i("AGENT_IMAGER_BATCH", "EXPOSURE")), (_zahl(ort.get("RA")), _zahl(ort.get("DEC"))))
            except (OSError, ValueError, telescopius.Fehler) as e:  # das Messen geht trotzdem weiter
                sys.stderr.write(f"Zielliste: {e}\n")

    def _buche(self, d, fehler=None):
        """Gibt ein Bild für das Ereignisbuch weiter, ohne dass der Stand der Anlage in den Verlauf gerät."""
        stand = d.pop("umstand", None) or {}
        if self.bei_bild:
            self.bei_bild({**stand, **d, "fehler": fehler})

    def _drift(self, d):
        """Ersetzt die Orte der Sterne durch den Versatz zum ersten Bild und dessen Zeit."""
        bild = {"t": d["t"], "lauf": d.get("lauf"), "feld": d.pop("feld", None), "orte": d.pop("orte", [])}
        if not bild["feld"] or len(bild["orte"]) < 10:
            return
        if self.erstes and (d["t"] - self.erstes["zuletzt"] > PAUSE * 1000 or self.erstes["lauf"] != bild["lauf"]):
            self.erstes = self.anderes = None
        v = versatz(self.erstes, bild) if self.erstes else [0, 0]
        if v is None:
            # Ein einzelnes misslungenes Bild beginnt nichts Neues, erst zwei, die zueinander passen, sind ein neues Feld.
            v = versatz(self.anderes, bild) if self.anderes else None
            if v is None:
                self.anderes = bild
                return
            self.erstes = self.anderes
        elif not self.erstes:
            self.erstes = bild
        self.anderes = None
        self.erstes["zuletzt"] = d["t"]
        d.update(versatz=v, erstes=self.erstes["t"])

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
            self._drift(d)
            self._buche(d)
            with self.schloss:
                self.bilder = [b for b in self.bilder if d["t"] - b["t"] < NACHT * 1000][1 - HOECHSTENS:] + [d]
                text = json.dumps(self.bilder)
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            with open(self._datei() + ".neu", "w", encoding="utf-8") as f:
                f.write(text)
            os.replace(self._datei() + ".neu", self._datei())
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            sys.stderr.write(f"Bildkontrolle: {e}\n")
            if "umstand" in d:  # sonst ist es schon gebucht
                self._buche(d, "ließ sich nicht messen")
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

    def _hoere(self, w, f):
        self.ereignis(w, f)
        if self.abweichung:
            try:
                self.abweichung.ereignis(w, f, int(time.time() * 1000))
            except (OSError, ValueError, TypeError, AttributeError) as e:  # die Bildkontrolle geht vor
                sys.stderr.write(f"Abweichung: {e!r}\n")

    def _lauf(self):
        while not self.aus.is_set():
            ind = None
            try:
                ind = telescopius.Indigo()
                ind.bei = lambda f: self._hoere(ind.werte, f)
                if self.abweichung:
                    self.abweichung.neu()
                self.vorher, gefragt = None, 0.0
                while not self.aus.is_set():
                    if time.monotonic() - gefragt >= 2:  # INDIGO trennt, wer 5 s lang nichts sendet
                        gefragt = time.monotonic()
                        for f in dict.fromkeys(FRAGEN + (abweichung.FRAGEN if self.abweichung else ())):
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

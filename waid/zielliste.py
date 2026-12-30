# SPDX-License-Identifier: GPL-3.0-only
"""Zielliste: Ziele mit Koordinaten, Winkel, Belichtung und der Zahl fertiger Lights. Sie liegt in ziele.json, die Bilder daneben.

Ein Ziel zeigt zuerst einen Ausschnitt der Himmelskarte DSS2, den Waid einmal beim CDS in Straßburg holt. Dorthin gehen nur
die Koordinaten des Ziels und die Bildbreite. Nach dem ersten eigenen Light tritt dieses an die Stelle der Karte.
Gezählt wird ein Light für das geplante Ziel, wenn die Belichtung zum Plan passt und die Montierung wirklich dorthin zeigt."""
import json
import math
import os
import re
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zlib

if __name__ == "__main__":  # „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helligkeit  # noqa: E402
import telescopius  # noqa: E402

KARTEN = ["https://alasky.cds.unistra.fr/hips-image-services/hips2fits", "https://alaskybis.cds.unistra.fr/hips-image-services/hips2fits"]
BREIT, HOCH = 896, 576
HOECHSTENS = 500    # Ziele
WARTEN = 600        # Sekunden bis zum nächsten Versuch, wenn das Internet fehlt
BILDPAUSE = 600     # Sekunden, so oft gibt es höchstens ein neues eigenes Bild
NAH = .05           # Grad: So nah beieinander ist es dasselbe Ziel
DORT = 3            # Grad: So weit darf die Montierung vom Ziel weg zeigen, sie rechnet nicht in J2000
FELDER = {"name": str, "kat": str, "ra": 24, "dec": 90, "pa": 360, "anzahl": 9999, "zeit": 3600, "dither": 100, "filter": str, "weg": str,
          "fokusgrad": 20, "fertig": 99999, "mag": 40, "groesse": str, "notiz": str}
OFFEN = "pa", "mag"  # dürfen leer sein
NACHTRAG = "kat", "pa", "mag", "groesse", "notiz"  # füllt ein neuer Import bei bekannten Zielen auf
KENNUNG = re.compile(r"[0-9a-f]{12}")


def _zahl(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def lies_felder(d):
    """Prüft einzelne Felder eines Ziels. None heißt „nicht angegeben“ und ist nur bei Winkel und Helligkeit ein Wert."""
    if not isinstance(d, dict):
        raise ValueError("kein Ziel")
    erg = {}
    for k, art in FELDER.items():
        if k not in d or d[k] is None and k not in OFFEN:
            continue
        v = d[k]
        if art is str:
            if not isinstance(v, str):
                raise ValueError(k)
            v = "".join(c for c in v.replace("\r\n", "\n") if c.isprintable() or k == "notiz" and c == "\n").strip()[:1000 if k == "notiz" else 80]
        elif v is not None:
            if not _zahl(v) or abs(v) > art or v < 0 and k not in ("dec", "pa", "mag"):
                raise ValueError(k)
            if k in ("anzahl", "fertig", "dither"):
                v = int(v)
            elif k == "ra":
                v %= 24
        erg[k] = v
    if erg.get("anzahl") == 0 or erg.get("zeit") == 0:
        raise ValueError("leer")
    if "name" in erg:
        erg["name"] = erg["name"] or "Ohne Namen"
    return erg


def abstand(r1, d1, r2, d2):
    """Winkel zwischen zwei Orten in Grad, Rektaszension in Stunden."""
    a, b = math.radians(d1), math.radians(d2)
    x = math.sin((a - b) / 2) ** 2 + math.cos(a) * math.cos(b) * math.sin(math.radians((r1 - r2) * 15) / 2) ** 2
    return math.degrees(2 * math.asin(min(1, math.sqrt(x))))


class Liste:
    def __init__(self):
        self.schloss, self.kartenlauf, self.pause, self.stoerung, self.feld = threading.RLock(), threading.Lock(), 0.0, False, 1.0
        self.auftrag, self.neu = None, threading.Event()

    # ---------- Ablage ----------
    @staticmethod
    def _pfad(name):
        return os.path.join(telescopius.SICHERUNG, name)

    def _lies(self):
        try:
            with open(self._pfad("ziele.json"), encoding="utf-8") as f:
                return [z for z in json.load(f) if isinstance(z, dict) and KENNUNG.fullmatch(str(z.get("id"))) and _zahl(z.get("ra")) and _zahl(z.get("dec"))]
        except FileNotFoundError:
            return []
        except (ValueError, TypeError):  # nicht mit einer leeren Liste überschreiben
            os.replace(self._pfad("ziele.json"), self._pfad("ziele.kaputt.json"))
            return []

    def _schreib(self, l):
        self._lege("ziele.json", json.dumps(l, ensure_ascii=False).encode())

    def _lege(self, name, daten):
        os.makedirs(telescopius.SICHERUNG, exist_ok=True)
        with open(self._pfad(name) + ".neu", "wb") as f:
            f.write(daten)
        os.replace(self._pfad(name) + ".neu", self._pfad(name))

    def stand(self):
        with self.schloss:
            l = self._lies()
        for z in l:
            for art, endung in (("karte", "jpg"), ("bild", "png")):
                try:
                    z[art] = int(os.stat(self._pfad(f"ziel-{z['id']}.{endung}")).st_mtime)
                except OSError:
                    z[art] = 0
        return {"ziele": l, "ohnenetz": self.stoerung}

    def hole_bild(self, kennung, art):
        """Karte oder eigenes Bild als (Daten, Typ), None, wenn es keins gibt."""
        if not KENNUNG.fullmatch(kennung) or art not in ("karte", "bild"):
            return None
        try:
            with open(self._pfad(f"ziel-{kennung}." + ("jpg" if art == "karte" else "png")), "rb") as f:
                return f.read(), "image/jpeg" if art == "karte" else "image/png"
        except OSError:
            return None

    # ---------- Ändern ----------
    @staticmethod
    def _finde(l, ra, dec, filter_):
        nah = [(abstand(z["ra"], z["dec"], ra, dec), i) for i, z in enumerate(l) if z.get("filter", "") == filter_]
        return l[min(nah)[1]] if nah and min(nah)[0] < NAH else None

    def nimm(self, ziele):
        """Fügt Ziele an. Bei bekannten werden nur leere Angaben ergänzt. Gibt zurück, wie viele neu sind und wie viele ergänzt."""
        if not isinstance(ziele, list) or not 0 < len(ziele) <= HOECHSTENS:
            raise ValueError("keine Ziele")
        geprueft = [lies_felder(z) for z in ziele]
        if any(not {"ra", "dec"} <= z.keys() for z in geprueft):
            raise ValueError("Koordinaten fehlen")
        with self.schloss:
            l, n, ergaenzt = self._lies(), 0, set()
            for z in geprueft:
                for x in l:
                    fehlt = {k: z[k] for k in NACHTRAG if z.get(k) not in (None, "") and x.get(k) in (None, "")} if abstand(x["ra"], x["dec"], z["ra"], z["dec"]) < NAH else {}
                    if fehlt:
                        x.update(fehlt)
                        ergaenzt.add(x["id"])
                z = {"name": "Ohne Namen", "kat": "", "pa": None, "anzahl": 60, "zeit": 120, "dither": 1, "filter": "", "weg": "serie", "fertig": 0, **z}
                if self._finde(l, z["ra"], z["dec"], z["filter"]):
                    continue
                if len(l) >= HOECHSTENS:
                    raise telescopius.Fehler(f"Die Zielliste ist mit {HOECHSTENS} Zielen voll.")
                l.append({"id": uuid.uuid4().hex[:12], **z, "neu": int(time.time() * 1000)})
                n += 1
            if n or ergaenzt:
                self._schreib(l)
        return n, len(ergaenzt)

    def tu(self, d):
        """Ein Wunsch von der Seite. Gibt zurück, wie viele Ziele neu sind und wie viele ergänzt."""
        was = d.get("was")
        if was == "neu":
            return self.nimm(d.get("ziele"))
        kennung = str(d.get("id"))
        with self.schloss:
            l = self._lies()
            z = next((z for z in l if z["id"] == kennung), None)
            if not z:
                raise telescopius.Fehler("Dieses Ziel steht nicht mehr in der Liste.")
            if was == "weg":
                self._schreib([x for x in l if x is not z])
                for endung in ("jpg", "png"):
                    try:
                        os.remove(self._pfad(f"ziel-{kennung}.{endung}"))
                    except OSError:
                        pass
            elif was == "aendern":
                z.update({k: v for k, v in lies_felder(d.get("ziel")).items() if k not in ("ra", "dec")})
                self._schreib(l)
            else:
                raise ValueError("unbekannter Wunsch")
        return 0, 0

    # ---------- Fertige Lights ----------
    def zaehle(self, pfad, zeit, ort, plan):
        """Nach jedem fertigen Light einer Serie. Ein geplantes Ziel, das noch nicht in der Liste steht, kommt mit dem ersten Light hinein."""
        if not isinstance(plan, dict) or not all(_zahl(plan.get(k)) for k in ("ra", "dec", "zeit")) or not _zahl(zeit) or not all(map(_zahl, ort)):
            return False
        if abs(zeit - plan["zeit"]) > .01 or abstand(*ort, plan["ra"], plan["dec"]) > DORT:
            return False
        with self.schloss:
            l = self._lies()
            z = next((z for z in l if z["id"] == plan.get("ziel") and abstand(z["ra"], z["dec"], plan["ra"], plan["dec"]) < .5), None)
            if not z:
                filter_ = plan.get("filter") or ""
                z = self._finde(l, plan["ra"], plan["dec"], filter_)
                if not z:
                    self.nimm([{**{k: plan.get(k) for k in FELDER if k != "fertig"}, "filter": filter_}])
                    l = self._lies()
                    z = self._finde(l, plan["ra"], plan["dec"], filter_)
            z["fertig"], z["um"] = int(z.get("fertig", 0)) + 1, int(time.time() * 1000)
            self._schreib(l)
            self.auftrag = pfad, z["id"]
        self.neu.set()
        return True

    def male(self):
        """Verkleinert das wartende Light in einem eigenen Prozess und legt es zum Ziel."""
        with self.schloss:
            auftrag, self.auftrag = self.auftrag, None
        if not auftrag:
            return
        ziel = self._pfad(f"ziel-{auftrag[1]}.png")
        if os.path.exists(ziel) and time.time() - os.stat(ziel).st_mtime < BILDPAUSE:
            return
        try:
            e = subprocess.run([sys.executable, "-I", "-B", os.path.abspath(__file__), auftrag[0]], stdin=subprocess.DEVNULL, capture_output=True, timeout=120, check=False)
            if e.returncode or e.stdout[:4] != b"\x89PNG":
                raise ValueError(e.stderr.decode("utf-8", "replace").strip()[-300:])
            with self.schloss:
                if any(z["id"] == auftrag[1] for z in self._lies()):  # inzwischen gelöscht?
                    self._lege(os.path.basename(ziel), e.stdout)
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            sys.stderr.write(f"Zielliste: {e}\n")

    def starte(self):
        def lauf():
            while True:
                self.neu.wait()
                self.neu.clear()
                self.male()
        threading.Thread(target=lauf, daemon=True).start()

    # ---------- Himmelskarte ----------
    def hole_karten(self, feld=None):
        """Holt fehlende Karten im Hintergrund. feld: Breite in Grad, passend zur Kamera."""
        if _zahl(feld) and .1 <= feld <= 20:
            self.feld = round(feld, 2)
        if not KARTEN or time.monotonic() < self.pause or not self.kartenlauf.acquire(blocking=False):
            return None
        t = threading.Thread(target=self._karten, daemon=True)
        t.start()
        return t

    def _karten(self):
        try:
            for z in self.stand()["ziele"]:
                if z["karte"]:
                    continue
                daten = self._karte(z["ra"], z["dec"])
                if daten is None:
                    self.stoerung, self.pause = True, time.monotonic() + WARTEN
                    return
                with self.schloss:
                    if any(x["id"] == z["id"] for x in self._lies()):
                        self._lege(f"ziel-{z['id']}.jpg", daten)
            self.stoerung = False
        except Exception as e:  # noqa: BLE001  ein Fehler hier darf nichts anderes stören
            sys.stderr.write(f"Himmelskarte: {e!r}\n")
            self.pause = time.monotonic() + WARTEN
        finally:
            self.kartenlauf.release()

    def _karte(self, ra, dec):
        frage = urllib.parse.urlencode({"hips": "CDS/P/DSS2/color", "width": BREIT, "height": HOCH, "fov": self.feld, "projection": "TAN", "coordsys": "icrs",
                                        "ra": round(ra * 15, 4), "dec": round(dec, 4), "format": "jpg"})
        for adresse in KARTEN:
            try:
                with urllib.request.urlopen(f"{adresse}?{frage}", timeout=20) as r:
                    daten = r.read(2_000_001)
                if daten[:3] == b"\xff\xd8\xff" and len(daten) <= 2_000_000:
                    return daten
            except (OSError, ValueError):
                pass
        return None


# ---------- Eigenes Bild ----------
def kleinbild(daten, n=BREIT // 2):
    """Das Light klein, in Farbe und gestreckt als PNG."""
    p = helligkeit.pixel(daten)
    a, breite, hoehe, muster = p["a"], p["breite"], p["hoehe"], p["muster"]
    if p["tief"] != 1:
        raise telescopius.Fehler("Dieses Bildformat kann Waid nicht verkleinern.")
    f = max(2.0, breite / n)
    b, h, s = int(breite / f + 1e-6), int(hoehe / f + 1e-6), max(2, int(f) // 2 * 2)
    zeilen = sorted({0, s // 4 * 2, s - 2})
    kanaele = []
    for farbe in "RGB" if muster else " ":
        orte = [i for i in range(4) if not muster or muster[i] == farbe]
        werte = []
        for y in range(h):
            o = int(y * f) // 2 * 2
            reihen = [a[(o + j + i // 2) * breite + i % 2:(o + j + i // 2 + 1) * breite:2] for j in zeilen for i in orte]
            teiler = len(reihen) * (s // 2)
            for x in range(b):
                u = int(x * f) // 2
                werte.append(sum(sum(r[u:u + s // 2]) for r in reihen) / teiler)
        folge = sorted(werte)
        mitte = folge[len(folge) // 2]
        streu = max(1e-6 * p["voll"], 1.48 * sorted(abs(v - mitte) for v in werte)[len(werte) // 2])
        kanaele.append((werte, mitte, streu, folge[int(.998 * (len(folge) - 1))]))
    # Alle Farben mit derselben Streckung, nur der Himmel wird je Farbe abgezogen und damit neutral
    streu = max(k[2] for k in kanaele)
    weite = max(max(k[3] - k[1] for k in kanaele), 12 * streu) + 2.5 * streu
    grund = 2.5 * streu / weite
    m = (.16 - 1) * grund / ((2 * .16 - 1) * grund - .16)  # der Himmel soll bei 16 % liegen
    stufen = [min(255, int(255 * ((m - 1) * x) / ((2 * m - 1) * x - m))) if x else 0 for x in (i / 4096 for i in range(4097))]
    fertig = [[stufen[max(0, min(4096, int(4096 * (v - k[1] + 2.5 * streu) / weite)))] for v in k[0]] for k in kanaele]
    roh = bytearray()
    for y in range(h):
        roh.append(0)
        teile = [k[y * b:(y + 1) * b] for k in fertig]
        roh += bytes(teile[0]) if len(teile) == 1 else bytes(v for t in zip(*teile) for v in t)
    stueck = lambda art, d: struct.pack(">I", len(d)) + art + d + struct.pack(">I", zlib.crc32(art + d))  # noqa: E731
    return (b"\x89PNG\r\n\x1a\n" + stueck(b"IHDR", struct.pack(">IIBBBBB", b, h, 8, 2 if muster else 0, 0, 0, 0))
            + stueck(b"IDAT", zlib.compress(bytes(roh), 9)) + stueck(b"IEND", b""))


LISTE = Liste()

if __name__ == "__main__":
    os.nice(19)
    try:
        sys.stdout.buffer.write(kleinbild(helligkeit.hole(sys.argv[1])))
    except telescopius.Fehler as fehler:
        sys.exit(str(fehler))

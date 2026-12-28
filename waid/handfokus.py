# SPDX-License-Identifier: GPL-3.0-only
"""Für das Fokussieren von Hand: misst die Sterngröße im letzten Bild, auch bei weit unscharfen und bei winzigen Sternen,
und stellt die Belichtung der Guiding-Kamera zurück, falls die Seite dabei zuging.

bildkontrolle.py misst fertige Lights: viele scharfe Sterne. Hier genügt ein einziger, und er darf ein großer Ring sein."""
import base64
import json
import math
import os
import subprocess
import sys
import threading
import time
from array import array

if __name__ == "__main__":  # „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helligkeit  # noqa: E402
import telescopius  # noqa: E402

GUIDER = "Guider Agent"
PROZESS, SERIE = (GUIDER, "AGENT_START_PROCESS"), (GUIDER, "AGENT_GUIDER_SETTINGS")
BEOBACHTET = (PROZESS, SERIE)
STARTFRIST = 30.0  # so lange darf nach der Ankündigung kein Bild laufen
HALB = 64          # halbe Kantenlänge des untersuchten Ausschnitts, in Rasterpunkten
STERNE = 9         # so viele Sterne gehen in den Messwert ein
VERSUCHE = 120
FRIST = 30
KEINE = "Kein Stern gefunden. Bei schwachen Sternen länger belichten, sonst einen helleren Stern in die Mitte holen."


def _mitte(werte):
    return sorted(werte)[len(werte) // 2]


def _bloecke(a, breite, hoehe):
    """Die hellsten Blöcke aus 16×16 Pixeln, hellster zuerst. Jede dritte Zeile genügt."""
    summen = []
    for y in range(0, hoehe - 15, 16):
        reihen = [a[(y + j) * breite:(y + j + 1) * breite] for j in (0, 3, 6, 9, 12, 15)]
        for x in range(0, breite - 15, 16):
            s = 0
            for r in reihen:
                s += sum(r[x:x + 16])
            summen.append((s, x, y))
    mitte = _mitte([s for s, _, _ in summen])
    return [q for q in sorted(summen, reverse=True)[:VERSUCHE] if q[0] > mitte]


class _Raster:
    """Rasterpunkte des Bildes: bei Farbkameras die Summe aus 2×2 Pixeln, sonst jedes Pixel."""
    def __init__(self, p):
        self.a, self.breite, self.f = p["a"], p["breite"], 2 if p["muster"] else 1
        self.b, self.h, self.voll = p["breite"] // self.f, p["hoehe"] // self.f, p["voll"]

    def ausschnitt(self, x0, y0, n):
        g, a, w = array("d"), self.a, self.breite
        for y in range(y0, y0 + n):
            if self.f == 1:
                g.extend(map(float, a[y * w + x0:y * w + x0 + n]))
            else:
                i = 2 * y * w + 2 * x0
                o, u = a[i:i + 2 * n], a[i + w:i + w + 2 * n]
                g.extend(o[k] + o[k + 1] + u[k] + u[k + 1] for k in range(0, 2 * n, 2))
        return g

    def satt(self, x, y, r):
        """Ist in der Mitte ein Pixel ausgebrannt?"""
        x0, x1, w = self.f * max(0, x - r), self.f * min(self.b, x + r + 1), self.breite
        return any(max(self.a[z * w + x0:z * w + x1]) >= .97 * self.voll for z in range(self.f * max(0, y - r), self.f * min(self.h, y + r + 1)))


def _stern(raster, x, y):
    """Vermisst den Stern bei (x, y). Ergibt Ort, Größe (HFD) und Fluss in Rasterpunkten, oder None."""
    for _ in range(3):
        h = min(HALB, x, y, raster.b - 1 - x, raster.h - 1 - y)
        if h < 14:
            return None
        n = 2 * h + 1
        g = raster.ausschnitt(x - h, y - h, n)
        rand = [*g[:3 * n], *g[-3 * n:], *(v for i in range(3, n - 3) for v in (*g[i * n:i * n + 3], *g[i * n + n - 3:i * n + n]))]
        grund = _mitte(rand)
        rausch = max(1.0, 1.4826 * _mitte([abs(v - grund) for v in rand]))
        # Der hellste Punkt nahe der Mitte, der nicht allein steht: Heiße Pixel leuchten nicht in ihre Nachbarn, auch nicht zu zweit.
        r, gut = min(24, h - 2), None
        for v, i in sorted(((g[(h + dy) * n + h + dx], (h + dy) * n + h + dx) for dy in range(-r, r + 1) for dx in range(-r, r + 1)), reverse=True)[:30]:
            um = sorted((g[i - 1], g[i + 1], g[i - n], g[i + n]))
            nachbarn = sum(um)
            if nachbarn - 4 * grund > max(.5 * (v - grund), 10 * rausch) and um[2] - grund > max(.1 * (v - grund), 3 * rausch):
                gut = i, v
                break
            g[i] = nachbarn / 4
        if gut is None or gut[1] - grund < 6 * rausch:
            return None
        # Alles, was mit ihm zusammenhängt, auch der Ring eines unscharfen Sterns
        schwelle = max(4 * rausch, .25 * (gut[1] - grund)) + grund
        fleck, offen = {gut[0]}, [gut[0]]
        while offen:
            i = offen.pop()
            zx, zy = i % n, i // n
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1), (-2, 0), (2, 0), (0, -2), (0, 2)):
                k = i + dx + dy * n
                if 0 <= zx + dx < n and 0 <= zy + dy < n and k not in fleck and g[k] > schwelle:
                    fleck.add(k)
                    offen.append(k)
        xs, ys = [i % n for i in fleck], [i // n for i in fleck]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        radius = max(max(xs) - min(xs), max(ys) - min(ys)) / 2
        dx, dy = round(cx) - h, round(cy) - h
        if abs(dx) <= 1 and abs(dy) <= 1:
            break
        x, y = x + dx, y + dy
    kreis, hfd = min(h, max(5.0, 2 * radius + 2)), 0.0
    for _ in range(6):
        sw = sx = sy = 0.0
        punkte = []
        for v in range(max(0, int(cy - kreis)), min(n, int(cy + kreis) + 2)):
            for u in range(max(0, int(cx - kreis)), min(n, int(cx + kreis) + 2)):
                if (u - cx) ** 2 + (v - cy) ** 2 <= kreis * kreis:
                    w = g[v * n + u] - grund
                    punkte.append((u, v, w))
                    sw, sx, sy = sw + w, sx + u * w, sy + v * w
        if sw <= 0:
            return None
        mx, my = sx / sw, sy / sw
        if math.hypot(mx - cx, my - cy) > max(3.0, .5 * kreis):
            return None  # ein zweiter Stern zieht den Schwerpunkt weg
        cx, cy = mx, my
        neu = 2 * sum(w * math.hypot(u - cx, v - cy) for u, v, w in punkte) / sw
        fertig, hfd = abs(neu - hfd) < .01, neu
        if fertig:
            break
        kreis = min(h, max(4.0, 1.6 * hfd + 1))
    # Im Mittel muss sich der Fleck vom Rauschen abheben, sonst ist es nur ein ungleichmäßiger Himmel
    if not .5 < hfd < 1.6 * h or sw / 2 < 1.5 * rausch * math.pi * max(1.0, hfd / 2) ** 2:
        return None
    return {"x": x - h + cx, "y": y - h + cy, "hfd": hfd, "fluss": sw, "spitze": gut[1] - grund, "grund": grund, "rausch": rausch}


def messe(daten, ort=None):
    """Sterngröße (HFD in Pixeln): Median der hellsten nicht ausgebrannten Sterne. Gezeigt wird immer derselbe Stern, der nahe „ort“."""
    p = helligkeit.pixel(daten)
    if p["tief"] != 1 or min(p["breite"], p["hoehe"]) < 128:
        raise telescopius.Fehler("In diesem Bildformat kann Waid keine Sterne messen.")
    raster, funde = _Raster(p), []
    f = raster.f
    kandidaten = [((x + 8) // f, (y + 8) // f) for _, x, y in _bloecke(p["a"], p["breite"], p["hoehe"])]
    if ort:
        kandidaten.insert(0, (int(ort[0] / f), int(ort[1] / f)))
    for x, y in kandidaten:
        if any(math.hypot(x - s["x"], y - s["y"]) < 1.2 * s["hfd"] + 12 for s in funde):
            continue
        s = _stern(raster, x, y)
        if s is None or any(math.hypot(s["x"] - t["x"], s["y"] - t["y"]) < 3 for t in funde):
            continue
        s["satt"] = raster.satt(round(s["x"]), round(s["y"]), max(1, round(s["hfd"] / 2)))
        funde.append(s)
        if sum(not t["satt"] for t in funde) >= STERNE:
            break
    if not funde:
        raise telescopius.Fehler(KEINE)
    gut = [s for s in funde if not s["satt"]]
    nah = [s for s in funde if ort and math.hypot(s["x"] * f - ort[0], s["y"] * f - ort[1]) < 60]
    zeig = min(nah, key=lambda s: math.hypot(s["x"] * f - ort[0], s["y"] * f - ort[1])) if nah else max(gut or funde, key=lambda s: s["fluss"])
    h = min(32 if zeig["hfd"] < 24 else HALB, *(round(v) for v in (zeig["x"], zeig["y"], raster.b - 1 - zeig["x"], raster.h - 1 - zeig["y"])))
    n, teil = 2 * h + 1, raster.ausschnitt(round(zeig["x"]) - h, round(zeig["y"]) - h, 2 * h + 1)
    norm = math.asinh(8)
    bild = bytes(max(0, min(255, int(20 + 235 * math.asinh(8 * (v - zeig["grund"]) / zeig["spitze"]) / norm))) for v in teil)
    return {"hfd": round(f * _mitte([s["hfd"] for s in gut or funde]), 2), "sterne": len(gut or funde), "satt": not gut,
            "x": round(f * zeig["x"], 1), "y": round(f * zeig["y"], 1), "n": n, "bild": base64.b64encode(bild).decode()}


def pruefe(pfad, ort=None):
    """In einem eigenen Prozess, damit der Dienst derweil antwortet."""
    if not helligkeit.PFAD.fullmatch(pfad):
        raise telescopius.Fehler("INDIGO hat kein lesbares Bild geliefert.")
    try:
        e = subprocess.run([sys.executable, "-I", "-B", os.path.abspath(__file__), pfad, *(str(v) for v in ort or ())], stdin=subprocess.DEVNULL, capture_output=True, timeout=FRIST, check=False)
        erg = json.loads(e.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        raise telescopius.Fehler(f"Die Auswertung ist gescheitert ({type(e).__name__}).")
    if "fehler" in erg:
        f = telescopius.Fehler(erg.pop("fehler"))
        f.zusatz = erg  # das Bild, damit man sieht, was die Kamera sieht
        raise f
    return erg


def _merkdatei():
    return os.path.join(telescopius.SICHERUNG, "guidebelichtung.json")


class Rueckstellung:
    """Merkt sich die Belichtung fürs Guiding, solange das Fenster eine andere benutzt. Wie bei der Serie in autofokus.py
    wird nur zurückgestellt, was seitdem niemand anders geändert hat."""
    def __init__(self):
        self.schloss, self.um = threading.Lock(), 0.0
        try:
            with open(_merkdatei(), encoding="utf-8") as f:
                self.merke = {k: float(v) for k, v in json.load(f).items() if k in ("ALT", "FOKUS")}
            if len(self.merke) != 2:
                self.merke = None
        except (OSError, ValueError, AttributeError, TypeError):
            self.merke = None

    def kuendige_an(self, d):
        neu = {}
        for k in ("ALT", "FOKUS"):
            v = d.get(k)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 120:
                raise ValueError(k)
            neu[k] = float(v)
        with self.schloss:
            if self.merke and neu["ALT"] == self.merke["FOKUS"]:  # noch nicht zurückgestellt
                neu["ALT"] = self.merke["ALT"]
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            with open(_merkdatei(), "w", encoding="utf-8") as f:
                json.dump(neu, f)
            self.merke, self.um = neu, time.monotonic()

    def pruefe(self, ind):
        """Läuft auf der Verbindung von autofokus.py mit."""
        with self.schloss:
            m, w, p = self.merke, ind.werte.get(SERIE), ind.werte.get(PROZESS)
            if m and p and p["state"] == "Busy":
                self.um = time.monotonic()  # die Frist zählt ab dem Ende des letzten Bildes
            if not m or not w or not p or self.um and time.monotonic() - self.um < STARTFRIST:
                return
            try:
                jetzt = float(w["items"].get("EXPOSURE"))
            except (TypeError, ValueError):
                return
            if abs(jetzt - m["FOKUS"]) < 1e-6 and m["ALT"] != m["FOKUS"]:
                ind._sende({"newNumberVector": {"device": GUIDER, "name": SERIE[1], "items": [{"name": "EXPOSURE", "value": m["ALT"]}]}})
            self.merke = None
            try:
                os.remove(_merkdatei())
            except OSError:
                pass


RUECK = Rueckstellung()

if __name__ == "__main__":
    os.nice(5)
    daten = None
    try:
        daten = helligkeit.hole(sys.argv[1])
        print(json.dumps(messe(daten, tuple(map(float, sys.argv[2:4])) if len(sys.argv) > 3 else None)))
    except telescopius.Fehler as fehler:
        print(json.dumps({"fehler": str(fehler), **(helligkeit.uebersicht(daten) if daten else {})}))

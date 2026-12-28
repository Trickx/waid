#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Waid: einfache Webseiten für einen INDIGO-Server. Nur Python-Standardbibliothek.

  /                 die Seite von Waid, ihr Stand liegt in STATE_DIRECTORY. „/session“ führt dorthin.
  /pa, /kalibrierung, /telescopius
                    alte Adressen, öffnen den Schritt oder das Fenster in der Session
  /telescopius/ziel ruft Telescopius auf, öffnet das Fenster mit dem Ziel
"""
import glob
import html
import ipaddress
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

# „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf.
ORDNER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ORDNER)
import autofokus  # noqa: E402
import bahtinov  # noqa: E402
import bildkontrolle  # noqa: E402
import fahren  # noqa: E402
import handfokus  # noqa: E402
import helligkeit  # noqa: E402
import kuehlung  # noqa: E402
import mitteilungen  # noqa: E402
import speicher  # noqa: E402
import system  # noqa: E402
import telescopius  # noqa: E402
import wlan  # noqa: E402
from seite import seite  # noqa: E402

PORT = int(os.environ.get("WAID_PORT", "8095"))
WURZEL = ""  # die Tests setzen hier einen eigenen Ordner ein
STAND_FELDER = {"plan": dict, "haken": dict, "af": dict, "pa": dict, "fertig": (int, float), "afzeit": (int, float), "testzeit": (int, float),
                "kal": dict, "kalwahl": dict, "bilder": dict, "flats": dict, "home": str, "parkpos": dict, "maske": dict, "handfokus": dict, "geraete": dict, "boxnamen": dict, "kurven": dict,
                "nullen": dict, "genullt": (int, float), "flip": dict, "nacht": dict, "gesehen": dict, "aus": dict}
SCHLOSS = threading.Lock()


def datei(name):
    with open(os.path.join(ORDNER, name), encoding="utf-8") as f:
        return f.read()


def rechner():
    """CPU, Temperatur und Arbeitsspeicher des Rechners. Was er nicht verrät, fehlt in der Antwort."""
    erg = {}
    try:  # Rechenzeit seit dem Start, die Last ergibt sich im Browser aus zwei Abfragen
        with open(WURZEL + "/proc/stat", encoding="ascii") as f:
            z = [int(x) for x in f.readline().split()[1:9]]
        erg.update(frei=z[3] + z[4], gesamt=sum(z))
    except (OSError, ValueError, IndexError):
        pass
    try:  # in MB
        with open(WURZEL + "/proc/meminfo", encoding="ascii") as f:
            m = {k: int(v.split()[0]) // 1024 for k, v in (z.split(":", 1) for z in f)}
        erg.update(ram=m["MemAvailable"], ram_gesamt=m["MemTotal"])
    except (OSError, ValueError, IndexError, KeyError):
        pass
    grad = {}
    for zone in glob.glob(WURZEL + "/sys/class/thermal/thermal_zone*"):
        try:
            with open(zone + "/type", encoding="ascii") as f, open(zone + "/temp", encoding="ascii") as t:
                grad[f.read().strip()] = int(t.read()) / 1000
        except (OSError, ValueError):
            pass
    for art in ("x86_pkg_temp", "cpu-thermal", "cpu_thermal", "acpitz"):
        if art in grad:
            erg["grad"] = grad[art]
            break
    return {**erg, **wlan.zustand()}


def app_seite(name):
    """Der Browser spricht selbst mit INDIGO und braucht dafür dessen Adresse aus Sicht des Netzes."""
    host, port = telescopius.INDIGO
    host = "" if host in ("127.0.0.1", "localhost", "::1") else host
    return datei(name).replace('data-host="" data-port="7624"', f'data-host="{html.escape(host)}" data-port="{port}"', 1)


def lies_stand():
    try:
        with open(os.path.join(telescopius.SICHERUNG, "session.json"), encoding="utf-8") as f:
            stand = json.load(f)
        return stand if isinstance(stand, dict) else {}
    except (OSError, ValueError):
        return {}


def aendere_stand(teil):
    """Übernimmt einzelne Felder, None löscht ein Feld. So stören sich iPad und Mac nicht."""
    if not isinstance(teil, dict) or any(k not in STAND_FELDER or not (v is None or isinstance(v, STAND_FELDER[k]))
                                         for k, v in teil.items()):
        raise ValueError("unbekanntes Feld")
    with SCHLOSS:
        stand = {k: v for k, v in {**lies_stand(), **teil}.items() if v is not None}
        os.makedirs(telescopius.SICHERUNG, exist_ok=True)
        pfad = os.path.join(telescopius.SICHERUNG, "session.json")
        with open(pfad + ".neu", "w", encoding="utf-8") as f:
            json.dump(stand, f, ensure_ascii=False)
        os.replace(pfad + ".neu", pfad)


def plan_dither():
    """Nach jedem wievielten Bild laut Plan gedithert wird, 0 heißt nie."""
    plan = lies_stand().get("plan")
    wert = plan.get("dither", 1) if isinstance(plan, dict) else 1
    return int(wert) if isinstance(wert, (int, float)) and 0 <= wert <= 100 else 1


def plane_ziel(ziel):
    """Trägt ein Ziel aus Telescopius in den Plan der Session ein. Lights und Kamerawerte bleiben."""
    plan = {"anzahl": 60, "zeit": 120, "dither": 1, "weg": "serie", **lies_stand().get("plan", {})}
    aendere_stand({"plan": {**plan, **ziel}})


class Anfrage(BaseHTTPRequestHandler):
    timeout = 15

    def umleiten(self, ziel):
        self.send_response(302)
        self.send_header("Location", ziel)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def antwort(self, text, code=200, art="text/html", merken="no-store"):
        daten = text if isinstance(text, bytes) else text.encode()
        self.send_response(code)
        self.send_header("Content-Type", art if isinstance(text, bytes) else f"{art}; charset=utf-8")
        self.send_header("Content-Length", str(len(daten)))
        self.send_header("Cache-Control", merken)
        self.send_header("X-Waid", system.VERSION)
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.end_headers()
        self.wfile.write(daten)

    def fehler(self, text, code=400):
        self.antwort(seite("Nicht übernommen", f'<h1>Nicht übernommen</h1><p class="hinweis">{html.escape(text)}</p>'
                           '<p><a href="/">Zurück zu Waid</a></p>'), code)

    def host_ok(self):
        """Nur Namen aus dem Heimnetz, damit keine fremde Webseite über einen eigenen Namen hierher zeigt."""
        host = (urlsplit("//" + self.headers.get("Host", "")).hostname or "").rstrip(".")
        try:
            ipaddress.ip_address(host)
            return True
        except ValueError:
            return bool(host) and ("." not in host or host.endswith((".local", ".fritz.box")))

    def do_GET(self):
        try:
            if not self.host_ok():
                return self.fehler("Unbekannter Servername.", 403)
            u = urlsplit(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query, keep_blank_values=True).items()}
            if u.path == "/telescopius/ziel":  # diese Adresse steht in Telescopius
                z = telescopius.lies_ziel(q)
                return self.umleiten("/?" + urlencode({"telescopius": "", **{k: w for k, w in z.items() if w is not None}}))
            if u.path == "/telescopius/lage":
                try:
                    code, erg = 200, telescopius.ziel_daten(q.get("name", ""), plan_dither())
                except telescopius.Fehler as f:
                    code, erg = 502, {"fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if u.path == "/telescopius":
                return self.umleiten("/?" + urlencode({"telescopius": ""}))
            if u.path == "/pa":
                return self.umleiten("/?" + urlencode({"schritt": "polar", **{k: q[k] for k in ("probe", "tempo", "indigo") if k in q}}))
            if u.path == "/":
                return self.antwort(app_seite("session.html"))
            if u.path == "/session":  # so hieß die Seite früher, Lesezeichen führen weiter hierher
                return self.umleiten("/" + ("?" + u.query if u.query else ""))
            if u.path == "/kalibrierung":
                return self.umleiten("/?" + urlencode({"kalibrierung": "", **{k: q[k] for k in ("probe", "tempo", "indigo") if k in q}}))
            if u.path in ("/kalibrierung/helligkeit", "/bildwerte"):
                bild = q.get("bild", "")
                try:
                    code, erg = 200, helligkeit.bildwerte(bild) if u.path == "/bildwerte" else helligkeit.miss(helligkeit.hole(bild))
                except telescopius.Fehler as f:
                    code, erg = 400, {"fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if u.path == "/bahtinov":
                try:
                    code, erg = 200, bahtinov.pruefe(q.get("bild", ""))
                except telescopius.Fehler as f:
                    code, erg = 400, {"fehler": str(f), **getattr(f, "zusatz", {})}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if u.path == "/sterne":
                try:
                    ort = tuple(float(q[k]) for k in ("x", "y")) if "x" in q and "y" in q else None
                    if ort and not all(0 <= v < 1e5 for v in ort):
                        raise ValueError
                    code, erg = 200, handfokus.pruefe(q.get("bild", ""), ort)
                except telescopius.Fehler as f:
                    code, erg = 400, {"fehler": str(f), **getattr(f, "zusatz", {})}
                except ValueError:
                    code, erg = 400, {"fehler": "Ungültiger Ort."}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if u.path == "/vorschau":
                try:
                    return self.antwort(helligkeit.vorschau(q.get("bild", "")), art="image/jpeg")
                except telescopius.Fehler as f:
                    return self.antwort(json.dumps({"fehler": str(f)}, ensure_ascii=False), 400, "application/json")
            if u.path == "/three-0.160.0.js":  # groß, und der Name ändert sich mit der Fassung
                return self.antwort(datei(u.path[1:]), art="text/javascript", merken="max-age=2592000")
            if u.path in ("/gemeinsam.js", "/rampe.js", "/session.js", "/aufnahme.js", "/fokus.js", "/kalibrierung.js", "/ziel.js", "/speicher.js", "/geraete.js", "/einstellungen.js", "/powerbox.js", "/filter.js", "/filterkurven.js", "/montierung.js", "/neustart.js", "/maske.js", "/fokusstern.js", "/sequenz.js", "/flip.js", "/nachtsequenz.js", "/testbild.js", "/mitteilungen.js", "/probe.js", "/nacht.js", "/menue.js", "/kuehlung.js", "/bildkontrolle.js", "/winkel.js", "/polar.js", "/ablauf.js", "/gesten.js",
                          "/mount3d.js", "/OrbitControls.js"):
                return self.antwort(datei(u.path[1:]), art="text/javascript")
            if u.path == "/logo.svg":
                return self.antwort(datei("logo.svg"), art="image/svg+xml", merken="max-age=86400")
            if u.path == "/logo-180.png":
                with open(os.path.join(ORDNER, "logo-180.png"), "rb") as f:
                    return self.antwort(f.read(), art="image/png", merken="max-age=86400")
            if u.path in ("/app.css", "/tablet.css", "/rahmen.css"):
                return self.antwort(datei(u.path[1:]), art="text/css")
            if u.path == "/app.webmanifest":
                return self.antwort(datei("app.webmanifest"), art="application/manifest+json")
            if u.path == "/rechner":
                return self.antwort(json.dumps(rechner()), art="application/json")
            if u.path == "/autofokus":
                return self.antwort(json.dumps(autofokus.MITSCHRIFT.stand()), art="application/json")
            if u.path == "/kuehlung":
                return self.antwort(json.dumps(kuehlung.RAMPE.stand(), ensure_ascii=False), art="application/json")
            if u.path == "/bildkontrolle":
                return self.antwort(json.dumps(bildkontrolle.KONTROLLE.stand()), art="application/json")
            if u.path == "/mitteilungen":
                return self.antwort(json.dumps(mitteilungen.MITTEILUNGEN.stand(), ensure_ascii=False), art="application/json")
            if u.path == "/speicher":
                return self.antwort(json.dumps(speicher.oeffentlich(), ensure_ascii=False), art="application/json")
            if u.path == "/system":
                return self.antwort(json.dumps({"start": system.START} if "kurz" in q else system.stand(), ensure_ascii=False), art="application/json")
            if u.path == "/session/stand":
                return self.antwort(json.dumps(lies_stand(), ensure_ascii=False), art="application/json")
            self.fehler("Diese Seite gibt es nicht.", 404)
        except telescopius.Fehler as f:
            self.fehler(str(f))

    def do_POST(self):
        try:
            herkunft = self.headers.get("Origin")
            if not self.host_ok() or herkunft is None or urlsplit(herkunft).netloc != self.headers.get("Host"):
                return self.fehler("Die Anfrage kam nicht von dieser Seite.", 403)
            laenge = int(self.headers.get("Content-Length") or 0)
            if self.path == "/session/stand" and 0 < laenge <= 16384:
                aendere_stand(json.loads(self.rfile.read(laenge)))
                return self.antwort("{}", art="application/json")
            if self.path == "/montierung/fahren" and 0 < laenge <= 200:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                try:
                    code, erg = 200, {"faehrt": fahren.FAHRT.melde(d.get("nr"), d.get("richtung"), d.get("an") is True)}
                except telescopius.Fehler as f:
                    code, erg = 409, {"fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if self.path == "/autofokus" and 0 < laenge <= 200:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                try:
                    autofokus.MITSCHRIFT.kuendige_an(d)
                    code, erg = 200, {}
                except telescopius.Fehler as f:
                    code, erg = 409, {"fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if self.path == "/guidebelichtung" and 0 < laenge <= 200:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                handfokus.RUECK.kuendige_an(d)
                return self.antwort("{}", art="application/json")
            if self.path == "/mitteilungen" and 0 < laenge <= 4096:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                m = mitteilungen.MITTEILUNGEN
                try:
                    m.teste() if d.get("test") is True else m.stelle(d)
                    code, erg = 200, m.stand()
                except telescopius.Fehler as f:
                    code, erg = 409, {**m.stand(), "fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if self.path == "/speicher" and 0 < laenge <= 200:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                try:
                    speicher.tu(d.get("was"))
                    code, erg = 200, speicher.oeffentlich()
                except telescopius.Fehler as f:
                    code, erg = 409, {**speicher.oeffentlich(), "fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if self.path == "/system" and 0 < laenge <= 200:
                d = json.loads(self.rfile.read(laenge))
                if not isinstance(d, dict):
                    raise ValueError
                try:
                    system.tu(d.get("was"))
                    code, erg = 200, {"start": system.START}
                except telescopius.Fehler as f:
                    code, erg = 409, {"fehler": str(f)}
                return self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
            if self.path != "/telescopius/uebernehmen" or not 0 < laenge <= 8192:
                return self.fehler("Ungültige Anfrage.")
            q = {k: v[0] for k, v in parse_qs(self.rfile.read(laenge).decode("utf-8", "replace")).items()}
            try:
                ziel = telescopius.lies_ziel(q)
                getan = telescopius.uebernimm(ziel, q.get("wahl", ""), q.get("objekt") == "1",
                                              max(1, plan_dither()) if q.get("dithern") == "1" else 0)
                plane_ziel(ziel)
                code, erg = 200, {"getan": getan + ["Plan der Session"]}
            except telescopius.Fehler as f:
                code, erg = 400, {"fehler": str(f)}
            self.antwort(json.dumps(erg, ensure_ascii=False), code, "application/json")
        except telescopius.Fehler as f:
            self.fehler(str(f))
        except ValueError:
            self.fehler("Ungültige Anfrage.")

    def log_message(self, muster, *werte):
        pfad = getattr(self, "path", None)  # fehlt, wenn eine Verbindung ohne Anfrage abläuft
        if pfad and pfad not in ("/session/stand", "/rechner", "/montierung/fahren", "/kuehlung", "/autofokus", "/bildkontrolle", "/speicher", "/system?kurz"):
            sys.stderr.write(muster % werte + "\n")


class Dienst(ThreadingHTTPServer):
    request_queue_size = 64  # eine Seite holt viele Dateien zugleich, mit den üblichen 5 Plätzen gingen welche verloren


if __name__ == "__main__":
    print(f"Waid auf Port {PORT}, INDIGO {telescopius.INDIGO[0]}:{telescopius.INDIGO[1]}", flush=True)
    autofokus.MITSCHRIFT.mithoerer = speicher.BEOBACHTET + handfokus.BEOBACHTET, lambda ind: (handfokus.RUECK.pruefe(ind), speicher.GUIDINGLOG.pruefe(ind))
    mitteilungen.MITTEILUNGEN.starte()
    bildkontrolle.KONTROLLE.starte()
    kuehlung.RAMPE.starte()
    autofokus.MITSCHRIFT.starte(lambda af: aendere_stand({"af": af}))
    Dienst(("", PORT), Anfrage).serve_forever()

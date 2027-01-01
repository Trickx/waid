# SPDX-License-Identifier: GPL-3.0-only
"""Prüft die Seite gegen einen nachgebauten INDIGO-Server. Aufruf: python3 tests/test_waid.py [--demo]"""
import array, contextlib, io, json, os, re, shutil, socket, socketserver, struct, subprocess, sys, tempfile, threading, time, unittest, urllib.error, urllib.parse, urllib.request
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "waid"))
import helligkeit
import server
import telescopius as z
import zielliste
zielliste.KARTEN = []  # die Tests brauchen kein Internet

SEQ = ('var sequence = new Sequence("#SEQUENCE Waid Nacht");\nsequence.load_config("Aufnahmen");\n'
       'sequence.set_object_name("alt \\" x");\n//sequence.precise_goto(5, 1.5, 2);\nsequence.slew(1.5, 2);\n'
       'sequence.precise_goto(5, 1.5, 2);\nsequence.set_file_template("%o_Ü");\nsequence.start();\n')
ZWEI = 'var sequence = new Sequence("#SEQUENCE Waid Zwei");\nsequence.set_object_name("A");\nsequence.slew(1, -2.5);\nsequence.slew(3, 4);\nsequence.start();\n'

# Vorlage für die ganze Nacht mit abweichenden Platzhaltern in Warten und Anfahren
NACHT = ('var sequence = new Sequence("#SEQUENCE Waid Lang");\nsequence.set_object_name("ZIEL");\n'
         '//sequence.wait_until_target_altitude_above(30, 0, -90);\nsequence.wait_until_target_altitude_above(30, 0, -90);\n'
         'sequence.precise_goto(5, 0, 90);\nsequence.start_guiding();\nsequence.repeat(20, function() {\n'
         '\tsequence.break_if_target_altitude_below(25, 0, -90);\n\tsequence.capture_batch(10, 120);\n});\nsequence.start();\n')

def frisch():
    S, P = z.SCRIPTING, "Platesolver Agent"
    return {(S, "AGENT_SCRIPTING_ADD_SCRIPT"): ["Text", "Ok", {"NAME": "", "SCRIPT": ""}],
            (S, "AGENT_SCRIPTING_SCRIPT_0"): ["Text", "Ok", {"NAME": "#SEQUENCE Waid Nacht", "SCRIPT": SEQ}],
            (S, "AGENT_SCRIPTING_SCRIPT_1"): ["Text", "Ok", {"NAME": "#SEQUENCE Waid Zwei", "SCRIPT": ZWEI}],
            (S, "AGENT_SCRIPTING_SCRIPT_2"): ["Text", "Ok", {"NAME": "Kamera", "SCRIPT": "slew(1, 2);" + "ä" * 90000}],
            (P, z.ZIEL_EIGENSCHAFT): ["Number", "Ok", {"RA": 0, "DEC": 0}],
            (P, "AGENT_START_PROCESS"): ["Switch", "Ok", {"PRECISE_GOTO": False}],
            (P, "AGENT_PLATESOLVER_HINTS"): ["Number", "Ok", {"EPOCH": 2000}],
            (P, "AGENT_PLATESOLVER_WCS"): ["Number", "Ok", {"ANGLE": 200, "WIDTH": 2}]}

class Kamera:
    """Gekühlte Kamera: folgt dem Ziel, kommt aber nicht unter kalt und ohne Kühlung nur bis zur Außentemperatur."""
    I = "Imager Agent"
    da, ziel, ziele, kalt, aussen = False, 0, [], -30, 10
    @classmethod
    def stecke_an(k, grad, an, aussen=10, kalt=-30, fuehler=None):
        k.da, k.ziel, k.ziele, k.kalt, k.aussen = True, -10 if an else 0, [], kalt, aussen
        welt[k.I, "CCD_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": grad}]; welt[k.I, "CCD_COOLER"] = ["Switch", "Ok", {"ON": an, "OFF": not an}]
        welt[k.I, "CCD_COOLER_POWER"] = ["Number", "Ok", {"POWER": 0}]; welt[k.I, "AGENT_START_PROCESS"] = ["Switch", "Ok", {"EXPOSURE": False}]
        if fuehler is not None: welt[k.I, "FOCUSER_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": fuehler}]
    @classmethod
    def folge(k):
        try: t, an, p = welt[k.I, "CCD_TEMPERATURE"][2], welt[k.I, "CCD_COOLER"][2]["ON"], welt[k.I, "CCD_COOLER_POWER"][2]
        except KeyError: return
        soll = min(k.aussen, max(k.kalt, k.ziel)) if an else k.aussen
        t["TEMPERATURE"] += max(-2, min(2, soll - t["TEMPERATURE"])); p["POWER"] = 100 if an and k.ziel < k.kalt else 40 if an else 0

welt, geschrieben = frisch(), []
class Falsch(socketserver.StreamRequestHandler):
    leitungen = []
    def handle(self):
        self.leitungen.append(self)
        while True:
            try: zeile = self.rfile.readline()
            except OSError: return  # wie INDIGO: zu lange still, also getrennt
            if not zeile: return
            if isinstance(zeile, bytes): zeile = zeile.decode()
            zeile = re.sub(r"\\u([0-9a-f]{4})", r"u\1", zeile)  # so macht es INDIGO: \u00f6 wird nicht zu ö
            (art, v), = json.loads(zeile).items()
            if art == "getProperties":
                if v.get("name") == "CCD_TEMPERATURE" and Kamera.da: Kamera.folge()
                for (g, n), (t, s, i) in list(welt.items()):
                    if g == v["device"] and n == v.get("name", n): self.sende("def", g, n, t, s, i)
            else:
                k = (v["device"], v["name"]); geschrieben.append(k)
                if k[1] == "CCD_TEMPERATURE": Kamera.ziel = v["items"][0]["value"]; Kamera.ziele.append(Kamera.ziel)
                elif k[1] == "CCD_FRAME_TYPE": welt[k][2].update({n: n == v["items"][0]["name"] for n in welt[k][2]})  # nur einer ist an
                else: welt[k][2].update({i["name"]: i["value"] for i in v["items"]})
                self.sende("set", *k, *welt[k])
    def sende(self, art, g, n, t, s, i):
        self.wfile.write(json.dumps({f"{art}{t}Vector": {"device": g, "name": n, "state": s,
            "items": [{"name": a, "value": b, **({"target": Kamera.ziel} if n == "CCD_TEMPERATURE" else {})} for a, b in i.items()]}}, ensure_ascii=False).encode())
def rundruf(n, state=None, text=None, g="Imager Agent", **items):
    """INDIGO meldet eine Änderung an alle, wie im echten Betrieb ohne Anfrage."""
    k = (g, n); welt[k][2].update(items); welt[k][1] = state or welt[k][1]
    for l in list(Falsch.leitungen):
        try:
            if text: l.wfile.write(json.dumps({"message": text}).encode())
            l.sende("set", *k, *welt[k])
        except (OSError, ValueError): Falsch.leitungen.remove(l)
class Srv(socketserver.ThreadingTCPServer): daemon_threads = True; allow_reuse_address = True

ind = Srv(("127.0.0.1", 0), Falsch); threading.Thread(target=ind.serve_forever, daemon=True).start()
z.INDIGO = ind.server_address
PROTOKOLL = server.Anfrage.log_message
server.Anfrage.log_message = lambda *a: None
web = server.Dienst(("127.0.0.1", 8095 if "--demo" in sys.argv else 0), server.Anfrage); threading.Thread(target=web.serve_forever, daemon=True).start()
BASIS = f"http://127.0.0.1:{web.server_port}"
M31 = {"name": "M 31", "ra": "0.7123", "dec": "41.26875", "pa": "35"}

def ruf(pfad, daten=None, **kopf):
    if daten is not None: kopf.setdefault("Origin", BASIS); daten = urllib.parse.urlencode(daten).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, daten, kopf)) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

def kappe():
    """Trennt alle offenen Verbindungen. Eine kurze kann gerade schon von selbst zugegangen sein."""
    for l in list(Falsch.leitungen):
        try: l.connection.shutdown(socket.SHUT_RDWR)
        except OSError: pass


def m_werte(m): return {k for l in Falsch.leitungen for k in welt}

def ruf_json(pfad, d, **kopf):
    try:
        with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, json.dumps(d).encode(), {"Origin": BASIS, **kopf})) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

class Bleib(urllib.request.HTTPRedirectHandler):  # folgt keiner Umleitung
    def redirect_request(self, *a): return None

class T(unittest.TestCase):
    def setUp(self): welt.clear(); welt.update(frisch()); geschrieben.clear()
    def lage(self): return json.loads(ruf("/telescopius/lage?name=M+31")[1])
    def seite(self, **k): return ruf("/telescopius/ziel?" + urllib.parse.urlencode({**M31, **k}))
    def test_anzeigen_schreibt_nichts(self):
        c, t = self.seite(); self.assertEqual(c, 200); self.assertEqual(geschrieben, [])
        self.assertIn('id="zielfenster"', t); l = self.lage(); self.assertEqual((l["sperre"], l["datei"]), (None, "M_31"))
        self.assertIn(("Waid Nacht", 1), [(x["titel"], x["nr"]) for x in l["stellen"]]); self.assertIn((2, 2), [(x["nr"], x["anzahl"]) for x in l["stellen"]])
        self.assertNotIn("Kamera", [x["titel"] for x in l["stellen"]]); self.assertEqual(geschrieben, [])
        with self.assertRaises(urllib.error.HTTPError) as f: urllib.request.build_opener(Bleib).open(BASIS + "/telescopius/ziel?" + urllib.parse.urlencode({**M31, "name": "M 31 & <b>"}))
        self.assertEqual((f.exception.code, f.exception.headers["Location"]), (302, "/?telescopius=&name=M+31+%26+%3Cb%3E&ra=0.7123&dec=41.26875&pa=35.0"))
    def test_uebernehmen(self):
        c, t = ruf("/telescopius/uebernehmen", {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_0|1.5|2", "objekt": "1"}); self.assertEqual(c, 200, t)
        neu = welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0")][2]
        self.assertEqual(neu["SCRIPT"], SEQ.replace('\nsequence.slew(1.5, 2)', '\nsequence.slew(0.7123, 41.26875)')
            .replace('\nsequence.precise_goto(5, 1.5, 2)', '\nsequence.precise_goto(5, 0.7123, 41.26875)').replace('"alt \\" x"', '"M_31"'))
        self.assertEqual(neu["NAME"], "#SEQUENCE Waid Nacht")
        self.assertEqual(welt[("Platesolver Agent", z.ZIEL_EIGENSCHAFT)][2], {"RA": .7123, "DEC": 41.26875})
        self.assertEqual(set(geschrieben), {(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0"), ("Platesolver Agent", z.ZIEL_EIGENSCHAFT)})
        self.assertIn(SEQ, [open(os.path.join(z.SICHERUNG, f)).read() for f in os.listdir(z.SICHERUNG) if os.path.isfile(os.path.join(z.SICHERUNG, f))])  # andere Tests legen dort Ordner an
    def test_eins_von_zwei(self):
        ruf("/telescopius/uebernehmen", {**M31, "dec": "-5.5", "wahl": "AGENT_SCRIPTING_SCRIPT_1|1|-2.5", "objekt": "1"})
        self.assertEqual(welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_1")][2]["SCRIPT"], ZWEI.replace("1, -2.5", "0.7123, -5.5"))
    def test_lange_nacht(self):
        k, g = (z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_3"), ("Guider Agent", "AGENT_GUIDER_SETTINGS")
        d = {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_3|0|90", "objekt": "1"}
        fertig = (NACHT.replace("\nsequence.wait_until_target_altitude_above(30, 0, -90)", "\nsequence.wait_until_target_altitude_above(30, 0.7123, 41.26875)")
                  .replace("(25, 0, -90)", "(25, 0.7123, 41.26875)").replace("(5, 0, 90)", "(5, 0.7123, 41.26875)").replace('"ZIEL"', '"M_31"'))
        for extra, plan, dith in (({}, 1, None), ({"dithern": "1"}, 1, "1.5, 40, 0"), ({"dithern": "1"}, 3, "1.5, 40, 2")):
            welt.clear(); welt.update(frisch()); welt[k] = ["Text", "Ok", {"NAME": "#SEQUENCE Waid Lang", "SCRIPT": NACHT}]
            welt[g] = ["Number", "Ok", {"DITHERING_MAX_AMOUNT": 1.5, "DITHERING_SETTLE_TIME_LIMIT": 40}]
            self.stand(json.dumps({"plan": {"dither": plan}})); geschrieben.clear()
            l = self.lage(); x = next(x for x in l["stellen"] if x["titel"] == "Waid Lang"); self.assertEqual((l["dither"], x["dithern"], x["hoehe"]), (plan, True, True))
            c, t = ruf("/telescopius/uebernehmen", {**d, **extra}); self.assertEqual(c, 200, t)
            soll = fertig.replace("\nsequence.precise_goto", f"\nsequence.enable_dithering({dith});\nsequence.precise_goto") if dith else fertig
            self.assertEqual(welt[k][2]["SCRIPT"], soll); self.assertNotIn(g, geschrieben)
        self.assertFalse(any(x["dithern"] for x in self.lage()["stellen"]))  # steht jetzt drin, also kein zweites Mal
        # Nochmal mit anderem Ziel: alle Stellen wandern mit, das Dithering bleibt einmal.
        ruf("/telescopius/uebernehmen", {**d, "dec": "10", "wahl": "AGENT_SCRIPTING_SCRIPT_3|0.7123|41.26875", "dithern": "1"})
        self.assertEqual(welt[k][2]["SCRIPT"], soll.replace("41.26875", "10"))
        self.stand('{"plan": {"dither": 0}}'); welt[k][2]["SCRIPT"] = NACHT
        self.assertEqual(self.lage()["dither"], 0)
    def test_nur_solver(self):
        ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"}); self.assertEqual(geschrieben, [("Platesolver Agent", z.ZIEL_EIGENSCHAFT)])
    def test_sperren(self):
        for k, w in (((z.SCRIPTING, "SEQUENCE_STATE"), ["Number", "Busy", {}]), (("Platesolver Agent", "AGENT_START_PROCESS"), ["Switch", "Busy", {}]),
                     (("Platesolver Agent", "AGENT_PLATESOLVER_HINTS"), ["Number", "Ok", {"EPOCH": 0}])):
            welt.clear(); welt.update(frisch()); welt[k] = w
            self.assertTrue(self.lage()["sperre"]); self.assertEqual(ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[0], 400)
        self.assertEqual(geschrieben, [])
    def test_fremde_herkunft(self):
        d = {**M31, "wahl": "nur-solver"}
        self.assertEqual(ruf("/telescopius/uebernehmen", d, Origin="https://boese.example")[0], 403)
        self.assertEqual(ruf("/telescopius/uebernehmen", d, Origin="http://boese.example", Host="boese.example")[0], 403); self.assertEqual(geschrieben, [])
    def test_unsinn(self):
        for k in ({"ra": "{ra_hours}"}, {"ra": "25"}, {"dec": "nan"}, {"dec": ""}, {"pa": "x"}): self.assertEqual(self.seite(**k)[0], 400, k)
        self.assertNotIn("<b>", self.seite(name="<b>x</b>")[1])
        self.assertEqual(ruf("/telescopius/uebernehmen", {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_0|9|9"})[0], 400)
    def test_mount_verboten(self):
        with z.Indigo() as i:
            i.lade()
            for g, n in (("Mount Agent", "AGENT_START_PROCESS"), ("Platesolver Agent", "AGENT_START_PROCESS"), (z.SCRIPTING, "AGENT_SCRIPTING_EXECUTE_SCRIPT")):
                with self.assertRaises(z.Fehler): i.schreibe("Switch", g, n, {})
    def test_zahlen(self):
        self.assertEqual([z.dezimal(x) for x in (0.0000001, -0.0000001, 5, -5.389700, 1e-5)], ["0", "0", "5", "-5.3897", "0.00001"])
    def test_seiten(self):
        self.assertIn("/telescopius/ziel?name={name}", ruf("/ziel.js")[1])
        for pfad, soll in (("/session", "/"), ("/session?probe", "/?probe"), ("/telescopius", "/?telescopius="), ("/kalibrierung?probe", "/?kalibrierung=&probe=")):
            with self.assertRaises(urllib.error.HTTPError) as f: urllib.request.build_opener(Bleib).open(BASIS + pfad)
            self.assertEqual((f.exception.code, f.exception.headers["Location"]), (302, soll), pfad)
        c, t = ruf("/"); self.assertEqual(c, 200); self.assertIn("<title>Waid</title>", t); self.assertIn(f'data-host="" data-port="{z.INDIGO[1]}"', t)
        c, t = ruf("/pa?probe"); self.assertEqual(c, 200)  # alte Adresse, führt in die Session
        for i in ("polar", "palage", "pascheibe", "paaz", "paalt", "pawahl", "paverlauf"): self.assertEqual(t.count(f'id="{i}"'), 1, i)
        with self.assertRaises(urllib.error.HTTPError) as f: urllib.request.build_opener(Bleib).open(BASIS + "/pa?probe&tempo=8&fremd=1")
        self.assertEqual((f.exception.code, f.exception.headers["Location"]), (302, "/?schritt=polar&probe=&tempo=8")); f.exception.close()
        self.assertIn("/?schritt=polar", ruf("/menue.js")[1]); self.assertIn("RECALCULATE_PA_ERROR", ruf("/polar.js")[1])
        alt = z.INDIGO; z.INDIGO = ("astro.local", 7624)
        try: self.assertIn('data-host="astro.local"', ruf("/session")[1])
        finally: z.INDIGO = alt
        self.assertEqual(ruf("/../server.py")[0], 404); self.assertEqual(ruf("/pa", Host="boese.example")[0], 403); self.assertEqual(geschrieben, [])
    def stand(self, daten=None, **kopf):
        if daten is None: return json.loads(ruf("/session/stand")[1])
        kopf.setdefault("Origin", BASIS)
        try:
            with urllib.request.urlopen(urllib.request.Request(BASIS + "/session/stand", daten.encode(), kopf)) as r: return r.status
        except urllib.error.HTTPError as e: return e.code
    def test_session(self):
        for pfad, art in (("/session", "session.js"), ("/session.js", "pruefGeraete"), ("/probe.js", "class Probe")): self.assertIn(art, ruf(pfad)[1])
        self.assertEqual(self.stand('{"plan": null, "pa": {"fehler": 2}, "afzeit": 4, "testzeit": 0}'), 200)
        self.assertEqual(self.stand('{"afzeit": null, "testzeit": null, "haken": {"1": 5}}'), 200)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}})
        for d in ('{"x": 1}', '{"plan": 3}', '[1]', 'kaputt', '{"plan": {"name": "' + "x" * 70000 + '"}}'): self.assertEqual(self.stand(d), 400, d[:20])
        self.assertEqual(self.stand('{"pa": null}', Origin="https://boese.example"), 403)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}}); self.assertEqual(geschrieben, [])
    def test_bildwerte(self):
        def fits(muster, zeilen, bit=16):
            k = [("SIMPLE", "T"), ("BITPIX", bit), ("NAXIS", 2), ("NAXIS1", len(zeilen[0])), ("NAXIS2", len(zeilen)), ("BZERO", 32768)] + ([("BAYERPAT", f"'{muster}    '")] if muster else [])
            kopf = "".join(f"{a:<8}= {b:>20} / x".ljust(80) for a, b in k) + "END".ljust(80)
            return kopf.ljust(2880).encode() + b"".join(struct.pack(f">{len(r)}h", *[w - 32768 for w in r]) for r in zeilen)
        zeilen = [[10, 20] * 8, [30, 65535] * 8] * 8
        def farben(d): return {k["n"]: (k["min"], k["max"]) for k in helligkeit.statistik(d)["kanaele"]}
        self.assertEqual(farben(fits("RGGB", zeilen)), {"R": (10, 10), "G": (20, 30), "B": (65535, 65535)})
        self.assertEqual(farben(fits("GBRG", zeilen)), {"R": (30, 30), "G": (10, 65535), "B": (20, 20)})
        self.assertEqual(farben(fits("", zeilen)), {"": (10, 65535)})
        roh = b"RAW2" + struct.pack("<II", 16, 16) + b"".join(struct.pack("<16H", *r) for r in zeilen); self.assertEqual(farben(roh), {"": (10, 65535)})
        self.assertEqual(farben(roh + b"SIMPLE=T;BAYERPAT='GBRG';"), {"R": (30, 30), "G": (10, 65535), "B": (20, 20)})
        r = helligkeit.statistik(fits("RGGB", [[700, 800] * 8, [800, 900] * 8] * 8))
        self.assertEqual((r["breite"], r["hoehe"], r["bit"], r["kanaele"][0]["mittel"], r["kanaele"][2]["median"]), (16, 16, 16, 700, 900))
        self.assertEqual([k["satt"] for k in helligkeit.statistik(fits("RGGB", zeilen))["kanaele"]], [0, 0, 100])
        self.assertEqual(helligkeit.statistik(roh)["kanaele"][0]["satt"], 25)
        for d in (b"", b"SIMPLE", fits("RGGB", zeilen)[:-5], fits("", zeilen, -32)):
            with self.assertRaises(z.Fehler): helligkeit.statistik(d)
        self.assertEqual(ruf("/bildwerte?bild=/etc/passwd")[0], 400)
    def fahre(self, nr, richtung, an, **kopf):
        kopf.setdefault("Origin", BASIS)
        try:
            with urllib.request.urlopen(urllib.request.Request(BASIS + "/montierung/fahren", json.dumps({"nr": nr, "richtung": richtung, "an": an}).encode(), kopf)) as r: return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e: return e.code, None
    def warte(self, was, sek=3):
        ende = time.monotonic() + sek
        while time.monotonic() < ende:
            if was(): return True
            time.sleep(.02)
        return False
    def test_unlesbare_nachricht(self):
        """Ein ungültiger Messwert oder eine kaputte Nachricht hält nicht auf, was danach kommt."""
        t = server.telescopius; K = "Imager Agent"
        def n(art, name, state, wert, g=K): return '{"%sNumberVector": { "device": "%s", "name": "%s", "state": "%s", "items": [ { "name": "X", "value": %s } ] } }' % (art, g, name, state, wert)
        skript = "x = { \\\"defNumberVector\\\": nan };" * 40  # sieht nur so aus, steht aber in einem Text
        text = (n("def", "A", "Busy", "1") + n("def", "B", "Ok", "nan") + n("def", "C", "Ok", "-inf") + '{"defTextVector": {"device": "S", "name": "T", "state": "Ok", "items": [{"name": "X", "value": "' + skript + '"}]}}'
                + '{"defNumberVector": {"device": "S", "name": "KAPUTT", "items": [{"name": 5 5}]}}' + n("set", "A", "Alert", "2") + '{"defNumberVector": {"device": "ende"').encode()
        for stueck in (len(text), 1, 7, 100):
            t.GEMELDET.clear(); ind = t.Indigo.__new__(t.Indigo); ind.puffer, ind.werte, ind.meldungen, ind.rest, ind.bei = "", {}, [], b"", None; aus = io.StringIO()
            with contextlib.redirect_stderr(aus):
                for i in range(0, len(text), stueck): ind._nimm(text[i:i + stueck])
            w = ind.werte; self.assertEqual((w[K, "A"]["state"], w[K, "A"]["items"]["X"]), ("Alert", 2), stueck); self.assertEqual((w[K, "B"]["items"]["X"], w[K, "C"]["items"]["X"]), (None, None))
            self.assertEqual(w["S", "T"]["items"]["X"], skript.replace("\\", "")); self.assertNotIn(("S", "KAPUTT"), w); self.assertEqual(ind.puffer, '{"defNumberVector": {"device": "ende"')
            self.assertEqual(sorted(z_.split()[1] for z_ in aus.getvalue().splitlines()), ["Imager", "Imager", "S.KAPUTT"])
    def test_auslieferung(self):
        """Dateien kommen gepackt, und ein zweites Mal nur, wenn sie sich geändert haben."""
        import gzip
        def hol(pfad, **kopf):
            try:
                with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, headers={k.replace("_", "-"): v for k, v in kopf.items()})) as r: return r.status, r.read(), r.headers
            except urllib.error.HTTPError as e:
                with e: return e.code, e.read(), e.headers
        with open(os.path.join(server.ORDNER, "session.js"), "rb") as f: roh = f.read()
        c, d, k = hol("/session.js"); self.assertEqual((c, d, k["Content-Encoding"], k["Cache-Control"]), (200, roh, None, "no-cache"))
        c, d, k = hol("/session.js", Accept_Encoding="gzip, deflate"); self.assertEqual((gzip.decompress(d), k["Content-Encoding"], k["Vary"]), (roh, "gzip", "Accept-Encoding")); self.assertLess(len(d), len(roh) / 2)
        self.assertEqual(hol("/session.js", Accept_Encoding="gzip;q=0, br")[1], roh); self.assertEqual(gzip.decompress(hol("/", Accept_Encoding="gzip")[1]), hol("/")[1])
        c, d, n = hol("/session.js", If_None_Match='"alt", ' + k["ETag"]); self.assertEqual((c, d, n["ETag"], n["X-Waid"]), (304, b"", k["ETag"], k["X-Waid"])); self.assertEqual(hol("/session.js", If_None_Match='W/"alt"')[0], 200)
        c, d, k = hol("/logo-180.png", Accept_Encoding="gzip"); self.assertEqual((k["Content-Encoding"], d[:4]), (None, b"\x89PNG")); self.assertEqual(hol("/logo-180.png", If_None_Match=k["ETag"])[0], 304)
        alt = server.ORDNER; server.ORDNER = tempfile.mkdtemp(); server.FERTIG.clear()
        try:
            for inhalt in ("a", "bb"):  # eine neue Fassung kommt sofort
                with open(server.ORDNER + "/rampe.js", "w") as f: f.write(inhalt)
                c, d, k = hol("/rampe.js", If_None_Match=k["ETag"]); self.assertEqual((c, d), (200, inhalt.encode()))
        finally: server.ORDNER = alt; server.FERTIG.clear()
    def test_bildwerte_eigener_prozess(self):
        """Die Statistik rechnet nicht im Dienst, und dasselbe Bild nur einmal."""
        import http.server
        roh = [b"RAW2" + struct.pack("<II", 4, 4) + struct.pack("<16H", *([w] * 16)) for w in (7, 9)]; bild = [roh[0]]
        class Blob(http.server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200); self.send_header("Content-Length", str(len(bild[0]))); self.end_headers(); self.wfile.write(bild[0])
            def log_message(self, *a): pass
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Blob); threading.Thread(target=srv.serve_forever, daemon=True).start(); rufe, lauf = [], helligkeit.subprocess.run
        def run(a, **k):
            k["env"] = {**os.environ, "INDIGO_HOST": "127.0.0.1", "INDIGO_PORT": str(srv.server_address[1])}; e = lauf(a, **k); rufe.append(json.loads(e.stdout)); return e
        helligkeit.subprocess.run = run
        try:
            for i, soll in ((0, 7), (0, 7), (1, 9)):
                bild[0] = roh[i]; c, t = ruf("/bildwerte?bild=/blob/0x1.raw"); self.assertEqual((c, json.loads(t)["kanaele"][0]["median"]), (200, soll))
            self.assertEqual(["werte" in r for r in rufe], [True, False, True])
            bild[0] = b"kaputt"; c, t = ruf("/bildwerte?bild=/blob/0x1.raw"); self.assertEqual(c, 400); self.assertIn("Bildformat", json.loads(t)["fehler"])
        finally: helligkeit.subprocess.run = lauf; srv.shutdown(); srv.server_close()
    def test_plan_bleibt_ganz(self):
        """Während ein Ziel in den Plan kommt, geht nicht verloren, was ein anderes Gerät speichert."""
        self.stand(json.dumps({"plan": {"anzahl": 5}})); echt, dabei, fremd = server.lies_stand, [], []
        def lies():
            s = echt()
            if not dabei:
                dabei.append(1); f = threading.Thread(target=server.aendere_stand, args=({"plan": {"anzahl": 9, "ra": 1, "dec": 2}},)); fremd.append(f); f.start(); f.join(.3)
            return s
        server.lies_stand = lies
        try: server.plane_ziel({"name": "M 31", "ra": .7, "dec": 41.0})
        finally: server.lies_stand = echt
        fremd[0].join(); self.assertEqual(server.lies_stand()["plan"]["anzahl"], 9); self.stand('{"plan": null}')
    def test_entfernen(self):
        """Was install.sh ablegt, nimmt „--remove“ auch wieder weg."""
        import fnmatch
        ordner = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        with open(ordner + "/install.sh") as f: t = f.read()
        weg = [m.replace('"', "") for m in re.findall(r'"\$ziel(/[^\s]*|"/[^\s]*)', t[:t.index("# Vor der ersten")])]
        muster = re.findall(r'"\$hier"/waid/(\S+)', t); self.assertGreater(len(muster), 7)
        for n in os.listdir(ordner + "/waid"):
            if any(fnmatch.fnmatch(n, m) for m in muster): self.assertTrue(any(fnmatch.fnmatch("/" + n, m) for m in weg), n)
    def test_gleicher_wert(self):
        """INDIGO meldet nur Änderungen. Steht das Ziel schon so da, ist Schweigen eine Zusage, sonst ein Fehler."""
        t = server.telescopius; ind = t.Indigo.__new__(t.Indigo); f = (t.SOLVER[0], t.ZIEL_EIGENSCHAFT)
        ind.werte = {f: {"state": "Ok", "items": {"RA": 1.5, "DEC": 41.0}}}; ind.meldungen = []; ind._sende = ind._lies = lambda *a, **k: None
        self.assertEqual(ind.schreibe("Number", *f, {"RA": 1.5, "DEC": 41.0})["DEC"], 41.0)
        with self.assertRaises(t.Fehler): ind.schreibe("Number", *f, {"RA": 1.5, "DEC": 42.0})
        ind.werte[f]["state"] = "Alert"
        with self.assertRaises(t.Fehler): ind.schreibe("Number", *f, {"RA": 1.5, "DEC": 41.0})

    def test_fahren(self):
        dec, ra = ("Mount Agent", "MOUNT_MOTION_DEC"), ("Mount Agent", "MOUNT_MOTION_RA")
        Falsch.timeout, server.fahren.LEBENSZEICHEN = .6, .2
        self.assertEqual(self.fahre(1, "N", True)[0], 200)  # ohne Montierung: Fehler bei der nächsten Meldung
        self.assertTrue(self.warte(lambda: 1 in server.fahren.FAHRT.fehler, 5)); self.assertEqual(self.fahre(1, "N", True)[0], 409)
        welt[dec], welt[ra] = ["Switch", "Ok", {"NORTH": False, "SOUTH": False}], ["Switch", "Ok", {"WEST": False, "EAST": False}]
        try:
            self.assertEqual(self.fahre(2, "N", True), (200, {"faehrt": True})); self.assertTrue(self.warte(lambda: welt[dec][2]["NORTH"]))
            for _ in range(6): time.sleep(.25); self.assertEqual(self.fahre(2, "N", True)[1], {"faehrt": True})
            self.assertTrue(welt[dec][2]["NORTH"]); self.assertEqual(self.fahre(3, "W", True)[0], 409)  # nur einer zugleich
            self.fahre(2, "N", False); self.assertTrue(self.warte(lambda: not welt[dec][2]["NORTH"], .5)); self.assertEqual(self.fahre(2, "N", True)[1], {"faehrt": False})
            self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None))
            self.fahre(4, "O", True); self.assertTrue(self.warte(lambda: welt[ra][2]["EAST"]))  # der Browser verstummt
            t = time.monotonic(); self.assertTrue(self.warte(lambda: not welt[ra][2]["EAST"])); self.assertLess(time.monotonic() - t, 1.5)
            self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None))
            self.fahre(8, "N", True); self.assertTrue(self.warte(lambda: welt[dec][2]["NORTH"])); self.fahre(8, "N", False)  # gleich die nächste Taste
            self.assertEqual(self.fahre(9, "W", True), (200, {"faehrt": True})); self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None or server.fahren.FAHRT.nr == 9))
            self.assertEqual(self.fahre(9, "W", True)[0], 200); self.assertTrue(self.warte(lambda: welt[ra][2]["WEST"])); self.assertFalse(welt[dec][2]["NORTH"])
            self.fahre(9, "W", False); self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None))
            self.fahre(5, "S", False); self.assertEqual(self.fahre(5, "S", True)[1], {"faehrt": False})  # Loslassen kam zuerst
            self.assertEqual(self.fahre(6, "X", True)[0], 400); self.assertEqual(self.fahre(7, "N", True, Origin="https://boese.example")[0], 403)
            self.assertEqual(welt[dec][2], {"NORTH": False, "SOUTH": False}); self.assertEqual({k for k in geschrieben}, {dec, ra})
        finally: del welt[dec], welt[ra]; geschrieben.clear(); Falsch.timeout = None
    @contextlib.contextmanager
    def schnell(self, **k):
        """Zeitraffer: 0,1 s statt 20 s je Grad. Die Rampe selbst spielt hier INDIGO, Waid sieht nur zu."""
        neu = {"TAKT": .1, "STABIL": .4, "NACHLAUF": .4, "PAUSE": .4, "GEDULD": .9, "AUSFALL": 1.2, "ANTWORT": .3, "MESSEN": .05, "LANG": .1, "RUHE": .02, "FRAGEN": .03, "NEU": .1}
        K = server.kuehlung; alt = {n: getattr(K, n) for n in neu}
        for n, v in {**neu, **k}.items(): setattr(K, n, v)
        K.RAMPE = K.Rampe(); K.RAMPE.starte()
        try: yield K
        finally:
            K.RAMPE.aus.set(); time.sleep(.15); Kamera.da = False
            for n, v in alt.items(): setattr(K, n, v)
            if os.path.exists(K._merkdatei()): os.remove(K._merkdatei())
    def sag(self, text): rundruf("CCD_COOLER", text=text)
    def ziele(self, *l, pause=.1):
        for x in l: Kamera.ziel = x; rundruf("CCD_TEMPERATURE"); time.sleep(pause)
    def bereit(self, K, grad, an, **k): Kamera.stecke_an(grad, an, **k); self.assertTrue(self.warte(lambda: K.RAMPE.ist is not None and (not an or K.RAMPE.soll is not None))); time.sleep(.1)
    def kstand(self): c, t = ruf("/kuehlung"); self.assertEqual(c, 200); return json.loads(t)
    def fertig(self, K, sek=6): self.assertTrue(self.warte(lambda: K.RAMPE.art and not K.RAMPE.laeuft, sek), K.RAMPE.stand()); return self.kstand()
    def test_kuehlen(self):
        with self.schnell() as K:
            self.assertEqual((self.kstand()["laeuft"], self.kstand()["art"]), (False, None))  # ohne Kamera
            self.bereit(K, 5, False); self.sag("Waid: kuehlen auf -5 Grad"); Kamera.ziel = 5; rundruf("CCD_COOLER", ON=True, OFF=False)
            self.assertTrue(self.warte(lambda: K.RAMPE.laeuft)); self.ziele(5, 4, 3); s = self.kstand()
            self.assertEqual((s["art"], s["ziel"], s["eigen"], s["phase"]), ("kuehlen", -5, True, "kuehlen")); self.assertEqual(s["vorschau"][-1][1], -5); self.assertAlmostEqual(s["dauer"], s["t"] + .8 + .4, delta=.4); self.assertTrue(os.path.exists(K._merkdatei()))
            self.ziele(*range(2, -6, -1)); s = self.fertig(K); self.assertEqual((s["phase"], s["ist"], s["vorschau"], s["text"]), ("fertig", -5, [], "Der Sensor steht stabil bei −5 °C."), s)
            m = s["messung"]; self.assertGreater(len(m), 5); self.assertGreaterEqual(m[0][0], m[-1][0]); self.assertLess(len(m), len(s["verlauf"])); self.assertEqual(m[-1][1:3], [-5, -5]); self.assertGreater(len(s["verlauf"]), 10); self.assertIn(40, [p[3] for p in s["verlauf"]]); self.assertFalse(os.path.exists(K._merkdatei())); self.assertEqual(geschrieben, [])  # Waid regelt nichts
            self.assertIn(ruf_json("/kuehlung", {"art": "kuehlen", "ziel": -10})[0], (400, 404))
    def test_kuehlen_erkannt(self):
        with self.schnell() as K:  # niemand sagt etwas, das Ziel wandert nur
            self.bereit(K, 10, True); self.ziele(-10); time.sleep(.1); self.assertFalse(K.RAMPE.laeuft)  # ein Sprung ist keine Rampe
            Kamera.ziel = 5; self.ziele(5, 4.2, 3.4, 2.6); s = self.kstand(); self.assertEqual((s["laeuft"], s["art"], s["ziel"], s["eigen"]), (True, "kuehlen", None, False), s); self.assertGreater(len(s["verlauf"]), 3)
            s = self.fertig(K); self.assertEqual((s["phase"], s["ziel"]), ("fertig", 2.6), s)
        with self.schnell() as K:  # das Kameraskript nennt das Ziel
            self.bereit(K, 10, True); self.ziele(10); self.sag("Kamera nach 'Aufnahmen': Kuehlung -10 in 10 Minuten, Fensterheizung 2, Luefter 1"); self.ziele(9.5, 9, 8.5); s = self.kstand()
            self.assertEqual((s["laeuft"], s["ziel"], s["eigen"]), (True, -10, False), s); self.assertAlmostEqual(s["vorschau"][1][1], 8.0); self.assertEqual(s["vorschau"][-1][1], -10)
            self.sag("Kamera nach 'Planeten': Kuehlung aus, Fensterheizung 0"); s = self.fertig(K); self.assertEqual(s["phase"], "angehalten"); self.assertIn("Konfiguration", s["text"])
    def test_kuehlen_zu_kalt(self):
        with self.schnell() as K:
            self.bereit(K, 0, True, kalt=-3); self.sag("Waid: kuehlen auf -10 Grad"); self.ziele(0, -1, -2, -3, -4); self.assertTrue(self.warte(lambda: K.RAMPE.phase == "wartet")); s = self.fertig(K)
            self.assertEqual(s["phase"], "fehler"); self.assertIn("zu kalt", s["text"]); self.assertIn("100 %", s["text"])
    def test_aufwaermen(self):
        with self.schnell() as K:
            self.bereit(K, -3, True); self.sag("Waid: waermen auf 10 Grad"); self.ziele(-3, 0, 3, 6, 9, 10); self.assertEqual(self.kstand()["art"], "waermen")
            rundruf("CCD_COOLER", ON=False, OFF=True); self.assertTrue(self.warte(lambda: K.RAMPE.phase == "nachlauf")); s = self.fertig(K); self.assertEqual((s["phase"], s["text"]), ("fertig", "Die Kamera kann vom Strom."), s)
            self.assertGreater(len([p for p in s["verlauf"] if p[1] is None]), 2)
        with self.schnell() as K:  # die Nachtsequenz sagt nichts, in Schritten von 3 Grad
            self.bereit(K, -9, True); self.ziele(-6, -3, 0); self.assertEqual((self.kstand()["art"], self.kstand()["laeuft"]), ("waermen", True))
            welt.pop((Kamera.I, "CCD_COOLER")); rundruf_weg = [l.wfile.write(json.dumps({"deleteProperty": {"device": Kamera.I, "name": "CCD_COOLER"}}).encode()) for l in Falsch.leitungen if not l.wfile.closed]
            s = self.fertig(K); self.assertEqual(s["phase"], "fehler"); self.assertIn("antwortet nicht", s["text"])
    def test_kuehlung_stoerungen(self):
        def los(): K.RAMPE.art = None; self.bereit(K, 5, True); self.sag("Waid: kuehlen auf -10 Grad"); self.ziele(5, 4, 3, 2); self.assertTrue(K.RAMPE.laeuft)
        with self.schnell() as K:
            los(); self.ziele(-25); self.assertIn("auf −25 °C gestellt", self.fertig(K)["text"])
            los(); rundruf("CCD_COOLER", ON=False, OFF=True); s = self.fertig(K); self.assertEqual(s["phase"], "fehler"); self.assertIn("beim Abkühlen ausgeschaltet", s["text"])
            los(); self.sag("Waid: Rampe angehalten"); s = self.fertig(K); self.assertEqual(s["phase"], "angehalten"); self.assertIn("Angehalten", s["text"])
            los(); self.sag("Waid: waermen auf 10 Grad"); time.sleep(.1); s = self.kstand(); self.assertEqual((s["laeuft"], s["art"]), (True, "waermen"))  # die neue Rampe löst die alte ab
            los(); kappe(); self.ziele(1, 0, -1, -2); self.assertTrue(K.RAMPE.laeuft); self.assertEqual(self.kstand()["ziel"], -10)  # Verbindung bricht ab, Waid verbindet neu
            K.RAMPE.aus.set(); time.sleep(.15); K.RAMPE = K.Rampe(); K.RAMPE.starte(); self.assertTrue(self.warte(lambda: K.RAMPE.laeuft)); s = self.kstand(); self.assertEqual((s["art"], s["ziel"], s["eigen"]), ("kuehlen", -10, True))  # Waid startet mitten in der Rampe neu
    @contextlib.contextmanager
    def fokus(self):
        A, I = server.autofokus, "Imager Agent"; alt = A.FRAGEN, A.PAUSE, A.STARTFRIST; A.FRAGEN, A.PAUSE, A.STARTFRIST = .1, .1, .6
        welt[I, "AGENT_START_PROCESS"] = ["Switch", "Ok", {"FOCUSING": False, "EXPOSURE": False}]; welt[I, "AGENT_IMAGER_STATS"] = ["Number", "Ok", {"FRAME": 0, "HFD": 0, "FOCUS_POSITION": 0, "RMS_CONTRAST": 0}]
        welt[I, "AGENT_IMAGER_BATCH"] = ["Number", "Ok", {"COUNT": 20, "EXPOSURE": 300}]; welt[I, "FOCUSER_POSITION"] = ["Number", "Ok", {"POSITION": 1000}]; welt[I, "FOCUSER_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": 4.5}]
        A.MITSCHRIFT = m = A.Mitschrift(); m.starte(lambda af: server.aendere_stand({"af": af})); server.aendere_stand({"af": None})
        try: self.assertTrue(self.warte(lambda: m.verbunden and (I, "FOCUSER_TEMPERATURE") in m_werte(m))); yield m
        finally: m.aus.set(); time.sleep(.3); A.FRAGEN, A.PAUSE, A.STARTFRIST = alt; server.aendere_stand({"af": None})
    def messe(self, *punkte, ab=1):
        for f, (pos, hfd) in enumerate(punkte, ab):
            rundruf("FOCUSER_POSITION", POSITION=pos); rundruf("AGENT_IMAGER_STATS", FRAME=f, HFD=hfd, **({"FOCUS_POSITION": pos} if hfd else {})); time.sleep(.03)
    def test_autofokus_mitschreiben(self):
        kurve = [[900, 5.0], [950, 3.0], [1000, 2.1], [1050, 3.2]]
        with self.fokus() as m:
            self.assertEqual(ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3})[0], 200); rundruf("AGENT_IMAGER_BATCH", COUNT=1, EXPOSURE=3)
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5.0), (925, 0), (950, 3.4), (950, 3.0), (950, 3.3), (1000, 2.1), (1050, 3.2))
            self.assertTrue(self.warte(lambda: len(m.proben) == 5)); d = json.loads(ruf("/autofokus")[1]); self.assertTrue(d["laeuft"]); self.assertEqual(d["proben"], [[900, 5], [925, None], [950, 3], [1000, 2.1], [1050, 3.2]])
            self.assertEqual(welt["Imager Agent", "AGENT_IMAGER_BATCH"][2]["COUNT"], 1)  # erst nach dem Lauf zurück
            rundruf("AGENT_IMAGER_STATS", text="U-Curve found best focus at position 1003.250"); rundruf("FOCUSER_POSITION", POSITION=1003); rundruf("AGENT_START_PROCESS", "Ok", FOCUSING=False)
            self.assertTrue(self.warte(lambda: self.stand().get("af"))); af = self.stand()["af"]; self.assertEqual((af["kurve"], af["ziel"], af["pos"], af["temp"]), (kurve, 1003.25, 1003, 4.5)); self.assertLess(abs(af["zeit"] / 1000 - time.time()), 5)
            self.assertTrue(self.warte(lambda: welt["Imager Agent", "AGENT_IMAGER_BATCH"][2] == {"COUNT": 20, "EXPOSURE": 300})); self.assertEqual({k for k in geschrieben}, {("Imager Agent", "AGENT_IMAGER_BATCH")})
            zeit = af["zeit"]; rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 6)); rundruf("AGENT_START_PROCESS", "Alert", FOCUSING=False)  # gescheitert
            self.assertTrue(self.warte(lambda: not m.laeuft and m.proben == [(900, 6)])); self.assertEqual(self.stand()["af"]["zeit"], zeit)
            rundruf("AGENT_START_PROCESS", "Busy", EXPOSURE=True); time.sleep(.1); self.assertFalse(m.laeuft); rundruf("AGENT_START_PROCESS", "Ok", EXPOSURE=False)
    def test_autofokus_serie_zurueck(self):
        B = ("Imager Agent", "AGENT_IMAGER_BATCH")
        with self.fokus() as m:
            ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3}); rundruf(B[1], COUNT=1, EXPOSURE=3)  # der Autofokus startet nie
            ruf_json("/autofokus", {"COUNT": 1, "EXPOSURE": 3, "FOKUS": 3}); self.assertEqual(m.zurueck["COUNT"], 20)  # zweiter Versuch vergisst die alte Serie nicht
            self.assertTrue(self.warte(lambda: welt[B][2] == {"COUNT": 20, "EXPOSURE": 300})); self.assertTrue(self.warte(lambda: not os.path.exists(server.autofokus._merkdatei())))
            geschrieben.clear(); ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3}); rundruf(B[1], COUNT=7, EXPOSURE=60)  # inzwischen anders eingestellt
            self.assertTrue(self.warte(lambda: m.zurueck is None)); self.assertEqual((welt[B][2]["COUNT"], geschrieben), (7, []))
            for d in ({}, {"COUNT": "x", "EXPOSURE": 1, "FOKUS": 1}, {"COUNT": 1, "EXPOSURE": 1, "FOKUS": -1}, {"COUNT": True, "EXPOSURE": 1, "FOKUS": 1}): self.assertEqual(ruf_json("/autofokus", d)[0], 400, d)
            self.assertEqual(ruf_json("/autofokus", {"COUNT": 1, "EXPOSURE": 1, "FOKUS": 1}, Origin="https://boese.example")[0], 403)
    def test_autofokus_verbindung(self):
        with self.fokus() as m:
            reisse = kappe
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5), (950, 3)); self.assertTrue(self.warte(lambda: len(m.proben) == 2)); reisse()
            self.assertTrue(self.warte(lambda: not m.verbunden)); self.assertTrue(self.warte(lambda: m.verbunden)); self.messe((1000, 2), ab=3); self.assertTrue(self.warte(lambda: len(m.proben) == 3))
            rundruf("AGENT_START_PROCESS", "Ok", FOCUSING=False); self.assertTrue(self.warte(lambda: self.stand().get("af"))); server.aendere_stand({"af": None})  # lief weiter: zählt
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5)); self.assertTrue(self.warte(lambda: m.laeuft)); welt["Imager Agent", "AGENT_START_PROCESS"][1:] = ["Ok", {"FOCUSING": False}]; reisse()
            self.assertTrue(self.warte(lambda: not m.laeuft)); time.sleep(.1); self.assertNotIn("af", self.stand())  # endete ungesehen: zählt nicht
    def test_viele_zugleich(self):
        s = [socket.create_connection(("127.0.0.1", web.server_port), 5) for _ in range(40)]
        for x in s: x.sendall(b"GET /fokus.js HTTP/1.0\r\nHost: localhost\r\n\r\n")
        for x in s: self.assertIn(b"200", x.recv(20)); x.close()
    def test_rechner(self):
        with tempfile.TemporaryDirectory() as w:
            def lege(pfad, text): os.makedirs(os.path.dirname(w + pfad), exist_ok=True); open(w + pfad, "w").write(text)
            def hole(): return json.loads(ruf("/rechner")[1])
            alt = server.wlan.zustand; server.wlan.zustand = dict; server.WURZEL = w
            try:
                self.assertEqual(hole(), {})
                lege("/proc/stat", "cpu  10 1 5 80 4 0 2 0 7 0\ncpu0 1\n"); self.assertEqual(hole(), {"frei": 84, "gesamt": 102})
                lege("/proc/meminfo", "MemTotal:       12084224 kB\nMemAvailable:    9928756 kB\nHugePages_Total:       0\n")
                for n, (art, t) in enumerate((("iwlwifi_1", "56000"), ("acpitz", "48000"), ("x86_pkg_temp", "51000"), ("kaputt", "x"))):
                    lege(f"/sys/class/thermal/thermal_zone{n}/type", art + "\n"); lege(f"/sys/class/thermal/thermal_zone{n}/temp", t + "\n")
                self.assertEqual(hole(), {"frei": 84, "gesamt": 102, "ram": 9696, "ram_gesamt": 11801, "grad": 51.0})
                server.wlan.zustand = lambda: {"wlan": -58, "ap": 2}; self.assertEqual((hole()["wlan"], hole()["ap"]), (-58, 2))
            finally: server.WURZEL = ""; server.wlan.zustand = alt
    def test_wlan(self):
        """Ein nachgebauter Kernel antwortet wie nl80211, auf mehrere Pakete verteilt."""
        W = server.wlan; A = W.attribut; zahl = lambda n: struct.pack("=I", n); netz = {}
        def info(dbm, frei=True, mittel=None): return A(W.STA_INFO, A(W.SIGNAL, struct.pack("=b", dbm)) + (A(W.SIGNAL_MITTEL, struct.pack("=b", mittel)) if mittel else b"") + A(W.FLAGS, struct.pack("=II", 2, 2 if frei else 0)))
        class Kern:
            def __enter__(self): return self
            def __exit__(self, *a): pass
            def send(self, d):
                n, art, flags = struct.unpack_from("=IHH", d); befehl, attr = d[16], W.attribute(d[20:]); assert n == len(d)
                nachricht = lambda x, m=2: struct.pack("=IHHIIBBH", 20 + len(x), art, m, 1, 0, befehl, 1, 0) + x
                if art == W.GENL_CTRL: assert attr[2] == b"nl80211\0"; self.aus = [nachricht(A(2, b"nl80211\0") + A(1, struct.pack("=H", 28)), 0)]; return
                assert art == 28 and flags == W.DUMP
                if befehl == W.GET_INTERFACE: x = [A(W.IFINDEX, zahl(i)) + A(4, b"wlan\0") + A(W.IFTYPE, zahl(a)) for i, (a, _) in netz.items()]
                else: x = [A(W.IFINDEX, attr[W.IFINDEX]) + A(6, bytes(6)) + g for g in netz[struct.unpack("=I", attr[W.IFINDEX])[0]][1]]
                self.aus = [b"".join(map(nachricht, x[:2]))] * bool(x) + [nachricht(g) for g in x[2:]] + [struct.pack("=IHHIIi", 20, 3, 2, 1, 0, 0)]
            def recv(self, n): return self.aus.pop(0)
        alt = W.oeffne; W.oeffne = Kern
        try:
            self.assertEqual(W.zustand(), {})
            netz.update({3: (W.STATION, [info(-70, mittel=-58)]), 4: (W.AP, [info(-40), info(-50, False), info(-60)]), 5: (10, [])}); self.assertEqual(W.zustand(), {"wlan": -58, "ap": 2})
            netz[3] = (W.STATION, []); netz[4] = (W.AP, []); self.assertEqual(W.zustand(), {"wlan": None, "ap": 0})
            del netz[4]; netz[3] = (W.STATION, [info(-71)]); self.assertEqual(W.zustand(), {"wlan": -71, "ap": None})
            def weg(): raise OSError("kein Netlink")
            W.oeffne = weg; self.assertEqual(W.zustand(), {})
        finally: W.oeffne = alt
    def test_aufnahme(self):
        t = ruf("/session")[1]; self.assertIn("/aufnahme.js", t); self.assertIn('id="aufnahme"', t); self.assertIn('id="status"', t)
        for pfad, art in (("/aufnahme.js", "CCD_PREVIEW"), ("/mount3d.js", "./three-0.160.0.js"), ("/OrbitControls.js", "./three-0.160.0.js"), ("/three-0.160.0.js", "MIT"), ("/nacht.js", "nachtsicht"), ("/menue.js", "Burgermenü")):
            c, t = ruf(pfad); self.assertEqual(c, 200, pfad); self.assertIn(art, t, pfad); self.assertNotIn("//cdn", t, pfad)
        for pfad in ("/", "/session", "/kalibrierung", "/telescopius"): t = ruf(pfad)[1]; self.assertIn("/nacht.js", t, pfad); self.assertIn("/menue.js", t, pfad)
        ordner = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "waid")
        for f in os.listdir(ordner):  # jede Datei, die der Browser braucht, hat eine Adresse
            if f.endswith((".js", ".css", ".svg")): self.assertEqual(ruf("/" + f)[0], 200, f)
        with urllib.request.urlopen(BASIS + "/logo-180.png") as r: self.assertEqual((r.headers["Content-Type"], r.read(4)), ("image/png", b"\x89PNG"))
    def test_telescopius_fuellt_plan(self):
        self.stand('{"plan": {"anzahl": 30, "zeit": 180, "gain": 100}}')
        self.assertIn("Plan der Session", ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[1])
        p = self.stand()["plan"]; self.assertEqual((p["name"], p["ra"], p["dec"], p["pa"], p["anzahl"], p["zeit"], p["gain"], p["weg"]), ("M 31", .7123, 41.26875, 35, 30, 180, 100, "serie"))
        self.stand(json.dumps({"plan": {**p, "mag": 3.4, "ziel": "a"}})); ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"}); self.assertEqual(self.stand()["plan"]["mag"], 3.4)
        ruf("/telescopius/uebernehmen", {**M31, "ra": "5", "wahl": "nur-solver"}); self.assertEqual([self.stand()["plan"][k] for k in ("mag", "ziel")], [None, None]); ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})  # Angaben des alten Ziels
        ruf("/telescopius/uebernehmen", {**M31, "ra": "99", "wahl": "nur-solver"}); self.assertEqual(self.stand()["plan"]["ra"], .7123)
    def test_namen_nur_einmal(self):
        """Alle Skripte der Session teilen sich einen Namensraum: Ein doppelter Funktionsname überschreibt den ersten ohne Meldung."""
        namen = {}
        for datei in re.findall(r'<script src="/([\w.-]+\.js)"', ruf("/session")[1]):
            innen = False
            for z in ruf("/" + datei)[1].splitlines():
                if re.match(r"const \w+=\((?:async )?\(\)=>\{", z): innen = "})();" not in z
                elif innen and z.startswith("})();"): innen = False
                m = None if innen else re.match(r"(?:async )?function (\w+)", z)
                if m: namen.setdefault(m[1], []).append(datei)
        self.assertGreater(len(namen), 50); self.assertEqual({n: d for n, d in namen.items() if len(d) > 1}, {})

    def test_planung_neu(self):
        t = ruf("/")[1]; plan = t[t.index('<form id="plan"'):t.index("</form>")]
        for n in ("temp", "gain", "offset"): self.assertNotIn(f'name="{n}"', plan)  # stehen bei der Kamera unter „Geräte“
        self.assertIn("kein Rad", ruf("/session.js")[1]); self.assertIn("belichtbar", ruf("/ablauf.js")[1]); self.assertNotIn("Nacht übrig", ruf("/ablauf.js")[1]); self.assertIn('id="planablauf"', plan)
        for x in ("function nachtText", "function zeigerFeld", "function azimut", "function ortText", "${ortText()}"): self.assertIn(x, ruf("/ablauf.js")[1])
        self.assertNotIn("konfig", plan); self.assertIn('id="konfig"', t[t.index('<div id="geraete"'):]); self.assertIn('id="konfigladen"', t[t.index('<div id="geraete"'):]); self.assertIn('id="planimport"', t)
        for pfad, art in (("/ziel.js", "function leseExport"), ("/session.js", "function trageEin"), ("/session.js", "function paar"), ("/gemeinsam.js", "function standort"), ("/ablauf.js", "himmel("), ("/kuehlung.js", "leistung"), ("/session.js", "const KALPLAN")): self.assertIn(art, ruf(pfad)[1], art)
        t = ruf("/nachtsequenz.js")[1]; p = t[t.index("function pruefe(c,p)"):t.index("function pruefeGeraete")]
        self.assertIn("planGrund(p)", p); self.assertNotIn("=grund(p)", p); self.assertNotIn("eine andere Fassung", t)  # fehlende Geräte meldet erst der nächste Schritt
    def test_sequenzen(self):
        """Vorlagen, Einsetzen der Planwerte und Prüfung laufen in tests/sequenz.js, dazu braucht es Node.js."""
        w = dict(welt)
        try:  # Sequenzen ohne „Waid“ im Namen bleiben unberührt
            welt[z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0"] = ["Text", "Ok", {"NAME": "#SEQUENCE Nacht", "SCRIPT": SEQ}]
            self.assertNotIn("Nacht", [x["titel"] for x in z.ziel_daten("M31")["stellen"]])
        finally: welt.clear(); welt.update(w)
        self.assertEqual(self.stand('{"sequenzen": {"Waid Nacht": "' + "x" * 20000 + '"}}'), 200); self.assertEqual(self.stand('{"sequenzen": null}'), 200)
        if not shutil.which("node"): self.skipTest("Node.js fehlt")
        r = subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "sequenz.js")], capture_output=True, text=True, timeout=60); self.assertEqual((r.returncode, r.stdout.strip()), (0, "ok"), r.stderr[-2000:])
        r = subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "ort.js")], capture_output=True, text=True, timeout=60); self.assertEqual((r.returncode, r.stdout), (0, "ok\n"), r.stderr[-500:])
    def test_kalibrierung(self):
        for pfad, art in (("/menue.js", "/?kalibrierung"), ("/kalibrierung", "kalibrierung.js"), ("/kalibrierung.js", "PREVIEW_1"), ("/gemeinsam.js", "function pruefKamera"), ("/gemeinsam.js", "AGENT_WHEEL_FILTER"), ("/kalibrierung", 'name="filter"'), ("/session", 'name="filter"'), ("/app.css", ".liste")): self.assertIn(art, ruf(pfad)[1])
        self.assertEqual(self.stand('{"kal": {"COUNT": 1}, "kalwahl": {}, "bilder": {}, "flats": {"D1": {"zeit": 1.5}}}'), 200)
        self.assertEqual(self.stand('{"kal": null, "kalwahl": null, "bilder": null, "flats": null}'), 200); self.assertEqual(self.stand('{"flats": 3}'), 400)
    def test_system(self):
        S = server.system; alt = S._logind, S._beende, os.environ.get("WAID_DIENST"); rufe, ende = [], threading.Event(); recht = ["yes"]
        S._logind = lambda *a: rufe.append(a) or f's "{recht[0]}"'; S._beende = ende.set
        def post(was, **k): return ruf_json("/system", {"was": was}, **k)
        def hole(): return json.loads(ruf("/system")[1])
        try:
            os.environ.pop("WAID_DIENST", None)
            for was in ("waid", "neustart", "aus"): self.assertEqual(post(was)[0], 409)  # nur als Dienst
            self.assertEqual((rufe, hole()["dienst"]), ([], False))
            os.environ["WAID_DIENST"] = "1"
            for was in ("", None, "sleep", 1, ["aus"]): self.assertEqual(post(was)[0], 400)
            self.assertEqual(post("aus", Origin="http://boese.example")[0], 403); self.assertEqual(ruf("/system?was=aus")[0], 200); self.assertFalse([r for r in rufe if not r[0].startswith("Can")])
            self.assertEqual(post("neustart")[0], 200); self.assertEqual(rufe[-1], ("Reboot", "b", "false")); self.assertEqual(post("aus")[0], 200); self.assertEqual(rufe[-1], ("PowerOff", "b", "false"))
            recht[0] = "challenge"; rufe.clear(); self.assertEqual(post("aus")[0], 409); self.assertEqual(rufe, [("CanPowerOff",)]); self.assertFalse(hole()["aus"])
            server.fahren.FAHRT.nr = 5
            try: self.assertIn("bewegt", post("waid")[1])
            finally: server.fahren.FAHRT.nr = None
            self.assertFalse(ende.is_set()); self.assertEqual(post("waid")[0], 200); self.assertTrue(ende.wait(3))
            Kamera.stecke_an(-10, True); welt["Imager Agent", "AGENT_START_PROCESS"][1] = "Busy"; welt["Mount Agent", "MOUNT_PARK"] = ["Switch", "Ok", {"PARKED": False, "UNPARKED": True}]
            t = " ".join(hole()["hinweise"]["system"])
            for s in ("nimmt gerade auf", "gekühlt", "nicht geparkt"): self.assertIn(s, t)
            welt["Mount Agent", "MOUNT_PARK"] = ["Switch", "Busy", {"PARKED": True, "UNPARKED": False}]; self.assertIn("fährt noch zur Parkposition", " ".join(server.system._indigo()))
            with urllib.request.urlopen(BASIS + "/session/stand") as r: self.assertEqual(r.headers["X-Waid"], S.VERSION)
            self.assertEqual(S.VERSION, S._version()); self.assertIn("pruefeVersion", ruf("/gemeinsam.js")[1])
            self.assertEqual(json.loads(ruf("/system?kurz")[1]), {"start": S.START}); self.assertIn("System herunterfahren", ruf("/menue.js")[1])
        finally:
            S._logind, S._beende = alt[:2]; os.environ.pop("WAID_DIENST", None); Kamera.da = False
            if alt[2]: os.environ["WAID_DIENST"] = alt[2]
    def test_speicher(self):
        """Seite und Rechte: gesperrt, solange INDIGO schreibt, sonst startet Waid genau einen Dienst."""
        SP = server.speicher; alt = SP._starte, SP.STAND, os.environ.get("WAID_DIENST"); rufe = []; SP.STAND = os.path.join(tempfile.mkdtemp(), "stand.json"); fehler = [None]
        def lege(**k):
            with open(SP.STAND, "w") as f: json.dump({"da": True, "aktiv": "sd", "marke": "geheim", "protokolle": True, "guiding": "/b/logs/guiding/", "ergebnis": {"nr": len(rufe), "tat": rufe[-1] if rufe else "", "fehler": fehler[0]}, **k}, f)
        SP._starte = lambda t: (rufe.append(t), lege())
        def post(was, **k): return ruf_json("/speicher", {"was": was}, **k)
        G, A = "Guider Agent", "AGENT_START_PROCESS"
        try:
            self.assertEqual(json.loads(ruf("/speicher")[1]), {"da": False}); lege()
            self.assertNotIn("geheim", ruf("/speicher")[1])
            os.environ.pop("WAID_DIENST", None); self.assertEqual(post("usb")[0], 409)
            os.environ["WAID_DIENST"] = "1"
            for was in ("", None, "logs", "../x", ["usb"]): self.assertEqual(post(was)[0], 400)
            self.assertEqual(post("usb", Origin="http://boese.example")[0], 403); self.assertEqual(rufe, [])
            welt[G, A] = ["Switch", "Busy", {"GUIDING": True}]
            for was in ("usb", "auswerfen"): c, t = post(was); self.assertEqual(c, 409); self.assertIn("Erst das Guiding beenden", t)
            self.assertEqual(rufe, []); welt[G, A][1] = "Ok"
            self.assertEqual(post("auswerfen")[0], 200); self.assertEqual(rufe, ["auswerfen"])
            fehler[0] = "SD-Karte ist noch in Gebrauch"; c, t = post("auswerfen"); self.assertEqual(c, 409); self.assertIn("in Gebrauch", t)
            # Guiding-Protokoll: einschalten und in den Ordner legen, nicht während des Guidings
            welt[SP.LOG] = ["Text", "Ok", {"DIR": "/b/", "TEMPLATE": "x"}]; welt[SP.FEATURES] = ["Switch", "Ok", {"ENABLE_LOGGING": False, "SUBTRACT_DARK": True}]
            def pruefe(g):
                with z.Indigo() as i:
                    for f in SP.BEOBACHTET: i._sende({"getProperties": {"version": 512, "device": f[0], "name": f[1]}})
                    i._lies(.1, 2, lambda: all(f in i.werte for f in SP.BEOBACHTET)); g.pruefe(i); i._lies(.2, .3)
            welt[G, A][1] = "Busy"; pruefe(SP.Guidinglog()); self.assertEqual(geschrieben, [])
            welt[G, A][1] = "Ok"; pruefe(SP.Guidinglog()); self.assertEqual(set(geschrieben), {SP.LOG, SP.FEATURES})
            self.assertEqual((welt[SP.LOG][2], welt[SP.FEATURES][2]), ({"DIR": "/b/logs/guiding/", "TEMPLATE": "x"}, {"ENABLE_LOGGING": True, "SUBTRACT_DARK": True}))
            geschrieben.clear(); pruefe(SP.Guidinglog()); self.assertEqual(geschrieben, [])
            lege(protokolle=False); g = SP.Guidinglog(); pruefe(g); self.assertEqual(geschrieben, [])  # in A1 eingeschaltet bleibt es an
            g.aus = True; pruefe(g); self.assertFalse(welt[SP.FEATURES][2]["ENABLE_LOGGING"])
            t = ruf("/session")[1]; self.assertIn("/speicher.js", t); self.assertIn('id="speicherfenster"', t); self.assertIn("Auswerfen gesperrt", ruf("/speicher.js")[1]); self.assertIn("/?speicher", ruf("/menue.js")[1])
            with open(os.path.join(server.ORDNER, "..", "waid.rules"), encoding="utf-8") as f: regel = f.read()
            for t in SP.TATEN: self.assertIn(t, regel)
        finally:
            SP._starte, SP.STAND = alt[:2]; os.environ.pop("WAID_DIENST", None)
            if alt[2]: os.environ["WAID_DIENST"] = alt[2]
    def test_speicher_helfer(self):
        """Der Helfer gegen einen nachgebauten Rechner mit SSD, SD-Karte und USB-Stick."""
        import types, gzip, speicher_helfer as H
        d = os.path.realpath(tempfile.mkdtemp()); heim = d + "/heim"; bild = heim + "/indigo_image_cache"; os.makedirs(bild)
        p = lambda n: f"{d}/{n}"
        alt = {n: getattr(H, n) for n in ("LAGE", "MERKE", "UNITS", "MOUNTS", "FSTAB", "PROC", "BLOECKE", "BUCH", "BERICHTE", "rufe", "pwd")}
        for n in ("LAGE", "MERKE", "UNITS", "MOUNTS", "FSTAB", "PROC", "BLOECKE", "BUCH", "BERICHTE"): setattr(H, n, p(n))
        os.makedirs(p("PROC")); os.makedirs(p("BLOECKE")); os.makedirs(p("dev"))
        H.pwd = types.SimpleNamespace(getpwnam=lambda n: types.SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid(), pw_dir=heim))
        def teil(n, typ, uuid, **k): open(p("dev/" + n), "w").close(); return {"name": n, "path": p("dev/" + n), "type": "part", "fstype": typ, "uuid": uuid, "label": n.upper(), "size": 64 * 10**9, "mountpoints": [], "ro": False, **k}
        def platte(n, tran, *t): return {"name": n, "path": p("dev/" + n), "type": "disk", "tran": tran, "size": 65 * 10**9, "mountpoints": [], "vendor": "V", "model": "M", "children": list(t)}
        ssd = platte("sda", "sata", teil("sda2", "ext4", "wurzel", mountpoints=["/"])); karte, stick = teil("mmcblk0p1", "exfat", "AA-1"), teil("sdb1", "vfat", "BB-2")
        steckt = {"ssd": ssd, "sd": platte("mmcblk0", "mmc", karte), "usb": platte("sdb", "usb", stick)}
        rufe, haengt, kaputt = [], [], []
        def schreibe(pfad, t, art="w"):
            with open(pfad, art) as f: f.write(t)
        def mounts(): schreibe(H.MOUNTS, "1 1 8:2 / / rw - ext4 /dev/sda2 rw\n" + "".join(f"2 1 8:3 / {bild} rw,noatime - exfat {q} rw\n" for q in haengt))
        def rufen(*b, frist=60):
            rufe.append(b); aus = b""
            if b[0] == "systemd-escape": aus = b"bild.mount"
            elif b[0] == "lsblk": aus = json.dumps({"blockdevices": list(steckt.values())}).encode()
            elif b[:2] == ("systemctl", "start") and not kaputt:
                with open(H.UNITS + "/bild.mount") as f: u = f.read()
                haengt[:] = [karte["path"] if "AA-1" in u else stick["path"]]; self.assertIn("x-systemd.device-bound=yes", u)
            elif b[:2] == ("systemctl", "stop"): haengt.clear()
            elif b[0] == "journalctl": aus = b"zeile\n"
            elif b[0] == "unshare" and "stat" in b[6]: aus = b"1000 4096"
            mounts(); return types.SimpleNamespace(stdout=aus, stderr=b"", returncode=0)
        H.rufe = rufen; mounts(); schreibe(H.FSTAB, "")
        def tu(t): self.assertEqual(H.haupt(t), 0); return H.lies_json(H.LAGE + "/stand.json")
        nacht = lambda art: [os.path.join(bild, "logs", art, n) for n in os.listdir(f"{bild}/logs/{art}")]
        def inhalt(art):
            r = ""
            for n in nacht(art):
                with open(n) as f: r += f.read()
            return r
        try:
            schreibe(heim + "/indigo.log", "eins\n")
            s = tu("logs"); self.assertEqual((s["aktiv"], s["wahl"], s["fehler"]), ("sd", "sd", None)); self.assertEqual(s["ziele"]["usb"]["frei"], 4096000)
            for a in H.LOGS: self.assertTrue(os.path.isdir(f"{bild}/logs/{a}"), a)
            self.assertEqual((inhalt("indigo"), inhalt("waid"), inhalt("system")), ("eins\n", "zeile\n", "zeile\n"))
            schreibe(heim + "/indigo.log", "zwei\n", "a"); tu("logs"); self.assertEqual(inhalt("indigo"), "eins\nzwei\n")
            with gzip.open(heim + "/indigo.log.1.gz", "wt") as f: f.write("eins\nzwei\ndrei\n")
            schreibe(heim + "/indigo.log", "vier\n"); tu("logs"); self.assertEqual(inhalt("indigo"), "eins\nzwei\ndrei\nvier\n")
            os.remove(heim + "/indigo.log"); os.symlink(p("geheim"), heim + "/indigo.log"); schreibe(p("geheim"), "x" * 99); self.assertIn("Protokolle", tu("logs")["fehler"]); self.assertNotIn("x", inhalt("indigo")); os.remove(heim + "/indigo.log")
            # Ereignisbuch von Waid: je Nacht eine Datei, nur das Neue, und kein Verweis
            os.makedirs(H.BUCH); n1, n2 = "ereignisse_2026-03-05.jsonl", "ereignisse_2026-03-06.jsonl"; schreibe(f"{H.BUCH}/{n1}", "a\n"); schreibe(f"{H.BUCH}/geheim.txt", "x\n"); self.assertIsNone(tu("logs")["fehler"])
            schreibe(f"{H.BUCH}/{n1}", "b\n", "a"); schreibe(f"{H.BUCH}/{n2}", "c\n"); tu("logs"); tu("logs"); self.assertEqual(sorted(map(os.path.basename, nacht("ereignisse"))), [n1, n2])
            for n, t in ((n1, "a\nb\n"), (n2, "c\n")):
                with open(f"{bild}/logs/ereignisse/{n}") as f: self.assertEqual(f.read(), t)
            os.remove(f"{H.BUCH}/{n1}"); os.symlink(p("geheim"), f"{H.BUCH}/ereignisse_2026-03-07.jsonl"); self.assertIn("Protokolle", tu("logs")["fehler"]); self.assertNotIn("x", inhalt("ereignisse")); os.remove(f"{H.BUCH}/ereignisse_2026-03-07.jsonl"); self.assertIsNone(tu("logs")["fehler"])
            # Nachtberichte: jede geänderte Seite ganz, nur echte Namen
            os.makedirs(H.BERICHTE); n = "nacht_2026-03-05.html"; schreibe(f"{H.BERICHTE}/{n}", "lang lang"); schreibe(f"{H.BERICHTE}/gemeldet.json", "{}"); self.assertIsNone(tu("logs")["fehler"]); self.assertEqual(inhalt("nachtberichte"), "lang lang")
            schreibe(f"{H.BERICHTE}/{n}", "kurz"); os.utime(f"{H.BERICHTE}/{n}", (1, 1)); tu("logs"); self.assertEqual(inhalt("nachtberichte"), "kurz"); os.remove(nacht("nachtberichte")[0]); tu("logs"); self.assertEqual(nacht("nachtberichte"), [])
            # Auswerfen: erst gesperrt mit Hinweis, dann frei, und es hängt sich nicht von selbst wieder ein
            sleep = H.time.sleep; H.time.sleep = lambda _: None
            try:
                os.makedirs(p("PROC/7/fd")); schreibe(p("PROC/7/comm"), "smbd\n"); os.symlink(bild, p("PROC/7/cwd"))
                s = tu("auswerfen"); self.assertIn("anderer Rechner", s["ergebnis"]["fehler"]); self.assertEqual(s["aktiv"], "sd"); self.assertTrue(haengt)
                schreibe(p("PROC/7/comm"), "indigo_worker\n"); self.assertIn("INDIGO hat eine Datei", tu("auswerfen")["ergebnis"]["fehler"])
                schreibe(p("PROC/7/comm"), "bash\n"); self.assertIn("„bash“", tu("auswerfen")["ergebnis"]["fehler"])
            finally: H.time.sleep = sleep
            os.remove(p("PROC/7/cwd")); s = tu("auswerfen"); self.assertIsNone(s["ergebnis"]["fehler"]); self.assertEqual(s["aktiv"], "intern"); self.assertTrue(s["ziele"]["sd"]["ausgeworfen"])
            self.assertEqual(tu("anwenden")["aktiv"], "intern"); self.assertFalse(os.path.exists(H.UNITS + "/bild.mount"))
            weg = steckt.pop("sd"); s = tu("anwenden"); self.assertIsNone(s["verloren"]); steckt["sd"] = weg; self.assertEqual(tu("anwenden")["aktiv"], "sd")  # neu gesteckt
            # Wechseln, und wenn es nicht klappt, zurück
            s = tu("usb"); self.assertEqual((s["aktiv"], s["wahl"]), ("usb", "usb")); self.assertEqual(haengt, [stick["path"]])
            s = tu("intern"); self.assertEqual((s["aktiv"], s["wahl"]), ("intern", "intern")); self.assertEqual(tu("anwenden")["aktiv"], "intern")
            kaputt.append(1); s = tu("sd"); self.assertIn("ließ sich nicht einhängen", s["ergebnis"]["fehler"]); self.assertEqual(s["wahl"], "intern"); kaputt.clear()
            # Ausfall
            tu("usb"); weg = steckt.pop("usb"); os.remove(stick["path"]); s = tu("anwenden"); self.assertEqual((s["aktiv"], s["verloren"]["medium"], s["wahl"]), ("intern", "usb", "usb"))
            open(stick["path"], "w").close(); steckt["usb"] = weg; s = tu("anwenden"); self.assertEqual((s["aktiv"], s["verloren"]), ("usb", None))
            tu("intern"); stick["fstype"] = "ntfs"; s = tu("usb"); self.assertIn("Format ntfs", s["ergebnis"]["fehler"]); stick["fstype"] = "vfat"
            schreibe(H.FSTAB, "UUID=BB-2 /home/x/Dokumente exfat nofail 0 0\n"); self.assertFalse(tu("anwenden")["ziele"]["usb"]["da"]); self.assertIn("nichts Passendes", tu("usb")["ergebnis"]["fehler"])
            schreibe(H.FSTAB, ""); stick["mountpoints"] = ["/srv"]; u = tu("anwenden")["ziele"]["usb"]; self.assertFalse(u["da"]); self.assertIn("„/srv“", u["belegt"]); stick["mountpoints"] = ["/media/x/S"]; self.assertEqual(tu("usb")["aktiv"], "usb"); self.assertIn(("umount", "/media/x/S"), rufe)
            self.assertFalse(tu("protokolle-aus")["protokolle"]); vorher = inhalt("waid"); tu("logs"); self.assertEqual(inhalt("waid"), vorher); self.assertEqual(H.haupt("rm"), 2)
        finally:
            for n, w in alt.items(): setattr(H, n, w)
    def test_bildkontrolle(self):
        """Sterne messen, heiße Pixel und Kalibrierbilder auslassen, Verlauf führen."""
        import math, random, struct, subprocess, types, bildkontrolle as B
        def bild(fwhm, sterne=40, breite=640, hoehe=480, rot=None):
            zufall = random.Random(1); a = [zufall.gauss(1000, 8) for _ in range(breite * hoehe)]
            for n in range(sterne):
                sx, sy = 40 + n % 8 * 78 + zufall.random(), 40 + n // 8 * 90 + zufall.random()
                for y in range(int(sy) - 14, int(sy) + 15):
                    for x in range(int(sx) - 14, int(sx) + 15):
                        s = (rot if rot and x % 2 == 0 and y % 2 == 0 else fwhm) / 2.3548; a[y * breite + x] += 2e5 / (2 * math.pi * s * s) * math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 2 / s / s)
            for n in range(200): a[zufall.randrange(breite * hoehe)] = 30000  # heiße Pixel
            k = "".join(x.ljust(80) for x in ("SIMPLE  =                    T", "BITPIX  =                   16", "NAXIS   =                    2", f"NAXIS1  = {breite}", f"NAXIS2  = {hoehe}", "BZERO   =                32768", "BAYERPAT= 'RGGB'", "END"))
            return k.encode().ljust(2880) + struct.pack(f">{len(a)}h", *(min(65535, int(v)) - 32768 for v in a))
        e = B.messe(bild(6)); self.assertEqual(e["sterne"], 40); self.assertAlmostEqual(e["groesse"], 6, delta=.5); self.assertAlmostEqual(e["himmel"], 1000, delta=3)
        self.assertEqual(B.messe(bild(2.5))["sterne"], 40)  # kurze Brennweite, kleine Sterne
        self.assertGreater(B.messe(bild(4, rot=9))["groesse"], B.messe(bild(4))["groesse"] + .3)  # nur Rot unscharf
        leer = B.messe(bild(6, 0)); self.assertEqual((leer["groesse"], leer["sterne"]), (None, 0))
        with self.assertRaises(z.Fehler): B.messe(b"nichts")
        # Drift: Versatz zum ersten Bild, auch nach dem Meridianflip, und bei einem neuen Ziel von vorn
        zufall = random.Random(3); feld = [6000, 4000]
        himmel = lambda n: [(zufall.uniform(300, 5700), zufall.uniform(300, 3700)) for _ in range(n)]  # noqa: E731
        def sicht(orte, dx=0, dy=0, kopf=False, fehlt=0):
            l = [(6000 - x if kopf else x, 4000 - y if kopf else y) for x, y in orte[fehlt:]]; vz = -1 if kopf else 1
            return {"feld": feld, "orte": [(x + vz * dx + zufall.gauss(0, .3), y + vz * dy + zufall.gauss(0, .3)) for x, y in l] + himmel(fehlt)}
        ziel, zwei = himmel(80), himmel(80)
        for a in ({}, {"dx": 7, "dy": -4}, {"dx": 412, "dy": 90, "fehlt": 40}, {"dx": -30, "dy": 55, "kopf": True}):
            v = B.versatz(sicht(ziel), sicht(ziel, **a)); self.assertAlmostEqual(v[0], a.get("dx", 0), delta=.6); self.assertAlmostEqual(v[1], a.get("dy", 0), delta=.6)
        self.assertIsNone(B.versatz(sicht(ziel), sicht(zwei))); self.assertIsNone(B.versatz(sicht(ziel), {"feld": feld, "orte": ziel[:9]}))
        k = B.Kontrolle()
        def drift(t, bild): d = {"t": t, **bild}; k._drift(d); self.assertNotIn("orte", d); return d.get("versatz"), d.get("erstes")
        self.assertEqual(drift(1000, sicht(ziel)), ([0, 0], 1000)); self.assertAlmostEqual(drift(2000, sicht(ziel, 20))[0][0], 20, delta=.6)
        self.assertEqual(drift(3000, sicht(himmel(80))), (None, None)); self.assertEqual(drift(4000, sicht(ziel, 25))[1], 1000)  # ein misslungenes Bild ändert nichts
        self.assertEqual(drift(5000, sicht(zwei)), (None, None)); self.assertEqual(drift(6000, sicht(zwei, 3))[1], 5000)  # neues Ziel
        self.assertEqual(drift(6000 + B.PAUSE * 1000 + 1, sicht(zwei, 50))[0], [0, 0])  # nächste Nacht
        # Beobachten: nur fertige Lights einer Serie, das neueste gewinnt
        alt, lauf = z.SICHERUNG, B.subprocess.run; z.SICHERUNG = tempfile.mkdtemp(); k = B.Kontrolle(); K = "Imager Agent"
        def p(state="Ok", **i): return {"state": state, "items": i}
        w = {B.START: p("Busy", EXPOSURE=True, FOCUSING=False), (K, "CCD_FRAME_TYPE"): p(LIGHT=True), (K, "AGENT_IMAGER_BATCH"): p(EXPOSURE=120), (K, "CCD_LENS_FOV"): p(PIXEL_SCALE_WIDTH=.001), B.FILTER: p(SLOT_1=False, SLOT_2=True)}
        def fertig(pfad="/blob/0x12ab.fits", jetzt=100.0):
            for s in ("Busy", "Ok"): w[B.BILD] = p(s, IMAGE=pfad); k.ereignis(w, B.BILD, jetzt)
            a, k.auftrag = k.auftrag, None; return a
        try:
            a = fertig(); self.assertEqual((a[0], a[1]["zeit"], a[1]["filter"]), ("/blob/0x12ab.fits", 120, "SLOT_2")); self.assertAlmostEqual(a[1]["masstab"], 3.6)
            k.ereignis(w, B.BILD, 100.0); self.assertIsNone(k.auftrag)  # dieselbe Meldung noch einmal
            self.assertIsNone(fertig("/etc/passwd")); w[K, "CCD_FRAME_TYPE"] = p(LIGHT=False, FLAT=True); self.assertIsNone(fertig()); w[K, "CCD_FRAME_TYPE"] = p(LIGHT=True)
            w[B.START] = p("Busy", EXPOSURE=False, FOCUSING=True); self.assertIsNone(fertig(jetzt=101)); w[B.START] = p(EXPOSURE=False); self.assertTrue(fertig(jetzt=102)); self.assertIsNone(fertig(jetzt=200))
            antwort = [types.SimpleNamespace(returncode=0, stdout=b'{"groesse": 5.5, "sterne": 900, "himmel": 300}', stderr=b"")]; B.subprocess.run = lambda *a, **k: antwort[0]
            k.auftrag = "/blob/0x1.fits", {"t": 1}; k.rechne(); k.auftrag = "/blob/0x2.fits", {"t": int(time.time() * 1000)}; k.rechne(); k.rechne()
            s = k.stand(); self.assertEqual((len(s["bilder"]), s["bilder"][0]["sterne"], s["rechnet"]), (1, 900, False)); self.assertEqual(B.Kontrolle().bilder, s["bilder"])  # die alte Nacht ist weg, der Rest überlebt einen Neustart
            # Läufe: Eine Serie ist einer, eine Sequenz mit mehreren Serien auch, die Drift beginnt jeweils von vorn
            uhr_, zeit_ = B.time.time, [5e9]; B.time.time = lambda: zeit_[0]
            try:
                def da(j, serie, seq=None, k_=None):
                    x = k_ or k; zeit_[0] += 1; w[B.START] = p("Busy" if serie else "Ok", EXPOSURE=serie); w.pop(B.SEQUENZ, None)
                    if seq is not None: w[B.SEQUENZ] = p("Busy" if seq else "Ok")
                    x.ereignis(w, B.START, j); return x.lauf
                da(300, False, False); e = da(301, True, False); self.assertEqual(da(302, True, False), e); self.assertEqual(fertig(jetzt=302)[1]["lauf"], e); self.assertEqual(da(303, False, False), e)
                q = da(304, False, True); self.assertGreater(q, e); self.assertEqual({da(305, True, True), da(306, False, True), da(307, True, True), da(308, False, False)}, {q})
                n = da(309, True); self.assertGreater(n, q); self.assertEqual((da(310, False), da(312, True)), (n, n)); da(313, False); da(330, False); self.assertGreater(da(331, True), n)  # ohne Wert der Sequenz zählt erst eine längere Ruhe
                k.bilder = [{"t": zeit_[0] * 1000, "lauf": 7}]; k._datei(); open(k._datei(), "w").write(json.dumps(k.bilder))
                self.assertEqual(da(1, True, False, B.Kontrolle()), 7); zeit_[0] += B.WEITER + 5; self.assertGreater(da(1, True, False, B.Kontrolle()), 7)  # Neustart von Waid
            finally: B.time.time = uhr_
            k.erstes = k.anderes = None; drift(1000, {**sicht(ziel), "lauf": 1}); self.assertEqual(drift(2000, {**sicht(ziel, 20), "lauf": 2}), ([0, 0], 2000))
            antwort[0] = types.SimpleNamespace(returncode=1, stdout=b"", stderr=b"kaputt"); k.auftrag = "/blob/0x3.fits", {"t": 5}; k.rechne(); self.assertEqual((len(k.bilder), k.rechnet), (1, False))
        finally: z.SICHERUNG, B.subprocess.run = alt, lauf
        r = subprocess.run([sys.executable, "-I", "-B", B.__file__, "/etc/passwd"], capture_output=True); self.assertEqual(r.returncode, 1); self.assertIn("kein lesbares Bild", r.stderr.decode())
        k = B.KONTROLLE; alt, k.bilder = k.bilder, [{"t": t} for t in (11, 12, 13)]
        try:
            def neu(frage): d = json.loads(ruf("/bildkontrolle" + frage)[1]); return [b["t"] for b in d["bilder"]], d.get("ab"), d.get("anzahl")
            self.assertEqual(neu(""), ([11, 12, 13], None, None)); self.assertEqual(neu("?ab=12"), ([13], 12, 3)); self.assertEqual(neu("?ab=13"), ([], 13, 3))
            for f in ("?ab=10", "?ab=x", "?ab="): self.assertEqual(neu(f), ([11, 12, 13], None, None))  # unbekannt, dann alles
        finally: k.bilder = alt
        self.assertIn("bilder", json.loads(ruf("/bildkontrolle")[1])); self.assertIn('id="kontrollfeld"', ruf("/session")[1]); self.assertEqual(ruf("/bildkontrolle.js")[0], 200)

    def test_zielliste(self):
        """Ziele ablegen, Lights zählen, Karte einmal holen, eigenes Bild malen."""
        import http.server, random, zlib
        alt, z.SICHERUNG = (z.SICHERUNG, zielliste.LISTE), tempfile.mkdtemp(); L = zielliste.LISTE = zielliste.Liste()
        def stand(): return json.loads(ruf("/ziele")[1])["ziele"]
        def post(**d): c, t = ruf_json("/ziele", d); return c, (json.loads(t) if c in (200, 409) else None)
        try:
            self.assertEqual(stand(), [])
            m51, m31 = {"name": "M 51", "ra": 13.498, "dec": 47.2, "pa": None, "anzahl": 60, "zeit": 180, "filter": "Ha"}, {"name": " M 31\n", "ra": .7123, "dec": 41.27}
            c, d = post(was="neu", ziele=[m51, m31]); self.assertEqual((c, d["neu"], d["ergaenzt"]), (200, 2, 0)); self.assertEqual((c, d["neu"], d["ziele"][1]["name"], d["ziele"][1]["anzahl"], d["ziele"][0]["karte"]), (200, 2, "M 31", 60, 0))
            self.assertEqual(post(was="neu", ziele=[{**m51, "ra": 13.4981}, {**m51, "filter": "OIII"}])[1]["neu"], 1)  # dasselbe Ziel nur mit anderem Filter noch einmal
            for x in ([], [{"name": "x"}], [{**m51, "ra": 25}], [{**m51, "dec": "1"}], [{**m51, "zeit": 0}], [{**m51, "anzahl": -1}], "x", [1]): self.assertEqual(post(was="neu", ziele=x)[0], 400, x)
            self.assertEqual(len(stand()), 3); a = stand()[0]; self.assertNotIn("fremd", a)
            c, d = post(was="aendern", id=a["id"], ziel={"fertig": 34, "pa": 12.5, "ra": 1, "id": "../x"}); b = d["ziele"][0]; self.assertEqual((b["fertig"], b["pa"], b["ra"], b["id"]), (34, 12.5, 13.498, a["id"]))
            self.assertEqual(post(was="aendern", id="gibtsnicht", ziel={})[0], 409); self.assertEqual(post(was="quatsch", id=a["id"])[0], 400); self.assertEqual(ruf_json("/ziele", {"was": "weg", "id": a["id"]}, Origin="http://boese.example")[0], 403)
            # Ein neuer Import ergänzt Größe, Helligkeit und Notizen, überschreibt aber nichts
            d = post(was="neu", ziele=[{**m31, "mag": 3.4, "groesse": "178' x 63'", "notiz": "eins\r\nzwei\x07", "pa": 35, "name": "Andromeda"}])[1]; b = d["ziele"][1]
            self.assertEqual((d["neu"], d["ergaenzt"], b["name"], b["mag"], b["groesse"], b["notiz"], b["pa"]), (0, 1, "M 31", 3.4, "178' x 63'", "eins\nzwei", 35))
            self.assertEqual(post(was="neu", ziele=[{**m31, "mag": 9, "notiz": "neu"}])[1]["ergaenzt"], 0); self.assertEqual(stand()[1]["notiz"], "eins\nzwei"); self.assertEqual(post(was="aendern", id=b["id"], ziel={"mag": None, "notiz": ""})[1]["ziele"][1]["mag"], None)
            self.assertEqual(post(was="aendern", id=b["id"], ziel={"mag": -26.7, "notiz": "x" * 5000})[1]["ziele"][1]["mag"], -26.7); self.assertEqual(len(stand()[1]["notiz"]), 1000)
            # Zählen: Belichtung und Richtung müssen zum Plan passen
            plan = {**m51, "ziel": a["id"]}; ort = (13.52, 47.1); pfad = "/blob/0x1.fits"
            self.assertTrue(L.zaehle(pfad, 180, ort, plan)); self.assertEqual((stand()[0]["fertig"], L.auftrag), (35, (pfad, a["id"])))
            for zeit, o, p in ((5, ort, plan), (180, (2, 89), plan), (180, (None, None), plan), (None, ort, plan), (180, ort, None), (180, ort, {"name": "leer"})): self.assertFalse(L.zaehle(pfad, zeit, o, p))
            self.assertEqual(stand()[0]["fertig"], 35)
            L.zaehle(pfad, 180, ort, {**m51, "filter": "OIII", "ziel": None}); self.assertEqual([x["fertig"] for x in stand()], [35, 0, 1])
            L.zaehle(pfad, 120, (5.6, -5.4), {"name": "M 42", "ra": 5.588, "dec": -5.39, "pa": 3, "zeit": 120, "anzahl": 20, "ziel": a["id"], "gain": 100, "fokusgrad": None}); n = stand()[-1]  # neu mit dem ersten Light
            self.assertEqual((len(stand()), n["name"], n["fertig"], n["anzahl"], n["pa"], "gain" in n), (4, "M 42", 1, 20, 3, False))
            # Über die Beobachtung der Aufnahme
            import bildkontrolle as B; k = B.Kontrolle(); K = "Imager Agent"; hier = []; k.bei_light = lambda *a: hier.append(a); I = lambda state="Ok", **i: {"state": state, "items": i}  # noqa: E731
            w = {B.START: I("Busy", EXPOSURE=True), (K, "CCD_FRAME_TYPE"): I(LIGHT=True), (K, "AGENT_IMAGER_BATCH"): I(EXPOSURE=180), B.ORT: I(RA=13.5, DEC=47)}
            for s in ("Busy", "Ok", "Ok"): w[B.BILD] = I(s, IMAGE=pfad); k.ereignis(w, B.BILD, 100.0)
            self.assertEqual(hier, [(pfad, 180.0, (13.5, 47.0))])
            # Karte: einmal holen, bei Störung warten
            fragen, antwort = [], [b"\xff\xd8\xffkarte"]
            class Himmel(http.server.BaseHTTPRequestHandler):
                def do_GET(s): fragen.append(urllib.parse.parse_qs(urllib.parse.urlsplit(s.path).query)); s.send_response(200); s.end_headers(); s.wfile.write(antwort[0])
                def log_message(s, *a): pass
            srv = Srv(("127.0.0.1", 0), Himmel); threading.Thread(target=srv.serve_forever, daemon=True).start(); zielliste.KARTEN = [f"http://127.0.0.1:{srv.server_address[1]}/"]
            try:
                L.hole_karten(1.5).join(10); self.assertEqual(len(fragen), 4); self.assertEqual((fragen[0]["ra"], fragen[0]["dec"], fragen[0]["fov"]), (["202.47"], ["47.2"], ["1.5"])); self.assertNotIn("name", fragen[0])
                L.hole_karten().join(10); self.assertEqual(len(fragen), 4); self.assertTrue(all(x["karte"] for x in stand())); self.assertEqual(ruf(f"/ziele/bild?id={a['id']}&art=bild")[0], 404)
                with urllib.request.urlopen(f"{BASIS}/ziele/bild?id={a['id']}&art=karte") as r: self.assertEqual((r.read(), r.headers["Content-Type"]), (antwort[0], "image/jpeg"))
                for x in ("../session", "", "0" * 12): self.assertEqual(ruf(f"/ziele/bild?id={x}&art=karte")[0], 404)
                antwort[0] = b"<html>"; post(was="weg", id=a["id"]); self.assertFalse(os.path.exists(z.SICHERUNG + f"/ziel-{a['id']}.jpg")); L.nimm([{"ra": 1, "dec": 2}]); L.hole_karten().join(10); self.assertTrue(json.loads(ruf("/ziele")[1])["ohnenetz"]); self.assertIsNone(L.hole_karten())
            finally: zielliste.KARTEN = []; srv.shutdown(); srv.server_close()
            # Eigenes Bild: Farbe bleibt, der Himmel ist neutral
            zufall = random.Random(2); b_, h_ = 900, 600
            def pixel(x, y): f = (x % 2) + (y % 2); return int(zufall.gauss((900, 1400, 1100)[f], 15) + (6000 if f == 0 and (x - 600) ** 2 + (y - 300) ** 2 < 3600 else 0))
            roh = b"RAW2" + struct.pack("<II", b_, h_) + struct.pack(f"<{b_ * h_}H", *(pixel(x, y) for y in range(h_) for x in range(b_))) + b"SIMPLE=T;BAYERPAT='RGGB'"
            p = zielliste.kleinbild(roh); self.assertEqual(p[:8], b"\x89PNG\r\n\x1a\n"); b, h = struct.unpack(">II", p[16:24]); self.assertEqual((b, h), (448, 298)); i = p.index(b"IDAT"); d = zlib.decompress(p[i + 4:i + 4 + struct.unpack(">I", p[i - 4:i])[0]])
            punkt = lambda x, y: d[y * (b * 3 + 1) + 1 + x * 3:][:3]  # noqa: E731
            rot = punkt(298, 149); self.assertGreater(rot[0], 200); self.assertLess(max(rot[1:]), 110); grau = [sum(punkt(x, 40)[f] for x in range(20, 200)) / 180 for f in range(3)]; self.assertLess(max(grau) - min(grau), 12); self.assertTrue(20 < grau[0] < 70, grau)
            with self.assertRaises(z.Fehler): zielliste.kleinbild(b"nichts")
            # Eine beschädigte Datei wird beiseitegelegt, nicht überschrieben
            with open(z.SICHERUNG + "/ziele.json", "w") as f: f.write("[kaputt")
            self.assertEqual(stand(), []); self.assertTrue(os.path.exists(z.SICHERUNG + "/ziele.kaputt.json"))
        finally: z.SICHERUNG, zielliste.LISTE = alt
        t = ruf("/")[1]
        for i in ("planliste", "listenfenster", "listenziele", "listenfolge"): self.assertEqual(t.count(f'id="{i}"'), 1, i)
        self.assertIn("const ZLISTE", ruf("/zielliste.js")[1]); self.assertIn("ZLISTE.sammle", ruf("/ziel.js")[1]); self.assertLess(t.index("/session.js"), t.index("/zielliste.js"))
        with open(os.path.join(os.path.dirname(__file__), "..", "install.sh")) as f: self.assertIn("$ziel/zielliste.py", f.read())

    def test_bahtinov(self):
        """Fokusfehler mit Maske: Größe und Vorzeichen stimmen, ohne Maske gibt es kein Ergebnis."""
        import math, random, bahtinov as B
        def bild(versatz, winkel=70, maske=True, mitte=(330, 290), breite=640, hoehe=560, mal=1):
            zufall = random.Random(2); a = [zufall.gauss(600, 10) for _ in range(breite * hoehe)]; cx, cy = mitte; linien = []
            for i, d in enumerate((0, 13, -13)):
                t = math.radians(winkel + d); v = versatz if i == 0 else 0; linien.append((cx - v * math.sin(t), cy + v * math.cos(t), math.sin(t), math.cos(t)))
            for y in range(20, hoehe - 20):
                for x in range(40, breite - 40):
                    r = math.hypot(x - cx, y - cy)
                    if r < 230:
                        s = 60000 * math.exp(-r * r / 40)
                        if maske: s += sum(9000 * math.exp(-r / 60) * math.exp(-((y - py) * c - (x - px) * s_) ** 2 / 8) for px, py, s_, c in linien)
                        a[y * breite + x] += mal * s
            return b"RAW2" + struct.pack("<II", breite, hoehe) + struct.pack(f"<{len(a)}H", *(min(65535, max(0, int(v))) for v in a))
        for v, w in ((0, 70), (2.4, 70), (-1.6, 20), (1.2, 178)):
            r = B.messe(bild(v, w)); vz = -1 if abs(r["winkel"] - w) > 90 else 1
            self.assertAlmostEqual(r["versatz"] * vz, v, delta=.25); self.assertAlmostEqual((r["winkel"] - w + 90) % 180 - 90, 0, delta=.5); self.assertAlmostEqual(r["seite"], 13, delta=.5)
        self.assertEqual([B.messe(bild(0, mal=m))["satt"] for m in (1, 1.6, 30)], [False, False, True])  # ein ausgebrannter Kern allein stört nicht
        for d in (bild(0, maske=False), bild(0, mitte=(50, 50)), b"nichts"):
            with self.assertRaises(z.Fehler): B.messe(d)
        alt = B.subprocess.run
        try:
            import types; antwort = types.SimpleNamespace(stdout=json.dumps({"versatz": 1.5}).encode()); B.subprocess.run = lambda *a, **k: antwort
            c, t = ruf("/bahtinov?bild=/blob/0x12.raw")[:2]; self.assertEqual((c, json.loads(t)["versatz"]), (200, 1.5))
            antwort.stdout = json.dumps({"fehler": B.KEINE}).encode(); c, t = ruf("/bahtinov?bild=/blob/0x12.raw")[:2]; self.assertEqual(c, 400); self.assertIn("Bahtinov", json.loads(t)["fehler"])
        finally: B.subprocess.run = alt
        self.assertEqual(ruf("/bahtinov?bild=/etc/passwd")[0], 400); self.assertEqual(ruf("/maske.js")[0], 200); self.assertEqual(ruf("/fokusstern.js")[0], 200); self.assertIn('id="maskfenster"', ruf("/session")[1])

    def test_handfokus(self):
        """Sterngröße von winzig bis weit unscharf, heiße Pixel zählen nicht, der gezeigte Stern bleibt derselbe."""
        import math, random, handfokus as H
        def bild(sigma=0, ring=0, orte=((200, 150, 1), (330, 220, .6), (120, 260, .4)), heiss=60, b=448, h=384, hell=900):
            zufall = random.Random(3); a = [zufall.gauss(12, 2) for _ in range(b * h)]
            for _ in range(heiss): a[zufall.randrange(b * h)] = 250
            for x, y, f in orte:
                r = int(ring + 6 + 5 * sigma); t = []
                for v in range(y - r, y + r + 1):
                    for u in range(x - r, x + r + 1):
                        d = math.hypot(u - x - .3, v - y); t.append((v * b + u, (.35 * ring < d < ring) * 1. if ring else math.exp(-d * d / 2 / sigma ** 2)))
                s = sum(w for _, w in t)
                for i, w in t: a[i] += hell * f * w / s
            return b"RAW1" + struct.pack("<II", b, h) + bytes(min(255, max(0, int(v + .5))) for v in a)
        for soll, k in ((1.75, {"sigma": .7, "hell": 500}), (3.76, {"sigma": 1.5, "hell": 1800}), (7.5, {"sigma": 3, "hell": 7000}), (26.2, {"ring": 18, "hell": 30000})):
            r = H.messe(bild(**k)); self.assertAlmostEqual(r["hfd"], soll, delta=.12 * soll, msg=k); self.assertFalse(r["satt"])
        d = bild(1.5, hell=1800); r = H.messe(d); self.assertAlmostEqual(r["x"], 200.3, delta=.5); self.assertEqual(r["sterne"], 3)
        self.assertAlmostEqual(H.messe(d, (333, 218))["x"], 330.3, delta=.5); self.assertEqual(len(__import__("base64").b64decode(r["bild"])), r["n"] ** 2)
        self.assertTrue(H.messe(bild(1.5, hell=60000))["satt"])
        schwach = random.Random(5); rauschen = b"RAW2" + struct.pack("<II", 1024, 768) + struct.pack("<786432H", *(max(0, int(schwach.gauss(771, 7))) + (schwach.random() < 3e-4) * schwach.randrange(9000) for _ in range(786432)))
        for d in (bild(1, orte=()), rauschen, rauschen + b"SIMPLE=T;BAYERPAT='RGGB';", b"nichts"):
            with self.assertRaises(z.Fehler): H.messe(d)
        for p in ("bild=/etc/passwd", "bild=/blob/0x1.raw&x=nan&y=1", "bild=/blob/0x1.raw&x=a&y=1"): self.assertEqual(ruf("/sterne?" + p)[0], 400, p)
    def test_auswertung_als_programm(self):
        """Die Auswertungen laufen als eigener Prozess: Sie müssen ihre Module finden und das Bild wirklich laden und messen."""
        import http.server, bahtinov, handfokus, telescopius
        bild = b"RAW1" + struct.pack("<II", 320, 256) + bytes(min(255, 10 + (x * 7 + y * 3) % 5 + int(200 * 2.718 ** (-((x - 160) ** 2 + (y - 128) ** 2) / 5))) for y in range(256) for x in range(320))
        class Blob(http.server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200); self.send_header("Content-Length", str(len(bild))); self.end_headers(); self.wfile.write(bild)
            def log_message(self, *a): pass
        s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Blob); threading.Thread(target=s.serve_forever, daemon=True).start()
        alt = {k: os.environ.get(k) for k in ("INDIGO_HOST", "INDIGO_PORT")}; os.environ.update(INDIGO_HOST="127.0.0.1", INDIGO_PORT=str(s.server_port))
        try:
            r = handfokus.pruefe("/blob/0x1.raw"); self.assertAlmostEqual(r["x"], 160, delta=.5); self.assertEqual(r["sterne"], 1); self.assertAlmostEqual(handfokus.pruefe("/blob/0x1.raw", (160, 128))["y"], 128, delta=.5)
            with self.assertRaises(z.Fehler) as f: bahtinov.pruefe("/blob/0x1.raw")
            self.assertNotIn("gescheitert", str(f.exception)); self.assertEqual(f.exception.zusatz["n"], 260)
            bild = b"RAW2" + struct.pack("<II", 600, 400) + bytes(b % 7 for b in range(480000)); c, d = ruf("/sterne?bild=/blob/0x1.raw")[:2]; d = json.loads(d)
            self.assertEqual(c, 400); self.assertIn("Kein Stern", d["fehler"]); roh = __import__("base64").b64decode(d["bild"]); self.assertEqual(len(roh), 260 ** 2); self.assertEqual(max(roh[:260 * 40]), 0); self.assertGreater(max(roh), 20)
        finally:
            for k, v in alt.items(): os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
            s.shutdown(); s.server_close()
    def test_guidebelichtung_zurueck(self):
        import handfokus as H
        E, alt = H.SERIE, H.STARTFRIST; H.STARTFRIST = .4; welt[H.PROZESS] = ["Switch", "Ok", {"PREVIEW_1": False}]; welt[E] = ["Number", "Ok", {"EXPOSURE": 2}]
        try:
            with self.fokus() as m:
                H.RUECK = H.Rueckstellung(); m.mithoerer = H.BEOBACHTET, H.RUECK.pruefe
                self.assertEqual(ruf_json("/guidebelichtung", {"ALT": 2, "FOKUS": .5})[0], 200); rundruf(E[1], g=E[0], EXPOSURE=.5)
                ruf_json("/guidebelichtung", {"ALT": .5, "FOKUS": 1}); self.assertEqual(H.RUECK.merke, {"ALT": 2, "FOKUS": 1})  # vergisst die erste nicht
                rundruf(E[1], g=E[0], EXPOSURE=1); rundruf(H.PROZESS[1], "Busy", g=E[0], PREVIEW_1=True); time.sleep(.7); self.assertEqual(welt[E][2]["EXPOSURE"], 1); rundruf(H.PROZESS[1], "Ok", g=E[0], PREVIEW_1=False)
                self.assertTrue(self.warte(lambda: welt[E][2]["EXPOSURE"] == 2)); self.assertTrue(self.warte(lambda: not os.path.exists(H._merkdatei())))
                for d in ({}, {"ALT": "x", "FOKUS": 1}, {"ALT": 1, "FOKUS": -1}): self.assertEqual(ruf_json("/guidebelichtung", d)[0], 400, d)
        finally: H.STARTFRIST = alt; welt.pop(E, None); welt.pop(H.PROZESS, None)

    def test_kalibrierung_aufraeumen(self):
        """Nach einer Serie stellt der Dienst zurück, was noch von ihr stammt, und notiert das Ergebnis. Eine Seite ist dafür nicht nötig."""
        import kalibrierung as K, bildkontrolle
        self.assertGreater(K.RUHE, 3)  # bis 3 s nach der Serie zählt bildkontrolle.py noch ein Light
        I, alt = "Imager Agent", (K.TAKT, K.RUHE, K.START, K.MESSUNG, K.NOCHMAL); K.TAKT, K.RUHE, K.START, K.MESSUNG, K.NOCHMAL = .05, .4, 1.2, 1.2, .3
        typ = lambda: next(n for n, v in welt[K.TYP][2].items() if v)
        def kal(um, art="DARK", n=20, zeit=180, **mehr): server.aendere_stand({"kal": {"COUNT": 60, "EXPOSURE": 120, "OBJECT": "M31", "art": art, "fach": art, "um": um, "anzahl": n, "zeit": zeit, "objekt": "Darks", **mehr}, "kalende": None})
        def stelle(art="DARK", n=20, zeit=180, name="Darks"):
            rundruf("CCD_FRAME_TYPE", **{k: k == art for k in ("LIGHT", "DARK", "FLAT")}); rundruf("AGENT_IMAGER_BATCH", COUNT=n, EXPOSURE=zeit); rundruf("CCD_LOCAL_MODE", OBJECT=name)
        def serie(frame, ende="Ok"): rundruf("AGENT_START_PROCESS", "Busy", EXPOSURE=True); time.sleep(.3); rundruf("AGENT_IMAGER_STATS", FRAME=frame); rundruf("AGENT_START_PROCESS", ende, EXPOSURE=False)
        weg = lambda: self.warte(lambda: "kal" not in server.lies_stand(), 4)
        try:
            welt[K.TYP] = ["Switch", "Ok", {"LIGHT": True, "DARK": False, "FLAT": False}]; welt[K.OBJEKT] = ["Text", "Ok", {"OBJECT": "M31"}]; welt[K.TEMPERATUR] = ["Number", "Ok", {"TEMPERATURE": -9.8}]
            server.aendere_stand({"kal": None, "bilder": {"BIAS": {"anzahl": 50}}, "kalende": None})
            with self.fokus() as m:
                a = K.Aufraeumer(server.lies_stand, server.beende_kal); m.mithoerer = K.BEOBACHTET, a.pruefe
                # vollständig: erst nach der Ruhe zurückstellen
                kal(1); stelle(); serie(20); time.sleep(.2); self.assertEqual(typ(), "DARK"); self.assertTrue(weg())
                self.assertEqual((typ(), welt[K.SERIE][2], welt[K.OBJEKT][2]["OBJECT"]), ("LIGHT", {"COUNT": 60, "EXPOSURE": 120}, "M31"))
                s = server.lies_stand(); self.assertEqual({k: v for k, v in s["bilder"]["DARK"].items() if k != "um"}, {"anzahl": 20, "zeit": 180, "temp": -9.8}); self.assertIn("BIAS", s["bilder"]); self.assertNotIn("kalende", s)
                # abgebrochen, und inzwischen hat jemand Anzahl und Name selbst geändert: Das bleibt stehen
                kal(2, art="FLAT", n=30, zeit=2); stelle("FLAT", 30, 2); serie(12, "Alert"); rundruf("AGENT_IMAGER_BATCH", COUNT=5); rundruf("CCD_LOCAL_MODE", OBJECT="Eigen"); self.assertTrue(weg())
                self.assertEqual((typ(), welt[K.SERIE][2], welt[K.OBJEKT][2]["OBJECT"]), ("LIGHT", {"COUNT": 5, "EXPOSURE": 2}, "Eigen"))
                s = server.lies_stand(); self.assertEqual((s["kalende"]["art"], s["kalende"]["da"], s["kalende"]["anzahl"]), ("FLAT", 12, 30)); self.assertNotIn("FLAT", s["bilder"])
                # Waid startet erst nach dem Ende der Serie: Sie zählt trotzdem
                m.mithoerer = None; time.sleep(.3); stelle(); rundruf("AGENT_START_PROCESS", "Ok"); rundruf("AGENT_IMAGER_STATS", FRAME=20); kal(3)
                a = K.Aufraeumer(server.lies_stand, server.beende_kal); m.mithoerer = K.BEOBACHTET, a.pruefe
                time.sleep(.6); self.assertEqual(typ(), "DARK"); self.assertTrue(weg()); self.assertEqual(typ(), "LIGHT"); self.assertNotIn("kalende", server.lies_stand())
                # nie gestartet: Die alte Bilderzahl gilt nicht
                kal(4, n=15); self.assertTrue(weg()); self.assertEqual(server.lies_stand()["kalende"]["da"], 0)
                # während einer Sequenz und einer laufenden Messung passiert nichts
                welt[K.SEQUENZ] = ["Switch", "Ok", {"STATE": False}]; self.assertTrue(self.warte(lambda: True)); time.sleep(.3); rundruf("SEQUENCE_STATE", "Busy", g=K.SEQUENZ[0])
                kal(5, messung=True); stelle("FLAT", 1, .5, "M31"); server.aendere_stand({"kal": {**server.lies_stand()["kal"], "art": "FLAT"}}); time.sleep(1.6); self.assertEqual(typ(), "FLAT")
                rundruf("SEQUENCE_STATE", "Ok", g=K.SEQUENZ[0]); self.assertTrue(weg()); self.assertEqual((typ(), welt[K.SERIE][2]["COUNT"]), ("LIGHT", 60)); self.assertNotIn("kalende", server.lies_stand())
                # Unsinn im Stand hält nichts auf und legt den Mitschreiber nicht lahm
                server.aendere_stand({"kal": {"art": ["x"], "anzahl": "viele"}}); self.assertTrue(weg()); self.assertTrue(m.verbunden)
                # eine neue Serie wird nicht vom Ende der alten gelöscht
                m.mithoerer = None; time.sleep(.2); kal(7); server.beende_kal(6, None); self.assertEqual(server.lies_stand()["kal"]["um"], 7)
        finally:
            K.TAKT, K.RUHE, K.START, K.MESSUNG, K.NOCHMAL = alt; server.aendere_stand({"kal": None, "bilder": None, "kalende": None})

    def test_mitteilungen(self):
        """Einstellungen, Versand an einen nachgebauten Pushover-Dienst und die Störungen, die etwas auslösen."""
        import http.server, stat, types, mitteilungen as M
        post, antwort = [], [200, {"status": 1, "receipt": "r1"}]
        class Push(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                post.append((self.path, {k: v[0] for k, v in urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode()).items()}))
                t = json.dumps(antwort[1]).encode(); self.send_response(antwort[0]); self.send_header("Content-Length", str(len(t))); self.end_headers(); self.wfile.write(t)
            def log_message(self, *a): pass
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Push); threading.Thread(target=srv.serve_forever, daemon=True).start()
        alt = M.ADRESSE, M.MITTEILUNGEN, M.time, M.speicher.stand, z.SICHERUNG
        M.ADRESSE = f"http://127.0.0.1:{srv.server_port}"; z.SICHERUNG = tempfile.mkdtemp(); m = M.MITTEILUNGEN = M.Mitteilungen()
        uhr = [1000.0]; M.time = types.SimpleNamespace(monotonic=lambda: uhr[0], time=time.time); U, A = "u" * 30, "a" * 30
        def einst(d, **k): c, t = ruf_json("/mitteilungen", d, **k); return c, json.loads(t) if t.startswith("{") else t
        def titel(): m.verschicke(); r = [(f["title"], f["priority"]) for p, f in post if p == "/messages.json"]; post.clear(); return r
        try:
            self.assertEqual(einst({"an": True})[0], 409); self.assertIn("30 Buchstaben", einst({"nutzer": "kurz"})[1]["fehler"]); self.assertEqual(einst({"test": True})[0], 409)
            for d in ({"arten": {"x": "still"}}, {"arten": {"stern": "laut"}}, {"arten": 3}, {"token": 5}): self.assertEqual(einst(d)[0], 400)
            self.assertEqual(einst({"an": True}, Origin="http://boese.example")[0], 403); self.assertEqual(post, [])
            c, d = einst({"an": True, "nutzer": U, "token": A, "arten": {"meridian": "aus"}}); self.assertEqual((c, d["an"], d["nutzer"]), (200, True, True))
            t = ruf("/mitteilungen")[1]; self.assertNotIn(U, t); self.assertNotIn(A, t)
            self.assertEqual(stat.S_IMODE(os.stat(z.SICHERUNG + "/mitteilungen.json").st_mode), 0o600)
            self.assertTrue(M.Mitteilungen().an); self.assertEqual(einst({"arten": {}})[1]["nutzer"], True)  # leer lässt stehen
            self.assertEqual(einst({"test": True})[0], 200); self.assertEqual((post[0][0], post[0][1]["user"], post[0][1]["token"]), ("/messages.json", U, A)); post.clear()
            antwort[:] = [400, {"status": 0, "errors": ["application token is invalid"]}]; self.assertIn("App-Token stimmt nicht", einst({"test": True})[1]["fehler"]); post.clear(); antwort[:] = [200, {"status": 1, "receipt": "r1"}]
            # Störungen
            G, K, B, S = "Guider Agent", "Imager Agent", "Mount Agent", "Scripting Agent"; P = "AGENT_START_PROCESS"
            def e(state="Ok", **i): return {"state": state, "items": i, "soll": {}}
            w = {(K, P): e(EXPOSURE=False), (G, P): e("Busy", GUIDING=True), (K, "AGENT_IMAGER_STATS"): e(PHASE=3, FRAME=1), (K, "AGENT_IMAGER_BATCH"): e(EXPOSURE=60), (K, "CCD_FRAME_TYPE"): e(LIGHT=True),
                 (K, "CCD_LOCAL_MODE"): e(OBJECT="M31"), (G, "AGENT_GUIDER_STATS"): e(PHASE=0, FRAME=5, DRIFT_RA_S=.3, DRIFT_DEC_S=.3), (G, "CCD_LENS_FOV"): e(PIXEL_SCALE_WIDTH=.001), (B, "MOUNT_TRACKING"): e(ON=True, OFF=False),
                 (B, "MOUNT_SIDE_OF_PIER"): e(EAST=True, WEST=False), (B, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY"): e(DEC_JNOW=41, HA=20, TIME_TO_TRANSIT=4), (K, "FILTER_CCD_LIST"): e(NONE=False, Kamera=True)}
            ind = types.SimpleNamespace(werte=w, meldungen=[]); sp = [{"da": False}]; M.speicher.stand = lambda: sp[0]
            def lauf(sek, guide=.3, bild=True):
                for _ in range(int(sek)):
                    uhr[0] += 1
                    if guide is not None: i = w[G, "AGENT_GUIDER_STATS"]["items"]; i.update(FRAME=i["FRAME"] + 1, DRIFT_RA_S=guide, DRIFT_DEC_S=0); m.ereignis(ind, (G, "AGENT_GUIDER_STATS"))
                    if bild: w[K, "AGENT_IMAGER_STATS"]["items"]["FRAME"] += .01; m.ereignis(ind, (K, "AGENT_IMAGER_STATS"))
                    m.pruefe(w)
            def serie(an, zustand="Ok"): w[K, P] = e("Busy" if an else zustand, EXPOSURE=an)
            lauf(300); self.assertEqual(titel(), [])
            serie(True); lauf(300); self.assertEqual(titel(), [])
            ind.meldungen.append("Pausing and waiting for stars to reappear"); lauf(40, None); self.assertEqual(titel(), [("Leitstern verloren", "2")]); lauf(300, None); self.assertEqual(titel(), [])  # nur einmal
            lauf(50); self.assertEqual(titel(), []); lauf(30); m.verschicke(); self.assertEqual([p for p, _ in post], ["/receipts/r1/cancel.json", "/messages.json"]); self.assertEqual(post[1][1]["priority"], "-1"); post.clear()
            lauf(300, 4); self.assertEqual(titel(), [("Guiding schlecht oder aus", "1")]); lauf(300); self.assertEqual(titel(), [("Guiding schlecht oder aus", "-1")])
            w[B, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY"]["items"]["TIME_TO_TRANSIT"] = .2; lauf(5); self.assertEqual(titel(), [])  # steht auf aus
            w[B, "MOUNT_TRACKING"] = e(ON=False, OFF=True); lauf(30); self.assertEqual(titel(), [("Montierung in Gefahr", "2")]); w[B, "MOUNT_TRACKING"] = e(ON=True, OFF=False); lauf(90); post.clear(); m.verschicke(); post.clear()
            lauf(300, bild=False); self.assertEqual(titel(), [("Aufnahme steht oder bricht ab", "2")]); lauf(90); titel()
            w[K, "FILTER_CCD_LIST"] = e(NONE=True, Kamera=False); lauf(10); self.assertEqual(titel(), [("Gerät getrennt", "2")]); w[K, "FILTER_CCD_LIST"] = e(NONE=False, Kamera=True); lauf(90); titel()
            sp[0] = {"da": True, "verloren": {"medium": "sd"}}; lauf(3); self.assertEqual(titel(), [("Speicherziel ausgefallen oder voll", "2")]); sp[0] = {"da": False}; lauf(90); titel()
            # Flip: Die Serie ruht, das Guiding ist aus. Das ist kein Alarm, erst wenn er nicht zum Ende kommt
            L = B, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY"; w[K, "AGENT_PAUSE_PROCESS"] = e("Busy", PAUSE_AFTER_TRANSIT=True); w[G, P] = e(GUIDING=False); w[L]["items"]["HA"] = 23.9
            lauf(600, None, False); self.assertEqual(titel(), []); ind.meldungen.append("Meridian flip finished"); m.ereignis(ind, L); self.assertEqual(titel(), [])  # Meridian steht auf aus
            m.arten["meridian"] = "still"; ind.meldungen.append("Meridian flip finished"); m.ereignis(ind, L); self.assertEqual(titel(), [("Meridian und Flip", "-1")]); w[L]["items"]["HA"] = .4; lauf(590, None, False); self.assertEqual(titel(), []); lauf(80, None, False); self.assertEqual(titel(), [("Aufnahme steht oder bricht ab", "2")])
            m.arten["meridian"] = "aus"; w[K, "AGENT_PAUSE_PROCESS"] = e(PAUSE_AFTER_TRANSIT=False); w[G, P] = e("Busy", GUIDING=True); w[L]["items"]["HA"] = 20; lauf(90); titel(); ind.meldungen.append("Focusing failed"); m.ereignis(ind, L); self.assertEqual(titel(), [("Autofokus misslungen", "0")])
            # Sequenz, die nach einem Fehler aufräumt und dann mit „Ok“ endet
            serie(False); lauf(10); titel(); w[S, "SEQUENCE_STATE"] = e("Busy"); w[B, "MOUNT_PARK"] = e(PARKED=False); lauf(70); titel(); ind.meldungen += ["Meridian flip failed (due to slew failure)", "Recovered from failure at recovery point #1"]; lauf(3)
            self.assertEqual({x for x, _ in titel()}, {"Aufnahme steht oder bricht ab", "Montierung in Gefahr"}); w[B, "MOUNT_PARK"] = e(PARKED=True); w[S, "SEQUENCE_STATE"] = e("Ok"); lauf(10); m.verschicke(); t = [x[1]["message"] for x in post if x[1].get("title") == "Aufnahmen fertig"]; post.clear()
            self.assertEqual(t, ["Die Sequenz (M31) ist nach einem Fehler vorzeitig beendet. Die Montierung ist geparkt."]); m.flip = 0.0; del w[S, "SEQUENCE_STATE"]; lauf(90); m.verschicke(); post.clear(); serie(True); lauf(90); m.verschicke(); post.clear()
            # Ende: fertig, Fehler, selbst abgebrochen
            serie(False); lauf(10); self.assertEqual(titel(), [("Aufnahmen fertig", "0")])
            serie(True); lauf(90); serie(False, "Alert"); lauf(10); self.assertEqual(titel(), [("Aufnahme steht oder bricht ab", "2")])
            serie(True); lauf(90); w[K, "AGENT_ABORT_PROCESS"] = {**e("Busy", ABORT=True), "neu": True}; m.ereignis(ind, (K, "AGENT_ABORT_PROCESS")); serie(False, "Alert"); lauf(10); self.assertEqual(titel(), [])
            serie(True); lauf(20); serie(False); lauf(10); self.assertEqual(titel(), [])  # Probebild
            # Nach einem Abbruch führt die Montierung weiter nach: Auch ohne Aufnahme muss die Warnung am Meridian kommen, aber nur auf der falschen Seite
            texte = lambda: (m.verschicke(), [f.get("message", "") for _, f in post], post.clear())[1]
            w[B, "MOUNT_PARK"] = e(PARKED=False); w[B, "MOUNT_SIDE_OF_PIER"] = e(EAST=False, WEST=True); w[L]["items"].update(HA=23.9, TIME_TO_TRANSIT=1); serie(True); lauf(90); serie(False, "Alert"); lauf(10)
            self.assertEqual(texte(), ["Die Aufnahme (M31) ist mit einem Fehler abgebrochen. Die Montierung ist nicht geparkt und führt weiter nach."])
            w[L]["items"]["HA"] = .4; lauf(120); self.assertEqual(texte(), []); w[L]["items"]["HA"] = .6; lauf(120); self.assertEqual(texte(), ["Seit 36 min hinter dem Meridian, aber kein Flip."]); lauf(300); self.assertEqual(texte(), [])  # nur einmal
            w[B, "MOUNT_TRACKING"] = e(ON=False, OFF=True); w[B, "MOUNT_PARK"] = e(PARKED=True); lauf(90); self.assertIn("Wieder in Ordnung.", texte()); lauf(300); self.assertEqual(texte(), [])  # geparkt
            w[B, "MOUNT_TRACKING"] = e(ON=True, OFF=False); w[B, "MOUNT_SIDE_OF_PIER"] = e(EAST=True, WEST=False); lauf(300); self.assertEqual(texte(), [])  # schon geflippt
            m.arten["meridian"] = "still"; w[L]["items"].update(HA=23.8, TIME_TO_TRANSIT=.2); lauf(5); self.assertEqual(texte(), []); w[B, "MOUNT_SIDE_OF_PIER"] = e(EAST=False, WEST=True); lauf(5); self.assertEqual(texte(), ["Das Ziel geht in 12 min durch den Meridian."]); m.arten["meridian"] = "aus"
            w[B, "MOUNT_SIDE_OF_PIER"] = e(EAST=True, WEST=False); w[L]["items"].update(HA=20, TIME_TO_TRANSIT=4); lauf(90); texte()
            # Ohne Internet bleibt es liegen und kommt später, nach 15 min verfällt es
            M.ADRESSE, gut = "http://127.0.0.1:1", M.ADRESSE; m.melde("fertig", "x"); self.assertEqual(titel(), []); self.assertIn("nicht erreichbar", m.stand()["letzte"]["text"]); M.ADRESSE = gut; self.assertEqual(titel(), []); uhr[0] += 31; self.assertEqual(len(titel()), 1)
            m.melde("fertig", "x"); uhr[0] += 901; self.assertEqual(titel(), [])
            einst({"an": False}); m.melde("stern", "x"); self.assertEqual(titel(), []); self.assertIn('id="mitfenster"', ruf("/session")[1]); [self.assertIn(x, ruf(p)[1]) for p, x in (("/session", 'id="montfenster"'), ("/montierung.js", "parkIndigo"), ("/montierung.js", "MOUNT_PARK_SET"), ("/menue.js", 'data-mont="HIER"'), ("/menue.js", 'data-mont="HOMEPARK"'), ("/menue.js", 'data-mont="PARK"'), ("/menue.js", "/?parken"), ("/menue.js", "/?neu"))]; self.assertEqual(ruf_json("/session/stand", {"home": "west", "parkpos": {"HA": 6, "DEC": 90}})[0], 200); self.assertEqual(ruf_json("/session/stand", {"home": None, "parkpos": None})[0], 200); self.assertIn("Benutzerschlüssel", ruf("/mitteilungen.js")[1])
        finally: M.ADRESSE, M.MITTEILUNGEN, M.time, M.speicher.stand, z.SICHERUNG = alt; srv.shutdown(); srv.server_close()

    def test_nachtbericht(self):
        """Zahlen, Seite und Mitteilungstext einer erfundenen Nacht, dazu kaputte Zeilen, Stromausfall und fremder Text."""
        import beispielnacht as X, nachtbericht as N
        d = tempfile.mkdtemp(); pfad = X.schreibe(d); l = N.lies(pfad); w = N.werte_aus(l)
        self.assertEqual([(x["objekt"], x["anzahl"], x["sekunden"]) for x in w["ziele"]], [("M 81", 60, 7200), ("M 101", 55, 6600)]); self.assertEqual(w["sekunden"], 13800)
        self.assertEqual([x["datei"] for x in w["auffaellig"]], ["M81_021.fits", "M81_022.fits", "M101_041.fits"]); self.assertIn("unscharf, wenige Sterne", w["auffaellig"][0]["auffaellig"])
        self.assertEqual((len(w["fokus"]), len(w["flips"]), len(w["guiding"]), w["laeuft"], w["laeufe"][0]["ergebnis"], w["laeufe"][0]["umfang"]), (3, 1, 2, False, "abgebrochen", "115 Lights")); self.assertEqual(w["stoerungen"][0]["bis"] - w["stoerungen"][0]["t"], 420)
        t = N.kurz(w); self.assertTrue(t.startswith("M 81: 60 Lights, 2 h 00 min. M 101: 55 Lights, 1 h 50 min. Schärfe 3,"), t); self.assertIn("1 Störung.", t); self.assertIn("führt noch nach", t)
        s = N.seite("2026-03-14", l); self.assertIn("Nacht vom 14. auf den 15. März 2026", s); self.assertIn("nicht geparkt und führt nach", s); self.assertIn("von Hand beendet", s); self.assertNotIn("http", s); self.assertNotIn("nan", s)
        park = {"art": "montierung", "zustand": "geparkt", "t": l[-1]["t"] + 60}; self.assertNotIn("Achtung", N.kurz(N.werte_aus(l + [park])) + N.seite("2026-03-14", l + [park]))
        self.assertEqual([N.titel(x) for x in ("2026-04-30", "2026-12-31")], ["Nacht vom 30. April auf den 1. Mai 2026", "Nacht vom 31. Dezember 2026 auf den 1. Januar 2027"])
        # Angerissene Zeile, und ein Name, der wie HTML aussieht
        boese = "</script><img src=x onerror=1>"; bild = lambda t, **k: {"art": "bild", "t": t, "objekt": boese, "belichtung": 60, **k}
        with open(pfad, "a") as f: f.write('[1]\n{"zeit": 5, "art": "bild"}\n{"zeit": "2026-03-1')
        self.assertEqual(len(N.lies(pfad)), len(l)); s = N.seite("2026-03-14", [bild(1000, hfd_px=3), bild(1100, fehler=boese), bild(1200, hfd_px=3)]); self.assertNotIn("<img", s); self.assertIn(" px", s); self.assertEqual(s.count("</script>"), 2)
        for n in (0, 1): N.seite("2026-03-14", [bild(1000)] * n)
        # Strom weg: dieselbe Aufnahme zählt weiter, eine andere fängt neu an
        a = lambda t, o: {"art": "aufnahme_start", "t": t, "was": "Serie", "objekt": o, "anzahl": 500}
        w = N.werte_aus([a(0, "A"), bild(100), a(500, "A"), bild(600), a(900, "B"), {"art": "aufnahme_ende", "t": 1000, "ergebnis": "fertig", "bilder": 1}])
        self.assertEqual([(x["objekt"], x["von"], x["bis"], x["ergebnis"]) for x in w["laeufe"]], [("A", 0, 600, "unbekannt"), ("B", 900, 1000, "fertig")]); self.assertTrue(N.werte_aus([a(0, "A"), bild(100)])["laeuft"])
        for x in ((0, 0), (2.4, 2.41), (0, 1700), (-3, 5), (.5, .5)): r = N._stufen(*x); self.assertTrue(2 <= len(r) <= 6 and r[0] <= x[0] and r[-1] >= x[1] - 1e-6, (x, r))

    def test_nachtbericht_ausloeser(self):
        """Wann die Seite entsteht und wann Bescheid kommt: geparkt, ohne Parken, nach Neustart, beim Ausschalten."""
        import types, ereignisse as E, nachtbericht as N, mitteilungen as M
        alt = z.SICHERUNG, E.BUCH, M.speicher.stand, M.MITTEILUNGEN, N.time, M.speicher.kopiere; z.SICHERUNG = tempfile.mkdtemp(); b = E.BUCH = E.Buch(); M.speicher.stand = lambda *a, **k: {"protokolle": True}; uhr = [1000.0]; post, kopien = [], []
        N.time = types.SimpleNamespace(monotonic=lambda: uhr[0], time=time.time, strftime=time.strftime, localtime=time.localtime); M.speicher.kopiere = lambda: kopien.append(1); M.MITTEILUNGEN = types.SimpleNamespace(melde=lambda k, t, dazu=None: post.append((k, t, dazu)), verschicke=lambda: None)
        def neu(): r = N.Bericht(); b.mithoerer[:] = [r.hoere]; return r
        def warte(r, sek): uhr[0] += sek; r.pruefe()
        bild = lambda o="M 31": b.schreibe("bild", objekt=o, belichtung=60, hfd_px=3.0)
        try:
            r = neu(); r.adresse = "http://waid.local:8095"; self.assertIn("Noch gibt es keinen", r.zeige()); warte(r, 9999); self.assertEqual((r.naechte(), post), ([], []))
            b.schreibe("montierung", zustand="entparkt"); b.schreibe("aufnahme_start", was="Serie", objekt="M 31"); bild(); warte(r, 9999); self.assertEqual((r.naechte(), post), ([], [])); self.assertIn("lief beim letzten Eintrag noch", r.zeige())
            b.schreibe("aufnahme_ende", was="Serie", ergebnis="abgebrochen"); warte(r, 10); n = r.naechte(); self.assertEqual((len(n), post), (1, [])); bild(); warte(r, 10)
            with open(r._pfad(n[0])) as f: self.assertIn("<b>2</b><small>Lights", f.read())
            warte(r, 1700); self.assertEqual(post, []); warte(r, 100); self.assertEqual(len(post), 1); self.assertEqual(post[0][0], "bericht"); self.assertIn("M 31: 2 Lights", post[0][1]); self.assertTrue(post[0][2]["url"].endswith("/nachtbericht?nacht=" + n[0]))
            warte(r, 9999); r = neu(); warte(r, 9999); self.assertEqual(len(post), 1)  # kein zweites Mal, auch nicht nach einem Neustart
            b.schreibe("aufnahme_start", was="Serie", objekt="M 33"); bild("M 33"); b.schreibe("aufnahme_ende", was="Serie", ergebnis="fertig"); b.schreibe("montierung", zustand="geparkt"); warte(r, 290); self.assertEqual(len(post), 1); warte(r, 20); self.assertEqual(len(post), 2); self.assertIn("M 33: 1 Light,", post[1][1])
            # INDIGO verschwindet mitten in der Aufnahme und kommt nicht wieder
            b.schreibe("aufnahme_start", was="Serie", objekt="M 33"); bild("M 33"); b.schreibe("indigo", zustand="getrennt"); warte(r, 1700); self.assertEqual(len(post), 2); warte(r, 200); self.assertEqual(len(post), 3)
            r = neu(); bild(); r.schliesse_ab(False); self.assertEqual((len(post), len(kopien)), (3, 1)); r.schliesse_ab(True); self.assertEqual((len(post), len(kopien)), (4, 2)); r.schliesse_ab(True); self.assertEqual(len(post), 4)
            # Ein Fehler hält das Ausschalten nicht auf, alte Nächte melden sich nicht, fremde Namen gibt es nicht
            r.schreibe = lambda: 1 / 0
            with contextlib.redirect_stderr(io.StringIO()): r.schliesse_ab(True)
            import beispielnacht; beispielnacht.schreibe(z.SICHERUNG, (2020, 1, 1)); os.utime(os.path.join(b.ordner(), "ereignisse_2020-01-01.jsonl"), (1577900000, 1577900000)); r = neu(); r.schreibe(); r.melde(); self.assertEqual((len(post), r.naechte()[0]), (4, "2020-01-01")); self.assertIn("Nacht davor", r.zeige()); self.assertIn("Nacht danach", r.zeige("2020-01-01"))
            for x in ("../x", "2020-01-01\n", "2020-01-02", ""): self.assertRaises(z.Fehler, r.zeige, x)
        finally: z.SICHERUNG, E.BUCH, M.speicher.stand, M.MITTEILUNGEN, N.time, M.speicher.kopiere = alt

    def test_ereignisbuch(self):
        """Eine Nacht im Ereignisbuch: Aufnahme, Bilder, Autofokus, Guiding, Flip, Störung, und was nicht aufgeschrieben wird."""
        import datetime, ereignisse as E, mitteilungen as M, bildkontrolle as B, types
        alt = z.SICHERUNG, E.BUCH, M.speicher.stand, M.time, B.subprocess.run, M.kuehlung.RAMPE; rampe = {"laeuft": False}; M.kuehlung.RAMPE = types.SimpleNamespace(stand=lambda: rampe); z.SICHERUNG = tempfile.mkdtemp(); b = E.BUCH = E.Buch(); m = M.Mitteilungen(); sp = [{"da": False}]; M.speicher.stand = lambda: sp[0]
        uhr = [1000.0]; M.time = types.SimpleNamespace(monotonic=lambda: uhr[0], time=time.time); K, G, A, P = M.KAMERA, M.GUIDER, M.MONTIERUNG, M.START
        def zeilen():
            r = []
            for n in sorted(os.listdir(b.ordner())) if os.path.isdir(b.ordner()) else ():
                self.assertTrue(E.NAME.fullmatch(n))
                with open(os.path.join(b.ordner(), n), encoding="utf-8") as f: r += [json.loads(x) for x in f]
            shutil.rmtree(b.ordner(), ignore_errors=True)
            for x in r: self.assertIsNotNone(datetime.datetime.fromisoformat(x.pop("zeit")).tzinfo)
            return r
        def e(state="Ok", **i): return {"state": state, "items": i, "soll": {}}
        w = {}; ind = types.SimpleNamespace(werte=w, meldungen=[])
        def setze(g, n, x): w[g, n] = x; m.ereignis(ind, (g, n)); m.pruefe(w)
        def lauf(sek):
            for _ in range(sek): uhr[0] += 1; m.bild = uhr[0]; m.pruefe(w)
        try:
            # Beim Verbinden zählt nur, was gerade läuft oder gilt
            setze(K, "CCD_LOCAL_MODE", e(OBJECT="M 31")); setze(K, "AGENT_IMAGER_BATCH", e(EXPOSURE=60, COUNT=10)); setze(K, "FOCUSER_POSITION", e(POSITION=1200)); setze(K, P, e(EXPOSURE=False, FOCUSING=False)); setze(G, P, e()); setze(A, "MOUNT_PARK", e(PARKED=True)); setze(A, "MOUNT_TRACKING", e(ON=False)); r = zeilen()
            self.assertEqual([x["art"] for x in r], ["montierung"]); self.assertEqual(r[0]["zustand"], "geparkt")
            setze(A, "MOUNT_PARK", e("Busy", PARKED=False)); self.assertEqual(zeilen(), []); setze(A, "MOUNT_PARK", e(PARKED=False)); setze(A, "MOUNT_PARK", e(PARKED=False)); setze(A, "MOUNT_TRACKING", e(ON=True)); self.assertEqual([x["zustand"] for x in zeilen()], ["entparkt", "Nachführung an"])
            setze(G, P, e("Busy", GUIDING=True)); setze(K, P, e("Busy", EXPOSURE=False, FOCUSING=True)); setze(K, P, e(EXPOSURE=False, FOCUSING=False)); self.assertEqual([(x["art"], x["zustand"], x.get("position")) for x in zeilen()], [("guiding", "start", None), ("autofokus", "start", 1200), ("autofokus", "fertig", 1200)])
            setze(K, P, e("Busy", EXPOSURE=False, FOCUSING=True)); ind.meldungen.append("Focusing failed"); setze(K, P, e("Busy", EXPOSURE=False, FOCUSING=False)); setze(K, P, e("Busy", FOCUSING=True)); setze(K, P, e(FOCUSING=False)); self.assertEqual([x["zustand"] for x in zeilen()], ["start", "fehler", "start", "fertig"])
            # Serie mit Störung, Flip und neuem Objekt
            setze(K, P, e("Busy", EXPOSURE=True)); self.assertEqual(zeilen(), [{"art": "aufnahme_start", "was": "Serie", "objekt": "M 31", "belichtung": 60, "anzahl": 10}])
            m.arten["montierung"] = "aus"; setze(A, "MOUNT_TRACKING", e(ON=False, OFF=True)); w[K, "AGENT_IMAGER_STATS"] = e(PHASE=3, FRAME=4); w[K, "CCD_FRAME_TYPE"] = e(LIGHT=True); lauf(30); r = zeilen(); self.assertEqual([(x["art"], x.get("kennung")) for x in r], [("montierung", None), ("stoerung", "montierung")])  # auch wenn die Mitteilung aus ist
            setze(A, "MOUNT_TRACKING", e(ON=True, OFF=False)); lauf(90); self.assertEqual([x["art"] for x in zeilen()], ["montierung", "entwarnung"])
            for t in ("Meridian flip started", "Meridian flip finished"): ind.meldungen.append(t); m.ereignis(ind, (K, P))
            setze(K, "CCD_LOCAL_MODE", e(OBJECT="M 33")); self.assertEqual([(x["art"], x.get("zustand"), x.get("objekt")) for x in zeilen()], [("flip", "start", None), ("flip", "fertig", None), ("objekt", None, "M 33")])
            setze(K, P, e(EXPOSURE=False)); lauf(6); self.assertEqual(zeilen(), [{"art": "aufnahme_ende", "was": "Serie", "objekt": "M 33", "ergebnis": "fertig", "minuten": 2.0, "bilder": 4}])
            setze(K, P, e("Busy", EXPOSURE=True)); lauf(3); setze(K, M.ABBRUCH, {**e("Busy"), "neu": True}); setze(K, P, e("Alert", EXPOSURE=False)); lauf(6); self.assertEqual(zeilen()[-1]["ergebnis"], "abgebrochen")
            setze(K, P, e("Busy", EXPOSURE=True)); lauf(3); setze(K, P, e("Alert", EXPOSURE=False)); lauf(6); self.assertEqual(zeilen()[-1]["ergebnis"], "fehler")
            rampe.update(laeuft=True, phase="kuehlt", text="Kühlt auf −10 °C."); lauf(3); rampe.update(laeuft=False, phase="fertig", text="Fertig."); lauf(3); self.assertEqual([(x["art"], x["zustand"]) for x in zeilen()], [("kuehlung", "start"), ("kuehlung", "fertig")])
            # Bilder: gemessen, misslungen, verdrängt. Im Verlauf der Bildkontrolle bleibt vom Stand der Anlage nichts
            k = B.Kontrolle(); k.umstand = lambda: {"objekt": "M 33", "rms": .5, "sensor": -10, "indigo": True}; k.bei_bild = b.bild; jetzt = int(time.time() * 1000)
            v = {B.START: e("Busy", EXPOSURE=True), (K, "CCD_FRAME_TYPE"): e(LIGHT=True), (K, "AGENT_IMAGER_BATCH"): e(EXPOSURE=60), (K, "CCD_LENS_FOV"): e(PIXEL_SCALE_WIDTH=1 / 3600)}
            def fertig():
                for s in ("Busy", "Ok"): v[B.BILD] = e(s, IMAGE="/blob/0x1.fits"); k.ereignis(v, B.BILD, 100.0)
            aus = [types.SimpleNamespace(returncode=0, stdout=b'{"groesse": 3.5, "sterne": 900, "himmel": 300}', stderr=b"")]; B.subprocess.run = lambda *a, **k: aus[0]
            fertig(); self.assertEqual(zeilen(), []); k.rechne(); self.assertEqual(zeilen(), [{"art": "bild", "objekt": "M 33", "belichtung": 60, "hfd_px": 3.5, "hfd_bogensekunden": 3.5, "sterne": 900, "himmel": 300, "rms": .5, "sensor": -10}]); self.assertFalse({"umstand", "rms", "fehler"} & set(k.bilder[-1]))
            # Bilder des Flip-Tests entstehen bei Tag mit Deckel und zählen nicht
            v[K, "CCD_LOCAL_MODE"] = e(OBJECT="Flip-Test"); fertig(); self.assertIsNone(k.auftrag); v[K, "CCD_LOCAL_MODE"] = e(OBJECT="M 33")
            # Dateiname und Filtername gehören zum Bild, ein alter Name nicht
            v[B.FILTER] = e(SLOT_2=True); v[B.RAD] = e(SLOT_NAME_1="Ha", SLOT_NAME_2="L-Pro")
            for name, wann, soll in (("/bilder/M33_001.fits", 98.0, "M33_001.fits"), (None, 0, None), ("/bilder/alt.fits", 80.0, None), ("None", 99.0, None)):
                if name: v[B.DATEI] = e(FILE=name); k.ereignis(v, B.DATEI, wann)
                fertig(); k.rechne(); r = zeilen(); self.assertEqual((r[0].get("datei"), r[0]["filter"]), (soll, "L-Pro"), name)
            fertig(); fertig(); r = zeilen(); self.assertEqual(len(r), 1); self.assertIn("zu schnell", r[0]["fehler"])
            aus[0] = types.SimpleNamespace(returncode=1, stdout=b"", stderr=b"kaputt")
            with contextlib.redirect_stderr(io.StringIO()): k.rechne()
            r = zeilen(); self.assertEqual((len(r), r[0]["fehler"], r[0]["rms"]), (1, "ließ sich nicht messen", .5))
            # Von Mittag bis Mittag, höchstens BEHALTE Nächte, und ausgeschaltet nichts
            for t in ((2026, 3, 5, 23), (2026, 3, 6, 11), (2026, 3, 6, 13)): b.schreibe("waid", datetime.datetime(*t).timestamp())
            self.assertEqual(sorted(os.listdir(b.ordner())), ["ereignisse_2026-03-05.jsonl", "ereignisse_2026-03-06.jsonl"])
            for i in range(E.BEHALTE + 5): b.schreibe("waid", datetime.datetime(2026, 5, 1, 20).timestamp() + i * 86400)
            self.assertEqual(len(os.listdir(b.ordner())), E.BEHALTE); self.assertNotIn("ereignisse_2026-03-05.jsonl", os.listdir(b.ordner())); zeilen()
            sp[0] = {"da": True, "protokolle": False}; b.schreibe("waid"); self.assertEqual(zeilen(), []); sp[0] = {"da": False}
            z.SICHERUNG = "/dev/null"; f = io.StringIO()
            with contextlib.redirect_stderr(f): b.schreibe("waid"); b.schreibe("waid")
            self.assertEqual(f.getvalue().count("Ereignisbuch"), 1)  # klagt einmal, wirft nichts
        finally: z.SICHERUNG, E.BUCH, M.speicher.stand, M.time, B.subprocess.run, M.kuehlung.RAMPE = alt

    def test_hausmelder(self):
        """Home Assistant über MQTT: Anmeldung, Erkennung, Werte, Meldungen, letzter Wille und geplantes Ausschalten, gegen einen nachgebauten Broker."""
        import hausmelder as H, mitteilungen as M, stat, types
        pakete, leitungen, code, taub = [], [], [0], []
        class Broker(socketserver.BaseRequestHandler):
            def handle(self):
                leitungen.append(self.request); f = self.request.makefile("rb")
                try:
                    while kopf := f.read(1):
                        n = schub = 0
                        while True:
                            b = f.read(1)[0]; n |= (b & 127) << schub; schub += 7
                            if b < 128: break
                        r = f.read(n); pakete.append((kopf[0], r))
                        if kopf[0] == 0x10: self.request.sendall(bytes([0x20, 2, 0, code[0]]))
                        if kopf[0] == 0xC0: self.request.sendall(b"\xd0\0")
                        if kopf[0] & 0xF6 == 0x32 and not taub: l = 2 + struct.unpack("!H", r[:2])[0]; self.request.sendall(b"\x40\2" + r[l:l + 2])
                except (OSError, IndexError): pass
        srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Broker); srv.daemon_threads = True; threading.Thread(target=srv.serve_forever, daemon=True).start()
        def themen():
            r = {}
            for k, b in list(pakete):
                if k >> 4 == 3: n = struct.unpack("!H", b[:2])[0]; r.setdefault(b[2:2 + n].decode(), []).append((k & 1, b[2 + n + (k & 6):].decode()))
            return r
        def warte(f):
            for _ in range(100):
                if f(): return True
                time.sleep(.05)
            return False
        alt = H.MELDER, M.MITTEILUNGEN, H.TAKT, z.SICHERUNG; z.SICHERUNG = tempfile.mkdtemp(); H.TAKT = .1; h = H.MELDER = H.Melder(); m = M.MITTEILUNGEN = M.Mitteilungen()
        def einst(**ha): c, t = ruf_json("/mitteilungen", {"ha": ha}); return c, json.loads(t) if t.startswith("{") else t
        ein = {"an": True, "host": "127.0.0.1", "port": srv.server_address[1], "nutzer": "waid", "passwort": "geheim"}
        try:
            h.starte()
            for d in ({"host": 5}, {"passwort": "x" * 201}): self.assertEqual(einst(**d)[0], 400)
            self.assertIn("Port", einst(port=0)[1]["fehler"]); self.assertIn("Adresse", einst(an=True)[1]["fehler"])
            code[0] = 5; self.assertIn("Passwort stimmen nicht", einst(**ein)[1]["fehler"]); self.assertFalse(h.d["an"]); code[0] = 0; pakete.clear()
            c, d = einst(**ein); self.assertEqual((c, d["ha"]["an"], d["ha"]["passwort"]), (200, True, True)); self.assertNotIn("geheim", ruf("/mitteilungen")[1])
            self.assertEqual(stat.S_IMODE(os.stat(z.SICHERUNG + "/hausmelder.json").st_mode), 0o600)
            self.assertTrue(warte(lambda: "waid/status" in themen())); t = themen()
            an = [b for k, b in pakete if k == 0x10][-1]; self.assertEqual((an[:7], an[7]), (b"\0\4MQTT\4", 0xE6)); self.assertIn(b"\0\x0bwaid/status\0\7offline\0\4waid\0\6geheim", an)
            erk = {k: json.loads(v[0][1]) for k, v in t.items() if k.startswith("homeassistant/")}; self.assertEqual(len(erk), len(H.WERTE) + 3); self.assertEqual(len({e["unique_id"] for e in erk.values()}), len(erk))
            self.assertEqual(erk["homeassistant/binary_sensor/waid/verbunden/config"]["payload_off"], "offline"); self.assertNotIn("availability_topic", erk["homeassistant/binary_sensor/waid/verbunden/config"])
            self.assertEqual((t["waid/status"], t["waid/betrieb"]), ([(1, "online")], [(1, "an")])); w = json.loads(t["waid/zustand"][0][1]); self.assertEqual(set(w), {k for k, *_ in H.WERTE}); self.assertEqual((w["indigo"], w["aufnahme"], w["stoerung"]), (False, None, "Keine"))
            K, G, B = M.KAMERA, M.GUIDER, M.MONTIERUNG; p = lambda s, **i: {"state": s, "items": i}
            m.ind = types.SimpleNamespace(werte={M.SEQUENZ: p("Busy"), (K, M.START): p("Busy", EXPOSURE=True), (G, M.START): p("Busy"), M.STATS: p("Ok", RMSE_RA_S=.3, RMSE_DEC_S=.4), (K, "AGENT_IMAGER_STATS"): p("Ok", FRAME=7, FRAMES=60),
                (K, "CCD_LOCAL_MODE"): p("Ok", OBJECT="M 31"), (B, "MOUNT_TRACKING"): p("Ok", ON=True), M.LAGE: p("Ok", TIME_TO_TRANSIT=1.5), (B, "MOUNT_SIDE_OF_PIER"): p("Ok", WEST=True, EAST=False)})
            m.akt = {("stern", "x"): {"gemeldet": True, "text": "Seit 30 s keine Messung."}, ("kamera", "y"): {"gemeldet": False, "text": "noch nicht"}}
            self.assertTrue(warte(lambda: '"M 31"' in themen()["waid/zustand"][-1][1])); w = json.loads(themen()["waid/zustand"][-1][1])
            self.assertEqual([w[k] for k in ("indigo", "aufnahme", "sequenz", "guiding", "rms", "bild", "meridian", "pier", "gestoert", "stoerung", "geparkt")], [True, True, True, True, .5, "7 von 60", 90, "West", True, "Seit 30 s keine Messung.", None])
            m.melde("stern", "weg"); self.assertTrue(warte(lambda: "waid/meldung" in themen())); r, t = themen()["waid/meldung"][0]; self.assertEqual((r, json.loads(t)), (0, {"event_type": "stern", "titel": "Leitstern verloren", "text": "weg", "typ": "dringend"})); self.assertTrue(warte(lambda: not h.schlange))  # erst bestätigt ist sie weg
            n = len(leitungen); leitungen[-1].shutdown(socket.SHUT_RDWR); self.assertTrue(warte(lambda: h.fehler or h.leitung is None)); h.neu.set(); self.assertTrue(warte(lambda: len(leitungen) > n and h.leitung))  # verbindet sich wieder
            # Der Broker bestätigt nicht und die Leitung reißt ab: Die Meldung kommt über die nächste, und danach nicht noch einmal
            m_ = lambda: len(themen()["waid/meldung"]); self.assertEqual(m_(), 1); taub.append(1); m.melde("stern", "wieder weg"); self.assertTrue(warte(lambda: m_() == 2)); time.sleep(.3); self.assertEqual((m_(), len(h.schlange)), (2, 1))
            taub.clear(); n = len(leitungen); leitungen[-1].shutdown(socket.SHUT_RDWR); self.assertTrue(warte(lambda: h.fehler or h.leitung is None)); h.neu.set(); self.assertTrue(warte(lambda: m_() == 3 and not h.schlange)); self.assertEqual(json.loads(themen()["waid/meldung"][2][1])["text"], "wieder weg")
            h.melde_ab("heruntergefahren"); self.assertTrue(warte(lambda: themen()["waid/betrieb"][-1][1] == "heruntergefahren"))
            self.assertEqual(einst(nutzer="anders")[1]["ha"]["passwort"], False)  # das Passwort geht nicht mit einem anderen Benutzer mit
            einst(an=False); self.assertTrue(warte(lambda: h.leitung is None and themen()["waid/status"][-1][1] == "offline")); self.assertFalse(H.Melder().d["an"])
        finally: h.aus.set(); h.neu.set(); H.MELDER, M.MITTEILUNGEN, H.TAKT, z.SICHERUNG = alt; srv.shutdown(); srv.server_close()

    def test_status(self):
        """Die Statusseite: Ampel nach Ernst der Lage, nie grün ohne frische Werte, und wie die letzte Aufnahme ausging."""
        import types, bildkontrolle as B, mitteilungen as M, status as S
        alt = M.MITTEILUNGEN, B.KONTROLLE, M.kuehlung.RAMPE, M.ereignisse.BUCH, z.SICHERUNG; z.SICHERUNG = tempfile.mkdtemp(); M.ereignisse.BUCH = M.ereignisse.Buch(); m = M.MITTEILUNGEN = M.Mitteilungen()
        rampe = {"laeuft": False}; M.kuehlung.RAMPE = types.SimpleNamespace(stand=lambda: rampe); B.KONTROLLE = types.SimpleNamespace(bilder=[])
        def d(): c, t = ruf("/status/daten"); self.assertEqual(c, 200); return json.loads(t)
        def a(): x = d(); return x["farbe"], x["titel"]
        K, G, L = M.KAMERA, M.GUIDER, M.MONTIERUNG; p = lambda s="Ok", **i: {"state": s, "items": i}
        try:
            self.assertIn('id="ampel"', ruf("/status")[1]); x = d(); self.assertEqual((x["farbe"], x["titel"], x["aufnahme"], x["letztes"]), ("achtung", "INDIGO fehlt", None, None))
            w = {(K, M.START): p("Busy", EXPOSURE=True), (K, "AGENT_IMAGER_STATS"): p(FRAME=7, FRAMES=60, EXPOSURE=30), (K, "AGENT_IMAGER_BATCH"): p(EXPOSURE=120), (K, "CCD_LOCAL_MODE"): p(OBJECT="M 31"), (G, M.START): p("Busy"), (L, "MOUNT_TRACKING"): p(ON=True)}
            m.ind, m.takt = types.SimpleNamespace(werte=w), time.monotonic(); x = d(); self.assertEqual((x["farbe"], x["titel"], x["objekt"], x["bild"]), ("gut", "Alles läuft", "M 31", "7 von 60"))
            self.assertAlmostEqual(x["fertig"] - time.time() * 1000, (53 * 120 + 30) * 1000, delta=2000)
            w[M.SEQUENZ] = p("Busy", EXPOSURE=600, EXPOSURE_TOTAL=7800); self.assertAlmostEqual(d()["fertig"] - time.time() * 1000, 7200e3, delta=2000)
            w[K, "AGENT_IMAGER_STATS"]["items"]["FRAMES"] = None; w[M.SEQUENZ]["items"]["EXPOSURE_TOTAL"] = None; self.assertIsNone(d()["fertig"])
            # Hinweis, Warnung, Störung. Noch nicht Gemeldetes zählt nicht, und eine abgeschaltete Mitteilung ändert nichts
            m.arten["stern"] = "aus"; m.akt = {("meridian", "x"): {"gemeldet": True, "text": "Bald Meridian."}, ("stern", "y"): {"gemeldet": False, "text": "noch nicht"}}; x = d(); self.assertEqual((x["farbe"], x["zeilen"]), ("gut", ["Bald Meridian."]))
            m.akt["guiding", "z"] = {"gemeldet": True, "text": "Guiding schlecht."}; self.assertEqual(a(), ("achtung", "Achtung")); m.akt["stern", "y"]["gemeldet"] = True; x = d(); self.assertEqual((x["farbe"], x["zeilen"]), ("stoerung", ["noch nicht", "Guiding schlecht.", "Bald Meridian."]))
            # Hängt die Beobachtung oder fehlt INDIGO, bleibt kein alter Wert stehen
            m.akt = {}; m.takt -= S.STILL + 1; x = d(); self.assertEqual((x["farbe"], x["titel"], x["objekt"], x["fertig"]), ("achtung", "INDIGO fehlt", None, None)); m.akt = {"indigo": {"gemeldet": True, "text": "Seit über 1 min weg."}}; self.assertEqual(a(), ("stoerung", "Störung")); m.akt = {}
            # Nach der Aufnahme
            del w[M.SEQUENZ]; m.takt = time.monotonic() + 1000
            def lauf(ende, sek=90, abbruch=False):
                w[K, M.START] = p("Busy", EXPOSURE=True); m._aufnahme(w, 1000.0); self.assertIsNone(m.ausgang)
                if abbruch: m.abbruch[K] = 1050.0
                w[K, M.START] = p(ende, EXPOSURE=False); m._aufnahme(w, 1000.0 + sek); self.assertEqual(a()[1], "Alles läuft"); m._aufnahme(w, 1006.0 + sek); return a()
            self.assertEqual(lauf("Ok"), ("gut", "Fertig")); self.assertEqual(lauf("Alert"), ("stoerung", "Abgebrochen")); self.assertIn("(M 31) wurde mit einem Fehler", d()["zeilen"][0]); self.assertTrue(d()["um"])
            self.assertEqual(lauf("Alert", abbruch=True), ("ruhe", "Angehalten")); rampe.update(laeuft=True, text="Wärmt auf."); self.assertEqual(d()["zeilen"], ["Wärmt auf."]); rampe["laeuft"] = False
            self.assertEqual(lauf("Ok", 10), ("ruhe", "Bereit")); lauf("Alert"); m.ausgang["um"] -= S.GILT + 1; self.assertEqual(a(), ("ruhe", "Bereit"))  # gestern
            t = int(time.time() * 1000); B.KONTROLLE.bilder = [{"t": t, "groesse": 2.5, "masstab": 1.2, "sterne": 900}]; self.assertEqual(d()["letztes"], {"um": t, "groesse": 3.0, "einheit": "″", "sterne": 900})
            B.KONTROLLE.bilder = [{"t": t, "groesse": None, "sterne": 0}]; self.assertIsNone(d()["letztes"]["groesse"]); B.KONTROLLE.bilder = [{"t": t - S.GILT - 1}]; self.assertIsNone(d()["letztes"])
        finally: M.MITTEILUNGEN, B.KONTROLLE, M.kuehlung.RAMPE, M.ereignisse.BUCH, z.SICHERUNG = alt

    def test_routen(self):
        """Jede Route weist ab, was nicht passt, und jede Datei, die eine Seite lädt, wird auch ausgeliefert."""
        def roh(pfad, d, **kopf):
            try:
                with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, d, {"Origin": BASIS, **kopf})) as r: return r.status, r.read().decode()
            except urllib.error.HTTPError as e:
                with e: return e.code, e.read().decode()
        self.assertGreater(len(server.POST), 10); self.assertGreater(len(server.GET), 20)
        for pfad, route in server.POST.items():
            with self.subTest(pfad):
                self.assertEqual(roh(pfad, b"{}", Origin="http://boese.example")[0], 403)
                self.assertEqual(roh(pfad, b"")[0], 400)
                if route.grenze < 1e6:
                    # Waid weist ab, ohne den Rest zu lesen. Ist der Körper groß, reißt dabei manchmal die Leitung, bevor die 400 ankommt.
                    try: c = roh(pfad, b"x" * (route.grenze + 1))[0]
                    except urllib.error.URLError as e: self.assertIsInstance(e.reason, (ConnectionResetError, BrokenPipeError)); c = 400
                    except ConnectionResetError: c = 400
                    self.assertEqual(c, 400)
                if not route.mit_frage: self.assertEqual(roh(pfad + "?a=1", b"{}")[0], 400)
                if route.lies is server.lies_json:
                    for d in (b"[]", b"5", b"null", b"{kaputt", b"\xff"): c, t = roh(pfad, d); self.assertEqual(c, 400, d); self.assertIn("Ungültige Anfrage.", t)
        self.assertEqual(roh("/gibtsnicht", b"{}")[0], 400); self.assertEqual(ruf("/gibtsnicht")[0], 404)
        for pfad in server.STATISCH:
            with urllib.request.urlopen(BASIS + pfad) as r: self.assertTrue(r.read(), pfad)
        for name in ("session.html", "anmelden.html", "status.html"):
            for x in re.findall(r'(?:src|href)="(/[\w.-]+\.\w+)"', server.datei(name)): self.assertIn(x, server.STATISCH)
        self.assertEqual({p for p in server.zugang.OFFEN} - set(server.STATISCH), {"/anmelden"})
        for x in server.SEITEN: self.assertIn(x, server.GET)
        # ein Dateiname, der kein UTF-8 ist, darf die Antwort nicht verhindern
        alt = server.GET["/rechner"]; server.GET["/rechner"] = server.Route(lambda a, q: {"name": "ä\udcff"})
        try: self.assertEqual(json.loads(ruf("/rechner")[1]), {"name": "ä\udcff"})
        finally: server.GET["/rechner"] = alt

    def test_panorama(self):
        """Hochladen, Drehen und Löschen. Kaputtes und Fremdes ändert nichts."""
        alt, z.SICHERUNG = z.SICHERUNG, tempfile.mkdtemp()
        def roh(pfad, d, **kopf):
            try:
                with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, d, {"Origin": BASIS, **kopf})) as r: return r.status, r.read(), r.headers
            except urllib.error.HTTPError as e:
                with e: return e.code, e.read(), e.headers
        stand = lambda: json.loads(ruf("/panorama")[1])
        try:
            self.assertEqual(stand(), {"da": False}); self.assertEqual(ruf("/panorama/bild")[0], 404); self.assertEqual(ruf_json("/panorama", {"dreh": 5})[0], 409)
            png, webp = b"\x89PNG\r\n\x1a\n" + b"x" * 70000, b"RIFF1234WEBPVP8 "
            for d, q in ((b"<svg/>", ""), (png, "?dreh=nan"), (png, "?dreh=400"), (png, "?oben=-10&unten=10"), (png, "?dreh=x")): self.assertEqual(roh("/panorama/bild" + q, d)[0], 409, q)
            self.assertEqual(roh("/panorama/bild", png, Origin="http://boese.example")[0], 403); self.assertFalse(stand()["da"])
            self.assertEqual(roh("/panorama/bild?dreh=90", png)[0], 200); s = stand(); self.assertEqual((s["da"], s["dreh"], s["oben"], s["unten"]), (True, 90, 90, -90))
            c, d, k = roh("/panorama/bild?v=1", None); self.assertEqual((c, d, k["Content-Type"]), (200, png, "image/png")); self.assertIn("private", k["Cache-Control"])
            self.assertEqual(os.stat(z.SICHERUNG + "/panorama.bild").st_mode & 0o777, 0o600)
            self.assertEqual(ruf_json("/panorama", {"dreh": 91.5})[0], 200); self.assertEqual(stand(), {**s, "dreh": 91.5})
            for d in ({}, [], {"dreh": None}, {"dreh": 999}): self.assertIn(ruf_json("/panorama", d)[0], (400, 409)); self.assertEqual(stand()["dreh"], 91.5)
            self.assertEqual(roh("/panorama/bild?dreh=0", webp)[0], 200); self.assertEqual(roh("/panorama/bild", None)[2]["Content-Type"], "image/webp")
            self.assertEqual(ruf_json("/panorama", {"was": "weg"})[0], 200); self.assertFalse(stand()["da"]); self.assertEqual(os.listdir(z.SICHERUNG), [])
        finally: z.SICHERUNG = alt
        for x in ('id="panofenster"', "/panorama.js", 'id="panoauf"'): self.assertIn(x, ruf("/")[1])
        self.assertIn("export class Himmel", ruf("/himmel3d.js")[1])

    def test_nullen(self):
        """Montierung nullen: Datei und Fenster sind da, der Zwischenstand übersteht ein Neuladen."""
        self.assertIn('id="nullfenster"', ruf("/session")[1]); self.assertIn("MOUNT_ALIGNMENT_RESET", ruf("/neustart.js")[1]); self.assertIn("NULLEN.vergleiche", ruf("/polar.js")[1]); self.assertIn("paIdeal", ruf("/polar.js")[1]); self.assertIn("/?nullen", ruf("/menue.js")[1]); self.assertIn('id="pafahren"', ruf("/session")[1])
        n = {"schritt": 2, "mont": "Mount SynScan", "wahl": [["Mount Agent", "FILTER_MOUNT_LIST", "Mount SynScan"]], "direkt": [], "zeit": 1}
        self.assertEqual(ruf_json("/session/stand", {"nullen": n, "genullt": 5})[0], 200); self.assertEqual(json.loads(ruf("/session/stand")[1])["nullen"], n)
        self.assertEqual(ruf_json("/session/stand", {"nullen": 3})[0], 400); self.assertEqual(ruf_json("/session/stand", {"nullen": None, "genullt": None})[0], 200)

    def test_abweichung(self):
        """Plate Solve gegen Montierung: gemessen wird vor dem Sync, der erste seit dem Verbinden bleibt stehen, SynScan mit Schrittzähler."""
        import abweichung as A, bildkontrolle as B, telescopius
        stand, buch = {}, []; ind = telescopius.Indigo.__new__(telescopius.Indigo); ind.puffer, ind.werte, ind.meldungen, ind.rest = "", {}, [], b""
        a = A.Abweichung(lambda: dict(stand), lambda teil: [stand.pop(k, None) if v is None else stand.__setitem__(k, v) for k, v in teil.items()], lambda art, **w: buch.append((art, w)))
        k = B.Kontrolle(); k.abweichung = a; ind.bei = lambda f: k._hoere(ind.werte, f)
        def sende(g, n, state="Ok", neu=False, **i): ind._nimm(json.dumps({("def" if neu else "set") + "NumberVector": {"device": g, "name": n, "state": state, "items": [{"name": x.replace("_leer", " "), "value": v} for x, v in i.items()]}}).encode())
        M, P, W = "Mount Agent", "Platesolver Agent", "AGENT_PLATESOLVER_WCS"
        def verbinde(name):
            ind.werte.clear(); a.neu()
            sende(M, "FILTER_MOUNT_LIST", neu=True, NONE=False, **{name: True}); sende(M, "MOUNT_EQUATORIAL_COORDINATES", neu=True, RA=5.2, DEC=20.5); sende(M, "MOUNT_SIDE_OF_PIER", neu=True, EAST=False, WEST=True)
            sende(M, "MOUNT_GEOGRAPHIC_COORDINATES", neu=True, LATITUDE=50.0); sende(P, "AGENT_START_PROCESS", neu=True, CENTER=False); sende(P, W, neu=True, STATE=0, RA=1.0, DEC=1.0, WIDTH=2.0, EPOCH=2000)
        def loese(ra=5.0, dec=20.0, prozess="Busy", ende="Ok", **mehr):
            sende(P, "AGENT_START_PROCESS", prozess, CENTER=True); sende(P, W, "Busy", STATE=5); sende(P, W, "Busy", STATE=1); sende(P, W, "Busy", STATE=2, WIDTH=0)
            if ende == "Ok":
                sende(P, W, "Busy", STATE=3, RA=ra, DEC=dec, WIDTH=2.0, **mehr); sende(M, "MOUNT_EQUATORIAL_COORDINATES", RA=ra, DEC=dec); sende(P, W, "Busy", STATE=4); sende(M, "MOUNT_EQUATORIAL_COORDINATES", RA=ra + .001, DEC=dec)
            sende(P, W, ende, STATE=0); sende(P, "AGENT_START_PROCESS", ende, CENTER=False)
        verbinde("Mount iOptron"); loese(ende="Alert"); loese(prozess="Ok"); loese(EPOCH=0); self.assertEqual(stand, {})  # nicht gelöst, Bild von Hand, anderes Bezugssystem
        verbinde("Mount iOptron"); loese(); e = stand["abw"]["erster"]; self.assertEqual((e["ra"], e["dec"], "zaehler" in e, len(buch)), (3.0, .5, False, 1)); self.assertEqual(stand["abw"]["letzter"], e)
        loese(); self.assertEqual(stand["abw"]["erster"], e); self.assertEqual((stand["abw"]["letzter"]["ra"], stand["abw"]["letzter"]["dec"]), (.015, 0)); self.assertEqual([w["erster"] for _, w in buch], [True, False])
        verbinde("Mount iOptron"); self.assertEqual(stand["abw"]["erster"], e)  # nur Waid war weg
        stand["abw"]["erster"] = {**e, "t": e["t"] - 86400000}; loese(); self.assertEqual(stand["abw"]["erster"]["ra"], 3.0); self.assertGreaterEqual(stand["abw"]["erster"]["t"], e["t"])  # neue Nacht
        sende(M, "FILTER_MOUNT_LIST", "Busy", **{"Mount iOptron": False}); self.assertIn("abw", stand); sende(M, "FILTER_MOUNT_LIST", NONE=True); self.assertNotIn("abw", stand)
        verbinde("Mount iOptron"); loese(dec=88.0); self.assertNotIn("abw", stand); verbinde("Mount iOptron"); loese(ra=23.9); self.assertEqual(stand["abw"]["erster"]["ra"], 79.5)  # über 0 h hinweg
        verbinde("Mount SynScan"); sende(M, "MOUNT_RAW_COORDINATES", neu=True, RA=5.2, DEC=20.5); loese(); self.assertEqual(stand["abw"]["erster"]["zaehler"], {"ra": 3.0, "dec": -.5}); loese(); self.assertEqual(stand["abw"]["letzter"]["zaehler"]["ra"], 3.0)  # der Sync ändert den Zähler nicht
        verbinde("Mount SynScan"); sende(M, "MOUNT_RAW_COORDINATES", neu=True, RA=5.2, DEC=20.5); sende(P, "AGENT_START_PROCESS", "Busy", SOLVE=True); sende(P, W, "Busy", STATE=2); sende(P, W, RA=5.0, DEC=20.0, STATE=0); self.assertEqual(buch[-1][1]["abweichung_ra"], 3.0)  # Lösen ohne Sync
        for roh, wahr, ost, soll in (((5, 20), (5, 20), True, (0, 0)), ((5, 20), (17, 20), True, (0, -140)), ((5.1, 80), (17, 85), False, (1.5, 15))): erg = A.zaehler(*roh, *wahr, ost); self.assertEqual(erg and (erg["ra"], erg["dec"]), soll if abs(soll[1]) <= 100 else None)
        self.assertIn("/abweichung.js", ruf("/session")[1]); self.assertIn("ABW.punkte", ruf("/neustart.js")[1]); self.assertEqual(ruf_json("/session/stand", {"abw": {"mont": "x"}})[0], 200); self.assertEqual(ruf_json("/session/stand", {"abw": None})[0], 200)

    def test_geraete(self):
        """Kacheln der Geräteseite: Datei und Platz sind da, das gemerkte Setup bleibt auf dem Server."""
        self.assertIn('id="geraeteliste"', ruf("/session")[1]); self.assertIn("FILTER_GUIDER_LIST", ruf("/geraete.js")[1]); self.assertIn("AGENT_GUIDER_CORRECTION_MODE_", ruf("/einstellungen.js")[1]); self.assertIn('name="versatz"', ruf("/session")[1]); self.assertIn("SEQUENCE_STEP_STATE", ruf("/sequenz.js")[1]); self.assertIn("enable_meridian_flip", ruf("/nachtsequenz.js")[1]); self.assertIn("AGENT_SCRIPTING_ADD_SCRIPT", ruf("/nachtsequenz.js")[1]); self.assertIn("NSEQ.legeAb()", ruf("/session.js")[1]); self.assertIn("nachtsequenz.js", ruf("/session")[1]); self.assertIn('name="fokusgrad"', ruf("/session")[1]); self.assertIn("enable_meridian_flip", ruf("/flip.js")[1]); self.assertIn('id="flipfenster"', ruf("/session")[1]); self.assertIn('id="seqfenster"', ruf("/session")[1]); self.assertIn("AUX_POWER_OUTLET", ruf("/powerbox.js")[1]); self.assertIn("FILTER_WHEEL_LIST", ruf("/filter.js")[1]); self.assertIn("IDAS NB1", ruf("/filterkurven.js")[1])
        setup = {"kamera": "Kamera A", "rad": ""}; self.assertEqual(ruf_json("/session/stand", {"geraete": setup})[0], 200)
        self.assertEqual(json.loads(ruf("/session/stand")[1])["geraete"], setup); self.assertEqual(ruf_json("/session/stand", {"geraete": "x"})[0], 400)
        self.assertEqual(ruf_json("/session/stand", {"aus": {"kamera": "Kamera A"}, "gesehen": {"kamera": "Kamera A"}})[0], 200); self.assertEqual(json.loads(ruf("/session/stand")[1])["aus"], {"kamera": "Kamera A"}); self.assertEqual(ruf_json("/session/stand", {"geraete": None})[0], 200); self.assertEqual(ruf_json("/session/stand", {"aus": None, "gesehen": None})[0], 200); self.assertNotIn("geraete", json.loads(ruf("/session/stand")[1]))

    def test_profile(self):
        """Geräteprofile: Jede Datei ist brauchbar, eine kaputte fällt nur selbst weg, und nichts Gefährliches wird angeboten."""
        d = json.loads(ruf("/profile")[1]); self.assertEqual(d["fehler"], []); self.assertGreaterEqual(len(d["dateien"]), 7)
        eig = {f["eigenschaft"] for x in d["dateien"] for g in x["gruppen"] for f in g["felder"]}; self.assertLessEqual({"CCD_GAIN", "X_CCD_HEATER", "FOCUSER_LIMITS", "X_POLARSCOPE"}, eig)
        js = ruf("/einstellungen.js")[1]; self.assertEqual({x["geraet"] for x in d["dateien"]}, {"kamera", "fokus", "leitkamera", "montierung"})
        for x in d["dateien"]:
            for g in x["gruppen"]:
                if "erklaerung" in g: self.assertRegex(js, r"\b" + g["erklaerung"] + r"\b")
                for f in g["felder"]: self.assertLessEqual(set(f), {"name", "eigenschaft", "wert", "einheit", "faktor", "ganzzahl", "stufen", "von", "bis", "plan", "leer", "sperre", "auswahl", "nach"}); self.assertIn("wert" in f or "auswahl" in f or "plan" in f, [True])
        w = d["weitere"]; darf = lambda p: any(re.search(x, p) for x in w["erlaubt"]) and not any(re.search(x, p) for x in w["nie"])
        for p in ("X_CCD_ADVANCED", "X_CCD_BIN_MODE", "X_PIXEL_FORMAT", "FOCUSER_COMPENSATION", "FOCUSER_REVERSE_MOTION", "MOUNT_GUIDE_RATE", "GUIDER_RATE", "ROTATOR_DIRECTION"): self.assertTrue(darf(p), p)
        for p in ("CONNECTION", "CONFIG", "PROFILE", "CCD_EXPOSURE", "CCD_COOLER", "CCD_TEMPERATURE", "MOUNT_PARK", "MOUNT_TRACKING", "MOUNT_EQUATORIAL_COORDINATES", "MOUNT_MOTION_RA", "FOCUSER_POSITION", "FOCUSER_STEPS", "ROTATOR_POSITION", "DOME_SHUTTER",
                  "SYS_POWER", "SD_MOUNT", "X_FACTORY_RESET", "X_REBOOT_DEVICE", "X_SET_ZERO_POSITION", "X_FIND_HOME", "X_CALIBRATE", "X_CUSTOM_SUFFIX", "X_COVER_SET_OPEN_CLOSE", "X_ONSTEP_AUTOMATIC_MERIDIAN_FLIP", "X_WIFI", "X_FOCUSER_MOTOR_TYPE", "X_RAIL_EXECUTE"): self.assertFalse(darf(p), p)
        alt = server.ORDNER
        with tempfile.TemporaryDirectory() as o:
            os.mkdir(o + "/profile"); gut = {"geraet": "kamera", "gruppen": [{"gruppe": "A", "felder": [{"name": "N", "eigenschaft": "CCD_GAIN", "wert": "GAIN"}]}]}
            for n, i in (("a", {**gut, "treiber": ["t"]}), ("b", "{"), ("c", gut), ("d", {"geraet": "kamera"}), ("e", [])): open(f"{o}/profile/{n}.json", "w").write(i if isinstance(i, str) else json.dumps(i))
            try: server.ORDNER = o; p = server.profile()
            finally: server.ORDNER = alt
        self.assertEqual(p["dateien"], [gut, {**gut, "treiber": ["t"]}]); self.assertEqual([x[:6] for x in p["fehler"]], ["b.json", "d.json", "e.json"])
        k = {"weg": ["rad"], "dazu": ["Rotator"]}; self.assertEqual(ruf_json("/session/stand", {"kacheln": k, "felder": {"t": {"Gain.CCD_GAIN.GAIN": {"aus": 1}}}})[0], 200); self.assertEqual(json.loads(ruf("/session/stand")[1])["kacheln"], k)
        self.assertEqual(ruf_json("/session/stand", {"kacheln": None, "felder": None})[0], 200)

    def test_uhr(self):
        """Uhr stellen: nur als Dienst, nur ohne Abgleich, nur wenn nichts läuft, und der Abgleich ist danach immer wieder an."""
        S = server.system; alt = S._bus, S.time.sleep, os.environ.get("WAID_DIENST"); rufe, lage = [], {"sync": "false", "fehler": []}
        def bus(*a):
            if a[0] == "get-property": return "b " + lage["sync"]
            rufe.append(a[4:])
            if lage["fehler"] and lage["fehler"][0][0] == a[4]: raise z.Fehler(lage["fehler"].pop(0)[1])
            return ""
        S._bus = bus; stelle = lambda v=1.8e12: ruf_json("/zeit", {"jetzt": v})
        try:
            os.environ.pop("WAID_DIENST", None); self.assertEqual(stelle()[0], 409); d = json.loads(ruf("/zeit")[1]); self.assertEqual((d["abgeglichen"], d["stellbar"]), (False, False)); self.assertLess(abs(d["jetzt"] / 1000 - time.time()), 5)
            os.environ["WAID_DIENST"] = "1"; self.assertTrue(json.loads(ruf("/zeit")[1])["stellbar"])
            for v in (None, "1", True, 0, 1e10, 9e15, [1]): self.assertEqual(stelle(v)[0], 400, v)
            self.assertEqual(ruf_json("/zeit", {"jetzt": 1.8e12}, Origin="http://boese.example")[0], 403)
            lage["sync"] = "true"; self.assertIn("schon über das Internet", stelle()[1]); lage["sync"] = "false"
            welt["Guider Agent", "AGENT_START_PROCESS"] = ["Switch", "Busy", {"GUIDING": True}]; self.assertIn("Es läuft gerade etwas", stelle()[1]); del welt["Guider Agent", "AGENT_START_PROCESS"]
            server.kuehlung.RAMPE.laeuft = True
            try: self.assertEqual(stelle()[0], 409)
            finally: server.kuehlung.RAMPE.laeuft = False
            self.assertEqual(rufe, []); self.assertEqual(stelle()[0], 200); self.assertEqual([r[0] for r in rufe], ["SetNTP", "SetTime", "SetNTP"]); self.assertEqual((rufe[0][2], rufe[2][2]), ("false", "true")); self.assertLess(abs(int(rufe[1][2]) - 1.8e15), 5e6)
            rufe.clear(); lage["fehler"] = [("SetTime", "Automatic time synchronization is enabled")]; self.assertEqual(stelle()[0], 200); self.assertEqual([r[0] for r in rufe], ["SetNTP", "SetTime", "SetTime", "SetNTP"])
            rufe.clear(); lage["fehler"] = [("SetTime", "Access denied")]; self.assertEqual(stelle()[0], 409); self.assertEqual(rufe[-1][:3], ("SetNTP", "bb", "true"))
        finally:
            S._bus = alt[0]; os.environ.pop("WAID_DIENST", None)
            if alt[2] is not None: os.environ["WAID_DIENST"] = alt[2]
        rechte = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "waid.rules"), encoding="utf-8").read(); self.assertIn("timedate1.set-time", rechte); self.assertIn("timedate1.set-ntp", rechte)
        o = {"Feld": {"b": 50, "l": 10, "h": 3}}; self.assertEqual(ruf_json("/session/stand", {"orte": o})[0], 200); self.assertEqual(json.loads(ruf("/session/stand")[1])["orte"], o); ruf_json("/session/stand", {"orte": None})
        for x in ('id="ortfenster"', "/ort.js", "/zugang.js", 'id="zugfenster"'): self.assertIn(x, ruf("/")[1])

    def test_zugang(self):
        """Passwortschutz: aus ist alles offen, an kommt ohne Anmeldung nichts durch, und vergessen heißt Datei löschen."""
        Z = server.zugang; alt = Z.LOKAL, Z.BREMSE, z.SICHERUNG; Z.BREMSE = .05; eins, zwei = "nur ein Test", "noch ein Test"
        def roh(pfad, daten=None, keks=None, **k):
            r = urllib.request.Request(BASIS + pfad, daten, {**({"Origin": BASIS} if daten is not None else {}), **({"Cookie": keks} if keks else {}), **k})
            try: a = urllib.request.build_opener(Bleib).open(r)
            except urllib.error.HTTPError as e: a = e
            with a: return a.status, a.read().decode(), a.headers
        def an(pw, zu="/"): return roh("/anmelden", urllib.parse.urlencode({"passwort": pw, "zu": zu}).encode())
        stelle = lambda d, keks=None: roh("/zugang", json.dumps(d).encode(), keks); marke = lambda h: h["Set-Cookie"].split(";")[0]
        with tempfile.TemporaryDirectory() as o:
            try:
                z.SICHERUNG = o; Z.LOKAL = (); self.assertEqual(json.loads(roh("/zugang")[1]), {"an": False}); self.assertEqual(roh("/")[0], 200)
                for d in ({"neu": "kurz"}, {"neu": 12345678}, {"neu": "x" * 201}): self.assertEqual(stelle(d)[0], 409)
                self.assertEqual(stelle({})[0], 400); self.assertEqual(roh("/zugang", b'{"neu": "lang genug"}', Origin="http://boese.example")[0], 403); self.assertFalse(Z.an())
                c, _, h = stelle({"neu": eins}); self.assertEqual(c, 200); k1 = marke(h); self.assertIn("HttpOnly", h["Set-Cookie"]); self.assertIn("SameSite=Lax", h["Set-Cookie"])
                p = os.path.join(o, "zugang.json"); self.assertEqual(os.stat(p).st_mode & 0o777, 0o600); t = open(p).read(); self.assertNotIn(eins, t); self.assertNotIn(k1.split("=")[1], t)
                for pfad in ("/session/stand", "/session.js", "/gemeinsam.js", "/kuehlung", "/system", "/zugang", "/zeit", "/rechner", "/vorschau?bild=x", "/speicher", "/mitteilungen", "/ziele", "/profile", "/gibtsnicht"):
                    for keks in (None, "waid=falsch", "waid=", "anders=1", "waid=\x01"): self.assertEqual(roh(pfad, keks=keks)[0], 401, pfad)
                for pfad in ("/system", "/session/stand", "/speicher", "/montierung/fahren", "/zeit", "/zugang", "/mitteilungen"): self.assertEqual(roh(pfad, b'{"was": "aus"}')[0], 401, pfad)
                c, _, h = roh("/?schritt=polar"); self.assertEqual((c, h["Location"]), (302, "/anmelden?zu=%2F%3Fschritt%3Dpolar")); self.assertEqual(roh("/session/../anmelden/../system")[0], 401)
                for pfad in ("/anmelden", "/app.css", "/logo.svg", "/nacht.js"): self.assertEqual(roh(pfad)[0], 200, pfad)
                self.assertNotIn("<script>", roh("/anmelden?zu=" + urllib.parse.quote('/"><script>'))[1])
                c, s, h = an("falsch"); self.assertEqual(c, 403); self.assertIn("stimmt nicht", s); self.assertIsNone(h["Set-Cookie"]); self.assertEqual(an("")[0], 403)
                c, _, h = an(eins, "/?schritt=polar"); self.assertEqual((c, h["Location"]), (302, "/?schritt=polar")); k2 = marke(h)
                for zu in ("//boese.example", "/\\boese.example", "http://boese.example", "/x\r\nA: b"): self.assertEqual(an(eins, zu)[2]["Location"], "/")
                for k in (k1, k2): self.assertEqual((roh("/", keks=k)[0], roh("/session/stand", keks=k)[0], roh("/anmelden", keks=k)[0]), (200, 200, 302))
                self.assertEqual(stelle({"alt": "falsch", "neu": zwei}, k1)[0], 409); self.assertEqual(stelle({"neu": None}, k1)[0], 409)
                c, _, h = stelle({"alt": eins, "neu": zwei}, k1); self.assertEqual(c, 200); k3 = marke(h); self.assertEqual([roh("/session/stand", keks=k)[0] for k in (k1, k2, k3)], [401, 401, 200]); self.assertEqual(an(eins)[0], 403)
                Z.LOKAL = alt[0]; self.assertEqual(roh("/system?kurz")[0], 200); self.assertEqual(roh("/system?kurz", **{"X-Forwarded-For": "192.0.2.1"})[0], 401); Z.LOKAL = ()
                open(p, "w").write("{"); self.assertEqual(roh("/session/stand", keks=k3)[0], 401); self.assertEqual(an(zwei)[0], 403)
                os.remove(p); self.assertEqual(roh("/session/stand")[0], 200)
                k = marke(stelle({"neu": eins})[2]); c, _, h = stelle({"alt": eins, "neu": None}, k); self.assertEqual(c, 200); self.assertIn("Max-Age=0", h["Set-Cookie"]); self.assertFalse(os.path.exists(p)); self.assertEqual(roh("/")[0], 200)
            finally: Z.LOKAL, Z.BREMSE, z.SICHERUNG = alt

    def test_app(self):
        m = json.loads(ruf("/app.webmanifest")[1]); self.assertEqual((m["display"], m["scope"], ruf(m["start_url"])[0]), ("standalone", "/", 200))
        for pfad in ("/", "/session", "/kalibrierung", "/telescopius"):
            t = ruf(pfad)[1]
            for s in ("/app.webmanifest", "/tablet.css", "apple-mobile-web-app-capable"): self.assertIn(s, t, pfad)
        self.assertEqual(ruf("/tablet.css")[0], 200); self.assertIn("/gesten.js", ruf("/session")[1]); self.assertEqual(ruf("/tasten.js")[0], 200); self.assertIn("/tasten.js", ruf("/session")[1]); self.assertIn('id="tastenfenster"', ruf("/session")[1]); self.assertIn('id="zoomwert"', ruf("/session")[1])
        t = ruf("/session")[1]; self.assertIn("/ablauf.js", t); self.assertIn('name="start"', t); self.assertIn('id="ablaufbalken"', t); self.assertIn("Noch keine Startzeit geplant", ruf("/session.js")[1]); self.assertIn("function hoehenkurve", ruf("/ablauf.js")[1]); self.assertIn("function pruefMond", ruf("/ablauf.js")[1]); self.assertIn("function ohneKuehlung", ruf("/kuehlung.js")[1]); self.assertIn("/rahmen.css", t); self.assertEqual(ruf("/rahmen.css")[0], 200)
        for i in ("hauptplatz", "ebenenknopf", "ebenenliste", "tafeln", "felder", "nacht", "weg", "links", "rechts", "lauf", "verlauf", "alarm"): self.assertEqual(t.count(f'id="{i}"'), 1, i)
        for i in ("leiste", "ansicht", "klapp", "vorschau"): self.assertNotIn(f'id="{i}"', t)
    def test_helligkeit(self):
        b, h = 600, 400  # Farbsensor: jeder Kanal hat seine eigene Helligkeit
        bild = b"RAW2" + struct.pack("<II", b, h) + (array.array("H", [10000, 20000] * (b // 2)).tobytes() + array.array("H", [30000, 5000] * (b // 2)).tobytes()) * (h // 2)
        e = helligkeit.miss(bild); self.assertAlmostEqual(e["hell"], 30000 / 65535); self.assertAlmostEqual(e["dunkel"], 5000 / 65535)
        self.assertEqual(helligkeit.miss(b"RAW1" + struct.pack("<II", 4, 4) + b"\xff" * 16)["hell"], 1)
        self.assertAlmostEqual(helligkeit.miss(b"RAW3" + struct.pack("<II", 4, 4) + bytes([51, 102, 153]) * 16)["hell"], .6)
        for d in (b"", b"RAW2", bild[:-1], b"SIMPLE  =" + b" " * 99, b"RAW2" + struct.pack("<II", 0, 0)):
            with self.assertRaises(z.Fehler): helligkeit.miss(d)
        class Bild(server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200 if self.path == "/blob/0x7f.raw" else 404); self.end_headers(); self.wfile.write(bild if self.path == "/blob/0x7f.raw" else b"")
            def log_message(self, *a): pass
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Bild); threading.Thread(target=s.serve_forever, daemon=True).start()
        alt = z.INDIGO; z.INDIGO = s.server_address
        try:
            c, t = ruf("/kalibrierung/helligkeit?bild=/blob/0x7f.raw"); self.assertEqual((c, json.loads(t)["voll"]), (200, 65535))
            for p in ("/blob/0x8.raw", "/blob/0x7f.jpeg", "/mng.html", "@boese.example/blob/0x7f.raw", ""): self.assertEqual(ruf("/kalibrierung/helligkeit?bild=" + p)[0], 400, p)
        finally: z.INDIGO = alt; s.shutdown()
    def test_autofokus(self):
        t = ruf("/session")[1]
        for i in ("/testbild.js", 'id="testzeit"', 'id="testknopf"'): self.assertIn(i, t)
        for i in ("/fokus.js", 'id="sternfeld"', 'id="fokuskurve"', 'id="reihe"', 'id="afzeit"'): self.assertIn(i, t)
        self.assertEqual(self.stand('{"af": {"zeit": 1, "kurve": [[1350, 8.1], [1452, 2.05]], "ziel": 1452.3}}'), 200); self.assertEqual(self.stand('{"af": null}'), 200)
        jpeg = b"\xff\xd8\xff\xe0" + b"x" * 50
        class Bild(server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200); self.end_headers(); self.wfile.write(jpeg if self.path == "/blob/0x7f.jpeg" else b"<html>")
            def log_message(self, *a): pass
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Bild); threading.Thread(target=s.serve_forever, daemon=True).start()
        alt = z.INDIGO; z.INDIGO = s.server_address
        try:
            with urllib.request.urlopen(BASIS + "/vorschau?bild=/blob/0x7f.jpeg") as r: self.assertEqual((r.headers["Content-Type"], r.read()), ("image/jpeg", jpeg))
            for p in ("/blob/0x8.jpeg", "/blob/0x7f.raw", "/mng.html", "@boese.example/blob/0x7f.jpeg", "/blob/0x7f.jpeg/../x", ""): self.assertEqual(ruf("/vorschau?bild=" + p)[0], 400, p)
        finally: z.INDIGO = alt; s.shutdown()
    def test_verbindung_ohne_anfrage(self):
        # Browser öffnen Verbindungen auf Vorrat. Läuft so eine ab, gibt es noch keinen Pfad.
        class Kurz(server.Anfrage): timeout = .2; log_message = PROTOKOLL
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Kurz); threading.Thread(target=s.serve_forever, daemon=True).start()
        aus = io.StringIO()
        with contextlib.redirect_stderr(aus):
            with socket.create_connection(s.server_address, 5) as c: self.assertEqual(c.recv(1), b"")
            s.shutdown(); s.server_close()
        self.assertNotIn("Traceback", aus.getvalue())
    def test_offline(self):
        alt = z.INDIGO; z.INDIGO = ("127.0.0.1", 1)
        try: self.assertIn("antwortet nicht", self.lage()["fehler"])
        finally: z.INDIGO = alt
if __name__ == "__main__":
    if "--demo" in sys.argv: threading.Event().wait()  # Seite mit Testdaten auf Port 8095
    unittest.main()

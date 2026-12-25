# SPDX-License-Identifier: GPL-3.0-only
"""Prüft die Seite gegen einen nachgebauten INDIGO-Server. Aufruf: python3 tests/test_waid.py [--demo]"""
import array, contextlib, io, json, os, socket, socketserver, struct, sys, tempfile, threading, unittest, urllib.error, urllib.parse, urllib.request
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "waid"))
import helligkeit
import server
import telescopius as z

SEQ = ('var sequence = new Sequence("#SEQUENCE Nacht");\nsequence.load_config("Aufnahmen");\n'
       'sequence.set_object_name("alt \\" x");\n//sequence.precise_goto(5, 1.5, 2);\nsequence.slew(1.5, 2);\n'
       'sequence.precise_goto(5, 1.5, 2);\nsequence.set_file_template("%o_Ü");\nsequence.start();\n')
ZWEI = 'var sequence = new Sequence("#SEQUENCE Zwei");\nsequence.set_object_name("A");\nsequence.slew(1, -2.5);\nsequence.slew(3, 4);\nsequence.start();\n'

# Vorlage für die ganze Nacht mit abweichenden Platzhaltern in Warten und Anfahren
NACHT = ('var sequence = new Sequence("#SEQUENCE Lang");\nsequence.set_object_name("ZIEL");\n'
         '//sequence.wait_until_target_altitude_above(30, 0, -90);\nsequence.wait_until_target_altitude_above(30, 0, -90);\n'
         'sequence.precise_goto(5, 0, 90);\nsequence.start_guiding();\nsequence.repeat(20, function() {\n'
         '\tsequence.break_if_target_altitude_below(25, 0, -90);\n\tsequence.capture_batch(10, 120);\n});\nsequence.start();\n')

def frisch():
    S, P = z.SCRIPTING, "Platesolver Agent"
    return {(S, "AGENT_SCRIPTING_ADD_SCRIPT"): ["Text", "Ok", {"NAME": "", "SCRIPT": ""}],
            (S, "AGENT_SCRIPTING_SCRIPT_0"): ["Text", "Ok", {"NAME": "#SEQUENCE Nacht", "SCRIPT": SEQ}],
            (S, "AGENT_SCRIPTING_SCRIPT_1"): ["Text", "Ok", {"NAME": "#SEQUENCE Zwei", "SCRIPT": ZWEI}],
            (S, "AGENT_SCRIPTING_SCRIPT_2"): ["Text", "Ok", {"NAME": "Kamera", "SCRIPT": "slew(1, 2);" + "ä" * 90000}],
            (P, z.ZIEL_EIGENSCHAFT): ["Number", "Ok", {"RA": 0, "DEC": 0}],
            (P, "AGENT_START_PROCESS"): ["Switch", "Ok", {"PRECISE_GOTO": False}],
            (P, "AGENT_PLATESOLVER_HINTS"): ["Number", "Ok", {"EPOCH": 2000}],
            (P, "AGENT_PLATESOLVER_WCS"): ["Number", "Ok", {"ANGLE": 200, "WIDTH": 2}]}

welt, geschrieben = frisch(), []
class Falsch(socketserver.StreamRequestHandler):
    def handle(self):
        for zeile in self.rfile:
            (art, v), = json.loads(zeile).items()
            if art == "getProperties":
                for (g, n), (t, s, i) in list(welt.items()):
                    if g == v["device"]: self.sende("def", g, n, t, s, i)
            else:
                k = (v["device"], v["name"]); geschrieben.append(k)
                welt[k][2].update({i["name"]: i["value"] for i in v["items"]})
                self.sende("set", *k, *welt[k])
    def sende(self, art, g, n, t, s, i):
        self.wfile.write(json.dumps({f"{art}{t}Vector": {"device": g, "name": n, "state": s,
            "items": [{"name": a, "value": b} for a, b in i.items()]}}, ensure_ascii=False).encode())
class Srv(socketserver.ThreadingTCPServer): daemon_threads = True; allow_reuse_address = True

ind = Srv(("127.0.0.1", 0), Falsch); threading.Thread(target=ind.serve_forever, daemon=True).start()
z.INDIGO = ind.server_address
PROTOKOLL = server.Anfrage.log_message
server.Anfrage.log_message = lambda *a: None
web = server.ThreadingHTTPServer(("127.0.0.1", 8095 if "--demo" in sys.argv else 0), server.Anfrage); threading.Thread(target=web.serve_forever, daemon=True).start()
BASIS = f"http://127.0.0.1:{web.server_port}"
M31 = {"name": "M 31", "ra": "0.7123", "dec": "41.26875", "pa": "35"}

def ruf(pfad, daten=None, **kopf):
    if daten is not None: kopf.setdefault("Origin", BASIS); daten = urllib.parse.urlencode(daten).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, daten, kopf)) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

class T(unittest.TestCase):
    def setUp(self): welt.clear(); welt.update(frisch()); geschrieben.clear()
    def seite(self, **k): return ruf("/telescopius/ziel?" + urllib.parse.urlencode({**M31, **k}))
    def test_anzeigen_schreibt_nichts(self):
        c, t = self.seite(); self.assertEqual(c, 200); self.assertEqual(geschrieben, [])
        for s in ("00h 42m 44s", "+41° 16′ 08″", "„Nacht“", "Ziel 2 von 2", "Noch 15,0° drehen", "größer"): self.assertIn(s, t)
        self.assertNotIn("„Kamera“", t)
    def test_uebernehmen(self):
        c, t = ruf("/telescopius/uebernehmen", {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_0|1.5|2", "objekt": "1"}); self.assertEqual(c, 200, t)
        neu = welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0")][2]
        self.assertEqual(neu["SCRIPT"], SEQ.replace('\nsequence.slew(1.5, 2)', '\nsequence.slew(0.7123, 41.26875)')
            .replace('\nsequence.precise_goto(5, 1.5, 2)', '\nsequence.precise_goto(5, 0.7123, 41.26875)').replace('"alt \\" x"', '"M_31"'))
        self.assertEqual(neu["NAME"], "#SEQUENCE Nacht")
        self.assertEqual(welt[("Platesolver Agent", z.ZIEL_EIGENSCHAFT)][2], {"RA": .7123, "DEC": 41.26875})
        self.assertEqual(set(geschrieben), {(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0"), ("Platesolver Agent", z.ZIEL_EIGENSCHAFT)})
        self.assertIn(SEQ, [open(os.path.join(z.SICHERUNG, f)).read() for f in os.listdir(z.SICHERUNG)])
    def test_eins_von_zwei(self):
        ruf("/telescopius/uebernehmen", {**M31, "dec": "-5.5", "wahl": "AGENT_SCRIPTING_SCRIPT_1|1|-2.5", "objekt": "1"})
        self.assertEqual(welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_1")][2]["SCRIPT"], ZWEI.replace("1, -2.5", "0.7123, -5.5"))
    def test_lange_nacht(self):
        k, g = (z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_3"), ("Guider Agent", "AGENT_GUIDER_SETTINGS")
        d = {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_3|0|90", "objekt": "1"}
        fertig = (NACHT.replace("\nsequence.wait_until_target_altitude_above(30, 0, -90)", "\nsequence.wait_until_target_altitude_above(30, 0.7123, 41.26875)")
                  .replace("(25, 0, -90)", "(25, 0.7123, 41.26875)").replace("(5, 0, 90)", "(5, 0.7123, 41.26875)").replace('"ZIEL"', '"M_31"'))
        for extra, plan, dith in (({}, 1, None), ({"dithern": "1"}, 1, "1.5, 40, 0"), ({"dithern": "1"}, 3, "1.5, 40, 2")):
            welt.clear(); welt.update(frisch()); welt[k] = ["Text", "Ok", {"NAME": "#SEQUENCE Lang", "SCRIPT": NACHT}]
            welt[g] = ["Number", "Ok", {"DITHERING_MAX_AMOUNT": 1.5, "DITHERING_SETTLE_TIME_LIMIT": 40}]
            self.stand(json.dumps({"plan": {"dither": plan}})); geschrieben.clear()
            t = self.seite()[1]; self.assertIn('name="dithern" value="1" checked', t); self.assertIn("auch in der Höhenprüfung", t)
            c, t = ruf("/telescopius/uebernehmen", {**d, **extra}); self.assertEqual(c, 200, t)
            soll = fertig.replace("\nsequence.precise_goto", f"\nsequence.enable_dithering({dith});\nsequence.precise_goto") if dith else fertig
            self.assertEqual(welt[k][2]["SCRIPT"], soll); self.assertNotIn(g, geschrieben)
        self.assertNotIn('name="dithern"', self.seite()[1])  # steht jetzt drin, also kein zweites Mal
        # Nochmal mit anderem Ziel: alle Stellen wandern mit, das Dithering bleibt einmal.
        ruf("/telescopius/uebernehmen", {**d, "dec": "10", "wahl": "AGENT_SCRIPTING_SCRIPT_3|0.7123|41.26875", "dithern": "1"})
        self.assertEqual(welt[k][2]["SCRIPT"], soll.replace("41.26875", "10"))
        self.stand('{"plan": {"dither": 0}}'); welt[k][2]["SCRIPT"] = NACHT
        self.assertIn('name="dithern" value="1">', self.seite()[1])
    def test_nur_solver(self):
        ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"}); self.assertEqual(geschrieben, [("Platesolver Agent", z.ZIEL_EIGENSCHAFT)])
    def test_sperren(self):
        for k, w in (((z.SCRIPTING, "SEQUENCE_STATE"), ["Number", "Busy", {}]), (("Platesolver Agent", "AGENT_START_PROCESS"), ["Switch", "Busy", {}]),
                     (("Platesolver Agent", "AGENT_PLATESOLVER_HINTS"), ["Number", "Ok", {"EPOCH": 0}])):
            welt.clear(); welt.update(frisch()); welt[k] = w
            self.assertNotIn("<button", self.seite()[1]); self.assertEqual(ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[0], 400)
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
    def test_winkel(self):
        for soll, ist, r in ((35, 35, 0), (35, 215, 0), (10, 170, 20), (170, 10, -20), (0, 359, 1)): self.assertAlmostEqual(z.restwinkel(soll, ist), r)
        self.assertIn("Noch kein", z.winkel_text(35, None)); self.assertIn("Passt", ruf("/telescopius/winkel?soll=20")[1])
    def test_zahlen(self):
        self.assertEqual([z.dezimal(x) for x in (0.0000001, -0.0000001, 5, -5.389700, 1e-5)], ["0", "0", "5", "-5.3897", "0.00001"])
        self.assertEqual(z.grad(-0.5, "°", True), "−00° 30′ 00″"); self.assertEqual(z.grad(0.9999999, "h"), "01h 00m 00s")
    def test_seiten(self):
        self.assertIn('href="/pa"', ruf("/")[1]); self.assertIn("/telescopius/ziel?name={name}", ruf("/telescopius")[1])
        c, t = ruf("/pa"); self.assertEqual(c, 200); self.assertIn(f'data-host="" data-port="{z.INDIGO[1]}"', t)
        alt = z.INDIGO; z.INDIGO = ("astro.local", 7624)
        try: self.assertIn('data-host="astro.local"', ruf("/pa")[1])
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
        self.assertEqual(self.stand('{"plan": null, "pa": {"fehler": 2}, "afzeit": 4}'), 200)
        self.assertEqual(self.stand('{"afzeit": null, "haken": {"1": 5}}'), 200)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}})
        for d in ('{"x": 1}', '{"plan": 3}', '[1]', 'kaputt', '{"plan": {"name": "' + "x" * 20000 + '"}}'): self.assertEqual(self.stand(d), 400, d[:20])
        self.assertEqual(self.stand('{"pa": null}', Origin="https://boese.example"), 403)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}}); self.assertEqual(geschrieben, [])
    def test_telescopius_fuellt_plan(self):
        self.stand('{"plan": {"anzahl": 30, "zeit": 180, "gain": 100}}')
        self.assertIn('href="/session"', ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[1])
        p = self.stand()["plan"]; self.assertEqual((p["name"], p["ra"], p["dec"], p["pa"], p["anzahl"], p["zeit"], p["gain"], p["weg"]), ("M 31", .7123, 41.26875, 35, 30, 180, 100, "serie"))
        ruf("/telescopius/uebernehmen", {**M31, "ra": "99", "wahl": "nur-solver"}); self.assertEqual(self.stand()["plan"]["ra"], .7123)
    def test_kalibrierung(self):
        for pfad, art in (("/", 'href="/kalibrierung"'), ("/kalibrierung", "kalibrierung.js"), ("/kalibrierung.js", "PREVIEW_1"), ("/gemeinsam.js", "function pruefKamera"), ("/app.css", ".liste")): self.assertIn(art, ruf(pfad)[1])
        self.assertEqual(self.stand('{"kal": {"COUNT": 1}, "kalwahl": {}, "bilder": {}, "flat": {"zeit": 1.5}}'), 200)
        self.assertEqual(self.stand('{"kal": null, "kalwahl": null, "bilder": null, "flat": null}'), 200); self.assertEqual(self.stand('{"flat": 3}'), 400)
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
        try: self.assertIn("antwortet nicht", self.seite()[1])
        finally: z.INDIGO = alt
if __name__ == "__main__":
    if "--demo" in sys.argv: threading.Event().wait()  # Seite mit Testdaten auf Port 8095
    unittest.main()

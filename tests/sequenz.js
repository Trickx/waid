// SPDX-License-Identifier: GPL-3.0-only
/* Prüft Vorlagen, Einsetzen der Planwerte und die Kompatibilitätsprüfung ohne Browser. Aufruf aus dem Ordner von Waid: node tests/sequenz.js */
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const lies = n => fs.readFileSync(__dirname + "/../waid/" + n + ".js", "utf8");
const N = vm.runInNewContext('const $=()=>({}),setInterval=()=>0,KAM="Imager Agent",MON="Mount Agent",SKR="Scripting Agent",GUI="Guider Agent",S={},P=()=>({}),eig=()=>null,wert=()=>undefined,zahl=()=>NaN,sexa=String,komma=String,gradC=x=>x+" °C",dauer=x=>x+" s",datei=x=>x,uhr=t=>new Date(t).toTimeString().slice(0,5);'
  + lies("flip") + lies("rampe") + lies("nachtsequenz") + lies("sequenz") + ";({N:NSEQ,Q:SEQ})", { console });
const { N: n, Q: q } = N, f = x => ({ name: "M_31", muster: "%o_%4I", ra: .7123, dec: 41.27, anzahl: 60, zeit: 180, dither: 1, versatz: 2, ruhe: 60, af: 3, grad: 2, temp: -10, sonne: -12, start: 0, ...x });
const sauber = (t, titel) => { const e = n.pruefung(t, titel); assert.deepEqual([[...e.nein], [...e.warn], [...e.info], !!e.temp], [[], [], [], false], JSON.stringify(e)) };
const rot = (t, wort, titel = "Waid Nacht") => { const e = n.pruefung(t, titel); assert(e.nein.some(x => x[0].includes(wort)), wort + ": " + JSON.stringify(e.nein)) };
const weg = (t, muster) => { const z = t.split("\n"), i = z.findIndex(x => x.includes(muster)); assert(i >= 0, muster); return [...z.slice(0, i), ...z.slice(i + 1)].join("\n") };
const was = (t, x) => [...new Set(n.abweichung(t, x).map(a => a.was))], setze = (t, x) => n.ersetze(t, n.abweichung(t, x));

// So schreibt INDIGO A1 eine Sequenz beim Speichern um: "\\/" statt "/", zwei Leerzeichen statt Tabulator, Zahlen mit allen Stellen
const wieA1 = t => t.split("\n").map(z => /\.evaluate\(/.test(z) ? z.replace(/\//g, "\\/") : z).join("\n").replace(/\t/g, "  ").replace("(true, 0.167)", "(true, 0.16666666666666666)");
for (const art of ["Nacht", "Einfach"]) {
  const t = n.vorlage(art, f()), a = wieA1(t), neu = f({ name: "M_42", ra: 5.5881, dec: -5.39, anzahl: 40, temp: -5, grad: 1 }); assert.notEqual(a, t);
  sauber(a, "Waid " + art); assert.deepEqual(was(a, f()), []); assert(was(a, neu).length > 3); assert.deepEqual(was(setze(a, neu), neu), []); sauber(setze(a, neu), "Waid " + art);
  const ohne = n.pruefung(weg(a, ".park()"), "Waid " + art); assert.equal(ohne.nein.length, 0); assert(ohne.warn.some(x => x[0].includes("parkt")));
}

for (const art of ["Nacht", "Einfach"]) {
  const t = n.vorlage(art, f()), z = q.zerlege(t);
  sauber(t, "Waid " + art); assert.equal(q.lights(z.l)[0], 60); assert.equal(was(t, f()).length, 0);
  // Jeder Planwert kommt an, und danach weicht nichts mehr ab
  const x = f({ name: "NGC_7000", ra: 20.98, dec: -5.5, anzahl: 33, zeit: 300, dither: 3, grad: 1.5, temp: -5, start: 1798400000 }), neu = setze(t, x);
  assert.equal(was(neu, x).length, 0, was(neu, x)); assert.deepEqual([...q.lights(q.zerlege(neu).l)], [33, 9900]);
  assert(neu.includes("precise_goto(5, 20.98, -5.5)") && neu.includes("wait_until(1798400000)") && neu.includes("enable_dithering(2, 60, 2)") && neu.includes("waid.kuehlen(-5)") && neu.includes("waid.kalt(-5)"));
  assert(!setze(neu, { ...x, start: 0 }).includes("wait_until(")); assert(setze(neu, { ...x, dither: 0 }).includes("sequence.disable_dithering();"));
  assert.equal(setze(setze(neu, f()), f()), setze(neu, f()));
  // Eigene Schritte und die Reihenfolge bleiben
  const eigen = t.replace("sequence.unpark();", "sequence.unpark();\nsequence.wait(77);\n// Notiz\nsequence.send_message(\"los, (1)\");"), e2 = setze(eigen, x);
  assert(e2.includes("sequence.unpark();\nsequence.wait(77);\n// Notiz\nsequence.send_message(\"los, (1)\");")); sauber(e2.replace("enable_cooler(-10);\nsequence.wait(120);\n", ""), "Waid " + art);
  // Merken ohne den langen Hilfscode
  assert(n.kurz(t).length < 4500); assert.equal(n.hilfscode(n.kurz(t)), t); assert.equal(n.hilfscode(t.replace("NACH+dauer", "NACH+ dauer")), t);
  for (const [m, wort] of [["(function inIndigo", "Waid vorbereiten"], ["waid.kuehlen", "Langsam kühlen"], ["waid.kalt", "Ist der Sensor kalt"], ["recovery_point", "Auffangpunkt"], ["recover_on_failure", "Bei Fehler"]]) rot(weg(t, m), wort, "Waid " + art);
  assert(n.pruefung(weg(t, "sequence.park"), "x").warn.some(x => x[0].includes("parkt"))); assert(n.pruefung(n.vorlage(art, f({ temp: null })), "x").temp);
  rot(t.replace("%o_%4I\", 1, 180", "%o_%4I\", 1, 0.11").replace(/sequence\.capture_batch\("%o_%4I", 60, 180\);/, ""), "keine Lights");
}
const t = n.vorlage("Nacht", f());
for (const [m, wort] of [["waid.flip", "Flip nötig"], [", 1, 0.11)", "Meridian-Flip"], ["waid.fokus", "Autofokus nötig"], ["clear_focuser_selection", "Autofokus nötig"], ["waid.light", "Dithern festlegen"], ["waid.ende", "Flip entschärfen"], ["enable_meridian_flip", "Meridian-Flip einschalten"]]) rot(weg(t, m), wort);
const z = t.split("\n"), i = z.findIndex(x => x.includes("waid.flip")), j = z.findIndex(x => x.includes("waid.light")); [z[i], z[j]] = [z[j], z[i]]; rot(z.join("\n"), "falschen Stelle");
rot(t.replace("sequence.clear_focuser_selection();", "sequence.wait(5);\n\tsequence.clear_focuser_selection();"), "falschen Stelle");
sauber(t.replace(/(\tsequence\.focus_ignore_failure.*\n)/, "$1\tsequence.wait(5);\n"), "Waid Nacht");
// Der Vermerk darf in A1 verloren gehen, und fünf Bilder je Durchgang sind erlaubt
sauber(t.replace(/\/\* WAID, nicht löschen \*\/ /g, ""), "Waid Nacht"); assert(setze(t.replace("\", 1, 180", "\", 5, 180"), f()).includes("repeat(12,"));
assert.equal(n.pruefung(t.replace("sequence.unpark();", "sequence.unpark();\nsequence.evaluate(\"foo();\");"), "").info.length, 1);
console.log("ok");

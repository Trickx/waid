// SPDX-License-Identifier: GPL-3.0-only
/* Prüft den Flip-Test ohne Browser: die Sequenz für mehrere Durchgänge und das Mitschreiben, das in INDIGO läuft. Aufruf: node tests/flip.js */
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const lies = n => fs.readFileSync(__dirname + "/../waid/" + n + ".js", "utf8");
const { F, Q, S } = vm.runInNewContext('const $=()=>({}),setInterval=()=>0,KAM="Imager Agent",MON="Mount Agent",SKR="Scripting Agent",GUI="Guider Agent",S={},P=()=>({}),eig=()=>null,wert=()=>undefined,zahl=()=>NaN,sexa=String,komma=String,gradC=x=>x+" °C",dauer=x=>x+" s",datei=x=>x,uhr=t=>""+t;'
  + lies("flip") + lies("rampe") + lies("nachtsequenz") + lies("sequenz") + ";({F:FLIP,Q:SEQ,S})", { console });
const plan = (mal, x) => ({ zeit: 1000, mal, ra: 23.9, dec: 33, h: 75, alt: { COUNT: 7, EXPOSURE: 120, PAUSE: .1, dithern: true, objekt: 'M "31"', art: "Light", weg: "BOTH" }, ...x });

// Ein kleines INDIGO: merkt sich die Schritte und führt sie so aus wie die echte Bibliothek
function indigo(f, stelle) {
  const w = { t: 5e6, handler: {}, text: {}, geschaltet: [], fahrten: [], ende: [], fehler: [] };
  const g = { "Mount Agent": { MOUNT_EQUATORIAL_COORDINATES: { items: { RA: 0, DEC: 0 } }, MOUNT_SIDE_OF_PIER: { items: { WEST: false, EAST: true } }, AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY: { items: { TIME_TO_TRANSIT: -.1675 } } }, "Imager Agent": { AGENT_IMAGER_STATS: { items: { FRAME: 0 } } } };
  const k = vm.createContext({
    Math, JSON, String, Date: { now: () => w.t }, indigo_devices: g, indigo_event_handlers: w.handler, indigo_sequencer: {}, indigo_flipper: {},
    indigo_define_text_property: (d, n, gr, l, items) => { assert(Object.values(items).every(x => typeof x === "string")); w.text = { ...items } }, indigo_update_text_property: (d, n, items) => { Object.assign(w.text, items) }, indigo_delete_property: () => { w.text = {} },
    indigo_change_switch_property: (...a) => w.geschaltet.push(a), indigo_change_number_property: (...a) => w.geschaltet.push(a), indigo_change_text_property: (...a) => w.geschaltet.push(a) });
  const melde = (device, name, state, items) => { for (const h of Object.values(w.handler)) if (h.devices.includes(device)) h.on_update({ device, name, state, items }) };
  const steht = (ra, dec, west) => { g["Mount Agent"].MOUNT_EQUATORIAL_COORDINATES.items = { RA: ra, DEC: dec }; g["Mount Agent"].MOUNT_SIDE_OF_PIER.items = { WEST: west, EAST: !west } };
  const bild = n => { g["Imager Agent"].AGENT_IMAGER_STATS.items.FRAME = n };
  let nr = 0, auf = false; const l = [];
  k.Sequence = function () { this.sequence = [] };
  k.Sequence.prototype = new Proxy({}, { get: (_, n) => n === "sequence" ? undefined : (...a) => { if (n === "repeat") { for (let i = 0; i < a[0]; i++)a[1](); return } l.push([n, a]) } });
  vm.runInContext(F.ohneSpeichern(F.skript(f)).replace("sequence.sequence.forEach", "[].forEach"), k);
  for (const [n, a] of l) {
    if (auf && n !== "recovery_point") continue; auf = false;
    try {
      if (n === "evaluate") vm.runInContext(a[0], k);
      else if (n === "slew") { const [ra, dec] = a.map(x => vm.runInContext(x, k)); w.fahrten.push([ra, dec]); melde("Mount Agent", "AGENT_START_PROCESS", "Busy", { SLEW: true }); w.t += 6e4; steht(ra, dec, true); melde("Mount Agent", "AGENT_START_PROCESS", "Ok", {}) }
      else if (n === "capture_batch") {
        const s = stelle ? stelle(++nr) : ""; bild(1); w.t += 78e4; if (s === "zufrueh") { bild(a[0]); continue }
        bild(75); melde("Imager Agent", "AGENT_PAUSE_PROCESS", "Busy", { PAUSE_AFTER_TRANSIT: true }); w.t += 1e3; melde("Mount Agent", "AGENT_START_PROCESS", "Busy", { SLEW: true }); w.t += 6e4;
        if (s === "schief") { melde("Mount Agent", "AGENT_START_PROCESS", "Alert", {}); throw "Meridian flip failed" }
        const [ra, dec] = w.fahrten.at(-1); steht(ra, dec + (s === "daneben" ? 2 : .01), s === "seite"); melde("Mount Agent", "AGENT_START_PROCESS", "Ok", {}); w.t += 13e4; bild(s === "steht" ? 75 : a[0]) }
      else if (n === "wait") w.t += a[0] * 1e3;
      else w.ende.push(n)
    } catch (x) { w.fehler.push(String(x)); auf = true }
  }
  return { ...w, l: Array.from({ length: f.mal }, (_, i) => w.text["L" + (i + 1)]).filter(Boolean).map(x => JSON.parse(x)) }
}

// Während des Tests schreibt INDIGO auch die Befehle der Geräte mit, danach nicht mehr
const stufen = r => r.geschaltet.filter(a => a[0] === "Server" && a[1] === "LOG_LEVEL").map(a => { assert.equal(Object.keys(a[2]).length, 5); return Object.keys(a[2]).filter(k => a[2][k]) }).join();
for (const mal of [1, 3, 10]) {
  const f = plan(mal), r = indigo(f), z = Q.zerlege(F.skript(f));
  assert.deepEqual(r.fehler, []); assert.equal(r.l.length, mal); assert(r.l.every(x => x.ende && !x.fehler && x.weg === .6 && x.von.seite === "WEST" && x.nach.seite === "EAST" && x.da - x.los === 6e4)); assert.equal(r.text.ID, "1000"); assert(Number(r.text.AUS) > 0);
  // Der Punkt wandert mit dem Himmel, auch über 24 h hinweg
  assert(Math.abs(r.fahrten[0][0] - 23.9) < 1e-6); r.fahrten.forEach(([ra, dec], i) => { const soll = (23.9 + (r.l[i].t - 5e6) / 36e5 * 1.0027379) % 24; assert(Math.abs(ra - soll) < 1e-6 && ra >= 0 && ra < 24 && dec === 33) });
  assert.equal(stufen(r), "DEBUG,INFO");
  assert(r.l.every(x => JSON.stringify(x).length < 500)); // INDIGO kürzt lange Texte
  // Danach ist alles aus und die Kamera wie vorher
  for (const n of ["disable_meridian_flip", "disable_tracking"]) assert(r.ende.includes(n)); assert(r.geschaltet.some(a => a[1] === "AGENT_IMAGER_BATCH" && a[2].COUNT === 7)); assert(r.geschaltet.some(a => a[2].OBJECT === 'M "31"'));
  // Die Anzeige verlässt sich auf die Nummern der Schritte
  const alle = l => l.flatMap(s => [s, ...(s.l ? alle(s.l) : [])]); assert.equal(z.zahl, 21); assert.equal(alle(z.l).find(s => s.art === "capture_batch").nr, 13); assert.equal(z.unklar, false); assert.equal(Q.lights(z.l)[0], 88 * mal)
}
// Beim ersten Fehler ist Schluss, und der Grund steht dabei. Ausgeschaltet wird trotzdem alles.
for (const [art, wort] of [["zufrueh", "vor dem Flip fertig"], ["schief", "Fehler beim Schwenken"], ["seite", "Pier-Seite"], ["daneben", "Position"], ["steht", "nicht weiter"]]) {
  const r = indigo(plan(5), n => n === 2 ? art : ""); assert.equal(r.fahrten.length, 2, art); assert.equal(r.l.length, 2); assert(!r.l[0].fehler); assert(r.l[1].fehler.includes(wort), art + ": " + r.l[1].fehler); assert(r.ende.includes("disable_tracking") && r.ende.includes("disable_meridian_flip")); assert.equal(stufen(r), "DEBUG,INFO") }
// Zu lange unterwegs: Kein neuer Durchgang, die Sonne könnte sonst zu nahe sein
{ const alt = plan(2), t = F.skript(alt).replace(/frist\\":\d+/, 'frist\\":60000'); assert(t !== F.skript(alt)); const echt = F.skript; F.skript = () => t; const r = indigo(alt); F.skript = echt; assert.equal(r.fahrten.length, 1); assert(r.fehler[0].includes("zu lange")) }
// Ein Ergebnis aus der Zeit vor den Durchgängen stört nicht
S.flip = { zeit: 1, alt: {}, da: 5 }; assert.deepEqual([...F.laeufe()], []); assert.equal(F.text(), "");
console.log("ok");

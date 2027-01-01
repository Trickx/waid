// SPDX-License-Identifier: GPL-3.0-only
/* Prüft, was die Statusseite aus den Werten macht. Aufruf: node tests/status.js */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
const t=fs.readFileSync(path.join(__dirname,"../waid/status.js"),"utf8"),{kopf,felder,vor,dauer}=new Function(t.slice(t.indexOf("const TAKT="),t.indexOf("const STATUS="))+";return{kopf,felder,vor,dauer}")();
const J=1e12,d={farbe:"gut",titel:"Alles läuft",zeilen:[],um:null};
assert.strictEqual(kopf(d,J,J+19e3).titel,"Alles läuft");
let k=kopf(d,J,J+2e4);assert.deepStrictEqual([k.farbe,k.titel],["achtung","Veraltet"]);assert.match(k.zeilen[1],/Zuletzt: Alles läuft/); // nie grün ohne frische Antwort
assert.strictEqual(kopf(null,J,J+1e3).titel,"Verbinde");assert.strictEqual(kopf(null,J,J+3e4).titel,"Waid fehlt");
assert.match(kopf({...d,um:J},J,J).zeilen[0],/^Um \d\d:\d\d Uhr$/);
assert.deepStrictEqual([vor(-5),vor(59e3),vor(6e5),vor(72e5)],["vor 0 s","vor 59 s","vor 10 min","vor 2 h"]);assert.deepStrictEqual([dauer(12),dauer(96),dauer(119.8)],["12 min","96 min","2:00 h"]);
const w=x=>Object.fromEntries(felder(x,J).map(([n,a,b])=>[n,[a,b]])),leer=Object.fromEntries(["guiding","rms","meridian","pier","nachfuehrung","geparkt","sensor","kuehlleistung","speicherziel","frei","letztes"].map(x=>[x,null]));
assert(Object.values(w(leer)).every(([a,b])=>a==="–"&&b===""));
const v=w({...leer,guiding:true,rms:.624,meridian:0,pier:"West",nachfuehrung:true,geparkt:false,sensor:-10,kuehlleistung:0,frei:0,letztes:{um:J-7e4,groesse:null,sterne:0,einheit:"″"}});
assert.deepStrictEqual([v.Guiding[0],v.Meridian,v.Montierung[0],v.Kamera,v.Speicher[0],v["Letztes Bild"]],["0,62″",["Jetzt","Pierseite West"],"Führt nach",["−10,0 °C","Kühlleistung 0 %"],"0 GB frei",["Keine Sterne","0 Sterne, vor 1 min"]]);
assert.strictEqual(w({...leer,guiding:false}).Guiding[0],"Aus");assert.strictEqual(w({...leer,geparkt:true,nachfuehrung:false}).Montierung[0],"Geparkt");
console.log("ok");

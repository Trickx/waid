// SPDX-License-Identifier: GPL-3.0-only
/* Prüft, wann Waid die Verbindung für verloren hält. Aufruf: node tests/kontakt.js */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
const t=fs.readFileSync(path.join(__dirname,"../waid/gemeinsam.js"),"utf8"),teil=t.slice(t.indexOf("const STILL="),t.indexOf("function verbindeNeu"));
const neu=(offen=true)=>{const K=new Function("offen","uhr",teil+";return KONTAKT")(offen,x=>"T"+x);Object.assign(K,{waid:1,indigo:1,takt:1,wach:0,weg:0});return K};
const lauf=(K,von,bis)=>{for(let s=von;s<=bis;s++)K.pruefe(s*1e3)};
let K=neu();lauf(K,1,15);assert.deepStrictEqual(K.text(15e3),[]);
lauf(K,16,40);assert.match(K.text(40e3)[0],/seit T1\. .*veraltet/); // die Zeit der letzten Antwort, nicht die der Warnung
K.indigo=39e3;assert.match(K.text(40e3)[0],/INDIGO antwortet noch/);
assert.strictEqual(K.da(41e3),false);assert.deepStrictEqual(K.text(41e3),[]); // INDIGO kam durch, der WebSocket bleibt
K=neu();lauf(K,1,30);assert.strictEqual(K.da(31e3),true);assert.strictEqual(K.da(36e3),false); // nur einmal neu verbinden
K=neu(false);lauf(K,1,30);assert.doesNotMatch(K.text(30e3)[0],/veraltet|INDIGO/); // dafür gibt es schon eine eigene Zeile
K=neu();lauf(K,1,3);lauf(K,3600,3612);assert.deepStrictEqual(K.text(3612e3),[]); // nach dem Aufwachen erst abwarten
lauf(K,3613,3620);assert.match(K.text(3620e3)[0],/seit T1/);
// Ein ungültiger Messwert macht nicht die ganze Nachricht unlesbar
const lies=new Function(t.slice(t.indexOf("function liesNachricht"),t.indexOf("function melde("))+";return liesNachricht")();
assert.deepStrictEqual(lies('{"a":{"items":[{ "name": "X", "target": inf, "value": -nan },{"name":"value: nan","value": 2}]}}'),{a:{items:[{name:"X",target:null,value:null},{name:"value: nan",value:2}]}});
assert.strictEqual(lies("{kaputt"),null);
// Die Bildkontrolle holt nur, was neu ist
const b=fs.readFileSync(path.join(__dirname,"../waid/bildkontrolle.js"),"utf8"),stand=new Function(b.slice(b.indexOf("const kontrollStand="),b.indexOf("async function holeKontrolle"))+";return kontrollStand")();
const z=(...t)=>t.map(t=>({t}));
assert.deepStrictEqual(stand({bilder:z(1,2,3)},{ab:3,anzahl:3,lauf:7,bilder:z(4)}).bilder,z(2,3,4));
assert.deepStrictEqual(stand({bilder:z(1,2)},{ab:2,anzahl:2,bilder:[]}).bilder,z(1,2));
assert.deepStrictEqual(stand({bilder:z(1,2)},{bilder:z(9)}).bilder,z(9));
console.log("ok");

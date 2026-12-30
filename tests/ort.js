// SPDX-License-Identifier: GPL-3.0-only
/* Prüft, welche Schreibweisen von Koordinaten Waid versteht. Aufruf: node tests/ort.js */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
const t=fs.readFileSync(path.join(__dirname,"../waid/ort.js"),"utf8"),liesOrt=eval(t.slice(t.indexOf("function liesOrt"),t.indexOf("const ORT="))+";liesOrt");
const gut={"50.123, 10.456":[50.123,10.456],"50.123,10.456":[50.123,10.456],"50,123, 10,456":[50.123,10.456],"50,123° N, 10,456° O":[50.123,10.456],"50.123° N 10.456° W":[50.123,-10.456],
  "-33.5 -70.25":[-33.5,-70.25],"33.5 S, 70.25 E":[-33.5,70.25],"N 50.5 E 10.25":[50.5,10.25],"N50° 30' E010° 15'":[50.5,10.25],"50°07'30\"N 10°30'36\"E":[50.125,10.51],"50° 7′ 30″ N, 10° 30′ 36″ O":[50.125,10.51],
  "10.5 E, 50.25 N":[50.25,10.5],"−33,5; 70,25":[-33.5,70.25],"0.5, 0":[.5,0],"https://maps.example/@50.123,10.456,15z":[50.123,10.456],"https://maps.example/?ll=50.123%2C10.456&q=x":[50.123,10.456],"https://maps.example/place/x!3d50.5!4d10.25":[50.5,10.25],
  "50 Nord, 10 Ost":[50,10],"Breite 50.5, Länge 10.25":[50.5,10.25]};
for(const[a,s]of Object.entries(gut)){const e=liesOrt(a);assert(e&&Math.abs(e.b-s[0])<1e-5&&Math.abs(e.l-s[1])<1e-5,a+" → "+JSON.stringify(e))}
for(const a of["","hallo","50.123","50,10","91, 10","50, 181","0, 0","50°70'N 10°E","50 N 10 S","50, 10, 300","1 2 3 4","https://maps.example/abc"])assert.strictEqual(liesOrt(a),null,a);
console.log("ok");

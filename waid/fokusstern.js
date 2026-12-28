// SPDX-License-Identifier: GPL-3.0-only
/* Helle Sterne zum Fokussieren: Vorschläge für den Standort und die Zeit, angefahren wird erst nach der Rückfrage in maske.js.
   Name, Rektaszension in Stunden, Deklination in Grad (J2000), Helligkeit in mag. Enge Doppelsterne und stark veränderliche fehlen. */
const FOKUSSTERNE=[
  ["Alpheratz",.1398,29.090,2.1],["Schedir",.6751,56.537,2.2],["Mirach",1.1622,35.621,2.1],["Hamal",2.1196,23.462,2],["Mirfak",3.4054,49.861,1.8],
  ["Aldebaran",4.5987,16.509,.9],["Capella",5.2782,45.998,.1],["Bellatrix",5.4189,6.350,1.6],["Elnath",5.4382,28.608,1.7],["Menkalinan",5.9921,44.947,1.9],
  ["Alhena",6.6285,16.399,1.9],["Procyon",7.6550,5.225,.4],["Pollux",7.7553,28.026,1.1],["Alphard",9.4598,-8.659,2],["Regulus",10.1395,11.967,1.4],
  ["Merak",11.0307,56.382,2.4],["Dubhe",11.0621,61.751,1.8],["Denebola",11.8177,14.572,2.1],["Alioth",12.9005,55.960,1.8],["Alkaid",13.7923,49.313,1.9],
  ["Arktur",14.2610,19.182,0],["Alphecca",15.5781,26.715,2.2],["Rasalhague",17.5822,12.560,2.1],["Eltanin",17.9434,51.489,2.2],["Wega",18.6156,38.784,0],
  ["Atair",19.8464,8.868,.8],["Sadr",20.3705,40.257,2.2],["Deneb",20.6905,45.280,1.3],["Alderamin",21.3097,62.585,2.5],["Enif",21.7364,9.875,2.4],["Scheat",23.0629,28.083,2.4]];
/* Bis zu fünf Sterne, der beste zuerst: hoch genug, nicht im Zenit, nicht kurz vor oder nach dem Meridian, nicht nahe der Sonne.
   Steht ein Ziel im Plan, das gerade zu sehen ist, zählt die Nähe dazu, denn mit der Richtung ändert sich der Fokus. Sonst zählt die Höhe. */
function fokussterne(t=Date.now()){
  const lst=sternzeit(t),p=P(),sonne=aequator(sonnenlaenge(t),0),tag=sonnenhoehe(t)>-6;if(isNaN(hoehe(0,0,t)))return[];
  const winkel=ra=>((lst-ra)%24+36)%24-12,ziel=p.ra!==undefined&&hoehe(p.ra,p.dec,t)>25;
  const l=FOKUSSTERNE.map(([n,ra,dec,mag])=>({n,ra,dec,mag,h:hoehe(ra,dec,t),ha:winkel(ra)})).filter(s=>s.h>=35&&s.h<=78&&Math.abs(s.ha)>=.4&&!(tag&&abstand(s.ra,s.dec,...sonne)<40));
  const note=s=>(ziel?abstand(s.ra,s.dec,p.ra,p.dec)+(winkel(p.ra)*s.ha<0?40:0):Math.abs(s.h-60))+(s.mag<.5?10:0);
  return l.sort((a,b)=>note(a)-note(b)).slice(0,5)}
const himmelsrichtung=s=>["Norden","Nordosten","Osten","Südosten","Süden","Südwesten","Westen","Nordwesten"][Math.round((()=>{
  const b=zahl(MON,"MOUNT_GEOGRAPHIC_COORDINATES","LATITUDE")*rad,h=s.ha*15*rad,d=s.dec*rad;return(Math.atan2(Math.sin(h),Math.cos(h)*Math.sin(b)-Math.tan(d)*Math.cos(b))/rad+180+360)%360})()/45)%8];

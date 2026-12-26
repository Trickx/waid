// SPDX-License-Identifier: GPL-3.0-only
/* Nachtsicht: gilt für alle Seiten und greift vor dem ersten Zeichnen, damit nichts hell aufblitzt. */
"use strict";
function nachtsicht(an){
  document.documentElement.classList.toggle("nacht",!!an);
  const m=document.querySelector("meta[name=theme-color]");if(m)m.content=an?"#0a0000":"#101418"}
try{nachtsicht((JSON.parse(localStorage.getItem("pa"))||{}).nacht)}catch(e){}

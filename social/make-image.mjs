import fs from 'node:fs';
let seed=7; const r=()=>(seed=(seed*16807)%2147483647)/2147483647;
let far='',near='',lights='',bokeh='';
for(let x=100;x<990;){const w=34+r()*46,h=90+r()*150;far+=`<rect x="${x}" y="${900-h}" width="${w}" height="${h+20}"/>`;x+=w+2}
for(let x=90;x<1000;){const w=48+r()*56,h=60+r()*150,cn=x>610&&x<790;const H=cn?h*.55:h;near+=`<rect x="${x}" y="${900-H}" width="${w}" height="${H+20}"/>`;
 for(let yy=900-H+12;yy<890;yy+=15)for(let xx=x+8;xx<x+w-9;xx+=12)if(r()<.42)lights+=`<rect x="${xx}" y="${yy}" width="5" height="7" fill="${r()<.8?'#ffd38a':'#ff8fa6'}" opacity="${.35+r()*.6}"/>`;x+=w+4}
for(let i=0;i<60;i++)bokeh+=`<circle cx="${100+r()*880}" cy="${440+r()*230}" r="${.8+r()*1.3}" fill="#fff" opacity="${.2+r()*.6}"/>`;
let ch='';const n=9,bw=1000/n;
for(let i=0;i<n;i++){const x=40+i*bw;ch+=`<rect x="${x}" y="${830-Math.sin((i+.5)/n*Math.PI)*42}" width="${bw+1}" height="310" rx="46" fill="url(#ch)"/>`}
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
<defs>
<linearGradient id="wall" x2="0" y2="1"><stop stop-color="#140b10"/><stop offset="1" stop-color="#2a0c18"/></linearGradient>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#151233"/><stop offset=".55" stop-color="#5a1f52"/><stop offset="1" stop-color="#ff5f6d"/></linearGradient>
<linearGradient id="ch"><stop stop-color="#5d0a22"/><stop offset=".45" stop-color="#e0264f"/><stop offset=".62" stop-color="#c91f46"/><stop offset="1" stop-color="#4b071b"/></linearGradient>
<linearGradient id="shade" x2="0" y2="1"><stop stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#0c0408" stop-opacity=".8"/></linearGradient>
<linearGradient id="table" x2="0" y2="1"><stop stop-color="#6b3a24"/><stop offset="1" stop-color="#2b130d"/></linearGradient>
<linearGradient id="lens" x2="1" y2="1"><stop stop-color="#5a5262"/><stop offset=".4" stop-color="#17131b"/><stop offset="1" stop-color="#08070a"/></linearGradient>
<radialGradient id="glow"><stop stop-color="#ffd08a" stop-opacity=".75"/><stop offset=".4" stop-color="#ff9d5c" stop-opacity=".25"/><stop offset="1" stop-color="#ff9d5c" stop-opacity="0"/></radialGradient>
<linearGradient id="lamp" x2="0" y2="1"><stop stop-color="#ffe9bd"/><stop offset="1" stop-color="#ffb65c"/></linearGradient>
<clipPath id="win"><rect x="90" y="420" width="900" height="480" rx="18"/></clipPath>
<filter id="blur"><feGaussianBlur stdDeviation="10"/></filter>
</defs>
<rect width="1080" height="1350" fill="url(#wall)"/>
<g clip-path="url(#win)"><rect x="90" y="420" width="900" height="480" fill="url(#sky)"/>${bokeh}
<circle cx="250" cy="530" r="44" fill="#ffe8cf"/><circle cx="250" cy="530" r="90" fill="#ffe8cf" opacity=".1"/>
<g fill="#4a1c49">${far}</g>
<g fill="#1a0d22"><path d="M693 900 L699 610 H709 L715 900Z"/><path d="M676 604 Q704 586 732 604 L726 622 Q704 632 682 622Z"/><rect x="699" y="548" width="10" height="66"/><rect x="697" y="540" width="14" height="14" rx="3"/><path d="M702 540 L704 446 L706 540Z"/></g>
<rect x="680" y="606" width="48" height="4" fill="#ff2e63"/><circle cx="704" cy="448" r="4" fill="#ff2e63"/><circle cx="704" cy="448" r="12" fill="#ff2e63" opacity=".3"/>
<g fill="#1a0d22">${near}</g>${lights}
<path d="M90 420 H330 L150 900 H90Z" fill="#fff" opacity=".035"/></g>
<g fill="none" stroke="#0b0508" stroke-width="16"><rect x="90" y="420" width="900" height="480" rx="18"/><path d="M390 420V900" stroke-width="10"/><path d="M850 420V900" stroke-width="10"/></g>
<rect x="82" y="412" width="916" height="496" rx="24" fill="none" stroke="#8a5a3a" stroke-width="3"/>
<g>${ch}<rect x="0" y="960" width="1080" height="180" fill="url(#shade)"/></g>
<circle cx="250" cy="960" r="300" fill="url(#glow)"/>
<ellipse cx="540" cy="1150" rx="560" ry="66" fill="#1c0b08"/><ellipse cx="540" cy="1136" rx="560" ry="64" fill="url(#table)"/><ellipse cx="250" cy="1132" rx="190" ry="30" fill="#ffc27a" opacity=".35" filter="url(#blur)"/>
<g><ellipse cx="250" cy="1140" rx="54" ry="13" fill="#b98545"/><rect x="245" y="1000" width="10" height="138" fill="#d9a55f"/><path d="M206 920 H294 L326 1010 H174Z" fill="url(#lamp)"/></g>
<g><ellipse cx="540" cy="1152" rx="128" ry="12" fill="#000" opacity=".45" filter="url(#blur)"/><path d="M428 1148 L442 1040 H638 L652 1148Z" fill="#fbf3e6"/><path d="M442 1040 L450 1034 H630 L638 1040Z" fill="#cdbfa8"/><path d="M441 1138 L452 1050 H628 L639 1138Z" fill="none" stroke="#c49a5a" stroke-width="2"/><text x="540" y="1107" text-anchor="middle" font-family="Georgia" font-weight="700" font-size="23" letter-spacing="2" fill="#1b1014">RESERVED</text></g>
<g transform="translate(728 1108)"><ellipse cx="82" cy="50" rx="92" ry="8" fill="#000" opacity=".5" filter="url(#blur)"/><path d="M2 8 Q36 -2 74 8 Q80 50 42 52 Q6 50 2 8Z M90 8 Q128 -2 162 8 Q158 50 122 52 Q84 50 90 8Z" fill="url(#lens)" stroke="#050405" stroke-width="6"/><path d="M72 14 Q82 6 92 14" fill="none" stroke="#050405" stroke-width="7"/><path d="M14 16 L34 12 L20 34Z M102 16 L122 12 L108 34Z" fill="#fff" opacity=".28"/></g>
<g transform="translate(958 1000)"><ellipse cx="0" cy="134" rx="36" ry="8" fill="#f7dfe4" opacity=".55"/><path d="M0 62V132" stroke="#f7dfe4" stroke-width="5" opacity=".75"/><path d="M-50 8 Q-42 64 0 66 Q42 64 50 8Z" fill="#ff7d97" opacity=".8"/><ellipse cx="0" cy="8" rx="50" ry="10" fill="#ffb3c2" opacity=".9"/><path d="M-36 20 Q-30 48 -12 56" stroke="#fff" stroke-width="4" fill="none" opacity=".6"/></g>
<g font-family="Georgia" font-weight="700" fill="#fff"><text x="84" y="178" font-size="116" letter-spacing="-3">Who’s in the</text><text x="84" y="300" font-size="116" letter-spacing="-3">next booth<tspan fill="#ff2e63">?</tspan></text></g>
<text x="88" y="366" font-family="Helvetica Neue" font-size="33" fill="#f0dfe4">Fictional celebrity stories set in real Toronto spots</text>
<rect y="1210" width="1080" height="140" fill="#0d070a"/>
<text x="84" y="1302" font-family="Georgia" font-weight="700" font-size="66" letter-spacing="-1" fill="#fff">Rumors<tspan fill="#ff2e63">.</tspan></text>
<rect x="728" y="1250" width="268" height="60" rx="30" fill="#ff2e63"/><text x="862" y="1290" text-anchor="middle" font-family="Helvetica Neue" font-weight="700" font-size="27" letter-spacing="2" fill="#14060b">100% FICTION</text>
</svg>`;

import {createRequire} from 'node:module';
const sharp=createRequire(process.argv[2]+'/package.json')('sharp');
const out=process.argv[2]+'/social/';
const save=async(v,w,h,f)=>{const b=await sharp(Buffer.from(v),{density:144}).resize(w*2,h*2).png().toBuffer();await sharp(b).resize(w,h).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toFile(out+f)};
await save(svg,1080,1350,'rumors-launch-portrait.jpg');
const defs=svg.match(/<defs>[\s\S]*<\/defs>/)[0];
const scene=svg.slice(svg.indexOf('<g clip-path="url(#win)">'),svg.indexOf('<g font-family="Georgia" font-weight="700" fill="#fff"><text x="84" y="178"'));
const L=['Who’s','in the','next','booth'];
const wide=`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">${defs}
<linearGradient id="fade"><stop stop-color="#1b0c13"/><stop offset=".45" stop-color="#1b0c13"/><stop offset="1" stop-color="#1b0c13" stop-opacity="0"/></linearGradient>
<rect width="1600" height="900" fill="#1b0c13"/>
<g transform="translate(454 -405) scale(1.062)">${scene}</g>
<rect x="400" width="230" height="900" fill="url(#fade)"/><rect width="401" height="900" fill="#1b0c13"/>
<g font-family="Georgia" font-weight="700" fill="#fff" font-size="112" letter-spacing="-3">${L.map((t,i)=>`<text x="70" y="${170+i*112}">${t}${i==3?'<tspan fill="#ff2e63">?</tspan>':''}</text>`).join('')}</g>
<g font-family="Helvetica Neue" font-size="31" fill="#f0dfe4"><text x="74" y="576">Fictional celebrity</text><text x="74" y="616">stories set in real</text><text x="74" y="656">Toronto spots</text></g>
<rect x="72" y="696" width="250" height="56" rx="28" fill="#ff2e63"/><text x="197" y="734" text-anchor="middle" font-family="Helvetica Neue" font-weight="700" font-size="25" letter-spacing="2" fill="#14060b">100% FICTION</text>
<text x="70" y="838" font-family="Georgia" font-weight="700" font-size="60" letter-spacing="-1" fill="#fff">Rumors<tspan fill="#ff2e63">.</tspan></text></svg>`;
await save(wide,1600,900,'rumors-launch-x.jpg');

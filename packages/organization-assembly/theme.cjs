'use strict';

const {taskStates}=require('./catalog.json');
function taskColors(swatches){
  return Object.fromEntries(taskStates.map(({color},index)=>[color,swatches[index]]));
}

// Persist the original v2 palette only. Component roles are derived at render time.
const defaultTheme = {
  primary:'#2b6794', primaryHover:'#1e527a', accentSurface:'#e9f3fa', background:'#f5f7fa',
  surface:'#ffffff', text:'#1d2935', muted:'#788694', border:'#e7ebf0', sidebar:'#ffffff',
  navigationActive:'#e9f3fa', navigationText:'#2b6794', button:'#2b6794', buttonText:'#ffffff',
  quietButton:'#ffffff', quietButtonText:'#2b6794',
  ...taskColors(['#f4382d','#f7b53d','#267cf2','#c9c9c9']),
};
const themeKeys = Object.keys(defaultTheme);
const rgb = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
function luminance(hex) {
  const [r,g,b] = rgb(hex).map(n => n/255).map(n => n<=.04045 ? n/12.92 : ((n+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b;
}
function contrast(a,b) {
  const x=luminance(a), y=luminance(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
function mix(a,b,fraction) {
  const other=rgb(b);
  return '#'+rgb(a).map((n,i)=>Math.round(n+(other[i]-n)*fraction).toString(16).padStart(2,'0')).join('');
}

// Preserve the selected hue where possible. Never write corrections back into a user's palette.
function readable(ink, surfaces, minimum=4.5) {
  const score = color => Math.min(...surfaces.map(bg => contrast(color,bg)));
  if (score(ink)>=minimum) return ink;
  const end = score('#000000')>score('#ffffff') ? '#000000' : '#ffffff';
  let lo=0, hi=1;
  for(let i=0;i<10;i++) {
    const mid=(hi+lo)/2;
    if(score(mix(ink,end,mid))>=minimum) hi=mid;
    else lo=mid;
  }
  return mix(ink,end,hi);
}

function resolveTheme(overrides={}) {
  const base={...defaultTheme};
  for(const key of themeKeys) {
    const value=overrides?.[key];
    if(typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)) base[key]=value.toLowerCase();
  }
  const {surface,background,sidebar,button,accentSurface}=base;
  const dark=luminance(surface)<.18;
  const t={...base};
  t.card=surface;
  t.cardText=readable(base.text,[surface]);
  t.pageText=readable(base.text,[background]);
  t.field=mix(surface,background,.36);
  t.subtle=mix(surface,t.cardText,dark ? .075:.04);
  t.hover=mix(surface,base.primary,dark ? .16:.085);
  t.overlay=mix(surface,t.cardText,dark ? .045:0);
  const panels=[surface,t.field,t.subtle,t.overlay,t.hover];
  // A mixed light/dark page and card use their own local foreground pair.
  if ((luminance(background)<.18)===dark) panels.push(background);
  t.text=readable(base.text,panels);
  t.muted=readable(base.muted,panels);
  t.primary=readable(base.primary,panels);
  t.primaryHover=readable(base.primaryHover,panels);
  t.fieldText=readable(base.text,[t.field]);
  t.placeholder=readable(base.muted,[t.field]);
  t.controlBorder=readable(base.border,[t.field,surface],3);
  t.focus=readable(t.primary,[t.field,surface],3);
  t.accentText=readable(base.primary,[accentSurface]);
  t.sidebarText=readable(base.text,[sidebar],7);
  t.sidebarMuted=readable(base.muted,[sidebar],5);
  t.sidebarHover=mix(sidebar,t.sidebarText,.09);
  t.sidebarHoverText=readable(base.text,[t.sidebarHover]);
  t.navigationText=readable(base.navigationText,[base.navigationActive]);
  t.buttonText=readable(base.buttonText,[button]);
  t.buttonHover=mix(button,t.buttonText,.11);
  t.buttonHoverText=readable(t.buttonText,[t.buttonHover]);
  t.quietButtonText=readable(base.quietButtonText,[base.quietButton]);
  t.onPrimary=readable(base.buttonText,[t.primary]);
  const intents=dark
    ? {success:'#7eddb7',warning:'#ffca72',danger:'#ff998f',info:t.primary,special:'#cfb7ff'}
    : {success:'#09634a',warning:'#855009',danger:'#ad3035',info:t.primary,special:'#7152a0'};
  for(const [role,value] of Object.entries(intents)) {
    t[role+'Surface']=mix(surface,value,dark ? .155:.085);
    t[role]=readable(value,[...panels,t[role+'Surface']]);
  }
  // Preserve the original classic group band. Other palettes tint the card with their resolved primary.
  const classicBand=surface===defaultTheme.surface && base.primary===defaultTheme.primary;
  t.groupSurface=classicBand?'#f3f7fa':t.infoSurface;
  t.groupText=readable(classicBand && base.text===defaultTheme.text?'#304d62':t.primary,[t.groupSurface]);
  t.groupMuted=readable(classicBand && base.muted===defaultTheme.muted?'#5f7384':base.muted,[t.groupSurface]);
  // Task glyphs follow the skin. Text on status fills still uses per-state contrast.
  t.taskIcon=dark?'#000000':'#ffffff';
  for(const {color:key} of taskStates) {
    const adjustedFill=readable(base[key],[surface,t.subtle],3);
    t[key]=base[key]===defaultTheme[key] ? base[key] : adjustedFill;
    let strength=dark ? .21 : .12;
    let tint=mix(surface,t[key],strength);
    while(strength>0 && contrast(adjustedFill,tint)<3){
      strength=Math.max(0,strength-.02);
      tint=mix(surface,t[key],strength);
    }
    t[key+'Surface']=tint;
    t[key+'SurfaceText']=readable(t[key],[tint]);
    t[key+'Body']=readable(base.text,[tint]);
    t[key+'Ink']=readable(base[key],panels);
    t[key+'Text']=readable(base.text,[t[key]]);
  }
  const adjusted=themeKeys.filter(key=>t[key]!==base[key]);
  return {scheme:dark?'dark':'light', colors:t, adjusted};
}

const motionLevels=['off','subtle','standard','full'];
module.exports={motionLevels,defaultTheme,themeKeys,resolveTheme,contrast,mix,taskColors};

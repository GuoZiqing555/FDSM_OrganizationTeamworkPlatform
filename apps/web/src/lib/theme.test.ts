import {describe, expect, it} from 'vitest';
import {contrast, defaultTheme, resolveTheme, themeKeys} from '../../../../packages/organization-assembly/theme.cjs';

import {styles} from '../../../../packages/organization-assembly/styles.cjs';
import {groups} from '../../../../packages/organization-assembly/palettes.cjs';
import {taskStates} from '../../../../packages/organization-assembly/catalog.cjs';

describe('organization themes',()=>{
  it('uses white icons on the default skin and follows the skin even for customized task fills',()=>{
    expect(resolveTheme().colors.taskIcon).toBe('#ffffff');
    expect(resolveTheme({surface:'#101020',taskTodo:'#111111'}).colors.taskIcon).toBe('#000000');
    expect(resolveTheme({surface:'#ffffff',taskTodo:'#ffff00'}).colors.taskIcon).toBe('#ffffff');
  });
  it('restores the classic category band and derives it for custom skins',()=>{
    expect(resolveTheme().colors).toMatchObject({
      groupSurface:'#f3f7fa',groupText:'#304d62',groupMuted:'#5f7384',
    });
    const custom=resolveTheme({primary:'#922b51'}).colors;
    expect(custom.groupSurface).not.toBe('#f3f7fa');
    expect(custom.groupSurface).not.toBe(custom.card);
  });
  it('renders the original classic task fills even on white cards',()=>{
    const {colors}=resolveTheme();
    expect(taskStates.map(({color})=>colors[color])).toEqual(['#f4382d','#f7b53d','#267cf2','#c9c9c9']);
  });
  it('preserves bright, distinct task marks on cards and status labels for every preset',()=>{
    for(const palette of [...Object.values(styles).map(s=>s.colors),...groups.flatMap(([,items])=>items.map(([,p])=>p))]){
      const {colors,adjusted}=resolveTheme(palette);
      const swatches=taskStates.map(({color,key})=>{
        expect(adjusted).not.toContain(color);
        const rgb=colors[color].slice(1).match(/../g)!.map(hex=>parseInt(hex,16));
        const max=Math.max(...rgb),chroma=max-Math.min(...rgb);
        if(key!=='not_needed'){
          expect(max,color).toBeGreaterThanOrEqual(150);
          expect(chroma/max,color).toBeGreaterThan(.5);
        }
        expect(colors).not.toHaveProperty(color+'Edge');
        expect(contrast(colors[color+'SurfaceText'],colors[color+'Surface']),color).toBeGreaterThanOrEqual(4.5);
        return rgb;
      });
      for(const [index,rgb] of swatches.entries())for(const other of swatches.slice(index+1)){
        expect(Math.hypot(...rgb.map((v,i)=>v-other[i]))).toBeGreaterThan(60);
      }
    }
  });
  it('keeps the complete style catalog independent of per-organization overrides',()=>{
    expect(groups.flatMap(([,items])=>items)).toHaveLength(20);
    expect(styles.grid.tokens.cardRadius).toBe('0px');
    expect(styles.tide.tokens.cardRadius).toBe('24px');
    expect(styles.journal.tokens.display).not.toBe(styles.grid.tokens.display);
    for(const style of Object.values(styles)){
      expect(Object.keys(style.tokens)).toEqual(Object.keys(styles.classic.tokens));
      expect(Object.keys(style.colors).sort()).toEqual([...themeKeys].sort());
    }
  });
  it.each([
    ...Object.values(styles).map(item=>item.colors),
    ...groups.flatMap(([,items])=>items.map(([,colors])=>colors)),
    {},
    {surface:'#212730',background:'#131820',sidebar:'#151f34',text:'#121212',muted:'#292929'},
    {sidebar:'#051830',button:'#feef10',buttonText:'#eeeeee',navigationActive:'#171717'},
    {surface:'#000000',background:'#000000',primary:'#ffea36',text:'#ffffff'},
  ])('resolves foregrounds against their actual backgrounds',overrides=>{
    const {colors,scheme}=resolveTheme(overrides as Record<string,string>);
    expect(colors.taskIcon).toBe(scheme==='dark'?'#000000':'#ffffff');
    expect(colors.groupSurface).not.toBe(colors.card);
    for(const [text,bg] of [
      ['groupText','groupSurface'],['groupMuted','groupSurface'],
      ['taskInProgressInk','overlay'],['taskDoneInk','overlay'],['cardText','card'],['muted','card'],['text','subtle'],['placeholder','field'],
      ['sidebarText','sidebar'],['sidebarMuted','sidebar'],['navigationText','navigationActive'],
      ['buttonText','button'],['buttonHoverText','buttonHover'],['quietButtonText','quietButton'],
      ['accentText','accentSurface'],['success','successSurface'],['warning','warningSurface'],
      ['danger','dangerSurface'],['taskInProgressText','taskInProgress'],
    ])expect(contrast(colors[text],colors[bg]),text).toBeGreaterThanOrEqual(4.5);
    for(const {color:key} of taskStates){
      expect(contrast(colors[key+'Ink'],colors.surface),key).toBeGreaterThanOrEqual(3);
      expect(contrast(colors[key+'Body'],colors[key+'Surface']),key).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors[key+'SurfaceText'],colors[key+'Surface']),key).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors[key+'Text'],colors[key]),key).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors.focus,colors.field)).toBeGreaterThanOrEqual(3);
    for(const color of Object.values(colors))expect(color).toMatch(/^#[a-f0-9]{6}$/);
  });

  it('keeps message text and progress labels legible when custom text and cards have opposite schemes',()=>{
    for(const surface of ['#101020','#f0faff','#858585']){
      for(const taskDone of ['#ffffff','#feba54','#003322','#000000']){
        const {colors:c}=resolveTheme({text:'#ffffff',surface,taskDone});
        expect(contrast(c.taskDoneBody,c.taskDoneSurface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.taskDoneSurfaceText,c.taskDoneSurface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps the persisted v2 keys separate from generated component colors',()=>{
    const selected=Object.freeze({text:'#fefefe',button:'red',extra:'url(example)'});
    const {colors,adjusted}=resolveTheme(selected);
    expect(themeKeys).toHaveLength(19);
    expect(colors.button).toBe(defaultTheme.button);
    expect(colors).not.toHaveProperty('extra');
    expect(adjusted).toContain('text');
    expect(selected.text).toBe('#fefefe');
    expect(resolveTheme({surface:'#000000'}).scheme).toBe('dark');
  });
});

const fs=require('fs');const p='apps/web/src/components/document-sheet.tsx';let s=fs.readFileSync(p,'utf8');
s=s.replace("if(mod&&e.key.toLowerCase()==='x'){if(!editable)e.preventDefault();return;}","if(mod&&e.key.toLowerCase()==='x'){if(!editable)e.preventDefault();else if(navigator.clipboard?.writeText){e.preventDefault();void cutToClipboard();}return;}");
s=s.replace(' const copy=(e:',` const displaySnapshot=()=>snapshot(doc,selection).map((row,dr)=>row.map((_,dc)=>cellAt({r:selection.r0+dr,c:selection.c0+dc})));
 const cutToClipboard=async()=>{const source={...selection},original=JSON.stringify(snapshot(doc,source)),cells=displaySnapshot(),plain=serializeTSV(cells);try{await navigator.clipboard.writeText(plain);localClipboard={cells,plain};if(JSON.stringify(snapshot(doc,source))!==original){setNotice('剪切区域已被其他修改更新，内容已复制，原区域保留。');return;}clearRange(doc,source);}catch{setNotice('无法写入剪贴板，原内容已保留。');}};
 const copy=(e:`).replace('const cells=snapshot(doc,selection),plain=serializeTSV(cells);try','const cells=displaySnapshot(),plain=serializeTSV(cells);try');
s=s.replace('<th key={c} onClick','<th scope="col" key={c} onClick').replace("<th onClick={e=>selectHeader('row'","<th scope=\"row\" onClick={e=>selectHeader('row'");
s=s.replace("lineHeight(bindings[key]?.label??rel.label,widths[c],true,canvas,Number(sizes.get(key))||13)","lineHeight(bindings[key]?.label??rel.label,widths[c],true,canvas,Number(sizes.get(key))||13)+(['people','person','task_assignees'].includes(rel.kind)?20:0)");
// Selection remains valid when the generated view loses rows or changes tabs.
s=s.replace(' const heights=minHeights.map'," useEffect(()=>{setAnchor(p=>({r:Math.min(rows-1,p.r),c:Math.min(cols-1,p.c)}));setFocus(p=>({r:Math.min(rows-1,p.r),c:Math.min(cols-1,p.c)}));},[rows,cols]);\n const heights=minHeights.map");
s=s.replace('value={heights[focus.r]}','value={heights[focus.r]||32}').replace('value={widths[focus.c]}','value={widths[focus.c]||140}');
fs.writeFileSync(p,s);
const t='apps/web/src/components/document-sheet.test.tsx';s=fs.readFileSync(t,'utf8').replace("screen.getByRole('button',{name:'新标题 ↗'})","screen.getByTitle('打开新标题')");fs.writeFileSync(t,s);

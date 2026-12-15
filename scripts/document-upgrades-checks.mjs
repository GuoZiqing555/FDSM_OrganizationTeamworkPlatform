import {fixtureAccount} from './test-organization.mjs';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {randomUUID} from 'node:crypto';
export async function checkDocumentUpgrades({req,eq,loaded,sync,base,token,writer,reader,survey}){
 const upload=async(buffer,name,type)=>{const form=new FormData();form.append('file',new Blob([buffer],{type}),name);return req('assets/upload',form);};
 const book=new ExcelJS.Workbook(),first=book.addWorksheet('预算'),second=book.addWorksheet('人员');
 first.getCell('A1').value='第一张';first.getCell('A1').font={bold:true,size:18};first.getCell('A1').alignment={horizontal:'center',vertical:'bottom'};
 second.getCell('A1').value='第二张';second.getCell('B2').value={formula:'1+2',result:3};second.getColumn(1).width=35;second.getRow(1).height=60;
 const asset=await upload(await book.xlsx.writeBuffer(),'多表.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 const parsed=await req('documents/parse-asset',{asset_id:asset.asset_id,version_id:asset.version_id,kind:'sheet'});
 const doc=await loaded(parsed.id),tab=doc.getArray('sheetTabs').get(0);eq(doc.getText('cell:0:0').toString(),'第一张');eq(doc.getText('cell:'+tab+'|0:0').toString(),'第二张');eq(doc.getText('cell:'+tab+'|1:1').toString(),'3');eq(doc.getMap('verticalAlignments').get('0:0'),'bottom');eq(doc.getMap('sheetNames').get(tab),'人员');
 const exportResponse=await fetch(base+'/documents/'+parsed.id+'/export.xlsx',{headers:{Authorization:'Bearer '+token}});eq(exportResponse.status,200);const exported=new ExcelJS.Workbook();await exported.xlsx.load(Buffer.from(await exportResponse.arrayBuffer()));
 eq(exported.worksheets.length,2);eq(exported.worksheets[0].name,'预算');eq(exported.worksheets[1].name,'人员');eq(exported.worksheets[0].getCell('A1').value,'第一张');eq(exported.worksheets[1].getCell('A1').value,'第二张');eq(exported.worksheets[0].getCell('A1').alignment.vertical,'bottom');eq(exported.worksheets[0].getCell('A1').font.size,18);eq(exported.worksheets[1].getColumn(1).width,35);eq(exported.worksheets[1].getRow(1).height,60);
 const project=await req('projects',{name:'解析测试'}),task=await req('tasks',{project_id:project.id,title:'策划案',template_key:'upload'});
 const linked=await req('documents/parse-asset',{asset_id:asset.asset_id,task_id:task.id,kind:'sheet'}),detail=await req('documents/'+linked.id),taskDetail=await req('tasks/'+task.id);eq(detail.task_id,task.id);eq(taskDetail.workspace.components.some(c=>c.type==='document'&&c.id===detail.component_id),true);
 await req('documents/'+linked.id,{title:'更名后的表格'},'PATCH');eq((await loaded(linked.id)).getMap('meta').get('title'),'更名后的表格');
 const copy=await req('documents/'+linked.id+'/copy',{}),copyDetail=await req('documents/'+copy.id);eq(copyDetail.task_id,task.id);eq((await loaded(copy.id)).getText('cell:0:0').toString(),'第一张');
 const surveyCopy=await req('documents/'+survey.id+'/copy',{});eq((await req('documents/'+surveyCopy.id)).published,false);eq((await req('documents/'+surveyCopy.id+'/results')).total,0);eq((await loaded(surveyCopy.id)).getArray('questions').length,(await loaded(survey.id)).getArray('questions').length);
 const zip=new JSZip();zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>新骨营策划案</w:t></w:r></w:p></w:body></w:document>');
 const wordAsset=await upload(await zip.generateAsync({type:'nodebuffer'}),'策划.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document');const word=await req('documents/parse-asset',{asset_id:wordAsset.asset_id,task_id:task.id,kind:'word'});eq((await loaded(word.id)).getXmlFragment('default').toString().includes('<paragraph>新骨营策划案</paragraph>'),true);
 const invalid=await upload(Buffer.from('invalid file'),'invalid.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');await req('documents/parse-asset',{asset_id:invalid.asset_id,kind:'sheet'},'POST',400);
 await req('documents/parse-asset',{asset_id:asset.asset_id,kind:'survey'},'POST',400);await req('documents/parse-asset',{asset_id:asset.asset_id,kind:'sheet'},'POST',403,reader);
 await req('documents/'+parsed.id,undefined,'DELETE',403,writer);await req('asset/'+asset.asset_id,undefined,'DELETE',403,writer);
 for(const role of ['teacher','secretary']){const username=role+randomUUID().slice(0,8);await req('people',{username,display_name:role,...fixtureAccount(role)});const auth=(await req('auth/login',{username,password:'12345'})).token;
  const target=await req('documents',{kind:'word',title:'待删除'});eq((await req('documents/'+target.id,undefined,'GET',200,auth)).can_delete,true);await req('documents/'+target.id,undefined,'DELETE',200,auth);await req('documents/'+target.id,undefined,'GET',404);
  const file=await upload(Buffer.from('测试'),'待删除.txt','text/plain');await req('asset/'+file.asset_id,undefined,'DELETE',200,auth);
 }
 await req('documents/'+copy.id,undefined,'DELETE');await req('documents/'+copy.id,undefined,'GET',404);
}

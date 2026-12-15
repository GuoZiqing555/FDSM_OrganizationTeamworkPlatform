import {PGlite} from '@electric-sql/pglite';
import {expect,it} from 'vitest';
import {schema} from './schema';

it('starts with an empty template library and default appearance',async()=>{
 const db=new PGlite();
 try{
  await db.exec(schema);
  const tables=(await db.query<{tablename:string}>("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows.map(row=>row.tablename);
  expect(tables).toContain('notification_channel_deliveries');
  for(const retired of ['templates','template_versions','organization_template_seeds','wechat_deliveries','feature_settings','file_storage_settings','entity_mentions'])expect(tables).not.toContain(retired);
  const projects=await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='projects' AND column_name IN ('parent_project_id','is_historical','inherit_references')");
  expect(projects.rows).toEqual([]);
  expect((await db.query('SELECT * FROM organization_templates')).rows).toEqual([]);
  expect((await db.query('SELECT * FROM organization_appearance')).rows).toEqual([
   {id:1,version:0,motion_level:'full',style:'classic',colors:{},allow_personal:false},
  ]);
  expect((await db.query('SELECT * FROM account_appearance')).rows).toEqual([]);
  expect((await db.query('SELECT * FROM organization_announcement')).rows).toEqual([
   {id:1,version:0,heading:null,content:null},
  ]);
 }finally{await db.close();}
},30000);

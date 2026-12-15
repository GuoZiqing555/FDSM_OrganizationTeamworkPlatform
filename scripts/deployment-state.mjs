import {existsSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';

// This directory belongs to the new development baseline. Keep it stable across updates.
export const stateDir=path.resolve(process.env.DEPLOYMENT_STATE_DIR||fileURLToPath(new URL('../.data/deployment-v1/',import.meta.url)));
export const dbPath=path.join(stateDir,'registry.sqlite');
export const registryVersion=1;

export function incompatibleRegistry(db){
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(version===registryVersion)return false;
  return version!==0||!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").get();
}

// The Windows launcher needs to know whether to prompt before starting the server.
export function accountStatus(){
  if(!existsSync(dbPath))return 'new';
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    if(incompatibleRegistry(db))return 'incompatible';
    const table=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='owner'").get();
    return table&&db.prepare('SELECT 1 FROM owner WHERE id=1').get()?'existing':'new';
  }finally{db.close();}
}

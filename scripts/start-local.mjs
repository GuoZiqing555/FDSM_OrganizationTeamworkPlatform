import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalProcesses, StopRequested } from './local-processes.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const apiPort = Number(process.env.PORT || 3001);
const webPort = Number(process.env.WEB_PORT || 3000);
const apiBase = `http://127.0.0.1:${apiPort}/api`;
const webBase = `http://127.0.0.1:${webPort}`;
const apiEntry=path.join(root,'apps/api/dist/main.js');
const webBuild=path.join(root,'apps/web/.next/BUILD_ID');
const nextEntry=path.join(root,'node_modules/next/dist/bin/next');
const logDir = path.join(root, '.data', 'logs', `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`);
const services = new LocalProcesses(logDir);
const rebuildCommand=process.platform==='win32'?'双击「重新编译.cmd」':'运行 scripts/rebuild-ubuntu.sh';
const onInterrupt = () => services.requestStop('SIGINT');
const onTerminate = () => services.requestStop('SIGTERM');
process.on('SIGINT', onInterrupt);
process.on('SIGTERM', onTerminate);

async function occupied(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.any([services.controller.signal, AbortSignal.timeout(1200)]) });
    await response.body?.cancel();
    return true;
  } catch { return false; }
}

try {
  const hasFile=file=>fs.stat(file).then(info=>info.isFile()).catch(error=>{
    if(error.code==='ENOENT')return false;
    throw error;
  });
  if(!await hasFile(nextEntry))throw new Error(`缺少运行依赖。请先${rebuildCommand}，再启动主应用。`);
  const {parse}=await import('dotenv');
  let configuredData={};
  try{configuredData=parse(await fs.readFile(path.join(root,'.env')));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const dataDir=path.resolve(root,process.env.DATA_DIR||configuredData.DATA_DIR||'.data');
  services.log(`启动器 PID=${process.pid} Node=${process.version} 平台=${process.platform}/${process.arch}`);
  const [apiOccupied, webOccupied] = await Promise.all([occupied(`${apiBase}/health`), occupied(`${webBase}/login`)]);
  if (apiOccupied && webOccupied) console.log(`主应用已在运行：${webBase}/login`);
  else if (apiOccupied || webOccupied) throw new Error('主应用端口有一个已被占用，请先关闭占用该端口的服务');
  else {
    console.log(`本次运行日志：${logDir}`);
    if(await hasFile(path.join(root,'.data/rebuild-incomplete')))throw new Error(`重新编译正在进行或上次未完成。请等待完成，或${rebuildCommand}重试。`);
    if(!await hasFile(apiEntry)||!await hasFile(webBuild))throw new Error(`缺少构建产物。请先${rebuildCommand}，再启动主应用。`);
    const api = services.launch('API', process.execPath, [apiEntry], {
      cwd: root, env: { ...process.env, NODE_ENV: 'local', PORT: String(apiPort), API_HOST: '127.0.0.1' },
    });
    await services.ready(`${apiBase}/health`, api);
    let firstStart = true;
    const startWeb = () => services.launch('Web', process.execPath,
      [nextEntry, 'start', '-p', String(webPort), '-H', '127.0.0.1'], {
        cwd: path.join(root, 'apps/web'),
        env: { ...process.env, NODE_ENV: 'production', API_UPSTREAM: `http://127.0.0.1:${apiPort}` },
      });
    await services.superviseWeb(api, startWeb, `${webBase}/login`, {
      onReady: restarts => {
        console.log(`\n${firstStart ? '组织运营工作台已就绪' : 'Web 已恢复'}：${webBase}/login`);
        if (firstStart) console.log(`按 Ctrl+C 停止服务。数据目录：${dataDir}\n`);
        firstStart = false;
      },
      onRestart: message => console.error(message),
    });
  }
} catch (error) {
  if (!(error instanceof StopRequested)) {
    services.log(error.stack || String(error));
    console.error(error);
    console.error(`完整运行日志：${logDir}`);
    process.exitCode = 1;
  }
} finally {
  await services.stop();
  process.off('SIGINT', onInterrupt);
  process.off('SIGTERM', onTerminate);
}

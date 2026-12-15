// Exercise the real React component and its autosave hooks in the web test environment.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';

const cwd=fileURLToPath(new URL('../apps/web/',import.meta.url));
const require=createRequire(join(cwd,'package.json'));
const cli=join(dirname(require.resolve('vitest/package.json')),'vitest.mjs');
const result=spawnSync(process.execPath,[cli,'run','src/components/event-editor.test.tsx'],{cwd,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;

// Keep the original CLI entry point. Use the web project's real JSX transform, React and aliases.
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const cwd=fileURLToPath(new URL('../apps/web/',import.meta.url));
const require=createRequire(path.join(cwd,'package.json'));
const cli=path.join(path.dirname(require.resolve('vitest/package.json')),'vitest.mjs');
execFileSync(process.execPath,[cli,'run','task-ui-regressions.test.tsx'],{cwd,stdio:'inherit'});

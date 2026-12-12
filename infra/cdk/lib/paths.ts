import * as path from 'path';
import * as fs from 'fs';

/**
 * Root of the CDK project (the infra/cdk folder holding cdk.json), resolved the same way
 * whether the app runs from TypeScript or as compiled JS (node cdk.out/ts/bin/app.js),
 * so asset paths do not depend on where the compiled file lands.
 */
function findCdkRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, 'cdk.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export const CDK_ROOT = findCdkRoot();
export const REPO_ROOT = path.resolve(CDK_ROOT, '../..');
export const BACKEND_HANDLERS = path.join(REPO_ROOT, 'backend/src/handlers');
export const CDK_LIB = path.join(CDK_ROOT, 'lib');

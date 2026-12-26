// Runs the app checks side by side, each with its own app and database.
//   npm run build && npm run test:app
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const run = (file) =>
  new Promise((resolve) => {
    spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', fileURLToPath(new URL(file, import.meta.url))], { stdio: 'inherit' }).on('exit', (code) => resolve(code ?? 1));
  });
const codes = await Promise.all(['./check-app.mjs', './check-product.mjs', './check-workspace.mjs', './check-safety.mjs', './check-people.mjs', './check-access.mjs', './check-staff.mjs', './check-billing.mjs', './check-crm.mjs'].map(run));
process.exitCode = codes.some(Boolean) ? 1 : 0;

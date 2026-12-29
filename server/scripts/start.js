// Сначала применяем миграции, потом запускаем сервер.
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
process.chdir(join(__dirname, '..'));
execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { stdio: 'inherit' });
require('../dist/server/src/main.js');

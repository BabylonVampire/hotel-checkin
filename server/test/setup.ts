import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Тесты работают в своей базе hotel_test и не трогают демо-данные. */
export default function () {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://hotel:hotel@localhost:5435/hotel_test';
  process.env.DEMO = '1';
  execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { stdio: 'pipe', env: process.env });
}

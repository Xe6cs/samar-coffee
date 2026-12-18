'use strict';

const db = require('../src/db');
const media = require('../src/media/media-service');
const { storage } = require('../src/media/storage');

const restricted = ['cloud', 'migration-test'].includes(process.env.SAMAR_DB_PROFILE);

async function main() {
  const index = process.argv.includes('--index-local');
  if (restricted && (process.env.SAMAR_DB_ROLE !== 'worker' || index)) {
    throw new Error('الصيانة المقيّدة تتطلب دور worker ولا تفهرس الملفات القديمة');
  }
  const backend = storage();
  if (process.env.SAMAR_DB_PROFILE === 'cloud' && !(await backend.health()).ok) {
    throw new Error('تعذّر التحقق من حاويتي التخزين الخاصتين');
  }
  await db.assertRuntimeRole();
  return media.ensureMediaReady({ index, repairLegacy: !restricted });
}

main()
  .then(result => {
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  })
  .catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());

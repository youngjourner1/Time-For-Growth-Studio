import fs from 'node:fs';
import os from 'node:os';

const stat = fs.statfsSync('.');
const freeGB = ((stat.bfree * stat.bsize) / (1024 ** 3)).toFixed(2);
const totalGB = ((stat.blocks * stat.bsize) / (1024 ** 3)).toFixed(2);

console.log('--- AUDIT REPORT ---');
console.log('OS Platform:', os.platform(), os.release(), os.arch());
console.log('CPU:', os.cpus().length, 'cores,', os.cpus()[0]?.model);
console.log('RAM Total:', (os.totalmem() / (1024 ** 3)).toFixed(2), 'GB');
console.log('RAM Free:', (os.freemem() / (1024 ** 3)).toFixed(2), 'GB');
console.log('Drive Free Space:', freeGB, 'GB / Total:', totalGB, 'GB');

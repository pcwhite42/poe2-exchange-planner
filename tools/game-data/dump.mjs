// Read-only dump of whole tables (named AND unnamed columns) using the guide's installed reader library
// and the schema file already downloaded into the work folder. No network. Writes only to <work>/raw/.
// Usage: node dump.mjs <workdir> Table1 Table2 ...
// pathofexile-dat: set POE_DAT_LIB to its dist folder, or keep it in the sibling poe2-leveling-guide project.
import { pathToFileURL } from 'node:url';
const LIB = process.env.POE_DAT_LIB ? pathToFileURL(process.env.POE_DAT_LIB).href.replace(/\/?$/, '/')
  : new URL('../../../poe2-leveling-guide/tools/game-data/node_modules/pathofexile-dat/dist/', import.meta.url).href;
const loaders = await import(LIB + 'cli/bundle-loaders.js');
const { readDatFile, readColumn, getHeaderLength } = await import(LIB + 'dat.js');
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
const [work, ...tables] = process.argv.slice(2);
const STEAM = process.env.POE2_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Path of Exile 2';   // the game install (read only)
const schema = JSON.parse(await fs.readFile(path.join(work, 'schema', 'schema.min.json'), 'utf-8'));
const loader = await loaders.FileLoader.create(new loaders.CachingBundleLoader(new loaders.SteamBundleLoader(STEAM)));
await fs.mkdir(path.join(work, 'raw'), { recursive: true });
const T = (c) => ({
  array: c.array, interval: c.interval,
  integer: c.type === 'u16' ? { unsigned: true, size: 2 } : c.type === 'u32' ? { unsigned: true, size: 4 }
    : c.type === 'i16' ? { unsigned: false, size: 2 } : c.type === 'i32' ? { unsigned: false, size: 4 }
    : c.type === 'enumrow' ? { unsigned: false, size: 4 } : undefined,
  decimal: c.type === 'f32' ? { size: 4 } : undefined,
  string: c.type === 'string' ? {} : undefined,
  boolean: c.type === 'bool' ? {} : undefined,
  key: (c.type === 'row' || c.type === 'foreignrow') ? { foreign: c.type === 'foreignrow' } : undefined,
});
for (const name of tables) {
  const sch = schema.tables.filter(s => s.name === name).find(s => s.validFor & 2);
  if (!sch) { console.log(`${name}: no PoE2 schema`); continue; }
  const bytes = await loader.getFileContents(`Data/Balance/${name}.datc64`);
  const dat = readDatFile('.datc64', bytes);
  let offset = 0; const headers = [];
  sch.columns.forEach((c, i) => {
    const h = { name: c.name || `_u${i}`, offset, type: T(c) };
    if (c.type === 'array' && !h.type.array) h.type.array = true;
    headers.push(h); offset += getHeaderLength(h, dat);
  });
  const status = offset === dat.rowLength ? 'OK' : (offset < dat.rowLength ? `SCHEMA SHORT by ${dat.rowLength - offset} bytes` : `SCHEMA LONG by ${offset - dat.rowLength} bytes`);
  console.log(`${name}: rows=${dat.rowCount} rowLength=${dat.rowLength} schemaLength=${offset} -> ${status}`);
  const cols = headers.map(h => {
    try { return { name: h.name, data: readColumn(h, dat) }; }
    catch (e) { return { name: h.name, data: Array(dat.rowCount).fill('ERR') }; }
  });
  const rows = Array.from({ length: dat.rowCount }, (_, r) => Object.fromEntries([['_index', r], ...cols.map(c => [c.name, c.data[r]])]));
  // keep the raw fixed bytes per row as hex too, for checking unnamed/missing columns
  rows.forEach((row, r) => { row._hex = Buffer.from(dat.dataFixed.subarray(r * dat.rowLength, (r + 1) * dat.rowLength)).toString('hex'); });
  await fs.writeFile(path.join(work, 'raw', `${name}.json`), JSON.stringify(rows));
}

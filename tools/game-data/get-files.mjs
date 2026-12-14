// Read-only: copy named files out of the game's bundles into a scratch folder. No network.
// Usage: node get-files.mjs <paths.json: {key: "Art/...dds"}> <outdir>
// pathofexile-dat: set POE_DAT_LIB to its dist folder, or keep it in the sibling poe2-leveling-guide project.
import { pathToFileURL } from 'node:url';
const LIB = process.env.POE_DAT_LIB ? pathToFileURL(process.env.POE_DAT_LIB).href.replace(/\/?$/, '/')
  : new URL('../../../poe2-leveling-guide/tools/game-data/node_modules/pathofexile-dat/dist/', import.meta.url).href;
const loaders = await import(LIB + 'cli/bundle-loaders.js');
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
const [list, out] = process.argv.slice(2);
const STEAM = process.env.POE2_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Path of Exile 2';   // the game install (read only)
const loader = await loaders.FileLoader.create(new loaders.CachingBundleLoader(new loaders.SteamBundleLoader(STEAM)));
const paths = [...new Set(Object.values(JSON.parse(await fs.readFile(list, 'utf-8'))).filter(Boolean))];
for (const p of paths) {
  try {
    let bytes = await loader.getFileContents(p);
    // Some art files are a pointer: "*<other path>" in UTF-16 text.
    const head = Buffer.from(bytes.subarray(0, 2)).toString('latin1');
    if (head === '*\u0000' || bytes[0] === 0x2a) {
      const txt = Buffer.from(bytes).toString(bytes[1] === 0 ? 'utf16le' : 'utf8').replace(/^\*/, '').trim();
      bytes = await loader.getFileContents(txt);
    }
    await fs.writeFile(path.join(out, path.basename(p)), bytes);
    console.log('ok', p, bytes.length);
  } catch (e) { console.log('FAIL', p, e.message); }
}

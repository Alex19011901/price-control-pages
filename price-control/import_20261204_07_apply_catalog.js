const fs=require('node:fs'),path=require('node:path');
const root=__dirname,p=JSON.parse(fs.readFileSync(path.join(root,'import_20261204_07_catalog_patch.json'),'utf8'));
fs.writeFileSync(path.join(root,'mix_catalog.js'),p.mixCatalog);
fs.writeFileSync(path.join(root,'produce-core.js'),p.produceCore);

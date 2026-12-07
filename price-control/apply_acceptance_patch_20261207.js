const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),p=JSON.parse(fs.readFileSync(path.join(__dirname,'acceptance_patch_20261207.json'),'utf8'));
for(const [name,content] of Object.entries(p))fs.writeFileSync(path.join(root,name),content);

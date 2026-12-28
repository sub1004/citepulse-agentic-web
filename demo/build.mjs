import {readdir,readFile,mkdir,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.txt':'text/plain','.xml':'application/xml','.pdf':'application/pdf','.md':'text/markdown'};
const assets={};
async function collect(folder='') {
  const entries=await readdir('site/'+folder,{withFileTypes:true});
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
    if(entry.name.startsWith('.') || entry.isSymbolicLink()) throw Error('Unexpected entry: '+entry.name);
    const path=folder+entry.name;
    if(entry.isDirectory()){await collect(path+'/'); continue;}
    const ext=extname(path);
    if(!Object.hasOwn(types,ext)) throw Error('Unsupported asset: '+path);
    const contents=await readFile('site/'+path);
    if (ext==='.json') JSON.parse(contents.toString());
    assets['/'+path]=[types[ext],contents.toString(ext==='.pdf'?'base64':'utf8')];
  }
}
await collect();
await mkdir('dist/server',{recursive:true});
const handler=await readFile('worker.js','utf8');
await writeFile('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+handler);

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from './dist/server/index.js';
import {checkAccess, sample, samplePath, quote} from './site/checker.js';
import {registerActions} from './site/site-actions.js';
import {ActionRegistry} from './site/runtime/actions.js';
const send=(path,method='GET')=>worker.fetch(new Request('https://demo.example'+path,{method}));
test('the sample distinguishes crawler kinds and user paths',()=>{
  const denied=path=>checkAccess(sample,path).decisions.filter(d=>!d.allowed).map(d=>d.bot);
  assert.deepEqual(denied(samplePath),['OAI-SearchBot','GPTBot']);
  assert.deepEqual(denied('/news'),['GPTBot']);
  assert.equal(checkAccess('bad input','/').ok,false);
  assert.equal(checkAccess(sample,'https://example.org').ok,false);
});
test('groups merge, exact paths outrank wildcards and ties allow',()=>{
  const rules='User-agent: *\nDisallow: /\nUser-Agent: GPTBot\nDisallow: /docs/*\nUser-agent: gptbot\nAllow: /docs/public$\nDisallow: /docs/public$';
  assert.equal(checkAccess(rules,'/docs/public').decisions.at(-1).allowed,true);
  assert.equal(checkAccess(rules,'/docs/public/extra').decisions.at(-1).allowed,false);
  assert.equal(checkAccess(rules,'/').decisions.at(-1).allowed,true);
});
test('no page path, comment or raw policy in results returned to a model',()=>{
  assert.doesNotMatch(JSON.stringify(checkAccess('User-agent: *\nDisallow: /example # sentinel','/example?q=token')),/example|sentinel|token/);
});
test('all product quotes and limits use exact ten-thousandths',()=>{
  assert.equal(quote('audit',1).total,'$0.06');
  assert.equal(quote('export',100).total,'$0.085');
  assert.equal(quote('profile',1000).total,'$20.005');
  for(const pair of [['profile',0],['profile',1001],['export',201],['audit',501],['audit',2.7],['constructor',1]])assert.equal(quote(...pair).ok,false);
});
test('registered read actions match network and local calculator',async()=>{
  const manifest=await (await send('/agent-manifest.json')).json();
  const registry=new ActionRegistry();
  const scope={base:'https://demo.example',network:'citepulse'};
  const entries=[];
  registerActions({register(action){entries.push(action);registry.register(scope,action);}});
  assert.deepEqual(registry.catalog(scope).map(a=>a.name),manifest.actions.agentTools);
  assert.ok(entries.every(a=>a.effect==='read'));
  assert.equal(entries.find(a=>a.name==='quote_run').execute({product:'profile',count:2}).total,'$0.045');
});
test('public agent files have CORS, PDF data survives packaging, no write endpoints',async()=>{
  for(const path of ['/agent-manifest.json','/links.json','/citepulse.network.json']) {
    const res=await send(path);
    assert.equal(res.headers.get('access-control-allow-origin'),'*');
    assert.deepEqual(await res.json(),JSON.parse(await readFile('site'+path,'utf8')));
  }
  for(const path of ['/client-report.pdf','/citepulse-live-audit.pdf'])
    assert.deepEqual(Buffer.from(await (await send(path)).arrayBuffer()),await readFile('site'+path));
  assert.equal((await send('/.openai/hosting.json')).status,404);
  assert.equal((await send('/constructor')).status,404);
  assert.equal((await send('/','POST')).status,405);
  assert.equal((await send('/runtime/index.js')).status,200);
});

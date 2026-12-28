const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {executeBatchRun}=require('../src/main');
const {matches,options,search,mentioned,monitor}=require('../src/monitor');
const {logoBytes}=require('../src/report');
const fs=require('node:fs');
function local(input){
 const files={},rows=[],billing=[],stores=new Map();
 const actor={
   async init(){},async exit(){},async getInput(){return input},
   async setValue(key,value){files[key]=value},async pushData(row){rows.push(row)},
   async charge({eventName,count}){billing.push(eventName);return {chargedCount:count}},
   async openKeyValueStore(name){return {getValue:async()=>stores.get(name),setValue:async(_,val)=>stores.set(name,val)}}
 };
 return {files,rows,billing,stores,actor};
}
test('Citation and brand checks count exact sources and names',()=>{
 assert.equal(matches('https://blog.orbit.example/path','orbit.example'),true);
 assert.equal(matches('https://orbit.example.fake.com','orbit.example'),false);
 assert.equal(matches('https://fakeorbit.example','orbit.example'),false);
 assert.equal(mentioned('Orbiting the moon. https://orbit.example','Orbit'),false);
 assert.equal(mentioned('Try Orbit+ now','Orbit+'),true);
 assert.equal(mentioned('한글 로봇 검색','로봇'),true);
 assert.throws(()=>logoBytes('not-an-image'));
 assert.throws(()=>options({liveSearch:true,searchQueries:['research']}));
 assert.throws(()=>options({searchQueries:['a','b','c','d','e','f']}));
});
test('Failed and incomplete web searches stay unavailable',async()=>{
 const input={liveSearch:true,openaiApiKey:'secret-fixture',searchQueries:['query']};
 for(const request of [async()=>({ok:false,status:401}),async()=>({ok:true,json:async()=>({status:'completed',output:[]})}),async()=>{throw Error('secret-fixture')}]){
  const [r]=await search(input,options(input),request);
  assert.notEqual(r.status,'checked');
  assert.ok(!JSON.stringify(r).includes('secret-fixture'));
 }
});
test('Project isolation, historical changes and same-query citation deltas',async()=>{
 const {actor,stores}=local({});
 async function once(project,day,bots,links,prompts=['compare calendars']){
  const m=await monitor(actor,{project,model:'gpt-5-mini',prompts},'2026-01-0'+day);
  const row={url:'https://orbit.example/test',overallScore:bots.length?40:66,blockedSearchBots:bots,jsonLdTypes:[],llmsTxtExists:false};
  m.enrich(row,[{status:'checked',links}]);
  await m.save();return row;
 }
 assert.equal((await once('a',1,[],['https://orbit.example/'])).scoreChange,null);
 const second=await once('a',2,['OAI-SearchBot'],[]);
 assert.equal(second.citationChange,-1);assert.equal(second.scoreChange,-26);assert.equal(second.regressions.length,3);
 assert.equal((await once('b',3,[],[])).previousScore,null);
 const fourth=await once('a',4,[],[],['other query']);
 assert.deepEqual(fourth.clearedBlocks,['OAI-SearchBot']);assert.equal(fourth.citationChange,null);
 assert.ok(!JSON.stringify([...stores.values()]).includes('orbit.example'));
});
test('Live queries are shared across pages. 404 gets no URL fee. PDF, names and evidence are exported safely.',async t=>{
 process.env.CITEPULSE_ALLOW_LOCALHOST='1';
 const site=createServer((req,res)=>{
   if(req.url==='/'||req.url==='/pricing')res.writeHead(200,{'Content-Type':'text/html'}).end('<html><title>Orbit</title><h1>Calendar</h1><p>Plan projects with your team.</p></html>');
   else res.writeHead(404).end('<h1>Missing</h1>');
 });
 await new Promise(r=>site.listen(0,'127.0.0.1',r));t.after(()=>site.close());
 const base='http://127.0.0.1:'+site.address().port;
 const input={urls:[base,base+'/pricing',base+'/missing'],clientName:'Orbit',agencyName:'한글 에이전시',projectId:'test',
   competitorName:'Solar',competitorUrl:'https://rival.example',liveSearch:true,openaiApiKey:'secret-fixture',
   logoBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
   searchQueries:['Best project calendars?','Best project calendars?']};
 const {actor,files,billing,rows,stores}=local(input);let calls=0;
 await executeBatchRun(actor,async (url,init)=>{
  calls++; assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(init.headers.Authorization,'Bearer secret-fixture');
  assert.equal(JSON.parse(init.body).input,input.searchQueries[0]);assert.ok(!init.body.includes('127.0.0.1'));
  return {ok:true,json:async()=>({status:'completed',output:[{type:'web_search_call',status:'completed'},
   {type:'message',content:[{type:'output_text',text:'Orbit is one option, as is Solar.',annotations:[{type:'url_citation',url:base},{type:'url_citation',url:'https://rival.example/'}]}]}]})};
 });
 assert.equal(calls,1);assert.equal(billing.filter(x=>x==='domain-audited').length,2);
 assert.equal(rows.filter(r=>r.status==='error').length,1);
 assert.equal(rows.filter(r=>r.citedAnswers===1&&r.competitorCitedAnswers===1&&r.clientMentions===1&&r.competitorMentions===1).length,2);
 assert.equal(files['CLIENT_REPORT.pdf'].subarray(0,4).toString(),'%PDF');
 assert.ok(!JSON.stringify([files,rows,...stores.values()]).includes('secret-fixture'));
 if(process.env.CP_PDF_QA)fs.writeFileSync(process.env.CP_PDF_QA,files['CLIENT_REPORT.pdf']);
});

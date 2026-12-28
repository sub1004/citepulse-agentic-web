const { createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
const compact = (s,n=120)=>String(s??'').replace(/\s+/g,' ').trim().slice(0,n);
function host(raw) {
  try {
    const url=new URL(raw);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.hostname.toLowerCase().replace(/^www\./,'').replace(/\.$/,'');
  } catch { return ''; }
}
function matches(link, target) {
  const h=host(link);
  return Boolean(target && (h===target || h.endsWith('.'+target)));
}
function mentioned(text, name) {
  const escaped=compact(name,80).replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
  if (!escaped) return null;
  return new RegExp('(?:^|[^\\p{L}\\p{N}])'+escaped+'(?=$|[^\\p{L}\\p{N}])','iu')
    .test(text.replace(/https?:\/\/[^\s)]+/gi,' ').replace(/\s+/g,' '));
}
function options(input) {
  const prompts=[...new Set((input.searchQueries||[]).map(x=>compact(x,300)).filter(Boolean))];
  if(prompts.length>5) throw Error('Use at most five search queries per run.');
  if(input.liveSearch && (!prompts.length || !String(input.openaiApiKey||'').trim()))
    throw Error('Live search requires searchQueries and an OpenAI key. Disable liveSearch for a technical audit.');
  const project=compact(input.projectId,80);
  const client=compact(input.clientName,70);
  const competitor=compact(input.competitorName,70);
  const model='gpt-5-mini';
  return {project,client,competitor,model,prompts,reference:host(input.competitorUrl)||host('https://'+(input.competitorUrl||'')),agency:compact(input.agencyName,64)};
}
async function search(input,config,request=fetch) {
  const results=[];
  if(!input.liveSearch) return results;
  for(const query of config.prompts) {
    try {
      const resp=await request('https://api.openai.com/v1/responses',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
        headers:{Authorization:'Bearer '+input.openaiApiKey.trim(),'Content-Type':'application/json'},
        body:JSON.stringify({model:config.model,store:false,input:query,
          instructions:'Search the web. Answer the question in under 100 words. Cite sources inline. Do not list sources separately.',
          tools:[{type:'web_search'}],tool_choice:'required',max_tool_calls:1,
          reasoning:{effort:'low'},max_output_tokens:1600})
      });
      if(!resp.ok){results.push({query,status:'HTTP '+resp.status});continue;}
      const data=await resp.json();
      const parts=(data.output||[]).filter(x=>x.type==='message').flatMap(x=>x.content||[]).filter(x=>x.type==='output_text');
      const answer=parts.map(p=>p.text).join('\n').trim();
      if (data.status!=='completed'||!answer||!data.output.some(x=>x.type==='web_search_call' && x.status==='completed')){
        results.push({query,status:'no completed search'});continue;
      }
      const links=[...new Set(parts.flatMap(p=>p.annotations||[]).filter(x=>x.type==='url_citation' && host(x.url)).map(x=>x.url))];
      results.push({query,status:'checked',answer,links,model:data.model||config.model,at:new Date().toISOString(),
        clientMention:mentioned(answer,config.client),competitorMention:mentioned(answer,config.competitor),
        competitorCited:config.reference?links.some(x=>matches(x,config.reference)):null});
    } catch {results.push({query,status:'unavailable'});}
  }
  return results;
}
async function monitor(actor,config,startedAt) {
  const name=config.project?'aeo-'+hash(config.project).slice(0,32):null;
  let store,prior={},state='disabled';
  if(name){
    try {
      store=await actor.openKeyValueStore(name);
      const data=await store.getValue('SNAPSHOT_V1');
      if(data && (data.schema!==1 || !data.pages)) throw Error('Bad snapshot');
      prior=data?.pages||{};
      state=data?'compared':'first run';
    } catch {store=null;state='history unavailable';}
  }
  const next={};
  function enrich(row,searches) {
    const key=hash(row.requestedUrl||row.url);
    const prev=prior[key];
    const target=host(row.url);
    const checked=searches.filter(x=>x.status==='checked');
    const cited=checked.filter(x=>x.links.some(url=>matches(url,target)));
    const newBlocks=prev?row.blockedSearchBots.filter(x=>!prev.bots.includes(x)):[];
    const cleared=prev?prev.bots.filter(x=>!row.blockedSearchBots.includes(x)):[];
    const delta=prev?row.overallScore-prev.score:null;
    const alerts=[];
    if(newBlocks.length)alerts.push('New crawler block: '+newBlocks.join(', '));
    if(prev?.schema && !row.jsonLdTypes.length)alerts.push('Structured data types disappeared');
    if(prev?.llms && !row.llmsTxtExists)alerts.push('llms.txt no longer detected');
    if(delta!==null && delta<=-5)alerts.push('Score fell by '+(-delta)+' points');
    const series=hash(JSON.stringify([config.model,config.prompts,target]));
    const complete=checked.length>0 && checked.length===searches.length;
    const citationDelta=complete && prev?.series===series?cited.length-prev.hits:null;
    if(citationDelta<0)alerts.push('Domain cited in fewer answers ('+citationDelta+')');
    Object.assign(row,{previousScore:prev?.score??null,previousAudit:prev?.at??null,scoreChange:delta,
      newBlocks,clearedBlocks:cleared,regressions:alerts,searchesChecked:checked.length,
      citedAnswers:checked.length?cited.length:null,competitorCitedAnswers:checked.length && config.reference?checked.filter(x=>x.competitorCited).length:null,
      citationChange:citationDelta,clientMentions:checked.length&&config.client?checked.filter(x=>x.clientMention).length:null,
      competitorMentions:checked.length&&config.competitor?checked.filter(x=>x.competitorMention).length:null});
    next[key]={score:row.overallScore,bots:row.blockedSearchBots,llms:row.llmsTxtExists,schema:!!row.jsonLdTypes.length,at:startedAt,
      series:complete?series:prev?.series??null,hits:complete?cited.length:prev?.hits??null};
  }
  async function save() {
    if(store&&Object.keys(next).length){
      try{
        const old=await store.getValue('SNAPSHOT_V1');
        if(old?.at>=startedAt)return 'newer snapshot retained';
        const pages=Object.fromEntries(Object.entries({...prior,...next}).sort((a,b)=>b[1].at.localeCompare(a[1].at)).slice(0,2000));
        await store.setValue('SNAPSHOT_V1',{schema:1,at:startedAt,pages});
      }catch {return 'history write failed';}
    }
    return state;
  }
  return {enrich,save,name};
}
module.exports={options,host,matches,mentioned,search,monitor,compact};

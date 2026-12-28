import {readEditor, sample, samplePath, products, quote} from './checker.js';
const $=id=>document.getElementById(id);

function refresh(){
  const result=readEditor();
  const list=$('decisions');
  list.replaceChildren();
  if (!result.ok) {
    $('verdict').textContent=result.reason;
    $('guidance').textContent='';
    return;
  }
  const denied=result.decisions.filter(d=>!d.allowed);
  $('verdict').textContent=denied.length+' of 4 blocked';
  $('source').textContent=result.source==='sample'?'Example rules':'Your rules';
  for (const {bot,allowed,line} of result.decisions){
    const row=document.createElement('div');
    const name=document.createElement('strong'), rule=document.createElement('span'), state=document.createElement('b');
    name.textContent=bot;
    rule.textContent=line?'Line '+line:'Default';
    state.textContent=allowed?'Allowed':'Blocked';
    state.className=allowed?'allow':'block';
    row.append(name,rule,state);
    list.append(row);
  }
  $('guidance').textContent=denied.some(d=>d.bot==='OAI-SearchBot')
    ? 'If you want ChatGPT Search to access this path, review the OAI-SearchBot rule. GPTBot has a separate training policy.'
    : 'An allowed path may still require sign-in or be blocked at the server. Access alone cannot guarantee a citation.';
}
$('policy').addEventListener('input',refresh);
$('target-path').addEventListener('input',refresh);
$('restore').onclick=()=>{
  $('policy').value=sample;
  $('target-path').value=samplePath;
  refresh();
};
refresh();

let mode='audit';
const counter=$('count');
function price(){
  const result=quote(mode,counter.valueAsNumber);
  $('amount').textContent=result.ok?result.total:'—';
  $('math').textContent=result.ok?
    result.fixed+' + '+result.count+' × '+result.each:result.reason;
}
function choose(next){
  mode=next;
  const {label,max,units,slug}=products[mode];
  counter.max=max;
  $('unit').textContent=units+' (1–'+max+')';
  const link='https://apify.com/melodious_surfline/'+slug;
  $('go').href=link+'?utm_source=citepulse_demo&utm_medium=referral&utm_campaign=launch&utm_content=calculator';
  $('go').textContent='Open '+label+' on Apify';
  $('pricing').href=link+'/pricing';
  document.querySelectorAll('button[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
  price();
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>choose(b.dataset.mode));
counter.oninput=price;
choose(location.hash==='#markdown'?'export':'audit');

async function connect(){
  try {
    const {boot}=await import('./runtime/index.js');
    const base=new URL('./',import.meta.url);
    const {engine}=await boot('#agent-app',{originUrl:base.href,sandboxWorkerUrl:new URL('runtime/sandbox-worker.js',base).href});
    const actions=engine.actions.catalog({base:engine.top.base,network:engine.top.network.name});
    if (actions.length!==3) throw Error('Missing actions');
    $('assistant-status').textContent='Two agents connected to three read-only tools.';
  } catch {
    $('assistant-status').textContent='The assistant could not load. You can still use the checker, sample report and calculator.';
  }
}
connect();

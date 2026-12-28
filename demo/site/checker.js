export const sample = 'User-agent: *\nAllow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /docs/\n\nUser-agent: GPTBot\nDisallow: /';
export const samplePath = '/docs/start';
export const products = {
  audit: {label: 'AI audit', units:'Successful URLs', max:500, fixed:100, each:500, slug:'citepulse-aeo'},
  export: {label: 'Markdown', units:'Pages on one domain', max:200, fixed:50, each:8, slug:'llms-txt-gen'},
  profile: {label:'Tech profile', units:'Profiled domains', max:1000, fixed:50, each:200, slug:'domain-tech-profiler'}
};

// Prices use units of one ten-thousandth of a US dollar.
export function quote(product,count) {
  if (!Object.hasOwn(products,product)) return {ok:false,reason:'Unknown product.'};
  const {label,units,max,fixed,each,slug}=products[product];
  if (!Number.isInteger(count) || count < 1 || count > max)
    return {ok:false,reason:'Enter a whole number from 1 to '+max+'.'};
  const usd=n=>'$'+(n/10000).toFixed(n%10 ? 4 : n%100 ? 3 : 2);
  return {ok:true,product:label,count,units,fixed:usd(fixed),each:usd(each),total:usd(fixed+count*each),
    listing:'https://apify.com/melodious_surfline/'+slug,
    basis:'Event fees only, USD for one successful batch. Provider usage is separate. No job started.'};
}

// Literal matching between wildcards avoids compiling pasted rules as regexes.
function matches(pattern,path) {
  const exact=pattern.endsWith('$');
  const parts=(exact?pattern.slice(0,-1):pattern).split('*');
  if (parts.length===1) return exact ? path===parts[0] : path.startsWith(parts[0]);
  if (!path.startsWith(parts[0])) return false;
  let cursor=parts[0].length;
  for (let i=1; i<parts.length; i++){
    const literal=parts[i];
    if (exact && i===parts.length-1)
      return path.endsWith(literal) && path.length-literal.length>=cursor;
    const next=path.indexOf(literal,cursor);
    if (next<0) return false;
    cursor=next+literal.length;
  }
  return true;
}

export function checkAccess(text,path) {
  if (typeof path!=='string' || !/^\/[^#\s]{0,1023}$/.test(path))
    return {ok:false,reason:'Use a path starting with /, without spaces or a fragment.'};
  if (typeof text!=='string' || text.length>64000)
    return {ok:false,reason:'Use up to 64,000 characters.'};
  const groups=[];
  let current=null;
  for (const [i,line] of text.split(/\r\n?|\n/).entries()) {
    const [raw]=line.split('#',1);
    const match=/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i.exec(raw);
    if (!match) continue;
    const kind=match[1].toLowerCase(), value=match[2];
    if (kind==='user-agent' && value) {
      if (!current || current.hasRule) {
        current={agents:new Set(),rules:[],hasRule:false};
        groups.push(current);
      }
      current.agents.add(value.toLowerCase());
    } else if (current && kind!=='user-agent') {
      current.hasRule=true;
      if (!value) continue;
      if (!value.startsWith('/')) return {ok:false,reason:'Check the path pattern on line '+(i+1)+'.'};
      current.rules.push({kind,pattern:value,line:i+1,weight:new TextEncoder().encode(value.replace(/\*/g,'').replace(/\$$/,'')).length});
    }
  }
  if (!groups.length) return {ok:false,reason:'Paste a robots.txt file with a User-agent line.'};
  const decisions=['OAI-SearchBot','PerplexityBot','Googlebot','GPTBot'].map(bot=>{
    const specific=groups.filter(g=>g.agents.has(bot.toLowerCase()));
    const active=specific.length?specific:groups.filter(g=>g.agents.has('*'));
    let best=null;
    for (const {rules} of active) for (const rule of rules) {
      if (matches(rule.pattern,path) && (!best || rule.weight>best.weight ||
          (rule.weight===best.weight && best.kind==='disallow' && rule.kind==='allow'))) best=rule;
    }
    return {bot,allowed:best?.kind!=='disallow',line:best?.line??null,
      group:specific.length?'specific':active.length?'*':'none'};
  });
  return {ok:true,source:text===sample && path===samplePath?'sample':'edited input',decisions};
}

export function readEditor() {
  return checkAccess(document.getElementById('policy').value,document.getElementById('target-path').value.trim());
}

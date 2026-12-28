const PDFDocument = require('pdfkit');
const {compact,host,matches}=require('./monitor');
const kr=require.resolve('@expo-google-fonts/nanum-gothic/400Regular/NanumGothic_400Regular.ttf');
const ink='#112541',blue='#1F53C8',muted='#486080',teal='#067862',red='#AF411B',ice='#EEF4FC',rule='#D8E3EF';
const signed=n=>n==null?'New':(n>0?'+':'')+n;
const noQuery=url=>String(url).split(/[?#]/)[0];
function logoBytes(raw) {
  if(!raw)return null;
  const data=String(raw).replace(/^data:image\/(?:png|jpeg);base64,/,'').replace(/\s/g,'');
  if(data.length>350000||!/^[\w+/]+=*$/.test(data))throw Error('Use a base64 PNG or JPEG logo up to 256 KB.');
  const b=Buffer.from(data,'base64');
  if(b.length<24 || b.length>262144)throw Error('Logo must be a PNG or JPEG up to 256 KB.');
  const png=b.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
  if(png || (b[0]===255 && b[1]===216)){
    try {
      const img=new PDFDocument({autoFirstPage:false}).openImage(b);
      if(img.width>0 && img.height>0 && img.width<=1200 && img.height<=1200) return b;
    } catch {}
  }
  throw Error('Use a PNG or JPEG logo no larger than 1200 x 1200.');
}
const taskMap={
  crawlers:['Developer','Check robots.txt and index directives against your access policy.'],
  schema:['Developer','Add accurate JSON-LD matching the visible page. Validate the markup.'],
  citability:['Editor','Add a direct answer under the main heading with verifiable facts.'],
  agent_readability:['Developer','Serve the main text in HTML and review the site index for AI tools.'],
  metadata:['Editor','Check the title, description, canonical URL and last update date.']
};
function actions(r) {
  const list=[];
  if(r.blockedSearchBots.length)list.push(['Developer','Review crawler access','Confirm intended access for '+r.blockedSearchBots.join(', ')+'.']);
  const seen=new Set();
  for(const item of r.actionRoadmap){
    if(seen.has(item.pillarId))continue;
    seen.add(item.pillarId);
    const [owner,todo]=taskMap[item.pillarId]||['Site owner',item.detail];
    list.push([owner,item.title,todo]);
  }
  if(!list.length) list.push(['Site owner','Maintain current settings','Recheck after your next content release or site migration.']);
  return list;
}
async function makeReport({rows,config,searches,date,logo,reference,history,limited}) {
  const valid=rows.filter(r=>r.status==='succeeded').sort((a,b)=>b.regressions.length-a.regressions.length||a.overallScore-b.overallScore);
  if(!valid.length)return null;
  const focus=valid[0],checked=searches.filter(q=>q.status==='checked');
  const doc=new PDFDocument({size:'A4',margin:0,autoFirstPage:false,info:{Title:'AI search readiness',Author:config.agency||'Site audit'}});
  const chunks=[];
  const done=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('error',reject);doc.on('end',()=>resolve(Buffer.concat(chunks)));});
  let page=0;
  function box(x,y,w,h,c,r=7){doc.roundedRect(x,y,w,h,r).fill(c);}
  function line(y){doc.moveTo(40,y).lineTo(555,y).lineWidth(.7).stroke(rule);}
  function label(txt,x,y,w,size=10,color=ink,bold=false,link=null){
    let s=compact(txt,360);
    doc.font(/[^\x20-\x7e]/.test(s)?kr:bold?'Helvetica-Bold':'Helvetica').fontSize(size);
    if(doc.widthOfString(s)>w){
      while(s.length && doc.widthOfString(s+'...')>w)s=s.slice(0,-1);
      s+='...';
    }
    doc.fillColor(color).text(s,x,y,{lineBreak:false,link,underline:!!link});
  }
  function start(section){
    doc.addPage();page++;
    box(0,0,596,6,blue,0);
    if(logo)doc.image(logo,40,22,{fit:[82,34],align:'left',valign:'center'});
    label(config.agency||'SEARCH ANALYSIS',logo?132:40,32,logo?210:290,12,ink,true);
    label(section,353,34,201,9,blue,true);
    line(68); line(784);
    label(date.slice(0,10)+'    /    UTC',40,800,134,9,muted);
    label(config.client||focus.hostname,179,800,287,9,muted);
    label('PAGE   '+page,498,800,60,9,ink,true);
  }
  const avg=Math.round(valid.reduce((a,r)=>a+r.overallScore,0)/valid.length);
  const changed=valid.filter(r=>r.regressions.length).length;
  const blocks=valid.filter(r=>r.blockedSearchBots.length).length;
  start('TECHNICAL AUDIT    /    OVERVIEW');
  label('AI search readiness',40,93,515,29,ink,true);
  label((config.client||focus.hostname)+'     /     '+valid.length+' audited     /     '+(rows.length-valid.length)+' failed'+(limited?'     /     Budget limit reached':''),41,134,514,11,muted);
  box(40,164,515,94,ink,10);
  for(const [i,title,val] of [[0,'MEAN SCORE',avg+' / 100'],[1,'PAGES WITH BLOCKS',blocks],[2,'REGRESSIONS',valid.some(r=>r.previousAudit)?changed:'No baseline']]){
    label(title,58+i*168,182,145,9,'#BDCCEB',true);label(val,58+i*168,207,146,21,i===1&&blocks?'#FFCBA3':'#FFFFFF',true);
  }
  label('Priority page',40,283,215,16,ink,true);
  label('Score '+focus.overallScore+' / 100'+(focus.previousAudit?'   |   '+signed(focus.scoreChange)+' vs '+focus.previousAudit.slice(0,10):''),323,286,231,11,blue,true);
  label(noQuery(focus.url),40,309,515,10,muted);
  Object.values(focus.pillarScores).forEach((p,i)=>{
    const y=338+i*25;
    label(p.title,40,y,236,10,ink);
    box(287,y+1,200,8,ice,4);
    if(p.score>0) box(287,y+1,200*p.score/p.maxScore,8,blue,3);
    label(p.score+' / '+p.maxScore,505,y,50,10,ink,true);
  });
  line(470);
  label('Next actions',40,488,340,16,ink,true);
  actions(focus).slice(0,3).forEach(([owner,title,desc],i)=>{
    const y=519+i*49;
    box(40,y,75,20,ice,5);label(owner,47,y+6,64,9,blue,true);
    label(title,127,y+1,422,11,ink,true);label(desc,127,y+19,422,10,muted);
  });
  box(40,673,515,72,ice);
  label(reference?'Reference    '+reference.hostname+'    /    '+reference.overallScore+' points    /    Gap '+signed(focus.competitorDelta):config.reference?'Reference page unavailable':'Monitoring    /    '+history,54,687,492,10,blue,true);
  label(searches.length?'OpenAI web search    /    '+checked.length+' of '+searches.length+' completed. See the evidence page.':'Live search off. Technical scores do not establish AI mentions or citations.',54,710,488,10,ink);
  label('Based on server HTML and crawler rules. Check proposed changes before publishing.',40,758,517,9,muted);
  const ordered=[...valid,...rows.filter(r=>r.status!=='succeeded')];
  if(ordered.length===1 && focus.previousAudit){
    start('CHANGE LOG    /    VERIFICATION');
    label('What changed?',40,95,515,25,ink,true);
    label(noQuery(focus.url),40,134,515,11,muted);
    box(40,168,515,112,ice);
    for(const [i,t,n] of [[0,'PRIOR SCORE',focus.previousScore],[1,'CURRENT SCORE',focus.overallScore],[2,'POINT CHANGE',signed(focus.scoreChange)]]){
      const x=55+i*168;
      label(t,x,185,140,9,muted,true);
      label(n,x,207,145,22,i===2 && n<0?red:blue,true);
      label(i===2?'Technical checks':(i?date:focus.previousAudit).slice(0,16).replace('T',' ')+' UTC',x,248,145,10,muted);
    }
    label('Crawler access',40,310,515,16,ink,true);
    for(const [i,t,value] of [[0,'New blocks',focus.newBlocks],[1,'Access restored',focus.clearedBlocks],[2,'Currently blocked',focus.blockedSearchBots]]){
      const y=346+i*34;
      label(t,40,y,137,10,muted,true);label(value.join(', ')||'None detected',180,y,374,10,i===0&&value.length?red:ink,true);line(y+20);
    }
    label('Other alerts',40,462,515,14,ink,true);
    const notices=focus.regressions.filter(x=>!x.startsWith('New crawler block'));
    if(!notices.length)notices.push('No other alert thresholds were crossed.');
    notices.forEach((n,i)=>label(n,40,489+i*16,514,10,muted));
    box(40,568,515,166,ice);
    label('How to verify the next release',55,586,479,15,ink,true);
    const steps=focus.blockedSearchBots.length?
      ['Review the rules for '+focus.blockedSearchBots[0]+' at /robots.txt.',
       'If access is intended, merge a narrow rule without opening private paths.',
       'Rerun this URL under the same project ID. Check the access restored row.']:
      ['Review the proposed files against your current site configuration.',
       'Validate the deployed HTML and structured data on this page.',
       'Rerun the same URL and project ID to compare the next successful audit.'];
    steps.forEach((v,i)=>{box(56,624+i*33,6,6,blue,3);label(v,73,622+i*33,465,10,ink);});
    label('A crawler policy sets permissions. Actual indexing and citations depend on each service.',40,756,514,9,muted);
  }else if(ordered.length>1){
    for(let offset=0;offset<ordered.length;offset+=12){
      start('PORTFOLIO    /    CHANGE LOG');
      label('Page changes',40,91,515,24,ink,true);
      label('Each change compares the same requested URL with its last successful audit.',40,127,515,10,muted);
      box(40,155,515,30,ink);
      ['PAGE','SCORE','CHANGE','VS RIVAL','CITED'].forEach((t,i)=>label(t,[50,302,362,431,505][i],166,68,9,'#FFFFFF',true));
      ordered.slice(offset,offset+12).forEach((r,i)=>{
        const y=198+46*i;
        label(noQuery(r.url||r.requestedUrl),50,y,244,10,ink,true);
        if(r.status!=='succeeded'){label('Failed to audit. Previous result retained.',50,y+16,425,9,red);}
        else{
          label(r.overallScore,303,y,50,10,ink,true);
          label(signed(r.scoreChange),362,y,61,10,r.scoreChange<0?red:teal,true);
          label(r.competitorDelta==null?'-':signed(r.competitorDelta),432,y,62,10);
          label(r.searchesChecked?r.citedAnswers+'/'+r.searchesChecked:'-',505,y,44,10);
          label((r.previousAudit?r.previousAudit.slice(0,10)+'    /    ':'')+(r.regressions.join('  |  ')||(r.clearedBlocks.length?'Unblocked: '+r.clearedBlocks.join(', '):actions(r)[0][1])),50,y+16,485,9,r.regressions.length?red:muted);
        }
        line(y+34);
      });
      label('Cited counts apply to the domain. A dash means the comparison was unavailable.',40,759,515,9,muted);
    }
  }
  if(searches.length){
    start('OPENAI WEB SEARCH    /    EVIDENCE');
    label('Citations and mentions',40,92,515,24,ink,true);
    const count=k=>checked.length&&checked[0][k]!=null?checked.filter(q=>q[k]).length+'/'+checked.length:'n/a';
    label('Brand mentions    '+count('clientMention')+'       Rival mentions    '+count('competitorMention')+'       Rival citations    '+count('competitorCited'),40,131,515,11,blue,true);
    const target=host(focus.url);
    label('Focus domain    '+target+'     /     '+(checked.length?focus.citedAnswers+' of '+checked.length+' answers cited this domain':'No completed searches'),40,159,515,10,ink,true);
    searches.forEach((q,i)=>{
      const y=195+i*108;
      line(y-10);label(q.query,40,y,511,11,ink,true);
      if(q.status!=='checked'){label('Unavailable    /    '+q.status,40,y+24,515,10,red);return;}
      const link=q.links.find(url=>matches(url,target)),other=q.links.find(url=>matches(url,config.reference));
      label((link?'Domain cited':'Domain not cited')+'    /    '+q.links.length+' source links'+(q.competitorCited==null?'':q.competitorCited?'    /    Rival cited':'    /    Rival not cited'),40,y+21,515,10,link?teal:muted,true);
      [...new Set([link,other,...q.links].filter(Boolean))].slice(0,2).forEach((url,j)=>label(noQuery(url),40,y+42+j*16,510,9,blue,false,url));
    });
    label('One search per query. See SEARCH_EVIDENCE.json for answers and all source URLs.',40,745,515,10,ink);
    label('Mention counts use exact names. Outputs vary and do not measure consumer ChatGPT rankings.',40,761,515,9,muted);
  }
  doc.end();
  return done;
}
module.exports={logoBytes,makeReport,actions};

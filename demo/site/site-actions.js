import {readEditor, quote} from './checker.js';

const empty={type:'object',properties:{},additionalProperties:false};
export function registerActions(actions) {
  actions.register({
    name:'read_access', effect:'read', inputSchema:empty,
    description:'Check the current robots.txt editor and path. Only the four bot names, the selected group type, line numbers, access decisions and sample/edit status are returned. No live scan.',
    execute:()=>readEditor()
  });
  actions.register({
    name:'read_example', effect:'read', inputSchema:empty,
    description:'Read the fictional Orbit Docs report including score, blocked bots and suggested fixes. This is a static example, separate from the editor.',
    async execute(){
      const response=await fetch(new URL('./audit.json',import.meta.url),{credentials:'omit'});
      if (!response.ok) return {ok:false,reason:'Sample report unavailable.'};
      const {overallScore,blockedSearchBots,actionRoadmap}=await response.json();
      return {ok:true,source:'Orbit Docs (fictional)',overallScore,blockedSearchBots,fixes:actionRoadmap.map(a=>a.title)};
    }
  });
  actions.register({
    name:'quote_run', effect:'read',
    description:'Calculate a single batch estimate in USD for 1–500 audit URLs, 1–200 export pages on one domain or 1–1000 profile domains. Never runs a paid job.',
    inputSchema:{type:'object',properties:{
      product:{type:'string',enum:['audit','export','profile']},
      count:{type:'integer',minimum:1,maximum:1000}
    },required:['product','count'],additionalProperties:false},
    execute:({product,count})=>quote(product,count)
  });
}

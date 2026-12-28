// @vitest-environment node
import {describe,expect,it,vi} from 'vitest';
import {GenerateRequestSchema,type Plan} from '../../../server/agent/schemas';
import {requestFilesBatched,requestPlan,MAX_PLAN_FILES} from '../../../server/agent/prompts';
import {contextWindowForModel,contextGuardedProvider,DEFAULT_CONTEXT_WINDOW,generationOutputBudget} from '../../../server/providers/contextBudget';
import type {AIProvider,ChatMessage} from '../../../server/providers/types';

const COMPONENTS=['Card','Header','Footer','Chart','Table'];
const FILES=['package.json','index.html','README.md','src/main.tsx','src/App.tsx','src/index.css','src/types.ts',
  'src/data/clients.ts','src/data/orders.ts','src/data/menu.ts','src/hooks/useClients.ts','src/hooks/useOrders.ts',
  'src/lib/utils.ts',...COMPONENTS.map(c=>`src/components/${c}.tsx`)];
const plan:Plan={summary:'Objednávkový systém s katalógom',steps:[
  {id:'scaffold',title:'Štruktúra',detail:'package.json, index.html, src/main.tsx'},
  {id:'types',title:'Typy',detail:'src/types.ts'},
  {id:'components',title:'Komponenty',detail:'Card, Header, Footer, Chart a Table v src/components'},
  {id:'app',title:'Hlavný komponent',detail:'src/App.tsx skladá Header a Table'},
],filesPlanned:FILES};
const req=GenerateRequestSchema.parse({projectId:'budget',prompt:'Objednávky pre kaviareň',mode:'create',context:{files:[],history:[],conversation:[]}});

/** Obsah s veľkým telom, aby sa rozdiel medzi plným a skráteným kontextom prejavil. */
function bodyFor(path:string){
  const filler='// '+'x'.repeat(2600)+'\n';
  if(path.endsWith('.css')) return COMPONENTS.map(c=>`.${c.toLowerCase()}-root{color:#222}`).join('\n')+'\n:root{--brand:#0f766e}';
  if(path.startsWith('src/components/')){const name=path.split('/').pop()!.replace('.tsx','');return `export function ${name}(){return <div className="${name.toLowerCase()}-root">${name}</div>;}\n`+filler;}
  if(path==='src/App.tsx') return 'export default function App(){return <main className="app-shell"/>;}\n'+filler;
  if(path==='src/types.ts') return 'export interface Order { id: string; total: number }\n'+filler;
  return `export const v = "${path}";\n`+filler;
}

function batchFiles(messages:ChatMessage[]){
  const m=/GENERUJ TENTO BATCH \(iba tieto súbory\): ([^\n<]*)/.exec(messages.at(-1)!.content);
  return (m?.[1] ?? '').split(',').map(s=>s.trim()).filter(Boolean);
}

function fakeProvider(window:number){
  const calls:ChatMessage[][]=[];
  const inner:AIProvider={name:'fake',model:'fake-medium',contextWindowTokens:window,
    async complete(messages){
      calls.push(messages);
      const files=batchFiles(messages).map(path=>({path,content:bodyFor(path),action:'create'}));
      return {text:JSON.stringify({files}),usage:{promptTokens:1,completionTokens:1}};
    },
    async *stream(){ throw new Error('unused'); },
  };
  return {provider:contextGuardedProvider(inner,window),calls};
}

describe('model context windows',()=>{
  it('uses the verified Mistral windows and a conservative default for unknown models',()=>{
    expect(contextWindowForModel('mistral-medium-latest')).toBe(262_144);
    expect(contextWindowForModel('mistral-large-latest')).toBe(1_048_576);
    expect(contextWindowForModel('some-unknown-model')).toBe(DEFAULT_CONTEXT_WINDOW);
    expect(contextWindowForModel(undefined)).toBe(DEFAULT_CONTEXT_WINDOW);
  });
});

describe('18-file project on the default 65536 window',()=>{
  it('finishes all batches without context_limit and keeps every planned file',async()=>{
    const {provider,calls}=fakeProvider(DEFAULT_CONTEXT_WINDOW);
    const files=await requestFilesBatched(provider,req,plan,{maxTokensPerBatch:generationOutputBudget(provider)});
    expect(files.map(f=>f.path).sort()).toEqual([...FILES].sort());
    expect(calls.length).toBeGreaterThan(FILES.length/2);
  });

  it('sends full content only for dependencies and signatures for other files',async()=>{
    const {provider,calls}=fakeProvider(DEFAULT_CONTEXT_WINDOW);
    await requestFilesBatched(provider,req,plan,{maxTokensPerBatch:generationOutputBudget(provider)});
    const appCall=calls.find(messages=>batchFiles(messages).includes('src/App.tsx'))!;
    const ctx=appCall.at(-1)!.content;
    expect(ctx).toContain('Header');       // named in the plan -> full content present
    expect(ctx).not.toContain('export const v = "src/data/orders.ts"'); // not named -> no body
    expect(ctx).toContain('export interface Order'); // types always visible as signatures
  });

  it('generates index.css after components and lists the class names they use',async()=>{
    const {provider,calls}=fakeProvider(DEFAULT_CONTEXT_WINDOW);
    await requestFilesBatched(provider,req,plan,{maxTokensPerBatch:generationOutputBudget(provider)});
    const cssIdx=calls.findIndex(messages=>batchFiles(messages).includes('src/index.css'));
    const componentIdx=calls.findIndex(messages=>batchFiles(messages).some(f=>f.startsWith('src/components/')));
    expect(cssIdx).toBeGreaterThan(componentIdx);
    expect(calls[cssIdx].at(-1)!.content).toContain('card-root');
  });
});

describe('plan file limit',()=>{
  const planJson=(n:number)=>JSON.stringify({summary:'Plán',steps:[{id:'a',title:'A',detail:'B'}],filesPlanned:Array.from({length:n},(_,i)=>i===0?'package.json':`src/f${i}.ts`)});
  it('asks once for a smaller plan and accepts it',async()=>{
    const text=vi.fn().mockResolvedValueOnce({text:planJson(16),usage:{promptTokens:1,completionTokens:1}}).mockResolvedValueOnce({text:planJson(12),usage:{promptTokens:1,completionTokens:1}});
    const provider={name:'p',model:'m',complete:text} as unknown as AIProvider;
    const result=await requestPlan(provider,req);
    expect(result.filesPlanned).toHaveLength(12);
    expect(text).toHaveBeenCalledTimes(2);
    expect(MAX_PLAN_FILES).toBe(14);
  });
  it('keeps the original plan when the smaller one is still too large (logged, not truncated)',async()=>{
    const text=vi.fn().mockResolvedValue({text:planJson(16),usage:{promptTokens:1,completionTokens:1}});
    const provider={name:'p',model:'m',complete:text} as unknown as AIProvider;
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    const result=await requestPlan(provider,req);
    expect(result.filesPlanned).toHaveLength(16);
    expect(warn.mock.calls.some(c=>String(c[0]).includes('nesplnil limit'))).toBe(true);
    warn.mockRestore();
  });
});

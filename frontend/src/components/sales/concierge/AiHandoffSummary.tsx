import { contextOutdated } from './conciergePreparation';
import { useState, useEffect } from 'react';
import { Sparkles, RefreshCw, Send, CalendarClock, ClipboardList, UserRoundCheck, CalendarPlus, BookOpen, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { buildAgentGreetingDraft, deriveConciergeTurnState, formatResolutionReasonLabel } from './conciergeState';
import type { ConciergeConversation, CopilotAction, SalesCopilot } from './conciergeTypes';

export type CopilotControls = {
  onRefresh: () => Promise<void>;
  onAction: (action:CopilotAction) => void;
  replyDraft:string;
};

type Props = CopilotControls & {
  conversation: ConciergeConversation;
  currentUserId?: string;
  currentAgentName?: string;
  busy?: boolean;
  onInsertGreetingDraft?: (draft: string) => void;
};

const actionLabels = {
  accept:['Accept conversation',UserRoundCheck],pricing:['Prepare quotation',ClipboardList],
  schedule:['Check availability',CalendarClock],booking:['Create booking',CalendarPlus],
  view:['View booking',BookOpen],introduce:['Introduce yourself',Send],
  vehicle:['Request vehicle details',Send],clarify:['Confirm which vehicle',Send],
  warranty:['Review warranty',BookOpen],history:['Review history',BookOpen],
} as const;
const minor='rounded-md px-2 py-1.5 font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-blue-600 disabled:opacity-50';
const section='text-[11px] font-bold uppercase tracking-[0.09em] text-slate-500';
const peso=(price:number)=>'₱'+price.toLocaleString('en-PH');

export function appointmentLabel(schedule: SalesCopilot['schedule']) {
 if(!schedule)return '';
 const date=schedule.date?new Date(schedule.date+'T00:00:00Z').toLocaleDateString('en-US',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',year:'numeric'}):'Date to clarify';
 const hour=schedule.time?new Date('2000-01-01T'+schedule.time+'Z').toLocaleTimeString('en-US',{timeZone:'UTC',hour:'numeric',minute:'2-digit'}):schedule.part;
 return date+(hour?' · '+(schedule.approximate?'around ':'')+hour:'');
}

export default function AiHandoffSummary({conversation:c,currentUserId,currentAgentName,busy,onRefresh,onAction,replyDraft,onInsertGreetingDraft}:Props){
 const info=c.copilot;
 const turn=deriveConciergeTurnState(c);
 const mine=Boolean(currentUserId)&&c.assignedSalesId===currentUserId;
 const [refreshing,setRefreshing]=useState(false);
 const [pending,setPending]=useState(false);
 const [edited,setEdited]=useState<{text:string;revision:string;editing?:boolean;fallback?:boolean}>();
 const [hidden,setHidden]=useState('');
 const [insert,setInsert]=useState<{revision?:string;text:string}>();
 const [notice,setNotice]=useState('');
 const [warranty,setWarranty]=useState(false);
 const outdated=contextOutdated(c);
 const stale=outdated || (edited && edited.revision!==info?.revision);
 const [plan,setPlan]=useState<{revision:string;source:string;text?:string;summary?:string;actions?:CopilotAction[]}>();
 const revision=mine && !outdated && info?.suggestion ? info.revision : undefined;
 const review=revision && plan?.revision===revision ? plan : undefined;
 // Background review can only prioritize current facts. Never replace a suggestion
 // the agent has started editing, or delay interaction with the local summary.
 useEffect(()=>{
   if(!revision)return;
   const request=new AbortController();
   const timer=window.setTimeout(async()=>{
     try{
       const options={signal:request.signal,meta:{suppressErrorToast:true}};
       const {data}=await api.post('/chat/sales/conversations/'+c.id+'/assist',{tool:'brief',revision},options);
       if(!request.signal.aborted && data.revision===revision)setPlan(data);
     }catch{
       if(!request.signal.aborted)setPlan({revision,source:'rules'});
     }
   },600);
   return ()=>{window.clearTimeout(timer);request.abort()};
 },[c.id,revision]);
 const suggestion=edited?.text??review?.text??info?.suggestion??'';
 const draft=(text:string)=>{
   if(replyDraft.trim()){setInsert({text,revision:info?.revision});return;}
   onInsertGreetingDraft?.(text);
 };
 const refresh=async()=>{
  setRefreshing(true);
  try{await onRefresh()} finally{setRefreshing(false)}
 };
 const regenerate=async()=>{
  if(!info||pending)return;
  setPending(true);setNotice('');
  try{
    const {data}=await api.post('/chat/sales/conversations/'+c.id+'/assist',{tool:'suggest',revision:info.revision,previous:suggestion});
    setEdited({text:data.text,revision:data.revision,fallback:data.source==='rules'});
    setInsert(undefined);
  }catch{setNotice('Could not refresh the suggestion. Review the latest messages.');await refresh()}
  finally{setPending(false)}
 };
 const selected=info?.selectedPackage?.replace('SPF','SPF ');
 const rows=[
   ['Vehicle',[info?.vehicleLabel || (c.vehicle!=='Not provided'?c.vehicle:''),info?.category!==info?.vehicleLabel?info?.category:''].filter(Boolean).join(' · ')],
   ['Service',info?.services.join(', ') || (c.serviceInterest!=='General inquiry'?c.serviceInterest:'')],
   ['Budget',info?.budgetText],
   ['Selection',selected || (info?.packages.length?'Not yet confirmed':'')],
   ['Preferred',appointmentLabel(info?.schedule)],
   ['Offered',c.offeredSchedule?.map(slot=>slot.date+' '+slot.time).join(', ')],
   ['Open topics',info?.unanswered.join(' · ')],
   ['Resolution',c.resolutionReason&&formatResolutionReasonLabel(c.resolutionReason)],
 ].filter(([,v])=>v);
 function act(action:CopilotAction){
  if(action==='introduce')draft(buildAgentGreetingDraft(currentAgentName || c.assignedSalesName));
  else if(action==='warranty')setWarranty(!warranty);
  else if(action==='clarify')draft(suggestion);
  else onAction(action);
 }
 const actions=(review?.actions??info?.actions)?.filter(a=>a!=='history'&&(!c.assignedSalesId||mine))||[];
 return <div className="space-y-4 text-xs leading-5 text-slate-700">
   <section className="rounded-xl border border-[#fed9b7] bg-orange-50/70 p-3.5" aria-label="Conversation summary">
    <div className="flex items-center gap-2 text-orange-900"><Sparkles size={15} aria-hidden/><h3 className="flex-1 text-[13px] font-bold">AI conversation summary</h3>
      <button aria-label="Refresh conversation summary" title="Refresh summary" onClick={refresh} disabled={refreshing} className="rounded-md p-1 hover:bg-orange-100"><RefreshCw size={14} className={refreshing?'animate-spin':''}/></button>
    </div>
    <p className="mt-1.5 text-[13px] leading-5 text-slate-800">{review?.summary || info?.summary || c.aiSummary}</p>
    <p className="mt-1 text-[10px] text-orange-900/80" role="status">{outdated?'New messages · Refresh summary':refreshing?'Updating…':info?.updatedAt?'Updated '+new Date(info.updatedAt).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'})+' · Staff only'+(revision&&!review?' · Reviewing…':review?.source==='rules'?' · AI offline':''):'Summary pending · Refresh to retry'}</p>
   </section>
   <section>
    <h3 className={section}>Customer requirements</h3>
    <dl className="mt-2 grid grid-cols-[78px_minmax(0,1fr)] gap-x-2 gap-y-1.5">
     {rows.map(([k,v])=><div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="break-words font-medium text-slate-900">{v}
      {k==='Preferred'&&<span className="block text-[11px] font-normal text-amber-800">Manila · Availability unverified</span>}</dd></div>)}
    </dl>
    {!!info?.packages.length&&<div className="mt-3 rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-[11px] font-semibold text-slate-500">Packages discussed · Earlier quotes</p>
      {info.packages.map(pkg=>{
        const option=info.options.find(p=>p.code===pkg.code);
        return <div key={pkg.code} className="mt-1">
          <div className="flex justify-between gap-2"><span>{option?.name||pkg.code.replace('SPF','SPF ')}</span><strong className="tabular-nums">{pkg.quote?peso(pkg.quote.price):'—'}</strong></div>
          {option?.changed&&<p className="text-amber-800">Review price change · Now {peso(option.price)}</p>}
        </div>})}
    </div>}
   </section>
   {actions.length>0&&<section>
    <h3 className={section}>Recommended next steps</h3>
    <div className="mt-2 grid gap-1.5">{actions.map((a,index)=>{
      const [label,Icon]=actionLabels[a];
      return <button key={a} disabled={busy||outdated} onClick={()=>act(a)} className={'flex min-h-9 items-center gap-2 rounded-lg border px-3 text-left font-semibold disabled:opacity-50 '+(index===0?'border-[#c6dcff] bg-blue-50 text-blue-800 hover:bg-blue-100':'border-[#e2e8f0] text-slate-700 hover:bg-slate-50')}><Icon size={14}/><span className="flex-1">{label}</span><ChevronRight size={13}/></button>
    })}</div>
    {warranty&&<p className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900">{info?.options.filter(p=>p.warranty).map(p=>p.name+' · '+p.warranty).join(', ')||'Confirm warranty terms with the studio. A protection period alone does not establish coverage.'}</p>}
   </section>}
   {mine && turn.stage!=='resolved' && info?.suggestion && <section className="border-t border-slate-100 pt-3">
    <h3 className={section}>AI suggested reply</h3>
    {hidden===info.revision?<button className={minor} onClick={()=>setHidden('')}>Show suggestion</button>:<>
     {!outdated&&stale&&<div role="status" className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900">Newer messages are available. <button className="font-bold underline" onClick={()=>{setEdited(undefined);setInsert(undefined)}}>Show latest</button></div>}
     {edited?.editing?<textarea className="mt-2 w-full rounded-lg border border-blue-300 p-2" aria-label="Edit suggested reply" value={suggestion} rows={6} onChange={e=>setEdited({...edited,text:e.target.value})}/>:
       <p className="mt-2 whitespace-pre-wrap rounded-xl border border-slate-200 p-3 text-[13px]">{suggestion}</p>}
     {edited?.fallback&&<p className="text-[11px] text-slate-500">AI unavailable · Using conversation details</p>}
     {notice&&<p role="status">{notice}</p>}
     <div className="mt-2 flex flex-wrap gap-0.5 text-[11px]">
      <button className="rounded-lg bg-blue-600 px-3 py-1.5 font-bold text-white hover:bg-blue-700 disabled:opacity-50" disabled={!!stale||pending||!suggestion.trim()} onClick={()=>draft(suggestion)}>Use reply</button>
      <button className={minor} disabled={pending||!!stale} onClick={()=>{setInsert(undefined);setEdited({text:suggestion,revision:info.revision,editing:!edited?.editing})}}>{edited?.editing?'Done':'Edit'}</button>
      <button className={minor} disabled={pending} onClick={regenerate}>{pending?'Preparing…':'Regenerate'}</button>
      <button className={minor} disabled={!!stale} onClick={async()=>{try{await navigator.clipboard.writeText(suggestion);setNotice('Copied.')}catch{toast.error('Unable to copy. Select the text to copy it manually.')}}}>Copy</button>
      <button className={minor} onClick={()=>{setHidden(info.revision);setInsert(undefined)}}>Dismiss</button>
     </div>
    </>}
    {insert&&insert.revision===info.revision&&!stale&&<div className="mt-2 rounded-xl bg-blue-50 p-2"><p>Keep your existing draft?</p>
     <button className={minor} onClick={()=>{onInsertGreetingDraft?.(replyDraft.trimEnd()+'\n'+insert.text);setInsert(undefined)}}>Append</button>
     <button className={minor} onClick={()=>{onInsertGreetingDraft?.(insert.text);setInsert(undefined)}}>Replace</button>
     <button className={minor} onClick={()=>setInsert(undefined)}>Cancel</button>
    </div>}
   </section>}
 </div>
}

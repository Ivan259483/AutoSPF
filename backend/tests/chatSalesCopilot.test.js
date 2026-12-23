import {test} from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {collectTurn,emptyContext,salesBudget,scheduleFromMessage} from '../services/salesContext.service.js';
import {describeContext,publishedOption,suggestedReply,salesBrief} from '../services/salesCopilot.service.js';
import {assist} from '../services/chatLifecycle.service.js';
import {SPF_PACKAGE_PRICING,buildRichPricing} from '../constants/spfPricing.js';

const at=new Date('2026-12-23T05:00:00Z');
const thread={status:'in_conversation',assignedSalesId:'agent'};
const service=Object.values(SPF_PACKAGE_PRICING).map(pkg=>({...pkg,_id:pkg.packageCode,pricing:buildRichPricing(pkg)}));
const make=()=>{
 const state=emptyContext();
 let id=0;
 const say=(message,sender='user')=>collectTurn(state,{_id:String(++id),sender,message,createdAt:at});
 const summary=()=>describeContext(thread,state,service.map(s=>publishedOption(s,'suv',state.budget,state.packages)).filter(Boolean));
 return {say,state,summary};
};

test('a budget has a type, ceiling and optional lower bound',()=>{
 for(const [text,amount,kind] of [
   ['Around 12k lang budget ko',12000,'approximate'],['Mga 15k sana',15000,'approximate'],
   ['Below 20,000',20000,'below'],['Maximum ko is 10k',10000,'maximum'],
   ['8k to 12k',12000,'range'],['Hanggang 18k lang kaya ko',18000,'maximum'],
 ])assert.deepEqual(salesBudget(text),{amount,currency:'PHP',kind,...(kind==='range'?{min:8000}:{})});
 for(const text of ['Toyota Fortuner 2024','SPF 101','0917 123 4567','SPF 89 is 12k?','ASPF-260526-EC78'])assert.equal(salesBudget(text),null);
});

test('a requested appointment uses Manila message time, never the server date',()=>{
 const sat=scheduleFromMessage('Available din ba kayo this Saturday around 10 AM?',at);
 assert.equal(sat.date,'2026-12-26');assert.equal(sat.time,'10:00');assert.equal(sat.approximate,true);
 assert.equal(sat.availabilityStatus,'unverified');
 assert.equal(scheduleFromMessage('Tomorrow afternoon','2026-12-23T16:02:00Z').date,'2026-12-25');
 assert.equal(scheduleFromMessage('next week',at).date,null);
 assert.equal(scheduleFromMessage('Sa Friday po',at).date,'2026-12-25');
 assert.equal(scheduleFromMessage('Mga 2 PM sana',at,sat).time,'14:00');
 assert.equal(scheduleFromMessage('December 28',at).date,'2026-12-28');
 assert.equal(scheduleFromMessage('Next Monday morning',at).date,'2026-12-28');
 assert.equal(scheduleFromMessage('2027-02-30',at).date,null);
 assert.equal(scheduleFromMessage('Saturday or Sunday?',at).date,null);
});

test('customer facts, historical prices, selections and later corrections stay distinct',()=>{
 const {say,summary}=make();
 say('Hi, interested sana ako magpa-ceramic coating sa SUV ko. Around 12k lang budget ko, ano kaya yung magandang package na pasok sa budget ko?');
 say('SPF 80 Essential — ₱8,999\nSPF 89 Advanced — ₱11,000','assistant');
 say('Actual sales representative please. Regarding sa inclusions and warranty.');
 say('Sales assistance requested.','system');
 say('BTW, Toyota Fortuner 2024 pala yung vehicle ko. Available din ba kayo this Saturday around 10 AM?');
 const c=summary();
 assert.equal(c.vehicleLabel,'2024 Toyota Fortuner');
 assert.equal(c.category,'SUV');
 assert.equal(c.selectedPackage,undefined);
 assert.equal(c.sources.budget,'1');assert.equal(c.vehicle.sources.year,'5');
 assert.equal(c.options.filter(p=>p.fits).length,2);
 assert.equal(c.options.find(p=>p.code==='SPF89').changed,true);
 assert.deepEqual(c.unanswered,['Package inclusions','Warranty coverage','Appointment availability']);
 assert.doesNotMatch(c.suggestion,/years|confirmed|reserved|discount/i);
 say('Sorry, 2023 pala yung model.');say('Actually kaya ko pala hanggang 18k.');
 assert.equal(summary().vehicleLabel,'2023 Toyota Fortuner');
 assert.equal(summary().options.filter(p=>p.fits).length,3);
 say('What is included in SPF 99?');assert.equal(summary().selectedPackage,undefined);
 say('SPF 89 na lang po.');assert.equal(summary().selectedPackage,'SPF89');
 say('The package includes a sealant.','sales');
 assert.ok(!summary().unanswered.includes('Package inclusions'));
 assert.ok(summary().unanswered.includes('Warranty coverage'));
 say('Toyota Vios pala, hindi Fortuner');assert.equal(summary().vehicleLabel,'Toyota Vios');
 say('My other car is a 2023 Honda Civic');assert.ok(summary().multiple);
 assert.ok(summary().actions.includes('clarify'));
});

test('multiple vehicles, compound model names and distinct customer services',()=>{
 const {say,summary}=make();
 say('Mitsubishi Montero Sport 2025, PPF, window tinting and interior detailing.');
 assert.equal(summary().vehicleLabel,'2025 Mitsubishi Montero Sport');
 assert.deepEqual(summary().services,['Paint protection film','Window tint','Interior detailing']);
 say('Also my Toyota Vios and Honda Civic');
 assert.equal(summary().vehicles.length,3);assert.equal(summary().vehicle,null);
});

test('provider failures, invalid plans and changed commitments fail safely',async t=>{
 const {say,summary}=make();say('How much for a Honda Civic?');
 const before=process.env.GROQ_API_KEY;
 process.env.GROQ_API_KEY='test-only';
 t.after(()=>{if(before===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=before});
 let content;
 const mock=t.mock.method(axios,'post',async()=>{
  if (!content) throw Object.assign(new Error('timeout'),{code:'ECONNABORTED'});
  return {data:{choices:[{message:{content}}]}};
 });
 for (const plan of [null,'not json','{"choice":"yes","reply":"free service"}','{"choice":12}','{"choice":0,"action":"confirm booking"}']){
  content=plan;
  const result=await suggestedReply(summary());
  assert.equal(result.source,'rules');assert.doesNotMatch(result.text,/free service/i);
 }
 content='{"choice":0}';assert.equal((await suggestedReply(summary())).source,'groq');
 content='{"choice":0,"priority":"Pricing","action":"pricing"}';
 const context=summary();
 const plan=await salesBrief(context);
 assert.equal(plan.source,'groq');
 const calls=mock.mock.callCount();
 assert.deepEqual(await salesBrief(context),plan);
 assert.equal(mock.mock.callCount(),calls);
 content='{"text":"Booked for ₱100."}';
 await assert.rejects(assist(thread,'shorten','Hi Ana, SPF 89 costs ₱11,999.'),{code:'CHAT_CONFLICT'});
 const sent=JSON.stringify(mock.mock.calls.at(-1).arguments[1].messages);
 assert.doesNotMatch(sent,/Ana|11,999/);
});

test('live private Sales Copilot and protected draft rewrite with fictional information',{
 skip:process.env.AUTOSPF_LIVE_CHAT_TEST!=='1'||!process.env.GROQ_API_KEY,
},async t=>{
 const {say,summary}=make();say('How much for my SUV? Around 12k budget.');say('Can you check availability on Saturday at 10 AM?');
 const result=await salesBrief(summary());assert.equal(result.source,'groq');t.diagnostic(result.summary);
 const rewrite=await assist(thread,'professional','Hi Ana, can I check the price of SPF 89 for you?');
 assert.match(rewrite,/Ana/);assert.match(rewrite,/SPF 89/);
 t.diagnostic(result.text);t.diagnostic(rewrite);
});

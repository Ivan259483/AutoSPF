import ChatMessage from '../models/chatMessage.model.js';
import { detectVehicleProfileFromMessage } from './chatbotKnowledge.service.js';
import { getVehiclePricingCategory } from '../constants/pricingCategories.js';
import { vehicleClassificationMap } from '../constants/vehicleDatabase.js';
import { detectLanguageSwitch, resolveConversationLanguage } from './chatbotIntelligence.service.js';
import { readBudget } from './chatDialogue.service.js';
import { classifyInterruption, conversationalText } from '../utils/chatTurn.utils.js';

const weekdays = ['sun','mon','tue','wed','thu','fri','sat'];
const filipinoDays = ['linggo','lunes','martes','miyerkules','huwebes','biyernes','sabado'];
const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const iso = date => date.toISOString().slice(0,10);
const pad = n => String(n).padStart(2,'0');
const manila = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit' });
const redact = text => text.replace(/[\w.+-]+@[\w.-]+|(?:\+?63|0)[ -]?9\d{2}[ -]?\d{3}[ -]?\d{4}|\bASPF-[\w-]+/gi,'[private]');

export function scheduleFromMessage(text, createdAt, previous) {
  const day = text.match(/\b(?:(next|this|sa|ngayong)\s+)?(sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|lunes|martes|miyerkules|huwebes|biyernes|sabado|linggo)\b/i);
  const calendar = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?\b/i);
  const absolute = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  const relative = text.match(/\b(today|tomorrow|bukas|ngayon|next week|susunod na linggo)\b/i);
  const clock = text.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b/i);
  const military = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  const part = text.match(/\b(morning|afternoon|evening|umaga|hapon|gabi)\b/i)?.[0];
  if (!day && !calendar && !absolute && !relative && !clock && !military && !part) return null;
  if (!(day || calendar || absolute || clock || military) && !previous &&
      !/\b(available|appointment|slot|schedule|book|visit|punta|tomorrow|bukas|next week)\b/i.test(text)) return null;
  const today = new Date(manila.format(new Date(createdAt))+'T00:00:00Z');
  let date = null;
  if (absolute || calendar) {
    const year = Number(absolute?.[1] || calendar?.[3] || today.getUTCFullYear());
    const month = absolute ? Number(absolute[2])-1 : months.indexOf(calendar[1].slice(0,3).toLowerCase());
    const d = Number(absolute?.[3] || calendar[2]);
    const result = new Date(Date.UTC(year,month,d));
    if (!absolute && !calendar[3] && result < today) result.setUTCFullYear(year+1);
    if (result.getUTCMonth() === month && result.getUTCDate() === d) date=iso(result);
  } else if (day && !/susunod na linggo/i.test(text)) {
    const name=day[2].toLowerCase();
    const dow=filipinoDays.includes(name)?filipinoDays.indexOf(name):weekdays.indexOf(name.slice(0,3));
    let offset=(dow-today.getUTCDay()+7)%7;
    if (!offset && day[1]?.toLowerCase()==='next') offset=7;
    today.setUTCDate(today.getUTCDate()+offset);
    date=iso(today);
  } else if (relative) {
    if (!/week|linggo/i.test(relative[0])) {
      if (/tomorrow|bukas/i.test(relative[0])) today.setUTCDate(today.getUTCDate()+1);
      date=iso(today);
    }
  } else date=previous?.date || null;
  const ambiguous=/\b(?:or|o kaya|either)\b/i.test(text) && (text.match(/\b(?:sun|mon|tue|wed|thu|fri|sat)\w*|\d+\s*[ap]m\b/gi)||[]).length>1;
  const time=clock ? pad(Number(clock[1])%12+(/p/i.test(clock[3])?12:0))+':'+(clock[2]||'00')
    : military ? pad(military[1])+':'+military[2] : null;
  return {date:ambiguous?null:date,time:ambiguous?null:time,part:part||null, timezone:'Asia/Manila',
    approximate:Boolean(part || /\b(around|about|mga|roughly|bandang)\b/i.test(text)),
    originalText:redact(text.split(/(?<=[!?.])\s+/).find(line=>line.includes((day||calendar||absolute||relative||clock||military)?.[0]||part))||text).slice(0,240),
    availabilityStatus:'unverified'};
}

export function salesBudget(text, prompted=false) {
  const explicit=/\b(?:budget|badyet|hanggang|max(?:imum)?|below|under|up to|kaya ko|willing to spend|afford)\b/i.test(text);
  if (!explicit && !prompted && !/\b(?:mga|around|about|sana|lang|roughly)\b/i.test(text) && !/\dk\s*(?:to|-|–)/i.test(text)) return null;
  if (!explicit && /\b(?:spf|price|magkano|quoted|costs?)\b/i.test(text)) return null;
  const amount=readBudget(text, {lastAnsweredIntent:'budget_question'});
  if (!amount) return null;
  const range=text.match(/(\d[\d,]*)\s*(k|libo|thousand)?\s*(?:to|–|-|hanggang)\s*(?:₱|php)?\s*\d[\d,]*\s*(k|libo|thousand)?\b/i);
  const min=range && Number(range[1].replaceAll(',',''))*(range[2] || (range[3] && Number(range[1])<1000)?1000:1);
  const kind=min && min<amount?'range': /\b(?:below|under|less than)\b/i.test(text)?'below':
    /\b(?:maximum|max|hanggang|up to|at most)\b/i.test(text)?'maximum':
    /\b(?:around|about|roughly|mga|approx\w*)\b/i.test(text)?'approximate':'target';
  return {amount,currency:'PHP',kind,...(kind==='range'?{min}:{})};
}

const concerns = {
  'Studio hours':/\b(?:shop hours|opening hours|closing time|what time do you open|anong oras kayo)\b/i,
  'Studio location':/\b(?:location|address|saan kayo|where are you)\b/i,
  'Rescheduling':/\b(?:resched\w*|move my appointment|lipat ng schedule)\b/i,
  'Package inclusions': /\b(?:inclusions?|includ\w*|kasama|sakop|laman|comes? with)\b/i,
  'Warranty coverage': /\b(?:warr?ant(?:y|ies)|garantiya|warrantee|guarantee)\b/i,
  'Pricing': /\b(?:how much|magkano|presyo|hm|prices?|pricing|compare|quotation|quote|rates?|pasok sa budget)\b|₱/i,
  'Service duration': /\b(?:how long|gaano katagal|ilang oras|duration|takes?|\d+ hours?|ilang oras)\b/i,
  'Payment options': /\b(?:payment|pay|bayad|hulugan|install?ments?|gcash|credit card)\b/i,
  'Appointment availability': /\b(?:availab\w*|schedule|appointment|slots?|bakante|booking|openings?)\b/i,
  'Vehicle suitability': /\b(?:suitable|suitability|compatible|bagay|best for|pwede sa)\b/i,
  'Maintenance': /\b(?:maintenance|maintain|aftercare|care instructions|alagaan)\b/i,
  'Existing coating': /\b(?:existing coating|already coated|may coating|old coating|coated na)\b/i,
};
const services = [
  ['Ceramic coating', /\b(?:ceramic(?!\s+(?:window\s+)?tint)|coating|ceram[iy]c|spf\s*(?:80|89|99|101))\b/i],
  ['Paint protection film', /\b(?:ppf|paint protection film|clear bra)\b/i],
  ['Window tint', /\btint(?:ing)?\b/i], ['Interior detailing', /\binterior detailing\b/i],
  ['Exterior detailing', /\bexterior detailing\b/i], ['Paint correction', /\bpaint correction\b/i],
  ['Undercoating', /\bundercoat(?:ing)?\b/i], ['Dent repair', /\b(?:paintless dent repair|pdr|dent repair)\b/i],
  ['Detailing', /(?<!interior )(?<!exterior )\bdetailing\b/i],
];
const models = new Map(Object.entries(vehicleClassificationMap).map(([make,models])=>[make.toLowerCase(),Object.keys(models)
  .sort((a,b)=>b.length-a.length).map(model=>({make,model,pattern:new RegExp('^'+model.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'\\b','i')}))]));
function customerVehicle(text) {
  for (const word of text.matchAll(/\b[\w-]+\b/g)) {
    const entries=models.get(word[0].toLowerCase());
    if (!entries) continue;
    const rest=text.slice(word.index+word[0].length).trim();
    const hit=entries.find(item=>item.pattern.test(rest));
    if (hit) return {make:hit.make,model:hit.model,category:getVehiclePricingCategory(vehicleClassificationMap[hit.make][hit.model])?.legacyKey};
  }
  const profile=detectVehicleProfileFromMessage(text);
  return profile && {make:profile.make,model:profile.model,category:getVehiclePricingCategory(profile.vehicleType)?.legacyKey};
}

function collectVehicle(state,text,id) {
  const correction=/\b(?:pala|actually|sorry|correction|instead|rather|i meant|hindi|not the)\b/i.test(text);
  const plate=text.match(/\b(?:plate(?: number| no)?|plaka)(?: ko| is| ay)?[\s:#-]+([a-z]{2,3}[ -]?\d{3,4})\b/i)?.[1];

  for (const piece of text.split(/\s+(?:and|or|at saka|tsaka|also|pati|at)\s+|\s*[,/]\s*/i)) {
    if (/^(?:not|hindi|di yung)\b/i.test(piece)) continue;
    const found=customerVehicle(piece);
    const year=piece.match(/\b(?:19[5-9]\d|20[0-3]\d)\b/)?.[0];
    const old=state.vehicles.at(-1);
    if (!found && !(year && old && /\b(?:pala|model|year|actually|sorry|correction)\b/i.test(text))) continue;
    const isNew=found && old && ((found.model && old.model && old.model!==found.model) || (!found.model && old.category && found.category!==old.category));
    const distinct=isNew && !correction;
    if (isNew && !distinct) {state.vehicles.pop();delete state.plate;delete state.sources.plate;}
    const prior=state.vehicles.find(v=>found?.model && v.model===found.model && v.make===found.make) || (!isNew && old);
    const vehicle=prior || {sources:{}};
    if (!prior) state.vehicles.push(vehicle);
    for (const [key,value] of Object.entries({...found,year})) {
      if (value) {vehicle[key]=value;vehicle.sources[key]=id;}
    }
    if (correction && prior && found?.model && state.vehicles.length>1) state.vehicles=[prior];
  }
  if (plate) {state.plate=plate.toUpperCase();state.sources.plate=id;}
}

export const emptyContext = () => ({vehicles:[],services:[],packages:[],questions:[],sources:{},language:'english'});
const pkgPattern=/\bspf[\s_-]*(80|89|99|101)\b/gi;
export function collectTurn(state,row) {
  const id=String(row._id);
  const text=row.message.trim();
  state.cursor={id,at:row.createdAt};
  if(row.sender==='system'||row.metadata?.type==='vehicle_photo')return;
  const customer=row.sender==='user';
  const mentions=[...text.matchAll(pkgPattern)];
  for(const match of mentions){
    const code='SPF'+match[1];
    const existing=state.packages.find(p=>p.code===code);
    const pkg=existing || {code};
    if (!existing)state.packages.push(pkg);
    const price=text.slice(match.index+match[0].length).match(/^(?:(?!\bSPF)[^\n₱]){0,35}?(?:₱|PHP\s*)(\d[\d,]*(?:\.\d+)?)/i);
    if(price && Number.isFinite(Number(price[1].replaceAll(',','')))) pkg.quote={price:Number(price[1].replaceAll(',','')),sender:row.sender,id};
    pkg[row.sender]=id;
  }
  if (!customer) {
    state.prompted=/\bbudget\b/i.test(text)&&text.includes('?');
    for(const q of state.questions) {
      if (q.answeredBy || !concerns[q.topic]?.test(text))continue;
      if (/\b(?:i can|i.ll|i will|let me|can.t confirm|cannot confirm|check first|to confirm|verify|hindi ko|i-check|kumpirmahin)\b/i.test(text) && !/₱\d/.test(text))continue;
      if(q.topic==='Pricing'&&!/(₱|php)\s*\d/i.test(text))continue;
      if(q.topic==='Appointment availability' && !row.metadata?.offeredSchedule && !/\b(?:fully booked|no slots|closed|available at|available on|walang bakante)\b/i.test(text))continue;
      if (text.endsWith('?') && !priceResponse(text) && !row.metadata?.offeredSchedule)continue;
      q.answeredBy=id;
    }
    return;
  }
  const pin=detectLanguageSwitch(text);
  state.language=resolveConversationLanguage({preferredLanguage:state.language,lastDetectedLanguage:state.language,languagePinned:state.pinned},text);
  if(pin)state.pinned=true;
  if(!state.pinned && state.language==='tagalog' && /\b(?:available|actual|please|sales|vehicle|warranty|inclusions)\b/i.test(text))state.language='taglish';
  if (classifyInterruption(text))return;
  collectVehicle(state,text,id);
  const budget=salesBudget(text,state.prompted);
  if(budget){state.budget=budget;state.sources.budget=id;}
  state.prompted=false;
  const schedule=scheduleFromMessage(text,row.createdAt,state.schedule);
  if (schedule) {
    if (schedule.date!==state.schedule?.date || /\b(?:today|tomorrow|next|bukas|sa|this)\b/i.test(text))state.sources.scheduleDate=id;
    state.schedule=schedule;state.sources.schedule=id;
  }
  const chosen=conversationalText(text);
  if (mentions.length===1 && !/\b(?:information|details|compare|more about|know|price|inclusions?|warranty|how much|ano|magkano)\b/.test(chosen) && !text.includes('?') && !/\b(?:not|hindi|ayoko|maybe|considering|if|baka)\b/.test(chosen) &&
     /\b(?:ill take|i choose|i want(?! to| more)|lets go with|go with|i pick|selected|pinili ko|gusto ko(?: ang| yung)? spf|pili ko|kunin ko|book (?:the )?spf|spf ?\d+ (?:na lang|na po|nalang))\b/.test(chosen)) {
    state.selectedPackage='SPF'+mentions[0][1];state.sources.selectedPackage=id;
  } else if (/\b(?:undecided|not decided|wala pa akong pinili|ayoko na|no longer want)\b/.test(chosen)){
    delete state.selectedPackage;delete state.sources.selectedPackage;
  }
  for (const [label,pattern] of services) if (pattern.test(text)) {
    if (!state.services.includes(label)) state.services.push(label);
    state.sources[label]=id;
  }
  for (const [topic,pattern] of Object.entries(concerns)) {
    if (!pattern.test(text) && !(topic==='Appointment availability'&&schedule)) continue;
    if(topic==='Pricing' && budget && !/\b(?:pricing|magkano|price|hm|pasok|quote|how much)\b/i.test(text))continue;
    state.questions=state.questions.filter(q=>q.topic!==topic);
    state.questions.push({topic,id});
  }
}
const priceResponse = text => /(?:₱|php)\s*\d/i.test(text);

// The transcript is authoritative. Never persist a generated answer over newer messages.
// Checkpoints only avoid re-reading older pages. A restart rebuilds from the same scoped rows.
const checkpoints=new Map();
export async function salesContext(conversationId,recordId) {
  const key=String(recordId || conversationId);
  const cached=checkpoints.get(key);
  const state=cached ? structuredClone(cached) : emptyContext();
  const query={ $or:[{conversationId},{sessionId:conversationId,conversationId:{$exists:false}}] };
  if(state.cursor)query.$and=[{$or:[{createdAt:{$gt:state.cursor.at}},{createdAt:state.cursor.at,_id:{$gt:state.cursor.id}}]}];
  const cursor=ChatMessage.find(query).sort({createdAt:1,_id:1}).select('sender message createdAt metadata.type metadata.offeredSchedule').lean().cursor();
  for await(const row of cursor)collectTurn(state,row);
  if (state.cursor && checkpoints.get(key)===cached) {
    checkpoints.delete(key);
    checkpoints.set(key,state);
    if(checkpoints.size>200)checkpoints.delete(checkpoints.keys().next().value);
  }
  return state;
}

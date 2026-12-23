import type { AvailableSlotsResponse } from '../../../lib/order-service.ts';
import type { ConciergeConversation } from './conciergeTypes.ts';

export const todayManila=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());

export function availableStarts(response:AvailableSlotsResponse){
  if(!response.success || response.unavailable || response.emergencyClosed)return [];
  return (response.slots||[]).filter(s=>['AVAILABLE','ALMOST_FULL'].includes(s.status)&&!s.blockedByDailyCapacity&&Number(s.available)>0);
}

export function bookingPrefill(c:ConciergeConversation){
 const info=c.copilot;
 const profile=c.vehicle!=='Not provided'?c.vehicle:'';
 const [year,make,...model]=/^\d{4}\s/.test(profile)?profile.split(/\s+/):['',...profile.split(/\s+/)];
 const supplied=info?.multiple?undefined:info?.vehicle;
 const ambiguous=info?.multiple;
 const registered=c.vehicleId&&profile;
 // Don't combine a profile plate or model year with a different vehicle from chat.
 const different=Boolean((supplied?.model && !profile.toLowerCase().includes(supplied.model.toLowerCase())) ||
    (supplied?.year && year && supplied.year!==year));
 const useProfile=!ambiguous && !different && Boolean(registered||(!info && model.length));
 const preference=info?.schedule;
 const offer=!preference && c.offeredSchedule?.length===1?c.offeredSchedule[0]:undefined;
 const category=ambiguous?'':supplied?.category||c.selectedVehicleType||'';
 return {
  customerName:c.customerName,phone:c.phone==='Not provided'?'':c.phone,
  vehicleYear: supplied?.year || (useProfile?year:''),
  vehicleMake: supplied?.make || (useProfile?make:''),
  vehicleModel:supplied?.model || (useProfile?model.join(' '):''),
  vehicleColor:'',plate:ambiguous?'':info?.plate || (different && registered?'':c.plate),
  vehicleType:category, serviceId:info?.options.find(p=>p.code===info.selectedPackage)?.id || '',
  bookingDate:preference?.date||offer?.date||'',bookingTime:preference?.time||offer?.time||'',
  notes:info?.summary||c.bookingNotes
 };
}

export function preferredService(c:ConciergeConversation,rows:{_id:string;name:string;packageCode?:string}[]){
 const code=c.copilot?.selectedPackage;
 if(code)return rows.find(s=>(s.packageCode || s.name.match(/spf\s*\d+/i)?.[0].replace(/\s/g,'').toUpperCase())===code)?._id || '';
 // A price sent to the customer is not their choice of package.
 const labels=c.copilot?.services.length?c.copilot.services:[c.serviceInterest];
 if(labels.length!==1)return '';
 const matches=rows.filter(s=>!s.packageCode && !/\bspf\s*\d/i.test(s.name)&&s.name.toLowerCase().includes(labels[0].toLowerCase()));
 return matches.length===1?matches[0]._id:'';
}

export function contextOutdated(c: ConciergeConversation){
  return Boolean(c.copilot?.lastMessageAt && c.lastMessageAt && c.lastMessageAt !== c.copilot.lastMessageAt);
}

import api from '@/lib/api';
import { contextOutdated, availableStarts, preferredService, todayManila } from './conciergePreparation';
import type { QuoteOption } from './conciergeTypes';
import { useEffect, useMemo, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { CalendarClock, Loader2, PhilippinePeso, Send, X } from 'lucide-react';
import { DetailService } from '@/lib/detail-service-api';
import { OrderService, type AvailableSlotsResponse } from '@/lib/order-service';
import {
  type BackendService,
  type VehicleType,
} from '@/hooks/useServices';
import type {
  ConciergeConversation,
  ConciergeMessageContext,
} from './conciergeTypes';

type ActionMode = 'pricing' | 'schedule';
type Slot = NonNullable<AvailableSlotsResponse['slots']>[number];

type ConciergeActionModalProps = {
  mode: ActionMode;
  conversation: ConciergeConversation;
  busy?: boolean;
  onClose: () => void;
  onSend: (
    conversationId: string,
    message: string,
    context: ConciergeMessageContext,
  ) => Promise<void> | void;
};

const VEHICLE_TYPES: { value: VehicleType; label: string }[] = [
  { value: 'hatchback', label: 'Hatchback' },
  { value: 'sedan', label: 'Sedan' },
  { value: 'midsized', label: 'Midsize' },
  { value: 'suv', label: 'SUV' },
  { value: 'pickup', label: 'Pickup' },
  { value: 'largesuv', label: 'Large SUV / Van' },
  { value: 'highend', label: 'High-end Sedan' },
];

const peso = (value: number) =>
  new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 0,
  }).format(value);

export default function ConciergeActionModal({
  mode,
  conversation,
  busy = false,
  onClose,
  onSend,
}: ConciergeActionModalProps) {
  const [initial]=useState(conversation);
  const info=initial.copilot;
  const stale=contextOutdated(conversation)||info?.revision!==conversation.copilot?.revision;
  const [options,setOptions]=useState<QuoteOption[]>([]);
  const [alternatives,setAlternatives]=useState<string[]>([]);
  const [services, setServices] = useState<BackendService[]>([]);
  const [serviceId, setServiceId] = useState(
    '',
  );
  const [vehicleType, setVehicleType] = useState<VehicleType | ''>(
    info?.multiple?'':(info?.vehicle?.category || conversation.selectedVehicleType || '') as VehicleType | '',
  );
  const [date, setDate] = useState(
    info?.schedule?.date || (info?.schedule?'':conversation.offeredSchedule?.[0]?.date || todayManila()),
  );
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selectedTimes, setSelectedTimes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const selectedService = services.find((service) => service._id === serviceId);
  const selectedOption=options.find(p=>p.id===serviceId);
  const spf=Boolean(selectedService?.packageCode || /\bspf\s*\d/i.test(selectedService?.name||''));
  const selectedPrice = selectedService && vehicleType
    ? spf?selectedOption?.price:selectedService.basePrice
    : null;

  useEffect(() => {
    if(mode!=='pricing')return;
    let active=true;
    setLoading(true);setOptions([]);setError('');
    void Promise.all([
      DetailService.getPublishedServices(),
      vehicleType ? api.post('/chat/sales/conversations/'+initial.id+'/assist',{tool:'pricing',category:vehicleType,revision:info?.revision}) : null,
    ]).then(([response,result])=>{
      if(!active)return;
      const rows:BackendService[]=response.data||[];
      setServices(rows);setOptions(result?.data.options||[]);
      setServiceId(current=>current || preferredService(initial,rows));
      if(!rows.length)setError('No published services are available.');
    }).catch(()=>active&&setError('Current prices unavailable. Refresh the conversation and try again.'))
    .finally(()=>active&&setLoading(false));
    return ()=>{active=false};
  },[initial,info,vehicleType,mode]);

  useEffect(()=>{
    if(mode!=='schedule')return;
    let active=true;
    setLoading(Boolean(date));setError('');setSelectedTimes([]);setSlots([]);setAlternatives([]);
    async function check(){
      if(!date)return;
      const response=await OrderService.getAvailableSlots(date);
      if(!active)return;
      const starts=availableStarts(response);
      setSlots(starts);
      if(starts.length)return;
      setError(response.message||response.closureReason||'No appointment times are available on this date.');
      if(response.emergencyClosed || date<todayManila())return;
      const dates:string[]=[];
      const next=new Date(date+'T00:00:00Z');
      for(let i=1;i<=7 && active && dates.length<2;i++){
        next.setUTCDate(next.getUTCDate()+1);
        const value=next.toISOString().slice(0,10);
        if(availableStarts(await OrderService.getAvailableSlots(value)).length)dates.push(value);
      }
      if(active)setAlternatives(dates);
    }
    void check().catch(()=>active&&setError('Could not verify available times. Choose another date or try again.'))
      .finally(()=>active&&setLoading(false));
    return ()=>{active=false};
  },[date,mode]);

  const generatedMessage = useMemo(() => {
    if (mode === 'pricing') {
      if (!selectedService || selectedPrice == null || selectedPrice <= 0) return '';
      const label=VEHICLE_TYPES.find(type=>type.value===vehicleType)?.label;
      const local=info?.language && info.language!=='english';
      const items=selectedOption?.inclusions.slice(0,3).join(' • ');
      return [selectedService.name+' · '+label+' · '+peso(selectedPrice),
        items&&(local?'Kasama ang ':'Includes ')+items,
        selectedOption?.warranty,
        local?'Para sa quotation lang po ito.':'This is a quotation only.'
      ].filter(Boolean).join('\n');
    }
    if (!date || !selectedTimes.length) return '';
    const formattedDate = new Intl.DateTimeFormat('en-PH', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(`${date}T12:00:00`));
    return `Hi ${conversation.customerName}, these appointment times are currently available on ${formattedDate}: ${selectedTimes.join(', ')}. Which one works best for you? Availability may change until a booking is confirmed.`;
  }, [
    conversation.customerName,
    date,
    mode,
    selectedPrice,
    selectedService,
    info,selectedOption,
    selectedTimes,
    vehicleType,
  ]);

  useEffect(() => setMessage(generatedMessage), [generatedMessage]);

  const canSend = Boolean(generatedMessage && message.trim()) && !busy && !loading && !error && !stale;
  const title =
    mode === 'pricing' ? 'Prepare quotation' : 'Offer available schedule';
  const messageContext: ConciergeMessageContext =
    mode === 'pricing'
      ? { selectedServiceId: serviceId, selectedVehicleType: vehicleType, quotedPrice:selectedPrice??undefined }
      : { offeredSchedule: selectedTimes.map((time) => ({ date, time })) };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-slate-950/35 backdrop-blur-[2px]" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[71] w-[calc(100%-2rem)] max-w-xl text-slate-900 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl focus:outline-none">
          <header className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                {mode === 'pricing' ? (
                  <PhilippinePeso size={19} />
                ) : (
                  <CalendarClock size={19} />
                )}
              </span>
              <div>
                <DialogPrimitive.Title className="text-base font-bold text-slate-900">
                  {title}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 text-xs leading-5 text-slate-500">
                  Recipient: <strong className="font-semibold text-slate-700">{conversation.customerName}</strong> ·{' '}
                  {mode === 'pricing'
                    ? 'Prices come from the published service catalog.'
                    : 'Times come from live appointment availability.'}
                </DialogPrimitive.Description>
              </div>
            </div>
            <DialogPrimitive.Close
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label={`Close ${title}`}
            >
              <X size={17} />
            </DialogPrimitive.Close>
          </header>

          <div className="max-h-[calc(95dvh-195px)] space-y-4 overflow-y-auto px-5 py-5">
            {stale && <p role="alert" className="rounded-xl bg-orange-50 px-4 py-3 text-xs text-orange-900">Newer messages are available. Reopen this tool to use the latest details.</p>}
            {mode==='schedule'&&info?.schedule&&<p className="rounded-xl bg-blue-50 px-4 py-3 text-xs text-blue-950">Requested “{info.schedule.originalText}” · Manila time · No reservation</p>}
            {mode==='pricing'&&<p className="text-xs font-semibold text-slate-700">{info?.services.join(', ') || initial.serviceInterest} · {info?.vehicleLabel||initial.vehicle}{info?.budgetText&&' · '+info.budgetText}</p>}
            {mode === 'pricing' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-slate-600">
                  Service
                  <select
                    value={serviceId}
                    onChange={(event) => setServiceId(event.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-400"
                  >
                    <option value="">Select a service or package</option>
                    {services.map((service) => (
                      <option key={service._id} value={service._id}>
                        {service.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Vehicle type
                  <select
                    value={vehicleType}
                    onChange={(event) =>
                      setVehicleType(event.target.value as VehicleType | '')
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-400"
                  >
                    <option value="">Select pricing category</option>
                    {VEHICLE_TYPES.map((type) => (
                      <option key={type.value} value={type.value}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                </label>
                {!!options.length && (spf || (!selectedService && (!info?.services.length || info.services.includes('Ceramic coating')))) && <div className="space-y-1.5 sm:col-span-2">
                  <h3 className="text-xs font-semibold text-slate-600">Ceramic coating packages</h3>
                  {options.map(p=><button type="button" key={p.id} aria-pressed={serviceId===p.id} onClick={()=>setServiceId(p.id)}
                    className={'flex w-full flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs text-slate-800 '+(serviceId===p.id?'border-blue-500 bg-blue-50':'border-slate-200 hover:bg-slate-50')}>
                    <span className="flex-1 font-semibold">{p.name}</span>
                    {p.changed&&<span className="text-amber-800">Earlier quote differs</span>}
                    {p.fits!==null&&<span className={p.fits?'rounded-md bg-emerald-50 px-2 py-1 font-medium text-emerald-800':'text-slate-500'}>{p.belowRange?'Below range':p.fits?'Within budget':'Above budget'}</span>}
                    <strong className="w-16 text-right tabular-nums">{peso(p.price)}</strong>
                  </button>)}
                </div>}
                {selectedService ? (
                  <div className="sm:col-span-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-blue-600">
                      Quotation total · Current catalog price
                    </p>
                    <p className="mt-1 text-xl font-black text-blue-950">
                      {(selectedPrice ?? 0) > 0
                        ? peso(selectedPrice)
                        : 'Not configured'}
                    </p>
                    {selectedOption&&<div className="mt-2 text-xs leading-5 text-slate-700">
                     <details><summary className="cursor-pointer font-semibold">Package inclusions</summary>
                      {selectedOption.inclusions.map(item=><p key={item}>{item}</p>)}
                     </details>
                     <p>{selectedOption.warranty||'Warranty terms need studio confirmation.'}</p>
                     {selectedOption.duration&&<p>Service duration · {selectedOption.duration}</p>}
                    </div>}
                  </div>
                ) : null}
              </div>
            ) : (
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Appointment date
                  <input
                    type="date"
                    min={todayManila()}
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
                  />
                </label>
                <div
                  className="mt-3 flex flex-wrap gap-2"
                  aria-label="Available appointment times"
                >
                  {!date&&<p className="text-xs">Confirm the preferred date with the customer first.</p>}
                  {date===info?.schedule?.date&&info?.schedule?.time&&slots.length>0&&<p className="w-full text-xs font-semibold text-blue-800">{slots.some(s=>s.time===info.schedule?.time)?'Requested time is open now. Select it to offer it.':'Requested time unavailable. Other openings on this date'}</p>}
                  {slots.map((slot) => {
                    const selected = selectedTimes.includes(slot.time);
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        onClick={() =>
                          setSelectedTimes((current) =>
                            selected
                              ? current.filter((time) => time !== slot.time)
                              : current.length<5?[...current, slot.time]:current,
                          )
                        }
                        disabled={!selected&&selectedTimes.length>=5}
                        aria-pressed={selected}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
                      >
                        {slot.label || slot.time} · {slot.available} open
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {loading ? (
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 size={14} className="animate-spin" />
                Loading live data…
              </p>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
              >
                {error}
              </p>
            ) : null}

            {!!alternatives.length&&<div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
              Other dates with openings
              {alternatives.map(value=><button key={value} onClick={()=>setDate(value)} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-blue-800">{value}</button>)}
            </div>}
            <label className="block text-xs font-semibold text-slate-600">
              Message preview
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                rows={4}
                className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-6 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/10"
              />
            </label>
          </div>

          <footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/80 px-5 py-4">
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
            </DialogPrimitive.Close>
            <button
              type="button"
              disabled={!canSend}
              onClick={() => void onSend(conversation.id, message.trim(), messageContext)}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {busy ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Send size={16} />
              )}
              Send to customer
            </button>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

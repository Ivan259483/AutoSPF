import { useEffect, useState } from 'react';
import { Images } from 'lucide-react';
import api from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { getQCCatalogPrice, getQCScanPhotos, getQCServiceMatch, type QCReviewService, type QCScanMedia } from '@/lib/qc-scan-review';
import { getServiceId, VEHICLE_PRICE_FIELDS, type PublicVehiclePriceKey } from '@/lib/service-pricing';

function ReviewPhoto({ url, label, tag, onUnavailable }: {
  url: string;
  label: string;
  tag?: 'Before' | 'After';
  onUnavailable?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const tagCls = tag === 'After'
    ? 'bg-emerald-50 text-emerald-700 !border-emerald-200'
    : 'bg-slate-100 text-slate-700 !border-slate-200';
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption className="flex items-center gap-2 text-sm font-medium text-slate-700">
        {tag && <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tagCls}`}>{tag}</span>}
        {label}
      </figcaption>
      {/* Fixed frame so before/after photos line up regardless of their aspect ratio */}
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border !border-slate-200 bg-slate-100">
        {failed ? (
          <p role="status" className="p-4 text-sm text-slate-500">This image could not be loaded.</p>
        ) : (
          <img src={url} alt={tag ? `${tag}: ${label}` : label} referrerPolicy="no-referrer" onError={() => {
            setFailed(true);
            onUnavailable?.();
          }}
            className="block h-full w-full object-contain" />
        )}
      </div>
    </figure>
  );
}

export function QCScanPhotoDialog({ scanId }: { scanId: string }) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState(0);
  const [scan, setScan] = useState<QCScanMedia>();
  const [failed, setFailed] = useState(false);
  const [comparisonFailed, setComparisonFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api.get(`/ai/scan/${encodeURIComponent(scanId)}`, { signal: controller.signal }).then(({ data }) => {
      if (!data?.success || data.data?.scanId !== scanId) throw new Error('Scan details unavailable');
      if (!controller.signal.aborted) setScan(data.data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [open, request, scanId]);

  const photos = scan ? getQCScanPhotos(scan) : undefined;
  const reset = () => {
    setScan(undefined);
    setFailed(false);
    setComparisonFailed(false);
  };
  return (
    <Dialog open={open} onOpenChange={value => { reset(); setOpen(value); }}>
      <DialogTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border !border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50">
          <Images size={13} /> Before &amp; After
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-4xl w-[calc(100%-2rem)] max-h-[85dvh] overflow-y-auto rounded-2xl bg-white text-slate-900">
        <div className="space-y-1">
          <DialogTitle className="text-lg font-semibold tracking-tight">Before &amp; After</DialogTitle>
          <DialogDescription className="text-sm text-slate-500">Compare the original scan photo with the AI-generated repair preview.</DialogDescription>
        </div>
        {failed ? (
          <div role="alert" className="text-sm text-rose-700">
            Could not load scan images.{' '}
            <button type="button" className="underline" onClick={() => { reset(); setRequest(value => value + 1); }}>Retry</button>
          </div>
        ) : !photos ? (
          <div role="status" aria-label="Loading scan photos" className="grid gap-4 sm:grid-cols-2">
            <div className="aspect-[4/3] animate-pulse rounded-xl bg-slate-100" />
            <div className="aspect-[4/3] animate-pulse rounded-xl bg-slate-100" />
          </div>
        ) : photos.comparison && !comparisonFailed ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <ReviewPhoto tag="Before" label="Original photo" url={photos.comparison.before} onUnavailable={() => setComparisonFailed(true)} />
            <ReviewPhoto tag="After" label="AI-generated preview" url={photos.comparison.after} onUnavailable={() => setComparisonFailed(true)} />
          </div>
        ) : (
          <div className="space-y-4">
            <p className="rounded-xl border !border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {photos.status === 'queued' || photos.status === 'processing'
                ? 'The repair preview is still generating. Reopen this review once it is ready.'
                : 'A complete before-and-after preview is unavailable for this scan.'}
            </p>
            {photos.originals.length ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {photos.originals.map(({ url, index }) => <ReviewPhoto key={index} label={`Original photo ${index + 1}`} url={url} />)}
              </div>
            ) : <p className="text-sm text-slate-600">No original photos are available for this scan.</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const currency = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2, minimumFractionDigits: 0 });

export function QCScanServicePrices({ services, findings, loading, failed }: {
  services: QCReviewService[];
  findings: { type?: string; damageSubtype?: string }[];
  loading: boolean;
  failed: boolean;
}) {
  const [vehicleClass, setVehicleClass] = useState<PublicVehiclePriceKey | ''>('');
  const pricedServices = services.map(service => ({ service, note: getQCServiceMatch(service, findings) }));
  const matches = pricedServices.filter(entry => entry.note);
  const otherServices = pricedServices.filter(entry => !entry.note);

  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Shop Service Price List</summary>
      <div className="mt-3 space-y-3 text-sm text-slate-600">
        {loading ? <p role="status">Loading published services…</p> : failed ? (
          <p role="alert">Could not load the shop catalog. Use Refresh to try again.</p>
        ) : !services.length ? <p>No published services are available.</p> : (
          <>
            <p>Catalog prices are for the listed services. The repair quote is pending inspection.</p>
            {!matches.length && <p className="font-medium text-slate-700">No matching repair service identified. Check the photo and confirm the repair with the shop.</p>}
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs font-medium text-slate-700">
                Vehicle class for pricing
                <select value={vehicleClass} onChange={event => setVehicleClass(event.target.value as PublicVehiclePriceKey | '')}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
                  <option value="">All vehicle classes</option>
                  {VEHICLE_PRICE_FIELDS.map(({ publicKey, label }) => <option key={publicKey} value={publicKey}>{label}</option>)}
                </select>
              </label>
            </div>
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white px-3">
              {[...matches, ...otherServices].map(({ service, note }) => {
                const price = getQCCatalogPrice(service, vehicleClass);
                const amount = !price ? 'Ask shop' : price.min === price.max ? currency.format(price.min)
                  : `${currency.format(price.min)} – ${currency.format(price.max)}`;
                return (
                  <li key={getServiceId(service)} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-800">{service.name}</p>
                      <p className="text-xs text-slate-600">{note ? `Possible match. ${note}` : service.category || 'Published service'}</p>
                    </div>
                    <span className="font-semibold tabular-nums text-slate-800">{amount}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}

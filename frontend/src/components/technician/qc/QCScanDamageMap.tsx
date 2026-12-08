import { useState } from 'react';
import { getQCScanMapPhotos, matchesQCScanImageSize, type QCScanDamageMapData } from '@/lib/qc-scan-review';

type MapPhoto = ReturnType<typeof getQCScanMapPhotos>[number];
const MAX_PHOTO_HEIGHT = 360;

function HighlightedPhoto({ photo }: { photo: MapPhoto }) {
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [failed, setFailed] = useState(false);
  const width = size && Math.min(size.width, MAX_PHOTO_HEIGHT * size.width / size.height);
  const masks = size
    ? photo.masks.filter(mask => matchesQCScanImageSize(mask.detectedArea, size.width, size.height))
    : [];

  if (failed) {
    return <p role="status" className="rounded-xl bg-slate-50 p-4 text-xs text-slate-600">Could not load the scan photo.</p>;
  }

  return (
    <div className="space-y-2">
      <div className="rounded-xl border !border-slate-100 bg-slate-50 p-1.5">
        <div className="relative mx-auto max-w-full overflow-hidden rounded-lg" style={{ width }}>
          <img
            src={photo.url}
            alt={`Original vehicle scan, ${photo.label}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="block h-auto w-full"
            onLoad={({ currentTarget }) => {
              const { naturalWidth, naturalHeight } = currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) setSize({ width: naturalWidth, height: naturalHeight });
            }}
            onError={() => setFailed(true)}
          />
          {masks.length > 0 && (
            <svg
              role="img"
              aria-label="Roboflow damage outlines"
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              {masks.map(({ id, points }) => (
                <polygon key={id} points={points} fill="#ff6b35" fillOpacity={0.18}
                  stroke="#ff6b35" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              ))}
            </svg>
          )}
        </div>
      </div>
      {size && masks.length === 0 && (
        <p className="text-xs text-slate-500">No damage outline available for this photo.</p>
      )}
    </div>
  );
}

export default function QCScanDamageMap({ scan }: { scan: QCScanDamageMapData }) {
  const [selectedIndex, setSelectedIndex] = useState<number>();
  const photos = getQCScanMapPhotos(scan);
  const photo = photos.find(item => item.index === selectedIndex)
    ?? photos.find(item => item.masks.length)
    ?? photos[0];

  return (
    <div className="min-w-0 space-y-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">AI damage map</p>
      {photo && photos.length > 1 && (
        <label className="flex items-center gap-2 text-xs text-slate-600">
          Scan photo
          <select className="min-w-0 rounded-lg border !border-slate-200 bg-white px-2 py-1.5"
            value={photo.index} onChange={event => setSelectedIndex(Number(event.target.value))}>
            {photos.map(item => <option key={item.index} value={item.index}>{item.label}</option>)}
          </select>
        </label>
      )}
      {photo ? <HighlightedPhoto key={`${photo.index}:${photo.url}`} photo={photo} /> : (
        <p role="status" className="rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
          {scan.imageArchive?.status === 'pending'
            ? 'The scan photo is still being saved. Refresh to check again.'
            : 'No original photo is available for this scan.'}
        </p>
      )}
    </div>
  );
}

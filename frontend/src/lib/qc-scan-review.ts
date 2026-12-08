import { VEHICLE_PRICE_FIELDS, getServicePricingEntry, toFinitePrice } from './service-pricing.ts';
import type { PublishedServicePricingSource, PublicVehiclePriceKey } from './service-pricing.ts';

export type QCReviewService = PublishedServicePricingSource & {
  category?: string;
  billingGroup?: string;
  packageCode?: string;
};

type DamageFinding = { type?: string; damageSubtype?: string };

const SERVICE_MATCHES = [
  { damage: /\b(scratch(?:es)?|scuffs?|swirls?)\b/i, service: /\b(paint correction|scratch (?:and (?:swirl|scuff) )?(?:repair|removal)|swirl removal|machine polish(?:ing)?)\b/i, note: 'Check whether the marks are superficial before choosing paint correction.' },
  { damage: /\b(dents?|dings?)\b/i, service: /\b(paintless dent repair|dent (?:repair|removal))\b/i, note: 'Inspect the panel and paint condition before choosing a dent repair.' },
  { damage: /\b(paint chips?|chipped paint)\b/i, service: /\b(paint touch up|touch up paint|paint chip (?:repair|touch up)|spot paint repair)\b/i, note: 'Confirm paint depth and color match in person.' },
];

const normalize = (value = '') => value.replace(/&/g, ' and ').replace(/[-_/]/g, ' ').replace(/\s+/g, ' ').trim();

export function getQCServiceMatch(service: QCReviewService, findings: DamageFinding[]) {
  if (service.packageCode || ['ceramic_spf', 'ppf'].includes(service.billingGroup || '')) return undefined;
  const name = normalize(service.name);
  if (/\b(spf\s*\d+|coating|ppf|paint protection film)\b/i.test(name)) return undefined;
  return SERVICE_MATCHES.find(({ damage, service: servicePattern }) => (
    servicePattern.test(name) && findings.some(finding => damage.test(normalize(`${finding.type || ''} ${finding.damageSubtype || ''}`)))
  ))?.note;
}

export function getQCCatalogPrice(service: QCReviewService, vehicleClass: PublicVehiclePriceKey | '') {
  const classPrices = VEHICLE_PRICE_FIELDS.flatMap(({ publicKey }) => {
    const { base } = getServicePricingEntry(service, publicKey);
    return base !== null && base >= 0 ? [base] : [];
  });
  if (vehicleClass) {
    const { base } = getServicePricingEntry(service, vehicleClass);
    if (base !== null && base >= 0) return { min: base, max: base };
    if (classPrices.length) return null;
  }
  if (classPrices.length) return { min: Math.min(...classPrices), max: Math.max(...classPrices) };
  const base = toFinitePrice(service.basePrice);
  return base !== null && base >= 0 ? { min: base, max: base } : null;
}

export interface QCScanMedia {
  imageUrls?: string[];
  repairVisualization?: {
    status?: string;
    beforeImageUrl?: string;
    afterImageUrl?: string;
  } | null;
}

function getImageUrl(value?: string) {
  try {
    const url = new URL(value || '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function getQCScanPhotos(scan: QCScanMedia) {
  const originals = scan.imageUrls?.flatMap((value, index) => {
    const url = getImageUrl(value);
    return url ? [{ url, index }] : [];
  }) || [];
  const preview = scan.repairVisualization;
  const before = getImageUrl(preview?.beforeImageUrl);
  const after = preview?.status === 'ready' ? getImageUrl(preview.afterImageUrl) : undefined;

  return {
    originals: originals.length || !before ? originals : [{ url: before, index: 0 }],
    comparison: before && after && before !== after ? { before, after } : undefined,
    status: preview?.status,
  };
}

type ScanImageSize = { imageWidth: number; imageHeight: number };

export interface QCScanMapDamage {
  id: string;
  imageIndex?: number;
  sourceView?: { id?: string; index?: number; label?: string };
  segmentation?: { format?: string; points?: { x: number; y: number }[] };
  detectedArea?: ScanImageSize;
}

export interface QCScanDamageMapData {
  source?: string;
  imageUrls?: string[];
  imageArchive?: { status?: string };
  views?: { viewId?: string; index: number; label?: string }[];
  damages: QCScanMapDamage[];
}

export function getQCScanMapPhotos(scan: QCScanDamageMapData) {
  // The archive uploads in capture order and stops at the first failed upload.
  const { originals } = getQCScanPhotos({ imageUrls: scan.imageUrls });
  const damagesByPhoto = new Map<number, QCScanMapDamage[]>();

  for (const damage of scan.damages) {
    const sourceId = damage.sourceView?.id;
    const matchingViews = sourceId ? scan.views?.filter(view => view.viewId === sourceId) : undefined;
    const viewIndex = matchingViews?.length === 1 ? matchingViews[0].index : undefined;
    const indexes = [damage.imageIndex, damage.sourceView?.index, viewIndex].filter(index => index != null);
    const index = indexes[0];
    if (index === undefined || !indexes.every(value => value === index)) continue;
    const photoDamages = damagesByPhoto.get(index) ?? [];
    photoDamages.push(damage);
    damagesByPhoto.set(index, photoDamages);
  }

  return originals.map(photo => {
    const damages = damagesByPhoto.get(photo.index) ?? [];

    return {
      ...photo,
      label: scan.views?.find(view => view.index === photo.index)?.label
        || damages.find(damage => damage.sourceView?.label)?.sourceView?.label
        || `Photo ${photo.index + 1}`,
      masks: scan.source === 'roboflow' ? damages.flatMap(damage => {
        const points = damage.segmentation?.points;
        if (damage.segmentation?.format !== 'polygon' || !Array.isArray(points) || points.length < 3) return [];
        if (!points.every(point => (
          point && [point.x, point.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)
        ))) return [];
        const signedArea = points.reduce((area, point, index) => {
          const next = points[(index + 1) % points.length];
          return area + point.x * next.y - next.x * point.y;
        }, 0);
        if (Math.abs(signedArea) <= Number.EPSILON) return [];
        return [{
          id: damage.id,
          points: points.map(({ x, y }) => `${x},${y}`).join(' '),
          detectedArea: damage.detectedArea,
        }];
      }) : [],
    };
  });
}

export function matchesQCScanImageSize(area: ScanImageSize | undefined, naturalWidth: number, naturalHeight: number) {
  if (!area || ![area.imageWidth, area.imageHeight, naturalWidth, naturalHeight]
    .every(value => Number.isFinite(value) && value > 1)) return false;

  // Inference images are resized proportionally. Allow a pixel for rounding.
  const scale = Math.max(area.imageWidth, area.imageHeight) / Math.max(naturalWidth, naturalHeight);
  return Math.abs(area.imageWidth - naturalWidth * scale) <= 1
    && Math.abs(area.imageHeight - naturalHeight * scale) <= 1;
}

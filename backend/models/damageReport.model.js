import {
  normalizeSelectedDamageArea,
} from '../utils/vehiclePartMapper.utils.js';

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number(value) || 0));

const DAMAGE_NAMES = {
  scratch: 'Scratch',
  paint_scratch: 'Paint Scratch',
  dent: 'Dent',
  deep_dent: 'Deep Dent',
  crack: 'Crack',
  paint_chip: 'Paint Chip',
  scuff: 'Surface Scuff',
  scrape: 'Surface Scrape',
  rust: 'Rust / Corrosion',
  corrosion: 'Rust / Corrosion',
  broken_light: 'Broken Light',
  shattered_glass: 'Shattered Glass',
  damage: 'Vehicle Damage',
};

const REPAIR_RECOMMENDATIONS = {
  scratch: 'Inspect paint depth, then compound and polish or apply localized touch-up paint.',
  paint_scratch: 'Inspect paint depth, then compound and polish or apply localized touch-up paint.',
  dent: 'Inspect the panel for paint stress and perform paintless dent repair when suitable.',
  deep_dent: 'Straighten the affected panel and refinish the damaged paint system.',
  crack: 'Ask a technician to examine the apparent crack and assess the component in person.',
  paint_chip: 'Clean, prime, color-match, and seal the exposed paint chip.',
  scuff: 'Remove transferred material and machine-polish the affected surface.',
  scrape: 'Level the damaged surface, spot-repair the paint, and blend the finish.',
  rust: 'Remove corrosion, apply rust treatment and primer, then refinish the panel.',
  corrosion: 'Remove corrosion, apply rust treatment and primer, then refinish the panel.',
  broken_light: 'Replace the damaged lamp assembly and inspect its mounts and wiring.',
  shattered_glass: 'Replace the damaged glass before the vehicle is returned to service.',
};

const canonicalKey = (value) => String(value || 'damage')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '') || 'damage';

const titleCase = (value) => String(value || 'Vehicle Damage')
  .replace(/[_-]+/g, ' ')
  .replace(/\b\w/g, (character) => character.toUpperCase());

const polygonArea = (points = []) => {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    sum += (Number(current?.x) || 0) * (Number(next?.y) || 0)
      - (Number(next?.x) || 0) * (Number(current?.y) || 0);
  }
  return Math.abs(sum) / 2;
};

export const buildDamageIssue = (prediction, context = {}) => {
  const imageWidth = Math.max(1, Number(context.imageWidth) || 1);
  const imageHeight = Math.max(1, Number(context.imageHeight) || 1);
  const damageKey = canonicalKey(prediction.class || prediction.class_name || prediction.label);
  const confidence = clamp(prediction.confidence ?? prediction.score);

  const box = prediction.boundingBox || {};
  const normalizedBox = {
    x: clamp(box.x / imageWidth),
    y: clamp(box.y / imageHeight),
    width: clamp(box.width / imageWidth),
    height: clamp(box.height / imageHeight),
  };

  const pixelPoints = Array.isArray(prediction.points) ? prediction.points : [];
  const normalizedPoints = pixelPoints.map(point => ({
    x: point.x / imageWidth,
    y: point.y / imageHeight,
  }));

  const polygonPixels = polygonArea(pixelPoints);
  const boundingBoxPixels = Math.max(0, Number(box.width) || 0) * Math.max(0, Number(box.height) || 0);
  const areaPixels = Math.round(polygonPixels || boundingBoxPixels);
  const areaPercentage = Number(((areaPixels / (imageWidth * imageHeight)) * 100).toFixed(2));

  const affectedArea = context.component || (context.damageAreaHint
    ? normalizeSelectedDamageArea(context.damageAreaHint, context.angleHint)
    : 'Unknown Vehicle Panel');
  const type = DAMAGE_NAMES[damageKey] || titleCase(damageKey);
  const damageSubtype = String(context.damageSubtype || type);
  const component = String(context.component || affectedArea);
  const recommendationKey = damageSubtype === 'Scratch / Scuff' ? 'scratch' : canonicalKey(damageSubtype);
  const description = context.component
    ? `${damageSubtype} identified in a localized vehicle damage region; exact panel requires technician confirmation.`
    : `${type} detected on the ${affectedArea.toLowerCase()}.`;

  return {
    id: String(prediction.detection_id || prediction.id || `dmg_${context.imageIndex || 0}_${context.index || 0}`),
    type,
    damageClass: String(prediction.class || prediction.class_name || prediction.label || damageKey),
    damageSubtype,
    component,
    subtypeAnalysis: context.subtypeAnalysis,
    panelStatus: context.panelStatus,
    componentSource: context.component && context.component !== 'Unknown Vehicle Panel' ? 'vision' : 'unconfirmed',
    severity: 'unassessed',
    severityLabel: 'Pending review',
    description,
    confidence: Number(confidence.toFixed(4)),
    affectedArea,
    imageIndex: Number(context.imageIndex) || 0,
    angleHint: String(context.angleHint || 'unspecified'),
    urgency: 'Pending review',
    coordinates: normalizedBox,
    segmentation: {
      format: 'polygon',
      points: normalizedPoints,
      pointCount: normalizedPoints.length,
    },
    detectedArea: {
      basis: polygonPixels ? 'polygon' : boundingBoxPixels ? 'box' : 'unavailable',
      pixels: areaPixels,
      percentage: areaPercentage,
      imageWidth,
      imageHeight,
    },
    affectedAreaPercent: areaPercentage,
    recommendation: REPAIR_RECOMMENDATIONS[recommendationKey]
      || 'Have a technician inspect the marked region and confirm the repair scope.',
  };
};

export const buildDamageReport = ({ issues = [], requestId, model, generatedAt } = {}) => {
  const highestSeverity = ['high', 'medium', 'low'].find(level => issues.some(issue => issue.severity === level)) || 'unassessed';
  const vehicleDetected = issues.length > 0;

  return {
    reportId: requestId || `damage_report_${Date.now()}`,
    title: 'Vehicle Damage Report',
    status: issues.length ? 'damage_detected' : 'no_damage_detected',
    provider: 'roboflow',
    model,
    generatedAt: generatedAt || new Date().toISOString(),
    vehicleDetected: vehicleDetected ? true : null,
    issueCount: issues.length,
    highestSeverity: issues.length ? highestSeverity : null,
    issues,
    downstream: {
      recommendation: issues.map(({ id, type, severity, affectedArea, recommendation }) => ({
        damageId: id, type, severity, affectedArea, recommendation,
      })),
      costEstimation: issues.map(({ id, type, severity, confidence, affectedArea, detectedArea }) => ({
        damageId: id, type, severity, confidence, affectedArea, detectedArea,
      })),
      visualization3d: issues.map(({ id, type, severity, affectedArea, imageIndex, coordinates, segmentation }) => ({
        damageId: id, type, severity, affectedArea, imageIndex, coordinates, segmentation,
      })),
      ar: issues.map(({ id, type, severity, affectedArea, imageIndex, coordinates, segmentation, recommendation }) => ({
        damageId: id, type, severity, affectedArea, imageIndex, coordinates, segmentation, recommendation,
      })),
    },
  };
};

export default { buildDamageIssue, buildDamageReport };

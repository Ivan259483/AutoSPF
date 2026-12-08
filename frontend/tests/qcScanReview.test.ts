import assert from 'node:assert/strict';
import test from 'node:test';
import { getQCCatalogPrice, getQCScanMapPhotos, getQCScanPhotos, getQCServiceMatch, matchesQCScanImageSize } from '../src/lib/qc-scan-review.ts';

const original = 'https://res.cloudinary.com/demo/image/upload/original.webp';
const repaired = 'https://res.cloudinary.com/demo/image/upload/generated.webp';
const scratch = [{ type: 'Vehicle Damage', damageSubtype: 'Scratch / Scuff' }];

test('uses the saved photo pair for a ready preview', () => {
  assert.deepEqual(getQCScanPhotos({
    imageUrls: ['https://res.cloudinary.com/demo/image/upload/another-angle.webp'],
    repairVisualization: { status: 'ready', beforeImageUrl: original, afterImageUrl: repaired },
  }).comparison, { before: original, after: repaired });
});

test('keeps the original view when the preview is incomplete or has no matching before image', () => {
  for (const repairVisualization of [
    { status: 'ready', afterImageUrl: repaired },
    { status: 'processing', beforeImageUrl: original, afterImageUrl: repaired },
    { status: 'ready', beforeImageUrl: original, afterImageUrl: 'data:image/png;base64,invalid' },
    { status: 'ready', beforeImageUrl: original, afterImageUrl: original },
  ]) {
    const photos = getQCScanPhotos({ imageUrls: [original], repairVisualization });
    assert.equal(photos.comparison, undefined);
    assert.deepEqual(photos.originals, [{ index: 0, url: original }]);
  }
});

test('matches published correction services to scratch subtypes and excludes coating packages', () => {
  assert.ok(getQCServiceMatch({ name: 'Scratch & Swirl Removal' }, scratch));
  assert.ok(getQCServiceMatch({ name: 'Paint Correction' }, scratch));
  assert.equal(getQCServiceMatch({ name: 'Paint Correction', billingGroup: 'ceramic_spf' }, scratch), undefined);
  assert.equal(getQCServiceMatch({ name: 'SPF 80 Paint Correction' }, scratch), undefined);
  assert.equal(getQCServiceMatch({ name: 'Paint Correction' }, [{ type: 'Vehicle Damage' }]), undefined);
  assert.ok(getQCServiceMatch({ name: 'Paintless Dent Repair' }, [{ type: 'Dent' }]));
});

test('shows published vehicle prices or ranges without borrowing another class price', () => {
  const service = { basePrice: 900, pricing: { sedan: { base: 1200 } }, prices: { suv: 1800 } };
  assert.deepEqual(getQCCatalogPrice(service, ''), { min: 1200, max: 1800 });
  assert.deepEqual(getQCCatalogPrice(service, 'sedan'), { min: 1200, max: 1200 });
  assert.deepEqual(getQCCatalogPrice(service, 'suv'), { min: 1800, max: 1800 });
  assert.equal(getQCCatalogPrice(service, 'pickup'), null);
  assert.deepEqual(getQCCatalogPrice({ basePrice: 900 }, 'sedan'), { min: 900, max: 900 });
  assert.equal(getQCCatalogPrice({}, ''), null);
});

const secondPhoto = 'https://res.cloudinary.com/demo/image/upload/rear.webp';
const detectedArea = { imageWidth: 960, imageHeight: 384 };
const polygon = {
  format: 'polygon',
  points: [{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.3 }, { x: 0.6, y: 0.8 }],
};

test('only attaches a Roboflow polygon to its saved original source view', () => {
  const photos = getQCScanMapPhotos({
    source: 'roboflow',
    imageUrls: [original, secondPhoto],
    views: [{ index: 1, label: 'Rear' }],
    damages: [
      { id: 'rear-scratch', imageIndex: 1, sourceView: { index: 1 }, segmentation: polygon, detectedArea },
      { id: 'conflicting-index', imageIndex: 0, sourceView: { index: 1 }, segmentation: polygon, detectedArea },
      { id: 'missing-source', imageIndex: 2, segmentation: polygon, detectedArea },
      { id: 'unmapped-source', segmentation: polygon, detectedArea },
      { id: 'invalid-polygon', imageIndex: 0, segmentation: { ...polygon, points: [{ x: -1, y: 0 }, ...polygon.points] }, detectedArea },
    ],
  });
  assert.deepEqual(photos[0], { index: 0, url: original, label: 'Photo 1', masks: [] });
  assert.deepEqual(photos[1], {
    index: 1,
    url: secondPhoto,
    label: 'Rear',
    masks: [{ id: 'rear-scratch', detectedArea, points: '0.2,0.3 0.6,0.3 0.6,0.8' }],
  });
});

test('preserves later source indexes when an original URL is invalid', () => {
  const [photo] = getQCScanMapPhotos({
    source: 'roboflow',
    imageUrls: ['file:///first.jpg', secondPhoto],
    damages: [{ id: 'first-view', imageIndex: 0, segmentation: polygon, detectedArea }],
  });
  assert.deepEqual(photo, { index: 1, url: secondPhoto, label: 'Photo 2', masks: [] });
});

test('resolves saved view ids and rejects conflicting or degenerate outlines', () => {
  const [front, rear] = getQCScanMapPhotos({
    source: 'roboflow',
    imageUrls: [original, secondPhoto],
    views: [{ index: 0, viewId: 'front' }, { index: 1, viewId: 'rear' }],
    damages: [
      { id: 'rear-id', sourceView: { id: 'rear' }, segmentation: polygon, detectedArea },
      { id: 'front-index', imageIndex: 0, segmentation: polygon, detectedArea },
      { id: 'conflict', imageIndex: 0, sourceView: { id: 'rear' }, segmentation: polygon, detectedArea },
      { id: 'line', imageIndex: 0, segmentation: {
        format: 'polygon', points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }],
      }, detectedArea },
    ],
  });
  assert.deepEqual(front.masks.map(mask => mask.id), ['front-index']);
  assert.deepEqual(rear.masks.map(mask => mask.id), ['rear-id']);
});

test('keeps a legacy original visible when its scan has no Roboflow outline', () => {
  const [photo] = getQCScanMapPhotos({
    source: 'gpt4_vision',
    imageUrls: [original],
    damages: [{ id: 'legacy', imageIndex: 0, segmentation: polygon }],
  });
  assert.deepEqual(photo, { index: 0, url: original, label: 'Photo 1', masks: [] });
});

test('checks loaded photo geometry before drawing a saved outline', () => {
  assert.ok(matchesQCScanImageSize(detectedArea, 2500, 1000));
  assert.ok(matchesQCScanImageSize({ imageWidth: 960, imageHeight: 385 }, 2500, 1000));
  assert.equal(matchesQCScanImageSize(detectedArea, 1000, 2500), false);
  assert.equal(matchesQCScanImageSize(detectedArea, 2500, 1100), false);
  assert.equal(matchesQCScanImageSize({ imageWidth: 1, imageHeight: 1 }, 1000, 1000), false);
  assert.equal(matchesQCScanImageSize(undefined, 2500, 1000), false);
});

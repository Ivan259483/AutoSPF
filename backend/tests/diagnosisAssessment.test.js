import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import AIScan from '../models/aiScan.model.js';
import { buildDamageIssue } from '../models/damageReport.model.js';
import { buildEstimateFromDamages, presentStoredVisualScan } from '../services/estimator.service.js';
import { optimizeImage, parseRoboflowWorkflowResponse } from '../services/roboflowDamage.service.js';
import { readPanelSuggestions, VEHICLE_PANELS } from '../utils/roboflowVision.utils.js';

const audit = JSON.parse(readFileSync(new URL('../../audit_artifacts/autogloss-scratch-pilot-20260824/roster_with_geometry.json', import.meta.url)));
const polygon = audit[2].export_annotations[0].segmentation[0];
const sourcePoints = [];
for (let i = 0; i < polygon.length; i += 2) sourcePoints.push({ x: polygon[i], y: polygon[i + 1] });

for (const [w, h] of [[960, 640], [640, 960], [640, 640]]) {
  test(`audit polygon round trip on a ${w} × ${h} source with scaling and asymmetric padding`, () => {
    const padding = { left: 8, top: 19, right: 16, bottom: 5 };
    const width = w / 2 + 24;
    const height = h / 2 + 24;
    const points = sourcePoints.map(p => [(p.x / 2 + 8) / width, (p.y / 2 + 19) / height]);
    const prediction = { class: 'damage', confidence: 0.7, normalized: true, points,
      bbox: { left: 8 / width, top: 19 / height, width: (w / 2) / width, height: (h / 2) / height } };
    const [parsed] = parseRoboflowWorkflowResponse({ image: { width, height, padding }, predictions: [prediction] },
      { width: w, height: h });
    assert.equal(parsed.points.length, sourcePoints.length);
    const issue = buildDamageIssue(parsed, { imageWidth: w, imageHeight: h });
    sourcePoints.forEach((p, i) => {
      assert.ok(Math.abs(issue.segmentation.points[i].x * w - p.x) < 1e-8);
      assert.ok(Math.abs(issue.segmentation.points[i].y * h - p.y) < 1e-8);
    });
    assert.equal(issue.coordinates.x, 0);
    assert.equal(issue.coordinates.y, 0);
    assert.ok(Math.abs(issue.coordinates.width - 1) < 1e-12);
    assert.ok(Math.abs(issue.coordinates.height - 1) < 1e-12);
  });
}

test('an unexplained frame mismatch and malformed polygon never produce displayable outlines', () => {
  const payload = { image: { width: 100, height: 100 },
    predictions: [{ class: 'damage', confidence: 0.8, x: 40, y: 40, width: 12, height: 15, points: sourcePoints }] };
  const [mismatch] = parseRoboflowWorkflowResponse(payload, { width: 200, height: 100 });
  assert.deepEqual(mismatch.points, []);
  assert.equal(mismatch.boundingBox.width, 0);
  payload.predictions[0].points = [{ x: 0, y: 0 }, { x: 30 }, { x: 12, y: 19 }];
  assert.deepEqual(parseRoboflowWorkflowResponse(payload)[0].points, []);
});

test('inference preprocessing applies EXIF rotation and reflection to the entire vehicle photo', async () => {
  const photo = readFileSync(new URL('../../frontend/public/images/optimized/mclaren-1280.webp', import.meta.url));
  const raw = await sharp(photo).resize(320, 240, { fit: 'contain' }).png().toBuffer();
  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const buffer = await sharp(raw).withMetadata({ orientation }).png().toBuffer();
    const optimized = await optimizeImage({ buffer }, 320);
    assert.deepEqual([optimized.width, optimized.height], orientation >= 5 ? [240, 320] : [320, 240]);
    const expected = await sharp(buffer).rotate().raw().toBuffer();
    const decoded = await sharp(optimized.buffer).raw().toBuffer();
    assert.equal(expected.length, decoded.length);
    const meanError = decoded.reduce((sum, v, i) => sum + Math.abs(v - expected[i]), 0) / decoded.length;
    assert.ok(meanError < 5, `EXIF ${orientation} mean pixel error ${meanError}`);
  }
});

test('both reported scratch cases defer severity, service, priority and price through persistence', () => {
  for (const [confidence, area] of [[0.7, 4.39], [0.9, 18.24]]) {
    const w = 1000, h = 1000, y = h * area / 100;
    const issue = buildDamageIssue({ class: 'damage', confidence,
      points: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y }, { x: 0, y }] },
    { imageWidth: w, imageHeight: h, damageSubtype: 'Scratch / Scuff', component: 'Unknown Vehicle Panel' });
    assert.equal(issue.confidence, confidence);
    assert.equal(issue.affectedAreaPercent, area);
    assert.equal(issue.severity, 'unassessed');
    assert.equal(issue.urgency, 'Pending review');
    const estimate = buildEstimateFromDamages([issue]);
    assert.equal(estimate.totalEstimate, null);
    assert.equal(estimate.recommendedPackage, null);
    const saved = new AIScan({ source: 'roboflow', damages: [issue], estimate, recommendedPackage: '', urgency: issue.urgency });
    assert.equal(saved.validateSync(), undefined);
    assert.equal(saved.estimate.reviewRequired, true);
    assert.equal(saved.estimate.totalEstimate, null);
  }
  const legacy = new AIScan({ damages: [{ id: 'old', type: 'Dent', severity: 'medium', severityLabel: 'Moderate' }] });
  assert.equal(legacy.validateSync(), undefined);
});

test('panel responses accept only clear, allowlisted and uniquely attributable answers', () => {
  for (const panel of VEHICLE_PANELS) {
    const valid = { index: 2, panel, clear: true, landmark: 'visible panel seam' };
    const regions = [{ index: 2 }];
    assert.equal(readPanelSuggestions([valid], regions).get(2), panel);
    for (const row of [{ ...valid, panel: 'invented' }, { ...valid, clear: false },
      { ...valid, landmark: '' }, { ...valid, index: 0 }]) {
      assert.equal(readPanelSuggestions([row], regions).size, 0);
    }
    assert.equal(readPanelSuggestions([valid, valid], regions).size, 0);
  }
});

test('historical RF-DETR reports keep the original polygon and defer legacy area-based pricing on read', () => {
  const original = { _id: 'legacy', source: 'roboflow', damages: [{
    id: 'r1', imageIndex: 1, severity: 'high', component: 'Unknown Vehicle Panel', segmentation: { points: sourcePoints },
  }], estimate: { totalEstimate: 15000 }, recommendedPackage: 'SPF 99 Premium' };
  const current = presentStoredVisualScan(original);
  assert.deepEqual(current.damageReport.issues[0].segmentation, original.damages[0].segmentation);
  assert.equal(current.damageReport.downstream.ar[0].imageIndex, 1);
  assert.equal(current.damages[0].severity, 'unassessed');
  assert.equal(current.estimate.totalEstimate, null);
  assert.equal(original.estimate.totalEstimate, 15000);
  assert.equal(original.damages[0].severity, 'high');
});

test('a one-pixel provider polygon at the origin is never expanded to fill the photograph', () => {
  const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }];
  const [p] = parseRoboflowWorkflowResponse({ image: { width: 800, height: 600 },
    predictions: [{ class: 'damage', confidence: 0.8, x: 0.5, y: 0.5, width: 1, height: 1, points }] });
  assert.deepEqual(p.points, points);
  assert.deepEqual(p.boundingBox, { x: 0, y: 0, width: 1, height: 1 });
});

test('preprocessing fits local landscape, portrait and square photos without trimming edges', async () => {
  const photos = [
    ['transformations/before-640.webp', 640, 427],
    ['transformations/after-640.webp', 640, 960],
    ['optimized/coating-640.webp', 640, 640],
  ];
  for (const [name, w, h] of photos) {
    const photo = readFileSync(new URL('../../frontend/public/images/' + name, import.meta.url));
    const result = await optimizeImage({ buffer: photo }, 480);
    const ratio = 480 / Math.max(w, h);
    assert.deepEqual([result.width, result.height], [Math.round(w * ratio), Math.round(h * ratio)]);
    const expected = await sharp(photo).resize(result.width, result.height, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    const actual = await sharp(result.buffer).raw().toBuffer();
    const meanError = actual.reduce((sum, v, i) => sum + Math.abs(v - expected[i]), 0) / actual.length;
    assert.ok(meanError < 6, name + ' content differs from the complete resized source');
  }
});

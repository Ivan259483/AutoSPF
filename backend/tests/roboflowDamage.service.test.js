import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import sharp from 'sharp';
import {
  analyzeDamageSubtype,
  assessSubtypeLocalization,
  detectDamageWithRoboflow,
  getRoboflowDamageConfig,
  parseRoboflowWorkflowResponse,
  UNKNOWN_DAMAGE_SUBTYPE,
  UNKNOWN_VEHICLE_PANEL,
  ZERO_DETECTION_MESSAGE,
} from '../services/roboflowDamage.service.js';
import { buildDamageIssue, buildDamageReport } from '../models/damageReport.model.js';

process.env.GROQ_API_KEY = '';

const ROBOFLOW_ENV_KEYS = [
  'ROBOFLOW_API_KEY',
  'ROBOFLOW_API_URL',
  'ROBOFLOW_WORKSPACE',
  'ROBOFLOW_WORKFLOW_ID',
  'ROBOFLOW_WORKFLOW_ENDPOINT',
  'ROBOFLOW_IMAGE_INPUT',
  'ROBOFLOW_TIMEOUT_MS',
  'ROBOFLOW_MAX_RETRIES',
  'ROBOFLOW_MIN_CONFIDENCE',
  'ROBOFLOW_MAX_IMAGE_EDGE',
  'ROBOFLOW_SUBTYPE_ENABLED',
  'ROBOFLOW_SUBTYPE_API_URL',
  'ROBOFLOW_SUBTYPE_MODEL_ID',
  'ROBOFLOW_SUBTYPE_ENDPOINT',
  'ROBOFLOW_SUBTYPE_TIMEOUT_MS',
  'ROBOFLOW_SUBTYPE_MIN_CONFIDENCE',
  'ROBOFLOW_SUBTYPE_MIN_MARGIN',
];

const withRoboflowEnv = async (values, operation) => {
  const previous = Object.fromEntries(ROBOFLOW_ENV_KEYS.map((key) => [key, process.env[key]]));
  ROBOFLOW_ENV_KEYS.forEach((key) => delete process.env[key]);
  Object.entries(values).forEach(([key, value]) => {
    process.env[key] = String(value);
  });
  try {
    return await operation();
  } finally {
    ROBOFLOW_ENV_KEYS.forEach((key) => {
      if (previous[key] == null) delete process.env[key];
      else process.env[key] = previous[key];
    });
  }
};

const withAxiosPost = async (implementation, operation) => {
  const originalPost = axios.post;
  axios.post = implementation;
  try {
    return await operation();
  } finally {
    axios.post = originalPost;
  }
};

const createValidImage = () => sharp({
  create: {
    width: 80,
    height: 60,
    channels: 3,
    background: { r: 90, g: 100, b: 110 },
  },
}).jpeg().toBuffer();

const binaryWorkflowPayload = (predictions) => ({
  outputs: [{
    predictions: {
      image: { width: 80, height: 60 },
      predictions,
    },
  }],
});

const classifierPredictionsPayload = (predictions) => ({
  predictions: predictions.map(([className, confidence]) => ({
    class: className,
    confidence,
  })),
});

const credibleDamagePrediction = (overrides = {}) => ({
  detection_id: 'credible-damage',
  class: 'damage',
  confidence: 0.88,
  x: 40,
  y: 30,
  width: 30,
  height: 20,
  points: [{ x: 25, y: 20 }, { x: 55, y: 20 }, { x: 55, y: 40 }, { x: 25, y: 40 }],
  ...overrides,
});

test('uses the published RF-DETR binary Workflow defaults', async () => {
  await withRoboflowEnv({}, async () => {
    const config = getRoboflowDamageConfig();
    assert.equal(config.workspace, 'ivan-tadena');
    assert.equal(config.workflowId, 'autogloss-binary-damage-deployment-1787502823460');
    assert.equal(
      config.endpoint,
      'https://serverless.roboflow.com/infer/workflows/ivan-tadena/autogloss-binary-damage-deployment-1787502823460'
    );
    assert.equal(config.imageInputName, 'image');
    assert.equal(config.minConfidence, 0.36);
    assert.equal(config.subtype.modelId, 'damage-classifier-o1i5b/3');
    assert.equal(config.subtype.endpoint, 'https://serverless.roboflow.com/damage-classifier-o1i5b/3');
    assert.equal(config.subtype.minConfidence, 0.60);
    assert.equal(config.subtype.minMargin, 0.15);
  });
});

test('accepts car_scratch 0.7865 vs 0.0427 as Scratch / Scuff', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['scuffed_paint', 0.0427],
    ['car_scratch', 0.7865],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Scratch / Scuff');
  assert.equal(result.rawClass, 'car_scratch');
  assert.equal(result.top1Confidence, 0.7865);
  assert.equal(result.top2Class, 'scuffed_paint');
  assert.equal(result.top2Confidence, 0.0427);
  assert.equal(result.margin, 0.7438);
});

test('accepts car_dent 0.6827 vs 0.1161 as Dent', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.6827],
    ['minor_car_damage', 0.1161],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Dent');
  assert.equal(result.rawClass, 'car_dent');
  assert.equal(result.top2Class, 'minor_car_damage');
  assert.equal(result.margin, 0.5666);
});

test('car_scratch top1 0.5155 alone abstains direct-class, but the combined scratch-family score (0.7166) now accepts', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_scratch', 0.5155],
    ['deep_car_scratch', 0.2011],
  ]));
  // car_scratch alone (0.5155) is below the 0.60 direct-class gate, but both predictions are
  // scratch-family members, so the semantic-family aggregation rescues this region.
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Scratch / Scuff');
  assert.equal(result.reason, 'scratch_family_accepted');
  assert.equal(result.decisionMode, 'semantic_family');
  assert.equal(result.familyScore, 0.7166);
  assert.equal(result.top1Confidence, 0.5155);
});

test('a lone below-threshold non-scratch class still abstains with no family to rescue it', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.5155],
    ['minor_car_damage', 0.2011],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'top1_below_confidence');
  assert.equal(result.decisionMode, 'abstain');
  assert.equal(result.familyScore, 0);
});

test('abstains when the classifier top-two margin is below 0.15', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.70],
    ['car_scratch', 0.60],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'margin_below_threshold');
  assert.equal(result.margin, 0.1);
});

test('abstains for an unmapped classifier class such as video_1', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['video_1', 0.90],
    ['car_scratch', 0.05],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'unmapped_classifier_label');
  assert.equal(result.rawClass, 'video_1');
});

test('abstains for chipped_paint even at 0.90 with a wide margin', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['chipped_paint', 0.90],
    ['scuffed_paint', 0.04],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'unmapped_classifier_label');
  assert.equal(result.damageSubtype, undefined);
  // The raw score stays available as diagnostic API metadata.
  assert.equal(result.rawClass, 'chipped_paint');
  assert.equal(result.top1Confidence, 0.9);
  assert.equal(result.top2Class, 'scuffed_paint');
  assert.equal(result.top2Confidence, 0.04);
  assert.equal(result.margin, 0.86);
});

test('accepts cracked_bumper 0.7412 vs 0.0938 as Crack', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['cracked_bumper', 0.7412],
    ['car_dent', 0.0938],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Crack');
  assert.equal(result.rawClass, 'cracked_bumper');
  assert.equal(result.margin, 0.6474);
});

test('keeps every remaining approved scratch alias mapped to Scratch / Scuff', () => {
  for (const rawClass of ['car_scratch', 'deep_car_scratch', 'scuffed_paint']) {
    const result = analyzeDamageSubtype(classifierPredictionsPayload([
      [rawClass, 0.8123],
      ['car_dent', 0.0611],
    ]));
    assert.equal(result.accepted, true, `${rawClass} should stay approved`);
    assert.equal(result.damageSubtype, 'Scratch / Scuff');
  }
});

test('abstains for every junk and unapproved classifier label', () => {
  for (const rawClass of ['video_1', 'video_2', 'video_3', 'minor_car_damage', 'chipped_paint']) {
    const result = analyzeDamageSubtype(classifierPredictionsPayload([
      [rawClass, 0.94],
      ['car_scratch', 0.03],
    ]));
    assert.equal(result.accepted, false, `${rawClass} must not reach the customer`);
    assert.equal(result.reason, 'unmapped_classifier_label');
    assert.equal(result.rawClass, rawClass);
  }
});

test('accepts scratch region 1 (0.4787 + 0.1855 + 0.0604) via scratch-family aggregation', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_scratch', 0.4787],
    ['scuffed_paint', 0.1855],
    ['deep_car_scratch', 0.0604],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Scratch / Scuff');
  assert.equal(result.reason, 'scratch_family_accepted');
  assert.equal(result.decisionMode, 'semantic_family');
  assert.equal(result.familyName, 'scratch_scuff');
  assert.equal(result.familyScore, 0.7246);
  assert.equal(result.familyMargin, 0.7246);
  // Raw top1/top2 diagnostics are preserved even though the decision was family-based.
  assert.equal(result.rawClass, 'car_scratch');
  assert.equal(result.top1Confidence, 0.4787);
});

test('accepts scratch region 2 (0.4144 + 0.1361 + 0.1120) via scratch-family aggregation', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['scuffed_paint', 0.4144],
    ['car_scratch', 0.1361],
    ['deep_car_scratch', 0.1120],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Scratch / Scuff');
  assert.equal(result.reason, 'scratch_family_accepted');
  assert.equal(result.decisionMode, 'semantic_family');
  assert.equal(result.familyScore, 0.6625);
  assert.equal(result.familyMargin, 0.6625);
});

test('accepts scratch region 3 (0.4154 + 0.1252 + 0.0620) via scratch-family aggregation', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['scuffed_paint', 0.4154],
    ['car_scratch', 0.1252],
    ['deep_car_scratch', 0.0620],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Scratch / Scuff');
  assert.equal(result.reason, 'scratch_family_accepted');
  assert.equal(result.decisionMode, 'semantic_family');
  assert.equal(result.familyScore, 0.6026);
  assert.equal(result.familyMargin, 0.6026);
});

test('abstains when the scratch-family score is 0.59, just below the 0.60 gate', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_scratch', 0.30],
    ['scuffed_paint', 0.20],
    ['deep_car_scratch', 0.09],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.decisionMode, 'abstain');
  assert.equal(result.damageSubtype, undefined);
  assert.equal(result.familyName, 'scratch_scuff');
  assert.equal(result.familyScore, 0.59);
});

test('abstains when the scratch-family score clears 0.60 but the family margin is below 0.15', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.55],
    ['car_scratch', 0.35],
    ['scuffed_paint', 0.20],
    ['deep_car_scratch', 0.10],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.decisionMode, 'abstain');
  assert.equal(result.damageSubtype, undefined);
  assert.equal(result.familyScore, 0.65);
  assert.equal(result.familyMargin, 0.10);
  assert.equal(result.strongestNonFamilyClass, 'car_dent');
  assert.equal(result.strongestNonFamilyConfidence, 0.55);
});

test('excludes chipped_paint from the scratch-family sum even when it dominates the region', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['chipped_paint', 0.45],
    ['car_scratch', 0.25],
    ['deep_car_scratch', 0.10],
    ['scuffed_paint', 0.10],
  ]));
  assert.equal(result.accepted, false);
  // If chipped_paint were wrongly counted, the family score would be 0.90 and this would
  // incorrectly accept. It must stay 0.45 (car_scratch + deep_car_scratch + scuffed_paint only).
  assert.equal(result.familyScore, 0.45);
  assert.equal(result.strongestNonFamilyClass, 'chipped_paint');
  assert.equal(result.strongestNonFamilyConfidence, 0.45);
  assert.equal(result.damageSubtype, undefined);
});

test('chipped_paint remains Unknown Damage even with a high top1 score and low competing scratch signal', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['chipped_paint', 0.80],
    ['car_scratch', 0.10],
    ['scuffed_paint', 0.05],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'unmapped_classifier_label');
  assert.equal(result.decisionMode, 'abstain');
  assert.equal(result.familyScore, 0.15);
  assert.equal(result.damageSubtype, undefined);
});

test('video_* labels remain abstaining and are never pulled into the scratch family', () => {
  for (const rawClass of ['video_1', 'video_2', 'video_3']) {
    const result = analyzeDamageSubtype(classifierPredictionsPayload([
      [rawClass, 0.55],
      ['car_scratch', 0.20],
      ['scuffed_paint', 0.15],
    ]));
    assert.equal(result.accepted, false, `${rawClass} must not reach the customer`);
    assert.equal(result.decisionMode, 'abstain');
    assert.equal(result.familyScore, 0.35);
    assert.equal(result.strongestNonFamilyClass, rawClass);
  }
});

test('minor_car_damage remains abstaining and is never pulled into the scratch family', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['minor_car_damage', 0.50],
    ['car_scratch', 0.20],
    ['deep_car_scratch', 0.15],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.familyScore, 0.35);
  assert.equal(result.strongestNonFamilyClass, 'minor_car_damage');
  assert.equal(result.damageSubtype, undefined);
});

test('car_dent direct-mapping behavior is unchanged by scratch-family aggregation', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.6827],
    ['minor_car_damage', 0.1161],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Dent');
  assert.equal(result.decisionMode, 'direct_class');
  assert.equal(result.reason, 'accepted');
  assert.equal(result.familyName, null);
  assert.equal(result.familyScore, null);
});

test('cracked_bumper direct-mapping behavior is unchanged by scratch-family aggregation', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['cracked_bumper', 0.7412],
    ['car_dent', 0.0938],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.damageSubtype, 'Crack');
  assert.equal(result.decisionMode, 'direct_class');
  assert.equal(result.reason, 'accepted');
  assert.equal(result.familyName, null);
  assert.equal(result.familyScore, null);
});

test('a direct scratch-class hit still reports decisionMode direct_class, not semantic_family', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_scratch', 0.7865],
    ['scuffed_paint', 0.0427],
  ]));
  assert.equal(result.accepted, true);
  assert.equal(result.decisionMode, 'direct_class');
  assert.equal(result.reason, 'accepted');
  assert.equal(result.familyName, null);
});

test('abstains safely when the direct classifier returns only one prediction', () => {
  const result = analyzeDamageSubtype(classifierPredictionsPayload([
    ['car_dent', 0.91],
  ]));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'classifier_output_malformed');
});

test('abstains safely when the direct classifier returns no predictions', () => {
  const result = analyzeDamageSubtype({ predictions: [] });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'classifier_output_malformed');
});

test('rejects malformed direct classifier entries and requires two valid scores', () => {
  const result = analyzeDamageSubtype({
    predictions: [
      { class: 'car_dent', confidence: 0.91 },
      { class: 'car_scratch', confidence: 'not-a-score' },
    ],
  });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'classifier_output_malformed');
});

test('rejects tiny and border-clipped regions from subtype classification', () => {
  const tiny = assessSubtypeLocalization({
    class: 'damage', confidence: 0.9, boundingBox: { x: 20, y: 20, width: 8, height: 8 },
    points: [{ x: 20, y: 20 }, { x: 28, y: 20 }, { x: 28, y: 28 }, { x: 20, y: 28 }],
  }, { width: 80, height: 60 });
  const border = assessSubtypeLocalization({
    class: 'damage', confidence: 0.9, boundingBox: { x: 0, y: 10, width: 30, height: 20 },
    points: [{ x: 0, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 0, y: 30 }],
  }, { width: 80, height: 60 });
  assert.deepEqual(tiny, { credible: false, reason: 'tiny_localization' });
  assert.deepEqual(border, { credible: false, reason: 'border_clipped_localization' });
});

test('parses the published Workflow instance segmentation response and multiple predictions', () => {
  const payload = {
    outputs: [
      {
        output_image: { type: 'base64', value: 'omitted-in-production' },
        predictions: {
          image: { width: 1000, height: 500 },
          predictions: [
            {
              detection_id: 'prediction-1',
              class: 'damage',
              confidence: 0.88,
              x: 500,
              y: 250,
              width: 200,
              height: 100,
              points: [
                { x: 400, y: 200 },
                { x: 600, y: 200 },
                { x: 600, y: 300 },
                { x: 400, y: 300 },
              ],
            },
            {
              detection_id: 'prediction-2',
              class: 'damage',
              confidence: 0.64,
              x: 150,
              y: 100,
              width: 100,
              height: 80,
              points: [
                { x: 100, y: 60 },
                { x: 200, y: 60 },
                { x: 200, y: 140 },
                { x: 100, y: 140 },
              ],
            },
          ],
        },
      },
    ],
  };

  const predictions = parseRoboflowWorkflowResponse(payload);
  assert.equal(predictions.length, 2);
  assert.equal(predictions[0].class, 'damage');
  assert.deepEqual(predictions[0].boundingBox, { x: 400, y: 200, width: 200, height: 100 });
  assert.equal(predictions[0].imageWidth, 1000);
  assert.equal(predictions[0].points.length, 4);
  assert.equal(predictions[1].class, 'damage');
  assert.equal(predictions[1].confidence, 0.64);
});

test('builds normalized AutoGloss damage issue with mask, area, and report fields', () => {
  const issue = buildDamageIssue(
    {
      id: 'damage-1',
      class: 'damage',
      confidence: 0.88,
      boundingBox: { x: 400, y: 200, width: 200, height: 100 },
      points: [
        { x: 400, y: 200 },
        { x: 600, y: 200 },
        { x: 600, y: 300 },
        { x: 400, y: 300 },
      ],
    },
    {
      imageWidth: 1000,
      imageHeight: 500,
      imageIndex: 0,
      angleHint: 'front',
      damageAreaHint: 'Front Bumper',
    }
  );

  assert.equal(issue.type, 'Vehicle Damage');
  assert.equal(issue.damageClass, 'damage');
  assert.equal(issue.confidence, 0.88);
  assert.equal(issue.affectedArea, 'Front Bumper');
  assert.equal(issue.severityLabel, 'Pending review');
  assert.equal(issue.detectedArea.pixels, 20_000);
  assert.equal(issue.detectedArea.percentage, 4);
  assert.deepEqual(issue.coordinates, { x: 0.4, y: 0.4, width: 0.2, height: 0.2 });
  assert.deepEqual(issue.segmentation.points[0], { x: 0.4, y: 0.4 });

  const report = buildDamageReport({ issues: [issue], requestId: 'request-1', model: 'workflow:model' });
  assert.equal(report.status, 'damage_detected');
  assert.equal(report.issueCount, 1);
  assert.equal(report.downstream.visualization3d[0].damageId, issue.id);
  assert.equal(report.downstream.costEstimation[0].detectedArea.percentage, 4);
});

test('handles empty Workflow predictions as a valid no-damage report', () => {
  assert.deepEqual(parseRoboflowWorkflowResponse({ outputs: [{ predictions: [] }] }), []);
  const report = buildDamageReport({ issues: [], requestId: 'request-empty' });
  assert.equal(report.status, 'no_damage_detected');
  assert.equal(report.issueCount, 0);
  assert.equal(report.highestSeverity, null);
  assert.deepEqual(report.downstream.ar, []);
});

test('normalizes only confidence-qualified binary damage predictions', async () => {
  const imageBuffer = await createValidImage();
  let request;

  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
    ROBOFLOW_SUBTYPE_ENABLED: 'false',
  }, async () => withAxiosPost(async (...args) => {
    request = args;
    return {
      data: binaryWorkflowPayload([
        {
          detection_id: 'obvious-damage',
          class: 'damage',
          confidence: 0.92,
          x: 40,
          y: 30,
          width: 30,
          height: 20,
          points: [{ x: 25, y: 20 }, { x: 55, y: 20 }, { x: 55, y: 40 }, { x: 25, y: 40 }],
        },
        {
          detection_id: 'second-damage',
          class: 'damage',
          confidence: 0.61,
          x: 15,
          y: 15,
          width: 10,
          height: 10,
          points: [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }],
        },
        {
          detection_id: 'wrong-class',
          class: 'scratch',
          confidence: 0.99,
          x: 10,
          y: 10,
          width: 8,
          height: 8,
          points: [{ x: 6, y: 6 }, { x: 14, y: 6 }, { x: 14, y: 14 }, { x: 6, y: 14 }],
        },
        {
          detection_id: 'below-threshold',
          class: 'damage',
          confidence: 0.35,
          x: 10,
          y: 10,
          width: 8,
          height: 8,
          points: [{ x: 6, y: 6 }, { x: 14, y: 6 }, { x: 14, y: 14 }, { x: 6, y: 14 }],
        },
      ]),
    };
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }], {
      requestId: 'binary-test',
      angles: ['close_up'],
      damageAreas: ['Panel'],
    });

    assert.equal(result.noDamageDetected, false);
    assert.equal(result.damages.length, 2);
    assert.ok(result.damages.every((damage) => damage.damageClass === 'damage'));
    assert.match(result.summary, /2 damage regions detected by RF-DETR/);
    assert.ok(result.damages.every((damage) => damage.segmentation.points.length === 4));
  }));

  assert.equal(
    request[0],
    'https://serverless.roboflow.com/infer/workflows/ivan-tadena/autogloss-binary-damage-deployment-1787502823460'
  );
  assert.equal(request[1].api_key, undefined);
  assert.deepEqual(request[1].excluded_fields, ['output_image']);
  assert.deepEqual(Object.keys(request[1].inputs), ['image']);
  assert.match(request[1].inputs.image.value, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(request[2].headers.Authorization, 'Bearer server-only-test-key');
});

test('adds an accepted subtype without replacing RF-DETR confidence or fabricating a component', async () => {
  const imageBuffer = await createValidImage();
  const requests = [];
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async (...args) => {
    requests.push(args);
    if (String(args[0]).includes('/infer/workflows/')) {
      return { data: binaryWorkflowPayload([credibleDamagePrediction({ confidence: 0.91 })]) };
    }
    return { data: classifierPredictionsPayload([
      ['car_scratch', 0.7865],
      ['scuffed_paint', 0.0427],
    ]) };
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
    const [damage] = result.damages;
    assert.equal(damage.type, 'Vehicle Damage');
    assert.equal(damage.damageClass, 'damage');
    assert.equal(damage.damageSubtype, 'Scratch / Scuff');
    assert.equal(damage.component, UNKNOWN_VEHICLE_PANEL);
    assert.equal(damage.affectedArea, UNKNOWN_VEHICLE_PANEL);
    assert.equal(damage.confidence, 0.91);
    assert.equal(damage.subtypeAnalysis.top1Confidence, 0.7865);
    assert.equal(damage.subtypeAnalysis.accepted, true);
    assert.equal(damage.affectedAreaPercent, damage.detectedArea.percentage);
  }));

  assert.equal(requests.length, 2);
  assert.equal(requests[1][0], 'https://serverless.roboflow.com/damage-classifier-o1i5b/3');
  assert.equal(requests[1][2].params.api_key, 'server-only-test-key');
  assert.equal(requests[1][2].params.confidence, 0);
  assert.match(requests[1][1], /^[A-Za-z0-9+/]+=*$/);
});

test('accepts a scratch-family aggregation end to end without disturbing RF-DETR localization', async () => {
  const imageBuffer = await createValidImage();
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async (url) => {
    if (String(url).includes('/infer/workflows/')) {
      return { data: binaryWorkflowPayload([credibleDamagePrediction({ confidence: 0.91 })]) };
    }
    return { data: classifierPredictionsPayload([
      ['car_scratch', 0.4787],
      ['scuffed_paint', 0.1855],
      ['deep_car_scratch', 0.0604],
    ]) };
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
    const [damage] = result.damages;

    assert.equal(damage.damageSubtype, 'Scratch / Scuff');
    assert.equal(damage.component, UNKNOWN_VEHICLE_PANEL);
    assert.equal(damage.subtypeAnalysis.accepted, true);
    assert.equal(damage.subtypeAnalysis.reason, 'scratch_family_accepted');
    assert.equal(damage.subtypeAnalysis.decisionMode, 'semantic_family');
    assert.equal(damage.subtypeAnalysis.familyName, 'scratch_scuff');
    assert.equal(damage.subtypeAnalysis.familyScore, 0.7246);

    // RF-DETR localization and confidence must be untouched by the subtype decision.
    assert.equal(damage.damageClass, 'damage');
    assert.equal(damage.confidence, 0.91);
    assert.equal(damage.coordinates.x, 0.3125);
    assert.equal(damage.segmentation.points.length, 4);
  }));
});

test('abstains on chipped_paint end to end while preserving RF-DETR localization', async () => {
  const imageBuffer = await createValidImage();
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async (url) => {
    if (String(url).includes('/infer/workflows/')) {
      return { data: binaryWorkflowPayload([credibleDamagePrediction({ confidence: 0.91 })]) };
    }
    return { data: classifierPredictionsPayload([
      ['chipped_paint', 0.9012],
      ['scuffed_paint', 0.0431],
    ]) };
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
    assert.equal(result.noDamageDetected, false);
    assert.equal(result.damages.length, 1);
    const [damage] = result.damages;

    assert.equal(damage.damageSubtype, UNKNOWN_DAMAGE_SUBTYPE);
    assert.equal(damage.component, UNKNOWN_VEHICLE_PANEL);
    assert.equal(damage.subtypeAnalysis.accepted, false);
    assert.equal(damage.subtypeAnalysis.reason, 'unmapped_classifier_label');
    assert.equal(damage.subtypeAnalysis.rawClass, 'chipped_paint');
    assert.equal(damage.subtypeAnalysis.top1Confidence, 0.9012);

    // RF-DETR localization must survive the subtype abstention untouched.
    assert.equal(damage.damageClass, 'damage');
    assert.equal(damage.confidence, 0.91);
    assert.equal(damage.coordinates.x, 0.3125);
    assert.equal(damage.coordinates.width, 0.375);
    assert.ok(Math.abs(damage.coordinates.y - 1 / 3) < 1e-6);
    assert.ok(Math.abs(damage.coordinates.height - 1 / 3) < 1e-6);
    assert.equal(damage.segmentation.points.length, 4);
    assert.deepEqual(damage.segmentation.points[0], { x: 0.3125, y: 1 / 3 });
    assert.equal(damage.detectedArea.imageWidth, 80);
    assert.equal(damage.detectedArea.imageHeight, 60);
    assert.ok(damage.detectedArea.pixels > 0);
  }));
});

test('does not fabricate or request a subtype when RF-DETR returns no localization', async () => {
  const imageBuffer = await createValidImage();
  let requests = 0;
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async () => {
    requests += 1;
    return { data: binaryWorkflowPayload([]) };
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
    assert.deepEqual(result.damages, []);
  }));
  assert.equal(requests, 1);
});

test('degrades a subtype classifier failure to Unknown Damage while preserving localization', async () => {
  const imageBuffer = await createValidImage();
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async (url) => {
    if (String(url).includes('/infer/workflows/')) {
      return { data: binaryWorkflowPayload([credibleDamagePrediction()]) };
    }
    throw new Error('optional classifier unavailable');
  }, async () => {
    const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
    assert.equal(result.noDamageDetected, false);
    assert.equal(result.damages.length, 1);
    assert.equal(result.damages[0].damageSubtype, UNKNOWN_DAMAGE_SUBTYPE);
    assert.equal(result.damages[0].component, UNKNOWN_VEHICLE_PANEL);
    assert.equal(result.damages[0].subtypeAnalysis.reason, 'classifier_request_failed');
  }));
});

test('returns the cautious message for a valid zero-prediction response', async () => {
  const imageBuffer = await createValidImage();
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(
    async () => ({ data: binaryWorkflowPayload([]) }),
    async () => {
      const result = await detectDamageWithRoboflow([{ buffer: imageBuffer }]);
      assert.equal(result.noDamageDetected, true);
      assert.equal(result.summary, ZERO_DETECTION_MESSAGE);
      assert.deepEqual(result.damages, []);
    }
  ));
});

test('rejects a malformed image before calling Roboflow', async () => {
  let requested = false;
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async () => {
    requested = true;
    return { data: binaryWorkflowPayload([]) };
  }, async () => {
    await assert.rejects(
      detectDamageWithRoboflow([{ buffer: Buffer.from('not-an-image') }]),
      (error) => error.code === 'INVALID_IMAGE' && error.status === 400
    );
  }));
  assert.equal(requested, false);
});

test('maps a Roboflow API failure to the stable upstream error', async () => {
  const imageBuffer = await createValidImage();
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '0',
  }, async () => withAxiosPost(async () => {
    const error = new Error('upstream unavailable');
    error.response = { status: 500 };
    throw error;
  }, async () => {
    await assert.rejects(
      detectDamageWithRoboflow([{ buffer: imageBuffer }]),
      (error) => error.code === 'ROBOFLOW_REQUEST_FAILED' && error.status === 502
    );
  }));
});

test('maps a Roboflow timeout to the stable timeout error', async () => {
  const imageBuffer = await createValidImage();
  let attempts = 0;
  await withRoboflowEnv({
    ROBOFLOW_API_KEY: 'server-only-test-key',
    ROBOFLOW_MAX_RETRIES: '1',
  }, async () => withAxiosPost(async () => {
    attempts += 1;
    const error = new Error('timeout');
    error.code = 'ECONNABORTED';
    throw error;
  }, async () => {
    await assert.rejects(
      detectDamageWithRoboflow([{ buffer: imageBuffer }]),
      (error) => error.code === 'ROBOFLOW_TIMEOUT' && error.status === 504
    );
  }));
  assert.equal(attempts, 2);
});

test('keeps Roboflow credentials and subtype endpoint out of mobile source and production export', () => {
  const backendTestsDir = path.dirname(fileURLToPath(import.meta.url));
  const mobileRoot = path.resolve(backendTestsDir, '../../mobile');
  const excludedDirectories = new Set(['node_modules', '.expo', '.git']);
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && excludedDirectories.has(entry.name)) continue;
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else files.push(entryPath);
    }
  };
  visit(mobileRoot);
  const forbidden = ['ROBOFLOW_API_KEY', 'damage-classifier-o1i5b/3', 'classify.roboflow.com'];
  for (const file of files) {
    const contents = fs.readFileSync(file);
    if (contents.includes(0)) continue;
    const text = contents.toString('utf8');
    forbidden.forEach((value) => assert.equal(text.includes(value), false, `${value} leaked into ${file}`));
  }
});

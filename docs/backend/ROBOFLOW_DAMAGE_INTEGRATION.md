# Roboflow RF-DETR Damage Localization and Subtype Enrichment

AutoGloss uses its existing Expo/React Native mobile app, React/Vite web client, and Express/MongoDB backend. The DETECT stage now calls `POST /api/ai/scan`; neither client communicates with Roboflow directly.

## Request flow

1. The Expo scan flow accepts one to five guided or unspecified photos and sends them to the existing backend proxy. The web/Capacitor client additionally compresses selected images to a maximum 1600 px edge and approximately 900 KB.
2. Express accepts `multipart/form-data` in the `images` field (1–5 images, 10 MB maximum each), verifies that Sharp can decode the image, rotates it from EXIF orientation, and JPEG-compresses it again as a server-side safety boundary.
3. The backend sends base64 image data to the production Roboflow RF-DETR Workflow endpoint with the server-only API key. RF-DETR detects and localizes generic vehicle damage and supplies the polygon plus localization confidence; it does not predict the customer-facing subtype or vehicle component.
4. The backend preserves the RF-DETR polygon, calculates segmentation-mask area divided by image area, and rejects malformed, tiny, or border-clipped regions from subtype enrichment.
5. For each credible region, the backend crops that region and optionally calls the direct `damage-classifier-o1i5b/3` endpoint with `confidence=0` so Roboflow returns its complete standard `predictions` score list. The backend normalizes and sorts those scores, then accepts only an approved mapping when top-1 confidence is at least `0.60` and the top-1/top-2 margin is at least `0.15`. The existing scratch/scuff family can also qualify under the audited combined-score and margin gates.
6. The result is converted to an AutoGloss Damage Report, passed to the existing estimator, and persisted in `AIScan` for the 3D and AR endpoints. AutoGloss/backend owns abstention and fusion, affected-image-area calculation, and the separate severity, recommendation, and cost logic.

The response also includes `integration.recommendation`, `integration.costEstimation`, `integration.visualization3d`, and `integration.ar`. These are stable handoff objects for future ChatGPT, Meshy, Google AR Viewer, and analytics adapters.

## Required backend environment

```dotenv
ROBOFLOW_API_KEY=replace_with_private_server_key
ROBOFLOW_WORKSPACE=ivan-tadena
ROBOFLOW_WORKFLOW_ID=autogloss-binary-damage-deployment-1787502823460
ROBOFLOW_IMAGE_INPUT=image
ROBOFLOW_SUBTYPE_MODEL_ID=damage-classifier-o1i5b/3
```

Optional settings:

```dotenv
ROBOFLOW_API_URL=https://serverless.roboflow.com
ROBOFLOW_TIMEOUT_MS=20000
ROBOFLOW_MAX_RETRIES=1
ROBOFLOW_MIN_CONFIDENCE=0.36
ROBOFLOW_MAX_IMAGE_EDGE=1600
ROBOFLOW_SUBTYPE_ENABLED=true
ROBOFLOW_SUBTYPE_API_URL=https://serverless.roboflow.com
ROBOFLOW_SUBTYPE_TIMEOUT_MS=10000
```

Do not add any Roboflow variable to `frontend/.env`, and do not prefix it with `VITE_`, `NEXT_PUBLIC_`, or `EXPO_PUBLIC_`.

The subtype acceptance thresholds are approval gates fixed in backend code, not environment tuning values. If subtype enrichment is disabled, unavailable, malformed, below either gate, or unmapped, the API keeps the usable RF-DETR localization and returns `damageSubtype: "Unknown Damage"`. Panel identification is independent of subtype acceptance. Groq Vision receives one full oriented image with numbered region boxes for each eligible photo. A specific panel requires a uniquely matched region index, an allowed component name, a clear decision and a visible landmark. An unavailable provider or ambiguous answer leaves the panel unconfirmed.

Approved customer-facing mappings:

- `car_scratch`, `deep_car_scratch`, `scuffed_paint` → `Scratch / Scuff`
- `car_dent` → `Dent`
- `cracked_bumper` → `Crack`

`chipped_paint` is temporarily withdrawn from the approved mappings and abstains as `Unknown Damage` with reason `unmapped_classifier_label`. The 2026-09-12 subtype calibration audit found the classifier returns `chipped_paint` for regions a human labelled Scratch / Scuff, including high-confidence, high-margin cases that neither acceptance gate can filter. The raw label is still reported in `subtypeAnalysis.rawClass` as diagnostic metadata. No replacement `Paint Damage` class is mapped in the meantime.

All other raw labels abstain as `Unknown Damage`. Raw classifier labels are diagnostic API metadata only and are never rendered in the customer UI. `confidence` remains RF-DETR localization confidence; `subtypeAnalysis.top1Confidence` is classifier confidence. Neither confidence value is severity. `affectedAreaPercent` and `detectedArea.percentage` describe coverage in the photo. The `detectedArea.basis` field identifies polygon area, bounding-box area or unavailable geometry.

Existing optional dependencies remain unchanged:

- MongoDB persists reports and provides a `scanId` to the 3D/AR stages.
- Cloudinary archives the uploaded scan image for Meshy.
- Meshy consumes the stored `scanId` through the existing `/api/ai/generate-3d-from-scan` flow.

## Multi-view guided inspection

`POST /api/ai/scan/batch` analyzes the guided vehicle views as a single inspection.
`POST /api/ai/scan` remains available to the web client.

Each guided image stays an independent inference input through the same pipeline: optimization,
RF-DETR Workflow, region parsing, localization quality gate, optional subtype classifier,
abstention, affected image area, and severity. Images are never stitched and never sent as one
detector input. Views are analyzed at most two at a time, and the per-region subtype classifier
calls within a view are bounded the same way.

Named capture slots use `front`, `rear`, `left`, `right` and `close_up`. Generic captures and additional gallery picks use `unspecified_1` through `unspecified_5` so each has a distinct source identity. These labels record capture context. The pipeline makes no vehicle-orientation prediction.

```bash
curl -X POST http://localhost:3000/api/ai/scan/batch \
  -H "Authorization: Bearer <optional-autogloss-jwt>" \
  -F "images=@/absolute/path/front.jpg" \
  -F "images=@/absolute/path/rear.jpg" \
  -F 'viewIds=["front","rear"]'
```

Validation returns 400 with a stable code for `IMAGE_REQUIRED`, `VIEW_IDS_REQUIRED`,
`VIEW_COUNT_MISMATCH`, `UNKNOWN_VIEW_ID`, and `DUPLICATE_VIEW_ID`. File count, size, and MIME
type are enforced by the same upload boundary as `/api/ai/scan`.

The response `data` is a superset of the single-scan payload, adding `inspectionId`,
`inspectionMode`, `inspectionSummary`, `views`, and `crossViewDeduplication`. Each damage gains
`sourceView` and keeps every existing field. The counts object is named `inspectionSummary`
rather than `summary` because `data.summary` is already the human-readable string every client
renders.

One failed view does not fail the inspection: that view returns `success: false`, a stable
`errorCode`, and the customer-safe message `This view could not be analyzed. Please retake or
upload it again.` A failed view is never counted as clean, and the aggregate summary appends
`Some views could not be analyzed and were not confirmed clean.` If every view fails, the
endpoint returns the same upstream status and code as a failed single scan.

`inspectionSummary.totalDetectedRegions` is a region count across views, not a unique-damage
count. No cross-view deduplication is performed: the application holds no deterministic
evidence that a region in one image is the same physical damage as a region in another, and
`crossViewDeduplication.applied` is always `false`. The estimator defers service selection and price pending inspection. The customer can still carry the findings and any customer-reported panel into booking.

3D reconstruction uses the separately selected full-vehicle photo. AI Repair Preview uses the selected inspection image and validates its index, view and region ID.

## API request

```bash
curl -X POST http://localhost:3000/api/ai/scan \
  -H "Authorization: Bearer <optional-autogloss-jwt>" \
  -F "images=@/absolute/path/to/vehicle.jpg" \
  -F 'angles=["rear"]' \
  -F 'damageAreas=["Rear Bumper"]'
```

The endpoint returns HTTP 200 for both damage and valid zero-prediction results. Check `data.noDamageDetected` and `data.damageReport.status`. Invalid images return 400/415, upstream failures return 502/503, and timeouts return 504 with a stable `code` field.

## Testing procedure

1. Copy the Roboflow variables into `backend/.env` and start MongoDB.
2. Run `npm run dev --prefix backend` and `npm start --prefix mobile` (or `npm run dev --prefix frontend` for the web flow).
3. Open the native customer scan route or `/ar-estimator` in the browser.
4. Test a clear JPG/PNG/WebP vehicle image. Confirm the report shows the accepted or unconfirmed subtype, suggested or unconfirmed panel, detection confidence, image coverage, outline and technician-review status.
5. Test a clean vehicle image. Confirm the scan completes with the cautious zero-prediction message rather than claiming the vehicle has no damage.
6. Test a text file renamed to `.jpg`; expect `INVALID_IMAGE` without a Roboflow request.
7. Test a photo above the server size limit. Mobile retains the local original and submits a resized copy when its picker reports oversized dimensions or bytes. Direct uploads over 10 MB still return a size error.
8. Temporarily set `ROBOFLOW_TIMEOUT_MS=3000` and use a slow connection; confirm a retryable timeout message and HTTP 504.
9. Temporarily use an invalid key; confirm `ROBOFLOW_AUTH_FAILED` and that neither the response nor browser bundle contains the key.
10. For a persisted scan, call `GET /api/ai/scan/:scanId` and `/api/ai/webar-session/:scanId`; confirm normalized mask and area data are available to downstream modules.
11. Disable subtype enrichment or simulate a subtype request failure; confirm the RF-DETR region remains usable with `Unknown Damage`. Panel enrichment may independently succeed.

Automated parser/model tests run with:

```bash
node --test backend/tests/diagnosisAssessment.test.js backend/tests/roboflowDamage.service.test.js
node --test backend/tests/multiViewInspection.test.js
node --test backend/tests/multiViewInspectionHttp.test.js
node --test backend/tests/concurrencyUtils.test.js
npm run test:multi-view-inspection --prefix mobile
npm run test:guided-views --prefix mobile
npm run typecheck --prefix mobile
npm run build --prefix frontend
```

The published localization Workflow is `autogloss-binary-damage-deployment-1787502823460`. It wraps `ivan-tadena/autogloss-vehicle-damage-2-rfdetr-seg-small-t1`, binds confidence to `0.36`, and returns `predictions` plus an optional rendered `output_image`. The backend excludes `output_image` and retains polygon points for the existing mobile overlay. The optional subtype classifier is a second stage only; RF-DETR does not directly predict component, subtype, severity, recommendation, or repair cost.


## Stabilization verification, 8 December 2026

### Root causes and corrected behavior

| Area | Previous behavior | Implemented behavior |
| --- | --- | --- |
| Diagnosis photo | A 440-point minimum card height and `cover` cut off landscape edges. A square SVG stretched across the card used a different transform. | The decoded photo sets the card aspect ratio. The SVG uses the inference image dimensions in the same fitted rectangle. Fullscreen pan and pinch transform the pair together. Controls sit outside the photo. |
| Region coordinates | The parser could retain a provider-sized box while cropping the optimized image. Top-left offsets in normalized boxes were also mishandled. Missing image URLs could select image zero. | The backend converts boxes and polygons into oriented input pixels before cropping or normalization. It reverses declared padding and proportional resizing. An unexplained aspect change suppresses the outline. Results bind to the selected image index, including after scan hydration. |
| Panel | RF-DETR returns the binary damage class. Every return path in subtype enrichment assigned the unknown-panel constant. The legacy Groq model returned HTTP 404 during verification. | The configured Groq account exposes `qwen/qwen3.8-27b` for image input. The backend labels eligible regions on a separate copy of the source and makes at most one panel request per image. A customer can identify a panel or choose Unsure for the booking notes. |
| Capture view | Generic gallery and camera actions used the first empty slot, starting with Front. Additional photos inherited successive angles. The compatibility adapter attached the first view to every region. | Explicit slot selection preserves the chosen angle. Generic photos stay unspecified, and compatibility responses group regions by source index. |
| Severity and urgency | Coverage of 2% triggered Moderate and 8% triggered Severe, even for a close-up scratch. Severe triggered Immediate urgency. | The detector supplies localization confidence and the subtype classifier supplies appearance evidence. The pipeline has no validated depth, physical scale or safety grade, so severity and urgency remain pending. The subtype guides the technician's inspection. |
| Catalog and quotation | The estimator selected a coating tier from severity, applied a price fraction and panel uplift, and computed a midpoint. Mobile also displayed detection confidence as estimate accuracy. | The published SPF catalog describes coating packages with vehicle-specific prices. No validated rule in the repository prices bodywork from a mask. Visual scans therefore return a pending quote, null monetary values and no package. Booking carries the notes to service selection. Legacy RF-DETR records follow the same review rule on read, without a database migration. |
| Canvas warnings | Optional Canvas imports affected the separate legacy Groq resizing path and the inpainting preview mask. RF-DETR already used Sharp and returned its own polygons. | Those two utilities now use the installed Sharp dependency. The legacy preview keeps its existing blending footprint. The customer diagnosis shows only detector geometry. |

The two reported scratch cases retain their inputs of 70% confidence with 4.39% image coverage and 90% with 18.24%. Both now produce pending visual severity and priority, a technician inspection recommendation and a pending quote. The previous SPF 89 and SPF 99 assignments are suppressed. The customer's panel selection lives in the current scan session and accompanies booking notes. It does not overwrite the AI observation or constitute technician approval.

### Live regression evidence

Six unannotated originals came from the repository's frozen scratch pilot. A seventh input was the local landscape McLaren vehicle photo used as a visually clean control. Each passed through the configured RF-DETR workflow once. The table compares the union of returned polygons with the union of saved audit polygons on the 640-pixel audit grid. Coverage is the fraction of annotated pixels covered by returned polygons. These are per-photo observations on a selected pilot sample.

| Pilot rank / input | Returned regions | Accepted subtypes | Annotated pixels covered |
| --- | ---: | --- | ---: |
| 1, multi-region scratch | 1 | Unconfirmed | 0% |
| 3, scratched door near rear wheel | 2 | One Scratch / Scuff, one unconfirmed | 57.6% |
| 17, front bumper scratches | 3 | One Scratch / Scuff, two unconfirmed | 80.0% |
| 28, rear wheel-arch area | 1 | Unconfirmed | 0% |
| 19, paint damage and scratches | 3 | Unconfirmed | 10.1% |
| 34, dent | 2 | Unconfirmed | 98.1% |
| Landscape control | 0 | No confident detection | No annotated damage reference |

The updated Groq provider was checked using saved detections, avoiding another RF-DETR run. It identified the front bumper for all three regions on rank 17, abstained on rank 3, and abstained on rank 28 after a transient rate limit. Detection and subtype data remained usable through the provider failure. Panel support beyond these cases has contract coverage only. The hosted account's billing ledger was not inspected. [Groq vision documentation](https://console.groq.com/docs/vision)

The zero-overlap cases occurred in image coordinates before mobile rendering. Rank 34 also illustrates why localization and classification need separate evaluation. A polygon can cover an annotated dent while the subtype remains unconfirmed. The original two capstone test photos and their raw responses were not attached, so this audit cannot attribute their individual misses to the detector or the viewer.

### Automated checks and device limits

| Executed suite | Passed | Failed |
| --- | ---: | ---: |
| Targeted backend diagnosis, HTTP, Meshy, AR and booking suites | 127 | 0 |
| Mobile Node regression suite | 196 | 0 |
| Mobile Jest component, navigation and booking suites | 45 | 0 |
| Web booking intent, funnel and journey suites | 21 | 0 |

- Backend coverage includes the workflow parser, real local portrait/landscape/square photo preprocessing, all eight EXIF orientations, archived polygon round trips, padding and unrecognized frames, low confidence, multiple regions, paint abstention, review pricing, historical records, Meshy contracts, AR sessions and booking transactions.
- Mobile coverage includes three viewer aspect ratios, fullscreen pinch and pan on a shared layer, overlay suppression, source selection, same-scan hydration, optional 3D preparation, repair preview, estimate review and a customer panel note reaching the booking route with no preselected package.
- The targeted mobile lint run reported zero errors and one existing unused-variable warning. Mobile TypeScript, both Expo production bundle exports and the Vite production build passed. Both native bundles were checked for the configured vision, detection, Meshy and Cloudinary server credentials and had zero matches. Web TypeScript returned the same 61 diagnostics in the baseline and changed tree.
- Physical iOS and Android touch behavior, gallery EXIF/HEIC decoding, real camera permissions, native AR launch and live Meshy rendering still need device verification. The build host had no available native simulator. No paid 3D or repair-preview generation was started.
- RF-DETR retraining is unnecessary for the corrected rendering, panel integration, view provenance and pricing behavior. The small live sample establishes remaining localization and subtype errors. A held-out, technician-labelled set with separate mask overlap and subtype measures is needed before deciding on retraining.

### Modified files

**backend**

- `backend/.env.example`
- `backend/constants/guidedViews.js`
- `backend/controllers/ai.controller.js`
- `backend/controllers/damageDetection.controller.js`
- `backend/models/aiScan.model.js`
- `backend/models/damageReport.model.js`
- `backend/services/estimator.service.js`
- `backend/services/roboflowDamage.service.js`
- `backend/tests/diagnosisAssessment.test.js`
- `backend/tests/multiViewInspection.test.js`
- `backend/tests/multiViewInspectionHttp.test.js`
- `backend/tests/roboflowDamage.service.test.js`
- `backend/utils/repairVisualization.utils.js`
- `backend/utils/roboflowVision.utils.js`

**mobile**

- `mobile/src/app/(customer)/scan/confirm.tsx`
- `mobile/src/app/(customer)/scan/estimate.tsx`
- `mobile/src/app/(customer)/scan/index.tsx`
- `mobile/src/app/(customer)/scan/results.tsx`
- `mobile/src/features/ai-scan/components/DiagnosisPhoto.tsx`
- `mobile/src/features/ai-scan/components/PremiumScanner.tsx`
- `mobile/src/features/ai-scan/guidedViews.ts`
- `mobile/src/features/ai-scan/repairVisualization.ts`
- `mobile/src/features/ai-scan/scanStore.ts`
- `mobile/src/services/api/aiService.ts`
- `mobile/tests/diagnosisBooking.test.jsx`
- `mobile/tests/diagnosisPhoto.test.jsx`
- `mobile/tests/guidedViews.test.mjs`
- `mobile/tests/multiViewInspection.test.mjs`

**frontend**

- `frontend/src/app/(routes)/scan/results/[scanId]/page.page.tsx`
- `frontend/src/components/technician/qc/QCDashboardPanel.tsx`
- `frontend/src/lib/damage-detection-api.ts`
- `frontend/src/pages/AIEstimatorPage.tsx`

**docs**

- `docs/backend/ROBOFLOW_DAMAGE_INTEGRATION.md`

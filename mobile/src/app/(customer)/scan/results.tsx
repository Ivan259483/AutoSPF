import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { DiagnosisPhoto } from '@/features/ai-scan/components/DiagnosisPhoto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AiPill,
  BottomActionBar,
  ConfidenceMeter,
  GlassPanel,
  PipelineStepper,
  RepairIntelligenceCard,
  ScannerBackground,
  ScannerHeader,
  SeverityBadge,
  scannerColors,
  severityMeta,
} from '@/features/ai-scan/components/PremiumScanner';
import { aiScanStore, useAiScanStore } from '@/features/ai-scan/scanStore';
import {
  getAiScanResultPresentation,
  ZERO_DETECTION_MESSAGE,
} from '@/features/ai-scan/scanResultState';
import { VEHICLE_PANELS, type AiScanDamage } from '@/services/api/aiService';
import {
  getDamagesForView,
  getMultiViewSummaryCopy,
  VIEW_ANALYSIS_FAILED_MESSAGE,
  VIEW_ZERO_DETECTION_MESSAGE,
  type MultiViewViewResult,
} from '@/features/ai-scan/multiViewInspection';
import {
  getAiResultDestination,
  AI_SCAN_ROUTES,
  THREE_D_OPTIONAL_HELPER,
} from '@/features/ai-scan/threeDPreparation';
import { getGuidedViewLabel } from '@/features/ai-scan/guidedViews';
import { buildRepairSourceOptions } from '@/features/ai-scan/repairVisualization';

const severityRank = { high: 3, medium: 2, low: 1, unassessed: 0 } as const;

const regionKey = (region: AiScanDamage) => `${region.imageIndex}:${region.id}`;

function AssessmentField({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <View style={styles.assessmentField}>
      <Text style={styles.assessmentLabel}>{label}</Text>
      <Text style={[styles.assessmentValue, accent ? { color: accent } : null]}>{value}</Text>
    </View>
  );
}

export default function ResultsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scan = useAiScanStore((state) => state.scan);
  const scanError = useAiScanStore((state) => state.scanError);
  const capturedImages = useAiScanStore((state) => state.capturedImages);
  const workflow = useAiScanStore((state) => state.workflow);
  const inspection = useAiScanStore((state) => state.inspection);
  const [choosingPanel, setChoosingPanel] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [activeDamageId, setActiveDamageId] = useState<string | null>(
    scan?.damages[0] ? regionKey(scan.damages[0]) : null
  );
  // null means "All views". Selecting a view filters the report to that source
  // image only; overlays are never drawn across images.
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  const presentation = useMemo(
    () => scan ? getAiScanResultPresentation(scan) : null,
    [scan]
  );
  const noDamageDetected = presentation?.noDamageDetected ?? false;
  const inspectionCopy = useMemo(
    () => inspection ? getMultiViewSummaryCopy(inspection) : null,
    [inspection]
  );
  const activeView: MultiViewViewResult | null = useMemo(
    () => inspection?.views.find((view) => view.viewId === activeViewId) ?? null,
    [inspection, activeViewId]
  );
  const allDamages = useMemo(
    () => noDamageDetected ? [] : scan?.damages ?? [],
    [noDamageDetected, scan?.damages]
  );
  const damages = useMemo(
    () => getDamagesForView(allDamages, activeView),
    [allDamages, activeView]
  );
  const rankedDamages = useMemo(
    () =>
      [...damages].sort(
        (left, right) =>
          severityRank[right.severity] - severityRank[left.severity]
          || right.confidence - left.confidence
          || right.detectedArea.percentage - left.detectedArea.percentage
      ),
    [damages]
  );
  const activeDamage = rankedDamages.find((damage) => regionKey(damage) === activeDamageId)
    ?? rankedDamages[0];
  const overallSeverity = rankedDamages[0]?.severity ?? null;
  // When a view with no damage is selected, still show that view's own photo.
  const activeImageIndex = activeDamage?.imageIndex ?? activeView?.index ?? 0;
  const captured = capturedImages[activeImageIndex];
  const heroImage = captured?.uri || scan?.imageUrls[activeImageIndex];
  const displayImageCount = Math.max(scan?.imageUrls.length ?? 0, capturedImages.length);
  const avgConfidence = rankedDamages.length
    ? rankedDamages.reduce((sum, damage) => sum + damage.confidence, 0) / rankedDamages.length
    : 0;
  const reviewRequired = scan?.estimate.reviewRequired;
  const severeCount = rankedDamages.filter((damage) => damage.severity === 'high').length;
  const detectedRegionCount = rankedDamages.length;
  const repairPreviewAvailable = useMemo(
    () => Boolean(
      scan?.scanId
      && !noDamageDetected
      && buildRepairSourceOptions(scan, capturedImages.map((image) => image.uri)).length > 0
    ),
    [capturedImages, noDamageDetected, scan]
  );

  const visibleDamageIds = useMemo(
    () => new Set(rankedDamages.map((damage) => damage.id)),
    [rankedDamages]
  );
  const repairLines = [...(noDamageDetected ? [] : scan?.estimate.lineItems ?? [])]
    .filter((line) => !activeView || visibleDamageIds.has(line.damageId))
    .sort((a, b) => severityRank[b.severity] - severityRank[a.severity] || b.confidence - a.confidence);

  if (!scan) {
    return (
      <ScannerBackground style={{ paddingTop: insets.top }}>
        <StatusBar barStyle="light-content" />
        <ScannerHeader
          title="Damage Report"
          eyebrow="AI Diagnostic"
          onBack={() => router.replace('/(customer)/scan' as never)}
        />
        <View style={styles.empty}>
          <Ionicons
            name={scanError ? 'alert-circle-outline' : 'scan-outline'}
            size={56}
            color={scanError ? scannerColors.red : scannerColors.textMuted}
          />
          <Text style={styles.emptyTitle}>{scanError ? 'Scan needs attention' : 'No report yet'}</Text>
          <Text style={styles.emptyText}>
            {scanError || 'Start an AI vehicle inspection to generate a damage report.'}
          </Text>
        </View>
        <BottomActionBar
          primaryLabel="Start New Scan"
          primaryIcon="scan"
          onPrimaryPress={() => router.replace('/(customer)/scan' as never)}
        />
      </ScannerBackground>
    );
  }

  return (
    <ScannerBackground style={{ paddingTop: insets.top }}>
      <StatusBar barStyle="light-content" />
      <ScannerHeader
        eyebrow="Damage Analysis Report"
        title="AI Diagnosis"
        onBack={() => router.replace('/(customer)/scan' as never)}
        right={<Ionicons name="analytics-outline" size={20} color={scannerColors.orange} />}
      />
      <PipelineStepper currentIndex={1} stepStates={workflow.stepStates} />

      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scroll, { paddingBottom: 24 }]}
      >
        <Animated.View entering={FadeInDown.duration(420)}>
          <GlassPanel style={styles.heroCard} contentStyle={styles.heroInner} intense>
            <View style={styles.heroTop}>
              <AiPill
                label={noDamageDetected ? 'No confident detection' : showOverlay ? 'AI segmentation' : 'Original scan'}
                icon={noDamageDetected ? 'alert-circle-outline' : showOverlay ? 'layers-outline' : 'image-outline'}
              />
              {overallSeverity ? <SeverityBadge severity={overallSeverity} /> : null}
            </View>
            {heroImage ? <DiagnosisPhoto key={heroImage} uri={heroImage} damage={showOverlay ? activeDamage : undefined}
              initialSize={captured?.width && captured.height ? { width: captured.width, height: captured.height } : undefined} />
              : <Text style={styles.inspectionNote}>Source photo unavailable for this view.</Text>}
            {!activeDamage ? (
              <View style={styles.overlayControlWrap}>
                <Ionicons name="layers-outline" size={18} color={scannerColors.textMuted} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.overlayControlTitle}>No AI damage overlay</Text>
                  <Text style={styles.overlayControlSub} numberOfLines={1}>
                    No region is available for this photo.
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.overlayControlWrap}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.overlayControlTitle}>AI damage overlay</Text>
                  <Text style={styles.overlayControlSub} numberOfLines={1}>
                    {showOverlay && activeDamage
                      ? `Selected #${rankedDamages.findIndex((item) => item === activeDamage) + 1} · ${activeDamage.damageSubtype}`
                      : 'Off · viewing the clean source image'}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="AI damage overlay"
                  accessibilityState={{ checked: showOverlay }}
                  hitSlop={8}
                  onPress={() => {

                    setShowOverlay((visible) => !visible);
                  }}
                  style={[styles.overlaySwitch, showOverlay && styles.overlaySwitchOn]}
                >
                  <View style={[styles.overlaySwitchKnob, showOverlay && styles.overlaySwitchKnobOn]} />
                </Pressable>
              </View>
            )}
          </GlassPanel>
        </Animated.View>

        {inspection && inspectionCopy ? (
          <Animated.View entering={FadeInDown.duration(380).delay(60)}>
            <GlassPanel style={styles.inspectionCard}>
              <View style={styles.inspectionHead}>
                <Ionicons name="albums-outline" size={20} color={scannerColors.orange} />
                <Text style={styles.inspectionTitle}>{inspectionCopy.title}</Text>
              </View>
              <Text style={styles.inspectionLine}>{inspectionCopy.viewsLine}</Text>
              <Text style={styles.inspectionLine}>{inspectionCopy.damageViewsLine}</Text>
              <Text style={styles.inspectionLine}>{inspectionCopy.regionsLine}</Text>
              <Text style={styles.inspectionNote}>{inspectionCopy.message}</Text>
              {inspectionCopy.partialFailureNote ? (
                <View style={styles.inspectionWarnRow}>
                  <Ionicons name="alert-circle-outline" size={16} color={scannerColors.red} />
                  <Text style={styles.inspectionWarnText}>{inspectionCopy.partialFailureNote}</Text>
                </View>
              ) : null}
              <Text style={styles.inspectionFinePrint}>
                Counts are detected regions per view. The same physical damage seen from two
                angles is reported in both and is not claimed to be unique.
              </Text>
            </GlassPanel>
          </Animated.View>
        ) : null}

        {inspection && inspection.views.length > 1 ? (
          <View>
            <View style={styles.sectionHead}>
              <View>
                <Text style={styles.sectionTitle}>Source views</Text>
                <Text style={styles.sectionText}>Each view was analyzed as its own image.</Text>
              </View>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.viewChipRow}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: activeViewId === null }}
                onPress={() => setActiveViewId(null)}
                style={[styles.viewChip, activeViewId === null && styles.viewChipActive]}
              >
                <Text style={[styles.viewChipText, activeViewId === null && styles.viewChipTextActive]}>
                  All views
                </Text>
              </Pressable>
              {inspection.views.map((view) => {
                const selected = view.viewId === activeViewId;
                return (
                  <Pressable
                    key={view.viewId}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setActiveViewId(view.viewId)}
                    style={[
                      styles.viewChip,
                      selected && styles.viewChipActive,
                      !view.success && styles.viewChipFailed,
                    ]}
                  >
                    <Ionicons
                      name={view.success
                        ? view.detectedRegions > 0 ? 'alert-circle' : 'checkmark-circle-outline'
                        : 'refresh-circle-outline'}
                      size={14}
                      color={!view.success
                        ? scannerColors.red
                        : selected ? scannerColors.orange : scannerColors.textMuted}
                    />
                    <Text style={[styles.viewChipText, selected && styles.viewChipTextActive]}>
                      {view.label}
                    </Text>
                    {view.success && view.detectedRegions > 0 ? (
                      <Text style={styles.viewChipCount}>{view.detectedRegions}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {activeView && !activeView.success ? (
          <GlassPanel style={styles.clearReportCard}>
            <Ionicons name="refresh-circle-outline" size={24} color={scannerColors.red} />
            <View style={{ flex: 1 }}>
              <Text style={styles.clearReportTitle}>{activeView.label} needs a retake</Text>
              <Text style={styles.clearReportText}>{VIEW_ANALYSIS_FAILED_MESSAGE}</Text>
            </View>
          </GlassPanel>
        ) : null}

        {activeView && activeView.success && activeView.detectedRegions === 0 ? (
          <GlassPanel style={styles.clearReportCard}>
            <Ionicons name="alert-circle-outline" size={24} color={scannerColors.orange} />
            <View style={{ flex: 1 }}>
              <Text style={styles.clearReportTitle}>{activeView.label} view</Text>
              <Text style={styles.clearReportText}>{VIEW_ZERO_DETECTION_MESSAGE}</Text>
            </View>
          </GlassPanel>
        ) : null}

        {!noDamageDetected && rankedDamages.length ? (
          <GlassPanel style={styles.damageDetectedCard}>
            <Ionicons name="alert-circle" size={24} color={scannerColors.orange} />
            <View style={{ flex: 1 }}>
              <Text style={styles.damageDetectedTitle}>Damage Detected</Text>
              <Text style={styles.damageDetectedText}>
                {rankedDamages.length} confidence-qualified damage {rankedDamages.length === 1 ? 'region' : 'regions'} highlighted by RF-DETR
                {activeView ? ` in the ${activeView.label} view.` : inspection ? ' across the analyzed views.' : '.'}
              </Text>
            </View>
          </GlassPanel>
        ) : null}

        <View style={styles.metricRow}>
          <GlassPanel style={styles.metricCard}>
            <Text style={styles.metricValue}>{detectedRegionCount}</Text>
            <Text style={styles.metricLabel}>{inspection ? 'Detected regions' : 'Detected issues'}</Text>
          </GlassPanel>
          <GlassPanel style={styles.metricCard}>
            <Text style={styles.metricValue}>{reviewRequired ? rankedDamages.length : severeCount}</Text>
            <Text style={styles.metricLabel}>{reviewRequired ? 'Awaiting review' : 'Severe findings'}</Text>
          </GlassPanel>
          <GlassPanel style={styles.metricCard}>
            <Text style={styles.metricValue}>{Math.round(avgConfidence * 100)}%</Text>
            <Text style={styles.metricLabel}>Detection confidence</Text>
          </GlassPanel>
        </View>

        {noDamageDetected ? (
          <GlassPanel style={styles.clearReportCard}>
            <Ionicons name="alert-circle-outline" size={24} color={scannerColors.orange} />
            <View style={{ flex: 1 }}>
              <Text style={styles.clearReportTitle}>Scan needs a closer view</Text>
              <Text style={styles.clearReportText}>
                {inspectionCopy ? inspectionCopy.message : ZERO_DETECTION_MESSAGE}
              </Text>
              {inspectionCopy?.partialFailureNote ? (
                <Text style={styles.clearReportText}>{inspectionCopy.partialFailureNote}</Text>
              ) : null}
            </View>
          </GlassPanel>
        ) : null}

        {!noDamageDetected && rankedDamages.length ? (
          <View>
            <View style={styles.sectionHead}>
              <View>
                <Text style={styles.sectionTitle}>Detected damage ranking</Text>
                <Text style={styles.sectionText}>{reviewRequired ? 'Select a region to inspect its outline.' : 'Ranked by severity, detection confidence, and affected image area.'}</Text>
              </View>
            </View>
            <View style={styles.damageRankingList}>
              {rankedDamages.map((damage, index) => {
                const selected = damage === activeDamage;
                const meta = severityMeta[damage.severity];
                return (
                  <Pressable
                    key={regionKey(damage)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {

                      setActiveDamageId(regionKey(damage));
                      setChoosingPanel(false);
                    }}
                    style={({ pressed }) => [
                      styles.damageRankRow,
                      selected && { borderColor: `${meta.color}88`, backgroundColor: `${meta.color}12` },
                      pressed && { opacity: 0.86 },
                    ]}
                  >
                    <View style={[styles.damageRankNumber, selected && { backgroundColor: meta.color }]}>
                      <Text style={styles.damageRankNumberText}>{index + 1}</Text>
                    </View>
                    <View style={styles.damageRankBody}>
                      <View style={styles.damageRankTop}>
                        <Text style={styles.damageRankTitle} numberOfLines={1}>{damage.damageSubtype}</Text>
                        <SeverityBadge severity={damage.severity} />
                      </View>
                      <Text style={styles.damageRankComponent} numberOfLines={1}>
                        {damage.customerPanel || damage.component}
                        {damage.sourceView?.label ? ` · ${damage.sourceView.label} view` : ''}
                      </Text>
                      <Text style={styles.damageRankMeta}>
                        {Math.round(damage.confidence * 100)}% detection confidence {damage.detectedArea.basis !== 'unavailable' ? `· ${damage.affectedAreaPercent.toFixed(2)}% of photo${damage.detectedArea.basis === 'box' ? ' (box)' : ''}` : ''}
                      </Text>
                    </View>
                    <Ionicons
                      name={selected ? 'checkmark-circle' : 'chevron-forward'}
                      size={19}
                      color={selected ? meta.color : scannerColors.textMuted}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {activeDamage ? (
          <Animated.View entering={FadeInDown.duration(340).delay(90)}>
            <GlassPanel style={styles.insightCard}>
              <View style={styles.insightHead}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.insightEyebrow}>AI Damage Assessment</Text>
                  <Text style={styles.insightTitle}>{activeDamage.damageSubtype}</Text>
                </View>
                <SeverityBadge severity={activeDamage.severity} />
              </View>

              <View style={styles.assessmentGrid}>
                <AssessmentField label="Damage type" value={activeDamage.damageSubtype} />
                <AssessmentField label={activeDamage.customerPanel ? 'Customer-reported panel' : activeDamage.componentSource === 'vision' ? 'AI-suggested panel' : 'Component'} value={activeDamage.customerPanel || activeDamage.component} />
                <AssessmentField label="Capture view" value={activeDamage.sourceView?.label
                  || getGuidedViewLabel(scan.angles[activeImageIndex] || '')} />
                <AssessmentField
                  label="Detection confidence"
                  value={`${Math.round(activeDamage.confidence * 100)}%`}
                  accent={scannerColors.orange}
                />
                <AssessmentField
                  label="Visual severity"
                  value={activeDamage.severityLabel}
                  accent={severityMeta[activeDamage.severity].color}
                />
                <AssessmentField
                  label={activeDamage.detectedArea.basis === 'box' ? 'Box area in photo' : 'Affected image area'}
                  value={activeDamage.detectedArea.basis === 'unavailable' ? 'Unavailable' : `${activeDamage.affectedAreaPercent.toFixed(2)}%`}
                  accent={scannerColors.orangeSoft}
                />
              </View>
              <Text style={styles.insightBlockText}>Image coverage changes with framing. A technician checks depth and physical extent in person.</Text>
              <ConfidenceMeter value={activeDamage.confidence} label="Detection confidence" />
              <View style={styles.insightDivider} />
              <View style={styles.insightBlock}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: choosingPanel }} onPress={() => setChoosingPanel(open => !open)}>
                  <Text style={styles.optimizeText}>{choosingPanel ? 'Close panel selection' : 'Identify panel for shop review'}</Text>
                </Pressable>
                {choosingPanel && <View style={styles.handoffGrid}>{[...VEHICLE_PANELS, 'Unsure'].map(panel =>
                  <Pressable key={panel} accessibilityRole="button" style={styles.handoffItem} onPress={() => {
                    aiScanStore.reportPanel(activeDamage, panel);
                    setChoosingPanel(false);
                  }}><Text style={styles.overlayControlTitle}>{panel}</Text></Pressable>)}</View>}
                <Text style={styles.insightBlockText}>Your panel selection accompanies the booking notes. The technician confirms it at inspection.</Text>
              </View>
              <View style={styles.insightBlock}>
                <Text style={styles.insightBlockTitle}>Recommended action</Text>
                <Text style={styles.insightBlockText}>
                  {activeDamage.recommendation || `Have a technician inspect the localized ${activeDamage.damageSubtype.toLowerCase()} region before final coating or protection work.`}
                </Text>
              </View>
            </GlassPanel>
          </Animated.View>
        ) : null}

        {!noDamageDetected ? (
          <>
            <View style={styles.sectionHead}>
              <View>
                <Text style={styles.sectionTitle}>Smart repair intelligence</Text>
                <Text style={styles.sectionText}>{reviewRequired ? 'The technician confirms damage depth, repair priority, service and price at inspection.' : 'AI-ranked repair plan for technician review.'}</Text>
              </View>

            </View>

            <View style={styles.repairList}>
              {repairLines.map((line, index) => (
                <RepairIntelligenceCard key={line.id} line={line} index={index} />
              ))}
            </View>
          </>
        ) : null}

        <GlassPanel>
          <View style={styles.summaryHead}>
            <Ionicons name="document-text-outline" size={20} color={scannerColors.orange} />
            <Text style={styles.summaryTitle}>Detected issues summary</Text>
          </View>
          <Text style={styles.summaryText}>{noDamageDetected ? ZERO_DETECTION_MESSAGE : scan.summary}</Text>
          <Text style={styles.summaryMeta}>
            Source: {scan.source} - Model: {scan.model} - Images: {displayImageCount}
          </Text>
          <View style={styles.handoffDivider} />
          <Text style={styles.handoffTitle}>
            {noDamageDetected ? 'Zero-detection handoff status' : 'Diagnosis data ready for'}
          </Text>
          <View style={styles.handoffGrid}>
            {(noDamageDetected
              ? [
                  { label: '0 AI repair issues', icon: 'sparkles-outline' as const },
                  { label: 'Optional cost view', icon: 'cash-outline' as const },
                  { label: 'Vehicle-only 3D', icon: 'cube-outline' as const },
                  { label: 'No damage overlay', icon: 'aperture-outline' as const },
                ]
              : [
                  { label: 'Repair advice', icon: 'sparkles-outline' as const },
                  { label: 'Cost estimate', icon: 'cash-outline' as const },
                  { label: 'Meshy 3D', icon: 'cube-outline' as const },
                  { label: 'AR overlay', icon: 'aperture-outline' as const },
                ]).map((item) => (
              <View key={item.label} style={styles.handoffItem}>
                <Ionicons name={item.icon} size={15} color={scannerColors.orange} />
                <Text style={styles.handoffItemText}>{item.label}</Text>
                <Ionicons
                  name={noDamageDetected ? 'remove-circle-outline' : 'checkmark-circle'}
                  size={14}
                  color={noDamageDetected ? scannerColors.textMuted : scannerColors.green}
                />
              </View>
            ))}
          </View>
        </GlassPanel>

        {repairPreviewAvailable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View AI Repair Preview"
            onPress={() => {
              if (!scan.scanId) return;
              router.push({
                pathname: AI_SCAN_ROUTES.repairPreview,
                params: { scanId: scan.scanId },
              } as never);
            }}
            style={({ pressed }) => [styles.repairPreviewRow, pressed && { opacity: 0.88 }]}
          >
            <LinearGradient
              colors={['rgba(255,107,53,0.22)', 'rgba(255,107,53,0.07)']}
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
            />
            <Ionicons name="sparkles-outline" size={21} color={scannerColors.orangeSoft} />
            <View style={{ flex: 1 }}>
              <Text style={styles.repairPreviewRowTitle}>AI Repair Preview</Text>
              <Text style={styles.repairPreviewRowSub}>
                Compare the detected damage with an AI-generated repaired visualization.
              </Text>
              <View style={styles.repairPreviewCta}>
                <Text style={styles.repairPreviewCtaText}>View Repair Preview</Text>
                <Ionicons name="chevron-forward" size={14} color={scannerColors.orangeSoft} />
              </View>
            </View>
          </Pressable>
        ) : null}

        <Pressable
          onPress={() => {

            aiScanStore.activateWorkflowStage('3d');
            router.push(getAiResultDestination('continue_3d') as never);
          }}
          style={({ pressed }) => [styles.webArRow, pressed && { opacity: 0.88 }]}
        >
          <LinearGradient
            colors={['rgba(59,130,246,0.22)', 'rgba(59,130,246,0.08)']}
            style={StyleSheet.absoluteFill}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          />
          <Ionicons name="cube-outline" size={20} color="#93C5FD" />
          <View style={{ flex: 1 }}>
            <Text style={styles.webArRowTitle}>
              {noDamageDetected ? 'Optional: prepare a vehicle-only 3D photo' : 'Optional: prepare a full-vehicle 3D photo'}
            </Text>
            <Text style={styles.webArRowSub}>
              {noDamageDetected
                ? 'Use a separate full-vehicle photo. No AI-confirmed damage region will be included.'
                : 'Review the photo requirements before generating the model.'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={scannerColors.textMuted} />
        </Pressable>
      </ScrollView>

      <BottomActionBar
        helperText={THREE_D_OPTIONAL_HELPER}
        primaryLabel="Continue to 3D"
        primaryIcon="cube-outline"
        onPrimaryPress={() => {
          aiScanStore.activateWorkflowStage('3d');
          router.push(getAiResultDestination('continue_3d') as never);
        }}
        secondaryLabel="Skip to Cost Estimate"
        onSecondaryPress={() => {
          aiScanStore.activateWorkflowStage('price');
          router.push(getAiResultDestination('estimate') as never);
        }}
      />
    </ScannerBackground>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 18,
    gap: 16,
  },
  heroCard: {
    borderColor: 'rgba(255,107,53,0.22)',
  },
  heroInner: {
    padding: 0,
  },
  heroTop: {
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  overlayControlWrap: {
    margin: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(4,6,9,0.80)',
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: scannerColors.border,
  },
  overlayControlTitle: {
    color: scannerColors.text,
    fontSize: 12,
    fontWeight: '900',
  },
  overlayControlSub: {
    color: scannerColors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  overlaySwitch: {
    width: 44,
    height: 26,
    borderRadius: 13,
    padding: 3,
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  overlaySwitchOn: {
    backgroundColor: scannerColors.orange,
  },
  overlaySwitchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#fff',
  },
  overlaySwitchKnobOn: {
    alignSelf: 'flex-end',
  },
  metricRow: {
    flexDirection: 'row',
    gap: 10,
  },
  metricCard: {
    flex: 1,
  },
  metricValue: {
    color: scannerColors.text,
    fontSize: 24,
    fontWeight: '900',
  },
  metricLabel: {
    color: scannerColors.textMuted,
    fontSize: 11,
    fontWeight: '800',
    marginTop: 3,
  },
  inspectionCard: {
    gap: 4,
  },
  inspectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginBottom: 6,
  },
  inspectionTitle: {
    color: scannerColors.text,
    fontSize: 17,
    fontWeight: '900',
  },
  inspectionLine: {
    color: scannerColors.textSoft,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '700',
  },
  inspectionNote: {
    color: scannerColors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    marginTop: 8,
  },
  inspectionWarnRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 8,
  },
  inspectionWarnText: {
    flex: 1,
    color: scannerColors.red,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
  },
  inspectionFinePrint: {
    color: scannerColors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 10,
  },
  viewChipRow: {
    gap: 8,
    paddingVertical: 2,
    paddingRight: 8,
  },
  viewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: scannerColors.border,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  viewChipActive: {
    borderColor: 'rgba(255,107,53,0.55)',
    backgroundColor: 'rgba(255,107,53,0.12)',
  },
  viewChipFailed: {
    borderColor: 'rgba(239,68,68,0.45)',
  },
  viewChipText: {
    color: scannerColors.textSoft,
    fontSize: 13,
    fontWeight: '800',
  },
  viewChipTextActive: {
    color: scannerColors.text,
  },
  viewChipCount: {
    color: scannerColors.orange,
    fontSize: 12,
    fontWeight: '900',
  },
  damageDetectedCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderColor: 'rgba(255,107,53,0.38)',
  },
  damageDetectedTitle: {
    color: scannerColors.text,
    fontSize: 14,
    fontWeight: '900',
  },
  damageDetectedText: {
    color: scannerColors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
    marginTop: 3,
  },
  clearReportCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderColor: 'rgba(255,107,53,0.32)',
  },
  clearReportTitle: {
    color: scannerColors.text,
    fontSize: 14,
    fontWeight: '900',
  },
  clearReportText: {
    color: scannerColors.textMuted,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
    marginTop: 3,
  },
  damageRankingList: {
    gap: 9,
    marginTop: 12,
  },
  damageRankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: scannerColors.border,
    backgroundColor: 'rgba(255,255,255,0.035)',
    padding: 12,
  },
  damageRankNumber: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  damageRankNumberText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '900',
  },
  damageRankBody: {
    flex: 1,
    minWidth: 0,
  },
  damageRankTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  damageRankTitle: {
    flex: 1,
    color: scannerColors.text,
    fontSize: 14,
    fontWeight: '900',
  },
  damageRankComponent: {
    color: scannerColors.textSoft,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 3,
  },
  damageRankMeta: {
    color: scannerColors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 4,
  },
  insightCard: {
    borderColor: 'rgba(255,107,53,0.18)',
  },
  insightHead: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  insightEyebrow: {
    color: scannerColors.orange,
    fontSize: 10,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  insightTitle: {
    color: scannerColors.text,
    fontSize: 22,
    fontWeight: '900',
    marginTop: 2,
  },
  assessmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
    marginBottom: 16,
  },
  assessmentField: {
    width: '48%',
    minHeight: 66,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: scannerColors.border,
    backgroundColor: 'rgba(255,255,255,0.035)',
    padding: 11,
  },
  assessmentLabel: {
    color: scannerColors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  assessmentValue: {
    color: scannerColors.text,
    fontSize: 14,
    fontWeight: '900',
    marginTop: 5,
  },
  insightDivider: {
    height: 1,
    backgroundColor: scannerColors.border,
    marginVertical: 16,
  },
  insightBlock: {
    marginBottom: 12,
  },
  insightBlockTitle: {
    color: scannerColors.text,
    fontSize: 13,
    fontWeight: '900',
    marginBottom: 4,
  },
  insightBlockText: {
    color: scannerColors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: scannerColors.text,
    fontSize: 18,
    fontWeight: '900',
  },
  sectionText: {
    color: scannerColors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 3,
  },
  optimizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,107,53,0.28)',
    backgroundColor: 'rgba(255,107,53,0.10)',
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  optimizeText: {
    color: scannerColors.orange,
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  repairList: {
    gap: 10,
  },
  summaryHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  summaryTitle: {
    color: scannerColors.text,
    fontSize: 15,
    fontWeight: '900',
  },
  summaryText: {
    color: scannerColors.textSoft,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  summaryMeta: {
    color: scannerColors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 12,
  },
  handoffDivider: {
    height: 1,
    backgroundColor: scannerColors.border,
    marginVertical: 14,
  },
  handoffTitle: {
    color: scannerColors.text,
    fontSize: 12,
    fontWeight: '900',
    marginBottom: 9,
  },
  handoffGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  handoffItem: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,107,53,0.18)',
    backgroundColor: 'rgba(255,107,53,0.07)',
    paddingHorizontal: 9,
    paddingVertical: 9,
  },
  handoffItemText: {
    flex: 1,
    color: scannerColors.textSoft,
    fontSize: 10,
    fontWeight: '800',
  },
  repairPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
    paddingHorizontal: 14,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,107,53,0.30)',
  },
  repairPreviewRowTitle: {
    color: scannerColors.text,
    fontSize: 14,
    fontWeight: '900',
  },
  repairPreviewRowSub: {
    color: scannerColors.textMuted,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    marginTop: 3,
  },
  repairPreviewCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 8,
  },
  repairPreviewCtaText: {
    color: scannerColors.orangeSoft,
    fontSize: 11,
    fontWeight: '900',
  },
  webArRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(147,197,253,0.28)',
    marginTop: 4,
  },
  webArRowTitle: {
    color: '#E0F2FE',
    fontSize: 14,
    fontWeight: '900',
  },
  webArRowSub: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
    lineHeight: 15,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  emptyTitle: {
    color: scannerColors.text,
    fontSize: 22,
    fontWeight: '900',
    marginTop: 16,
  },
  emptyText: {
    color: scannerColors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
});

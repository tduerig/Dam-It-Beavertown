import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Animated,
  Easing,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useGameStore } from '../store';
import { floraCache } from '../utils/floraCache';
import { waterEngine, WATER_SIZE } from '../utils/WaterEngine';
import { wildlifeEngine } from '../utils/wildlifeEngine';
import { buildWatershedReport, WatershedGrade } from '../utils/watershedReport';

const GRADE_COLORS: Record<WatershedGrade, string> = {
  'S+': '#34d399',
  S: '#38bdf8',
  A: '#4ade80',
  B: '#fbbf24',
  C: '#f97316',
};

function scanLiveFlora() {
  let lilies = 0;
  let cattails = 0;
  let trees = 0;
  for (const chunk of floraCache.getAllChunks()) {
    for (const item of chunk) {
      if (item.type === 'lily') lilies++;
      else if (item.type === 'cattail') cattails++;
      else trees++;
    }
  }
  return { lilies, cattails, trees };
}

function scanWaterCoveragePct(): number {
  let wet = 0;
  const total = WATER_SIZE * WATER_SIZE;
  for (let i = 0; i < total; i++) {
    if (waterEngine.W[i] > 0.15) wet++;
  }
  return Math.round((wet / Math.max(1, total)) * 100);
}

export function WatershedNewsOverlay() {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const isCompact = winWidth < 900 || winHeight < 500;
  const isShortLandscape = winHeight < 500;

  const gameState = useGameStore((s) => s.gameState);
  const flyoverSegment = useGameStore((s) => s.flyoverSegment);
  const flyoverProgress = useGameStore((s) => s.flyoverProgress);
  const flyoverComplete = useGameStore((s) => s.flyoverComplete);
  const jumpToFlyoverSegment = useGameStore((s) => s.jumpToFlyoverSegment);
  const startReport = useGameStore((s) => s.startReport);
  const exitReport = useGameStore((s) => s.exitReport);
  const resetGame = useGameStore((s) => s.resetGame);

  const [showScorecard, setShowScorecard] = useState(false);
  const [confirmNewRiver, setConfirmNewRiver] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Refresh live report telemetry every ~1s while broadcasting
  useEffect(() => {
    if (gameState !== 'report') return;
    const id = setInterval(() => setRefreshTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [gameState]);

  // Pulsing LIVE dot & continuous ticker animations
  const livePulse = useRef(new Animated.Value(1)).current;
  const tickerX = useRef(new Animated.Value(0)).current;

  // Snapshot live report whenever entering 'report', advancing segments, or on 1s live refresh
  const report = useMemo(() => {
    const state = useGameStore.getState();
    // Ensure wildlife pools (bears, orcas, fish, otters) are initialized before frame 0 report
    wildlifeEngine.ensureInitialized(state.playerPosition[0], state.playerPosition[2]);
    const flora = scanLiveFlora();
    const waterCoverage = scanWaterCoveragePct();
    const wildlife = { ...wildlifeEngine.getTelemetry() };
    let damZ = 5;
    if (state.placedBlocks.length > 0) {
      damZ = state.placedBlocks[state.placedBlocks.length - 1].position[2];
    } else if (state.draggableLogs.length > 0) {
      damZ = state.draggableLogs[state.draggableLogs.length - 1].position[2];
    }
    return buildWatershedReport({
      stats: state.stats,
      waterCoverage,
      peakWaterCoverage: Math.max(waterCoverage, state.stats.maxWaterCoverage),
      dayCount: state.dayNumber,
      flora,
      wildlife,
      damZ,
    });
  }, [gameState, flyoverSegment, flyoverComplete, refreshTick]);

  // Auto-open scorecard when 22s flyover finishes, and close if flyover restarts/seeks
  useEffect(() => {
    if (flyoverComplete) {
      setShowScorecard(true);
    } else {
      setShowScorecard(false);
    }
  }, [flyoverComplete]);

  // Pulsing red LIVE indicator
  useEffect(() => {
    if (gameState !== 'report') return;
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(livePulse, { toValue: 0.25, duration: 600, useNativeDriver: true }),
        Animated.timing(livePulse, { toValue: 1, duration: 600, useNativeDriver: true }),
      ])
    );
    anim.start();
    return () => anim.stop();
  }, [gameState, livePulse]);

  // Smooth scrolling bottom news ticker
  const tickerText = useMemo(() => report.tickerItems.join('   ★   '), [report.tickerItems]);
  useEffect(() => {
    if (gameState !== 'report') return;
    tickerX.setValue(winWidth);
    const travelDist = winWidth + Math.max(1400, tickerText.length * 7.5);
    const anim = Animated.loop(
      Animated.timing(tickerX, {
        toValue: -Math.max(1400, tickerText.length * 7.5),
        duration: Math.max(18000, travelDist * 14),
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    anim.start();
    return () => anim.stop();
  }, [gameState, winWidth, tickerText, tickerX]);

  if (gameState !== 'report') return null;

  const activeSeg = report.segments[Math.max(0, Math.min(report.segments.length - 1, flyoverSegment))];
  const gradeColor = GRADE_COLORS[report.grade] || '#38bdf8';

  return (
    <View style={styles.root} pointerEvents="box-none">
      {/* ── TOP BROADCAST BAR ─────────────────────────────────────────────── */}
      <View
        style={[
          styles.topBar,
          isCompact && styles.topBarCompact,
          { paddingTop: isShortLandscape ? 6 : Platform.OS === 'ios' ? 40 : 10 },
        ]}
        pointerEvents="box-none"
      >
        {/* Top-Left BNN LIVE Bug */}
        <View style={styles.liveBug}>
          <View style={styles.livePill}>
            <Animated.View style={[styles.liveDot, { opacity: livePulse }]} />
            <Text style={styles.liveText}>LIVE</Text>
          </View>
          <Text style={styles.bnnText}>BNN • BEAVERTOWN NEWS</Text>
          {!isCompact && (
            <View style={[styles.biomePill, { borderColor: showScorecard ? gradeColor : activeSeg.accentColor }]}>
              <Text style={[styles.biomePillText, { color: showScorecard ? gradeColor : activeSeg.accentColor }]}>
                {showScorecard ? 'FINAL SCORECARD' : activeSeg.biomeBadge}
              </Text>
            </View>
          )}
        </View>

        {/* Top-Center 4-Step Clickable Timeline */}
        <View style={styles.timeline}>
          {report.segments.map((seg, idx) => {
            const isActive = !showScorecard && flyoverSegment === idx;
            return (
              <TouchableOpacity
                key={seg.id}
                onPress={() => {
                  setShowScorecard(false);
                  jumpToFlyoverSegment(idx);
                }}
                style={[
                  styles.stepBtn,
                  isActive && { backgroundColor: seg.accentColor, borderColor: seg.accentColor },
                ]}
              >
                <Text style={[styles.stepText, isActive && styles.stepTextActive]}>
                  {isCompact ? `${idx + 1}` : seg.shortLabel}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            onPress={() => setShowScorecard(true)}
            style={[
              styles.stepBtn,
              showScorecard && { backgroundColor: gradeColor, borderColor: gradeColor },
            ]}
          >
            <Text style={[styles.stepText, showScorecard && styles.stepTextActive]}>
              {isCompact ? '★' : 'SCORECARD'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Top-Right Controls */}
        <View style={styles.topControls}>
          {!showScorecard && (
            <TouchableOpacity onPress={() => setShowScorecard(true)} style={styles.ctrlBtn}>
              <Text style={styles.ctrlBtnText}>Skip</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={exitReport} style={[styles.ctrlBtn, styles.exitBtn]}>
            <Text style={styles.ctrlBtnText}>✕ Return</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Progress hairline (hidden when Scorecard modal is open) */}
      {!showScorecard && (
        <View style={styles.progressTrack} pointerEvents="none">
          <View
            style={[
              styles.progressFill,
              { width: `${Math.round(flyoverProgress * 100)}%`, backgroundColor: activeSeg.accentColor },
            ]}
          />
        </View>
      )}

      {/* ── LOWER-THIRD BROADCAST CHYRON (during active 3D flyover) ──────── */}
      {!showScorecard && (
        <View style={styles.chyronWrap} pointerEvents="box-none">
          <View style={[styles.chyronCard, { borderLeftColor: activeSeg.accentColor }]}>
            <View style={styles.chyronLeft}>
              <View style={styles.chopperRow}>
                <View style={[styles.chopperTag, { backgroundColor: activeSeg.accentColor }]}>
                  <Text style={styles.chopperTagText}>{activeSeg.chopperTag}</Text>
                </View>
              </View>
              <Text style={styles.chyronHeadline}>{activeSeg.headline}</Text>
              <Text style={styles.chyronCopy}>{activeSeg.correspondentLine}</Text>
            </View>
            <View style={styles.chyronMetricBox}>
              <Text style={styles.chyronMetricLabel}>{activeSeg.metricLabel}</Text>
              <Text style={[styles.chyronMetricValue, { color: activeSeg.accentColor }]}>
                {activeSeg.metricValue}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* ── FINAL ECOLOGICAL SCORECARD MODAL ─────────────────────────────── */}
      {showScorecard && (
        <View style={styles.scorecardBackdrop}>
          <ScrollView contentContainerStyle={[styles.scorecardScroll, isShortLandscape && { padding: 8 }]}>
            <View style={[styles.scorecardCard, isShortLandscape && { padding: 12, maxWidth: 800 }]}>
              <View style={[styles.scorecardHeader, isShortLandscape && { marginBottom: 8, gap: 10 }]}>
                <View
                  style={[
                    styles.gradeBadge,
                    isShortLandscape && { width: 60, height: 60, borderRadius: 12 },
                    { borderColor: gradeColor, shadowColor: gradeColor },
                  ]}
                >
                  <Text style={[styles.gradeLetter, isShortLandscape && { fontSize: 26, lineHeight: 28 }, { color: gradeColor }]}>{report.grade}</Text>
                  <Text style={[styles.gradeScore, isShortLandscape && { fontSize: 10 }]}>{report.score}/100</Text>
                </View>
                <View style={styles.scorecardTitleWrap}>
                  <Text style={styles.scorecardKicker}>BNN WATERSHED REPORT CARD</Text>
                  <Text style={[styles.scorecardTitle, isShortLandscape && { fontSize: 16, marginBottom: 2 }, { color: gradeColor }]}>{report.title}</Text>
                  <Text style={[styles.scorecardHeadline, isShortLandscape && { fontSize: 11, lineHeight: 14 }]} numberOfLines={isShortLandscape ? 1 : 2}>{report.breakingHeadline}</Text>
                </View>
              </View>

              <View style={[styles.cardGrid, isShortLandscape && { gap: 6, marginBottom: 10 }]}>
                {report.summaryCards.map((c) => (
                  <View key={c.label} style={[styles.metricCard, isShortLandscape && { padding: 7, minWidth: 115 }, { borderTopColor: c.accent }]}>
                    <Text style={[styles.metricCardLabel, isShortLandscape && { fontSize: 10, marginBottom: 2 }]}>{c.label}</Text>
                    <Text style={[styles.metricCardValue, isShortLandscape && { fontSize: 14 }, { color: c.accent }]}>{c.value}</Text>
                    <Text style={[styles.metricCardSub, isShortLandscape && { fontSize: 10 }]} numberOfLines={1}>{c.subtext}</Text>
                  </View>
                ))}
              </View>

              <View style={{ marginBottom: isShortLandscape ? 8 : 14, gap: 6 }}>
                <Text style={{ color: '#94a3b8', fontSize: 10, fontWeight: '800', letterSpacing: 1 }}>
                  BEAVER IMPACT ON ANIMAL BEHAVIOR (PEAK TO SEA)
                </Text>
                {report.behaviorFindings.map((bf) => (
                  <View
                    key={bf.zone}
                    style={{
                      backgroundColor: 'rgba(15, 23, 42, 0.72)',
                      borderLeftWidth: 3,
                      borderLeftColor: bf.accent,
                      borderRadius: 6,
                      paddingVertical: isShortLandscape ? 5 : 7,
                      paddingHorizontal: 10,
                    }}
                  >
                    <Text style={{ color: bf.accent, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 }}>
                      {bf.zone} · {bf.species}
                    </Text>
                    <Text style={{ color: '#e2e8f0', fontSize: isShortLandscape ? 10 : 11, marginTop: 2 }}>
                      {bf.behavior}
                    </Text>
                    <Text style={{ color: '#94a3b8', fontSize: isShortLandscape ? 9 : 10, marginTop: 2, fontStyle: 'italic' }}>
                      Beaver impact: {bf.beaverImpact}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={[styles.scorecardActions, isShortLandscape && { gap: 8 }]}>
                <TouchableOpacity
                  onPress={() => {
                    setConfirmNewRiver(false);
                    setShowScorecard(false);
                    startReport();
                  }}
                  style={[styles.actionBtn, styles.replayBtn, isShortLandscape && { paddingVertical: 8, minWidth: 130 }]}
                >
                  <Text style={styles.actionBtnText}>↺ Replay Flyover</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setConfirmNewRiver(false);
                    exitReport();
                  }}
                  style={[styles.actionBtn, styles.keepBtn, isShortLandscape && { paddingVertical: 8, minWidth: 130 }]}
                >
                  <Text style={styles.actionBtnText}>🪵 Keep Building</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    if (!confirmNewRiver) {
                      setConfirmNewRiver(true);
                      return;
                    }
                    setConfirmNewRiver(false);
                    setShowScorecard(false);
                    resetGame();
                  }}
                  style={[
                    styles.actionBtn,
                    confirmNewRiver ? styles.confirmNewBtn : styles.newBtn,
                    isShortLandscape && { paddingVertical: 8, minWidth: 130 },
                  ]}
                >
                  <Text style={styles.actionBtnText}>{confirmNewRiver ? '⚠️ Confirm New?' : '🌊 New River'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      )}

      {/* ── BOTTOM SCROLLING NEWS TICKER ──────────────────────────────────── */}
      <View style={styles.tickerBar} pointerEvents="none">
        <View style={styles.tickerLabel}>
          <Text style={styles.tickerLabelText}>BREAKING</Text>
        </View>
        <View style={styles.tickerViewport}>
          <Animated.View style={[styles.tickerTrack, { transform: [{ translateX: tickerX }] }]}>
            <Text numberOfLines={1} style={styles.tickerText}>
              {tickerText}
            </Text>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 90,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'ios' ? 44 : 12,
    paddingBottom: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148, 163, 184, 0.2)',
    gap: 8,
    flexWrap: 'wrap',
    zIndex: 10,
  },
  topBarCompact: {
    paddingHorizontal: 8,
  },
  liveBug: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#dc2626',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    gap: 5,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#fff',
  },
  liveText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  bnnText: {
    color: '#f8fafc',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  biomePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
  },
  biomePillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  timeline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.35)',
    backgroundColor: 'rgba(30, 41, 59, 0.75)',
  },
  stepText: {
    color: '#cbd5e1',
    fontSize: 11,
    fontWeight: '700',
  },
  stepTextActive: {
    color: '#0f172a',
    fontWeight: '900',
  },
  topControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ctrlBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 6,
    backgroundColor: 'rgba(51, 65, 85, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.3)',
  },
  exitBtn: {
    backgroundColor: 'rgba(185, 28, 28, 0.85)',
    borderColor: '#f87171',
  },
  ctrlBtnText: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    height: 3,
    backgroundColor: 'rgba(30, 41, 59, 0.8)',
    width: '100%',
  },
  progressFill: {
    height: 3,
  },
  chyronWrap: {
    marginTop: 'auto',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  chyronCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderLeftWidth: 5,
    borderRadius: 10,
    padding: 14,
    gap: 14,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
  },
  chyronLeft: {
    flex: 1,
  },
  chopperRow: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  chopperTag: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  chopperTagText: {
    color: '#0f172a',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  chyronHeadline: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 4,
  },
  chyronCopy: {
    color: '#cbd5e1',
    fontSize: 13,
    lineHeight: 18,
  },
  chyronMetricBox: {
    backgroundColor: 'rgba(30, 41, 59, 0.9)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    minWidth: 125,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  chyronMetricLabel: {
    color: '#94a3b8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 3,
  },
  chyronMetricValue: {
    fontSize: 16,
    fontWeight: '900',
  },
  scorecardBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 13, 24, 0.92)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scorecardScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  scorecardCard: {
    width: '100%',
    maxWidth: 740,
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.28)',
  },
  scorecardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 18,
  },
  gradeBadge: {
    width: 84,
    height: 84,
    borderRadius: 16,
    borderWidth: 3,
    backgroundColor: 'rgba(30, 41, 59, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
    shadowOpacity: 0.5,
    shadowRadius: 12,
  },
  gradeLetter: {
    fontSize: 36,
    fontWeight: '900',
    lineHeight: 40,
  },
  gradeScore: {
    color: '#cbd5e1',
    fontSize: 11,
    fontWeight: '700',
  },
  scorecardTitleWrap: {
    flex: 1,
  },
  scorecardKicker: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 2,
  },
  scorecardTitle: {
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 4,
  },
  scorecardHeadline: {
    color: '#e2e8f0',
    fontSize: 13,
    lineHeight: 18,
  },
  cardGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 18,
  },
  metricCard: {
    flexBasis: '31%',
    flexGrow: 1,
    minWidth: 155,
    backgroundColor: 'rgba(30, 41, 59, 0.85)',
    borderRadius: 10,
    padding: 12,
    borderTopWidth: 3,
  },
  metricCardLabel: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  metricCardValue: {
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 2,
  },
  metricCardSub: {
    color: '#cbd5e1',
    fontSize: 11,
  },
  scorecardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
  },
  actionBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
    minWidth: 150,
    alignItems: 'center',
  },
  replayBtn: {
    backgroundColor: '#0284c7',
  },
  keepBtn: {
    backgroundColor: '#16a34a',
  },
  newBtn: {
    backgroundColor: '#475569',
  },
  confirmNewBtn: {
    backgroundColor: '#dc2626',
  },
  actionBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
  tickerBar: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.96)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(251, 191, 36, 0.5)',
    overflow: 'hidden',
  },
  tickerLabel: {
    backgroundColor: '#f59e0b',
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: 10,
    zIndex: 2,
  },
  tickerLabelText: {
    color: '#0f172a',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  tickerViewport: {
    flex: 1,
    height: '100%',
    overflow: 'hidden',
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickerTrack: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tickerText: {
    color: '#f8fafc',
    fontSize: 12,
    fontWeight: '700',
  },
});

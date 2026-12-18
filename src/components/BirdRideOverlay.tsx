import React from 'react';
import { View, Text, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { useGameStore } from '../store';

/**
 * BirdRideOverlay — Zen, minimal HUD for AI-Bird Ride-Along Camera Mode.
 * Pure React Native primitives; compact & touch-safe on 844x390 landscape phones.
 */
export function BirdRideOverlay() {
  const gameState = useGameStore(s => s.gameState);
  const sightLabel = useGameStore(s => s.birdSightLabel);
  const flightState = useGameStore(s => s.birdFlightState);
  const autopilot = useGameStore(s => s.autopilot);
  const setAutopilot = useGameStore(s => s.setAutopilot);
  const triggerNextBirdSight = useGameStore(s => s.triggerNextBirdSight);
  const exitBirdRide = useGameStore(s => s.exitBirdRide);

  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const isCompact = winHeight < 500 || winWidth < 460;

  if (gameState !== 'bird_ride') return null;

  const subtitleText =
    flightState === 'swoop'
      ? 'Swooping for Fish!'
      : flightState === 'orbit'
        ? `Circling ${sightLabel}`
        : flightState === 'thermal'
          ? `Soaring above ${sightLabel}`
          : `Gliding toward ${sightLabel}`;

  return (
    <View style={styles.root} pointerEvents="box-none">
      {/* Top-Left Zen Sight Pill */}
      <View style={[styles.topPill, isCompact && styles.topPillCompact]} pointerEvents="none">
        <Text style={[styles.camTag, isCompact && styles.camTagCompact]}>🐦 OSPREY CAM</Text>
        <Text style={[styles.subtitle, isCompact && styles.subtitleCompact]} numberOfLines={1}>
          {subtitleText}
        </Text>
      </View>

      {/* Bottom-Center Minimal Control Dock */}
      <View style={[styles.bottomDockWrap, isCompact && { bottom: 12 }]} pointerEvents="box-none">
        <View style={[styles.bottomDock, isCompact && styles.bottomDockCompact]}>
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressed && styles.dockBtnPressed]}
            onPress={() => triggerNextBirdSight()}
            accessibilityLabel="Next Sight"
          >
            <Text style={[styles.dockBtnText, isCompact && styles.dockBtnTextCompact]}>⏭ Next Sight</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.dockBtn,
              autopilot && styles.dockBtnActive,
              pressed && styles.dockBtnPressed,
            ]}
            onPress={() => setAutopilot(!autopilot)}
            accessibilityLabel="Toggle Pet Beaver Autopilot"
          >
            <Text
              style={[
                styles.dockBtnText,
                autopilot && styles.dockBtnTextActive,
                isCompact && styles.dockBtnTextCompact,
              ]}
            >
              🤖 Pet Beaver: {autopilot ? 'ON' : 'OFF'}
            </Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.dockBtn, styles.exitBtn, pressed && styles.dockBtnPressed]}
            onPress={() => exitBirdRide()}
            accessibilityLabel="Back to Beaver"
          >
            <Text style={[styles.dockBtnText, isCompact && styles.dockBtnTextCompact]}>
              ✕ {isCompact ? 'Exit' : 'Back to Beaver'}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
  },
  topPill: {
    position: 'absolute',
    top: 16,
    left: 16,
    backgroundColor: 'rgba(10, 18, 30, 0.68)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.28)',
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 14,
    maxWidth: 280,
  },
  topPillCompact: {
    top: 10,
    left: 12,
    paddingVertical: 6,
    paddingHorizontal: 11,
  },
  camTag: {
    color: '#bae6fd',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  camTagCompact: {
    fontSize: 10,
  },
  subtitle: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 2,
  },
  subtitleCompact: {
    fontSize: 12,
    marginTop: 1,
  },
  bottomDockWrap: {
    position: 'absolute',
    bottom: 22,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  bottomDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(10, 18, 30, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.25)',
    borderRadius: 24,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  bottomDockCompact: {
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  dockBtn: {
    minHeight: 38,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  dockBtnActive: {
    backgroundColor: 'rgba(250, 204, 21, 0.22)',
    borderColor: 'rgba(250, 204, 21, 0.65)',
  },
  exitBtn: {
    backgroundColor: 'rgba(22, 163, 74, 0.34)',
    borderColor: 'rgba(74, 222, 128, 0.5)',
  },
  dockBtnPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.97 }],
  },
  dockBtnText: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700',
  },
  dockBtnTextCompact: {
    fontSize: 12,
  },
  dockBtnTextActive: {
    color: '#fef08a',
  },
});

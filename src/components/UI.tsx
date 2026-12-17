import React, { useEffect, useState, useRef, useMemo } from 'react';
import { View, Text, StyleSheet, Platform, Pressable, ScrollView, useWindowDimensions, Animated } from 'react-native';
import { useGameStore } from '../store';
import { Hammer, Droplets, TreePine, Download, Upload, CloudRain, ArrowUp, ArrowDown, Settings, Save, FolderOpen, Leaf, Bot } from 'lucide-react-native';
import { getTerrainHeight, getRiverCenter, RIVER_WIDTH } from '../utils/terrain';
import { QualityLevel } from '../utils/qualityTier';
import { Minimap, MinimapLegend } from './Minimap';
import { ElevationGauge } from './ElevationGauge';
import { Gesture, GestureDetector, GestureType } from 'react-native-gesture-handler';
import { SaveLoadModal } from './SaveLoadModal';

type ActionButtonName = 'jump' | 'crouch' | 'action1' | 'action2' | 'action3';

const ActionButton = React.memo(({
  icon: Icon,
  actionName,
  gestureRef,
  simultaneousRefs,
}: {
  icon: any;
  actionName: ActionButtonName;
  gestureRef?: React.MutableRefObject<GestureType | undefined>;
  simultaneousRefs?: React.MutableRefObject<GestureType | undefined>[];
}) => {
  const setVirtualButton = useGameStore((state) => state.setVirtualButton);
  const pressedOpacity = useRef(new Animated.Value(0)).current;

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .runOnJS(true)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin(() => {
        pressedOpacity.setValue(1);
        setVirtualButton(actionName, true);
      })
      .onFinalize(() => {
        pressedOpacity.setValue(0);
        setVirtualButton(actionName, false);
      });

    if (gestureRef) {
      pan.withRef(gestureRef);
    }
    if (simultaneousRefs && simultaneousRefs.length > 0) {
      const externalRefs = gestureRef
        ? simultaneousRefs.filter((r) => r !== gestureRef)
        : simultaneousRefs;
      pan.simultaneousWithExternalGesture(...externalRefs);
    }
    return pan;
  }, [actionName, setVirtualButton, pressedOpacity, gestureRef, simultaneousRefs]);

  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.actionButton} pointerEvents="auto">
        <Animated.View
          style={[StyleSheet.absoluteFill, styles.actionButtonPressedOverlay, { opacity: pressedOpacity }]}
          pointerEvents="none"
        />
        <Icon color="#fff" size={24} />
      </View>
    </GestureDetector>
  );
});

const MobileGestureOverlay = React.memo(({
  doubleTapJump,
  leftPan,
  rightPan,
  leftStickX,
  leftStickY,
  leftStickOpacity,
  rightStickX,
  rightStickY,
  rightStickOpacity,
}: {
  doubleTapJump: GestureType;
  leftPan: GestureType;
  rightPan: GestureType;
  leftStickX: Animated.Value;
  leftStickY: Animated.Value;
  leftStickOpacity: Animated.Value;
  rightStickX: Animated.Value;
  rightStickY: Animated.Value;
  rightStickOpacity: Animated.Value;
}) => (
  <View style={styles.gestureOverlay} pointerEvents="box-none">
    <GestureDetector gesture={doubleTapJump}>
      <View style={StyleSheet.absoluteFill} pointerEvents="auto" />
    </GestureDetector>

    {/* Static Left Joystick */}
    <GestureDetector gesture={leftPan}>
      <View style={[styles.joystickBase, styles.joystickLeft]} pointerEvents="auto">
        <Animated.View
          style={[
            styles.joystickNub,
            { transform: [{ translateX: leftStickX }, { translateY: leftStickY }], opacity: leftStickOpacity },
          ]}
          pointerEvents="none"
        />
      </View>
    </GestureDetector>

    {/* Static Right Joystick */}
    <GestureDetector gesture={rightPan}>
      <View style={[styles.joystickBase, styles.joystickRight]} pointerEvents="auto">
        <Animated.View
          style={[
            styles.joystickNub,
            { transform: [{ translateX: rightStickX }, { translateY: rightStickY }], opacity: rightStickOpacity },
          ]}
          pointerEvents="none"
        />
      </View>
    </GestureDetector>
  </View>
));

const MobileActionsOverlay = React.memo(({
  jumpBtnRef,
  crouchBtnRef,
  action1BtnRef,
  action2BtnRef,
  action3BtnRef,
  allMobileGestureRefs,
}: {
  jumpBtnRef: React.MutableRefObject<GestureType | undefined>;
  crouchBtnRef: React.MutableRefObject<GestureType | undefined>;
  action1BtnRef: React.MutableRefObject<GestureType | undefined>;
  action2BtnRef: React.MutableRefObject<GestureType | undefined>;
  action3BtnRef: React.MutableRefObject<GestureType | undefined>;
  allMobileGestureRefs: React.MutableRefObject<GestureType | undefined>[];
}) => (
  <View style={styles.mobileActionsRight} pointerEvents="box-none">
    <View style={styles.actionRow}>
      {/* Jump */}
      <ActionButton icon={ArrowUp} actionName="jump" gestureRef={jumpBtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Crouch/Dive */}
      <ActionButton icon={ArrowDown} actionName="crouch" gestureRef={crouchBtnRef} simultaneousRefs={allMobileGestureRefs} />
    </View>
    <View style={styles.actionRow}>
      {/* Action 1 */}
      <ActionButton icon={Hammer} actionName="action1" gestureRef={action1BtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Action 2 */}
      <ActionButton icon={TreePine} actionName="action2" gestureRef={action2BtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Action 3 */}
      <ActionButton icon={Droplets} actionName="action3" gestureRef={action3BtnRef} simultaneousRefs={allMobileGestureRefs} />
    </View>
  </View>
));

export function UI() {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isCompact = windowWidth < 600 || windowHeight < 600;

  const gameState = useGameStore((state) => state.gameState);
  const setGameState = useGameStore((state) => state.setGameState);
  const setPlayerPosition = useGameStore((state) => state.setPlayerPosition);
  
  // React 19 RN-Web SyntheticEvent Bypass
  const playButtonRef = useRef<any>(null);

  useEffect(() => {
    if (Platform.OS === 'web' && playButtonRef.current) {
      const node = playButtonRef.current as HTMLElement;
      const handler = () => {
        if (gameState === 'start_menu') {
            const spawnZ = 15;
            const spawnX = getRiverCenter(spawnZ) + RIVER_WIDTH + 4;
            setPlayerPosition([spawnX, getTerrainHeight(spawnX, spawnZ) + 1, spawnZ]);
        }
        setGameState('playing');
      };
      node.addEventListener('click', handler);
      // Fallback for pointer environments
      node.addEventListener('pointerdown', handler);
      return () => {
        node.removeEventListener('click', handler);
        node.removeEventListener('pointerdown', handler);
      };
    }
  }, [setGameState]);
  const inventory = useGameStore((state) => state.inventory);
  const rainIntensity = useGameStore((state) => state.rainIntensity);
  const autopilot = useGameStore((state) => state.autopilot);
  const aiState = useGameStore((state) => state.aiState);
  const setAutopilot = useGameStore((state) => state.setAutopilot);
  const resetGame = useGameStore((state) => state.resetGame);
  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [saveModalMode, setSaveModalMode] = useState<'save' | 'load'>('save');
  const stats = useGameStore((state) => state.stats);
  const settings = useGameStore((state) => state.settings);
  const setSetting = useGameStore((state) => state.setSetting);
  const setQuality = useGameStore((state) => state.setQuality);

  const setVirtualJoystick = useGameStore((state) => state.setVirtualJoystick);
  const setVirtualCamera = useGameStore((state) => state.setVirtualCamera);
  const setVirtualButton = useGameStore((state) => state.setVirtualButton);
  
  const [isMobile, setIsMobile] = useState(Platform.OS !== 'web');

  useEffect(() => {
    if (Platform.OS === 'web') {
      const checkMobile = () => {
        setIsMobile(window.innerWidth <= 1024 || 'ontouchstart' in window);
      };
      checkMobile();
      window.addEventListener('resize', checkMobile);

      // Secret 'P' Hotkey to grab raw WebGL Icon Screenshot
      const handleScreenshot = (e: KeyboardEvent) => {
        if (e.key === 'p' || e.key === 'P') {
          const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
          if (canvas) {
            const dataUrl = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.download = 'icon-capture.png';
            link.href = dataUrl;
            link.click();
          }
        }
      };
      window.addEventListener('keydown', handleScreenshot);

      return () => {
        window.removeEventListener('resize', checkMobile);
        window.removeEventListener('keydown', handleScreenshot);
      };
    }
  }, []);

  const leftPanRef = useRef<GestureType | undefined>(undefined);
  const rightPanRef = useRef<GestureType | undefined>(undefined);
  const doubleTapRef = useRef<GestureType | undefined>(undefined);
  const jumpBtnRef = useRef<GestureType | undefined>(undefined);
  const crouchBtnRef = useRef<GestureType | undefined>(undefined);
  const action1BtnRef = useRef<GestureType | undefined>(undefined);
  const action2BtnRef = useRef<GestureType | undefined>(undefined);
  const action3BtnRef = useRef<GestureType | undefined>(undefined);

  const allMobileGestureRefs = useMemo(
    () => [
      leftPanRef,
      rightPanRef,
      doubleTapRef,
      jumpBtnRef,
      crouchBtnRef,
      action1BtnRef,
      action2BtnRef,
      action3BtnRef,
    ],
    []
  );

  const leftStickX = useRef(new Animated.Value(0)).current;
  const leftStickY = useRef(new Animated.Value(0)).current;
  const leftStickOpacity = useRef(new Animated.Value(0.4)).current;

  const rightStickX = useRef(new Animated.Value(0)).current;
  const rightStickY = useRef(new Animated.Value(0)).current;
  const rightStickOpacity = useRef(new Animated.Value(0.4)).current;

  const doubleTapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (doubleTapTimeoutRef.current) {
        clearTimeout(doubleTapTimeoutRef.current);
      }
    };
  }, []);

  // Left side screen pan for Movement
  const leftPan = useMemo(
    () =>
      Gesture.Pan()
        .withRef(leftPanRef)
        .simultaneousWithExternalGesture(
          ...allMobileGestureRefs.filter((r) => r !== leftPanRef)
        )
        .hitSlop({ top: 20, bottom: 20, left: 20, right: 20 })
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onBegin(() => {
          leftStickOpacity.setValue(0.9);
        })
        .onUpdate((e) => {
          // Normalize to roughly -1 to 1 based on a 100px radius
          const maxDist = 100;
          let dx = e.translationX;
          let dy = e.translationY;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > maxDist) {
            dx = (dx / dist) * maxDist;
            dy = (dy / dist) * maxDist;
          }
          leftStickX.setValue(dx);
          leftStickY.setValue(dy);
          setVirtualJoystick(dx / maxDist, dy / maxDist);
        })
        .onFinalize(() => {
          leftStickX.setValue(0);
          leftStickY.setValue(0);
          leftStickOpacity.setValue(0.4);
          setVirtualJoystick(0, 0);
        }),
    [allMobileGestureRefs, leftStickOpacity, leftStickX, leftStickY, setVirtualJoystick]
  );

  // Right side screen pan for Camera
  const rightPan = useMemo(
    () =>
      Gesture.Pan()
        .withRef(rightPanRef)
        .simultaneousWithExternalGesture(
          ...allMobileGestureRefs.filter((r) => r !== rightPanRef)
        )
        .hitSlop({ top: 20, bottom: 20, left: 20, right: 20 })
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onBegin(() => {
          rightStickOpacity.setValue(0.9);
        })
        .onUpdate((e) => {
          const maxDist = 100;
          let dx = e.translationX;
          let dy = e.translationY;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > maxDist) {
            dx = (dx / dist) * maxDist;
            dy = (dy / dist) * maxDist;
          }
          rightStickX.setValue(dx);
          rightStickY.setValue(dy);
          setVirtualCamera(dx / maxDist, dy / maxDist);
        })
        .onFinalize(() => {
          rightStickX.setValue(0);
          rightStickY.setValue(0);
          rightStickOpacity.setValue(0.4);
          setVirtualCamera(0, 0);
        }),
    [allMobileGestureRefs, rightStickOpacity, rightStickX, rightStickY, setVirtualCamera]
  );

  // Tap for jumping like a dolphin
  const doubleTapJump = useMemo(
    () =>
      Gesture.Tap()
        .withRef(doubleTapRef)
        .simultaneousWithExternalGesture(
          ...allMobileGestureRefs.filter((r) => r !== doubleTapRef)
        )
        .runOnJS(true)
        .numberOfTaps(2)
        .onStart(() => {
          if (doubleTapTimeoutRef.current) {
            clearTimeout(doubleTapTimeoutRef.current);
          }
          setVirtualButton('jump', true);
          doubleTapTimeoutRef.current = setTimeout(() => {
            setVirtualButton('jump', false);
            doubleTapTimeoutRef.current = null;
          }, 200);
        }),
    [allMobileGestureRefs, setVirtualButton]
  );

  return (
    <View style={styles.container} pointerEvents="box-none">
      {/* Start & Pause Menu Overlay */}
      {(gameState === 'start_menu' || gameState === 'paused') && (
        <ScrollView 
          style={[styles.startMenuWrapper, gameState === 'start_menu' && { backgroundColor: 'transparent' }]} 
          contentContainerStyle={[styles.startMenu, isCompact && { paddingVertical: 40 }]} 
          pointerEvents="auto"
        >
          <Text style={[styles.title, isCompact && { fontSize: 32 }]}>{gameState === 'paused' ? 'PAUSED' : 'Beavers Dam It!'}</Text>
          {gameState === 'start_menu' && <Text style={[styles.subtitle, isCompact && { fontSize: 14, marginBottom: 16 }]}>Protect the ecosystem. Build the ultimate dam.</Text>}
          
          {gameState === 'paused' && (
            <View style={[styles.menuBlocksContainer, isCompact && { flexDirection: 'column', gap: 12 }]}>
              {/* Stats Block */}
              <View style={[styles.menuCard, isCompact && { width: '100%', maxWidth: 320, padding: 12 }]}>
                <Text style={styles.menuCardTitle}>Lifetime Stats</Text>
                <Text style={styles.menuStatText}>Max Water Coverage: <Text style={styles.controlsHighlight}>{stats.maxWaterCoverage}%</Text></Text>
                <Text style={styles.menuStatText}>Mud Dug: <Text style={styles.controlsHighlight}>{stats.mudDug}</Text></Text>
                <Text style={styles.menuStatText}>Mud Patted: <Text style={styles.controlsHighlight}>{stats.mudPatted}</Text></Text>
                <Text style={styles.menuStatText}>Trees Downed: <Text style={styles.controlsHighlight}>{stats.treesDowned}</Text></Text>
                <Text style={styles.menuStatText}>Sticks Placed: <Text style={styles.controlsHighlight}>{stats.sticksPlaced}</Text></Text>
                <Text style={styles.menuStatText}>Massive Oaks Felled: <Text style={styles.controlsHighlight}>{stats.massiveTreesFelled}</Text></Text>
                <Text style={styles.menuStatText}>Snacks Eaten: <Text style={styles.controlsHighlight}>{stats.snacksEaten}</Text></Text>
              </View>

              {/* Save / Load & Settings Block */}
              <View style={[styles.menuCard, isCompact && { width: '100%', maxWidth: 320, padding: 12 }]}>
                <Text style={styles.menuCardTitle}>Settings & State</Text>
                <Pressable style={styles.settingsToggleButton} onPress={() => setSetting('showStatsOverlay', !settings.showStatsOverlay)}>
                  <Text style={styles.settingsToggleText}>
                    Perf Stats Overlay: {settings.showStatsOverlay ? 'ENABLED' : 'DISABLED'}
                  </Text>
                </Pressable>
                <View style={[styles.saveLoadRow, isCompact && { marginTop: 8 }]}>
                  <Pressable style={styles.saveLoadBtn} onPress={() => { setSaveModalMode('save'); setSaveModalVisible(true); }}>
                    <Save color="#fff" size={20} />
                    <Text style={styles.saveLoadText}>Save</Text>
                  </Pressable>
                  <Pressable style={styles.saveLoadBtn} onPress={() => { setSaveModalMode('load'); setSaveModalVisible(true); }}>
                    <FolderOpen color="#fff" size={20} />
                    <Text style={styles.saveLoadText}>Load</Text>
                  </Pressable>
                </View>
                <Pressable style={[styles.settingsToggleButton, { marginTop: 8, backgroundColor: 'rgba(239, 68, 68, 0.3)', borderColor: 'rgba(239, 68, 68, 0.5)' }]} onPress={() => resetGame()}>
                  <Text style={[styles.settingsToggleText, { color: '#f87171' }]}>
                    NEW GAME
                  </Text>
                </Pressable>

                {/* Quality Tier Controls */}
                <View style={{ marginTop: 12 }}>
                  <Text style={[styles.menuStatText, { fontWeight: 'bold', marginBottom: 4, color: '#fef3c7' }]}>Quality Tiers</Text>
                  {(['simulation', 'graphics', 'rendering'] as const).map(aspect => (
                    <View key={aspect} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6, gap: 6 }}>
                      <Text style={[styles.menuStatText, { width: 70, fontSize: 11, textTransform: 'capitalize' }]}>{aspect}</Text>
                      {(['low', 'medium', 'high'] as QualityLevel[]).map(level => {
                        const isActive = settings.quality[aspect] === level;
                        return (
                          <Pressable
                            key={level}
                            style={[{
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 4,
                              borderWidth: 1,
                              borderColor: isActive ? '#facc15' : 'rgba(255,255,255,0.2)',
                              backgroundColor: isActive ? 'rgba(250, 204, 21, 0.25)' : 'transparent',
                            }]}
                            onPress={() => setQuality(aspect, level)}
                          >
                            <Text style={{
                              color: isActive ? '#facc15' : '#9ca3af',
                              fontSize: 10,
                              fontWeight: isActive ? '800' : '600',
                              textTransform: 'uppercase',
                            }}>
                              {level === 'medium' ? 'MED' : level.toUpperCase()}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </View>

              {/* Mobile Minimap Legend when Paused */}
              {isMobile && (
                <View style={[styles.menuCard, isCompact && { width: '100%', maxWidth: 320, padding: 0 }]} pointerEvents="none">
                   <MinimapLegend />
                </View>
              )}
            </View>
          )}

          <View style={styles.startActionsContainer}>
            <Pressable 
              ref={playButtonRef}
              style={({ pressed }) => [styles.startButton, pressed && styles.startButtonPressed, isCompact && { paddingHorizontal: 32 }]}
              onPress={() => {
                if (gameState === 'start_menu') {
                    const spawnZ = 15;
                    const spawnX = getRiverCenter(spawnZ) + RIVER_WIDTH + 4;
                    setPlayerPosition([spawnX, getTerrainHeight(spawnX, spawnZ) + 1, spawnZ]);
                }
                setGameState('playing');
              }}
            >
              <Text style={[styles.startButtonText, isCompact && { fontSize: 18 }]}>{gameState === 'paused' ? 'RESUME SIMULATION' : 'Start Game'}</Text>
            </Pressable>

            {gameState === 'start_menu' && (
              <Pressable 
                style={({ pressed }) => [styles.loadButtonMain, pressed && styles.loadButtonMainPressed, isCompact && { paddingHorizontal: 32 }]}
                onPress={() => { setSaveModalMode('load'); setSaveModalVisible(true); }}
              >
                <FolderOpen color="#fff" size={24} style={{ marginRight: 8 }} />
                <Text style={[styles.loadButtonMainText, isCompact && { fontSize: 18 }]}>Load Game</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      )}

      {/* Main Game UI Overlay */}
      {gameState === 'playing' && (
        <View style={styles.hudContainer} pointerEvents="box-none">
          {/* Mobile Gesture Overlay */}
          {isMobile && (
            <MobileGestureOverlay
              doubleTapJump={doubleTapJump}
              leftPan={leftPan}
              rightPan={rightPan}
              leftStickX={leftStickX}
              leftStickY={leftStickY}
              leftStickOpacity={leftStickOpacity}
              rightStickX={rightStickX}
              rightStickY={rightStickY}
              rightStickOpacity={rightStickOpacity}
            />
          )}

      {/* Crosshair */}
      <View style={styles.crosshair} pointerEvents="none" />

      {/* HUD: Inventory & Environment */}
      {gameState === 'playing' && (
        <View style={styles.hudTopLeft} pointerEvents="box-none">
          <View style={styles.statsBox}>
            <View style={styles.statRow}>
              <TreePine color="#d97706" size={24} />
              <Text style={styles.statText}>{inventory.sticks}</Text>
            </View>
            <View style={styles.statRow}>
              <Droplets color="#78350f" size={24} />
              <Text style={styles.statText}>{inventory.mud}</Text>
            </View>
            <View style={styles.statRow}>
              <Leaf color="#2ecc71" size={24} />
              <Text style={styles.statText}>{stats.snacksEaten}</Text>
            </View>
            <View style={[styles.statRow, styles.borderLeft]}>
              <CloudRain color={rainIntensity > 0 ? '#60a5fa' : '#6b7280'} size={24} />
              <Text style={styles.statText}>{Math.round(rainIntensity * 100)}%</Text>
            </View>
            <Pressable 
              style={[styles.statRow, styles.borderLeft]} 
              onPress={() => setAutopilot(!autopilot)}
            >
              <Bot color={autopilot ? "#facc15" : "#9ca3af"} size={24} />
            </Pressable>
            <Pressable 
              style={[styles.statRow, styles.borderLeft, { marginRight: 0 }]} 
              onPress={() => setGameState('paused')}
            >
              <Settings color="#9ca3af" size={24} />
            </Pressable>
          </View>
          
          {/* AI Thoughts Overlay */}
          {autopilot && (
            <View style={{ marginTop: 8, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Bot color="#facc15" size={16} />
              <Text style={{ color: '#facc15', fontSize: 13, fontWeight: 'bold', fontStyle: 'italic' }}>{aiState}</Text>
            </View>
          )}
        </View>
      )}

      {/* Action Buttons Overlay for Mobile specific interactions */}
      {isMobile && (
        <MobileActionsOverlay
          jumpBtnRef={jumpBtnRef}
          crouchBtnRef={crouchBtnRef}
          action1BtnRef={action1BtnRef}
          action2BtnRef={action2BtnRef}
          action3BtnRef={action3BtnRef}
          allMobileGestureRefs={allMobileGestureRefs}
        />
      )}

      {/* Desktop Controls Helper */}
      {!isMobile && (
        <View style={styles.desktopControls} pointerEvents="none">
          <Text style={styles.controlsTitle}>Controls</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>WASD</Text> - Move</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>Arrows</Text> - Rotate</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>+/-</Text> - Rain</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>SPACE</Text> - Jump</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>E</Text> - Collect</Text>
          <Text style={styles.controlsText}><Text style={styles.controlsHighlight}>F/G</Text> - Place Stick/Mud</Text>
        </View>
      )}

      {/* Map & Gauge */}
      <ElevationGauge />
      <Minimap />
        </View>
      )}
      {/* Save/Load Modal */}
      <SaveLoadModal
        visible={saveModalVisible}
        mode={saveModalMode}
        onClose={() => setSaveModalVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 10,
  },
  hudContainer: {
    ...StyleSheet.absoluteFillObject,
  },
  startMenuWrapper: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(56, 189, 248, 0.85)', // translucent sky blue
    zIndex: 100,
  },
  startMenu: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  title: {
    fontSize: 48,
    fontWeight: '900',
    color: '#fff',
    textShadowColor: 'rgba(0,0,0,0.3)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 8,
    marginBottom: 8,
    textAlign: 'center'
  },
  subtitle: {
    fontSize: 18,
    color: '#0284c7', // darker blue
    fontWeight: '600',
    marginBottom: 32,
    textAlign: 'center'
  },
  menuBlocksContainer: {
    flexDirection: 'row',
    gap: 24,
    marginBottom: 32,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  menuCard: {
    backgroundColor: 'rgba(0,0,0,0.4)',
    padding: 20,
    borderRadius: 16,
    width: 250,
  },
  menuCardTitle: {
    color: '#fef3c7',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.2)',
    paddingBottom: 8,
  },
  menuStatText: {
    color: '#fff',
    fontSize: 14,
    marginBottom: 6,
  },
  saveLoadRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
  },
  saveLoadBtn: {
    flex: 1,
    backgroundColor: 'rgba(56, 189, 248, 0.3)',
    borderRadius: 8,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)'
  },
  saveLoadText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14
  },
  settingsToggleButton: {
    backgroundColor: 'rgba(245, 158, 11, 0.3)',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.5)'
  },
  settingsToggleText: {
    color: '#facc15',
    fontWeight: 'bold',
    fontSize: 12
  },
  startButton: {
    backgroundColor: '#16a34a', // lush green
    paddingHorizontal: 48,
    paddingVertical: 16,
    borderRadius: 32,
    shadowColor: '#000',
    shadowRadius: 6,
    marginBottom: 24,
    ...Platform.select({
      web: { zIndex: 9999, cursor: 'pointer' } as any,
    }),
  },
  startButtonPressed: {
    backgroundColor: '#15803d', // darker green
    transform: [{ scale: 0.95 }]
  },
  startButtonText: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: 2,
  },
  startActionsContainer: {
    flexDirection: 'column',
    gap: 16,
    alignItems: 'center',
    marginBottom: 24,
  },
  loadButtonMain: {
    backgroundColor: 'rgba(2, 132, 199, 0.9)', // nice blue
    paddingHorizontal: 40,
    paddingVertical: 14,
    borderRadius: 32,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    ...Platform.select({
      web: { cursor: 'pointer' } as any,
    }),
  },
  loadButtonMainPressed: {
    backgroundColor: 'rgba(3, 105, 161, 0.9)',
    transform: [{ scale: 0.95 }]
  },
  loadButtonMainText: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 1,
  },
  loadButton: {
    padding: 12,
  },
  loadButtonText: {
    color: '#e0f2fe',
    fontSize: 16,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  gestureOverlay: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    zIndex: 1, // Be behind explicit buttons
  },
  touchHalf: {
    flex: 1,
    height: '100%',
  },
  crosshair: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 6,
    height: 6,
    marginLeft: -3,
    marginTop: -3,
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
    borderRadius: 3,
  },
  hudTopLeft: {
    position: 'absolute',
    top: 16,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
    pointerEvents: 'box-none'
  },
  statsBox: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 16,
  },
  borderLeft: {
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255, 255, 255, 0.2)',
    paddingLeft: 16,
    marginRight: 0,
  },
  statText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: 'bold',
    marginLeft: 6,
  },
  mobileActionsRight: {
    position: 'absolute',
    bottom: 180, // Moved up to clear joystick
    right: 40,
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 12,
    zIndex: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  actionButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionButtonPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  actionButtonPressedOverlay: {
    borderRadius: 32,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  desktopControls: {
    position: 'absolute',
    bottom: 40,
    left: 40,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 16,
    borderRadius: 8,
  },
  controlsTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  controlsText: {
    color: '#fff',
    fontSize: 12,
    marginBottom: 4,
    opacity: 0.8,
  },
  controlsHighlight: {
    color: '#facc15', // yellow-400
  },
  joystickBase: {
    position: 'absolute',
    bottom: 40,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  joystickLeft: {
    left: 40,
  },
  joystickRight: {
    right: 40,
  },
  joystickNub: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: 'rgba(255, 255, 255, 0.8)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
  },
});

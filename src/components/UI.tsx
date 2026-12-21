import React, { useEffect, useState, useRef, useMemo } from 'react';
import { View, Text, StyleSheet, Platform, Pressable, ScrollView, useWindowDimensions, Animated } from 'react-native';
import { useGameStore } from '../store';
import { Hammer, Droplets, TreePine, Download, Upload, CloudRain, ArrowUp, ArrowDown, Settings, Save, FolderOpen, Leaf, Bot, Bird } from 'lucide-react-native';
import { getTerrainHeight, getRiverCenter, RIVER_WIDTH } from '../utils/terrain';
import { QualityLevel } from '../utils/qualityTier';
import { Minimap, MinimapLegend } from './Minimap';
import { ElevationGauge } from './ElevationGauge';
import { Gesture, GestureDetector, GestureType } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SaveLoadModal } from './SaveLoadModal';
import { WatershedNewsOverlay } from './WatershedNewsOverlay';
import { BirdRideOverlay } from './BirdRideOverlay';

type ActionButtonName = 'jump' | 'crouch' | 'action1' | 'action2' | 'action3';

const ActionButton = React.memo(({
  icon: Icon,
  actionName,
  label,
  compact = false,
  gestureRef,
  simultaneousRefs,
}: {
  icon: any;
  actionName: ActionButtonName;
  label: string;
  compact?: boolean;
  gestureRef?: React.MutableRefObject<GestureType | undefined>;
  simultaneousRefs?: React.MutableRefObject<GestureType | undefined>[];
}) => {
  const setVirtualButton = useGameStore((state) => state.setVirtualButton);
  const pressedOpacity = useRef(new Animated.Value(0)).current;
  const activeTouchIdRef = useRef<number | null>(null);

  const gesture = useMemo(() => {
    const pressDown = () => {
      pressedOpacity.setValue(1);
      setVirtualButton(actionName, true);
    };
    const releaseUp = () => {
      activeTouchIdRef.current = null;
      pressedOpacity.setValue(0);
      setVirtualButton(actionName, false);
    };

    const pan = Gesture.Pan()
      .runOnJS(true)
      .maxPointers(1)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onTouchesDown((e) => {
        if (activeTouchIdRef.current === null && e.changedTouches.length > 0) {
          activeTouchIdRef.current = e.changedTouches[0].id;
          pressDown();
        }
      })
      .onTouchesUp((e) => {
        if (
          activeTouchIdRef.current !== null &&
          e.changedTouches.some((t) => t.id === activeTouchIdRef.current)
        ) {
          releaseUp();
        }
      })
      .onTouchesCancelled((e) => {
        if (
          activeTouchIdRef.current !== null &&
          e.changedTouches.some((t) => t.id === activeTouchIdRef.current)
        ) {
          releaseUp();
        }
      })
      .onBegin(() => {
        if (activeTouchIdRef.current === null) {
          pressDown();
        }
      })
      .onFinalize(() => {
        releaseUp();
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
      <View
        style={[
          styles.actionButton,
          compact && styles.actionButtonCompact,
        ]}
        pointerEvents="auto"
        accessibilityLabel={label}
      >
        <Animated.View
          style={[StyleSheet.absoluteFill, styles.actionButtonPressedOverlay, { opacity: pressedOpacity }]}
          pointerEvents="none"
        />
        <Icon color="#fff" size={compact ? 24 : 24} />
        {!compact && <Text style={styles.actionLabel}>{label}</Text>}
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
  compact = false,
  safeLeft = 0,
  safeRight = 0,
  safeBottom = 0,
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
  compact?: boolean;
  safeLeft?: number;
  safeRight?: number;
  safeBottom?: number;
}) => (
  <View style={styles.gestureOverlay} pointerEvents="box-none">
    <GestureDetector gesture={doubleTapJump}>
      <View style={StyleSheet.absoluteFill} pointerEvents="auto" />
    </GestureDetector>

    {/* Static Left Joystick */}
    <GestureDetector gesture={leftPan}>
      <View
        style={[
          styles.joystickBase,
          styles.joystickLeft,
          compact && styles.joystickBaseCompact,
          { left: (compact ? 18 : 40) + safeLeft, bottom: (compact ? 14 : 40) + safeBottom },
        ]}
        pointerEvents="auto"
      >
        <Animated.View
          style={[
            styles.joystickNub,
            compact && styles.joystickNubCompact,
            { transform: [{ translateX: leftStickX }, { translateY: leftStickY }], opacity: leftStickOpacity },
          ]}
          pointerEvents="none"
        />
      </View>
    </GestureDetector>

    {/* Static Right Joystick */}
    <GestureDetector gesture={rightPan}>
      <View
        style={[
          styles.joystickBase,
          styles.joystickRight,
          compact && styles.joystickBaseCompact,
          { right: (compact ? 18 : 40) + safeRight, bottom: (compact ? 14 : 40) + safeBottom },
        ]}
        pointerEvents="auto"
      >
        <Animated.View
          style={[
            styles.joystickNub,
            compact && styles.joystickNubCompact,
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
  compact = false,
  safeRight = 0,
  safeBottom = 0,
}: {
  jumpBtnRef: React.MutableRefObject<GestureType | undefined>;
  crouchBtnRef: React.MutableRefObject<GestureType | undefined>;
  action1BtnRef: React.MutableRefObject<GestureType | undefined>;
  action2BtnRef: React.MutableRefObject<GestureType | undefined>;
  action3BtnRef: React.MutableRefObject<GestureType | undefined>;
  allMobileGestureRefs: React.MutableRefObject<GestureType | undefined>[];
  compact?: boolean;
  safeRight?: number;
  safeBottom?: number;
}) => (
  <View
    style={[
      styles.mobileActionsRight,
      {
        right: (compact ? 18 : 40) + safeRight,
        bottom: (compact ? 124 : 180) + safeBottom,
        gap: compact ? 8 : 12,
      },
    ]}
    pointerEvents="box-none"
  >
    <View style={[styles.actionRow, compact && { gap: 8 }]}>
      {/* Jump */}
      <ActionButton icon={ArrowUp} actionName="jump" label="Jump" compact={compact} gestureRef={jumpBtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Crouch/Dive */}
      <ActionButton icon={ArrowDown} actionName="crouch" label="Slow" compact={compact} gestureRef={crouchBtnRef} simultaneousRefs={allMobileGestureRefs} />
    </View>
    <View style={[styles.actionRow, compact && { gap: 8 }]}>
      {/* Action 1 */}
      <ActionButton icon={Hammer} actionName="action1" label="Act" compact={compact} gestureRef={action1BtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Action 2 */}
      <ActionButton icon={TreePine} actionName="action2" label="Stick" compact={compact} gestureRef={action2BtnRef} simultaneousRefs={allMobileGestureRefs} />
      {/* Action 3 */}
      <ActionButton icon={Droplets} actionName="action3" label="Mud" compact={compact} gestureRef={action3BtnRef} simultaneousRefs={allMobileGestureRefs} />
    </View>
  </View>
));

export function UI() {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = windowWidth < 600 || windowHeight < 600;
  const isShortLandscape = windowHeight < 500;
  // Guarantee clearance from Android 3-button system navigation bar in landscape
  const safeLeft = Math.max(insets.left, 0);
  const safeRight = Math.max(insets.right, Platform.OS === 'android' ? 52 : 0);
  const safeBottom = Math.max(insets.bottom, 0);

  const gameState = useGameStore((state) => state.gameState);
  const setGameState = useGameStore((state) => state.setGameState);
  const startReport = useGameStore((state) => state.startReport);
  const startBirdRide = useGameStore((state) => state.startBirdRide);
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
  const setRainIntensity = useGameStore((state) => state.setRainIntensity);
  const autopilot = useGameStore((state) => state.autopilot);
  const aiState = useGameStore((state) => state.aiState);
  const setAutopilot = useGameStore((state) => state.setAutopilot);
  const resetGame = useGameStore((state) => state.resetGame);
  const [saveModalVisible, setSaveModalVisible] = useState(false);
  const [saveModalMode, setSaveModalMode] = useState<'save' | 'load'>('save');
  const [confirmNewGame, setConfirmNewGame] = useState(false);

  useEffect(() => {
    if (gameState !== 'paused') {
      setConfirmNewGame(false);
    }
  }, [gameState]);

  const cycleRainIntensity = () => {
    const steps = [0, 0.4, 0.8, 1.0];
    const next = steps.find((v) => v > rainIntensity + 0.05) ?? 0;
    setRainIntensity(next);
  };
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
  const leftTouchRef = useRef<{ id: number; anchorX: number; anchorY: number } | null>(null);

  const rightStickX = useRef(new Animated.Value(0)).current;
  const rightStickY = useRef(new Animated.Value(0)).current;
  const rightStickOpacity = useRef(new Animated.Value(0.4)).current;
  const rightTouchRef = useRef<{ id: number; anchorX: number; anchorY: number } | null>(null);

  // Keep layout compactness in a ref so memoized gesture objects keep stable handlerTags
  const isShortLandscapeRef = useRef(isShortLandscape);
  isShortLandscapeRef.current = isShortLandscape;

  const doubleTapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (doubleTapTimeoutRef.current) {
        clearTimeout(doubleTapTimeoutRef.current);
      }
    };
  }, []);

  // Reset all virtual controls whenever leaving 'playing' (prevents frozen sticks across pause/bird_ride)
  useEffect(() => {
    if (gameState !== 'playing') {
      leftTouchRef.current = null;
      rightTouchRef.current = null;
      leftStickX.setValue(0);
      leftStickY.setValue(0);
      leftStickOpacity.setValue(0.4);
      rightStickX.setValue(0);
      rightStickY.setValue(0);
      rightStickOpacity.setValue(0.4);
      setVirtualJoystick(0, 0);
      setVirtualCamera(0, 0);
      setVirtualButton('jump', false);
      setVirtualButton('crouch', false);
      setVirtualButton('action1', false);
      setVirtualButton('action2', false);
      setVirtualButton('action3', false);
    }
  }, [
    gameState,
    leftStickOpacity,
    leftStickX,
    leftStickY,
    rightStickOpacity,
    rightStickX,
    rightStickY,
    setVirtualButton,
    setVirtualCamera,
    setVirtualJoystick,
  ]);

  // Left side screen pan for Movement (strict per-pointer-ID tracking avoids Android RNGH multi-pointer offset interference)
  const leftPan = useMemo(() => {
    const applyLeftDelta = (rawDx: number, rawDy: number) => {
      const compact = isShortLandscapeRef.current;
      const maxDist = compact ? 54 : 100;
      const visualMax = compact ? 34 : 50;
      let dx = rawDx;
      let dy = rawDy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > maxDist) {
        dx = (dx / dist) * maxDist;
        dy = (dy / dist) * maxDist;
      }
      const normX = dx / maxDist;
      const normY = dy / maxDist;
      leftStickX.setValue(normX * visualMax);
      leftStickY.setValue(normY * visualMax);
      setVirtualJoystick(normX, normY);
    };

    const resetLeft = () => {
      leftTouchRef.current = null;
      leftStickX.setValue(0);
      leftStickY.setValue(0);
      leftStickOpacity.setValue(0.4);
      setVirtualJoystick(0, 0);
    };

    return Gesture.Pan()
      .withRef(leftPanRef)
      .simultaneousWithExternalGesture(
        ...allMobileGestureRefs.filter((r) => r !== leftPanRef)
      )
      .maxPointers(1)
      .hitSlop({ top: 8, bottom: 14, left: 16, right: 16 })
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onTouchesDown((e) => {
        if (leftTouchRef.current === null && e.changedTouches.length > 0) {
          const t = e.changedTouches[0];
          leftTouchRef.current = { id: t.id, anchorX: t.x, anchorY: t.y };
          leftStickOpacity.setValue(0.9);
        }
      })
      .onTouchesMove((e) => {
        const tracked = leftTouchRef.current;
        if (!tracked) return;
        const match = e.allTouches.find((t) => t.id === tracked.id);
        if (!match) return;
        applyLeftDelta(match.x - tracked.anchorX, match.y - tracked.anchorY);
      })
      .onTouchesUp((e) => {
        const tracked = leftTouchRef.current;
        if (tracked && e.changedTouches.some((t) => t.id === tracked.id)) {
          resetLeft();
        }
      })
      .onTouchesCancelled((e) => {
        const tracked = leftTouchRef.current;
        if (tracked && e.changedTouches.some((t) => t.id === tracked.id)) {
          resetLeft();
        }
      })
      .onBegin(() => {
        leftStickOpacity.setValue(0.9);
      })
      .onUpdate((e) => {
        // Fallback when raw touch events aren't fired (e.g. web mouse or unit tests)
        if (leftTouchRef.current !== null) return;
        applyLeftDelta(e.translationX, e.translationY);
      })
      .onFinalize(() => {
        resetLeft();
      });
  }, [allMobileGestureRefs, leftStickOpacity, leftStickX, leftStickY, setVirtualJoystick]);

  // Right side screen pan for Camera (strict per-pointer-ID tracking avoids Android RNGH multi-pointer offset interference)
  const rightPan = useMemo(() => {
    const applyRightDelta = (rawDx: number, rawDy: number) => {
      const compact = isShortLandscapeRef.current;
      const maxDist = compact ? 54 : 100;
      const visualMax = compact ? 34 : 50;
      let dx = rawDx;
      let dy = rawDy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > maxDist) {
        dx = (dx / dist) * maxDist;
        dy = (dy / dist) * maxDist;
      }
      const normX = dx / maxDist;
      const normY = dy / maxDist;
      rightStickX.setValue(normX * visualMax);
      rightStickY.setValue(normY * visualMax);
      setVirtualCamera(normX, normY);
    };

    const resetRight = () => {
      rightTouchRef.current = null;
      rightStickX.setValue(0);
      rightStickY.setValue(0);
      rightStickOpacity.setValue(0.4);
      setVirtualCamera(0, 0);
    };

    return Gesture.Pan()
      .withRef(rightPanRef)
      .simultaneousWithExternalGesture(
        ...allMobileGestureRefs.filter((r) => r !== rightPanRef)
      )
      .maxPointers(1)
      .hitSlop({ top: 8, bottom: 14, left: 16, right: 16 })
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onTouchesDown((e) => {
        if (rightTouchRef.current === null && e.changedTouches.length > 0) {
          const t = e.changedTouches[0];
          rightTouchRef.current = { id: t.id, anchorX: t.x, anchorY: t.y };
          rightStickOpacity.setValue(0.9);
        }
      })
      .onTouchesMove((e) => {
        const tracked = rightTouchRef.current;
        if (!tracked) return;
        const match = e.allTouches.find((t) => t.id === tracked.id);
        if (!match) return;
        applyRightDelta(match.x - tracked.anchorX, match.y - tracked.anchorY);
      })
      .onTouchesUp((e) => {
        const tracked = rightTouchRef.current;
        if (tracked && e.changedTouches.some((t) => t.id === tracked.id)) {
          resetRight();
        }
      })
      .onTouchesCancelled((e) => {
        const tracked = rightTouchRef.current;
        if (tracked && e.changedTouches.some((t) => t.id === tracked.id)) {
          resetRight();
        }
      })
      .onBegin(() => {
        rightStickOpacity.setValue(0.9);
      })
      .onUpdate((e) => {
        // Fallback when raw touch events aren't fired (e.g. web mouse or unit tests)
        if (rightTouchRef.current !== null) return;
        applyRightDelta(e.translationX, e.translationY);
      })
      .onFinalize(() => {
        resetRight();
      });
  }, [allMobileGestureRefs, rightStickOpacity, rightStickX, rightStickY, setVirtualCamera]);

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
        .maxDuration(250)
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
          style={[
            styles.startMenuWrapper,
            gameState === 'start_menu' && { backgroundColor: 'transparent' },
            gameState === 'paused' && { backgroundColor: 'rgba(8, 13, 24, 0.92)' },
          ]} 
          contentContainerStyle={[
            styles.startMenu,
            isCompact && { paddingVertical: 40 },
            isShortLandscape && gameState === 'paused' && { paddingVertical: 10, paddingHorizontal: 14 },
          ]} 
          pointerEvents="auto"
        >
          <Text style={[
            styles.title,
            isCompact && { fontSize: 32 },
            isShortLandscape && gameState === 'paused' && { fontSize: 22, marginBottom: 6 },
          ]}>
            {gameState === 'paused' ? 'PAUSED' : 'Beavers Dam It!'}
          </Text>
          {gameState === 'start_menu' && <Text style={[styles.subtitle, isCompact && { fontSize: 14, marginBottom: 16 }]}>Protect the ecosystem. Build the ultimate dam.</Text>}
          
          {gameState === 'paused' && (
            <View style={[
              styles.menuBlocksContainer,
              isCompact && !isShortLandscape && { flexDirection: 'column', gap: 12 },
              isShortLandscape && {
                flexDirection: 'row',
                flexWrap: 'nowrap',
                alignItems: 'stretch',
                gap: 12,
                marginBottom: 10,
                width: '100%',
                maxWidth: 680,
              },
            ]}>
              {/* Stats Block */}
              <View style={[
                styles.menuCard,
                isCompact && !isShortLandscape && { width: '100%', maxWidth: 320, padding: 12 },
                isShortLandscape && { flex: 1, width: undefined, padding: 10 },
              ]}>
                <Text style={[styles.menuCardTitle, isShortLandscape && { fontSize: 13, marginBottom: 6, paddingBottom: 4 }]}>Lifetime Stats</Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Max Water Coverage: <Text style={styles.controlsHighlight}>{stats.maxWaterCoverage}%</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Mud Dug: <Text style={styles.controlsHighlight}>{stats.mudDug}</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Mud Patted: <Text style={styles.controlsHighlight}>{stats.mudPatted}</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Trees Downed: <Text style={styles.controlsHighlight}>{stats.treesDowned}</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Sticks Placed: <Text style={styles.controlsHighlight}>{stats.sticksPlaced}</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 3 }]}>Massive Oaks Felled: <Text style={styles.controlsHighlight}>{stats.massiveTreesFelled}</Text></Text>
                <Text style={[styles.menuStatText, isShortLandscape && { fontSize: 11, marginBottom: 0 }]}>Snacks Eaten: <Text style={styles.controlsHighlight}>{stats.snacksEaten}</Text></Text>
              </View>

              {/* Save / Load & Settings Block */}
              <View style={[
                styles.menuCard,
                isCompact && !isShortLandscape && { width: '100%', maxWidth: 320, padding: 12 },
                isShortLandscape && { flex: 1.2, width: undefined, padding: 10 },
              ]}>
                <Text style={[styles.menuCardTitle, isShortLandscape && { fontSize: 13, marginBottom: 6, paddingBottom: 4 }]}>Settings & State</Text>
                <Pressable style={[styles.settingsToggleButton, isShortLandscape && { padding: 7 }]} onPress={() => setSetting('showStatsOverlay', !settings.showStatsOverlay)}>
                  <Text style={[styles.settingsToggleText, isShortLandscape && { fontSize: 11 }]}>
                    Perf Stats Overlay: {settings.showStatsOverlay ? 'ENABLED' : 'DISABLED'}
                  </Text>
                </Pressable>
                <View style={[styles.saveLoadRow, isCompact && { marginTop: 6 }, isShortLandscape && { gap: 8 }]}>
                  <Pressable style={[styles.saveLoadBtn, isShortLandscape && { padding: 7 }]} onPress={() => { setSaveModalMode('save'); setSaveModalVisible(true); }}>
                    <Save color="#fff" size={isShortLandscape ? 16 : 20} />
                    <Text style={[styles.saveLoadText, isShortLandscape && { fontSize: 12 }]}>Save</Text>
                  </Pressable>
                  <Pressable style={[styles.saveLoadBtn, isShortLandscape && { padding: 7 }]} onPress={() => { setSaveModalMode('load'); setSaveModalVisible(true); }}>
                    <FolderOpen color="#fff" size={isShortLandscape ? 16 : 20} />
                    <Text style={[styles.saveLoadText, isShortLandscape && { fontSize: 12 }]}>Load</Text>
                  </Pressable>
                </View>
                <Pressable
                  style={[
                    styles.settingsToggleButton,
                    {
                      marginTop: isShortLandscape ? 6 : 8,
                      padding: isShortLandscape ? 7 : 10,
                      backgroundColor: confirmNewGame ? 'rgba(220, 38, 38, 0.55)' : 'rgba(239, 68, 68, 0.3)',
                      borderColor: confirmNewGame ? '#f87171' : 'rgba(239, 68, 68, 0.5)',
                    },
                  ]}
                  onPress={() => {
                    if (!confirmNewGame) {
                      setConfirmNewGame(true);
                    } else {
                      setConfirmNewGame(false);
                      resetGame();
                    }
                  }}
                >
                  <Text style={[styles.settingsToggleText, { color: confirmNewGame ? '#fef2f2' : '#f87171' }, isShortLandscape && { fontSize: 11 }]}>
                    {confirmNewGame ? '⚠️ CONFIRM NEW?' : 'NEW GAME'}
                  </Text>
                </Pressable>

                {/* Quality Tier Controls */}
                <View style={{ marginTop: isShortLandscape ? 6 : 12 }}>
                  <Text style={[styles.menuStatText, { fontWeight: 'bold', marginBottom: 4, color: '#fef3c7' }, isShortLandscape && { fontSize: 11 }]}>Quality Tiers</Text>
                  {(['simulation', 'graphics', 'rendering'] as const).map(aspect => (
                    <View key={aspect} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: isShortLandscape ? 4 : 6, gap: 6 }}>
                      <Text style={[styles.menuStatText, { width: 68, fontSize: 11, marginBottom: 0, textTransform: 'capitalize' }]}>{aspect}</Text>
                      {(['low', 'medium', 'high'] as QualityLevel[]).map(level => {
                        const isActive = settings.quality[aspect] === level;
                        return (
                          <Pressable
                            key={level}
                            style={[{
                              minHeight: 34,
                              justifyContent: 'center',
                              alignItems: 'center',
                              paddingHorizontal: 10,
                              paddingVertical: 4,
                              borderRadius: 6,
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

              {/* Mobile Minimap Legend when Paused (hidden in compact 2-col landscape so Resume fits without scroll) */}
              {isMobile && !isShortLandscape && (
                <View style={[styles.menuCard, isCompact && { width: '100%', maxWidth: 320, padding: 0 }]} pointerEvents="none">
                   <MinimapLegend />
                </View>
              )}
            </View>
          )}

          <View style={[styles.startActionsContainer, isShortLandscape && gameState === 'paused' && { marginBottom: 4, gap: 8 }]}>
            <Pressable 
              ref={playButtonRef}
              style={({ pressed }) => [
                styles.startButton,
                pressed && styles.startButtonPressed,
                isCompact && { paddingHorizontal: 32 },
                isShortLandscape && gameState === 'paused' && { paddingHorizontal: 28, paddingVertical: 10, marginBottom: 0 },
              ]}
              onPress={() => {
                setConfirmNewGame(false);
                if (gameState === 'start_menu') {
                    const spawnZ = 15;
                    const spawnX = getRiverCenter(spawnZ) + RIVER_WIDTH + 4;
                    setPlayerPosition([spawnX, getTerrainHeight(spawnX, spawnZ) + 1, spawnZ]);
                }
                setGameState('playing');
              }}
            >
              <Text style={[
                styles.startButtonText,
                isCompact && { fontSize: 18 },
                isShortLandscape && gameState === 'paused' && { fontSize: 15, letterSpacing: 1.5 },
              ]}>
                {gameState === 'paused' ? 'RESUME SIMULATION' : 'Start Game'}
              </Text>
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
              compact={isShortLandscape}
              safeLeft={safeLeft}
              safeRight={safeRight}
              safeBottom={safeBottom}
            />
          )}

      {/* Crosshair */}
      <View style={styles.crosshair} pointerEvents="none" />

      {/* HUD: Inventory & Environment */}
      {gameState === 'playing' && (
        <View style={[styles.hudTopLeft, isShortLandscape && { top: 6 }]} pointerEvents="box-none">
          <View style={[styles.statsBox, isShortLandscape && { paddingVertical: 4, paddingHorizontal: 8 }]}>
            <View style={[styles.statRow, isShortLandscape && { marginRight: 10 }]}>
              <TreePine color="#d97706" size={isShortLandscape ? 20 : 24} />
              <Text style={[styles.statText, isShortLandscape && { fontSize: 15 }]}>{inventory.sticks}</Text>
            </View>
            <View style={[styles.statRow, isShortLandscape && { marginRight: 10 }]}>
              <Droplets color="#78350f" size={isShortLandscape ? 20 : 24} />
              <Text style={[styles.statText, isShortLandscape && { fontSize: 15 }]}>{inventory.mud}</Text>
            </View>
            <View style={[styles.statRow, isShortLandscape && { marginRight: 10 }]}>
              <Leaf color="#2ecc71" size={isShortLandscape ? 20 : 24} />
              <Text style={[styles.statText, isShortLandscape && { fontSize: 15 }]}>{stats.snacksEaten}</Text>
            </View>
            <Pressable
              style={[
                styles.statRow,
                styles.borderLeft,
                styles.hudTouchBtn,
                isShortLandscape && { paddingLeft: 10, paddingRight: 6 },
                rainIntensity > 0 && styles.rainPillActive,
              ]}
              onPress={cycleRainIntensity}
              accessibilityLabel="Cycle Rain Intensity"
            >
              <CloudRain color={rainIntensity > 0 ? '#60a5fa' : '#9ca3af'} size={isShortLandscape ? 20 : 24} />
              <Text style={[styles.statText, isShortLandscape && { fontSize: 14 }]}>{Math.round(rainIntensity * 100)}%</Text>
            </Pressable>
            <Pressable 
              style={[styles.statRow, styles.borderLeft, styles.hudTouchBtn, isShortLandscape && { paddingLeft: 8, paddingRight: 4 }]} 
              onPress={() => setAutopilot(!autopilot)}
              accessibilityLabel="Toggle Beaver Autopilot"
            >
              <Bot color={autopilot ? "#facc15" : "#9ca3af"} size={isShortLandscape ? 20 : 24} />
            </Pressable>
            <Pressable 
              style={[styles.statRow, styles.borderLeft, styles.hudTouchBtn, isShortLandscape && { paddingLeft: 8, paddingRight: 4 }]} 
              onPress={() => startReport()}
              accessibilityLabel="Watershed Report Broadcast"
            >
              <Text style={{ fontSize: isShortLandscape ? 16 : 18 }}>📺</Text>
            </Pressable>
            <Pressable 
              style={[styles.statRow, styles.borderLeft, styles.hudTouchBtn, isShortLandscape && { paddingLeft: 8, paddingRight: 4 }]} 
              onPress={() => startBirdRide()}
              accessibilityLabel="Bird Ride-Along Camera"
            >
              <Bird color="#7dd3fc" size={isShortLandscape ? 20 : 24} />
            </Pressable>
            <Pressable 
              style={[styles.statRow, styles.borderLeft, styles.hudTouchBtn, { marginRight: 0 }, isShortLandscape && { paddingLeft: 8, paddingRight: 2 }]} 
              onPress={() => setGameState('paused')}
              accessibilityLabel="Pause and Settings"
            >
              <Settings color="#9ca3af" size={isShortLandscape ? 20 : 24} />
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
          compact={isShortLandscape}
          safeRight={safeRight}
          safeBottom={safeBottom}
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
      {/* BNN Watershed News Broadcast Overlay */}
      <WatershedNewsOverlay />

      {/* Zen AI-Bird Ride-Along Overlay */}
      <BirdRideOverlay />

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
  hudTouchBtn: {
    minWidth: 38,
    minHeight: 38,
    justifyContent: 'center',
    paddingRight: 8,
    borderRadius: 6,
  },
  rainPillActive: {
    backgroundColor: 'rgba(59, 130, 246, 0.22)',
    borderColor: 'rgba(96, 165, 250, 0.45)',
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
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionButtonCompact: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  actionLabel: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '800',
    marginTop: 1,
    letterSpacing: 0.3,
  },
  actionLabelCompact: {
    fontSize: 8,
    marginTop: 0,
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
  joystickBaseCompact: {
    bottom: 14,
    width: 92,
    height: 92,
    borderRadius: 46,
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
  joystickNubCompact: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
});

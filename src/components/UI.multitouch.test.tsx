import React from 'react';

process.env.RNTL_SKIP_DEPS_CHECK = 'true';
// Eagerly resolve Expo winter globals before Jest 30 environment teardown
for (const key of [
  'TextDecoder',
  'TextDecoderStream',
  'TextEncoderStream',
  'URL',
  'URLSearchParams',
  '__ExpoImportMetaRegistry',
  'structuredClone',
]) {
  try {
    // eslint-disable-next-line no-unused-expressions
    (globalThis as any)[key];
  } catch {}
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { render, act } = require('@testing-library/react-native');

jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

jest.mock('lucide-react-native', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockIcon = (props: any) => React.createElement(View, props);
  return {
    Hammer: MockIcon,
    Droplets: MockIcon,
    TreePine: MockIcon,
    Download: MockIcon,
    Upload: MockIcon,
    CloudRain: MockIcon,
    ArrowUp: MockIcon,
    ArrowDown: MockIcon,
    Settings: MockIcon,
    Save: MockIcon,
    FolderOpen: MockIcon,
    Leaf: MockIcon,
    Bot: MockIcon,
    Bird: MockIcon,
    Sun: MockIcon,
    Moon: MockIcon,
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaProvider: ({ children }: any) => children,
}));

jest.mock('./WatershedNewsOverlay', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    WatershedNewsOverlay: () => React.createElement(View, { testID: 'watershed-news-overlay' }),
  };
});

jest.mock('./BirdRideOverlay', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    BirdRideOverlay: () => React.createElement(View, { testID: 'bird-ride-overlay' }),
  };
});

jest.mock('./Minimap', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    Minimap: () => React.createElement(View, { testID: 'minimap' }),
    MinimapLegend: () => React.createElement(View, { testID: 'minimap-legend' }),
    captureMinimapThumbnail: jest.fn(() => 'mock'),
  };
});

jest.mock('./ElevationGauge', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    ElevationGauge: () => React.createElement(View, { testID: 'elevation-gauge' }),
  };
});

jest.mock('./SaveLoadModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SaveLoadModal: () => React.createElement(View, { testID: 'save-load-modal' }),
  };
});

import { UI } from './UI';
import { useGameStore } from '../store';

describe('Mobile Multitouch HUD Gestures (iOS / Android / Web)', () => {
  beforeEach(() => {
    useGameStore.setState({
      gameState: 'playing',
      virtualJoystick: { x: 0, y: 0 },
      virtualCamera: { x: 0, y: 0 },
      virtualButtons: {
        jump: false,
        crouch: false,
        action1: false,
        action2: false,
        action3: false,
      },
    });
  });

  it('registers all 8 mobile HUD controls as RNGH gestures with mutual simultaneousWithExternalGesture relations', () => {
    const { UNSAFE_queryAllByProps } = render(<UI />);

    // Collect all mounted GestureDetector gesture props
    const detectors = UNSAFE_queryAllByProps({});
    const gestures: any[] = [];
    for (const node of detectors) {
      if (node.props && node.props.gesture && typeof node.props.gesture.toGestureArray === 'function') {
        for (const g of node.props.gesture.toGestureArray()) {
          if (!gestures.includes(g)) {
            gestures.push(g);
          }
        }
      }
    }

    // Should have exactly 8 RNGH gestures:
    // 1 doubleTapJump + 1 leftPan + 1 rightPan + 5 ActionButtons (jump, crouch, action1, action2, action3)
    expect(gestures.length).toBe(8);

    // Every gesture must have a valid positive handlerTag and runOnJS enabled
    const allTags = gestures.map((g) => g.handlerTag);
    for (const g of gestures) {
      expect(g.handlerTag).toBeGreaterThan(0);
      expect(g.config.runOnJS).toBe(true);
    }

    // Every gesture must list all other 7 gestures in its simultaneousWith config
    // so iOS (shouldRecognizeSimultaneouslyWithGestureRecognizer), Android, and Web
    // never cancel or block joystick movement while hopping or using action buttons.
    for (const g of gestures) {
      const simultaneousTags = (g.config.simultaneousWith ?? []).map(
        (ref: any) => ref?.current?.handlerTag ?? ref?.handlerTag ?? ref
      );
      const otherTags = allTags.filter((t) => t !== g.handlerTag);
      expect(simultaneousTags.sort()).toEqual(otherTags.sort());
    }
  });

  it('allows simultaneous leftPan joystick movement and Jump ActionButton hopping without cancelling either', () => {
    const { UNSAFE_queryAllByProps } = render(<UI />);
    const gestures: any[] = [];
    for (const node of UNSAFE_queryAllByProps({})) {
      if (node.props && node.props.gesture && typeof node.props.gesture.toGestureArray === 'function') {
        for (const g of node.props.gesture.toGestureArray()) {
          if (!gestures.includes(g)) {
            gestures.push(g);
          }
        }
      }
    }

    const [doubleTapJump, leftPan, rightPan, jumpBtn] = gestures;

    // 1. Begin and drag left joystick
    act(() => {
      leftPan.handlers.onBegin?.({} as any);
      leftPan.handlers.onUpdate?.({ translationX: 0, translationY: -60 } as any);
    });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0, y: -0.6 });

    // 2. Simultaneously press Jump ActionButton while holding left joystick
    act(() => {
      jumpBtn.handlers.onBegin?.({} as any);
    });
    expect(useGameStore.getState().virtualButtons.jump).toBe(true);
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0, y: -0.6 });

    // 3. Continue dragging left joystick while Jump ActionButton is held
    act(() => {
      leftPan.handlers.onUpdate?.({ translationX: 40, translationY: -60 } as any);
    });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0.4, y: -0.6 });
    expect(useGameStore.getState().virtualButtons.jump).toBe(true);

    // 4. Release Jump ActionButton while left joystick remains active
    act(() => {
      jumpBtn.handlers.onFinalize?.({} as any, true);
    });
    expect(useGameStore.getState().virtualButtons.jump).toBe(false);
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0.4, y: -0.6 });

    // 5. Simultaneously drag right camera joystick while left joystick remains active
    act(() => {
      rightPan.handlers.onBegin?.({} as any);
      rightPan.handlers.onUpdate?.({ translationX: 50, translationY: 0 } as any);
    });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0.5, y: 0 });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0.4, y: -0.6 });

    // 6. Trigger doubleTapJump while left joystick remains active
    jest.useFakeTimers();
    act(() => {
      doubleTapJump.handlers.onStart?.({} as any);
    });
    expect(useGameStore.getState().virtualButtons.jump).toBe(true);
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0.4, y: -0.6 });
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(useGameStore.getState().virtualButtons.jump).toBe(false);
    jest.useRealTimers();

    // 7. Simultaneously hold Build Stick (action2) and Place Mud (action3) while moving left joystick
    const action2Btn = gestures[6];
    const action3Btn = gestures[7];
    act(() => {
      action2Btn.handlers.onBegin?.({} as any);
      action3Btn.handlers.onBegin?.({} as any);
      leftPan.handlers.onUpdate?.({ translationX: -30, translationY: -50 } as any);
    });
    expect(useGameStore.getState().virtualButtons.action2).toBe(true);
    expect(useGameStore.getState().virtualButtons.action3).toBe(true);
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: -0.3, y: -0.5 });

    act(() => {
      action2Btn.handlers.onFinalize?.({} as any, true);
      action3Btn.handlers.onFinalize?.({} as any, true);
    });
    expect(useGameStore.getState().virtualButtons.action2).toBe(false);
    expect(useGameStore.getState().virtualButtons.action3).toBe(false);
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: -0.3, y: -0.5 });

    // 8. Release joysticks
    act(() => {
      rightPan.handlers.onFinalize?.({} as any, true);
      leftPan.handlers.onFinalize?.({} as any, true);
    });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0, y: 0 });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0, y: 0 });
  });

  it('preserves exact gesture instances across HUD state re-renders (inventory/stats/rain)', () => {
    const { UNSAFE_queryAllByProps, rerender } = render(<UI />);
    const getGestures = () => {
      const list: any[] = [];
      for (const node of UNSAFE_queryAllByProps({})) {
        if (node.props && node.props.gesture && typeof node.props.gesture.toGestureArray === 'function') {
          for (const g of node.props.gesture.toGestureArray()) {
            if (!list.includes(g)) list.push(g);
          }
        }
      }
      return list;
    };

    const initialGestures = getGestures();
    const initialIds = initialGestures.map((g) => g.handlers.gestureId);

    // Trigger HUD state update while gesture is active
    act(() => {
      useGameStore.setState({
        inventory: { sticks: 5, mud: 3 },
        rainIntensity: 0.75,
      });
    });
    rerender(<UI />);

    const afterGestures = getGestures();
    const afterIds = afterGestures.map((g) => g.handlers.gestureId);

    expect(afterIds).toEqual(initialIds);
  });

  it('isolates dual joysticks by exact touch.id on Android without cross-pointer interference or frozen angles', () => {
    const { UNSAFE_queryAllByProps } = render(<UI />);
    const gestures: any[] = [];
    for (const node of UNSAFE_queryAllByProps({})) {
      if (node.props && node.props.gesture && typeof node.props.gesture.toGestureArray === 'function') {
        for (const g of node.props.gesture.toGestureArray()) {
          if (!gestures.includes(g)) gestures.push(g);
        }
      }
    }

    const [, leftPan, rightPan] = gestures;
    expect(leftPan.config.maxPointers).toBe(1);
    expect(rightPan.config.maxPointers).toBe(1);

    // 1. Finger 0 anchors on Left Joystick at (60, 60) and drags left/up to (20, 10) -> (-0.4, -0.5)
    act(() => {
      leftPan.handlers.onTouchesDown?.({ changedTouches: [{ id: 0, x: 60, y: 60 }], allTouches: [{ id: 0, x: 60, y: 60 }] } as any);
      leftPan.handlers.onTouchesMove?.({
        changedTouches: [{ id: 0, x: 20, y: 10 }],
        allTouches: [{ id: 0, x: 20, y: 10 }],
      } as any);
    });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: -0.4, y: -0.5 });

    // 2. Finger 1 anchors on Right Joystick at (60, 60) and drags right/down to (110, 80) -> (+0.5, +0.2)
    act(() => {
      rightPan.handlers.onTouchesDown?.({ changedTouches: [{ id: 1, x: 60, y: 60 }], allTouches: [{ id: 1, x: 60, y: 60 }] } as any);
      rightPan.handlers.onTouchesMove?.({
        changedTouches: [{ id: 1, x: 110, y: 80 }],
        allTouches: [{ id: 1, x: 110, y: 80 }],
      } as any);
    });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0.5, y: 0.2 });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: -0.4, y: -0.5 });

    // 3. Stray pointer (id: 2) enters & lifts on Left Joystick + stale Pan onUpdate fires -> Left Joystick MUST NOT jump or reset!
    act(() => {
      leftPan.handlers.onTouchesDown?.({
        changedTouches: [{ id: 2, x: 95, y: 95 }],
        allTouches: [{ id: 0, x: 20, y: 10 }, { id: 2, x: 95, y: 95 }],
      } as any);
      leftPan.handlers.onUpdate?.({ translationX: 99, translationY: 99 } as any);
      leftPan.handlers.onTouchesUp?.({
        changedTouches: [{ id: 2, x: 95, y: 95 }],
        allTouches: [{ id: 0, x: 20, y: 10 }],
      } as any);
    });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: -0.4, y: -0.5 });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0.5, y: 0.2 });

    // 4. Finger 0 lifts -> Left Joystick resets immediately while Right Joystick remains active on Finger 1
    act(() => {
      leftPan.handlers.onTouchesUp?.({
        changedTouches: [{ id: 0, x: 20, y: 10 }],
        allTouches: [],
      } as any);
    });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0, y: 0 });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0.5, y: 0.2 });

    // 5. Leaving 'playing' (e.g. pause or bird_ride) resets any held joystick cleanly
    act(() => {
      useGameStore.setState({ gameState: 'paused' });
    });
    expect(useGameStore.getState().virtualCamera).toEqual({ x: 0, y: 0 });
    expect(useGameStore.getState().virtualJoystick).toEqual({ x: 0, y: 0 });
  });
});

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

jest.mock('@react-native-async-storage/async-storage', () => ({
  setItem: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
}));

import {
  ACTION_DEBOUNCE_MS,
  ACTION_HOLD_DELAY_MS,
  ACTION_REPEAT_INTERVAL_MS,
  createActionRepeatTracker,
  stepVirtualActionButtons,
} from './Interaction';

describe('Virtual Action Button Hold-to-Repeat (Mud / Build / Gather)', () => {
  const idle = { action1: false, action2: false, action3: false };

  it('fires immediately on tap and does not double-fire during bounce or short hold', () => {
    const tracker = createActionRepeatTracker();

    // Tap build stick (action2) at t=1000
    expect(stepVirtualActionButtons({ ...idle, action2: true }, 1000, tracker)).toEqual([
      { action: 'action2', code: 'KeyF', isRepeat: false },
    ]);

    // Still held at t=1100 and t=1250 (before ACTION_HOLD_DELAY_MS=280): no repeat yet
    expect(stepVirtualActionButtons({ ...idle, action2: true }, 1100, tracker)).toEqual([]);
    expect(stepVirtualActionButtons({ ...idle, action2: true }, 1000 + ACTION_HOLD_DELAY_MS - 1, tracker)).toEqual([]);

    // Release and bounce within ACTION_DEBOUNCE_MS (150ms): ignored
    expect(stepVirtualActionButtons(idle, 1050, tracker)).toEqual([]);
    expect(stepVirtualActionButtons({ ...idle, action2: true }, 1000 + ACTION_DEBOUNCE_MS - 10, tracker)).toEqual([]);
  });

  it('repeats Build Stick (action2) and Place Mud (action3) steadily while held', () => {
    const tracker = createActionRepeatTracker();

    // Press Place Mud (action3) at t=1000
    expect(stepVirtualActionButtons({ ...idle, action3: true }, 1000, tracker)).toEqual([
      { action: 'action3', code: 'KeyG', isRepeat: false },
    ]);

    // First repeat fires once hold delay (280ms) is reached
    const firstRepeatAt = 1000 + ACTION_HOLD_DELAY_MS;
    expect(stepVirtualActionButtons({ ...idle, action3: true }, firstRepeatAt, tracker)).toEqual([
      { action: 'action3', code: 'KeyG', isRepeat: true },
    ]);

    // Mid-interval frame should not fire
    expect(
      stepVirtualActionButtons({ ...idle, action3: true }, firstRepeatAt + ACTION_REPEAT_INTERVAL_MS - 1, tracker)
    ).toEqual([]);

    // Second repeat fires at +ACTION_REPEAT_INTERVAL_MS
    const secondRepeatAt = firstRepeatAt + ACTION_REPEAT_INTERVAL_MS;
    expect(stepVirtualActionButtons({ ...idle, action3: true }, secondRepeatAt, tracker)).toEqual([
      { action: 'action3', code: 'KeyG', isRepeat: true },
    ]);

    // Release stops repeating
    expect(stepVirtualActionButtons(idle, secondRepeatAt + 50, tracker)).toEqual([]);
    expect(stepVirtualActionButtons(idle, secondRepeatAt + 500, tracker)).toEqual([]);
  });

  it('evaluates Hammer (action1), Build (action2), and Mud (action3) independently on the same frame', () => {
    const tracker = createActionRepeatTracker();

    // Press action2 and action3 simultaneously at t=2000
    expect(
      stepVirtualActionButtons({ action1: false, action2: true, action3: true }, 2000, tracker)
    ).toEqual([
      { action: 'action2', code: 'KeyF', isRepeat: false },
      { action: 'action3', code: 'KeyG', isRepeat: false },
    ]);

    // Press action1 while action2/action3 remain held
    expect(
      stepVirtualActionButtons({ action1: true, action2: true, action3: true }, 2050, tracker)
    ).toEqual([{ action: 'action1', code: 'KeyE', isRepeat: false }]);

    // After hold delay for action2/action3, both repeat without blocking action1
    expect(
      stepVirtualActionButtons(
        { action1: true, action2: true, action3: true },
        2000 + ACTION_HOLD_DELAY_MS,
        tracker
      )
    ).toEqual([
      { action: 'action2', code: 'KeyF', isRepeat: true },
      { action: 'action3', code: 'KeyG', isRepeat: true },
    ]);

    // After hold delay for action1 (2050 + 280), action1 repeats with isRepeat=true
    expect(
      stepVirtualActionButtons(
        { action1: true, action2: true, action3: true },
        2050 + ACTION_HOLD_DELAY_MS,
        tracker
      )
    ).toEqual([{ action: 'action1', code: 'KeyE', isRepeat: true }]);
  });
});

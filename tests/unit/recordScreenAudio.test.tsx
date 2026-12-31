import { act, fireEvent, render } from '@testing-library/react-native';
import {
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';

import RecordScreen from '../../app/(tabs)/record';

// The real (non-demo) path: what the screen asks of expo-audio.
jest.mock('@/config/featureFlags', () => ({
  isDemoMode: false,
  isLocalPipeline: false,
}));
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a' } },
  createAudioPlayer: jest.fn(),
  requestRecordingPermissionsAsync: jest.fn(),
  setAudioModeAsync: jest.fn(),
  useAudioRecorder: jest.fn(),
}));
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
}));
jest.mock('@/hooks/useSessionTrends', () => ({
  useSessionTrends: () => ({ trends: null, loading: false }),
}));
jest.mock('react-native-safe-area-context', () => {
  const RN = require('react-native');
  return { SafeAreaView: RN.View };
});

const calls: string[] = [];
const recorder = {
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => void calls.push('prepare')),
  record: jest.fn(() => void calls.push('record')),
  pause: jest.fn(() => void calls.push('pause')),
  stop: jest.fn(async () => {
    calls.push('stop');
    recorder.uri = 'file:///take.m4a';
  }),
};

type StatusListener = (status: {
  didJustFinish?: boolean;
  error?: string | null;
}) => void;
let emitStatus: StatusListener = () => {};
const player = {
  play: jest.fn(),
  remove: jest.fn(),
  addListener: jest.fn((_event: string, listener: StatusListener) => {
    emitStatus = listener;
  }),
};

describe('RecordScreen with a real recorder', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    calls.length = 0;
    recorder.uri = null;
    (useAudioRecorder as jest.Mock).mockReturnValue(recorder);
    (createAudioPlayer as jest.Mock).mockReturnValue(player);
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue({
      granted: true,
    });
    (setAudioModeAsync as jest.Mock).mockImplementation(
      async () => void calls.push('mode'),
    );
  });
  afterEach(() => jest.useRealTimers());

  const press = async (
    view: Awaited<ReturnType<typeof render>>,
    id: string,
    thenSeconds = 0,
  ) => {
    await fireEvent.press(view.getByTestId(id));
    await act(async () => jest.advanceTimersByTime(thenSeconds * 1000));
  };

  it('enables recording mode, prepares, records, and stops into review', async () => {
    const view = await render(<RecordScreen />);
    await press(view, 'record-toggle', 20);
    // iOS refuses record() unless the mode allows it and prepare has run.
    expect(calls).toEqual(['mode', 'prepare', 'record']);
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'doNotMix',
      }),
    );

    await press(view, 'record-toggle');
    expect(calls.at(-1)).toBe('stop');
    expect(view.getByText('Submit')).toBeTruthy();
  });

  it('does not touch the recorder when permission is denied', async () => {
    (requestRecordingPermissionsAsync as jest.Mock).mockResolvedValue({
      granted: false,
    });
    const view = await render(<RecordScreen />);
    await press(view, 'record-toggle');
    expect(calls).toEqual([]);
    expect(view.getByText(/permission denied/i)).toBeTruthy();
  });

  it('pauses a too-short take and resumes the same one', async () => {
    const view = await render(<RecordScreen />);
    await press(view, 'record-toggle', 5);
    await press(view, 'record-toggle');
    expect(calls.at(-1)).toBe('pause');

    await fireEvent.press(view.getByText('Keep recording'));
    expect(calls).toEqual(['mode', 'prepare', 'record', 'pause', 'record']);
  });

  it('stops the microphone on cancel and on unmount, once each', async () => {
    const view = await render(<RecordScreen />);
    await press(view, 'record-toggle', 5);
    await press(view, 'record-cancel');
    expect(recorder.stop).toHaveBeenCalledTimes(1);

    await press(view, 'record-toggle', 5);
    await view.unmount();
    expect(recorder.stop).toHaveBeenCalledTimes(2);
  });

  it('does not stop a recorder that never started', async () => {
    const view = await render(<RecordScreen />);
    await view.unmount();
    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('plays the take back and releases the player when it ends or fails', async () => {
    const view = await render(<RecordScreen />);
    await press(view, 'record-toggle', 20);
    await press(view, 'record-toggle');

    await fireEvent.press(view.getByText(/play/i));
    expect(createAudioPlayer).toHaveBeenCalledWith({ uri: 'file:///take.m4a' });
    expect(player.play).toHaveBeenCalledTimes(1);
    await act(async () => emitStatus({ didJustFinish: true }));
    expect(player.remove).toHaveBeenCalledTimes(1);

    await fireEvent.press(view.getByText(/play/i));
    await act(async () => emitStatus({ error: 'decode failed' }));
    expect(player.remove).toHaveBeenCalledTimes(2);
    expect(view.getByText(/couldn.t play that back/i)).toBeTruthy();
  });
});

import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Tabs, router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';

import { ApiError, request } from '@/api/client';
import GroupScreen from '@/app/(tabs)/group/[id]';
import RecordScreen from '@/app/(tabs)/record/[id]';
import { refreshActiveSession, setActiveSession } from '@/hooks/use-active-session';

jest.mock('@/api/client', () => ({ ...jest.requireActual('@/api/client'), request: jest.fn() }));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null }));
jest.mock('expo-file-system', () => ({}));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

const CHEST = { id: 'chest', name: '가슴' };
const EXERCISES: Record<string, { id: string; name: string }[]> = {
  chest: [{ id: 'bench', name: '벤치프레스' }, { id: 'fly', name: '펙덱 플라이' }],
  legs: [{ id: 'squat', name: '스쿼트' }],
};
const sessionExercise = (id: string, name: string, weights: number[]) => ({
  sessionExerciseId: `se-${id}`, exerciseId: id, name, nameEn: null, target: null, category: CHEST,
  sets: weights.map((weight, i) => ({ id: `${id}-${i}`, setNumber: i + 1, weight, repetitions: 10, createdAt: '2026-12-28T01:00:00Z' })),
  setCount: weights.length, totalRepetitions: 0, volume: 0, firstSetAt: null,
});
const BENCH = sessionExercise('bench', '벤치프레스', [77]);
const FLY = sessionExercise('fly', '펙덱 플라이', []);
const session = (id = 's1') => ({
  id, status: 'IN_PROGRESS', performedDate: '2026-12-28', startedAt: '2026-12-28T01:00:00Z', endedAt: null,
  exercises: [BENCH, FLY], categories: [],
  summary: { durationSeconds: null, exerciseCount: 1, totalSets: 1, totalRepetitions: 10, totalVolume: 770 },
});

let calls: string[];
/** Requests this matches never answer, like a slow connection. */
let stuck: (call: string) => boolean;
let liveSession: string;

beforeEach(async () => {
  calls = [];
  stuck = () => false;
  liveSession = 's1';
  jest.mocked(request).mockImplementation((async (path: string, init: { method?: string; body?: { exerciseId: string } } = {}) => {
    calls.push(`${init.method ?? 'GET'} ${path}`);
    if (stuck(calls[calls.length - 1])) return new Promise(() => {});
    if (path.endsWith('/exercise-categories')) return [CHEST, { id: 'legs', name: '하체' }];
    if (path.includes('?categoryId=')) return EXERCISES[path.split('=')[1]].map((e) => ({ ...e, nameEn: null, target: null, lastPerformedDate: null }));
    if (path.endsWith('/in-progress')) return session(liveSession);
    if (path.includes('/records')) return { content: [], page: 0, size: 1, totalElements: 0, totalPages: 0 };
    if (init.method === 'POST' && path.endsWith('/exercises')) {
      if (!path.includes(`/${liveSession}/`)) throw new ApiError(404, 'WORKOUT_SESSION_NOT_FOUND', '');
      return init.body!.exerciseId === 'bench' ? BENCH : FLY;
    }
    throw new Error(`unexpected ${path}`);
  }) as typeof request);
  setActiveSession(null);
  await refreshActiveSession(); // the home tab always loads it first
});

let pathname: () => string;
const open = async (initialUrl: string) => {
  // the real tab navigator: it keeps a screen mounted while its params change
  const app = renderRouter({ _layout: () => <Tabs />, 'group/[id]': GroupScreen, 'record/[id]': RecordScreen }, { initialUrl });
  pathname = app.getPathname;
  await app;
};
const go = (path: '/group/chest' | '/group/legs') => act(async () => router.navigate(path));
const added = () => calls.findIndex((c) => c.startsWith('POST') && c.endsWith('/exercises'));

test("another exercise never shows the previous exercise's sets, however slow the server is", async () => {
  await open('/group/chest');
  await fireEvent.press(await screen.findByText('벤치프레스'));
  await screen.findByDisplayValue('77');
  await go('/group/chest');

  calls = [];
  stuck = () => added() >= 0 && added() < calls.length - 1; // everything after the exercise was added
  await fireEvent.press(await screen.findByText('펙덱 플라이'));

  await waitFor(() => expect(pathname()).toBe('/record/fly'));
  expect(screen.queryByDisplayValue('77')).toBeNull();
});

test('opening an exercise waits for one request only', async () => {
  await open('/group/chest');
  await screen.findByText('벤치프레스');
  calls = [];
  stuck = () => calls.length > 1;

  await fireEvent.press(screen.getByText('벤치프레스'));

  await waitFor(() => expect(pathname()).toBe('/record/bench'));
  expect(calls[0]).toBe('POST /api/v1/workout-sessions/s1/exercises');
  expect(screen.getByDisplayValue('77')).toBeTruthy();
});

test('a session that ended on another device is replaced by the current one', async () => {
  await open('/group/chest');
  await screen.findByText('벤치프레스');
  liveSession = 's2';

  await fireEvent.press(screen.getByText('벤치프레스'));

  await screen.findByDisplayValue('77');
  expect(calls).toContain('POST /api/v1/workout-sessions/s2/exercises');
});

test("another body part never shows the previous one's exercises", async () => {
  await open('/group/chest');
  await screen.findByText('벤치프레스');

  stuck = (call) => call.includes('categoryId=legs');
  await go('/group/legs');

  expect(pathname()).toBe('/group/legs');
  expect(screen.queryByText('벤치프레스')).toBeNull();
});

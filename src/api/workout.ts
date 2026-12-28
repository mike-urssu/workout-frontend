import { File, UploadType } from 'expo-file-system';
import { Platform } from 'react-native';

import { ApiError, BASE_URL, handleResponse, logRequest, networkError, newTrace, request, tokenStore, traceHeaders } from './client';

// Shapes follow the backend design docs (workout-record v0.7, workout-media v0.2).
export type CategoryRef = { id: string; name: string };
export type Category = CategoryRef & { imageUrl: string; exerciseCount: number };
export type ExerciseItem = { id: string; name: string; nameEn: string | null; target: string | null; lastPerformedDate: string | null };
export type ExerciseInput = { categoryId: string; name: string; nameEn: string | null };
export type SetDto = { id: string; setNumber: number; weight: number; repetitions: number; createdAt: string };
export type SessionExercise = {
  sessionExerciseId: string; exerciseId: string; name: string; nameEn: string | null; target: string | null;
  category: CategoryRef; sets: SetDto[]; setCount: number; totalRepetitions: number; volume: number; firstSetAt: string | null;
};
export type Session = {
  id: string; status: 'IN_PROGRESS' | 'COMPLETED'; performedDate: string; startedAt: string; endedAt: string | null;
  exercises: SessionExercise[];
  categories: { id: string; name: string; setCount: number; volume: number; sessionExerciseIds: string[] }[];
  summary: { durationSeconds: number | null; exerciseCount: number; totalSets: number; totalRepetitions: number; totalVolume: number };
};
/** One completed session of an exercise (API-SET-006). */
export type ExerciseRecord = { performedDate: string; sets: { setNumber: number; weight: number; repetitions: number }[] };
export type Page<T> = { content: T[]; page: number; size: number; totalElements: number; totalPages: number };
export type MediaItem = { id: string; mediaType: 'PHOTO' | 'VIDEO'; contentType: string; previewUrl: string; displayUrl?: string; originalUrl: string }; // displayUrl: backend workout-media v0.5+
export type MonthDay = { date: string; categories: CategoryRef[] };
export type Month = { month: string | null; latestDate: string | null; days: MonthDay[] };
export type Day = {
  date: string; durationSeconds: number;
  exercises: Omit<SessionExercise, 'sessionExerciseId' | 'firstSetAt'>[];
  categories: { id: string; name: string; setCount: number; volume: number; exerciseIds: string[] }[];
  summary: Omit<Session['summary'], 'durationSeconds'>;
  media: MediaItem[];
};

const sessions = '/api/v1/workout-sessions';
const setsPath = (sid: string, seid: string) => `${sessions}/${sid}/exercises/${seid}/sets`;
/** 204 resolves to undefined, which the callers treat as "none". */
const orNull = <T>(v: T | undefined) => v ?? null;

export const getCategories = () => request<Category[]>('/api/v1/exercise-categories');
export const getExercises = (categoryId: string) => request<ExerciseItem[]>(`/api/v1/exercises?categoryId=${categoryId}`);
// API-EXERCISE-005 ~ 008 (workout-exercise-manage design)
export const createExercise = (body: ExerciseInput) => request('/api/v1/exercises', { method: 'POST', body });
export const updateExercise = (id: string, body: ExerciseInput) => request(`/api/v1/exercises/${id}`, { method: 'PUT', body });
export const deleteExercise = (id: string) => request(`/api/v1/exercises/${id}`, { method: 'DELETE' });
/** Every exercise of the body part, in the new order; 409 EXERCISE_ORDER_OUTDATED if the list changed meanwhile. */
export const reorderExercises = (categoryId: string, exerciseIds: string[]) =>
  request(`/api/v1/exercise-categories/${categoryId}/exercise-order`, { method: 'PUT', body: { exerciseIds } });
/** One session per page, page 0 = the most recent (workout-exercise design v0.11). */
export const getRecords = (exerciseId: string, page = 0) =>
  request<Page<ExerciseRecord>>(`/api/v1/exercises/${exerciseId}/records?page=${page}`);

export const getInProgress = async () => orNull(await request<Session | undefined>(`${sessions}/in-progress`));
export const startSession = () =>
  request<Session>(sessions, { method: 'POST', headers: { 'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone } });
export const cancelSession = (id: string) => request(`${sessions}/${id}`, { method: 'DELETE' });
export const completeSession = (id: string, mediaIds: string[], traceId?: string) =>
  request<Session>(`${sessions}/${id}/complete`, { method: 'POST', body: { mediaIds }, traceId });

export const addExercise = (sid: string, exerciseId: string) =>
  request<SessionExercise>(`${sessions}/${sid}/exercises`, { method: 'POST', body: { exerciseId } });
export const removeExercise = (sid: string, seid: string) =>
  request(`${sessions}/${sid}/exercises/${seid}`, { method: 'DELETE' });
export const addSet = (sid: string, seid: string, weight: number, repetitions: number) =>
  request<SetDto>(setsPath(sid, seid), { method: 'POST', body: { weight, repetitions } });
export const updateSet = (sid: string, seid: string, setId: string, weight: number, repetitions: number) =>
  request<SetDto>(`${setsPath(sid, seid)}/${setId}`, { method: 'PUT', body: { weight, repetitions } });
export const deleteSet = (sid: string, seid: string, setId: string) =>
  request(`${setsPath(sid, seid)}/${setId}`, { method: 'DELETE' });

/** Uploads one photo/video (temporary until the session is completed). `onProgress` gets 0–1, native only (fetch can't report upload progress). `traceId` groups the uploads of one save. */
export async function uploadMedia(sid: string, file: { uri: string; name: string; type: string }, onProgress?: (ratio: number) => void, traceId?: string) {
  const path = `${sessions}/${sid}/media`;
  if (Platform.OS === 'web') {
    const form = new FormData();
    form.append('file', await (await fetch(file.uri)).blob(), file.name);
    return request<{ id: string }>(path, { method: 'POST', body: form, traceId });
  }
  const token = await tokenStore.get();
  const local = new File(file.uri);
  const trace = newTrace(traceId);
  const start = Date.now();
  logRequest('upload_started', trace, { path, type: file.type, size: local.size });
  let res;
  try {
    res = await local.upload(`${BASE_URL}${path}`, {
      uploadType: UploadType.MULTIPART,
      fieldName: 'file', // the docs say 'file' is the default, but native code falls back to the file name
      mimeType: file.type,
      headers: { ...traceHeaders(trace), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      onProgress: ({ bytesSent, totalBytes }) => totalBytes && onProgress?.(bytesSent / totalBytes),
    });
  } catch (e) {
    const failure = networkError(path, trace, e);
    // Same code the server gives an empty file part, so the "could not read the file" message still shows.
    throw local.exists ? failure : new ApiError(400, 'VALIDATION_FAILED', '');
  }
  logRequest('upload_finished', trace, { status: res.status, durationMs: Date.now() - start });
  // Header names come as the platform spells them.
  const cfRay = Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'cf-ray')?.[1];
  return handleResponse<{ id: string }>(path, trace, res.status, res.body, cfRay);
}

export const getMonth = (month?: string) => request<Month>(`/api/v1/workout-days${month ? `?month=${month}` : ''}`);
export const getDay = async (date: string) => orNull(await request<Day | undefined>(`/api/v1/workout-days/${date}`));
export const deleteDay = (date: string) => request(`/api/v1/workout-days/${date}`, { method: 'DELETE' });

export const fileUrl = (path: string) => `${BASE_URL}${path}`;

// ---- display helpers ----
export type Breakdown = {
  id: string; name: string; volume: number; setCount: number;
  exercises: { key: string; name: string; volume: number; setCount: number; sets: { weight: number; repetitions: number }[] }[];
}[];

/** Body-part cards for the completion popup / in-progress session (exercises with sets only). */
export const sessionBreakdown = (s: Session): Breakdown =>
  s.categories.map((c) => ({
    ...c,
    exercises: s.exercises.filter((e) => c.sessionExerciseIds.includes(e.sessionExerciseId))
      .map((e) => ({ key: e.sessionExerciseId, ...e })),
  }));

export const dayBreakdown = (d: Day): Breakdown =>
  d.categories.map((c) => ({
    ...c,
    exercises: d.exercises.filter((e) => c.exerciseIds.includes(e.exerciseId)).map((e) => ({ key: e.exerciseId, ...e })),
  }));

export const toMs = (iso: string) => Date.parse(iso);

/** The session the caller knew is over (finished on another device, or it belongs to a previous login). */
const SESSION_GONE = ['WORKOUT_SESSION_NOT_FOUND', 'WORKOUT_SESSION_NOT_EDITABLE', 'FORBIDDEN'];

/** Adds the exercise (or gets it with its sets when it is already there); resolves to the session including it. */
async function addTo(session: Session, exerciseId: string) {
  const added = await addExercise(session.id, exerciseId);
  const others = session.exercises.filter((e) => e.sessionExerciseId !== added.sessionExerciseId);
  return { session: { ...session, exercises: [...others, added] }, sessionExerciseId: added.sessionExerciseId };
}

/**
 * BR-019: picking an exercise without a session starts one first; a 409 means another device already did.
 * `known` = the session already on the device: it saves asking the server for it before every exercise.
 */
export async function openExercise(exerciseId: string, known: Session | null) {
  if (known) {
    try {
      return await addTo(known, exerciseId);
    } catch (e) {
      if (!(e instanceof ApiError) || !SESSION_GONE.includes(e.code)) throw e;
    }
  }
  let session = await getInProgress();
  if (!session) {
    try {
      session = await startSession();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'WORKOUT_SESSION_ALREADY_IN_PROGRESS') throw e;
      session = await getInProgress();
    }
  }
  if (!session) throw new ApiError(404, 'WORKOUT_SESSION_NOT_FOUND', '운동을 시작하지 못했어요.');
  return addTo(session, exerciseId);
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
/** File name for saving an original. */
export const fileName = (item: MediaItem) => `${item.id}.${EXT[item.contentType] ?? 'bin'}`;

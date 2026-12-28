import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ChevronRight, PenLine } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ExerciseItem, Session, getExercises, getInProgress, openExercise } from '@/api/workout';
import { RoutineButton, RoutineSheet } from '@/components/routine-sheet';
import { Screen } from '@/components/screen';
import { ScreenHeader } from '@/components/screen-header';
import { SwipeBack } from '@/components/swipe-back';
import { Font, Palette } from '@/constants/theme';
import { daysAgoText } from '@/data/workout';
import { getActiveSession, refreshActiveSession, setActiveSession } from '@/hooks/use-active-session';
import { useCategories } from '@/hooks/use-categories';
import { errorMessage, notify } from '@/lib/dialog';

/** This tab screen stays mounted: the key starts it over for another body part, so the previous list never shows. */
export default function ExerciseListScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); // category id
  return <ExerciseList key={id} id={id} />;
}

function ExerciseList({ id }: { id: string }) {
  const name = useCategories().find((c) => c.id === id)?.name ?? '';
  const [items, setItems] = useState<ExerciseItem[]>([]);
  const [opening, setOpening] = useState<string | null>(null); // the exercise that was tapped
  const [routine, setRoutine] = useState<{ session: Session | null } | null>(null);

  // Reload on focus so "최근 N일 전 완료" reflects what was just finished.
  useFocusEffect(
    useCallback(() => {
      getExercises(id).then(setItems).catch((e) => notify(errorMessage(e)));
    }, [id]),
  );

  const open = async (ex: ExerciseItem) => {
    if (opening) return;
    setOpening(ex.id);
    try {
      const { session, sessionExerciseId } = await openExercise(ex.id, getActiveSession());
      setActiveSession(session); // the record screen starts from this copy
      router.push({ pathname: '/record/[id]', params: { id: ex.id, sessionId: session.id, sessionExerciseId, categoryId: id } });
      refreshActiveSession().catch(() => {}); // the other exercises and the totals, without waiting for them
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setOpening(null);
    }
  };

  // Tabs' back would pick the first tab anyway; be explicit so the swipe and the button agree.
  const back = () => router.navigate('/home');

  const openRoutine = async () => {
    try {
      setRoutine({ session: await getInProgress() });
    } catch (e) {
      notify(errorMessage(e));
    }
  };

  return (
    <Screen>
      <SwipeBack onBack={back}>
        <ScreenHeader
          title={`${name} 운동`}
          subtitle={`${name} 근육 발달을 위한 운동`}
          onBack={back}
          right={
            <Pressable style={styles.manage} onPress={() => router.push({ pathname: '/exercises', params: { categoryId: id } })}>
              <PenLine size={16} color="#fff" />
              <Text style={styles.manageText}>종목 관리</Text>
            </Pressable>
          }
        />
        <ScrollView contentContainerStyle={styles.list}>
          {items.map((ex) => (
            <Pressable key={ex.id} style={[styles.row, opening === ex.id && { opacity: 0.5 }]} onPress={() => open(ex)} disabled={opening !== null}>
              <View style={styles.details}>
                <Text style={styles.name}>{ex.name}</Text>
                <View style={styles.sub}>
                  {!!ex.nameEn && (
                    <>
                      <Text style={styles.en}>{ex.nameEn}</Text>
                      <View style={styles.dot} />
                    </>
                  )}
                  {ex.lastPerformedDate ? (
                    <Text style={styles.recent}>{`최근 ${daysAgoText(Date.parse(`${ex.lastPerformedDate}T00:00:00`))} 완료`}</Text>
                  ) : (
                    <Text style={styles.en}>기록 없음</Text>
                  )}
                </View>
              </View>
              <View style={styles.chevron}>
                <ChevronRight size={16} color="#fff" />
              </View>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.footer}>
          <RoutineButton onOpen={openRoutine} />
        </View>
        <RoutineSheet session={routine?.session ?? null} visible={routine !== null} onClose={() => setRoutine(null)} />
      </SwipeBack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  manage: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 100,
    backgroundColor: Palette.card, borderWidth: 1, borderColor: Palette.border,
  },
  manageText: { fontFamily: Font.manrope.bold, fontSize: 13, color: '#fff' },
  footer: { paddingHorizontal: 24, paddingVertical: 16 },
  list: { paddingHorizontal: 24, paddingVertical: 8, gap: 12 },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: Palette.card, borderWidth: 1, borderColor: Palette.border,
    borderRadius: 16, padding: 18,
  },
  details: { flex: 1, gap: 4 },
  name: { fontFamily: Font.outfit.bold, fontSize: 16, color: '#fff' },
  sub: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  en: { fontFamily: Font.manrope.regular, fontSize: 12, color: Palette.dim },
  dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: Palette.dim },
  recent: { fontFamily: Font.manrope.semibold, fontSize: 12, color: '#fff' },
  chevron: { backgroundColor: '#26262b', padding: 6, borderRadius: 100 },
});

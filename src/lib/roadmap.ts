// Roadmap progress: lessons unlock in order, and a lesson is done once it earns a star.
import { PATH, type PathItem } from '../content';
import { LEVELS, type Level, type LessonProgressRow } from './types';

export type NodeState = 'done' | 'current' | 'locked';

export interface NodeInfo {
  item: PathItem;
  state: NodeState;
  stars: number;
}

export function nodeStates(progress: Map<string, LessonProgressRow>): NodeInfo[] {
  let foundCurrent = false;
  return PATH.map((item) => {
    const row = progress.get(item.lesson.id);
    const stars = row ? row.stars : 0;
    let state: NodeState;
    if (stars >= 1) {
      state = 'done';
    } else if (!foundCurrent) {
      state = 'current';
      foundCurrent = true;
    } else {
      state = 'locked';
    }
    return { item, state, stars };
  });
}

export function progressMap(rows: readonly LessonProgressRow[]): Map<string, LessonProgressRow> {
  return new Map(rows.map((row) => [row.lesson_id, row]));
}

/** Every lesson and check of the levels below the chosen one counts as done, so a learner who starts at B1 is not repeated. */
export function placementRows(level: Level): LessonProgressRow[] {
  const below = LEVELS.indexOf(level);
  return PATH.filter((item) => LEVELS.indexOf(item.unit.level) < below).map((item) => ({
    lesson_id: item.lesson.id,
    stars: 1,
    best_pct: 80,
    attempts: 0,
    completed_at: new Date().toISOString(),
  }));
}

/**
 * Stored progress with below-level placement applied at read time. Lessons added after setup (or after raising a level)
 * count as done without overwriting real stars, scores, attempts or completion dates.
 */
export function effectiveProgress(
  rows: readonly LessonProgressRow[],
  level: Level | null | undefined,
): Map<string, LessonProgressRow> {
  const map = progressMap(rows);
  if (!level) return map;
  for (const placed of placementRows(level)) {
    const existing = map.get(placed.lesson_id);
    if (!existing) {
      map.set(placed.lesson_id, placed);
    } else {
      map.set(placed.lesson_id, {
        lesson_id: existing.lesson_id,
        stars: Math.max(existing.stars, placed.stars),
        best_pct: Math.max(existing.best_pct, placed.best_pct),
        attempts: existing.attempts,
        completed_at: existing.completed_at ?? placed.completed_at,
      });
    }
  }
  return map;
}

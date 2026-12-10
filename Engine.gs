/**
 * Smart TimeTable Ver 17.5.0 (GAS版) — サーバー純粋モジュール一式。
 * スペース版 server/src/engine/ と validation.ts を単一ソースとして
 * build/build.mjs でバンドル生成したファイル。直接編集しないこと。
 * 公開関数は globalThis.__TT 経由（generateSchedule / buildExportSheets /
 * handleImportFromValues / validateGenerateInput / validateExportInput /
 * validateImportInput / INPUT_LIMITS）。
 */
(() => {
  // ../../ts-spaces/smart-timetable/server/src/engine/validator.ts
  function checkStrictRules(lesson, day, period, schedule, _state, rules, pLevels, PERIODS) {
    if (!rules)
      return { valid: true };
    const isStrict = (key) => pLevels[key] === "high";
    if (isStrict("limitOneSubjectPerDayStrict") && rules.limitOneSubjectPerDayStrict) {
      if (!lesson.isSpecialist) {
        let count = 0;
        PERIODS.forEach((p) => {
          if (p === period)
            return;
          const ls = schedule[day]?.[p];
          if (ls) {
            ls.forEach((l) => {
              if (l.id !== lesson.id && l.subject === lesson.subject && l.targets.some((t) => lesson.targets.includes(t)))
                count++;
            });
          }
        });
        if (count > 0)
          return { valid: false, reason: "同日重複" };
      }
    }
    if (isStrict("exclusivePairs") && rules.exclusivePairs?.length > 0) {
      for (const r of rules.exclusivePairs) {
        const { subject1: s1, subject2: s2 } = r;
        if (lesson.subject === s1 || lesson.subject === s2) {
          const checkSub = lesson.subject === s1 ? s2 : s1;
          let pairExists = false;
          PERIODS.forEach((p) => {
            const ls = schedule[day]?.[p];
            if (ls && ls.some((l) => l.subject === checkSub && l.targets.some((t) => lesson.targets.includes(t))))
              pairExists = true;
          });
          if (pairExists)
            return { valid: false, reason: "排他ペア同日" };
        }
      }
    }
    if (isStrict("limitContinuousToSpecificPeriods") && rules.limitContinuousToSpecificPeriods) {
      if ((lesson.length || 1) >= 2) {
        if (period > 3)
          return { valid: false, reason: "連続授業の午後配置" };
      }
    }
    return { valid: true };
  }
  function calcRulePenalty(lesson, day, period, schedule, state, rules, pLevels, PERIODS) {
    if (!rules)
      return 0;
    let penalty = 0;
    const isEffort = (key) => pLevels[key] === "low";
    const isStrict = (key) => pLevels[key] === "high";
    if (isEffort("limitOneSubjectPerDayStrict") && rules.limitOneSubjectPerDayStrict && !lesson.isSpecialist) {
      let count = 0;
      PERIODS.forEach((p) => {
        if (p === period)
          return;
        const ls = schedule[day]?.[p];
        if (ls && ls.some((l) => l.id !== lesson.id && l.subject === lesson.subject && l.targets.some((t) => lesson.targets.includes(t))))
          count++;
      });
      if (count > 0)
        penalty += 500;
    }
    if (isEffort("exclusivePairs") && rules.exclusivePairs?.length > 0) {
      for (const r of rules.exclusivePairs) {
        const { subject1: s1, subject2: s2 } = r;
        if (lesson.subject === s1 || lesson.subject === s2) {
          const checkSub = lesson.subject === s1 ? s2 : s1;
          PERIODS.forEach((p) => {
            const ls = schedule[day]?.[p];
            if (ls && ls.some((l) => l.subject === checkSub && l.targets.some((t) => lesson.targets.includes(t))))
              penalty += 300;
          });
        }
      }
    }
    if (isEffort("limitContinuousToSpecificPeriods") && rules.limitContinuousToSpecificPeriods && (lesson.length || 1) >= 2) {
      if (period > 3)
        penalty += 200;
    }
    if (rules.avoidSpecificTimes?.length > 0) {
      for (const r of rules.avoidSpecificTimes) {
        if (matchRuleTarget(r, lesson) && matchRuleSubject(r, lesson)) {
          if (r.day === day && r.period === period) {
            penalty += isStrict("avoidSpecificTimes") ? 1e4 : 300;
          }
        }
      }
    }
    if (rules.amPrioritySubjects?.length > 0) {
      if (rules.amPrioritySubjects.some((r) => matchRuleTarget(r, lesson) && matchRuleSubject(r, lesson))) {
        if (period > 4)
          penalty += isStrict("amPrioritySubjects") ? 5000 : 200;
      }
    }
    if (rules.lastPeriodSubjects?.length > 0) {
      if (rules.lastPeriodSubjects.some((r) => matchRuleTarget(r, lesson) && matchRuleSubject(r, lesson))) {
        const maxP = state.periods[lesson.targets[0].split("-")[0]]?.[day] || 6;
        if (period !== maxP)
          penalty += isStrict("lastPeriodSubjects") ? 5000 : 200;
      }
    }
    return penalty;
  }
  function evaluateSchedule(schedule, _state, rules, _pLevels, unassigned, _teacherObj, DAYS, PERIODS) {
    let totalLessons = 0;
    let placedLessons = 0;
    DAYS.forEach((d) => {
      PERIODS.forEach((p) => {
        if (schedule[d]?.[p])
          placedLessons += schedule[d][p].length;
      });
    });
    totalLessons = placedLessons + (unassigned?.length || 0);
    const basicScore = totalLessons > 0 ? Math.round(placedLessons / totalLessons * 100) : 0;
    const advancedScores = { rules: {} };
    if (rules.limitOneSubjectPerDayStrict) {
      advancedScores.rules.limitOneSubjectPerDayStrict = { name: "同日重複の分散", score: 100, failures: [] };
    }
    return {
      basic: { score: basicScore },
      advanced: advancedScores
    };
  }
  function matchRuleTarget(rule, lesson) {
    if (!rule.grade && !rule.exclude)
      return true;
    let isTarget = false;
    if (rule.grade === "全学年" || !rule.grade)
      isTarget = true;
    else if (lesson.targets.some((t) => t.startsWith(rule.grade.replace("年生", ""))))
      isTarget = true;
    if (isTarget && rule.exclude) {
      if (lesson.targets.some((t) => t.startsWith(rule.exclude.replace("年生", ""))))
        isTarget = false;
    }
    return isTarget;
  }
  function matchRuleSubject(rule, lesson) {
    if (!rule.subject)
      return true;
    return lesson.subject === rule.subject;
  }
  function getLessonDifficulty(lesson, _teacherObj, _roomObj) {
    let score = 0;
    score += (lesson.length || 1) * 100;
    if (lesson.isSpecialist)
      score += 50;
    if (lesson.teacherIds.length > 1)
      score += 80 * lesson.teacherIds.length;
    if (lesson.targets.length > 1)
      score += 80 * lesson.targets.length;
    if (lesson.room && lesson.room !== "通常教室")
      score += 40;
    return score;
  }
  // ../../ts-spaces/smart-timetable/server/src/engine/utils.ts
  function getSubjectColor(subjectName, data) {
    if (!subjectName)
      return "#FFFFFF";
    if (data && data.subjects) {
      const sub = data.subjects.find((s) => s.name === subjectName);
      if (sub && sub.color)
        return sub.color;
    }
    const s = subjectName;
    if (s.includes("国語") || s.includes("書写"))
      return "#E3F2FD";
    if (s.includes("算数") || s.includes("数学"))
      return "#FFFDE7";
    if (s.includes("体育"))
      return "#FFEBEE";
    if (s.includes("理科"))
      return "#E8F5E9";
    if (s.includes("社会"))
      return "#FFF3E0";
    if (s.includes("英語") || s.includes("外国語"))
      return "#F3E5F5";
    if (s.includes("音楽"))
      return "#FCE4EC";
    if (s.includes("図工") || s.includes("美術"))
      return "#E0F7FA";
    return "#F5F5F5";
  }
  function getDynamicDaysAndPeriods(state) {
    const daysSet = new Set;
    let maxP = 0;
    if (state.periods) {
      Object.keys(state.periods).forEach((g) => {
        Object.keys(state.periods[g]).forEach((d) => {
          daysSet.add(d);
          if (state.periods[g][d] > maxP)
            maxP = state.periods[g][d];
        });
      });
    }
    const DAYS = Array.from(daysSet).length > 0 ? Array.from(daysSet) : ["月", "火", "水", "木", "金"];
    const PERIODS = Array.from({ length: maxP > 0 ? maxP : 6 }, (_, i) => i + 1);
    return { DAYS, PERIODS };
  }
  function removeLesson(lesson, schedule) {
    Object.keys(schedule).forEach((d) => {
      Object.keys(schedule[d]).forEach((p) => {
        if (schedule[d] && schedule[d][p]) {
          schedule[d][p] = schedule[d][p].filter((l) => l.id !== lesson.id);
        }
      });
    });
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/coordinate.ts
  var DEFAULT_PATTERN_ID = "pattern-1";
  var INTENT_TAGS = ["normal", "exchange", "tt", "expansion", "whole-grade"];
  var DAY_ORDER = ["月", "火", "水", "木", "金", "土", "日"];
  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function deepClone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  function currentPatternId(state) {
    const patterns = state && Array.isArray(state.weekPatterns) ? state.weekPatterns : [];
    const first = patterns.find((p) => p && typeof p.id === "string" && p.id);
    return first ? first.id : DEFAULT_PATTERN_ID;
  }
  function parseFixedTime(fixedTime, patternId = DEFAULT_PATTERN_ID) {
    if (typeof fixedTime !== "string")
      return null;
    const idx = fixedTime.lastIndexOf("-");
    if (idx <= 0)
      return null;
    const day = fixedTime.slice(0, idx);
    const period = parseInt(fixedTime.slice(idx + 1), 10);
    if (!day || !Number.isFinite(period) || period < 1)
      return null;
    return { patternId, day, period };
  }
  function slotKey(slot) {
    if (!slot)
      return "";
    return `${slot.patternId}|${slot.day}|${slot.period}`;
  }
  function normalizeIntentTag(lesson) {
    return INTENT_TAGS.includes(lesson.intentTag) ? lesson.intentTag : "normal";
  }
  function deriveReservation(lesson, slot, patternId) {
    if (lesson.isFixed) {
      const fixedSlot = parseFixedTime(lesson.fixedTime, patternId) || slot;
      if (fixedSlot) {
        return { kind: "fixed", requirementId: lesson.id, slot: fixedSlot };
      }
    }
    if (lesson.isLocked && slot) {
      return { kind: "pin", requirementId: lesson.id, slot };
    }
    return null;
  }
  function annotateRequirementLesson(lesson, patternId = DEFAULT_PATTERN_ID) {
    if (!isPlainObject(lesson))
      return lesson;
    lesson.requirementId = lesson.id;
    lesson.intentTag = normalizeIntentTag(lesson);
    lesson.placementId = null;
    lesson.slot = null;
    lesson.reservation = deriveReservation(lesson, null, patternId);
    return lesson;
  }
  function normalizeScheduleCoordinates(schedule, unassigned, patternId = DEFAULT_PATTERN_ID) {
    const startSlotById = {};
    if (isPlainObject(schedule)) {
      const days = Object.keys(schedule).sort((a, b) => {
        const ia = DAY_ORDER.indexOf(a);
        const ib = DAY_ORDER.indexOf(b);
        return (ia === -1 ? DAY_ORDER.length : ia) - (ib === -1 ? DAY_ORDER.length : ib);
      });
      for (const day of days) {
        const dayObj = schedule[day];
        if (!isPlainObject(dayObj))
          continue;
        const periods = Object.keys(dayObj).map((p) => parseInt(p, 10)).filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
        for (const period of periods) {
          const cell = dayObj[period];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (isPlainObject(lesson) && lesson.id !== undefined && !startSlotById[lesson.id]) {
              startSlotById[lesson.id] = { patternId, day, period };
            }
          }
        }
      }
      for (const day of Object.keys(schedule)) {
        const dayObj = schedule[day];
        if (!isPlainObject(dayObj))
          continue;
        for (const period of Object.keys(dayObj)) {
          const cell = dayObj[period];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (!isPlainObject(lesson))
              continue;
            const slot = startSlotById[lesson.id] || {
              patternId,
              day,
              period: parseInt(period, 10)
            };
            lesson.requirementId = lesson.id;
            lesson.intentTag = normalizeIntentTag(lesson);
            lesson.slot = slot;
            lesson.placementId = `pl_${patternId}_${lesson.id}`;
            lesson.reservation = deriveReservation(lesson, slot, patternId);
          }
        }
      }
    }
    if (Array.isArray(unassigned)) {
      for (const lesson of unassigned) {
        if (!isPlainObject(lesson))
          continue;
        lesson.requirementId = lesson.id;
        lesson.intentTag = normalizeIntentTag(lesson);
        lesson.slot = null;
        lesson.placementId = null;
        lesson.reservation = deriveReservation(lesson, null, patternId);
      }
    }
  }
  function buildSlotReservations(schedule, unassigned, patternId = DEFAULT_PATTERN_ID) {
    normalizeScheduleCoordinates(schedule, unassigned, patternId);
    const seen = new Set;
    const reservations = [];
    const collect = (lesson) => {
      if (!isPlainObject(lesson) || !lesson.reservation)
        return;
      const key = `${lesson.reservation.kind}|${lesson.reservation.requirementId}|${slotKey(lesson.reservation.slot)}`;
      if (seen.has(key))
        return;
      seen.add(key);
      reservations.push(deepClone(lesson.reservation));
    };
    if (isPlainObject(schedule)) {
      for (const day of Object.keys(schedule)) {
        const dayObj = schedule[day];
        if (!isPlainObject(dayObj))
          continue;
        for (const period of Object.keys(dayObj)) {
          const cell = dayObj[period];
          if (Array.isArray(cell))
            cell.forEach(collect);
        }
      }
    }
    if (Array.isArray(unassigned))
      unassigned.forEach(collect);
    return reservations;
  }
  function unwrapSchedule(schedule, patternId = DEFAULT_PATTERN_ID) {
    if (!isPlainObject(schedule))
      return schedule ?? null;
    if (isPlainObject(schedule[patternId]))
      return schedule[patternId];
    if (Object.keys(schedule).some((k) => DAY_ORDER.includes(k)))
      return schedule;
    const firstKey = Object.keys(schedule).find((k) => isPlainObject(schedule[k]));
    return firstKey ? schedule[firstKey] : schedule;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/partial.ts
  function deepClone2(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  function isPlainObject2(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function collectPlacedLessons(schedule) {
    const placed = new Map;
    if (!isPlainObject2(schedule))
      return placed;
    for (const day of Object.keys(schedule)) {
      const dayObj = schedule[day];
      if (!isPlainObject2(dayObj))
        continue;
      const periods = Object.keys(dayObj).map((p) => parseInt(p, 10)).filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
      for (const period of periods) {
        const cell = dayObj[period];
        if (!Array.isArray(cell))
          continue;
        for (const lesson of cell) {
          if (isPlainObject2(lesson) && lesson.id !== undefined && !placed.has(lesson.id)) {
            placed.set(lesson.id, { lesson, day, period });
          }
        }
      }
    }
    return placed;
  }
  function countPinnedLessons(schedule) {
    let count = 0;
    collectPlacedLessons(schedule).forEach(({ lesson }) => {
      if (lesson.isLocked)
        count++;
    });
    return count;
  }
  function extractPinnedLessons(schedule, patternId) {
    const grid = unwrapSchedule(schedule, patternId);
    const reservations = buildSlotReservations(grid, [], patternId).filter((r) => r.kind === "pin");
    const placed = collectPlacedLessons(grid);
    const pinned = [];
    const seen = new Set;
    for (const reservation of reservations) {
      const entry = placed.get(reservation.requirementId);
      if (!entry || seen.has(entry.lesson.id))
        continue;
      seen.add(entry.lesson.id);
      pinned.push({ lesson: deepClone2(entry.lesson), reservation: deepClone2(reservation) });
    }
    return pinned;
  }
  function isImmovable(lesson) {
    return !!(lesson && (lesson.isLocked || lesson.isFixed || lesson.manuallyAdjusted));
  }
  function isSpecialRoom(state, room) {
    if (!room || room === "通常教室")
      return false;
    return (state.rooms || []).some((r) => r.name === room);
  }
  function roomCapacity(state, room) {
    const def = (state.rooms || []).find((r) => r.name === room);
    return def ? parseInt(def.capacity) || 1 : 1;
  }
  function physicalBlockReason(state, lesson, day, period) {
    const len = lesson.length || 1;
    for (let i = 0;i < len; i++) {
      const p = period + i;
      for (const cls of lesson.targets || []) {
        const grade = String(cls).split("-")[0] ?? "";
        const limit = parseInt(state.periods?.[grade]?.[day]) || 0;
        if (limit > 0 && p > limit)
          return "学年時限超過";
        if (limit === 0 && state.periods?.[grade])
          return "学年時限超過";
      }
      if (state.globalBlocks && state.globalBlocks[`${day}-${p}`])
        return "全校不可枠";
      const teacherObj = {};
      (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
      if ((lesson.teacherIds || []).some((tid) => teacherObj[tid]?.ngTimes?.[`${day}-${p}`])) {
        return "教員NG枠";
      }
    }
    return null;
  }
  function findViolationLessonIds(state, schedule) {
    const violations = new Set;
    if (!isPlainObject2(schedule))
      return violations;
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
    const rules = state.advancedRules || {};
    const pLevels = rules.priorities || {};
    for (const day of DAYS) {
      for (const period of PERIODS) {
        const cell = schedule[day]?.[period];
        if (!Array.isArray(cell) || cell.length === 0)
          continue;
        const unique = [];
        const seen = new Set;
        for (const lesson of cell) {
          if (isPlainObject2(lesson) && !seen.has(lesson.id)) {
            seen.add(lesson.id);
            unique.push(lesson);
          }
        }
        const byTeacher = new Map;
        const byClass = new Map;
        const byRoom = new Map;
        for (const lesson of unique) {
          for (const tid of lesson.teacherIds || []) {
            if (!byTeacher.has(tid))
              byTeacher.set(tid, []);
            byTeacher.get(tid).push(lesson);
          }
          for (const cls of lesson.targets || []) {
            if (!byClass.has(cls))
              byClass.set(cls, []);
            byClass.get(cls).push(lesson);
          }
          if (isSpecialRoom(state, lesson.room)) {
            if (!byRoom.has(lesson.room))
              byRoom.set(lesson.room, []);
            byRoom.get(lesson.room).push(lesson);
          }
        }
        byTeacher.forEach((ls) => {
          if (ls.length > 1)
            ls.forEach((l) => violations.add(l.id));
        });
        byClass.forEach((ls) => {
          if (ls.length > 1)
            ls.forEach((l) => violations.add(l.id));
        });
        byRoom.forEach((ls, room) => {
          if (ls.length > roomCapacity(state, room))
            ls.forEach((l) => violations.add(l.id));
        });
      }
    }
    collectPlacedLessons(schedule).forEach(({ lesson, day, period }) => {
      if (physicalBlockReason(state, lesson, day, period))
        violations.add(lesson.id);
      const strict = checkStrictRules(lesson, day, period, schedule, state, rules, pLevels, PERIODS);
      if (!strict.valid)
        violations.add(lesson.id);
    });
    return violations;
  }
  function relatedMovableLessonIds(state, schedule, unassigned, violationIds) {
    const placed = collectPlacedLessons(schedule);
    const seedLessons = [...unassigned || []];
    violationIds.forEach((id) => {
      const entry = placed.get(id);
      if (entry)
        seedLessons.push(entry.lesson);
    });
    const classes = new Set;
    const teachers = new Set;
    const rooms = new Set;
    for (const lesson of seedLessons) {
      (lesson.targets || []).forEach((c) => classes.add(c));
      (lesson.teacherIds || []).forEach((t) => teachers.add(t));
      if (isSpecialRoom(state, lesson.room))
        rooms.add(lesson.room);
    }
    const movable = new Set;
    placed.forEach(({ lesson }, id) => {
      if (isImmovable(lesson))
        return;
      const related = violationIds.has(id) || (lesson.targets || []).some((c) => classes.has(c)) || (lesson.teacherIds || []).some((t) => teachers.has(t)) || lesson.room && rooms.has(lesson.room);
      if (related)
        movable.add(id);
    });
    return movable;
  }
  function allMovableLessonIds(schedule) {
    const movable = new Set;
    collectPlacedLessons(schedule).forEach(({ lesson }, id) => {
      if (!isImmovable(lesson))
        movable.add(id);
    });
    return movable;
  }
  function movedManuallyAdjustedIds(beforeSchedule, afterSchedule, _afterUnassigned) {
    const before = collectPlacedLessons(beforeSchedule);
    const after = collectPlacedLessons(afterSchedule);
    const moved = [];
    before.forEach(({ lesson, day, period }, id) => {
      if (!lesson.manuallyAdjusted)
        return;
      const entry = after.get(id);
      if (!entry || entry.day !== day || entry.period !== period)
        moved.push(id);
    });
    return moved;
  }
  function compareOutcome(a, b) {
    if (a.unassigned.length !== b.unassigned.length)
      return a.unassigned.length - b.unassigned.length;
    if (a.violationCount !== b.violationCount)
      return a.violationCount - b.violationCount;
    if (a.movedManualIds.length !== b.movedManualIds.length) {
      return a.movedManualIds.length - b.movedManualIds.length;
    }
    return a.churnCount - b.churnCount;
  }
  function compareRegenerateOutcome(a, b) {
    if (a.unassigned.length !== b.unassigned.length)
      return a.unassigned.length - b.unassigned.length;
    if (a.violationCount !== b.violationCount)
      return a.violationCount - b.violationCount;
    if (a.movedManualIds.length !== b.movedManualIds.length) {
      return a.movedManualIds.length - b.movedManualIds.length;
    }
    return b.churnCount - a.churnCount;
  }
  function attemptPartial(state, baseSchedule, baseUnassigned, movableIds, deadline, random, regenerate = false) {
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
    const rules = state.advancedRules || {};
    const pLevels = rules.priorities || {};
    const teacherObj = {};
    (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const basePlaced = collectPlacedLessons(baseSchedule);
    const origins = new Map;
    basePlaced.forEach(({ day, period }, id) => origins.set(id, { day, period }));
    const schedule = deepClone2(baseSchedule) || {};
    DAYS.forEach((d) => {
      if (!isPlainObject2(schedule[d]))
        schedule[d] = {};
      PERIODS.forEach((p) => {
        if (!Array.isArray(schedule[d][p]))
          schedule[d][p] = [];
      });
    });
    const poolById = new Map;
    (baseUnassigned || []).forEach((lesson) => {
      if (isPlainObject2(lesson) && lesson.id !== undefined && !poolById.has(lesson.id)) {
        poolById.set(lesson.id, deepClone2(lesson));
      }
    });
    movableIds.forEach((id) => {
      const entry = basePlaced.get(id);
      if (entry && !poolById.has(id))
        poolById.set(id, deepClone2(entry.lesson));
    });
    DAYS.forEach((d) => {
      PERIODS.forEach((p) => {
        schedule[d][p] = schedule[d][p].filter((l) => !movableIds.has(l.id));
      });
    });
    const poolIds = new Set(poolById.keys());
    let pool = Array.from(poolById.values());
    const evaluate = (sched, unassigned) => {
      const violationIds = findViolationLessonIds(state, sched);
      const afterPlaced = collectPlacedLessons(sched);
      let churn = 0;
      origins.forEach((origin, id) => {
        const entry = afterPlaced.get(id);
        if (!entry || entry.day !== origin.day || entry.period !== origin.period)
          churn++;
      });
      return {
        schedule: deepClone2(sched),
        unassigned: deepClone2(unassigned),
        violationCount: violationIds.size,
        movedManualIds: movedManuallyAdjustedIds(baseSchedule, sched, unassigned),
        churnCount: churn,
        solved: unassigned.length === 0 && violationIds.size === 0
      };
    };
    let best = evaluate(baseSchedule, baseUnassigned || []);
    const compare = regenerate ? compareRegenerateOutcome : compareOutcome;
    const considerBest = () => {
      const outcome = evaluate(schedule, pool);
      if (compare(outcome, best) < 0)
        best = outcome;
      return outcome;
    };
    const candidate = (lesson, day, period) => {
      const len = lesson.length || 1;
      if (period + len - 1 > Math.max(...PERIODS))
        return null;
      if (physicalBlockReason(state, lesson, day, period))
        return null;
      const strict = checkStrictRules(lesson, day, period, schedule, state, rules, pLevels, PERIODS);
      if (!strict.valid)
        return null;
      const conflicts = [];
      const conflictIds = new Set;
      for (let i = 0;i < len; i++) {
        const cell = schedule[day][period + i] || [];
        const unique = [];
        const seen = new Set;
        for (const ex of cell) {
          if (!seen.has(ex.id)) {
            seen.add(ex.id);
            unique.push(ex);
          }
        }
        let roomCount = 0;
        const roomLessons = [];
        for (const ex of unique) {
          if (ex.id === lesson.id)
            continue;
          const shareClass = (ex.targets || []).some((c) => (lesson.targets || []).includes(c));
          const shareTeacher = (ex.teacherIds || []).some((t) => (lesson.teacherIds || []).includes(t));
          if (shareClass || shareTeacher) {
            if (!poolIds.has(ex.id))
              return null;
            if (!conflictIds.has(ex.id)) {
              conflictIds.add(ex.id);
              conflicts.push(ex);
            }
          }
          if (isSpecialRoom(state, lesson.room) && ex.room === lesson.room) {
            roomCount++;
            roomLessons.push(ex);
          }
        }
        if (isSpecialRoom(state, lesson.room) && roomCount >= roomCapacity(state, lesson.room)) {
          const ejectable = roomLessons.filter((ex) => poolIds.has(ex.id) && !conflictIds.has(ex.id));
          const need = roomCount - roomCapacity(state, lesson.room) + 1;
          if (ejectable.length < need)
            return null;
          ejectable.sort((a, b) => Number(!!a.manuallyAdjusted) - Number(!!b.manuallyAdjusted)).slice(0, need).forEach((ex) => {
            conflictIds.add(ex.id);
            conflicts.push(ex);
          });
        }
      }
      return conflicts;
    };
    const scoreCandidate = (lesson, day, period, conflicts) => {
      let score = conflicts.length * 60000;
      for (const ex of conflicts) {
        score += ex.manuallyAdjusted ? 80000 : 5000;
      }
      const origin = origins.get(lesson.id);
      if (origin) {
        if (regenerate) {
          if (origin.day === day && origin.period === period)
            score += 4000;
        } else if (origin.day === day && origin.period === period) {
          score -= 1000;
        } else if (lesson.manuallyAdjusted) {
          score += 30000;
        } else {
          score += 3000;
        }
      }
      for (let i = 0;i < (lesson.length || 1); i++) {
        score += calcRulePenalty(lesson, day, period + i, schedule, state, rules, pLevels, PERIODS);
      }
      return score + random() * (regenerate ? 3000 : 50);
    };
    const place = (lesson, day, period) => {
      for (let i = 0;i < (lesson.length || 1); i++) {
        if (!Array.isArray(schedule[day][period + i]))
          schedule[day][period + i] = [];
        schedule[day][period + i].push(lesson);
      }
    };
    const removeFromSchedule = (lesson) => {
      DAYS.forEach((d) => {
        PERIODS.forEach((p) => {
          schedule[d][p] = schedule[d][p].filter((l) => l.id !== lesson.id);
        });
      });
    };
    const seedIds = new Set;
    (baseUnassigned || []).forEach((l) => seedIds.add(l.id));
    findViolationLessonIds(state, baseSchedule).forEach((id) => seedIds.add(id));
    const restoreOrder = [...pool].sort((a, b) => {
      const rank = (l) => l.manuallyAdjusted && origins.has(l.id) ? 0 : seedIds.has(l.id) ? 1 : 2;
      return rank(a) - rank(b) || getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj);
    });
    for (const lesson of restoreOrder) {
      if (regenerate)
        break;
      const origin = origins.get(lesson.id);
      if (!origin)
        continue;
      const conflicts = candidate(lesson, origin.day, origin.period);
      if (conflicts && conflicts.length === 0) {
        place(lesson, origin.day, origin.period);
        pool = pool.filter((l) => l.id !== lesson.id);
      }
    }
    considerBest();
    if (best.solved && (!regenerate || best.churnCount > 0))
      return best;
    let progressed = true;
    while (pool.length > 0 && progressed && Date.now() < deadline) {
      progressed = false;
      const ordered = [...pool].sort((a, b) => getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj) + (regenerate ? (random() - 0.5) * 120 : 0));
      for (const lesson of ordered) {
        let bestSlot = null;
        for (const day of DAYS) {
          for (const period of PERIODS) {
            const conflicts = candidate(lesson, day, period);
            if (!conflicts || conflicts.length > 0)
              continue;
            const score = scoreCandidate(lesson, day, period, conflicts);
            if (!bestSlot || score < bestSlot.score)
              bestSlot = { day, period, score };
          }
        }
        if (bestSlot) {
          place(lesson, bestSlot.day, bestSlot.period);
          pool = pool.filter((l) => l.id !== lesson.id);
          progressed = true;
        }
      }
      considerBest();
      if (best.solved && (!regenerate || best.churnCount > 0))
        return best;
    }
    const penaltyMap = {};
    let iterations = 0;
    let stuck = 0;
    const maxIterations = 300 + poolIds.size * 60;
    while (pool.length > 0 && iterations < maxIterations && Date.now() < deadline) {
      iterations++;
      pool.sort((a, b) => getLessonDifficulty(b, teacherObj, roomObj) + (penaltyMap[b.id] || 0) - (getLessonDifficulty(a, teacherObj, roomObj) + (penaltyMap[a.id] || 0)));
      const target = pool.shift();
      penaltyMap[target.id] = (penaltyMap[target.id] || 0) + 50;
      let bestMove = null;
      for (const day of DAYS) {
        for (const period of PERIODS) {
          const conflicts = candidate(target, day, period);
          if (!conflicts || conflicts.length > 3)
            continue;
          const score = scoreCandidate(target, day, period, conflicts);
          if (!bestMove || score < bestMove.score)
            bestMove = { day, period, conflicts, score };
        }
      }
      if (!bestMove) {
        pool.push(target);
        stuck++;
        if (stuck > pool.length * 4 + 8)
          break;
        continue;
      }
      stuck = 0;
      for (const conflict of bestMove.conflicts) {
        removeFromSchedule(conflict);
        if (!pool.some((l) => l.id === conflict.id))
          pool.push(conflict);
      }
      place(target, bestMove.day, bestMove.period);
      const outcome = considerBest();
      if (outcome.solved)
        return outcome;
      if (iterations % 120 === 0 && pool.length > 0) {
        const placedPool = [];
        collectPlacedLessons(schedule).forEach(({ lesson }) => {
          if (poolIds.has(lesson.id) && !lesson.manuallyAdjusted)
            placedPool.push(lesson);
        });
        placedPool.sort(() => random() - 0.5);
        for (const lesson of placedPool.slice(0, 4)) {
          removeFromSchedule(lesson);
          if (!pool.some((l) => l.id === lesson.id))
            pool.push(lesson);
        }
      }
    }
    considerBest();
    return best;
  }
  function partialRegenerate(state, currentSchedule, currentUnassigned, options = {}) {
    const patternId = currentPatternId(state);
    const schedule = unwrapSchedule(deepClone2(currentSchedule), patternId) || {};
    const unassigned = deepClone2(currentUnassigned) || [];
    const random = options.random || Math.random;
    const totalBudget = options.timeLimitMs ?? 9000;
    const start = Date.now();
    const violationIds = findViolationLessonIds(state, schedule);
    const beforePlaced = collectPlacedLessons(schedule);
    const beforeUnassignedIds = new Set((unassigned || []).map((l) => l?.id).filter((id) => id !== undefined));
    const finish = (outcome, stage) => {
      const resultSchedule = deepClone2(outcome.schedule);
      const resultUnassigned = deepClone2(outcome.unassigned);
      const afterPlaced = collectPlacedLessons(resultSchedule);
      let movedLessonCount = 0;
      let placedFromTrayCount = 0;
      beforePlaced.forEach(({ day, period }, id) => {
        const entry = afterPlaced.get(id);
        if (!entry || entry.day !== day || entry.period !== period)
          movedLessonCount++;
      });
      beforeUnassignedIds.forEach((id) => {
        if (afterPlaced.has(id)) {
          placedFromTrayCount++;
          movedLessonCount++;
        }
      });
      const partialStatus = movedLessonCount === 0 ? "unchanged" : "adjusted";
      normalizeScheduleCoordinates(resultSchedule, resultUnassigned, patternId);
      const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
      const teacherObj = {};
      (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
      return {
        schedule: resultSchedule,
        unassigned: resultUnassigned,
        isComplete: resultUnassigned.length === 0,
        reportDetails: {},
        fatalError: false,
        scoreCard: evaluateSchedule(resultSchedule, state, state.advancedRules || {}, (state.advancedRules || {}).priorities || {}, resultUnassigned, teacherObj, DAYS, PERIODS),
        partialStage: stage,
        partialStatus,
        beforeUnassignedCount: unassigned.length,
        beforeViolationCount: violationIds.size,
        movedLessonCount,
        placedFromTrayCount,
        movedManualCount: outcome.movedManualIds.length,
        movedManualIds: outcome.movedManualIds,
        violationCount: outcome.violationCount,
        pinnedCount: countPinnedLessons(resultSchedule)
      };
    };
    const original = {
      schedule,
      unassigned,
      violationCount: violationIds.size,
      movedManualIds: [],
      churnCount: 0,
      solved: unassigned.length === 0 && violationIds.size === 0
    };
    const allMovable = allMovableLessonIds(schedule);
    const hasProblems = unassigned.length > 0 || violationIds.size > 0;
    const movedCountOf = (outcome) => {
      const placed = collectPlacedLessons(outcome.schedule);
      let tray = 0;
      beforeUnassignedIds.forEach((id) => {
        if (placed.has(id))
          tray++;
      });
      return outcome.churnCount + tray;
    };
    if (allMovable.size === 0 && unassigned.length === 0) {
      return finish(original, 1);
    }
    let best = null;
    if (hasProblems) {
      const related = relatedMovableLessonIds(state, schedule, unassigned, violationIds);
      const repair = attemptPartial(state, schedule, unassigned, related, start + Math.max(200, Math.floor(totalBudget / 3)), random);
      if (repair.solved && movedCountOf(repair) > 0)
        return finish(repair, 1);
      if (compareOutcome(repair, original) < 0)
        best = repair;
    }
    const maxAttempts = 6;
    for (let attempt = 0;attempt < maxAttempts; attempt++) {
      const remaining = start + totalBudget - Date.now();
      if (attempt > 0 && remaining <= 0)
        break;
      const slice = Math.max(200, Math.floor(remaining / (maxAttempts - attempt)));
      const outcome = attemptPartial(state, schedule, unassigned, allMovable, Date.now() + slice, random, true);
      const notWorse = outcome.unassigned.length <= unassigned.length && outcome.violationCount <= violationIds.size;
      if (notWorse && movedCountOf(outcome) > 0) {
        if (!best || compareRegenerateOutcome(outcome, best) < 0)
          best = outcome;
        if (outcome.solved)
          break;
      }
    }
    if (best && movedCountOf(best) > 0)
      return finish(best, hasProblems ? 2 : 1);
    return finish(original, 1);
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/safeguards.ts
  var PRINT_EXCEL_NOTICE = "※このExcelは表示・印刷専用です。アプリ再読込には引き継ぎファイルが必要です。";
  function num(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
  }
  function activeClassList(state) {
    const grades = state?.grades;
    if (grades && typeof grades === "object" && Object.keys(grades).length > 0) {
      const classes = [];
      Object.keys(grades).sort((a, b) => num(a) - num(b)).forEach((g) => {
        for (let c = 1;c <= num(grades[g]); c++)
          classes.push(`${g}-${c}`);
      });
      return classes;
    }
    return Object.keys(state?.classAssignments || {});
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/engine.ts
  function generateSchedule(state, currentSchedule, currentUnassigned, options = {}) {
    const startTime = Date.now();
    const TIME_LIMIT = options.timeLimitMs ?? 22000;
    const mode = options.mode || (currentSchedule && currentUnassigned ? "continue" : "full");
    if (mode === "partial") {
      return partialRegenerate(state, currentSchedule, currentUnassigned, {
        timeLimitMs: options.timeLimitMs,
        random: options.random
      });
    }
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
    const patternId = currentPatternId(state);
    currentSchedule = unwrapSchedule(currentSchedule, patternId);
    const teacherObj = {};
    (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
    const teacherMap = {};
    (state.teachers || []).forEach((t) => teacherMap[t.id] = t.name);
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const rules = state.advancedRules || {};
    const pLevels = rules.priorities || {};
    let schedule = {};
    let unassigned = [];
    let reportDetails = {};
    let hasFatalError = false;
    let freeLessons = [];
    let pinnedKeptCount = 0;
    let pinnedDroppedCount = 0;
    if (mode === "full" || !currentSchedule || !currentUnassigned) {
      let lessons = [];
      const activeClasses = new Set(activeClassList(state));
      if (state.specialBlocks) {
        state.specialBlocks.forEach((b) => {
          const targets = (b.targets || []).filter((cls) => activeClasses.has(cls));
          if (targets.length === 0)
            return;
          let tMap = {};
          (b.teachers || []).forEach((t) => tMap[t.id] = parseInt(t.hours) || 0);
          let fTimes = (b.fixedTimes || []).slice();
          for (let i = 0;i < b.hours; i++) {
            let tIds = [];
            (b.teachers || []).forEach((t) => {
              if (tMap[t.id] > 0) {
                tIds.push(t.id);
                tMap[t.id]--;
              }
            });
            let fTime = fTimes.length > 0 ? fTimes.shift() : null;
            lessons.push({
              id: `sp_${b.id}_${i}`,
              subjectId: b.subjectId,
              subject: state.subjects.find((s) => s.id === b.subjectId)?.name || "特殊",
              targets,
              teacherIds: tIds,
              teacherName: tIds.map((id) => teacherMap[id] || "").join(","),
              room: b.room || "通常教室",
              isSpecialist: true,
              length: 1,
              totalHours: b.hours,
              type: "special",
              limitOnePerDay: b.limitOnePerDay === true,
              isFixed: !!fTime,
              fixedTime: fTime
            });
          }
        });
      }
      if (state.classAssignments) {
        Object.keys(state.classAssignments).filter((cls) => activeClasses.has(cls)).forEach((cls) => {
          const grade = cls.split("-")[0] ?? "", data = state.classAssignments[cls];
          (state.subjects || []).forEach((sub) => {
            let stdHrs = parseInt(sub.stdHours?.[grade]) || 0;
            if (stdHrs === 0)
              return;
            let specialHrs = 0;
            if (state.specialBlocks) {
              state.specialBlocks.forEach((b) => {
                if (b.subjectId === sub.id && (b.targets || []).includes(cls))
                  specialHrs += parseInt(b.hours) || 0;
              });
            }
            let remainingHrs = stdHrs - specialHrs;
            if (remainingHrs <= 0)
              return;
            const ovr = data.overrides?.[sub.id] || {}, rName = ovr.room || sub.defaultRoom || "通常教室";
            const isCont = rules.continuousClasses?.some((rc) => rc.subject === sub.name && matchRuleTarget(rc, { targets: [cls] }));
            let fTimes = (ovr.fixedTimes || []).slice();
            let lessonCounter = 0;
            const proc = (tId, h) => {
              if (!tId)
                return;
              const isSp = roomObj[rName] || tId !== data.homeroom;
              let localH = h;
              while (localH > 0 && fTimes.length > 0) {
                let fTime = fTimes.shift();
                lessons.push({ id: `n_${cls}_${sub.id}_f${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: true, fixedTime: fTime });
                localH--;
                lessonCounter++;
              }
              if (isCont && localH >= 2) {
                for (let i = 0;i < Math.floor(localH / 2); i++) {
                  lessons.push({ id: `n_${cls}_${sub.id}_p${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 2, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                  lessonCounter++;
                }
                if (localH % 2 !== 0) {
                  lessons.push({ id: `n_${cls}_${sub.id}_s${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                  lessonCounter++;
                }
              } else {
                for (let i = 0;i < localH; i++) {
                  lessons.push({ id: `n_${cls}_${sub.id}_${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                  lessonCounter++;
                }
              }
            };
            if (ovr.allocations?.length > 0)
              ovr.allocations.forEach((a) => proc(a.teacherId, parseInt(a.hours) || 0));
            else
              proc(ovr.teacherId || data.homeroom, remainingHrs);
          });
        });
      }
      if (currentSchedule) {
        for (const { lesson: pinnedLesson, reservation } of extractPinnedLessons(currentSchedule, patternId)) {
          const matched = lessons.find((l) => l.id === pinnedLesson.id);
          if (matched) {
            if (matched.isFixed) {
              if (matched.fixedTime === `${reservation.slot.day}-${reservation.slot.period}`)
                pinnedKeptCount++;
              else
                pinnedDroppedCount++;
              continue;
            }
            matched.isLocked = true;
            if (pinnedLesson.manuallyAdjusted)
              matched.manuallyAdjusted = true;
            matched.pinSlot = reservation.slot;
          } else if (String(pinnedLesson.id).startsWith("manual_")) {
            const carried = { ...pinnedLesson, isLocked: true, pinSlot: reservation.slot };
            delete carried.slot;
            delete carried.placementId;
            delete carried.reservation;
            lessons.push(carried);
          } else {
            pinnedDroppedCount++;
          }
        }
      }
      DAYS.forEach((d) => {
        schedule[d] = {};
        PERIODS.forEach((p) => schedule[d][p] = []);
      });
      let fixedLessons = lessons.filter((l) => l.isFixed);
      freeLessons = lessons.filter((l) => !l.isFixed && !l.pinSlot);
      for (let fl of fixedLessons) {
        if (!fl.fixedTime)
          continue;
        let [fd, fpStr] = fl.fixedTime.split("-");
        let fp = parseInt(fpStr);
        let grade = fl.targets[0].split("-")[0], physicalOk = true, reason = "";
        if (fp > (state.periods[grade]?.[fd] || 0)) {
          physicalOk = false;
          reason = "学年時限超過";
        } else if (state.globalBlocks && state.globalBlocks[`${fd}-${fp}`]) {
          physicalOk = false;
          reason = "全校不可枠";
        } else if (fl.teacherIds.some((tid) => teacherObj[tid]?.ngTimes?.[`${fd}-${fp}`])) {
          physicalOk = false;
          reason = "教員NG枠";
        } else if (fl.room && roomObj[fl.room]) {
          const cap = roomObj[fl.room].capacity || 1;
          const count = schedule[fd] && schedule[fd][fp] ? schedule[fd][fp].filter((l) => l.room === fl.room).length : 0;
          if (count >= cap) {
            physicalOk = false;
            reason = `教室(${fl.room})定員`;
          }
        }
        if (!physicalOk) {
          hasFatalError = true;
          reportDetails[fl.id] = { target: fl.targets.join(","), subject: fl.subject, causes: [{ type: "物理的衝突", detail: `「${fd}${fp}固定」が${reason}により配置不可能です。`, impact: 100 }] };
        } else {
          if (!schedule[fd])
            schedule[fd] = {};
          if (!schedule[fd][fp])
            schedule[fd][fp] = [];
          schedule[fd][fp].push(fl);
        }
      }
      for (let pl of lessons.filter((l) => l.pinSlot)) {
        const pd = pl.pinSlot.day, pp = pl.pinSlot.period;
        let physicalOk = true, reason = "";
        for (let i = 0;i < (pl.length || 1) && physicalOk; i++) {
          const cp = pp + i;
          if (pl.targets.some((cls) => cp > (state.periods[cls.split("-")[0] ?? ""]?.[pd] || 0))) {
            physicalOk = false;
            reason = "学年時限超過";
          } else if (state.globalBlocks && state.globalBlocks[`${pd}-${cp}`]) {
            physicalOk = false;
            reason = "全校不可枠";
          } else if (pl.teacherIds.some((tid) => teacherObj[tid]?.ngTimes?.[`${pd}-${cp}`])) {
            physicalOk = false;
            reason = "教員NG枠";
          } else if ((schedule[pd]?.[cp] || []).some((l) => l.targets.some((cls) => pl.targets.includes(cls)) || l.teacherIds.some((tid) => pl.teacherIds.includes(tid)))) {
            physicalOk = false;
            reason = "固定枠・他のピン留めとの衝突";
          } else if (pl.room && roomObj[pl.room]) {
            const cap = roomObj[pl.room].capacity || 1;
            const count = (schedule[pd]?.[cp] || []).filter((l) => l.room === pl.room).length;
            if (count >= cap) {
              physicalOk = false;
              reason = `教室(${pl.room})定員`;
            }
          }
        }
        if (!physicalOk) {
          hasFatalError = true;
          reportDetails[pl.id] = { target: pl.targets.join(","), subject: pl.subject, causes: [{ type: "物理的衝突", detail: `「${pd}${pp}ピン留め」が${reason}により配置不可能です。ピン留めを解除するか、設定を見直してください。`, impact: 100 }] };
        } else {
          for (let i = 0;i < (pl.length || 1); i++) {
            if (!schedule[pd])
              schedule[pd] = {};
            if (!schedule[pd][pp + i])
              schedule[pd][pp + i] = [];
            schedule[pd][pp + i].push(pl);
          }
          pinnedKeptCount++;
        }
      }
      if (hasFatalError) {
        lessons.forEach((l) => delete l.pinSlot);
        normalizeScheduleCoordinates(schedule, lessons, patternId);
        return { schedule, unassigned: lessons, isComplete: false, reportDetails, fatalError: true, scoreCard: null, pinnedKeptCount, pinnedDroppedCount };
      }
    } else {
      schedule = JSON.parse(JSON.stringify(currentSchedule));
      let tempUnassigned = JSON.parse(JSON.stringify(currentUnassigned));
      DAYS.forEach((d) => {
        PERIODS.forEach((p) => {
          if (schedule[d] && schedule[d][p]) {
            let kept = [];
            schedule[d][p].forEach((l) => {
              if (l.isLocked || l.isFixed) {
                kept.push(l);
              } else {
                if (!freeLessons.some((fl) => fl.id === l.id))
                  freeLessons.push(l);
              }
            });
            schedule[d][p] = kept;
          }
        });
      });
      if (tempUnassigned) {
        tempUnassigned.forEach((l) => {
          if (!freeLessons.some((fl) => fl.id === l.id))
            freeLessons.push(l);
        });
      }
    }
    freeLessons.sort((a, b) => getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj));
    for (let lesson of freeLessons) {
      let placed = false, candidates = [];
      DAYS.forEach((d) => PERIODS.forEach((p) => candidates.push({ d, p })));
      candidates.sort(() => Math.random() - 0.5);
      for (let { d, p } of candidates) {
        if (p + (lesson.length || 1) - 1 > Math.max(...PERIODS))
          continue;
        let can = true;
        for (let i = 0;i < (lesson.length || 1); i++) {
          const g = lesson.targets[0].split("-")[0];
          if (p + i > (state.periods[g]?.[d] || 0) || state.globalBlocks && state.globalBlocks[`${d}-${p + i}`] || lesson.teacherIds.some((tid) => teacherObj[tid]?.ngTimes?.[`${d}-${p + i}`])) {
            can = false;
            break;
          }
          if (schedule[d][p + i] && schedule[d][p + i].some((l) => l.targets.some((t) => lesson.targets.includes(t)) || l.teacherIds.some((tid) => lesson.teacherIds.includes(tid)))) {
            can = false;
            break;
          }
          if (lesson.room && roomObj[lesson.room]) {
            const cap = roomObj[lesson.room].capacity || 1;
            const currentCount = (schedule[d][p + i] || []).filter((l) => l.room === lesson.room).length;
            if (currentCount >= cap) {
              can = false;
              break;
            }
          }
        }
        if (can) {
          const strictRes = checkStrictRules(lesson, d, p, schedule, state, rules, pLevels, PERIODS);
          if (!strictRes.valid)
            can = false;
        }
        if (can) {
          for (let i = 0;i < (lesson.length || 1); i++) {
            if (!schedule[d][p + i])
              schedule[d][p + i] = [];
            schedule[d][p + i].push(lesson);
          }
          placed = true;
          break;
        }
      }
      if (!placed)
        unassigned.push(lesson);
    }
    let loopCount = 0, stuckCounter = 0, minUnassigned = unassigned.length, penaltyMap = {};
    while (unassigned.length > 0 && Date.now() - startTime < TIME_LIMIT) {
      loopCount++;
      const progress = (Date.now() - startTime) / TIME_LIMIT;
      if (unassigned.length < minUnassigned) {
        minUnassigned = unassigned.length;
        stuckCounter = 0;
      } else {
        stuckCounter++;
      }
      if (minUnassigned > 0 && stuckCounter > 120 && progress < 0.85) {
        stuckCounter = 0;
        let allPlaced = [];
        DAYS.forEach((d) => PERIODS.forEach((p) => {
          (schedule[d]?.[p] || []).forEach((l) => {
            if (!l.isFixed && !l.isLocked && !allPlaced.some((pl) => pl.id === l.id))
              allPlaced.push(l);
          });
        }));
        allPlaced.sort(() => Math.random() - 0.5);
        let destroyCount = Math.floor(Math.random() * 6) + 5;
        for (let i = 0;i < Math.min(destroyCount, allPlaced.length); i++) {
          removeLesson(allPlaced[i], schedule);
          unassigned.push(allPlaced[i]);
        }
        continue;
      } else if (stuckCounter > 250) {
        break;
      }
      unassigned.sort((a, b) => getLessonDifficulty(b, teacherObj, roomObj) + (penaltyMap[b.id] || 0) - (getLessonDifficulty(a, teacherObj, roomObj) + (penaltyMap[a.id] || 0)));
      const target = unassigned.shift(), len = target.length || 1;
      penaltyMap[target.id] = (penaltyMap[target.id] || 0) + 50;
      let bestMoves = [];
      const searchGrid = [];
      DAYS.forEach((d) => PERIODS.forEach((p) => searchGrid.push({ d, p })));
      searchGrid.sort(() => Math.random() - 0.5);
      for (let { d, p } of searchGrid) {
        if (p + len - 1 > Math.max(...PERIODS))
          continue;
        let canPlaceBase = true, conflicts = [];
        const strictRes = checkStrictRules(target, d, p, schedule, state, rules, pLevels, PERIODS);
        if (!strictRes.valid)
          canPlaceBase = false;
        if (canPlaceBase) {
          for (let i = 0;i < len; i++) {
            let currP = p + i, g = target.targets[0].split("-")[0];
            if (currP > (state.periods[g]?.[d] || 0) || state.globalBlocks[`${d}-${currP}`] || target.teacherIds.some((tid) => teacherObj[tid]?.ngTimes?.[`${d}-${currP}`])) {
              canPlaceBase = false;
              break;
            }
            (schedule[d]?.[currP] || []).forEach((ex) => {
              if (target.teacherIds.some((tid) => ex.teacherIds.includes(tid)) || target.targets.some((tgt) => ex.targets.includes(tgt)) || target.room && roomObj[target.room] && target.room === ex.room) {
                if (ex.isFixed || ex.isLocked)
                  canPlaceBase = false;
                else if (!conflicts.some((c) => c.id === ex.id))
                  conflicts.push(ex);
              }
            });
          }
        }
        if (!canPlaceBase || conflicts.length > (progress < 0.8 ? 3 : 2))
          continue;
        let penalty = 0;
        for (let i = 0;i < len; i++)
          penalty += calcRulePenalty(target, d, p + i, schedule, state, rules, pLevels, PERIODS);
        bestMoves.push({ d, p, conflicts, score: conflicts.length * 20000 + penalty + Math.random() * 50 });
      }
      if (bestMoves.length === 0) {
        unassigned.push(target);
        continue;
      }
      bestMoves.sort((a, b) => a.score - b.score);
      let chosen = bestMoves[0];
      let toRemove = [...chosen.conflicts];
      toRemove.forEach((c) => {
        removeLesson(c, schedule);
        unassigned.push(c);
      });
      for (let i = 0;i < len; i++) {
        if (!schedule[chosen.d][chosen.p + i])
          schedule[chosen.d][chosen.p + i] = [];
        schedule[chosen.d][chosen.p + i].push(target);
      }
    }
    const scoreCard = evaluateSchedule(schedule, state, rules, pLevels, unassigned, teacherObj, DAYS, PERIODS);
    DAYS.forEach((d) => PERIODS.forEach((p) => (schedule[d]?.[p] || []).forEach((l) => delete l.pinSlot)));
    unassigned.forEach((l) => delete l.pinSlot);
    normalizeScheduleCoordinates(schedule, unassigned, patternId);
    return { schedule, unassigned, isComplete: unassigned.length === 0, reportDetails, fatalError: hasFatalError, scoreCard, pinnedKeptCount, pinnedDroppedCount };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/io.ts
  function newSheet(name) {
    return {
      name,
      cells: new Map,
      merges: [],
      colWidths: new Map,
      rowHeights: new Map,
      frozenRows: 0,
      frozenCols: 0,
      maxRow: 0,
      maxCol: 0
    };
  }
  function key(r, c) {
    return `${r},${c}`;
  }
  function cell(sheet, r, c) {
    const k = key(r, c);
    let existing = sheet.cells.get(k);
    if (!existing) {
      existing = { v: "" };
      sheet.cells.set(k, existing);
    }
    if (r > sheet.maxRow)
      sheet.maxRow = r;
    if (c > sheet.maxCol)
      sheet.maxCol = c;
    return existing;
  }
  function setRangeValues(sheet, r, c, values, fmt) {
    values.forEach((row, ri) => {
      row.forEach((v, ci) => {
        const cl = cell(sheet, r + ri, c + ci);
        cl.v = v;
        if (fmt)
          Object.assign(cl, fmt);
      });
    });
  }
  function formatRange(sheet, r, c, numRows, numCols, fmt) {
    for (let ri = 0;ri < numRows; ri++) {
      for (let ci = 0;ci < numCols; ci++) {
        Object.assign(cell(sheet, r + ri, c + ci), fmt);
      }
    }
  }
  function setBackgrounds(sheet, r, c, backgrounds) {
    backgrounds.forEach((row, ri) => {
      row.forEach((bg, ci) => {
        cell(sheet, r + ri, c + ci).bg = bg;
      });
    });
  }
  function setFontColors(sheet, r, c, colors) {
    colors.forEach((row, ri) => {
      row.forEach((fc, ci) => {
        cell(sheet, r + ri, c + ci).fontColor = fc;
      });
    });
  }
  function createSubjectHoursSheet(sheetName, schedule, data) {
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(data);
    const sheet = newSheet(sheetName);
    let classes = [];
    if (data.grades) {
      Object.keys(data.grades).sort((a, b) => parseInt(a) - parseInt(b)).forEach((g) => {
        for (let c = 1;c <= data.grades[g]; c++)
          classes.push(`${g}-${c}`);
      });
    } else if (data.classAssignments) {
      classes = Object.keys(data.classAssignments).sort();
    }
    let subjects = [];
    if (data.subjects) {
      subjects = data.subjects.map((s) => s.name);
    }
    let counts = {};
    classes.forEach((c) => {
      counts[c] = {};
      subjects.forEach((s) => counts[c][s] = 0);
    });
    DAYS.forEach((d) => {
      PERIODS.forEach((p) => {
        if (schedule[d] && schedule[d][p]) {
          schedule[d][p].forEach((lesson) => {
            let sub = lesson.subject;
            if (!subjects.includes(sub)) {
              subjects.push(sub);
              classes.forEach((c) => {
                if (counts[c] === undefined)
                  counts[c] = {};
                counts[c][sub] = 0;
              });
            }
            if (lesson.targets) {
              lesson.targets.forEach((c) => {
                if (counts[c] !== undefined) {
                  counts[c][sub] = (counts[c][sub] || 0) + 1;
                }
              });
            }
          });
        }
      });
    });
    let gridValues = [];
    let headerRow = ["教科 \\ クラス", ...classes, "合計"];
    gridValues.push(headerRow);
    subjects.forEach((sub) => {
      let row = [sub];
      let rowTotal = 0;
      classes.forEach((c) => {
        let count = counts[c][sub] || 0;
        row.push(count > 0 ? count : "");
        rowTotal += count;
      });
      row.push(rowTotal > 0 ? rowTotal : "");
      gridValues.push(row);
    });
    let totalRow = ["合計"];
    let allTotal = 0;
    classes.forEach((c) => {
      let colTotal = 0;
      subjects.forEach((sub) => {
        colTotal += counts[c][sub] || 0;
      });
      totalRow.push(colTotal > 0 ? colTotal : "");
      allTotal += colTotal;
    });
    totalRow.push(allTotal > 0 ? allTotal : "");
    gridValues.push(totalRow);
    const numRows = gridValues.length;
    const numCols = gridValues[0].length;
    setRangeValues(sheet, 1, 1, gridValues, { align: "center", valign: "middle", fontSize: 10 });
    formatRange(sheet, 1, 1, 1, numCols, { bold: true, bg: "#e2e8f0" });
    formatRange(sheet, 1, 1, numRows, 1, { bold: true, bg: "#f8fafc" });
    formatRange(sheet, numRows, 1, 1, numCols, { bold: true, bg: "#f1f5f9" });
    formatRange(sheet, 1, numCols, numRows, 1, { bold: true, bg: "#f1f5f9" });
    formatRange(sheet, numRows, numCols, 1, 1, { bg: "#e2e8f0" });
    formatRange(sheet, 1, 1, numRows, numCols, { border: true });
    sheet.frozenRows = 1;
    sheet.frozenCols = 1;
    sheet.colWidths.set(1, 120);
    for (let i = 2;i <= numCols; i++) {
      sheet.colWidths.set(i, 45);
    }
    return sheet;
  }
  function createMatrixSheet(sheetName, schedule, data, type) {
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(data);
    const sheet = newSheet(sheetName);
    let rows = [];
    if (type === "class") {
      Object.keys(data.grades).forEach((g) => {
        for (let c = 1;c <= data.grades[g]; c++)
          rows.push({ id: `${g}-${c}`, name: `${g}-${c}` });
      });
    } else if (type === "teacher") {
      rows = (data.teachers || []).map((t) => ({ id: t.id, name: t.name }));
    } else if (type === "room") {
      rows = (data.rooms || []).map((r) => ({ id: r.name, name: r.name }));
    }
    const totalCols = 1 + DAYS.length * PERIODS.length;
    const totalRows = rows.length + 2;
    let headerRow1 = ["軸 \\ 曜日"];
    let headerRow2 = ["時限"];
    DAYS.forEach((d) => {
      for (let i = 0;i < PERIODS.length; i++)
        headerRow1.push(i === 0 ? `${d}曜` : "");
      PERIODS.forEach((p) => headerRow2.push(p));
    });
    setRangeValues(sheet, 1, 1, [headerRow1], { bold: true, bg: "#e2e8f0", align: "center", fontSize: 9 });
    setRangeValues(sheet, 2, 1, [headerRow2], { bold: true, bg: "#f8fafc", align: "center", fontSize: 9 });
    let c = 2;
    DAYS.forEach(() => {
      if (PERIODS.length > 1)
        sheet.merges.push({ row: 1, col: c, numRows: 1, numCols: PERIODS.length });
      c += PERIODS.length;
    });
    let backgrounds = [];
    let gridValues = [];
    rows.forEach((item) => {
      let rowData = [item.name];
      let rowColors = ["#ffffff"];
      DAYS.forEach((d) => {
        PERIODS.forEach((p) => {
          let cellText = "", cellColor = "#ffffff";
          if (schedule[d] && schedule[d][p]) {
            let targetLessons = [];
            if (type === "class")
              targetLessons = schedule[d][p].filter((l) => l.targets && l.targets.includes(item.id));
            else if (type === "teacher")
              targetLessons = schedule[d][p].filter((l) => l.teacherIds && l.teacherIds.includes(item.id));
            else if (type === "room")
              targetLessons = schedule[d][p].filter((l) => l.room === item.id);
            if (targetLessons.length > 0) {
              let l = targetLessons[0];
              if (targetLessons.length > 1) {
                cellText = `重
` + l.subject;
                cellColor = "#ffcdd2";
              } else {
                let subT = type === "class" ? l.teacherName || "" : l.targets ? l.targets.join(",") : "";
                if (type === "room")
                  subT = (l.targets ? l.targets.join(",") : "") + " " + (l.teacherName || "");
                cellText = `${l.subject}
${subT}`;
                cellColor = getSubjectColor(l.subject, data);
              }
            }
          }
          rowData.push(cellText);
          rowColors.push(cellColor);
        });
      });
      gridValues.push(rowData);
      backgrounds.push(rowColors);
    });
    if (gridValues.length > 0) {
      setRangeValues(sheet, 3, 1, gridValues);
      setBackgrounds(sheet, 3, 1, backgrounds);
    }
    for (let r = 3;r < 3 + rows.length; r++)
      sheet.rowHeights.set(r, 40);
    sheet.colWidths.set(1, 80);
    for (let col = 2;col <= totalCols; col++)
      sheet.colWidths.set(col, 45);
    formatRange(sheet, 1, 1, totalRows, totalCols, { border: true, align: "center", valign: "middle", wrap: true, fontSize: 8 });
    sheet.frozenRows = 2;
    sheet.frozenCols = 1;
    return sheet;
  }
  function createIndividualSheet(sheetName, schedule, data, type) {
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(data);
    const sheet = newSheet(sheetName);
    let items = [];
    if (type === "class") {
      Object.keys(data.grades).forEach((g) => {
        for (let c = 1;c <= data.grades[g]; c++)
          items.push(`${g}-${c}`);
      });
    } else if (type === "teacher") {
      items = (data.teachers || []).map((t) => ({ id: t.id, name: t.name }));
    }
    let currentRow = 1;
    items.forEach((item) => {
      let title = type === "class" ? `${item} 時間割` : `${item.name} 先生 時間割`;
      let targetId = type === "class" ? item : item.id;
      let totalCols = DAYS.length + 1;
      if (type === "class")
        totalCols += 2;
      sheet.merges.push({ row: currentRow, col: 1, numRows: 1, numCols: totalCols });
      const titleCell = cell(sheet, currentRow, 1);
      titleCell.v = title;
      Object.assign(titleCell, { bold: true, fontSize: 14, bg: "#e2e8f0", align: "center", valign: "middle" });
      currentRow++;
      let header = ["時限 \\ 曜日", ...DAYS];
      if (type === "class") {
        header.push("各教科", "時数 (目標)");
      }
      setRangeValues(sheet, currentRow, 1, [header], { bold: true, bg: "#f8fafc", align: "center", valign: "middle" });
      if (type === "class") {
        formatRange(sheet, currentRow, DAYS.length + 2, 1, 2, { bg: "#eff6ff" });
      }
      currentRow++;
      let counts = {};
      let stdHours = {};
      let subjectList = [];
      if (type === "class") {
        const grade = targetId.split("-")[0];
        (data.subjects || []).forEach((sub) => {
          let std = parseInt(sub.stdHours?.[grade]) || 0;
          stdHours[sub.name] = std;
          counts[sub.name] = 0;
        });
        DAYS.forEach((d) => {
          PERIODS.forEach((p) => {
            if (schedule[d] && schedule[d][p]) {
              schedule[d][p].forEach((l) => {
                if (l.targets && l.targets.includes(targetId)) {
                  counts[l.subject] = (counts[l.subject] || 0) + 1;
                }
              });
            }
          });
        });
        Object.keys(counts).forEach((sub) => {
          if (counts[sub] > 0 || stdHours[sub] > 0) {
            subjectList.push(sub);
          }
        });
        subjectList.sort((a, b) => {
          let idxA = data.subjects.findIndex((s) => s.name === a);
          let idxB = data.subjects.findIndex((s) => s.name === b);
          if (idxA === -1)
            idxA = 999;
          if (idxB === -1)
            idxB = 999;
          return idxA - idxB;
        });
      }
      let startRow = currentRow;
      let maxRows = Math.max(PERIODS.length, type === "class" ? subjectList.length + 1 : 0);
      for (let i = 0;i < maxRows; i++) {
        let rowData = [];
        let rowColors = [];
        if (i < PERIODS.length) {
          let p = PERIODS[i];
          rowData.push(`${p}限`);
          rowColors.push("#f8fafc");
          DAYS.forEach((d) => {
            let cellText = "", cellColor = "#ffffff";
            if (schedule[d] && schedule[d][p]) {
              let targets = schedule[d][p].filter((l) => l.targets && l.targets.includes(targetId) || type === "teacher" && l.teacherIds && l.teacherIds.includes(targetId));
              if (targets.length > 0) {
                let l = targets[0];
                if (targets.length > 1) {
                  cellText = "重複";
                  cellColor = "#ffcdd2";
                } else {
                  cellText = type === "class" ? `${l.subject}
(${l.teacherName || ""})` : `${l.subject}
(${l.targets ? l.targets.join(",") : ""})`;
                  cellColor = getSubjectColor(l.subject, data);
                }
              }
            }
            rowData.push(cellText);
            rowColors.push(cellColor);
          });
        } else {
          for (let j = 0;j <= DAYS.length; j++) {
            rowData.push("");
            rowColors.push("#ffffff");
          }
        }
        let statsFonts = [];
        if (type === "class") {
          if (i < subjectList.length) {
            let sub = subjectList[i];
            let count = counts[sub] || 0;
            let std = stdHours[sub] || 0;
            let diff = count - std;
            let text = `${count}`;
            let fColor = "#64748b";
            if (std > 0) {
              text += ` (${std})`;
              if (diff < 0) {
                text += ` ⚠️${-diff}不足`;
                fColor = "#e11d48";
              } else if (diff > 0) {
                text += ` ⚠️${diff}超過`;
                fColor = "#d97706";
              }
            }
            rowData.push(sub, text);
            statsFonts.push("#334155", fColor);
          } else if (i === subjectList.length) {
            let totalCount = 0;
            let totalStd = 0;
            subjectList.forEach((s) => {
              totalCount += counts[s] || 0;
              totalStd += stdHours[s] || 0;
            });
            let diff = totalCount - totalStd;
            let text = `${totalCount}`;
            let fColor = "#475569";
            if (totalStd > 0) {
              text += ` (${totalStd})`;
              if (diff < 0) {
                text += ` ⚠️${-diff}不足`;
                fColor = "#e11d48";
              } else if (diff > 0) {
                text += ` ⚠️${diff}超過`;
                fColor = "#d97706";
              }
            }
            rowData.push("合計", text);
            statsFonts.push("#0f172a", fColor);
          } else {
            rowData.push("", "");
            statsFonts.push("#000000", "#000000");
          }
          rowColors.push("#ffffff", "#ffffff");
        }
        setRangeValues(sheet, currentRow, 1, [rowData], { align: "center", valign: "middle", wrap: true, fontSize: 10 });
        setBackgrounds(sheet, currentRow, 1, [rowColors]);
        if (type === "class") {
          setFontColors(sheet, currentRow, DAYS.length + 2, [statsFonts]);
          if (i === subjectList.length) {
            formatRange(sheet, currentRow, DAYS.length + 2, 1, 2, { bold: true, bg: "#f1f5f9" });
          }
        }
        currentRow++;
      }
      formatRange(sheet, startRow - 1, 1, PERIODS.length + 1, DAYS.length + 1, { border: true });
      if (type === "class") {
        let statsRows = subjectList.length + 2;
        formatRange(sheet, startRow - 1, DAYS.length + 2, statsRows, 2, { border: true });
        sheet.colWidths.set(DAYS.length + 2, 80);
        sheet.colWidths.set(DAYS.length + 3, 120);
      }
      for (let r = startRow;r < startRow + PERIODS.length; r++)
        sheet.rowHeights.set(r, 60);
      if (type === "class" && maxRows > PERIODS.length) {
        for (let r = startRow + PERIODS.length;r < startRow + maxRows; r++)
          sheet.rowHeights.set(r, 25);
      }
      currentRow += 2;
    });
    return sheet;
  }
  function appendPrintNotice(sheet) {
    const row = sheet.maxRow + 2;
    const notice = cell(sheet, row, 1);
    notice.v = PRINT_EXCEL_NOTICE;
    Object.assign(notice, { fontSize: 8, fontColor: "#64748b", align: "left", valign: "middle" });
    if (sheet.maxCol > 1) {
      sheet.merges.push({ row, col: 1, numRows: 1, numCols: sheet.maxCol });
    }
  }
  function buildExportSheets(schedule, data, options) {
    schedule = unwrapSchedule(schedule, currentPatternId(data));
    options = options || {};
    let pdfOpts = options.pdf || {};
    let ssOpts = options.spreadsheet || {};
    if (options.printThreeSheets || !options.pdf && !options.spreadsheet) {
      pdfOpts = {};
      ssOpts = { matrixClass: true, matrixTeacher: true, matrixRoom: true };
    }
    const reqMatrixClass = ssOpts.matrixClass || pdfOpts.matrixClass;
    const reqMatrixTeacher = ssOpts.matrixTeacher || pdfOpts.matrixTeacher;
    const reqMatrixRoom = ssOpts.matrixRoom || pdfOpts.matrixRoom;
    const reqIndivClass = ssOpts.individualClass || pdfOpts.individualClass;
    const reqIndivTeacher = ssOpts.individualTeacher || pdfOpts.individualTeacher;
    const reqSubjectHours = ssOpts.subjectHours || pdfOpts.subjectHours;
    const sheets = [];
    if (reqMatrixClass)
      sheets.push(createMatrixSheet(`全体(クラス)`, schedule, data, "class"));
    if (reqMatrixTeacher)
      sheets.push(createMatrixSheet(`全体(教員)`, schedule, data, "teacher"));
    if (reqMatrixRoom)
      sheets.push(createMatrixSheet(`全体(教室)`, schedule, data, "room"));
    if (reqIndivClass)
      sheets.push(createIndividualSheet(`各クラス`, schedule, data, "class"));
    if (reqIndivTeacher)
      sheets.push(createIndividualSheet(`各教員`, schedule, data, "teacher"));
    if (reqSubjectHours)
      sheets.push(createSubjectHoursSheet(`教科時数一覧`, schedule, data));
    sheets.forEach(appendPrintNotice);
    return sheets;
  }
  function buildExpectedLessonsForImport(state) {
    let lessons = [];
    const teacherMap = {};
    (state.teachers || []).forEach((t) => teacherMap[t.id] = t.name);
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const rules = state.advancedRules || {};
    const activeClasses = new Set(activeClassList(state));
    if (state.specialBlocks) {
      state.specialBlocks.forEach((b) => {
        const targets = (b.targets || []).filter((cls) => activeClasses.has(cls));
        if (targets.length === 0)
          return;
        let tMap = {};
        (b.teachers || []).forEach((t) => tMap[t.id] = parseInt(t.hours) || 0);
        let fTimes = (b.fixedTimes || []).slice();
        for (let i = 0;i < b.hours; i++) {
          let tIds = [];
          (b.teachers || []).forEach((t) => {
            if (tMap[t.id] > 0) {
              tIds.push(t.id);
              tMap[t.id]--;
            }
          });
          let fTime = fTimes.length > 0 ? fTimes.shift() : null;
          lessons.push({ id: `sp_${b.id}_${i}`, subjectId: b.subjectId, subject: state.subjects.find((s) => s.id === b.subjectId)?.name || "特殊", targets, teacherIds: tIds, teacherName: tIds.map((id) => teacherMap[id] || "").join(","), room: b.room || "通常教室", isSpecialist: true, length: 1, totalHours: b.hours, type: "special", limitOnePerDay: b.limitOnePerDay === true, isFixed: !!fTime, fixedTime: fTime });
        }
      });
    }
    if (state.classAssignments) {
      Object.keys(state.classAssignments).filter((cls) => activeClasses.has(cls)).forEach((cls) => {
        const grade = cls.split("-")[0] ?? "", data = state.classAssignments[cls];
        (state.subjects || []).forEach((sub) => {
          let stdHrs = parseInt(sub.stdHours?.[grade]) || 0;
          if (stdHrs === 0)
            return;
          let specialHrs = 0;
          if (state.specialBlocks) {
            state.specialBlocks.forEach((b) => {
              if (b.subjectId === sub.id && (b.targets || []).includes(cls))
                specialHrs += parseInt(b.hours) || 0;
            });
          }
          let remainingHrs = stdHrs - specialHrs;
          if (remainingHrs <= 0)
            return;
          const ovr = data.overrides?.[sub.id] || {}, rName = ovr.room || sub.defaultRoom || "通常教室";
          const isCont = rules.continuousClasses?.some((rc) => rc.subject === sub.name && matchRuleTarget(rc, { targets: [cls] }));
          let fTimes = (ovr.fixedTimes || []).slice();
          let lessonCounter = 0;
          const proc = (tId, h) => {
            if (!tId)
              return;
            const isSp = roomObj[rName] || tId !== data.homeroom;
            let localH = h;
            while (localH > 0 && fTimes.length > 0) {
              let fTime = fTimes.shift();
              lessons.push({ id: `n_${cls}_${sub.id}_f${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: !!fTime, fixedTime: fTime });
              localH--;
              lessonCounter++;
            }
            if (isCont && localH >= 2) {
              for (let i = 0;i < Math.floor(localH / 2); i++) {
                lessons.push({ id: `n_${cls}_${sub.id}_p${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 2, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                lessonCounter++;
              }
              if (localH % 2 !== 0) {
                lessons.push({ id: `n_${cls}_${sub.id}_s${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                lessonCounter++;
              }
            } else {
              for (let i = 0;i < localH; i++) {
                lessons.push({ id: `n_${cls}_${sub.id}_${lessonCounter}`, subjectId: sub.id, subject: sub.name, targets: [cls], teacherIds: [tId], teacherName: teacherMap[tId] || "", room: rName, isSpecialist: isSp, length: 1, totalHours: remainingHrs, type: "normal", limitOnePerDay: false, isFixed: false });
                lessonCounter++;
              }
            }
          };
          if (ovr.allocations?.length > 0)
            ovr.allocations.forEach((a) => proc(a.teacherId, parseInt(a.hours) || 0));
          else
            proc(ovr.teacherId || data.homeroom, remainingHrs);
        });
      });
    }
    const patternId = currentPatternId(state);
    lessons.forEach((l) => annotateRequirementLesson(l, patternId));
    return lessons;
  }
  function handleImportFromValues(values, state) {
    try {
      if (!values)
        return { success: false, message: "対象の「全体(クラス)」シートが見つかりません。エクスポート時のシート名を確認してください。" };
      if (values.length < 3)
        return { success: false, message: "シートにデータが存在しません。" };
      const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
      let importedSchedule = {};
      DAYS.forEach((d) => {
        importedSchedule[d] = {};
        PERIODS.forEach((p) => importedSchedule[d][p] = []);
      });
      let errorLog = [];
      let importCount = 0;
      const dayRow = values[0];
      const periodRow = values[1];
      const colMap = {};
      let currentDay = "";
      for (let c = 1;c < dayRow.length; c++) {
        if (dayRow[c] !== "")
          currentDay = dayRow[c].replace("曜", "").trim();
        let pStr = periodRow[c];
        if (currentDay && pStr) {
          colMap[c] = { day: currentDay, period: parseInt(pStr, 10) };
        }
      }
      const teacherNameMap = {};
      (state.teachers || []).forEach((t) => teacherNameMap[t.name.trim()] = t.id);
      const subjectMap = {};
      (state.subjects || []).forEach((s) => subjectMap[s.name.trim()] = s.id);
      for (let r = 2;r < values.length; r++) {
        const row = values[r];
        const clsName = row[0] ? row[0].toString().trim() : "";
        if (!clsName)
          continue;
        for (let c = 1;c < row.length; c++) {
          const cellValue = row[c] ? row[c].toString().trim() : "";
          if (!cellValue)
            continue;
          const cellInfo = colMap[c];
          if (!cellInfo)
            continue;
          const lines = cellValue.split(`
`).map((l) => l.trim());
          if (lines[0] === "重")
            continue;
          const subjectName = lines[0];
          const subId = subjectMap[subjectName];
          if (!subId) {
            errorLog.push(`${clsName}の${cellInfo.day}曜${cellInfo.period}限: 教科「${subjectName}」が未登録です。`);
            continue;
          }
          const teacherName = lines.length > 1 ? lines[1] : "";
          let tIds = [];
          if (teacherName) {
            const names = teacherName.split(",").map((n) => n.trim());
            names.forEach((n) => {
              if (teacherNameMap[n])
                tIds.push(teacherNameMap[n]);
              else
                errorLog.push(`${clsName}の${cellInfo.day}曜: 教員「${n}」が見つかりません。`);
            });
          }
          const teacherIdsStr = tIds.slice().sort().join(",");
          let existingLesson = importedSchedule[cellInfo.day][cellInfo.period].find((l) => l.subjectId === subId && l.teacherIds.slice().sort().join(",") === teacherIdsStr);
          if (existingLesson) {
            if (!existingLesson.targets.includes(clsName)) {
              existingLesson.targets.push(clsName);
            }
          } else {
            const lessonId = `tmp_${subId}_${clsName}_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
            const importedLesson = {
              id: lessonId,
              subjectId: subId,
              subject: subjectName,
              targets: [clsName],
              teacherIds: tIds.length > 0 ? tIds : [state.classAssignments?.[clsName]?.homeroom].filter(Boolean),
              teacherName,
              room: state.subjects.find((s) => s.id === subId)?.defaultRoom || "通常教室",
              isSpecialist: tIds.some((tid) => tid !== state.classAssignments?.[clsName]?.homeroom),
              length: 1,
              totalHours: 1,
              type: "normal",
              limitOnePerDay: false,
              isFixed: true,
              isLocked: true
            };
            importedSchedule[cellInfo.day][cellInfo.period].push(importedLesson);
          }
        }
      }
      const classes = Object.keys(state.classAssignments || {});
      classes.forEach((cls) => {
        DAYS.forEach((d) => {
          let prevLesson = null;
          PERIODS.forEach((p) => {
            let ls = importedSchedule[d][p];
            if (!ls)
              return;
            let currentIdx = ls.findIndex((l) => l.targets.includes(cls));
            if (currentIdx > -1) {
              let current = ls[currentIdx];
              if (prevLesson && prevLesson.subjectId === current.subjectId && prevLesson.teacherIds.slice().sort().join(",") === current.teacherIds.slice().sort().join(",")) {
                current.id = prevLesson.id;
                prevLesson.length += 1;
                current.length = prevLesson.length;
              } else {
                prevLesson = current;
              }
            } else {
              prevLesson = null;
            }
          });
        });
      });
      const availableLessons = buildExpectedLessonsForImport(state);
      DAYS.forEach((d) => {
        PERIODS.forEach((p) => {
          importedSchedule[d][p].forEach((l) => {
            if (!l.id.startsWith("tmp_"))
              return;
            let bestMatchIdx = -1;
            bestMatchIdx = availableLessons.findIndex((al) => al.subjectId === l.subjectId && al.targets.slice().sort().join(",") === l.targets.slice().sort().join(",") && al.length === l.length);
            if (bestMatchIdx === -1) {
              bestMatchIdx = availableLessons.findIndex((al) => al.subjectId === l.subjectId && al.targets.includes(l.targets[0]) && al.length === l.length);
            }
            if (bestMatchIdx === -1) {
              bestMatchIdx = availableLessons.findIndex((al) => al.subjectId === l.subjectId && al.targets.includes(l.targets[0]));
            }
            if (bestMatchIdx > -1) {
              const assignedId = availableLessons[bestMatchIdx].id;
              const tmpId = l.id;
              DAYS.forEach((dd) => {
                PERIODS.forEach((pp) => {
                  importedSchedule[dd][pp].forEach((ll) => {
                    if (ll.id === tmpId) {
                      ll.id = assignedId;
                    }
                  });
                });
              });
              availableLessons.splice(bestMatchIdx, 1);
              importCount++;
            } else {
              errorLog.push(`${l.targets.join(",")}の${d}曜${p}限: 「${l.subject}」は設定コマ数を超過しているか、未登録のパターンです。(同期時に消去される可能性があります)`);
            }
          });
        });
      });
      normalizeScheduleCoordinates(importedSchedule, [], currentPatternId(state));
      return {
        success: true,
        schedule: importedSchedule,
        importCount,
        errors: errorLog,
        message: `スプレッドシートから ${importCount} 件のコマを正規IDで読み込みました。`
      };
    } catch (e) {
      return { success: false, message: "インポートエラー: " + e.message };
    }
  }

  // ../../ts-spaces/smart-timetable/server/src/validation.ts
  var INPUT_LIMITS = {
    teachers: 5000,
    subjects: 2000,
    rooms: 2000,
    specialBlocks: 5000,
    classes: 5000,
    gradeKeys: 50,
    dayKeys: 14,
    periodKeys: 50,
    lessonsPerCell: 1e4,
    unassigned: 1e5,
    allocations: 1000,
    fixedTimes: 1000,
    targets: 5000,
    globalBlocks: 1e5,
    classesPerGrade: 200,
    periodsPerDay: 30,
    stdHours: 200,
    blockHours: 1000,
    allocationHours: 1000,
    lessonLength: 30,
    maxDepth: 40,
    maxNodes: 5000000,
    maxArrayLength: 200000,
    maxObjectKeys: 50000,
    maxStringLength: 2000000,
    maxFileBytes: 16 * 1024 * 1024,
    maxBase64Chars: Math.ceil(16 * 1024 * 1024 / 3) * 4
  };
  function isPlainObject3(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function checkNumeric(value, label, max) {
    if (value === undefined || value === null)
      return null;
    let n;
    if (typeof value === "number") {
      n = value;
    } else if (typeof value === "string") {
      if (value.trim() === "")
        return null;
      n = parseInt(value, 10);
      if (Number.isNaN(n))
        return null;
    } else {
      return `${label}の値の型が不正です`;
    }
    if (!Number.isFinite(n))
      return `${label}の値が不正です`;
    if (n < 0 || n > max)
      return `${label}の値（${n}）が許容範囲（0〜${max}）を超えています`;
    return null;
  }
  function checkStructure(root, label) {
    const stack = [{ v: root, depth: 0 }];
    let nodes = 0;
    while (stack.length > 0) {
      const { v, depth } = stack.pop();
      nodes++;
      if (nodes > INPUT_LIMITS.maxNodes) {
        return `${label}のデータ量が上限を超えています`;
      }
      if (depth > INPUT_LIMITS.maxDepth) {
        return `${label}の構造が深すぎます`;
      }
      if (typeof v === "string") {
        if (v.length > INPUT_LIMITS.maxStringLength) {
          return `${label}内の文字列が長すぎます`;
        }
      } else if (typeof v === "number") {
        if (!Number.isFinite(v))
          return `${label}内に不正な数値があります`;
      } else if (Array.isArray(v)) {
        if (v.length > INPUT_LIMITS.maxArrayLength) {
          return `${label}内の配列が大きすぎます`;
        }
        for (const item of v)
          stack.push({ v: item, depth: depth + 1 });
      } else if (isPlainObject3(v)) {
        const keys = Object.keys(v);
        if (keys.length > INPUT_LIMITS.maxObjectKeys) {
          return `${label}内の項目数が多すぎます`;
        }
        for (const k of keys) {
          if (k === "__proto__" || k === "constructor" || k === "prototype") {
            return `${label}内に使用できないキー（${k}）があります`;
          }
          stack.push({ v: v[k], depth: depth + 1 });
        }
      }
    }
    return null;
  }
  function checkObjectArray(value, label, max) {
    if (value === undefined || value === null)
      return null;
    if (!Array.isArray(value))
      return `${label}の形式が不正です`;
    if (value.length > max)
      return `${label}の件数（${value.length}）が上限（${max}）を超えています`;
    for (const item of value) {
      if (!isPlainObject3(item))
        return `${label}の中身の形式が不正です`;
    }
    return null;
  }
  function validateStateInput(state) {
    if (!isPlainObject3(state))
      return "設定データの形式が不正です";
    let err;
    if (err = checkStructure(state, "設定データ"))
      return err;
    if (err = checkObjectArray(state.teachers, "教員データ", INPUT_LIMITS.teachers))
      return err;
    if (err = checkObjectArray(state.subjects, "教科データ", INPUT_LIMITS.subjects))
      return err;
    if (err = checkObjectArray(state.rooms, "教室データ", INPUT_LIMITS.rooms))
      return err;
    if (err = checkObjectArray(state.specialBlocks, "特殊授業データ", INPUT_LIMITS.specialBlocks))
      return err;
    if (state.grades !== undefined && state.grades !== null) {
      if (!isPlainObject3(state.grades))
        return "学年・クラス数データの形式が不正です";
      const keys = Object.keys(state.grades);
      if (keys.length > INPUT_LIMITS.gradeKeys)
        return "学年の数が上限を超えています";
      for (const g of keys) {
        if (err = checkNumeric(state.grades[g], `学年${g}のクラス数`, INPUT_LIMITS.classesPerGrade))
          return err;
      }
    }
    if (state.periods !== undefined && state.periods !== null) {
      if (!isPlainObject3(state.periods))
        return "時限数データの形式が不正です";
      const gradeKeys = Object.keys(state.periods);
      if (gradeKeys.length > INPUT_LIMITS.gradeKeys)
        return "学年の数が上限を超えています";
      for (const g of gradeKeys) {
        const byDay = state.periods[g];
        if (!isPlainObject3(byDay))
          return "時限数データの形式が不正です";
        const dayKeys = Object.keys(byDay);
        if (dayKeys.length > INPUT_LIMITS.dayKeys)
          return "曜日の数が上限を超えています";
        for (const d of dayKeys) {
          if (err = checkNumeric(byDay[d], `${g}年・${d}曜の時限数`, INPUT_LIMITS.periodsPerDay))
            return err;
        }
      }
    }
    if (Array.isArray(state.subjects)) {
      for (const sub of state.subjects) {
        if (sub.stdHours !== undefined && sub.stdHours !== null) {
          if (!isPlainObject3(sub.stdHours))
            return "教科の標準時数データの形式が不正です";
          for (const g of Object.keys(sub.stdHours)) {
            if (err = checkNumeric(sub.stdHours[g], "教科の標準時数", INPUT_LIMITS.stdHours))
              return err;
          }
        }
      }
    }
    if (Array.isArray(state.specialBlocks)) {
      for (const b of state.specialBlocks) {
        if (err = checkNumeric(b.hours, "特殊授業の時数", INPUT_LIMITS.blockHours))
          return err;
        if (b.targets !== undefined && b.targets !== null) {
          if (!Array.isArray(b.targets))
            return "特殊授業の対象クラス形式が不正です";
          if (b.targets.length > INPUT_LIMITS.targets)
            return "特殊授業の対象クラス数が上限を超えています";
        }
        if (err = checkObjectArray(b.teachers, "特殊授業の担当教員", INPUT_LIMITS.teachers))
          return err;
        if (Array.isArray(b.teachers)) {
          for (const t of b.teachers) {
            if (err = checkNumeric(t.hours, "特殊授業の担当時数", INPUT_LIMITS.blockHours))
              return err;
          }
        }
        if (b.fixedTimes !== undefined && b.fixedTimes !== null) {
          if (!Array.isArray(b.fixedTimes))
            return "特殊授業の固定枠形式が不正です";
          if (b.fixedTimes.length > INPUT_LIMITS.fixedTimes)
            return "特殊授業の固定枠数が上限を超えています";
        }
      }
    }
    if (state.classAssignments !== undefined && state.classAssignments !== null) {
      if (!isPlainObject3(state.classAssignments))
        return "クラス担当データの形式が不正です";
      const classKeys = Object.keys(state.classAssignments);
      if (classKeys.length > INPUT_LIMITS.classes)
        return "クラス数が上限を超えています";
      for (const cls of classKeys) {
        const data = state.classAssignments[cls];
        if (!isPlainObject3(data))
          return "クラス担当データの形式が不正です";
        if (data.overrides === undefined || data.overrides === null)
          continue;
        if (!isPlainObject3(data.overrides))
          return "クラス担当の詳細データ形式が不正です";
        for (const sid of Object.keys(data.overrides)) {
          const ovr = data.overrides[sid];
          if (!isPlainObject3(ovr))
            return "クラス担当の詳細データ形式が不正です";
          if (ovr.allocations !== undefined && ovr.allocations !== null) {
            if (err = checkObjectArray(ovr.allocations, "担当分担データ", INPUT_LIMITS.allocations))
              return err;
            for (const a of ovr.allocations) {
              if (err = checkNumeric(a.hours, "担当分担の時数", INPUT_LIMITS.allocationHours))
                return err;
            }
          }
          if (ovr.fixedTimes !== undefined && ovr.fixedTimes !== null) {
            if (!Array.isArray(ovr.fixedTimes))
              return "固定枠データの形式が不正です";
            if (ovr.fixedTimes.length > INPUT_LIMITS.fixedTimes)
              return "固定枠数が上限を超えています";
          }
        }
      }
    }
    if (state.globalBlocks !== undefined && state.globalBlocks !== null) {
      if (!isPlainObject3(state.globalBlocks))
        return "全校不可枠データの形式が不正です";
      if (Object.keys(state.globalBlocks).length > INPUT_LIMITS.globalBlocks) {
        return "全校不可枠の数が上限を超えています";
      }
    }
    if (state.advancedRules !== undefined && state.advancedRules !== null) {
      if (!isPlainObject3(state.advancedRules))
        return "配置ルールデータの形式が不正です";
    }
    return null;
  }
  function checkLesson(lesson) {
    if (!isPlainObject3(lesson))
      return "授業データの形式が不正です";
    const err = checkNumeric(lesson.length, "授業の長さ", INPUT_LIMITS.lessonLength);
    if (err)
      return err;
    for (const field of ["targets", "teacherIds"]) {
      const v = lesson[field];
      if (v !== undefined && v !== null) {
        if (!Array.isArray(v))
          return "授業データの形式が不正です";
        if (v.length > INPUT_LIMITS.targets)
          return "授業の対象数が上限を超えています";
      }
    }
    return null;
  }
  function validateScheduleInput(schedule, label) {
    if (schedule === undefined || schedule === null)
      return null;
    if (!isPlainObject3(schedule))
      return `${label}の形式が不正です`;
    let err;
    if (err = checkStructure(schedule, label))
      return err;
    const dayKeys = Object.keys(schedule);
    if (dayKeys.length > INPUT_LIMITS.dayKeys)
      return `${label}の曜日の数が上限を超えています`;
    for (const d of dayKeys) {
      const byPeriod = schedule[d];
      if (!isPlainObject3(byPeriod))
        return `${label}の形式が不正です`;
      const periodKeys = Object.keys(byPeriod);
      if (periodKeys.length > INPUT_LIMITS.periodKeys)
        return `${label}の時限の数が上限を超えています`;
      for (const p of periodKeys) {
        const lessons = byPeriod[p];
        if (!Array.isArray(lessons))
          return `${label}の形式が不正です`;
        if (lessons.length > INPUT_LIMITS.lessonsPerCell)
          return `${label}の1コマの授業数が上限を超えています`;
        for (const lesson of lessons) {
          if (err = checkLesson(lesson))
            return err;
        }
      }
    }
    return null;
  }
  function validateUnassignedInput(unassigned) {
    if (unassigned === undefined || unassigned === null)
      return null;
    if (!Array.isArray(unassigned))
      return "未配置授業データの形式が不正です";
    if (unassigned.length > INPUT_LIMITS.unassigned)
      return "未配置授業の数が上限を超えています";
    let err;
    if (err = checkStructure(unassigned, "未配置授業データ"))
      return err;
    for (const lesson of unassigned) {
      if (err = checkLesson(lesson))
        return err;
    }
    return null;
  }
  function validateGenerateInput(input) {
    if (input.mode !== undefined && input.mode !== null && input.mode !== "full" && input.mode !== "partial" && input.mode !== "continue") {
      return "生成モードの指定が不正です";
    }
    return validateStateInput(input.state) || validateScheduleInput(input.currentSchedule, "現在の時間割") || validateUnassignedInput(input.unassigned);
  }
  function validateExportInput(input) {
    const err = validateStateInput(input.state) || validateScheduleInput(input.schedule, "時間割データ");
    if (err)
      return err;
    if (input.options !== undefined && input.options !== null) {
      if (!isPlainObject3(input.options))
        return "出力オプションの形式が不正です";
      for (const group of ["pdf", "spreadsheet"]) {
        const v = input.options[group];
        if (v !== undefined && v !== null && !isPlainObject3(v)) {
          return "出力オプションの形式が不正です";
        }
      }
    }
    return null;
  }
  function validateFileBase64(fileBase64) {
    if (typeof fileBase64 !== "string" || fileBase64.length === 0) {
      return "ファイルデータがありません";
    }
    if (fileBase64.length > INPUT_LIMITS.maxBase64Chars) {
      return `ファイルが大きすぎます（上限 ${Math.floor(INPUT_LIMITS.maxFileBytes / (1024 * 1024))}MB）`;
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(fileBase64)) {
      return "ファイルデータの形式が不正です";
    }
    const padding = fileBase64.endsWith("==") ? 2 : fileBase64.endsWith("=") ? 1 : 0;
    const decodedBytes = Math.floor(fileBase64.length * 3 / 4) - padding;
    if (decodedBytes > INPUT_LIMITS.maxFileBytes) {
      return `ファイルが大きすぎます（上限 ${Math.floor(INPUT_LIMITS.maxFileBytes / (1024 * 1024))}MB）`;
    }
    return null;
  }
  function validateImportInput(input) {
    return validateFileBase64(input.fileBase64) || validateStateInput(input.state);
  }

  // build/server-entry.ts
  globalThis.__TT = {
    generateSchedule,
    buildExportSheets,
    handleImportFromValues,
    INPUT_LIMITS,
    validateExportInput,
    validateGenerateInput,
    validateImportInput
  };
})();

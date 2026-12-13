/**
 * 時間割NAVI Ver 17.20.0 (GAS版) — サーバー純粋モジュール一式。
 * スペース版 server/src/engine/ と validation.ts を単一ソースとして
 * build/build.mjs でバンドル生成したファイル。直接編集しないこと。
 * 公開関数は globalThis.__TT 経由（generateSchedule / buildExportSheets /
 * handleImportFromValues / validateGenerateInput / validateExportInput /
 * validateImportInput / INPUT_LIMITS）。
 */
(() => {
  // ../../ts-spaces/smart-timetable/server/src/engine/validator.ts
  function teacherPeriodsOnDay(schedule, day, teacherId, PERIODS) {
    const periods = new Set;
    PERIODS.forEach((p) => {
      const ls = schedule[day]?.[p];
      if (ls && ls.some((l) => (l.teacherIds || []).includes(teacherId))) {
        periods.add(p);
      }
    });
    return periods;
  }
  function consecutiveExcess(lesson, day, period, schedule, limit, PERIODS) {
    let excess = 0;
    const len = lesson.length || 1;
    (lesson.teacherIds || []).forEach((tid) => {
      const periods = teacherPeriodsOnDay(schedule, day, tid, PERIODS);
      for (let i = 0;i < len; i++)
        periods.add(period + i);
      let run = 0;
      const maxP = Math.max(...PERIODS, period + len - 1);
      for (let p = 1;p <= maxP; p++) {
        run = periods.has(p) ? run + 1 : 0;
        if (run - limit > excess)
          excess = run - limit;
      }
    });
    return excess;
  }
  function calcSameDayLimit(state, subjectName, classId) {
    const grade = String(classId || "").split("-")[0] ?? "";
    const subj = (state?.subjects || []).find((s) => s.name === subjectName);
    const weekly = subj?.stdHours?.[grade];
    if (typeof weekly !== "number" || weekly <= 0)
      return 1;
    const periods = state?.periods?.[grade];
    let days = 0;
    if (periods) {
      days = Object.values(periods).filter((n) => (parseInt(n, 10) || 0) > 0).length;
    }
    if (days <= 0)
      days = 5;
    return Math.max(1, Math.ceil(weekly / days));
  }
  function countSameSubjectOnDay(lesson, day, period, schedule, target, PERIODS) {
    let count = 0;
    PERIODS.forEach((p) => {
      if (p === period)
        return;
      const ls = schedule[day]?.[p];
      if (ls) {
        ls.forEach((l) => {
          if (l.id !== lesson.id && l.subject === lesson.subject && (l.targets || []).includes(target))
            count++;
        });
      }
    });
    return count;
  }
  function checkStrictRules(lesson, day, period, schedule, state, rules, pLevels, PERIODS) {
    if (!rules)
      return { valid: true };
    const isStrict = (key) => pLevels[key] === "high";
    if (isStrict("limitOneSubjectPerDayStrict") && rules.limitOneSubjectPerDayStrict) {
      if (!lesson.isSpecialist) {
        for (const target of lesson.targets || []) {
          const limit = calcSameDayLimit(state, lesson.subject, target);
          if (countSameSubjectOnDay(lesson, day, period, schedule, target, PERIODS) >= limit) {
            return { valid: false, reason: "同日重複" };
          }
        }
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
    const maxConsecutive = parseInt(rules.maxConsecutiveTeacherPeriods) || 0;
    if (isStrict("maxConsecutiveTeacherPeriods") && maxConsecutive > 0) {
      if (consecutiveExcess(lesson, day, period, schedule, maxConsecutive, PERIODS) > 0) {
        return { valid: false, reason: "教員の連続授業上限" };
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
      for (const target of lesson.targets || []) {
        const limit = calcSameDayLimit(state, lesson.subject, target);
        const count = countSameSubjectOnDay(lesson, day, period, schedule, target, PERIODS);
        const excess = count + 1 - limit;
        if (excess > 0)
          penalty += 500 * excess;
      }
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
    const maxConsecutive = parseInt(rules.maxConsecutiveTeacherPeriods) || 0;
    if (isEffort("maxConsecutiveTeacherPeriods") && maxConsecutive > 0) {
      penalty += 400 * consecutiveExcess(lesson, day, period, schedule, maxConsecutive, PERIODS);
    }
    const minDailyFree = parseInt(rules.minDailyFreePeriods) || 0;
    if (minDailyFree > 0) {
      const grade = String(lesson.targets?.[0] || "").split("-")[0] ?? "";
      const dayPeriods = parseInt(state?.periods?.[grade]?.[day]) || Math.max(...PERIODS);
      const len = lesson.length || 1;
      (lesson.teacherIds || []).forEach((tid) => {
        const periods = teacherPeriodsOnDay(schedule, day, tid, PERIODS);
        for (let i = 0;i < len; i++)
          periods.add(period + i);
        const taught = [...periods].filter((p) => p <= dayPeriods).length;
        const free = dayPeriods - taught;
        if (free < minDailyFree)
          penalty += 300 * (minDailyFree - free);
      });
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

  // ../../ts-spaces/smart-timetable/server/src/engine/weekPatterns.ts
  var DEFAULT_PATTERN_ID = "pattern-1";
  var MAX_WEEK_PATTERNS = 4;
  var MAX_ROTATION_LENGTH = 12;
  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function sanitizePatterns(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const seen = new Set;
    const patterns = [];
    for (const p of list) {
      if (!isPlainObject(p))
        continue;
      const id = typeof p.id === "string" ? p.id.trim() : "";
      if (!id || seen.has(id))
        continue;
      seen.add(id);
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : "通常週";
      patterns.push({ id, name });
      if (patterns.length >= MAX_WEEK_PATTERNS)
        break;
    }
    if (patterns.length === 0)
      patterns.push({ id: DEFAULT_PATTERN_ID, name: "通常週" });
    return patterns;
  }
  function normalizeWeekPatterns(input) {
    let mode = "single";
    let patterns;
    let rotationRaw = null;
    let anchorsRaw = null;
    if (Array.isArray(input)) {
      patterns = sanitizePatterns(input);
      mode = patterns.length > 1 ? "multi" : "single";
    } else if (isPlainObject(input)) {
      patterns = sanitizePatterns(input.patterns);
      mode = input.mode === "multi" && patterns.length > 1 ? "multi" : "single";
      rotationRaw = input.rotation;
      anchorsRaw = input.anchors;
    } else {
      patterns = sanitizePatterns(null);
    }
    if (mode === "single")
      patterns = [patterns[0]];
    const ids = new Set(patterns.map((p) => p.id));
    let rotation = Array.isArray(rotationRaw) ? rotationRaw.filter((id) => typeof id === "string" && ids.has(id)).slice(0, MAX_ROTATION_LENGTH) : [];
    if (mode === "single")
      rotation = [patterns[0].id];
    else if (rotation.length === 0)
      rotation = patterns.map((p) => p.id);
    const fallback = rotation[0] || patterns[0].id;
    const anchorOf = (key) => {
      const v = isPlainObject(anchorsRaw) ? anchorsRaw[key] : null;
      return typeof v === "string" && ids.has(v) ? v : fallback;
    };
    return {
      mode,
      patterns,
      rotation,
      anchors: {
        termStart: anchorOf("termStart"),
        afterSummer: anchorOf("afterSummer"),
        afterWinter: anchorOf("afterWinter")
      }
    };
  }
  function currentPatternId(state) {
    const config = normalizeWeekPatterns(state ? state.weekPatterns : null);
    return config.patterns[0]?.id || DEFAULT_PATTERN_ID;
  }
  function normalizeLessonScope(lesson, validPatternIds) {
    if (!isPlainObject(lesson))
      return lesson;
    const pid = typeof lesson.patternId === "string" && lesson.patternId ? lesson.patternId : null;
    if (lesson.scope === "pattern" && pid && (!validPatternIds || validPatternIds.includes(pid))) {
      lesson.scope = "pattern";
      lesson.patternId = pid;
    } else {
      lesson.scope = "common";
      delete lesson.patternId;
    }
    return lesson;
  }
  function ngEntryPatternId(entry) {
    if (isPlainObject(entry) && typeof entry.patternId === "string" && entry.patternId) {
      return entry.patternId;
    }
    return null;
  }
  function isNgAt(ngTimes, key, patternId) {
    if (!isPlainObject(ngTimes))
      return false;
    const entry = ngTimes[key];
    if (!entry)
      return false;
    const pid = ngEntryPatternId(entry);
    if (!pid)
      return true;
    return patternId === undefined ? true : pid === patternId;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/fiscalYear.ts
  var FISCAL_YEAR_MIN = 1900;
  var FISCAL_YEAR_MAX = 2200;
  function parseFiscalYear(value) {
    let n;
    if (typeof value === "number") {
      n = value;
    } else if (typeof value === "string") {
      const normalized = value.trim().replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 65296)).replace(/年度$/, "").trim();
      if (!/^\d+$/.test(normalized))
        return null;
      n = parseInt(normalized, 10);
    } else {
      return null;
    }
    if (!Number.isInteger(n) || n < FISCAL_YEAR_MIN || n > FISCAL_YEAR_MAX)
      return null;
    return n;
  }
  function formatFiscalYear(value) {
    const year = parseFiscalYear(value);
    return year === null ? "" : `${year}年度`;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/schoolLevel.ts
  function isPlainObject2(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function normalizeSchoolLevel(value) {
    return value === "juniorHigh" ? "juniorHigh" : "elementary";
  }
  var JUNIOR_HIGH_HOMEROOM_SUBJECT_ALIASES = [
    "道徳",
    "特別の教科道徳",
    "学活",
    "学級活動",
    "特活",
    "特別活動",
    "総合",
    "総合的な学習の時間",
    "総合的な探究の時間"
  ];
  function normalizeSubjectName(name) {
    if (typeof name !== "string")
      return "";
    return name.normalize("NFKC").replace(/[（(].*?[）)]/g, "").replace(/[\s　・･]/g, "").trim();
  }
  function isJuniorHighHomeroomSubjectName(name) {
    const normalized = normalizeSubjectName(name);
    if (!normalized)
      return false;
    return JUNIOR_HIGH_HOMEROOM_SUBJECT_ALIASES.includes(normalized);
  }
  function isHomeroomBulkTargetSubject(schoolLevel, subject) {
    if (normalizeSchoolLevel(schoolLevel) !== "juniorHigh")
      return true;
    const name = typeof subject === "string" ? subject : subject?.name;
    return isJuniorHighHomeroomSubjectName(name);
  }
  function lessonTeacherIds(lesson) {
    const ids = [];
    const push = (id) => {
      if (typeof id === "string" && id && !ids.includes(id))
        ids.push(id);
    };
    if (isPlainObject2(lesson)) {
      if (Array.isArray(lesson.teacherIds))
        lesson.teacherIds.forEach(push);
      push(lesson.teacherId);
      if (Array.isArray(lesson.teachers)) {
        lesson.teachers.forEach((t) => teacherIdsOf(t).forEach(push));
      }
    }
    return ids;
  }
  function teacherIdsOf(entry) {
    const ids = [];
    const push = (id) => {
      if (typeof id === "string" && id && !ids.includes(id))
        ids.push(id);
    };
    if (typeof entry === "string")
      push(entry);
    if (isPlainObject2(entry)) {
      push(entry.id);
      push(entry.teacherId);
      if (Array.isArray(entry.teacherIds))
        entry.teacherIds.forEach(push);
      if (Array.isArray(entry.teachers)) {
        entry.teachers.forEach((t) => teacherIdsOf(t).forEach(push));
      }
    }
    return ids;
  }
  var PLACEMENT_PRIORITY = {
    wholeGrade: 0,
    expansion: 1,
    special: 2,
    normal: 3
  };
  function lessonKindHints(lesson) {
    if (!isPlainObject2(lesson))
      return [];
    return [lesson.intentTag, lesson.blockType, lesson.specialType, lesson.type].filter((v) => typeof v === "string").map((v) => v.trim().toLowerCase());
  }
  function lessonPlacementPriority(lesson) {
    const hints = lessonKindHints(lesson);
    if (hints.some((h) => ["whole-grade", "wholegrade", "grade-wide", "gradewide"].includes(h))) {
      return PLACEMENT_PRIORITY.wholeGrade;
    }
    if (hints.includes("expansion"))
      return PLACEMENT_PRIORITY.expansion;
    if (hints.some((h) => ["tt", "exchange", "special", "joint", "split"].includes(h)) || typeof lesson?.id === "string" && lesson.id.startsWith("sp_")) {
      return PLACEMENT_PRIORITY.special;
    }
    return PLACEMENT_PRIORITY.normal;
  }
  function compareLessonPlacementOrder(a, b, difficultyOf) {
    const priorityDiff = lessonPlacementPriority(a) - lessonPlacementPriority(b);
    if (priorityDiff !== 0)
      return priorityDiff;
    const difficulty = (lesson) => {
      if (difficultyOf) {
        const value = difficultyOf(lesson);
        return Number.isFinite(value) ? value : 0;
      }
      const targets = Array.isArray(lesson?.targets) ? lesson.targets.length : 0;
      const teachers = lessonTeacherIds(lesson).length;
      const length = parseFloat(lesson?.length) || 1;
      return targets * 80 + teachers * 80 + length * 100;
    };
    return difficulty(b) - difficulty(a);
  }
  // ../../ts-spaces/smart-timetable/server/src/engine/coordinate.ts
  var INTENT_TAGS = ["normal", "exchange", "tt", "expansion", "whole-grade"];
  var DAY_ORDER = ["月", "火", "水", "木", "金", "土", "日"];
  function isPlainObject3(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function deepClone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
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
    if (!isPlainObject3(lesson))
      return lesson;
    lesson.requirementId = lesson.id;
    lesson.intentTag = normalizeIntentTag(lesson);
    normalizeLessonScope(lesson);
    lesson.placementId = null;
    lesson.slot = null;
    lesson.reservation = deriveReservation(lesson, null, patternId);
    return lesson;
  }
  function normalizeScheduleCoordinates(schedule, unassigned, patternId = DEFAULT_PATTERN_ID) {
    const startSlotById = {};
    if (isPlainObject3(schedule)) {
      const days = Object.keys(schedule).sort((a, b) => {
        const ia = DAY_ORDER.indexOf(a);
        const ib = DAY_ORDER.indexOf(b);
        return (ia === -1 ? DAY_ORDER.length : ia) - (ib === -1 ? DAY_ORDER.length : ib);
      });
      for (const day of days) {
        const dayObj = schedule[day];
        if (!isPlainObject3(dayObj))
          continue;
        const periods = Object.keys(dayObj).map((p) => parseInt(p, 10)).filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
        for (const period of periods) {
          const cell = dayObj[period];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (isPlainObject3(lesson) && lesson.id !== undefined && !startSlotById[lesson.id]) {
              startSlotById[lesson.id] = { patternId, day, period };
            }
          }
        }
      }
      for (const day of Object.keys(schedule)) {
        const dayObj = schedule[day];
        if (!isPlainObject3(dayObj))
          continue;
        for (const period of Object.keys(dayObj)) {
          const cell = dayObj[period];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (!isPlainObject3(lesson))
              continue;
            const slot = startSlotById[lesson.id] || {
              patternId,
              day,
              period: parseInt(period, 10)
            };
            lesson.requirementId = lesson.id;
            lesson.intentTag = normalizeIntentTag(lesson);
            normalizeLessonScope(lesson);
            lesson.slot = slot;
            lesson.placementId = `pl_${patternId}_${lesson.id}`;
            lesson.reservation = deriveReservation(lesson, slot, patternId);
          }
        }
      }
    }
    if (Array.isArray(unassigned)) {
      for (const lesson of unassigned) {
        if (!isPlainObject3(lesson))
          continue;
        lesson.requirementId = lesson.id;
        lesson.intentTag = normalizeIntentTag(lesson);
        normalizeLessonScope(lesson);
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
      if (!isPlainObject3(lesson) || !lesson.reservation)
        return;
      const key = `${lesson.reservation.kind}|${lesson.reservation.requirementId}|${slotKey(lesson.reservation.slot)}`;
      if (seen.has(key))
        return;
      seen.add(key);
      reservations.push(deepClone(lesson.reservation));
    };
    if (isPlainObject3(schedule)) {
      for (const day of Object.keys(schedule)) {
        const dayObj = schedule[day];
        if (!isPlainObject3(dayObj))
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
    if (!isPlainObject3(schedule))
      return schedule ?? null;
    if (isPlainObject3(schedule[patternId]))
      return schedule[patternId];
    if (Object.keys(schedule).some((k) => DAY_ORDER.includes(k)))
      return schedule;
    const firstKey = Object.keys(schedule).find((k) => isPlainObject3(schedule[k]));
    return firstKey ? schedule[firstKey] : schedule;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/defaults.ts
  function weeklyHoursFromAnnual(annualHours, grade, schoolLevel) {
    const annual = Number(annualHours) || 0;
    if (annual <= 0)
      return 0;
    const weeks = normalizeSchoolLevel(schoolLevel) === "juniorHigh" ? 35 : grade === 1 ? 34 : 35;
    return Math.round(annual / weeks);
  }
  var SPECIALIST_PRESET_MARKER = "specialist-preset";
  function effectiveTeacherId(override, homeroomId, context) {
    if (override?.teacherId)
      return String(override.teacherId);
    if (override?.assignedVia === SPECIALIST_PRESET_MARKER)
      return "";
    if (context && !isHomeroomBulkTargetSubject(context.schoolLevel, context.subjectName)) {
      return "";
    }
    return homeroomId ? String(homeroomId) : "";
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/specialTemplates.ts
  function isPlainObject4(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function num(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
  }
  function intentTagForSpecialType(type) {
    if (type === "whole-grade")
      return "whole-grade";
    if (type === "expansion")
      return "expansion";
    if (type === "tt")
      return "tt";
    if (type === "exchange")
      return "exchange";
    return;
  }
  function isWholeGradeBlock(block) {
    if (!isPlainObject4(block))
      return false;
    return block.type === "whole-grade" || block.blockType === "whole-grade" || block.intentTag === "whole-grade";
  }
  function isExpansionBlock(block) {
    if (!isPlainObject4(block))
      return false;
    return block.type === "expansion" || block.blockType === "expansion" || block.intentTag === "expansion";
  }
  function normalizeExpansionGroups(block) {
    if (!isPlainObject4(block))
      return [];
    if (Array.isArray(block.groups) && block.groups.length > 0) {
      return block.groups.filter((g) => isPlainObject4(g)).map((g) => {
        const group = {
          teacherId: typeof g.teacherId === "string" ? g.teacherId : "",
          room: typeof g.room === "string" && g.room ? g.room : "通常教室"
        };
        if (typeof g.label === "string" && g.label.trim()) {
          group.label = g.label.trim();
        }
        return group;
      });
    }
    return (Array.isArray(block.teachers) ? block.teachers : []).filter((t) => t?.id).map((t) => ({ teacherId: t.id, room: "通常教室" }));
  }
  function lessonRooms(lesson) {
    if (!isPlainObject4(lesson))
      return [];
    if (Array.isArray(lesson.rooms) && lesson.rooms.length > 0) {
      return lesson.rooms.filter((r) => typeof r === "string" && r);
    }
    return typeof lesson.room === "string" && lesson.room ? [lesson.room] : [];
  }
  function countRoomUse(lessons, room) {
    let count = 0;
    (Array.isArray(lessons) ? lessons : []).forEach((l) => {
      lessonRooms(l).forEach((r) => {
        if (r === room)
          count++;
      });
    });
    return count;
  }
  function gradeClasses(state, grade) {
    const g = num(grade);
    if (g <= 0)
      return [];
    const count = num(state?.grades?.[g] ?? state?.grades?.[String(g)]);
    if (count > 0) {
      return Array.from({ length: count }, (_, i) => `${g}-${i + 1}`);
    }
    if (isPlainObject4(state?.grades) && Object.keys(state.grades).length > 0) {
      return [];
    }
    return Object.keys(state?.classAssignments || {}).filter((cls) => num(cls.split("-")[0]) === g);
  }
  function resolveSpecialBlockTargets(state, block, activeClasses) {
    if (!isPlainObject4(block))
      return [];
    let targets;
    if (isWholeGradeBlock(block) && num(block.grade) > 0) {
      targets = gradeClasses(state, block.grade);
    } else {
      targets = Array.isArray(block.targets) ? block.targets.filter((cls) => typeof cls === "string" && cls) : [];
    }
    if (activeClasses) {
      const active = new Set(activeClasses);
      targets = targets.filter((cls) => active.has(cls));
    }
    return targets;
  }
  function resolveClassTeacherId(state, block, cls) {
    const explicit = isPlainObject4(block?.classTeachers) ? block.classTeachers[cls] : "";
    if (typeof explicit === "string" && explicit)
      return explicit;
    const cd = state?.classAssignments?.[cls] || {};
    const subject = (Array.isArray(state?.subjects) ? state.subjects : []).find((s) => s.id === block?.subjectId);
    return effectiveTeacherId(cd.overrides?.[block?.subjectId] || {}, cd.homeroom, {
      schoolLevel: state?.schoolLevel,
      subjectName: subject?.name
    });
  }
  function isClassTeacherMode(block) {
    return isWholeGradeBlock(block) && block.teacherMode !== "grade";
  }
  function resolveSpecialBlockClassTeachers(state, block, targets) {
    const classes = targets || resolveSpecialBlockTargets(state, block);
    const classTeachers = {};
    const unresolvedClasses = [];
    classes.forEach((cls) => {
      const tid = resolveClassTeacherId(state, block, cls);
      if (tid)
        classTeachers[cls] = tid;
      else
        unresolvedClasses.push(cls);
    });
    return { classTeachers, unresolvedClasses };
  }
  function resolveSpecialBlockTeacherIds(state, block, targets) {
    if (!isPlainObject4(block))
      return [];
    if (isExpansionBlock(block)) {
      return [
        ...new Set(normalizeExpansionGroups(block).map((g) => g.teacherId).filter(Boolean))
      ];
    }
    if (isClassTeacherMode(block)) {
      const { classTeachers } = resolveSpecialBlockClassTeachers(state, block, targets);
      return [...new Set(Object.values(classTeachers))];
    }
    const ids = [];
    (Array.isArray(block.teachers) ? block.teachers : []).forEach((t) => {
      const id = typeof t === "string" ? t : t?.id;
      if (typeof id === "string" && id && !ids.includes(id))
        ids.push(id);
    });
    return ids;
  }
  function buildSpecialBlockLessons(state, block, options = {}) {
    if (!isPlainObject4(block))
      return [];
    const targets = resolveSpecialBlockTargets(state, block, options.activeClasses);
    if (targets.length === 0)
      return [];
    const teacherMap = {};
    (Array.isArray(state?.teachers) ? state.teachers : []).forEach((t) => {
      if (t?.id)
        teacherMap[t.id] = t.name;
    });
    const subjectName = (Array.isArray(state?.subjects) ? state.subjects : []).find((s) => s.id === block.subjectId)?.name || "特殊";
    const hours = Math.max(0, num(block.hours));
    const fTimes = (Array.isArray(block.fixedTimes) ? block.fixedTimes : []).slice();
    const classMode = isClassTeacherMode(block);
    const classTeacherIds = classMode ? resolveSpecialBlockTeacherIds(state, block, targets) : [];
    const expansion = isExpansionBlock(block);
    const expansionGroups = expansion ? normalizeExpansionGroups(block) : [];
    const tMap = {};
    (Array.isArray(block.teachers) ? block.teachers : []).forEach((t) => {
      if (t?.id)
        tMap[t.id] = num(t.hours);
    });
    const lessons = [];
    for (let i = 0;i < hours; i++) {
      let tIds;
      if (expansion) {
        tIds = expansionGroups.map((g) => g.teacherId).filter(Boolean);
      } else if (classMode) {
        tIds = [...classTeacherIds];
      } else {
        tIds = [];
        (Array.isArray(block.teachers) ? block.teachers : []).forEach((t) => {
          if (t?.id && (tMap[t.id] || 0) > 0) {
            tIds.push(t.id);
            tMap[t.id] = (tMap[t.id] || 0) - 1;
          }
        });
      }
      const fTime = fTimes.length > 0 ? fTimes.shift() : null;
      const lesson = {
        id: `sp_${block.id}_${i}`,
        subjectId: block.subjectId,
        subject: subjectName,
        targets: [...targets],
        teacherIds: tIds,
        teacherName: tIds.map((id) => teacherMap[id] || "").filter(Boolean).join(","),
        room: block.room || "通常教室",
        isSpecialist: true,
        length: 1,
        totalHours: block.hours,
        type: "special",
        intentTag: block.intentTag || intentTagForSpecialType(block.type),
        blockType: block.blockType || block.type,
        limitOnePerDay: block.limitOnePerDay === true,
        isFixed: !!fTime,
        fixedTime: fTime
      };
      if (expansion) {
        lesson.grade = num(block.grade) || num(String(targets[0] || "").split("-")[0]) || undefined;
        lesson.groups = expansionGroups.map((g) => ({
          ...g,
          teacherName: teacherMap[g.teacherId] || ""
        }));
        lesson.rooms = expansionGroups.map((g) => g.room || "通常教室");
        lesson.room = lesson.rooms.find((r) => r && r !== "通常教室") || "通常教室";
      }
      if (isWholeGradeBlock(block)) {
        lesson.grade = num(block.grade) || undefined;
        lesson.teacherMode = classMode ? "class" : "grade";
        if (classMode) {
          lesson.classTeachers = resolveSpecialBlockClassTeachers(state, block, targets).classTeachers;
        }
      }
      if (options.scope)
        lesson.scope = options.scope;
      lessons.push(lesson);
    }
    return lessons;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/meetingGroups.ts
  var MEETING_DAYS = ["月", "火", "水", "木", "金"];
  function isPlainObject5(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function clampTimesPerWeek(v) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n))
      return 1;
    return Math.max(1, Math.min(5, n));
  }
  function parseMeetingSlot(slot) {
    const m = String(slot ?? "").match(/^([月火水木金])-(\d+)$/);
    if (!m)
      return null;
    const period = parseInt(m[2], 10);
    if (!Number.isFinite(period) || period < 1 || period > 12)
      return null;
    return { day: m[1], period };
  }
  function sortSlots(slots) {
    return [...new Set(slots)].sort((a, b) => {
      const pa = parseMeetingSlot(a);
      const pb = parseMeetingSlot(b);
      if (!pa || !pb)
        return 0;
      const byDay = MEETING_DAYS.indexOf(pa.day) - MEETING_DAYS.indexOf(pb.day);
      return byDay !== 0 ? byDay : pa.period - pb.period;
    });
  }
  function normalizeMeetingGroups(state) {
    const teacherIds = new Set((Array.isArray(state?.teachers) ? state.teachers : []).map((t) => t?.id).filter(Boolean));
    const raw = Array.isArray(state?.meetingGroups) ? state.meetingGroups : [];
    const seenIds = new Set;
    const groups = [];
    raw.forEach((g, i) => {
      if (!isPlainObject5(g))
        return;
      let id = typeof g.id === "string" && g.id ? g.id : `mg_${i + 1}`;
      while (seenIds.has(id))
        id = `${id}_x`;
      seenIds.add(id);
      const members = [];
      (Array.isArray(g.teacherIds) ? g.teacherIds : []).forEach((tid) => {
        if (typeof tid === "string" && teacherIds.has(tid) && !members.includes(tid)) {
          members.push(tid);
        }
      });
      groups.push({
        id,
        name: typeof g.name === "string" && g.name.trim() ? g.name : "会議",
        teacherIds: members,
        timesPerWeek: clampTimesPerWeek(g.timesPerWeek),
        fixedSlots: sortSlots((Array.isArray(g.fixedSlots) ? g.fixedSlots : []).filter((s) => parseMeetingSlot(s) !== null))
      });
    });
    return groups;
  }
  function maxPeriodForDay(state, day) {
    let max = 0;
    const periods = isPlainObject5(state?.periods) ? state.periods : {};
    Object.values(periods).forEach((byDay) => {
      const n = parseInt(byDay?.[day], 10);
      if (Number.isFinite(n) && n > max)
        max = n;
    });
    return max > 0 ? max : 6;
  }
  function teacherById(state) {
    return new Map((Array.isArray(state?.teachers) ? state.teachers : []).map((t) => [t.id, t]));
  }
  function slotHasGroupLesson(schedule, group, day, period) {
    const cell = schedule?.[day]?.[period];
    if (!Array.isArray(cell))
      return false;
    return cell.some((l) => (Array.isArray(l?.teacherIds) ? l.teacherIds : []).some((tid) => group.teacherIds.includes(tid)));
  }
  function isCommonFreeSlot(state, schedule, group, day, period, patternId) {
    if (group.teacherIds.length < 2)
      return false;
    if (period < 1 || period > maxPeriodForDay(state, day))
      return false;
    const slot = `${day}-${period}`;
    if (state?.globalBlocks?.[slot])
      return false;
    if (slotHasGroupLesson(schedule, group, day, period))
      return false;
    if (group.fixedSlots.includes(slot))
      return true;
    const teachers = teacherById(state);
    return group.teacherIds.every((tid) => {
      const t = teachers.get(tid);
      return !t || !isNgAt(t.ngTimes, slot, patternId);
    });
  }
  function securedMeetingSlots(state, schedule, group, patternId) {
    const slots = [];
    MEETING_DAYS.forEach((day) => {
      const max = maxPeriodForDay(state, day);
      for (let p = 1;p <= max; p++) {
        if (isCommonFreeSlot(state, schedule, group, day, p, patternId)) {
          slots.push(`${day}-${p}`);
        }
      }
    });
    return slots;
  }
  function evaluateMeetingGroups(state, schedule, patternId) {
    return normalizeMeetingGroups(state).map((group) => {
      const securedSlots = securedMeetingSlots(state, schedule, group, patternId);
      const target = group.timesPerWeek;
      return {
        group,
        securedSlots,
        securedCount: securedSlots.length,
        target,
        met: securedSlots.length >= target,
        shortfall: Math.max(0, target - securedSlots.length)
      };
    });
  }
  function meetingShortfall(state, schedule, patternId) {
    return evaluateMeetingGroups(state, schedule, patternId).reduce((sum, e) => sum + e.shortfall, 0);
  }
  function meetingPenaltyForPlacement(state, schedule, lesson, day, period, patternId) {
    const lessonTeachers = Array.isArray(lesson?.teacherIds) ? lesson.teacherIds : [];
    if (lessonTeachers.length === 0)
      return 0;
    let penalty = 0;
    normalizeMeetingGroups(state).forEach((group) => {
      if (!group.teacherIds.some((tid) => lessonTeachers.includes(tid)))
        return;
      if (!isCommonFreeSlot(state, schedule, group, day, period, patternId))
        return;
      const secured = securedMeetingSlots(state, schedule, group, patternId).length;
      penalty += secured <= group.timesPerWeek ? 20000 : 200;
    });
    return penalty;
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/partial.ts
  function deepClone2(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  function isPlainObject6(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function collectPlacedLessons(schedule) {
    const placed = new Map;
    if (!isPlainObject6(schedule))
      return placed;
    for (const day of Object.keys(schedule)) {
      const dayObj = schedule[day];
      if (!isPlainObject6(dayObj))
        continue;
      const periods = Object.keys(dayObj).map((p) => parseInt(p, 10)).filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
      for (const period of periods) {
        const cell = dayObj[period];
        if (!Array.isArray(cell))
          continue;
        for (const lesson of cell) {
          if (isPlainObject6(lesson) && lesson.id !== undefined && !placed.has(lesson.id)) {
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
  function physicalBlockReason(state, lesson, day, period, patternId) {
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
      if ((lesson.teacherIds || []).some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${day}-${p}`, patternId || currentPatternId(state)))) {
        return "教員NG枠";
      }
    }
    return null;
  }
  function findViolationLessonIds(state, schedule, patternId) {
    const violations = new Set;
    if (!isPlainObject6(schedule))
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
          if (isPlainObject6(lesson) && !seen.has(lesson.id)) {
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
          lessonRooms(lesson).forEach((room) => {
            if (!isSpecialRoom(state, room))
              return;
            if (!byRoom.has(room))
              byRoom.set(room, []);
            byRoom.get(room).push(lesson);
          });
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
      if (physicalBlockReason(state, lesson, day, period, patternId))
        violations.add(lesson.id);
      const strict = checkStrictRules(lesson, day, period, schedule, state, rules, pLevels, PERIODS);
      if (!strict.valid)
        violations.add(lesson.id);
    });
    return violations;
  }
  function subjectIdOfLesson(state, lesson) {
    if (lesson?.subjectId)
      return String(lesson.subjectId);
    const byName = (state?.subjects || []).find((s) => s.name === lesson?.subject);
    return byName ? String(byName.id) : undefined;
  }
  function subjectNameOfId(state, subjectId) {
    const subj = (state?.subjects || []).find((s) => String(s.id) === String(subjectId));
    return subj?.name;
  }
  function countSubjectLessonsOnDay(schedule, subjectId, target, day, period, state, PERIODS, excludeLessonId) {
    let count = 0;
    for (const p of PERIODS) {
      if (p === period)
        continue;
      const cell = schedule?.[day]?.[p];
      if (!Array.isArray(cell))
        continue;
      for (const l of cell) {
        if (!isPlainObject6(l) || l.isReservation)
          continue;
        if (excludeLessonId !== undefined && l.id === excludeLessonId)
          continue;
        if (subjectIdOfLesson(state, l) !== String(subjectId))
          continue;
        if ((l.targets || []).includes(target))
          count++;
      }
    }
    return count;
  }
  function countConstrainedReservationsOnDay(schedule, subjectId, target, day, PERIODS, excludeLessonId) {
    let count = 0;
    for (const p of PERIODS) {
      const cell = schedule?.[day]?.[p];
      if (!Array.isArray(cell))
        continue;
      for (const l of cell) {
        if (!isPlainObject6(l) || !l.isReservation)
          continue;
        if (excludeLessonId !== undefined && l.id === excludeLessonId)
          continue;
        if (!(l.targets || []).includes(target))
          continue;
        if ((l.constrainedSubjectIds || []).map(String).includes(String(subjectId)))
          count++;
      }
    }
    return count;
  }
  function sameDayPlacementWouldViolate(state, lesson, day, period, evalSchedule, PERIODS) {
    const rules = state?.advancedRules || {};
    const pLevels = rules.priorities || {};
    if (pLevels.limitOneSubjectPerDayStrict !== "high" || !rules.limitOneSubjectPerDayStrict)
      return false;
    for (const target of lesson?.targets || []) {
      const limit = calcSameDayLimit(state, lesson.subject, target);
      let count = 0;
      let hasNonSpecialist = false;
      for (const p of PERIODS) {
        if (p === period)
          continue;
        const cell = evalSchedule?.[day]?.[p];
        if (!Array.isArray(cell))
          continue;
        for (const l of cell) {
          if (!isPlainObject6(l) || l.id === lesson.id)
            continue;
          if (l.subject === lesson.subject && (l.targets || []).includes(target)) {
            count++;
            if (!l.isSpecialist)
              hasNonSpecialist = true;
          }
        }
      }
      if (count >= limit && hasNonSpecialist)
        return true;
    }
    return false;
  }
  function reservationSameDayBlocked(state, lesson, day, period, evalSchedule, PERIODS) {
    const rules = state?.advancedRules || {};
    const pLevels = rules.priorities || {};
    if (pLevels.limitOneSubjectPerDayStrict !== "high" || !rules.limitOneSubjectPerDayStrict)
      return false;
    const targets = lesson?.targets || [];
    if (lesson?.isReservation) {
      const constrained = (lesson.constrainedSubjectIds || []).map(String);
      for (const target of targets) {
        for (const sid of constrained) {
          const name = subjectNameOfId(state, sid);
          if (!name)
            continue;
          const limit = calcSameDayLimit(state, name, target);
          const n = countSubjectLessonsOnDay(evalSchedule, sid, target, day, period, state, PERIODS, lesson.id) + countConstrainedReservationsOnDay(evalSchedule, sid, target, day, PERIODS, lesson.id) + 1;
          if (n > limit)
            return true;
        }
      }
      return false;
    }
    const sid = subjectIdOfLesson(state, lesson);
    if (!sid)
      return false;
    for (const target of targets) {
      const reserved = countConstrainedReservationsOnDay(evalSchedule, sid, target, day, PERIODS, lesson.id);
      if (reserved <= 0)
        continue;
      const name = subjectNameOfId(state, sid);
      if (!name)
        continue;
      const limit = calcSameDayLimit(state, name, target);
      const n = countSubjectLessonsOnDay(evalSchedule, sid, target, day, period, state, PERIODS, lesson.id) + (lesson.length || 1) + reserved;
      if (n > limit)
        return true;
    }
    return false;
  }
  function relatedMovableLessonIds(state, schedule, unassigned, violationIds, movablePredicate) {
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
      lessonRooms(lesson).forEach((room) => {
        if (isSpecialRoom(state, room))
          rooms.add(room);
      });
    }
    const movable = new Set;
    placed.forEach(({ lesson }, id) => {
      if (isImmovable(lesson))
        return;
      if (movablePredicate && !movablePredicate(lesson))
        return;
      const related = violationIds.has(id) || (lesson.targets || []).some((c) => classes.has(c)) || (lesson.teacherIds || []).some((t) => teachers.has(t)) || lessonRooms(lesson).some((room) => rooms.has(room));
      if (related)
        movable.add(id);
    });
    return movable;
  }
  function allMovableLessonIds(schedule, movablePredicate) {
    const movable = new Set;
    collectPlacedLessons(schedule).forEach(({ lesson }, id) => {
      if (!isImmovable(lesson) && (!movablePredicate || movablePredicate(lesson)))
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
    if (a.meetingShortfall !== b.meetingShortfall)
      return a.meetingShortfall - b.meetingShortfall;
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
    if (a.meetingShortfall !== b.meetingShortfall)
      return a.meetingShortfall - b.meetingShortfall;
    if (a.movedManualIds.length !== b.movedManualIds.length) {
      return a.movedManualIds.length - b.movedManualIds.length;
    }
    return b.churnCount - a.churnCount;
  }
  function attemptPartial(state, baseSchedule, baseUnassigned, movableIds, deadline, random, regenerate = false, patternId, candidateSlotPredicate, counters) {
    const budgetLeft = () => !counters || counters.iterations < Math.min(counters.limit, counters.cap);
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
      if (!isPlainObject6(schedule[d]))
        schedule[d] = {};
      PERIODS.forEach((p) => {
        if (!Array.isArray(schedule[d][p]))
          schedule[d][p] = [];
      });
    });
    const poolById = new Map;
    (baseUnassigned || []).forEach((lesson) => {
      if (isPlainObject6(lesson) && lesson.id !== undefined && !poolById.has(lesson.id)) {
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
      const violationIds = findViolationLessonIds(state, sched, patternId);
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
        meetingShortfall: meetingShortfall(state, sched, patternId),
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
      if (candidateSlotPredicate && !candidateSlotPredicate(lesson, day, period))
        return null;
      const len = lesson.length || 1;
      if (period + len - 1 > Math.max(...PERIODS))
        return null;
      if (physicalBlockReason(state, lesson, day, period, patternId))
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
        const roomCounts = new Map;
        const roomLessonsByRoom = new Map;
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
          lessonRooms(lesson).forEach((room) => {
            if (!isSpecialRoom(state, room))
              return;
            const uses = lessonRooms(ex).filter((r) => r === room).length;
            if (uses > 0) {
              roomCounts.set(room, (roomCounts.get(room) || 0) + uses);
              if (!roomLessonsByRoom.has(room))
                roomLessonsByRoom.set(room, []);
              roomLessonsByRoom.get(room).push(ex);
            }
          });
        }
        for (const room of [...new Set(lessonRooms(lesson))]) {
          if (!isSpecialRoom(state, room))
            continue;
          const needFrames = lessonRooms(lesson).filter((r) => r === room).length;
          const roomCount = roomCounts.get(room) || 0;
          if (roomCount + needFrames <= roomCapacity(state, room))
            continue;
          const ejectable = (roomLessonsByRoom.get(room) || []).filter((ex) => poolIds.has(ex.id) && !conflictIds.has(ex.id));
          let freed = 0;
          const need = roomCount + needFrames - roomCapacity(state, room);
          const chosen = ejectable.sort((a, b) => Number(!!a.manuallyAdjusted) - Number(!!b.manuallyAdjusted)).filter((ex) => {
            if (freed >= need)
              return false;
            freed += lessonRooms(ex).filter((r) => r === room).length;
            return true;
          });
          if (freed < need)
            return null;
          chosen.forEach((ex) => {
            conflictIds.add(ex.id);
            conflicts.push(ex);
          });
        }
      }
      let evalSchedule = schedule;
      if (conflictIds.size > 0) {
        const evalDay = { ...schedule[day] || {} };
        for (const p of PERIODS) {
          const cell = schedule[day]?.[p];
          if (Array.isArray(cell))
            evalDay[p] = cell.filter((l) => !conflictIds.has(l.id));
        }
        evalSchedule = { ...schedule, [day]: evalDay };
      }
      const strict = checkStrictRules(lesson, day, period, evalSchedule, state, rules, pLevels, PERIODS);
      if (!strict.valid)
        return null;
      if (!lesson.isReservation && sameDayPlacementWouldViolate(state, lesson, day, period, evalSchedule, PERIODS))
        return null;
      if (reservationSameDayBlocked(state, lesson, day, period, evalSchedule, PERIODS))
        return null;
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
        score += meetingPenaltyForPlacement(state, schedule, lesson, day, period + i, patternId);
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
    findViolationLessonIds(state, baseSchedule, patternId).forEach((id) => seedIds.add(id));
    const restoreOrder = [...pool].sort((a, b) => {
      const rank = (l) => l.manuallyAdjusted && origins.has(l.id) ? 0 : seedIds.has(l.id) ? 1 : 2;
      return rank(a) - rank(b) || compareLessonPlacementOrder(a, b, (l) => getLessonDifficulty(l, teacherObj, roomObj));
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
    while (pool.length > 0 && progressed && Date.now() < deadline && budgetLeft()) {
      if (counters)
        counters.iterations++;
      progressed = false;
      const ordered = [...pool].sort((a, b) => lessonPlacementPriority(a) - lessonPlacementPriority(b) || getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj) + (regenerate ? (random() - 0.5) * 120 : 0));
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
    const cooldownUntil = {};
    let iterations = 0;
    let stuck = 0;
    const maxIterations = 300 + poolIds.size * 60;
    while (pool.length > 0 && iterations < maxIterations && Date.now() < deadline && budgetLeft()) {
      iterations++;
      if (counters)
        counters.iterations++;
      pool.sort((a, b) => lessonPlacementPriority(a) - lessonPlacementPriority(b) || getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj));
      let targetIdx = pool.findIndex((l) => {
        const until = cooldownUntil[l.id];
        return until === undefined || iterations >= until;
      });
      if (targetIdx < 0) {
        targetIdx = 0;
        let bestUntil = Infinity;
        pool.forEach((l, i) => {
          const until = cooldownUntil[l.id] ?? 0;
          if (until < bestUntil) {
            bestUntil = until;
            targetIdx = i;
          }
        });
      }
      const target = pool.splice(targetIdx, 1)[0];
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
        cooldownUntil[target.id] = iterations + 5;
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
        if (counters)
          counters.destroys++;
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
    const patternId = options.patternId || currentPatternId(state);
    const schedule = unwrapSchedule(deepClone2(currentSchedule), patternId) || {};
    const unassigned = deepClone2(currentUnassigned) || [];
    const random = options.random || Math.random;
    const totalBudget = options.timeLimitMs ?? 9000;
    const start = Date.now();
    const hasMaxLoops = typeof options.maxLoops === "number" && Number.isFinite(options.maxLoops);
    const totalMaxLoops = hasMaxLoops ? Math.max(0, Math.floor(options.maxLoops)) : Number.POSITIVE_INFINITY;
    const counters = {
      iterations: 0,
      destroys: 0,
      limit: totalMaxLoops,
      cap: totalMaxLoops
    };
    const violationIds = findViolationLessonIds(state, schedule, patternId);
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
        pinnedCount: countPinnedLessons(resultSchedule),
        loopCount: counters.iterations,
        destroyCount: counters.destroys
      };
    };
    const original = {
      schedule,
      unassigned,
      violationCount: violationIds.size,
      meetingShortfall: meetingShortfall(state, schedule, patternId),
      movedManualIds: [],
      churnCount: 0,
      solved: unassigned.length === 0 && violationIds.size === 0
    };
    const allMovable = allMovableLessonIds(schedule, options.movablePredicate);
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
      const related = relatedMovableLessonIds(state, schedule, unassigned, violationIds, options.movablePredicate);
      if (hasMaxLoops) {
        counters.cap = Math.max(1, Math.floor(totalMaxLoops / 3));
      }
      const repair = attemptPartial(state, schedule, unassigned, related, hasMaxLoops ? Infinity : start + Math.max(200, Math.floor(totalBudget / 3)), random, false, patternId, options.candidateSlotPredicate, counters);
      if (repair.solved && movedCountOf(repair) > 0)
        return finish(repair, 1);
      if (compareOutcome(repair, original) < 0)
        best = repair;
    }
    const maxAttempts = 6;
    for (let attempt = 0;attempt < maxAttempts; attempt++) {
      const remaining = start + totalBudget - Date.now();
      if (attempt > 0 && !hasMaxLoops && remaining <= 0)
        break;
      if (attempt > 0 && hasMaxLoops && counters.iterations >= totalMaxLoops)
        break;
      const slice = Math.max(200, Math.floor(remaining / (maxAttempts - attempt)));
      if (hasMaxLoops) {
        counters.cap = counters.iterations + Math.max(1, Math.floor((totalMaxLoops - counters.iterations) / (maxAttempts - attempt)));
      }
      const outcome = attemptPartial(state, schedule, unassigned, allMovable, hasMaxLoops ? Infinity : Date.now() + slice, random, true, patternId, options.candidateSlotPredicate, counters);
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

  // ../../ts-spaces/smart-timetable/server/src/engine/subjectHours.ts
  function standardWeeksForGrade(grade, schoolLevel) {
    if (normalizeSchoolLevel(schoolLevel) === "juniorHigh")
      return 35;
    return grade === 1 ? 34 : 35;
  }
  function num2(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  function subjectAnnualBasis(subject, grade, schoolLevel) {
    const weeks = standardWeeksForGrade(grade, schoolLevel);
    const weeklyStd = Math.max(0, Math.floor(num2(subject?.stdHours?.[grade])));
    const rawAnnual = subject?.annualHours?.[grade];
    const annualStandard = rawAnnual === undefined || rawAnnual === null || !Number.isFinite(Number(rawAnnual)) ? null : Math.max(0, num2(rawAnnual));
    const edited = annualStandard !== null && weeklyStd !== weeklyHoursFromAnnual(annualStandard, grade, schoolLevel);
    const effectiveAnnual = annualStandard !== null && !edited ? annualStandard : weeklyStd * weeks;
    return { annualStandard, effectiveAnnual, weeklyStd, edited };
  }
  function patternRatios(weekPatternsInput, grade, schoolLevel) {
    const config = normalizeWeekPatterns(weekPatternsInput);
    const weeks = standardWeeksForGrade(grade, schoolLevel);
    const counts = new Map;
    config.rotation.forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
    return config.patterns.map((p) => {
      const ratio = (counts.get(p.id) || 0) / config.rotation.length;
      return { id: p.id, name: p.name, ratio, occurrences: weeks * ratio };
    });
  }
  function subjectOptions(basis, patterns, weeks) {
    const average = basis.effectiveAnnual / weeks;
    const base = Math.floor(average + 0.000000001);
    const fraction = average - base;
    const subsets = fraction < 0.000000001 ? [patterns.map(() => 0)] : Array.from({ length: 1 << patterns.length }, (_, mask) => patterns.map((_, i) => mask & 1 << i ? 1 : 0));
    subsets.sort((a, b) => {
      const byCount = a.reduce((s, v) => s + v, 0) - b.reduce((s, v) => s + v, 0);
      if (byCount !== 0)
        return byCount;
      for (let i = 0;i < a.length; i++) {
        if (a[i] !== b[i])
          return (a[i] || 0) - (b[i] || 0);
      }
      return 0;
    });
    return subsets.map((extra) => {
      const hours = extra.map((e) => base + e);
      const achieved = hours.reduce((sum, h, i) => sum + h * (patterns[i]?.occurrences || 0), 0);
      return { hours, cost: Math.abs(achieved - basis.effectiveAnnual) };
    });
  }
  function deriveGradeSubjectHours(subjects, grade, weekPatternsInput, schoolLevel) {
    const config = normalizeWeekPatterns(weekPatternsInput);
    const weeks = standardWeeksForGrade(grade, schoolLevel);
    const patterns = patternRatios(config, grade, schoolLevel);
    const list = Array.isArray(subjects) ? subjects : [];
    const bases = list.map((s) => subjectAnnualBasis(s, grade, schoolLevel));
    const averageWeeklyTotal = bases.reduce((sum, b) => sum + b.effectiveAnnual, 0) / weeks;
    const targetWeeklyTotal = Math.round(averageWeeklyTotal);
    let chosen;
    if (config.mode === "single") {
      chosen = bases.map((b) => [b.weeklyStd]);
    } else {
      const optionsPerSubject = bases.map((b) => subjectOptions(b, patterns, weeks));
      let dp = new Map([
        [patterns.map(() => 0).join(","), { cost: 0, picks: [] }]
      ]);
      optionsPerSubject.forEach((options) => {
        const next = new Map;
        dp.forEach((state, key) => {
          const totals = key.split(",").map(Number);
          options.forEach((option, optionIndex) => {
            const nextTotals = totals.map((t, i) => t + (option.hours[i] || 0));
            const nextKey = nextTotals.join(",");
            const cost = state.cost + option.cost;
            const existing = next.get(nextKey);
            if (!existing || cost < existing.cost - 0.000000001) {
              next.set(nextKey, { cost, picks: [...state.picks, optionIndex] });
            }
          });
        });
        dp = next;
      });
      const BALANCE_WEIGHT = 100;
      let best = null;
      let bestScore = Infinity;
      dp.forEach((state, key) => {
        const totals = key.split(",").map(Number);
        const deviation = totals.reduce((sum, t) => sum + Math.abs(t - targetWeeklyTotal), 0);
        const score = state.cost + BALANCE_WEIGHT * deviation;
        if (score < bestScore - 0.000000001) {
          bestScore = score;
          best = state;
        }
      });
      const picks = best ? best.picks : bases.map(() => 0);
      chosen = optionsPerSubject.map((options, i) => (options[picks[i] || 0] || options[0]).hours);
    }
    const derivedSubjects = list.map((subject, i) => {
      const basis = bases[i];
      const hours = chosen[i] || patterns.map(() => 0);
      const patternHours = {};
      patterns.forEach((p, pi) => {
        patternHours[p.id] = hours[pi] || 0;
      });
      const achievedAnnual = hours.reduce((sum, h, pi) => sum + h * (patterns[pi]?.occurrences || 0), 0);
      const diff = basis.annualStandard === null ? null : achievedAnnual - basis.annualStandard;
      return {
        subjectId: String(subject?.id ?? ""),
        name: String(subject?.name ?? ""),
        annualStandard: basis.annualStandard,
        effectiveAnnual: basis.effectiveAnnual,
        weeklyStd: basis.weeklyStd,
        edited: basis.edited,
        patternHours,
        averageWeekly: achievedAnnual / weeks,
        achievedAnnual,
        diff,
        shortage: diff !== null && diff < -0.000000001
      };
    });
    const patternTotals = {};
    patterns.forEach((p) => {
      patternTotals[p.id] = derivedSubjects.reduce((sum, s) => sum + (s.patternHours[p.id] || 0), 0);
    });
    const withStandard = derivedSubjects.filter((s) => s.annualStandard !== null);
    return {
      grade,
      weeks,
      mode: config.mode,
      patterns,
      subjects: derivedSubjects,
      patternTotals,
      averageWeeklyTotal,
      targetWeeklyTotal,
      totals: {
        annualStandard: withStandard.reduce((sum, s) => sum + (s.annualStandard || 0), 0),
        achievedAnnual: derivedSubjects.reduce((sum, s) => sum + s.achievedAnnual, 0),
        diff: withStandard.reduce((sum, s) => sum + (s.diff || 0), 0),
        shortageNames: derivedSubjects.filter((s) => s.shortage).map((s) => s.name)
      }
    };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/safeguards.ts
  var PRINT_EXCEL_NOTICE = "※このExcelは表示・印刷専用です。アプリ再読込には引き継ぎファイルが必要です。";
  function num3(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
  }
  function activeClassList(state) {
    const grades = state?.grades;
    if (grades && typeof grades === "object" && Object.keys(grades).length > 0) {
      const classes = [];
      Object.keys(grades).sort((a, b) => num3(a) - num3(b)).forEach((g) => {
        for (let c = 1;c <= num3(grades[g]); c++)
          classes.push(`${g}-${c}`);
      });
      return classes;
    }
    return Object.keys(state?.classAssignments || {});
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/patternGrid.ts
  function isPlainObject7(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function deepClone3(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  var DAY_ORDER2 = ["月", "火", "水", "木", "金", "土", "日"];
  function emptyGrid(state) {
    const { DAYS, PERIODS } = state ? getDynamicDaysAndPeriods(state) : { DAYS: ["月", "火", "水", "木", "金"], PERIODS: [1, 2, 3, 4, 5, 6] };
    const grid = {};
    DAYS.forEach((d) => {
      grid[d] = {};
      PERIODS.forEach((p) => grid[d][p] = []);
    });
    return grid;
  }
  function ensureCell(grid, day, period) {
    if (!isPlainObject7(grid[day]))
      grid[day] = {};
    if (!Array.isArray(grid[day][period]))
      grid[day][period] = [];
    return grid[day][period];
  }
  function eachCell(grid, fn) {
    if (!isPlainObject7(grid))
      return;
    for (const day of Object.keys(grid)) {
      const dayObj = grid[day];
      if (!isPlainObject7(dayObj))
        continue;
      for (const periodKey of Object.keys(dayObj)) {
        const cell = dayObj[periodKey];
        if (Array.isArray(cell))
          fn(day, parseInt(periodKey, 10), cell);
      }
    }
  }
  function isPatternScheduleMap(schedule, config) {
    if (!isPlainObject7(schedule))
      return false;
    const keys = Object.keys(schedule);
    if (keys.some((k) => DAY_ORDER2.includes(k)))
      return false;
    return keys.some((k) => config.patterns.some((p) => p.id === k));
  }
  function normalizePatternBoard(schedule, unassigned, configInput) {
    const config = normalizeWeekPatterns(configInput);
    const schedules = {};
    config.patterns.forEach((p) => schedules[p.id] = emptyGrid());
    const place = (grid, day, period, lesson) => {
      ensureCell(grid, day, period).push(deepClone3(lesson));
    };
    if (isPatternScheduleMap(schedule, config)) {
      for (const p of config.patterns) {
        const grid = schedule[p.id];
        if (isPlainObject7(grid))
          schedules[p.id] = deepClone3(grid);
      }
      const source = config.patterns.map((p) => schedules[p.id]).find((g) => Object.keys(g || {}).length > 0);
      for (const p of config.patterns) {
        const grid = schedules[p.id];
        const hasLessons = (() => {
          let found = false;
          eachCell(grid, (_d, _p, cell) => {
            if (cell.length > 0)
              found = true;
          });
          return found;
        })();
        if (!hasLessons && source && source !== grid) {
          eachCell(source, (day, period, cell) => {
            cell.forEach((lesson) => {
              if (isPlainObject7(lesson) && lesson.scope !== "pattern") {
                place(grid, day, period, lesson);
              }
            });
          });
        }
      }
    } else if (isPlainObject7(schedule)) {
      eachCell(schedule, (day, period, cell) => {
        cell.forEach((lesson) => {
          if (!isPlainObject7(lesson))
            return;
          if (lesson.scope === "pattern" && lesson.patternId && schedules[lesson.patternId]) {
            place(schedules[lesson.patternId], day, period, lesson);
          } else {
            config.patterns.forEach((p) => place(schedules[p.id], day, period, lesson));
          }
        });
      });
    }
    return {
      schedules,
      unassigned: Array.isArray(unassigned) ? deepClone3(unassigned) : []
    };
  }
  function countBoardViolations(state, board) {
    const config = normalizeWeekPatterns(state?.weekPatterns);
    let total = 0;
    for (const p of config.patterns) {
      total += findViolationLessonIds(state, board.schedules[p.id] || {}, p.id).size;
    }
    return total;
  }
  function boardMovedCount(before, after) {
    let moved = 0;
    const patternIds = new Set([
      ...Object.keys(before.schedules),
      ...Object.keys(after.schedules)
    ]);
    for (const pid of patternIds) {
      const b = collectPlacedLessons(before.schedules[pid] || {});
      const a = collectPlacedLessons(after.schedules[pid] || {});
      b.forEach(({ day, period }, id) => {
        const entry = a.get(id);
        if (!entry || entry.day !== day || entry.period !== period)
          moved++;
      });
      const beforeTray = new Set((before.unassigned || []).filter((l) => l.scope !== "pattern" || l.patternId === pid).map((l) => l.id));
      a.forEach((_entry, id) => {
        if (!b.has(id) && beforeTray.has(id))
          moved++;
      });
    }
    return moved;
  }
  function teacherSequence(allocations, length) {
    const total = allocations.reduce((s, a) => s + a.hours, 0);
    if (total <= 0 || length <= 0)
      return [];
    const assigned = allocations.map(() => 0);
    const seq = [];
    for (let i = 0;i < length; i++) {
      let best = 0;
      let bestDeficit = -Infinity;
      allocations.forEach((a, ai) => {
        const deficit = a.hours / total * (i + 1) - (assigned[ai] || 0);
        if (deficit > bestDeficit) {
          bestDeficit = deficit;
          best = ai;
        }
      });
      assigned[best] = (assigned[best] || 0) + 1;
      seq.push(allocations[best].teacherId);
    }
    return seq;
  }
  function buildPatternLessons(state, config) {
    const teacherMap = {};
    (state.teachers || []).forEach((t) => teacherMap[t.id] = t.name);
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const rules = state.advancedRules || {};
    const activeClasses = new Set(activeClassList(state));
    const common = [];
    const extrasByPattern = new Map;
    config.patterns.forEach((p) => extrasByPattern.set(p.id, []));
    const extraCountByClassPattern = new Map;
    const extraTeacherIdsByClass = new Map;
    const extraRoomsByClass = new Map;
    if (state.specialBlocks) {
      state.specialBlocks.forEach((b) => {
        common.push(...buildSpecialBlockLessons(state, b, { activeClasses, scope: "common" }));
      });
    }
    const derivedByGrade = new Map;
    const derivedFor = (grade) => {
      if (!derivedByGrade.has(grade)) {
        derivedByGrade.set(grade, deriveGradeSubjectHours(state.subjects || [], grade, config, state.schoolLevel));
      }
      return derivedByGrade.get(grade);
    };
    Object.keys(state.classAssignments || {}).filter((cls) => activeClasses.has(cls)).forEach((cls) => {
      const grade = parseInt(cls.split("-")[0] || "0", 10);
      const data = state.classAssignments[cls];
      const derived = derivedFor(grade);
      (state.subjects || []).forEach((sub, subIndex) => {
        const ds = derived.subjects[subIndex];
        if (!ds)
          return;
        let specialHrs = 0;
        (state.specialBlocks || []).forEach((b) => {
          if (b.subjectId === sub.id && resolveSpecialBlockTargets(state, b, activeClasses).includes(cls)) {
            specialHrs += parseInt(b.hours) || 0;
          }
        });
        const patternCounts = config.patterns.map((p) => Math.max(0, (ds.patternHours[p.id] || 0) - specialHrs));
        const maxCount = Math.max(0, ...patternCounts);
        if (maxCount === 0)
          return;
        const ovr = data.overrides?.[sub.id] || {};
        const room = ovr.room || sub.gradeRooms?.[grade] || sub.defaultRoom || "通常教室";
        let allocations = (ovr.allocations || []).map((a) => ({ teacherId: a.teacherId, hours: parseInt(a.hours) || 0 })).filter((a) => a.teacherId && a.hours > 0);
        if (allocations.length === 0) {
          const tid = effectiveTeacherId(ovr, data.homeroom, { schoolLevel: state.schoolLevel, subjectName: sub.name });
          if (!tid)
            return;
          allocations = [{ teacherId: tid, hours: maxCount }];
        }
        const seq = teacherSequence(allocations, maxCount);
        const fTimes = (ovr.fixedTimes || []).slice();
        const commonCount = Math.min(maxCount, Math.max(Math.min(...patternCounts), Math.min(fTimes.length, maxCount)));
        const isCont = rules.continuousClasses?.some((rc) => rc.subject === sub.name && matchRuleTarget(rc, { targets: [cls] }));
        const makeLesson = (idx, length, fixedTime) => {
          const tId = seq[idx] || seq[seq.length - 1] || "";
          return {
            id: `n_${cls}_${sub.id}_${fixedTime ? "f" : length === 2 ? "p" : ""}${idx}`,
            subjectId: sub.id,
            subject: sub.name,
            targets: [cls],
            teacherIds: [tId],
            teacherName: teacherMap[tId] || "",
            room,
            isSpecialist: !!(roomObj[room] || tId !== data.homeroom),
            length,
            totalHours: ds.weeklyStd,
            type: "normal",
            limitOnePerDay: false,
            isFixed: !!fixedTime,
            fixedTime: fixedTime || undefined,
            scope: "common"
          };
        };
        let idx = 0;
        while (idx < commonCount && fTimes.length > 0) {
          common.push(makeLesson(idx, 1, fTimes.shift()));
          idx++;
        }
        while (idx < commonCount) {
          if (isCont && commonCount - idx >= 2 && seq[idx] === seq[idx + 1]) {
            common.push(makeLesson(idx, 2, null));
            idx += 2;
          } else {
            common.push(makeLesson(idx, 1, null));
            idx += 1;
          }
        }
        config.patterns.forEach((p, pi) => {
          const count = patternCounts[pi] || 0;
          for (let e = commonCount;e < count; e++) {
            const lesson = makeLesson(e, 1, null);
            lesson.id = `n_${cls}_${sub.id}_${e}@${p.id}`;
            lesson.scope = "pattern";
            lesson.patternId = p.id;
            extrasByPattern.get(p.id).push(lesson);
            if (!extraCountByClassPattern.has(cls)) {
              extraCountByClassPattern.set(cls, new Map);
            }
            const byPattern = extraCountByClassPattern.get(cls);
            byPattern.set(p.id, (byPattern.get(p.id) || 0) + 1);
            if (!extraTeacherIdsByClass.has(cls))
              extraTeacherIdsByClass.set(cls, new Set);
            lesson.teacherIds.forEach((tid) => extraTeacherIdsByClass.get(cls).add(tid));
            if (room && room !== "通常教室" && roomObj[room]) {
              if (!extraRoomsByClass.has(cls))
                extraRoomsByClass.set(cls, []);
              if (!extraRoomsByClass.get(cls).includes(room)) {
                extraRoomsByClass.get(cls).push(room);
              }
            }
          }
        });
      });
    });
    const reservationCountByClass = new Map;
    extraCountByClassPattern.forEach((byPattern, cls) => {
      reservationCountByClass.set(cls, Math.max(0, ...byPattern.values()));
    });
    const reservationBundlesByClass = new Map;
    const reservationSlotByLessonId = new Map;
    const specialRoomOf = (lesson) => {
      const r = lesson?.room;
      return typeof r === "string" && r !== "通常教室" && roomObj[r] ? r : null;
    };
    const teacherDemand = new Map;
    const roomDemand = new Map;
    const addDemand = (lesson) => {
      const len = lesson.length || 1;
      (lesson.teacherIds || []).forEach((t) => teacherDemand.set(t, (teacherDemand.get(t) || 0) + len));
      const r = specialRoomOf(lesson);
      if (r)
        roomDemand.set(r, (roomDemand.get(r) || 0) + len);
    };
    common.forEach(addDemand);
    extrasByPattern.forEach((list) => list.forEach(addDemand));
    const groupDemand = (lessons) => {
      let d = 0;
      lessons.forEach((l) => {
        (l.teacherIds || []).forEach((t) => {
          d = Math.max(d, teacherDemand.get(t) || 0);
        });
        const r = specialRoomOf(l);
        if (r) {
          d = Math.max(d, (roomDemand.get(r) || 0) / (parseInt(roomObj[r]?.capacity) || 1));
        }
      });
      return d;
    };
    reservationCountByClass.forEach((count, cls) => {
      if (count <= 0)
        return;
      const slotTeachers = Array.from({ length: count }, () => new Set);
      const slotRooms = Array.from({ length: count }, () => new Set);
      const slotSubjects = Array.from({ length: count }, () => new Set);
      const slotConstrainedSubjects = Array.from({ length: count }, () => new Set);
      const slotUsedBy = Array.from({ length: count }, () => new Set);
      const extras = config.patterns.flatMap((p) => (extrasByPattern.get(p.id) || []).filter((l) => l.targets?.[0] === cls));
      const groupKeyOf = (lesson) => `${lesson.subjectId}|${(lesson.teacherIds || []).join(",")}|${specialRoomOf(lesson) || ""}`;
      const groups = new Map;
      extras.forEach((lesson, idx) => {
        const key = groupKeyOf(lesson);
        if (!groups.has(key))
          groups.set(key, { lessons: [], first: idx });
        groups.get(key).lessons.push(lesson);
      });
      const orderedGroups = [...groups.values()].sort((a, b) => {
        const pa = new Set(a.lessons.map((l) => l.patternId)).size;
        const pb = new Set(b.lessons.map((l) => l.patternId)).size;
        return groupDemand(b.lessons) - groupDemand(a.lessons) || pb - pa || b.lessons.length - a.lessons.length || a.first - b.first;
      });
      for (const group of orderedGroups) {
        group.lessons.forEach((lesson, li) => {
          const tids = lesson.teacherIds || [];
          const room = specialRoomOf(lesson);
          const remainingPatterns = new Set(group.lessons.slice(li + 1).map((l) => l.patternId));
          const freeFor = (s, pid) => !slotUsedBy[s].has(pid);
          let candidates = [];
          for (let s = 0;s < count; s++) {
            if (!freeFor(s, lesson.patternId))
              continue;
            if ([...remainingPatterns].every((pid) => freeFor(s, pid)))
              candidates.push(s);
          }
          if (candidates.length === 0) {
            for (let s = 0;s < count; s++) {
              if (freeFor(s, lesson.patternId))
                candidates.push(s);
            }
          }
          let best = -1;
          let bestScore = -Infinity;
          for (const s of candidates) {
            let score = 0;
            if (tids.some((t) => slotTeachers[s].has(t)))
              score += 100;
            if (room && slotRooms[s].has(room))
              score += 50;
            if (slotSubjects[s].has(lesson.subjectId))
              score += 10;
            if (slotTeachers[s].size === 0 && slotRooms[s].size === 0)
              score += 5;
            if (score > bestScore) {
              bestScore = score;
              best = s;
            }
          }
          reservationSlotByLessonId.set(lesson.id, best);
          slotUsedBy[best].add(lesson.patternId);
          tids.forEach((t) => slotTeachers[best].add(t));
          if (room)
            slotRooms[best].add(room);
          slotSubjects[best].add(lesson.subjectId);
          if (!lesson.isSpecialist)
            slotConstrainedSubjects[best].add(lesson.subjectId);
        });
      }
      const byCapacity = (a, b) => (parseInt(roomObj[a]?.capacity) || 1) - (parseInt(roomObj[b]?.capacity) || 1) || (a < b ? -1 : a > b ? 1 : 0);
      reservationBundlesByClass.set(cls, Array.from({ length: count }, (_, i) => ({
        teacherIds: [...slotTeachers[i] || []].sort(),
        rooms: [...slotRooms[i] || []].sort(byCapacity),
        subjectIds: [...slotSubjects[i] || []].sort(),
        constrainedSubjectIds: [...slotConstrainedSubjects[i] || []].sort()
      })));
    });
    return {
      common,
      extrasByPattern,
      reservationCountByClass,
      extraTeacherIdsByClass,
      extraRoomsByClass,
      reservationBundlesByClass,
      reservationSlotByLessonId
    };
  }
  function collapsedNgState(state) {
    const clone = deepClone3(state);
    const collapse = (ngTimes) => {
      if (!isPlainObject7(ngTimes))
        return ngTimes;
      const out = {};
      Object.keys(ngTimes).forEach((key) => {
        if (ngTimes[key])
          out[key] = true;
      });
      return out;
    };
    (clone.teachers || []).forEach((t) => t.ngTimes = collapse(t.ngTimes));
    (clone.rooms || []).forEach((r) => r.ngTimes = collapse(r.ngTimes));
    return clone;
  }
  function slotConflicts(state, grid, lesson, day, period, patternId) {
    const teacherObj = {};
    (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const len = lesson.length || 1;
    for (let i = 0;i < len; i++) {
      const p = period + i;
      for (const cls of lesson.targets || []) {
        const grade = String(cls).split("-")[0] ?? "";
        const limit = parseInt(state.periods?.[grade]?.[day]) || 0;
        if (state.periods?.[grade] && p > limit)
          return "学年時限超過";
      }
      if (state.globalBlocks && state.globalBlocks[`${day}-${p}`])
        return "全校不可枠";
      const ngPattern = patternId === null ? undefined : patternId;
      if ((lesson.teacherIds || []).some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${day}-${p}`, ngPattern))) {
        return "教員NG枠";
      }
      const cell = grid[day]?.[p] || [];
      const unique = [];
      const seen = new Set;
      cell.forEach((l) => {
        if (!seen.has(l.id)) {
          seen.add(l.id);
          unique.push(l);
        }
      });
      for (const ex of unique) {
        if (ex.id === lesson.id)
          continue;
        if ((ex.targets || []).some((c) => (lesson.targets || []).includes(c))) {
          return "クラスの重複";
        }
        if ((ex.teacherIds || []).some((tid) => (lesson.teacherIds || []).includes(tid))) {
          return "教員の重複";
        }
      }
      for (const room of [...new Set(lessonRooms(lesson))]) {
        if (!roomObj[room])
          continue;
        const cap = parseInt(roomObj[room].capacity) || 1;
        const need = lessonRooms(lesson).filter((r) => r === room).length;
        if (countRoomUse(unique, room) + need > cap)
          return `教室(${room})定員`;
        if (isNgAt(roomObj[room].ngTimes, `${day}-${p}`, ngPattern)) {
          return "教室NG枠";
        }
      }
    }
    return null;
  }
  function placeLesson(grid, lesson, day, period) {
    for (let i = 0;i < (lesson.length || 1); i++) {
      ensureCell(grid, day, period + i).push(lesson);
    }
  }
  function generatePatternSchedule(state, currentSchedule, currentUnassigned, options = {}) {
    const config = normalizeWeekPatterns(state?.weekPatterns);
    const random = options.random || Math.random;
    const preserveManual = options.mode === "partial-all";
    const beforeBoard = normalizePatternBoard(currentSchedule, currentUnassigned, config);
    const beforeUnassignedCount = beforeBoard.unassigned.length;
    const beforeViolationCount = countBoardViolations(state, beforeBoard);
    const built = buildPatternLessons(state, config);
    const { DAYS, PERIODS } = getDynamicDaysAndPeriods(state);
    const rules = state.advancedRules || {};
    const pLevels = rules.priorities || {};
    let pinnedKeptCount = 0;
    let pinnedDroppedCount = 0;
    const forcedPatternSlots = new Map;
    const protectedCommonIds = new Set;
    const isProtected = (lesson) => !!(lesson.isLocked || preserveManual && lesson.manuallyAdjusted);
    for (const p of config.patterns) {
      collectPlacedLessons(beforeBoard.schedules[p.id] || {}).forEach(({ lesson, day, period }) => {
        if (!isProtected(lesson))
          return;
        if (lesson.scope === "pattern") {
          if (lesson.patternId !== p.id)
            return;
          const extras = built.extrasByPattern.get(p.id) || [];
          const matched = extras.find((l) => l.id === lesson.id);
          if (matched) {
            matched.isLocked = !!lesson.isLocked;
            if (lesson.manuallyAdjusted)
              matched.manuallyAdjusted = true;
            forcedPatternSlots.set(matched.id, { day, period });
            if (lesson.isLocked)
              pinnedKeptCount++;
          } else if (String(lesson.id).startsWith("manual_")) {
            const carried = deepClone3(lesson);
            delete carried.slot;
            delete carried.placementId;
            delete carried.reservation;
            extras.push(carried);
            forcedPatternSlots.set(carried.id, { day, period });
            if (lesson.isLocked)
              pinnedKeptCount++;
          } else if (lesson.isLocked) {
            pinnedDroppedCount++;
          }
        } else {
          if (protectedCommonIds.has(lesson.id))
            return;
          protectedCommonIds.add(lesson.id);
          const matched = built.common.find((l) => l.id === lesson.id);
          if (matched) {
            if (matched.isFixed) {
              if (matched.fixedTime === `${day}-${period}`) {
                if (lesson.isLocked)
                  pinnedKeptCount++;
              } else if (lesson.isLocked) {
                pinnedDroppedCount++;
              }
              return;
            }
            matched.isLocked = !!lesson.isLocked;
            if (lesson.manuallyAdjusted)
              matched.manuallyAdjusted = true;
            matched.pinSlot = { day, period };
            if (lesson.isLocked)
              pinnedKeptCount++;
          } else if (String(lesson.id).startsWith("manual_")) {
            const carried = deepClone3(lesson);
            delete carried.slot;
            delete carried.placementId;
            delete carried.reservation;
            carried.pinSlot = { day, period };
            built.common.push(carried);
            if (lesson.isLocked)
              pinnedKeptCount++;
          } else if (lesson.isLocked) {
            pinnedDroppedCount++;
          }
        }
      });
    }
    const roomObj = {};
    (state.rooms || []).forEach((r) => roomObj[r.name] = r);
    const placeholders = [];
    let placeholderIndex = 0;
    built.reservationCountByClass.forEach((count, cls) => {
      const bundles = built.reservationBundlesByClass.get(cls) || [];
      for (let i = 0;i < count; i++) {
        const bundle = bundles[i] || { teacherIds: [], rooms: [], subjectIds: [], constrainedSubjectIds: [] };
        placeholders.push({
          id: `rsv_${cls}_${i}`,
          subject: `差し替え枠${placeholderIndex++}`,
          targets: [cls],
          teacherIds: bundle.teacherIds.slice(),
          teacherName: "",
          room: bundle.rooms[0] || "通常教室",
          rooms: bundle.rooms.slice(),
          bundledSubjectIds: (bundle.subjectIds || []).slice(),
          constrainedSubjectIds: (bundle.constrainedSubjectIds || []).slice(),
          isSpecialist: true,
          length: 1,
          totalHours: count,
          type: "reservation",
          limitOnePerDay: false,
          isFixed: false,
          scope: "reservation",
          isReservation: true
        });
      }
    });
    const pinnedCoordsByClass = new Map;
    let forcedExtraIndex = 0;
    forcedPatternSlots.forEach((slot, lessonId) => {
      const lesson = config.patterns.flatMap((p) => built.extrasByPattern.get(p.id) || []).find((l) => l.id === lessonId);
      const cls = lesson?.targets?.[0];
      if (!cls)
        return;
      const coordKey = `${slot.day}|${slot.period}`;
      if (!pinnedCoordsByClass.has(cls))
        pinnedCoordsByClass.set(cls, new Set);
      if (pinnedCoordsByClass.get(cls).has(coordKey))
        return;
      pinnedCoordsByClass.get(cls).add(coordKey);
      const mine = placeholders.filter((l) => l.targets[0] === cls);
      const bundleIdx = built.reservationSlotByLessonId.get(lessonId);
      let ph = bundleIdx !== undefined ? mine[bundleIdx] : undefined;
      if (ph && ph.pinSlot)
        ph = undefined;
      if (!ph) {
        const bundle = bundleIdx !== undefined ? built.reservationBundlesByClass.get(cls)?.[bundleIdx] : undefined;
        const teacherIds = bundle ? bundle.teacherIds.slice() : (lesson.teacherIds || []).slice();
        const bRooms = (bundle ? bundle.rooms : lessonRooms(lesson).filter((r) => r !== "通常教室")).slice();
        ph = {
          id: `rsv_${cls}_forced${forcedExtraIndex++}`,
          subject: `差し替え枠${placeholderIndex++}`,
          targets: [cls],
          teacherIds,
          teacherName: "",
          room: bRooms[0] || "通常教室",
          rooms: bRooms,
          bundledSubjectIds: bundle ? (bundle.subjectIds || []).slice() : lesson.subjectId ? [lesson.subjectId] : [],
          constrainedSubjectIds: bundle ? (bundle.constrainedSubjectIds || []).slice() : lesson.subjectId && !lesson.isSpecialist ? [lesson.subjectId] : [],
          isSpecialist: true,
          length: 1,
          totalHours: 1,
          type: "reservation",
          limitOnePerDay: false,
          isFixed: false,
          scope: "reservation",
          isReservation: true
        };
        placeholders.push(ph);
      }
      ph.isLocked = true;
      ph.pinSlot = slot;
    });
    const initialGrid = emptyGrid(state);
    const reportDetails = {};
    let fatalError = false;
    const immovable = [];
    const stage1Tray = [];
    const queueImmovable = (lesson, slot, label) => {
      const reason = slotConflicts(state, initialGrid, lesson, slot.day, slot.period, null);
      if (reason) {
        fatalError = true;
        reportDetails[lesson.id] = {
          target: (lesson.targets || []).join(","),
          subject: lesson.isReservation ? "差し替え枠" : lesson.subject,
          causes: [
            {
              type: "物理的衝突",
              detail: `「${slot.day}${slot.period}${label}」が${reason}により配置不可能です。ピン留めを解除するか、設定を見直してください。`,
              impact: 100
            }
          ]
        };
        return;
      }
      placeLesson(initialGrid, lesson, slot.day, slot.period);
      immovable.push(lesson);
    };
    for (const lesson of built.common) {
      if (lesson.isFixed && lesson.fixedTime) {
        const idx = String(lesson.fixedTime).lastIndexOf("-");
        queueImmovable(lesson, {
          day: String(lesson.fixedTime).slice(0, idx),
          period: parseInt(String(lesson.fixedTime).slice(idx + 1), 10)
        }, "固定");
      } else if (lesson.pinSlot) {
        queueImmovable(lesson, lesson.pinSlot, "ピン留め");
      } else {
        stage1Tray.push(lesson);
      }
    }
    for (const ph of placeholders) {
      if (ph.pinSlot)
        queueImmovable(ph, ph.pinSlot, "ピン留め");
      else
        stage1Tray.push(ph);
    }
    const allBuiltUnassigned = () => [
      ...built.common.map((l) => {
        const c = deepClone3(l);
        delete c.pinSlot;
        return c;
      }),
      ...config.patterns.flatMap((p) => (built.extrasByPattern.get(p.id) || []).map((l) => deepClone3(l)))
    ];
    if (fatalError) {
      const schedules = {};
      config.patterns.forEach((p) => {
        const grid = emptyGrid(state);
        collectPlacedLessons(initialGrid).forEach(({ lesson, day, period }) => {
          if (!lesson.isReservation) {
            const c = deepClone3(lesson);
            delete c.pinSlot;
            placeLesson(grid, c, day, period);
          }
        });
        normalizeScheduleCoordinates(grid, [], p.id);
        schedules[p.id] = grid;
      });
      const unassigned = allBuiltUnassigned();
      normalizeScheduleCoordinates(null, unassigned, config.patterns[0].id);
      return {
        schedule: schedules,
        unassigned,
        isComplete: false,
        reportDetails,
        fatalError: true,
        scoreCard: null,
        pinnedKeptCount,
        pinnedDroppedCount,
        stage1LoopCount: 0,
        stage1DestroyCount: 0,
        stage2NodeCount: 0
      };
    }
    const stage1State = collapsedNgState(state);
    const stage1 = partialRegenerate(stage1State, initialGrid, stage1Tray, {
      timeLimitMs: Math.min(options.timeLimitMs ?? 12000, 16000),
      random,
      patternId: config.patterns[0].id,
      maxLoops: options.maxLoops
    });
    const stage1Grid = stage1.schedule || {};
    const commonPlaced = [];
    const reservationSlotsByClass = new Map;
    collectPlacedLessons(stage1Grid).forEach(({ lesson, day, period }) => {
      const clean = deepClone3(lesson);
      delete clean.pinSlot;
      if (lesson.isReservation) {
        const cls = lesson.targets?.[0];
        if (cls) {
          if (!reservationSlotsByClass.has(cls))
            reservationSlotsByClass.set(cls, []);
          reservationSlotsByClass.get(cls).push({ day, period });
        }
      } else {
        commonPlaced.push({ lesson: clean, day, period });
      }
    });
    const commonUnassigned = (stage1.unassigned || []).filter((l) => !l.isReservation).map((l) => {
      const c = deepClone3(l);
      delete c.pinSlot;
      c.scope = "common";
      delete c.patternId;
      return c;
    });
    const schedules = {};
    const unassigned = [...commonUnassigned];
    let stage2NodeCount = 0;
    for (const p of config.patterns) {
      const grid = emptyGrid(state);
      commonPlaced.forEach(({ lesson, day, period }) => placeLesson(grid, deepClone3(lesson), day, period));
      const extras = (built.extrasByPattern.get(p.id) || []).map((l) => deepClone3(l));
      const usedSlots = new Set;
      const slotKeyOf = (cls, day, period) => `${cls}|${day}|${period}`;
      const feasible = (lesson, day, period) => {
        if (slotConflicts(state, grid, lesson, day, period, p.id))
          return false;
        const strict = checkStrictRules(lesson, day, period, grid, state, rules, pLevels, PERIODS);
        if (!strict.valid)
          return false;
        return !sameDayPlacementWouldViolate(state, lesson, day, period, grid, PERIODS);
      };
      const remaining = [];
      for (const lesson of extras) {
        const forced = forcedPatternSlots.get(lesson.id);
        if (forced) {
          if (feasible(lesson, forced.day, forced.period)) {
            placeLesson(grid, lesson, forced.day, forced.period);
            usedSlots.add(slotKeyOf(lesson.targets[0], forced.day, forced.period));
          } else {
            unassigned.push(lesson);
          }
        } else {
          remaining.push(lesson);
        }
      }
      const ordered = remaining.map((lesson) => ({ lesson, jitter: random() })).sort((a, b) => {
        const score = (l) => (l.room && l.room !== "通常教室" ? 2 : 0) + (l.isSpecialist ? 1 : 0);
        return lessonPlacementPriority(a.lesson) - lessonPlacementPriority(b.lesson) || score(b.lesson) - score(a.lesson) || a.jitter - b.jitter;
      }).map((x) => x.lesson);
      let bestAssignment = [];
      const current = [];
      let nodes = 0;
      const dfs = (index) => {
        if (nodes++ > 30000)
          return;
        if (current.length + (ordered.length - index) <= bestAssignment.length)
          return;
        if (index >= ordered.length) {
          if (current.length > bestAssignment.length)
            bestAssignment = [...current];
          return;
        }
        const lesson = ordered[index];
        const cls = lesson.targets?.[0];
        const slots = (reservationSlotsByClass.get(cls) || []).filter((s) => !usedSlots.has(slotKeyOf(cls, s.day, s.period))).map((s) => ({ ...s, jitter: random() })).sort((a, b) => a.jitter - b.jitter);
        for (const slot of slots) {
          if (!feasible(lesson, slot.day, slot.period))
            continue;
          placeLesson(grid, lesson, slot.day, slot.period);
          usedSlots.add(slotKeyOf(cls, slot.day, slot.period));
          current.push({ lesson, day: slot.day, period: slot.period });
          dfs(index + 1);
          current.pop();
          usedSlots.delete(slotKeyOf(cls, slot.day, slot.period));
          eachCell(grid, (day, period) => {
            grid[day][period] = grid[day][period].filter((l) => l.id !== lesson.id);
          });
          if (bestAssignment.length === ordered.length)
            return;
        }
        dfs(index + 1);
      };
      dfs(0);
      stage2NodeCount += nodes;
      const placedIds = new Set(bestAssignment.map((a) => a.lesson.id));
      bestAssignment.forEach(({ lesson, day, period }) => placeLesson(grid, lesson, day, period));
      ordered.forEach((lesson) => {
        if (!placedIds.has(lesson.id))
          unassigned.push(lesson);
      });
      normalizeScheduleCoordinates(grid, [], p.id);
      schedules[p.id] = grid;
    }
    normalizeScheduleCoordinates(null, unassigned, config.patterns[0].id);
    unassigned.forEach((l) => normalizeLessonScope(l));
    const board = { schedules, unassigned };
    const violationCount = countBoardViolations(state, board);
    const teacherObj = {};
    (state.teachers || []).forEach((t) => teacherObj[t.id] = t);
    const firstGrid = schedules[config.patterns[0].id] || {};
    const scoreCard = evaluateSchedule(firstGrid, state, rules, pLevels, unassigned, teacherObj, DAYS, PERIODS);
    if (preserveManual) {
      if (unassigned.length > beforeUnassignedCount || violationCount > beforeViolationCount) {
        const originalSchedules = {};
        config.patterns.forEach((p) => {
          originalSchedules[p.id] = deepClone3(beforeBoard.schedules[p.id] || emptyGrid(state));
          normalizeScheduleCoordinates(originalSchedules[p.id], [], p.id);
        });
        const originalUnassigned = deepClone3(beforeBoard.unassigned);
        normalizeScheduleCoordinates(null, originalUnassigned, config.patterns[0].id);
        return {
          schedule: originalSchedules,
          unassigned: originalUnassigned,
          isComplete: originalUnassigned.length === 0,
          reportDetails: {},
          fatalError: false,
          scoreCard,
          partialStage: 2,
          partialStatus: "unchanged",
          beforeUnassignedCount,
          beforeViolationCount,
          movedLessonCount: 0,
          placedFromTrayCount: 0,
          movedManualCount: 0,
          movedManualIds: [],
          violationCount: beforeViolationCount,
          pinnedCount: pinnedKeptCount,
          pinnedKeptCount,
          pinnedDroppedCount,
          stage1LoopCount: stage1.loopCount ?? 0,
          stage1DestroyCount: stage1.destroyCount ?? 0,
          stage2NodeCount
        };
      }
      const movedLessonCount = boardMovedCount(beforeBoard, board);
      return {
        schedule: schedules,
        unassigned,
        isComplete: unassigned.length === 0,
        reportDetails: {},
        fatalError: false,
        scoreCard,
        partialStage: 2,
        partialStatus: movedLessonCount === 0 ? "unchanged" : "adjusted",
        beforeUnassignedCount,
        beforeViolationCount,
        movedLessonCount,
        placedFromTrayCount: 0,
        movedManualCount: 0,
        movedManualIds: [],
        violationCount,
        pinnedCount: pinnedKeptCount,
        pinnedKeptCount,
        pinnedDroppedCount,
        stage1LoopCount: stage1.loopCount ?? 0,
        stage1DestroyCount: stage1.destroyCount ?? 0,
        stage2NodeCount
      };
    }
    return {
      schedule: schedules,
      unassigned,
      isComplete: unassigned.length === 0,
      reportDetails: {},
      fatalError: false,
      scoreCard,
      pinnedKeptCount,
      pinnedDroppedCount,
      violationCount,
      stage1LoopCount: stage1.loopCount ?? 0,
      stage1DestroyCount: stage1.destroyCount ?? 0,
      stage2NodeCount
    };
  }
  function partialRegenerateCurrentPattern(state, currentSchedule, currentUnassigned, activePatternId, options = {}) {
    const config = normalizeWeekPatterns(state?.weekPatterns);
    const activeId = config.patterns.some((p) => p.id === activePatternId) ? activePatternId : config.patterns[0].id;
    const board = normalizePatternBoard(currentSchedule, currentUnassigned, config);
    const beforeUnassignedCount = board.unassigned.length;
    const beforeViolationCount = countBoardViolations(state, board);
    const reservationCoordsByClass = new Map;
    for (const p of config.patterns) {
      collectPlacedLessons(board.schedules[p.id] || {}).forEach(({ lesson, day, period }) => {
        if (lesson.scope !== "pattern")
          return;
        (lesson.targets || []).forEach((cls) => {
          if (!reservationCoordsByClass.has(cls))
            reservationCoordsByClass.set(cls, new Set);
          reservationCoordsByClass.get(cls).add(`${day}|${period}`);
        });
      });
    }
    const eligible = board.unassigned.filter((l) => l.scope === "pattern" && l.patternId === activeId);
    const held = board.unassigned.filter((l) => !(l.scope === "pattern" && l.patternId === activeId));
    const result = partialRegenerate(state, board.schedules[activeId], eligible, {
      timeLimitMs: options.timeLimitMs,
      random: options.random,
      patternId: activeId,
      movablePredicate: (lesson) => lesson.scope === "pattern" && lesson.patternId === activeId,
      candidateSlotPredicate: (lesson, day, period) => {
        const cls = lesson.targets?.[0];
        const coords = cls ? reservationCoordsByClass.get(cls) : undefined;
        if (!coords || coords.size === 0)
          return true;
        return coords.has(`${day}|${period}`);
      }
    });
    const schedules = {};
    config.patterns.forEach((p) => {
      schedules[p.id] = p.id === activeId ? result.schedule : deepClone3(board.schedules[p.id] || emptyGrid(state));
      normalizeScheduleCoordinates(schedules[p.id], [], p.id);
    });
    const unassigned = [...held, ...result.unassigned || []];
    normalizeScheduleCoordinates(null, unassigned, activeId);
    unassigned.forEach((l) => normalizeLessonScope(l));
    const afterBoard = { schedules, unassigned };
    return {
      ...result,
      schedule: schedules,
      unassigned,
      isComplete: unassigned.length === 0,
      beforeUnassignedCount,
      beforeViolationCount,
      violationCount: countBoardViolations(state, afterBoard)
    };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/diagnostics.ts
  function countPlacedLessons(schedule) {
    const counts = new Map;
    if (schedule && typeof schedule === "object") {
      for (const d of Object.keys(schedule)) {
        const day = schedule[d];
        if (!day || typeof day !== "object")
          continue;
        for (const p of Object.keys(day)) {
          const cell = day[p];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (!lesson || lesson.id == null)
              continue;
            const id = String(lesson.id);
            const prev = counts.get(id);
            if (prev) {
              prev.count += 1;
            } else {
              counts.set(id, { count: 1, length: lesson.length || 1 });
            }
          }
        }
      }
    }
    let duplicates = 0;
    for (const { count, length } of counts.values()) {
      if (count > length)
        duplicates += count - length;
    }
    return { placed: counts.size, duplicates };
  }
  function countUnassignedDuplicates(unassigned) {
    if (!Array.isArray(unassigned))
      return 0;
    const ids = new Set;
    for (const lesson of unassigned) {
      if (lesson && lesson.id != null)
        ids.add(String(lesson.id));
    }
    return unassigned.length - ids.size;
  }
  function buildLessonSnapshot(schedule, unassigned) {
    const placements = {};
    if (schedule && typeof schedule === "object") {
      for (const d of Object.keys(schedule)) {
        const day = schedule[d];
        if (!day || typeof day !== "object")
          continue;
        for (const p of Object.keys(day)) {
          const cell = day[p];
          if (!Array.isArray(cell))
            continue;
          for (const lesson of cell) {
            if (!lesson || lesson.id == null)
              continue;
            const id = String(lesson.id);
            if (!(id in placements))
              placements[id] = { d, p: Number(p) };
          }
        }
      }
    }
    const unassignedIds = Array.isArray(unassigned) ? unassigned.filter((l) => l && l.id != null).map((l) => String(l.id)) : [];
    return { placements, unassignedIds, unassignedCount: unassignedIds.length };
  }
  function restoreLessonSnapshot(snapshot, allLessons, days, periods) {
    const schedule = {};
    for (const d of days) {
      schedule[d] = {};
      for (const p of periods)
        schedule[d][p] = [];
    }
    const byId = new Map;
    for (const lesson of allLessons || []) {
      if (lesson && lesson.id != null)
        byId.set(String(lesson.id), lesson);
    }
    const periodSet = new Set(periods);
    for (const id of Object.keys(snapshot.placements)) {
      const lesson = byId.get(id);
      if (!lesson)
        continue;
      const slot = snapshot.placements[id];
      if (!slot)
        continue;
      const { d, p } = slot;
      const length = lesson.length || 1;
      for (let i = 0;i < length; i++) {
        const targetP = p + i;
        if (schedule[d] && periodSet.has(targetP))
          schedule[d][targetP].push(lesson);
      }
    }
    const placedIds = new Set(Object.keys(snapshot.placements));
    const unassigned = (allLessons || []).filter((lesson) => lesson && lesson.id != null && !placedIds.has(String(lesson.id)));
    return { schedule, unassigned };
  }
  function checkCountInvariant(placed, unassigned, totalLessons) {
    return placed + unassigned === totalLessons;
  }
  function buildDiagnosticsEntry(args) {
    const { iteration, unassigned, schedule, destroyCount, targetId, minUnassigned, totalLessons } = args;
    const unassignedCount = Array.isArray(unassigned) ? unassigned.length : 0;
    const { placed, duplicates } = countPlacedLessons(schedule);
    const duplicatesUnassigned = countUnassignedDuplicates(unassigned);
    const entry = {
      iteration,
      unassigned: unassignedCount,
      placed,
      duplicatesUnassigned,
      duplicatesSchedule: duplicates,
      destroyCount,
      targetId,
      minUnassigned
    };
    const violations = [];
    if (!checkCountInvariant(placed, unassignedCount, totalLessons)) {
      violations.push({
        iteration,
        kind: "count-mismatch",
        detail: `placed(${placed})+unassigned(${unassignedCount})=${placed + unassignedCount} expected ${totalLessons}`
      });
    }
    if (duplicatesUnassigned > 0) {
      violations.push({
        iteration,
        kind: "duplicate-unassigned",
        detail: `unassigned has ${duplicatesUnassigned} duplicate entr${duplicatesUnassigned === 1 ? "y" : "ies"} (length ${unassignedCount}, unique ${unassignedCount - duplicatesUnassigned})`
      });
    }
    if (duplicates > 0) {
      violations.push({
        iteration,
        kind: "duplicate-schedule",
        detail: `schedule has ${duplicates} excess placement${duplicates === 1 ? "" : "s"} beyond each lesson's length`
      });
    }
    return { entry, violations };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/engine.ts
  function createOccupancyIndex(days, periods, roomObj) {
    const dayIndex = new Map;
    days.forEach((d, idx) => dayIndex.set(d, idx));
    const periodIndex = new Map;
    periods.forEach((p, idx) => periodIndex.set(p, idx));
    const numPeriods = periods.length;
    const numSlots = days.length * numPeriods;
    const slotIndex = (d, p) => {
      const di = dayIndex.get(d);
      const pi = periodIndex.get(p);
      return di === undefined || pi === undefined ? -1 : di * numPeriods + pi;
    };
    let teacherAtSlot = [];
    let classAtSlot = [];
    let roomUseAtSlot = [];
    let roomFixedUseAtSlot = [];
    let roomLessonsAtSlot = [];
    const classSubjectDayCount = new Map;
    const placements = new Map;
    const initSlots = () => {
      teacherAtSlot = Array.from({ length: numSlots }, () => new Map);
      classAtSlot = Array.from({ length: numSlots }, () => new Map);
      roomUseAtSlot = Array.from({ length: numSlots }, () => new Map);
      roomFixedUseAtSlot = Array.from({ length: numSlots }, () => new Map);
      roomLessonsAtSlot = Array.from({ length: numSlots }, () => new Map);
      classSubjectDayCount.clear();
      placements.clear();
    };
    initSlots();
    const addNested = (slotMap, key, id, lesson) => {
      let bucket = slotMap.get(key);
      if (!bucket) {
        bucket = new Map;
        slotMap.set(key, bucket);
      }
      bucket.set(id, lesson);
    };
    const removeNested = (slotMap, key, id) => {
      const bucket = slotMap.get(key);
      if (!bucket)
        return;
      bucket.delete(id);
      if (bucket.size === 0)
        slotMap.delete(key);
    };
    const unplaceLesson = (lesson, schedule) => {
      const id = String(lesson.id);
      const meta = placements.get(id);
      if (!meta)
        return;
      placements.delete(id);
      const { d, p, len, targets, teachers, rooms, isFixedOrLocked, subKey } = meta;
      for (let i = 0;i < len; i++) {
        const cp = p + i;
        if (schedule[d]?.[cp]) {
          schedule[d][cp] = schedule[d][cp].filter((l) => l.id !== lesson.id);
        }
        const sIdx = slotIndex(d, cp);
        if (sIdx < 0)
          continue;
        for (const tid of teachers)
          removeNested(teacherAtSlot[sIdx], tid, id);
        for (const cls of targets)
          removeNested(classAtSlot[sIdx], cls, id);
        for (const room of rooms) {
          if (!roomObj[room])
            continue;
          const nextUse = (roomUseAtSlot[sIdx].get(room) || 0) - 1;
          if (nextUse <= 0)
            roomUseAtSlot[sIdx].delete(room);
          else
            roomUseAtSlot[sIdx].set(room, nextUse);
          if (isFixedOrLocked) {
            const nextFixed = (roomFixedUseAtSlot[sIdx].get(room) || 0) - 1;
            if (nextFixed <= 0)
              roomFixedUseAtSlot[sIdx].delete(room);
            else
              roomFixedUseAtSlot[sIdx].set(room, nextFixed);
          }
          removeNested(roomLessonsAtSlot[sIdx], room, id);
        }
      }
      for (const cls of targets) {
        const key = `${cls}\x00${subKey}\x00${d}`;
        const next = (classSubjectDayCount.get(key) || 0) - len;
        if (next <= 0)
          classSubjectDayCount.delete(key);
        else
          classSubjectDayCount.set(key, next);
      }
    };
    const placeLesson = (lesson, d, p, schedule) => {
      const id = String(lesson.id);
      if (placements.has(id))
        unplaceLesson(lesson, schedule);
      const len = lesson.length || 1;
      const targets = [...new Set(lesson.targets || [])];
      const teachers = [...new Set(lesson.teacherIds || [])];
      const rooms = lessonRooms(lesson);
      const isFixedOrLocked = Boolean(lesson.isFixed || lesson.isLocked);
      const subKey = String(lesson.subjectId ?? lesson.subject ?? "");
      for (let i = 0;i < len; i++) {
        const cp = p + i;
        if (!schedule[d])
          schedule[d] = {};
        if (!schedule[d][cp])
          schedule[d][cp] = [];
        schedule[d][cp].push(lesson);
        const sIdx = slotIndex(d, cp);
        if (sIdx < 0)
          continue;
        for (const tid of teachers)
          addNested(teacherAtSlot[sIdx], tid, id, lesson);
        for (const cls of targets)
          addNested(classAtSlot[sIdx], cls, id, lesson);
        for (const room of rooms) {
          if (!roomObj[room])
            continue;
          roomUseAtSlot[sIdx].set(room, (roomUseAtSlot[sIdx].get(room) || 0) + 1);
          if (isFixedOrLocked) {
            roomFixedUseAtSlot[sIdx].set(room, (roomFixedUseAtSlot[sIdx].get(room) || 0) + 1);
          }
          addNested(roomLessonsAtSlot[sIdx], room, id, lesson);
        }
      }
      for (const cls of targets) {
        const key = `${cls}\x00${subKey}\x00${d}`;
        classSubjectDayCount.set(key, (classSubjectDayCount.get(key) || 0) + len);
      }
      placements.set(id, { d, p, len, targets, teachers, rooms, isFixedOrLocked, subKey });
    };
    return {
      placeLesson,
      unplaceLesson,
      clear: initSlots,
      hasTeacherAt: (d, p, tid) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 && (teacherAtSlot[sIdx].get(tid)?.size || 0) > 0;
      },
      hasClassAt: (d, p, cls) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 && (classAtSlot[sIdx].get(cls)?.size || 0) > 0;
      },
      getTeacherLessons: (d, p, tid) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 ? teacherAtSlot[sIdx].get(tid)?.values() ?? [] : [];
      },
      getClassLessons: (d, p, cls) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 ? classAtSlot[sIdx].get(cls)?.values() ?? [] : [];
      },
      getRoomUse: (d, p, room) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 ? roomUseAtSlot[sIdx].get(room) || 0 : 0;
      },
      getRoomFixedUse: (d, p, room) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 ? roomFixedUseAtSlot[sIdx].get(room) || 0 : 0;
      },
      getRoomLessons: (d, p, room) => {
        const sIdx = slotIndex(d, p);
        return sIdx >= 0 ? roomLessonsAtSlot[sIdx].get(room)?.values() ?? [] : [];
      },
      getClassSubjectDayCount: (cls, subKey, d) => classSubjectDayCount.get(`${cls}\x00${subKey}\x00${d}`) || 0
    };
  }
  function shuffleWithRng(items, rng) {
    for (let i = items.length - 1;i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }
  function comparePatternAttemptQuality(a, b) {
    if (a.unassigned !== b.unassigned)
      return a.unassigned - b.unassigned;
    return a.violations - b.violations;
  }
  function isPatternAttemptSolved(quality) {
    return quality.unassigned === 0 && quality.violations === 0;
  }
  function generateSchedule(state, currentSchedule, currentUnassigned, options = {}) {
    const startTime = Date.now();
    const TIME_LIMIT = options.timeLimitMs ?? 22000;
    const mode = options.mode || (currentSchedule && currentUnassigned ? "continue" : "full");
    const rng = options.random ?? Math.random;
    const weekConfig = normalizeWeekPatterns(state?.weekPatterns);
    if (mode === "partial") {
      if (weekConfig.mode === "multi") {
        if (options.partialScope === "current") {
          return partialRegenerateCurrentPattern(state, currentSchedule, currentUnassigned, options.activePatternId || weekConfig.patterns[0].id, { timeLimitMs: options.timeLimitMs, random: options.random });
        }
        return generatePatternSchedule(state, currentSchedule, currentUnassigned, {
          mode: "partial-all",
          timeLimitMs: options.timeLimitMs,
          random: options.random,
          activePatternId: options.activePatternId,
          maxLoops: options.maxLoops
        });
      }
      return partialRegenerate(state, currentSchedule, currentUnassigned, {
        timeLimitMs: options.timeLimitMs,
        random: options.random
      });
    }
    if (weekConfig.mode === "multi" && mode === "full") {
      const hasMaxLoops = typeof options.maxLoops === "number" && Number.isFinite(options.maxLoops);
      const totalMaxLoops = hasMaxLoops ? Math.max(0, Math.floor(options.maxLoops)) : Number.POSITIVE_INFINITY;
      const MAX_RETRIES = 10;
      let usedLoops = 0;
      let usedDestroys = 0;
      let usedNodes = 0;
      let best = null;
      let bestQuality = { unassigned: Number.POSITIVE_INFINITY, violations: Number.POSITIVE_INFINITY };
      for (let attempt = 0;attempt < MAX_RETRIES; attempt++) {
        const remaining = TIME_LIMIT - (Date.now() - startTime);
        if (attempt > 0 && !hasMaxLoops && remaining <= 0)
          break;
        if (attempt > 0 && hasMaxLoops && usedLoops >= totalMaxLoops)
          break;
        const attemptMaxLoops = hasMaxLoops ? Math.max(1, Math.floor((totalMaxLoops - usedLoops) / (MAX_RETRIES - attempt))) : undefined;
        const result = generatePatternSchedule(state, currentSchedule, currentUnassigned, {
          mode: "full",
          timeLimitMs: hasMaxLoops ? TIME_LIMIT : Math.max(remaining, 0),
          random: options.random,
          activePatternId: options.activePatternId,
          maxLoops: attemptMaxLoops
        });
        if (hasMaxLoops) {
          usedLoops += result.stage1LoopCount || 0;
          usedDestroys += result.stage1DestroyCount || 0;
          usedNodes += result.stage2NodeCount || 0;
        }
        const resultViolations = typeof result.violationCount === "number" ? result.violationCount : countBoardViolations(state, {
          schedules: result.schedule || {},
          unassigned: result.unassigned || []
        });
        const resultQuality = {
          unassigned: result.unassigned?.length || 0,
          violations: resultViolations
        };
        if (!best || comparePatternAttemptQuality(resultQuality, bestQuality) < 0) {
          best = result;
          bestQuality = resultQuality;
        }
        if (best.isComplete && isPatternAttemptSolved(bestQuality) || best.fatalError)
          break;
      }
      if (hasMaxLoops && best) {
        best.stage1LoopCountTotal = usedLoops;
        best.stage1DestroyCountTotal = usedDestroys;
        best.stage2NodeCountTotal = usedNodes;
      }
      return best;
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
    let lessons = [];
    let totalLessons = 0;
    let allLessonsForRestore = [];
    const occ = createOccupancyIndex(DAYS, PERIODS, roomObj);
    const placeLesson = (lesson, d, p) => occ.placeLesson(lesson, d, p, schedule);
    const unplaceLesson = (lesson) => occ.unplaceLesson(lesson, schedule);
    const basePlacements = [];
    let pinnedKeptCount = 0;
    let pinnedDroppedCount = 0;
    if (mode === "full" || !currentSchedule || !currentUnassigned) {
      lessons = [];
      const activeClasses = new Set(activeClassList(state));
      if (state.specialBlocks) {
        state.specialBlocks.forEach((b) => {
          lessons.push(...buildSpecialBlockLessons(state, b, { activeClasses }));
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
                if (b.subjectId === sub.id && resolveSpecialBlockTargets(state, b, activeClasses).includes(cls))
                  specialHrs += parseInt(b.hours) || 0;
              });
            }
            let remainingHrs = stdHrs - specialHrs;
            if (remainingHrs <= 0)
              return;
            const ovr = data.overrides?.[sub.id] || {}, rName = ovr.room || sub.gradeRooms?.[grade] || sub.defaultRoom || "通常教室";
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
              proc(effectiveTeacherId(ovr, data.homeroom, { schoolLevel: state.schoolLevel, subjectName: sub.name }), remainingHrs);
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
        let physicalOk = true, reason = "";
        if (fl.targets.some((cls) => fp > (state.periods[cls.split("-")[0] ?? ""]?.[fd] || 0))) {
          physicalOk = false;
          reason = "学年時限超過";
        } else if (state.globalBlocks && state.globalBlocks[`${fd}-${fp}`]) {
          physicalOk = false;
          reason = "全校不可枠";
        } else if (fl.teacherIds.some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${fd}-${fp}`, currentPatternId(state)))) {
          physicalOk = false;
          reason = "教員NG枠";
        } else if (lessonRooms(fl).some((room) => {
          if (!roomObj[room])
            return false;
          const cap = roomObj[room].capacity || 1;
          const need = lessonRooms(fl).filter((r) => r === room).length;
          return occ.getRoomUse(fd, fp, room) + need > cap;
        })) {
          const room = lessonRooms(fl).find((r) => roomObj[r]);
          physicalOk = false;
          reason = `教室(${room})定員`;
        }
        if (!physicalOk) {
          hasFatalError = true;
          reportDetails[fl.id] = { target: fl.targets.join(","), subject: fl.subject, causes: [{ type: "物理的衝突", detail: `「${fd}${fp}固定」が${reason}により配置不可能です。`, impact: 100 }] };
        } else {
          placeLesson(fl, fd, fp);
          basePlacements.push({ lesson: fl, d: fd, p: fp });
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
          } else if (pl.teacherIds.some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${pd}-${cp}`, currentPatternId(state)))) {
            physicalOk = false;
            reason = "教員NG枠";
          } else if (pl.targets.some((cls) => occ.hasClassAt(pd, cp, cls)) || pl.teacherIds.some((tid) => occ.hasTeacherAt(pd, cp, tid))) {
            physicalOk = false;
            reason = "固定枠・他のピン留めとの衝突";
          } else if (lessonRooms(pl).some((room) => {
            if (!roomObj[room])
              return false;
            const cap = roomObj[room].capacity || 1;
            const need = lessonRooms(pl).filter((r) => r === room).length;
            return occ.getRoomUse(pd, cp, room) + need > cap;
          })) {
            const room = lessonRooms(pl).find((r) => roomObj[r]);
            physicalOk = false;
            reason = `教室(${room})定員`;
          }
        }
        if (!physicalOk) {
          hasFatalError = true;
          reportDetails[pl.id] = { target: pl.targets.join(","), subject: pl.subject, causes: [{ type: "物理的衝突", detail: `「${pd}${pp}ピン留め」が${reason}により配置不可能です。ピン留めを解除するか、設定を見直してください。`, impact: 100 }] };
        } else {
          placeLesson(pl, pd, pp);
          basePlacements.push({ lesson: pl, d: pd, p: pp });
          pinnedKeptCount++;
        }
      }
      if (hasFatalError) {
        lessons.forEach((l) => delete l.pinSlot);
        normalizeScheduleCoordinates(schedule, lessons, patternId);
        return { schedule, unassigned: lessons, isComplete: false, reportDetails, fatalError: true, scoreCard: null, pinnedKeptCount, pinnedDroppedCount };
      }
    } else {
      DAYS.forEach((d) => {
        schedule[d] = {};
        PERIODS.forEach((p) => schedule[d][p] = []);
      });
      const clonedSchedule = JSON.parse(JSON.stringify(currentSchedule));
      let tempUnassigned = JSON.parse(JSON.stringify(currentUnassigned));
      const sortedPeriods = [...PERIODS].sort((a, b) => a - b);
      const keptIds = new Set;
      DAYS.forEach((d) => {
        sortedPeriods.forEach((p) => {
          if (clonedSchedule[d] && clonedSchedule[d][p]) {
            clonedSchedule[d][p].forEach((l) => {
              if (l.isLocked || l.isFixed) {
                if (!keptIds.has(l.id)) {
                  keptIds.add(l.id);
                  placeLesson(l, d, p);
                  basePlacements.push({ lesson: l, d, p });
                }
              } else {
                if (!freeLessons.some((fl) => fl.id === l.id))
                  freeLessons.push(l);
              }
            });
          }
        });
      });
      if (tempUnassigned) {
        tempUnassigned.forEach((l) => {
          if (!keptIds.has(l.id) && !freeLessons.some((fl) => fl.id === l.id))
            freeLessons.push(l);
        });
      }
    }
    if (mode === "full" || !currentSchedule || !currentUnassigned) {
      totalLessons = lessons.length;
      allLessonsForRestore = lessons;
    } else {
      const byId = new Map;
      DAYS.forEach((d) => PERIODS.forEach((p) => (schedule[d]?.[p] || []).forEach((l) => {
        if (!byId.has(l.id))
          byId.set(l.id, l);
      })));
      freeLessons.forEach((l) => {
        if (!byId.has(l.id))
          byId.set(l.id, l);
      });
      totalLessons = byId.size;
      allLessonsForRestore = [...byId.values()];
    }
    const searchBudgetMs = TIME_LIMIT >= 5000 ? TIME_LIMIT - 500 : TIME_LIMIT;
    const searchDeadline = startTime + searchBudgetMs;
    const MAX_ATTEMPTS = 7;
    const maxPeriod = Math.max(...PERIODS);
    const staticDifficulty = new Map;
    const staticPriority = new Map;
    const baseSlotsByLesson = new Map;
    const lessonsByClass = new Map;
    const lessonsByTeacher = new Map;
    const lessonsByRoom = new Map;
    const pushRelation = (map, key, lesson) => {
      let list = map.get(key);
      if (!list) {
        list = [];
        map.set(key, list);
      }
      list.push(lesson);
    };
    for (const lesson of freeLessons) {
      staticDifficulty.set(lesson.id, getLessonDifficulty(lesson, teacherObj, roomObj));
      staticPriority.set(lesson.id, lessonPlacementPriority(lesson));
      const len = lesson.length || 1;
      const validBase = [];
      for (const d of DAYS) {
        for (const p of PERIODS) {
          if (p + len - 1 > maxPeriod)
            continue;
          let ok = true;
          for (let i = 0;i < len; i++) {
            const cp = p + i;
            if (lesson.targets.some((cls) => cp > (state.periods[cls.split("-")[0] ?? ""]?.[d] || 0)) || state.globalBlocks && state.globalBlocks[`${d}-${cp}`] || lesson.teacherIds.some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${d}-${cp}`, patternId))) {
              ok = false;
              break;
            }
          }
          if (ok)
            validBase.push({ d, p });
        }
      }
      baseSlotsByLesson.set(lesson.id, validBase);
      for (const cls of new Set(lesson.targets || []))
        pushRelation(lessonsByClass, cls, lesson);
      for (const tid of new Set(lesson.teacherIds || []))
        pushRelation(lessonsByTeacher, tid, lesson);
      for (const room of new Set(lessonRooms(lesson))) {
        if (roomObj[room])
          pushRelation(lessonsByRoom, room, lesson);
      }
    }
    const hasMeetingGroups = normalizeMeetingGroups(state).some((g) => g.teacherIds.length >= 2);
    const hasSoftTeacherRules = (parseInt(rules.minDailyFreePeriods) || 0) > 0 || (parseInt(rules.maxConsecutiveTeacherPeriods) || 0) > 0 && pLevels.maxConsecutiveTeacherPeriods === "low";
    const canPlaceInInitial = (lesson, d, p) => {
      const len = lesson.length || 1;
      const lRooms = lessonRooms(lesson);
      for (let i = 0;i < len; i++) {
        const cp = p + i;
        if (lesson.targets.some((t) => occ.hasClassAt(d, cp, t)) || lesson.teacherIds.some((tid) => occ.hasTeacherAt(d, cp, tid))) {
          return false;
        }
        for (const room of lRooms) {
          if (!roomObj[room])
            continue;
          const cap = roomObj[room].capacity || 1;
          const need = lRooms.filter((r) => r === room).length;
          if (occ.getRoomUse(d, cp, room) + need > cap)
            return false;
        }
      }
      return checkStrictRules(lesson, d, p, schedule, state, rules, pLevels, PERIODS).valid;
    };
    const resetToBase = () => {
      DAYS.forEach((d) => {
        schedule[d] = {};
        PERIODS.forEach((p) => schedule[d][p] = []);
      });
      occ.clear();
      for (const bp of basePlacements)
        placeLesson(bp.lesson, bp.d, bp.p);
    };
    const swoWeight = {};
    let initialUnassigned = freeLessons.length;
    let minUnassigned = Number.POSITIVE_INFINITY;
    let bestSnapshot = null;
    let loopCount = 0;
    let destroyCount = 0;
    const cooldownUntil = {};
    let prevTargetId = null;
    let consecutiveSameTarget = 0;
    let maxConsecutiveSameTarget = 0;
    let maxConsecutiveSameTargetId = null;
    let lastTargetId = null;
    const diagnosticEntries = [];
    const diagnosticViolations = [];
    const recordDiagnosticsEntry = (targetId) => {
      const { entry, violations } = buildDiagnosticsEntry({
        iteration: loopCount,
        unassigned,
        schedule,
        destroyCount,
        targetId,
        minUnassigned,
        totalLessons
      });
      diagnosticEntries.push(entry);
      diagnosticViolations.push(...violations);
    };
    const hasMaxLoops = typeof options.maxLoops === "number" && Number.isFinite(options.maxLoops);
    const totalMaxLoops = hasMaxLoops ? Math.max(0, Math.floor(options.maxLoops)) : Number.POSITIVE_INFINITY;
    for (let attempt = 0;attempt < MAX_ATTEMPTS; attempt++) {
      const attemptStart = Date.now();
      const remainingMs = searchDeadline - attemptStart;
      if (attempt > 0 && !hasMaxLoops && remainingMs <= 0)
        break;
      if (attempt > 0 && hasMaxLoops && loopCount >= totalMaxLoops)
        break;
      const attemptBudgetMs = Math.max(1, Math.floor(remainingMs / (MAX_ATTEMPTS - attempt)));
      const attemptDeadline = Math.min(searchDeadline, attemptStart + attemptBudgetMs);
      const remainingLoops = hasMaxLoops ? totalMaxLoops - loopCount : Number.POSITIVE_INFINITY;
      const attemptMaxLoops = hasMaxLoops ? remainingLoops <= 0 ? 0 : Math.max(1, Math.floor(remainingLoops / (MAX_ATTEMPTS - attempt))) : Number.POSITIVE_INFINITY;
      const attemptLoopStart = loopCount;
      if (attempt > 0)
        resetToBase();
      unassigned = [];
      const remaining = new Set(freeLessons);
      const feasibleMap = new Map;
      for (const lesson of freeLessons) {
        const valid = (baseSlotsByLesson.get(lesson.id) || []).filter(({ d, p }) => canPlaceInInitial(lesson, d, p));
        if (valid.length === 0) {
          remaining.delete(lesson);
          unassigned.push(lesson);
        } else {
          feasibleMap.set(lesson.id, valid);
        }
      }
      while (remaining.size > 0) {
        if (!hasMaxLoops && Date.now() >= searchDeadline) {
          for (const rem of remaining)
            unassigned.push(rem);
          break;
        }
        let picked = null;
        let pickedForced = false;
        let pickedWeight = -1;
        let pickedCount = Number.POSITIVE_INFINITY;
        let pickedPrio = Number.POSITIVE_INFINITY;
        let pickedDiff = -1;
        for (const lesson of remaining) {
          const count = feasibleMap.get(lesson.id).length;
          const forced = count === 1;
          const weight = swoWeight[lesson.id] || 0;
          const prio = staticPriority.get(lesson.id) ?? 99;
          const diff = staticDifficulty.get(lesson.id) ?? 0;
          const better = !picked || (forced !== pickedForced ? forced : weight !== pickedWeight ? weight > pickedWeight : count !== pickedCount ? count < pickedCount : prio !== pickedPrio ? prio < pickedPrio : diff > pickedDiff);
          if (better) {
            picked = lesson;
            pickedForced = forced;
            pickedWeight = weight;
            pickedCount = count;
            pickedPrio = prio;
            pickedDiff = diff;
          }
        }
        const slots = feasibleMap.get(picked.id);
        remaining.delete(picked);
        feasibleMap.delete(picked.id);
        let chosen;
        if (hasMeetingGroups || hasSoftTeacherRules) {
          const shuffled = shuffleWithRng([...slots], rng);
          let bestPen = Number.POSITIVE_INFINITY;
          chosen = shuffled[0];
          for (const cand of shuffled) {
            let penalty = 0;
            if (hasMeetingGroups) {
              for (let i = 0;i < (picked.length || 1); i++) {
                penalty += meetingPenaltyForPlacement(state, schedule, picked, cand.d, cand.p + i, patternId);
              }
            }
            if (hasSoftTeacherRules) {
              penalty += calcRulePenalty(picked, cand.d, cand.p, schedule, state, rules, pLevels, PERIODS);
            }
            if (penalty < bestPen) {
              bestPen = penalty;
              chosen = cand;
            }
          }
        } else {
          chosen = slots[Math.floor(rng() * slots.length)];
        }
        placeLesson(picked, chosen.d, chosen.p);
        const affected = new Set;
        for (const cls of picked.targets) {
          for (const l of lessonsByClass.get(cls) || [])
            if (remaining.has(l))
              affected.add(l);
        }
        for (const tid of picked.teacherIds) {
          for (const l of lessonsByTeacher.get(tid) || [])
            if (remaining.has(l))
              affected.add(l);
        }
        for (const room of new Set(lessonRooms(picked))) {
          if (!roomObj[room])
            continue;
          for (const l of lessonsByRoom.get(room) || [])
            if (remaining.has(l))
              affected.add(l);
        }
        for (const l of affected) {
          const nextValid = (feasibleMap.get(l.id) || []).filter(({ d, p }) => canPlaceInInitial(l, d, p));
          if (nextValid.length === 0) {
            remaining.delete(l);
            feasibleMap.delete(l.id);
            unassigned.push(l);
          } else {
            feasibleMap.set(l.id, nextValid);
          }
        }
      }
      if (attempt === 0)
        initialUnassigned = unassigned.length;
      if (unassigned.length < minUnassigned) {
        minUnassigned = unassigned.length;
        bestSnapshot = buildLessonSnapshot(schedule, unassigned);
      }
      if (unassigned.length === 0)
        break;
      let attemptMinUnassigned = unassigned.length;
      let attemptBestUnassignedIds = unassigned.map((l) => String(l.id));
      let stuckCounter = 0;
      let prevUnassigned = unassigned.length;
      while (unassigned.length > 0 && (hasMaxLoops || Date.now() < attemptDeadline) && (!hasMaxLoops || loopCount - attemptLoopStart < attemptMaxLoops)) {
        loopCount++;
        const progress = hasMaxLoops ? (loopCount - attemptLoopStart) / attemptMaxLoops : (Date.now() - attemptStart) / attemptBudgetMs;
        if (unassigned.length < minUnassigned) {
          minUnassigned = unassigned.length;
          bestSnapshot = buildLessonSnapshot(schedule, unassigned);
        }
        if (unassigned.length < attemptMinUnassigned) {
          attemptMinUnassigned = unassigned.length;
          attemptBestUnassignedIds = unassigned.map((l) => String(l.id));
        }
        if (unassigned.length < prevUnassigned)
          stuckCounter = 0;
        else
          stuckCounter++;
        prevUnassigned = unassigned.length;
        if (minUnassigned > 0 && stuckCounter > 120 && progress < 0.85) {
          stuckCounter = 0;
          destroyCount++;
          let allPlaced = [];
          DAYS.forEach((d) => PERIODS.forEach((p) => {
            (schedule[d]?.[p] || []).forEach((l) => {
              if (!l.isFixed && !l.isLocked && !allPlaced.some((pl) => pl.id === l.id))
                allPlaced.push(l);
            });
          }));
          allPlaced.sort(() => rng() - 0.5);
          let destroySize = Math.floor(rng() * 6) + 5;
          for (let i = 0;i < Math.min(destroySize, allPlaced.length); i++) {
            unplaceLesson(allPlaced[i]);
            unassigned.push(allPlaced[i]);
          }
          continue;
        } else if (stuckCounter > 250) {
          break;
        }
        unassigned.sort((a, b) => lessonPlacementPriority(a) - lessonPlacementPriority(b) || getLessonDifficulty(b, teacherObj, roomObj) - getLessonDifficulty(a, teacherObj, roomObj));
        let targetIdx = unassigned.findIndex((l) => {
          const until = cooldownUntil[l.id];
          return until === undefined || loopCount >= until;
        });
        if (targetIdx < 0) {
          targetIdx = 0;
          let bestUntil = Infinity;
          unassigned.forEach((l, i) => {
            if (l.id === prevTargetId)
              return;
            const until = cooldownUntil[l.id] ?? 0;
            if (until < bestUntil) {
              bestUntil = until;
              targetIdx = i;
            }
          });
        }
        const target = unassigned.splice(targetIdx, 1)[0], len = target.length || 1;
        lastTargetId = target.id;
        if (prevTargetId === target.id)
          consecutiveSameTarget++;
        else
          consecutiveSameTarget = 1;
        prevTargetId = target.id;
        if (consecutiveSameTarget > maxConsecutiveSameTarget) {
          maxConsecutiveSameTarget = consecutiveSameTarget;
          maxConsecutiveSameTargetId = target.id;
        }
        let bestMoves = [];
        const searchGrid = [];
        DAYS.forEach((d) => PERIODS.forEach((p) => searchGrid.push({ d, p })));
        searchGrid.sort(() => rng() - 0.5);
        for (let { d, p } of searchGrid) {
          if (p + len - 1 > Math.max(...PERIODS))
            continue;
          let canPlaceBase = true, conflicts = [];
          const seenConflictIds = new Set;
          const targetRooms = lessonRooms(target);
          const uniqueTargetRooms = new Set(targetRooms);
          for (let i = 0;i < len; i++) {
            let currP = p + i;
            if (target.targets.some((cls) => currP > (state.periods[cls.split("-")[0] ?? ""]?.[d] || 0)) || state.globalBlocks[`${d}-${currP}`] || target.teacherIds.some((tid) => isNgAt(teacherObj[tid]?.ngTimes, `${d}-${currP}`, currentPatternId(state)))) {
              canPlaceBase = false;
              break;
            }
            const overflowRooms = new Set;
            for (const room of uniqueTargetRooms) {
              if (!roomObj[room])
                continue;
              const cap = roomObj[room].capacity || 1;
              const need = targetRooms.filter((r) => r === room).length;
              const used = occ.getRoomUse(d, currP, room);
              if (used + need <= cap)
                continue;
              const fixedUse = occ.getRoomFixedUse(d, currP, room);
              if (fixedUse + need > cap) {
                canPlaceBase = false;
                break;
              }
              overflowRooms.add(room);
            }
            if (!canPlaceBase)
              break;
            for (const tid of target.teacherIds) {
              for (const ex of occ.getTeacherLessons(d, currP, tid)) {
                if (ex.isFixed || ex.isLocked) {
                  canPlaceBase = false;
                  break;
                }
                if (!seenConflictIds.has(ex.id)) {
                  seenConflictIds.add(ex.id);
                  conflicts.push(ex);
                }
              }
              if (!canPlaceBase)
                break;
            }
            if (!canPlaceBase)
              break;
            for (const tgt of target.targets) {
              for (const ex of occ.getClassLessons(d, currP, tgt)) {
                if (ex.isFixed || ex.isLocked) {
                  canPlaceBase = false;
                  break;
                }
                if (!seenConflictIds.has(ex.id)) {
                  seenConflictIds.add(ex.id);
                  conflicts.push(ex);
                }
              }
              if (!canPlaceBase)
                break;
            }
            if (!canPlaceBase)
              break;
            for (const room of overflowRooms) {
              for (const ex of occ.getRoomLessons(d, currP, room)) {
                if (!ex.isFixed && !ex.isLocked && !seenConflictIds.has(ex.id)) {
                  seenConflictIds.add(ex.id);
                  conflicts.push(ex);
                }
              }
            }
            if (!canPlaceBase)
              break;
          }
          if (canPlaceBase) {
            let evalSchedule = schedule;
            if (conflicts.length > 0) {
              const evalDay = { ...schedule[d] || {} };
              for (let i = 0;i < len; i++) {
                const cp = p + i;
                evalDay[cp] = (schedule[d]?.[cp] || []).filter((l) => !seenConflictIds.has(l.id));
              }
              evalSchedule = { ...schedule, [d]: evalDay };
            }
            const strictRes = checkStrictRules(target, d, p, evalSchedule, state, rules, pLevels, PERIODS);
            if (!strictRes.valid)
              canPlaceBase = false;
            if (canPlaceBase && sameDayPlacementWouldViolate(state, target, d, p, evalSchedule, PERIODS))
              canPlaceBase = false;
          }
          if (!canPlaceBase || conflicts.length > (progress < 0.8 ? 3 : 2))
            continue;
          let penalty = 0;
          for (let i = 0;i < len; i++)
            penalty += calcRulePenalty(target, d, p + i, schedule, state, rules, pLevels, PERIODS);
          for (let i = 0;i < len; i++)
            penalty += meetingPenaltyForPlacement(state, schedule, target, d, p + i, patternId);
          bestMoves.push({ d, p, conflicts, score: conflicts.length * 20000 + penalty + rng() * 50 });
        }
        if (bestMoves.length === 0) {
          cooldownUntil[target.id] = loopCount + 5;
          unassigned.push(target);
          if (loopCount % 100 === 0)
            recordDiagnosticsEntry(target.id);
          continue;
        }
        bestMoves.sort((a, b) => a.score - b.score);
        let chosen = bestMoves[0];
        let toRemove = [...chosen.conflicts];
        toRemove.forEach((c) => {
          unplaceLesson(c);
          unassigned.push(c);
        });
        placeLesson(target, chosen.d, chosen.p);
        if (loopCount % 100 === 0)
          recordDiagnosticsEntry(target.id);
      }
      if (unassigned.length === 0) {
        minUnassigned = 0;
        bestSnapshot = buildLessonSnapshot(schedule, unassigned);
        break;
      }
      for (const id of attemptBestUnassignedIds) {
        swoWeight[id] = (swoWeight[id] || 0) + 100;
      }
    }
    recordDiagnosticsEntry(lastTargetId);
    if (bestSnapshot && unassigned.length > minUnassigned) {
      const restored = restoreLessonSnapshot(bestSnapshot, allLessonsForRestore, DAYS, PERIODS);
      schedule = restored.schedule;
      unassigned = restored.unassigned;
      if (unassigned.length !== minUnassigned) {
        diagnosticViolations.push({
          iteration: loopCount,
          kind: "count-mismatch",
          detail: `復元後の未配置数 ${unassigned.length} が最良値 ${minUnassigned} と一致しません。`
        });
      }
    }
    const scoreCard = evaluateSchedule(schedule, state, rules, pLevels, unassigned, teacherObj, DAYS, PERIODS);
    const diagnostics = {
      entries: diagnosticEntries,
      violations: diagnosticViolations,
      summary: {
        totalLessons,
        initialUnassigned,
        finalUnassigned: unassigned.length,
        destroyCount,
        maxConsecutiveTarget: maxConsecutiveSameTarget,
        maxConsecutiveTargetId: maxConsecutiveSameTargetId,
        loopCount
      }
    };
    DAYS.forEach((d) => PERIODS.forEach((p) => (schedule[d]?.[p] || []).forEach((l) => delete l.pinSlot)));
    unassigned.forEach((l) => delete l.pinSlot);
    normalizeScheduleCoordinates(schedule, unassigned, patternId);
    return { schedule, unassigned, isComplete: unassigned.length === 0, reportDetails, fatalError: hasFatalError, scoreCard, pinnedKeptCount, pinnedDroppedCount, diagnostics };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/io.ts
  function specialMark(l) {
    if (l.intentTag === "whole-grade")
      return `
学年一斉`;
    if (l.intentTag === "expansion")
      return `
少人数展開`;
    return "";
  }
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
    let headerRow = [formatFiscalYear(data?.fiscalYear) || "教科 \\ クラス", ...classes, "合計"];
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
  function createMatrixSheet(sheetName, schedule, data, type, options) {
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
    let headerRow1 = [formatFiscalYear(data?.fiscalYear) || "軸 \\ 曜日"];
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
    let patternMarks = [];
    rows.forEach((item) => {
      let rowData = [item.name];
      let rowColors = ["#ffffff"];
      let rowMarks = [false];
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
              targetLessons = schedule[d][p].filter((l) => lessonRooms(l).includes(item.id));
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
${subT}` + specialMark(l);
                cellColor = getSubjectColor(l.subject, data);
              }
            }
          }
          rowData.push(cellText);
          rowColors.push(cellColor);
          rowMarks.push(!!options?.markPatternCells && !!schedule[d] && !!schedule[d][p] && schedule[d][p].some((l) => l.scope === "pattern" && (type === "class" ? l.targets && l.targets.includes(item.id) : type === "teacher" ? l.teacherIds && l.teacherIds.includes(item.id) : lessonRooms(l).includes(item.id))));
        });
      });
      gridValues.push(rowData);
      backgrounds.push(rowColors);
      patternMarks.push(rowMarks);
    });
    if (gridValues.length > 0) {
      setRangeValues(sheet, 3, 1, gridValues);
      setBackgrounds(sheet, 3, 1, backgrounds);
      patternMarks.forEach((row, ri) => {
        row.forEach((marked, ci) => {
          if (marked)
            cell(sheet, 3 + ri, 1 + ci).patternMark = true;
        });
      });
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
  function createIndividualSheet(sheetName, schedule, data, type, options) {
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
      const fiscalLabel = formatFiscalYear(data?.fiscalYear);
      let title = type === "class" ? `${item} 時間割` : `${item.name} 先生 時間割`;
      if (fiscalLabel)
        title = `${fiscalLabel} ${title}`;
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
        let rowMarks = [false];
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
                  cellText = (type === "class" ? `${l.subject}
(${l.teacherName || ""})` : `${l.subject}
(${l.targets ? l.targets.join(",") : ""})`) + specialMark(l);
                  cellColor = getSubjectColor(l.subject, data);
                }
              }
            }
            rowData.push(cellText);
            rowColors.push(cellColor);
            rowMarks.push(!!options?.markPatternCells && !!schedule[d] && !!schedule[d][p] && schedule[d][p].some((l) => l.scope === "pattern" && (l.targets && l.targets.includes(targetId) || type === "teacher" && l.teacherIds && l.teacherIds.includes(targetId))));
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
        rowMarks.forEach((marked, ci) => {
          if (marked)
            cell(sheet, currentRow, 1 + ci).patternMark = true;
        });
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
  function appendPrintNotice(sheet, legend) {
    const row = sheet.maxRow + 2;
    const notice = cell(sheet, row, 1);
    notice.v = PRINT_EXCEL_NOTICE;
    Object.assign(notice, { fontSize: 8, fontColor: "#64748b", align: "left", valign: "middle" });
    if (sheet.maxCol > 1) {
      sheet.merges.push({ row, col: 1, numRows: 1, numCols: sheet.maxCol });
    }
    if (legend) {
      const legendCell = cell(sheet, row + 1, 1);
      legendCell.v = legend;
      Object.assign(legendCell, { fontSize: 8, fontColor: "#64748b", align: "left", valign: "middle" });
      if (sheet.maxCol > 1) {
        sheet.merges.push({ row: row + 1, col: 1, numRows: 1, numCols: sheet.maxCol });
      }
    }
  }
  var PATTERN_CELL_LEGEND = "網掛け＋太枠のセルは、この週だけの差分コマです";
  function patternSheetName(base, patternName, used) {
    const cleaned = String(patternName || "").replace(/[\\\/?*\[\]:]/g, "・").trim() || "週";
    const prefix = `${base}_`;
    const room = Math.max(1, 31 - prefix.length);
    let name = prefix + cleaned.slice(0, room);
    let n = 2;
    while (used.has(name)) {
      const suffix = `(${n})`;
      name = prefix + cleaned.slice(0, Math.max(1, room - suffix.length)) + suffix;
      n++;
    }
    used.add(name);
    return name;
  }
  function scheduleForExportPattern(schedule, data, patternId, patternIds) {
    if (!schedule || typeof schedule !== "object" || Array.isArray(schedule))
      return {};
    const keys = Object.keys(schedule);
    const dayKeys = ["月", "火", "水", "木", "金", "土", "日"];
    const isPatternMap = !keys.some((k) => dayKeys.includes(k)) && keys.some((k) => patternIds.includes(k));
    if (isPatternMap) {
      const grid = schedule[patternId];
      return grid && typeof grid === "object" && !Array.isArray(grid) ? grid : {};
    }
    const activeId = typeof data?.activePatternId === "string" && patternIds.includes(data.activePatternId) ? data.activePatternId : patternIds[0];
    return patternId === activeId ? schedule : {};
  }
  function buildExportSheets(schedule, data, options) {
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
    const config = normalizeWeekPatterns(data ? data.weekPatterns : null);
    const sheets = [];
    if (config.mode === "multi") {
      const patternIds = config.patterns.map((p) => p.id);
      const usedNames = new Set;
      for (const pattern of config.patterns) {
        const grid = scheduleForExportPattern(schedule, data, pattern.id, patternIds);
        const mark = { markPatternCells: true };
        if (reqMatrixClass)
          sheets.push(createMatrixSheet(patternSheetName("クラス別", pattern.name, usedNames), grid, data, "class", mark));
        if (reqMatrixTeacher)
          sheets.push(createMatrixSheet(patternSheetName("教員別", pattern.name, usedNames), grid, data, "teacher", mark));
        if (reqMatrixRoom)
          sheets.push(createMatrixSheet(patternSheetName("特別教室別", pattern.name, usedNames), grid, data, "room", mark));
        if (reqIndivClass)
          sheets.push(createIndividualSheet(patternSheetName("各クラス", pattern.name, usedNames), grid, data, "class", mark));
        if (reqIndivTeacher)
          sheets.push(createIndividualSheet(patternSheetName("各教員", pattern.name, usedNames), grid, data, "teacher", mark));
        if (reqSubjectHours)
          sheets.push(createSubjectHoursSheet(patternSheetName("教科時数一覧", pattern.name, usedNames), grid, data));
      }
      sheets.forEach((sheet) => appendPrintNotice(sheet, PATTERN_CELL_LEGEND));
      return sheets;
    }
    schedule = unwrapSchedule(schedule, currentPatternId(data));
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
    sheets.forEach((sheet) => appendPrintNotice(sheet));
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
        lessons.push(...buildSpecialBlockLessons(state, b, { activeClasses }));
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
              if (b.subjectId === sub.id && resolveSpecialBlockTargets(state, b, activeClasses).includes(cls))
                specialHrs += parseInt(b.hours) || 0;
            });
          }
          let remainingHrs = stdHrs - specialHrs;
          if (remainingHrs <= 0)
            return;
          const ovr = data.overrides?.[sub.id] || {}, rName = ovr.room || sub.gradeRooms?.[grade] || sub.defaultRoom || "通常教室";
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
            proc(effectiveTeacherId(ovr, data.homeroom, { schoolLevel: state?.schoolLevel, subjectName: sub.name }), remainingHrs);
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

  // ../../ts-spaces/smart-timetable/server/src/engine/teacherCategory.ts
  var TEACHER_CATEGORIES = [
    { id: "homeroom", label: "学級担任" },
    { id: "senka", label: "専科" },
    { id: "lecturer", label: "講師" },
    { id: "alt", label: "ALT" },
    { id: "librarian", label: "司書" }
  ];
  function normalizeTeacherCategory(value) {
    return TEACHER_CATEGORIES.some((c) => c.id === value) ? value : null;
  }
  function effectiveTeacherCategory(teacher, classAssignments) {
    const saved = normalizeTeacherCategory(teacher?.category);
    if (saved)
      return saved;
    if (teacher?.homeroom)
      return "homeroom";
    if (teacher?.id && classAssignments && typeof classAssignments === "object") {
      const isHomeroom = Object.values(classAssignments).some((c) => c && c.homeroom === teacher.id);
      if (isHomeroom)
        return "homeroom";
    }
    return "senka";
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/hokyoLink.ts
  var HOKYO_LINK_FORMAT = "smart-timetable-hokyo-link";
  var HOKYO_LINK_VERSION = 2;
  var DAYS = ["月", "火", "水", "木", "金"];
  function isPlainObject8(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function scheduleForPattern(state, patternId, patternIds) {
    if (isPlainObject8(state.patternSchedules) && isPlainObject8(state.patternSchedules[patternId])) {
      return state.patternSchedules[patternId];
    }
    const generated = state.generatedSchedule;
    if (!isPlainObject8(generated))
      return null;
    const keys = Object.keys(generated);
    const isPatternMap = !keys.some((k) => DAYS.includes(k)) && keys.some((k) => patternIds.includes(k));
    if (isPatternMap) {
      return isPlainObject8(generated[patternId]) ? generated[patternId] : null;
    }
    const activeId = typeof state.activePatternId === "string" && patternIds.includes(state.activePatternId) ? state.activePatternId : patternIds[0];
    return patternId === activeId ? generated : null;
  }
  function dynamicPeriods(state) {
    let m = 6;
    if (state.periods) {
      Object.values(state.periods).forEach((dObj) => {
        if (isPlainObject8(dObj)) {
          Object.values(dObj).forEach((v) => {
            if (parseInt(v) > m)
              m = parseInt(v);
          });
        }
      });
    }
    return Array.from({ length: m }, (_, i) => i + 1);
  }
  function buildPatternGrids(state, schedule, classes, teacherNameById) {
    const baseTimetable = {};
    const timetableDetails = {};
    classes.forEach((cls) => {
      baseTimetable[cls] = {};
      timetableDetails[cls] = {};
    });
    DAYS.forEach((d) => {
      dynamicPeriods(state).forEach((p) => {
        const pKey = `p${p}`;
        (schedule[d]?.[p] || []).forEach((l) => {
          (l.targets || []).forEach((cls) => {
            if (!baseTimetable[cls]) {
              baseTimetable[cls] = {};
              timetableDetails[cls] = {};
            }
            if (!baseTimetable[cls][d]) {
              baseTimetable[cls][d] = {};
              timetableDetails[cls][d] = {};
            }
            if (baseTimetable[cls][d][pKey])
              return;
            baseTimetable[cls][d][pKey] = l.subject || "";
            const names = (l.teacherIds || []).map((id) => teacherNameById[id]).filter(Boolean);
            const detail = {
              subject: l.subject || "",
              teachers: names.length ? names : l.teacherName ? l.teacherName.split(",").filter(Boolean) : [],
              room: l.room || "通常教室",
              scope: l.scope === "pattern" ? "pattern" : "common"
            };
            if (l.intentTag === "expansion" || Array.isArray(l.groups)) {
              detail.intentTag = "expansion";
              detail.rooms = lessonRooms(l);
              detail.groups = (Array.isArray(l.groups) ? l.groups : []).map((g) => ({
                teacher: teacherNameById[g.teacherId] || g.teacherName || "",
                room: g.room || "通常教室",
                ...g.label ? { label: g.label } : {}
              }));
            }
            timetableDetails[cls][d][pKey] = detail;
          });
        });
      });
    });
    classes.forEach((cls) => {
      const grade = cls.split("-")[0] ?? "";
      DAYS.forEach((d) => {
        if (!baseTimetable[cls][d]) {
          baseTimetable[cls][d] = {};
          timetableDetails[cls][d] = {};
        }
        const maxP = parseInt(state.periods?.[grade]?.[d]) || 0;
        for (let p = 1;p <= maxP; p++) {
          const pKey = `p${p}`;
          if (!(pKey in baseTimetable[cls][d]))
            baseTimetable[cls][d][pKey] = "";
          if (!(pKey in timetableDetails[cls][d]))
            timetableDetails[cls][d][pKey] = null;
        }
      });
    });
    return { baseTimetable, timetableDetails };
  }
  function buildHokyoLinkDataFromState(state, options) {
    const teacherNameById = {};
    (state.teachers || []).forEach((t) => {
      teacherNameById[t.id] = t.name;
    });
    const classes = activeClassList(state);
    const homeroomByTeacherId = {};
    classes.forEach((cls) => {
      const tid = state.classAssignments?.[cls]?.homeroom;
      if (tid)
        homeroomByTeacherId[tid] = cls;
    });
    const subjectAssignments = [];
    classes.forEach((cls) => {
      const grade = cls.split("-")[0] ?? "";
      const cData = state.classAssignments?.[cls] || { homeroom: "", overrides: {} };
      (state.subjects || []).forEach((sub) => {
        const stdHours = parseInt(sub.stdHours?.[grade]) || 0;
        if (stdHours === 0)
          return;
        const teachers = [];
        let specialHours = 0;
        const specialBlockInfos = [];
        (state.specialBlocks || []).forEach((b) => {
          if (b.subjectId !== sub.id || !resolveSpecialBlockTargets(state, b, classes).includes(cls))
            return;
          const h = parseInt(b.hours) || 0;
          specialHours += h;
          if (isWholeGradeBlock(b)) {
            specialBlockInfos.push({
              type: "whole-grade",
              intentTag: "whole-grade",
              grade: parseInt(b.grade) || null,
              teacherMode: isClassTeacherMode(b) ? "class" : "grade"
            });
          }
          if (isExpansionBlock(b)) {
            specialBlockInfos.push({
              type: "expansion",
              intentTag: "expansion",
              grade: parseInt(b.grade) || parseInt(grade) || null,
              targets: resolveSpecialBlockTargets(state, b, classes),
              groups: normalizeExpansionGroups(b).map((g) => ({
                teacher: teacherNameById[g.teacherId] || "",
                room: g.room || "通常教室",
                ...g.label ? { label: g.label } : {}
              }))
            });
          }
          if (isClassTeacherMode(b)) {
            const name = teacherNameById[resolveClassTeacherId(state, b, cls)];
            if (name)
              teachers.push({ name, hours: h, via: "special" });
          } else if (isExpansionBlock(b)) {
            normalizeExpansionGroups(b).forEach((g) => {
              const name = teacherNameById[g.teacherId];
              if (name)
                teachers.push({ name, hours: h, via: "special" });
            });
          } else {
            (b.teachers || []).forEach((bt) => {
              const name = teacherNameById[bt.id];
              if (name)
                teachers.push({ name, hours: parseInt(bt.hours) || h, via: "special" });
            });
          }
        });
        const remaining = stdHours - specialHours;
        if (remaining > 0) {
          const ovr = cData.overrides?.[sub.id] || {};
          if (ovr.allocations?.length > 0) {
            ovr.allocations.forEach((a) => {
              const name = teacherNameById[a.teacherId];
              if (name)
                teachers.push({ name, hours: parseInt(a.hours) || 0, via: "allocation" });
            });
          } else {
            const tid = effectiveTeacherId(ovr, cData.homeroom, { schoolLevel: state?.schoolLevel, subjectName: sub.name });
            const name = tid ? teacherNameById[tid] : "";
            if (name)
              teachers.push({ name, hours: remaining, via: ovr.teacherId ? "override" : "homeroom" });
          }
        }
        const room = cData.overrides?.[sub.id]?.room || sub.gradeRooms?.[grade] || sub.defaultRoom || "通常教室";
        const assignment = {
          className: cls,
          grade: parseInt(grade),
          subject: sub.name,
          subjectId: sub.id,
          stdHours,
          room,
          teachers
        };
        if (specialBlockInfos.length > 0)
          assignment.specialBlocks = specialBlockInfos;
        subjectAssignments.push(assignment);
      });
    });
    const teachers = (state.teachers || []).map((t) => {
      const homeroom = homeroomByTeacherId[t.id] || t.homeroom || "";
      const assignments = [];
      subjectAssignments.forEach((sa) => {
        sa.teachers.forEach((x) => {
          if (x.name === t.name)
            assignments.push({ className: sa.className, subject: sa.subject, hours: x.hours });
        });
      });
      const distinctSubjects = [...new Set(assignments.map((a) => a.subject))];
      return {
        name: t.name,
        role: effectiveTeacherCategory({ ...t, homeroom }, state.classAssignments) === "homeroom" ? "homeroom" : "senka",
        homeroom,
        group: homeroom ? `${homeroom}担任` : distinctSubjects.join("・"),
        maxHours: t.maxHours || null,
        assignments
      };
    });
    const config = normalizeWeekPatterns(state.weekPatterns);
    const patternIds = config.patterns.map((p) => p.id);
    const schedules = config.patterns.map((p) => scheduleForPattern(state, p.id, patternIds));
    const hasTimetable = schedules.some((s) => isPlainObject8(s));
    const missingPatternNames = config.patterns.filter((_, i) => !isPlainObject8(schedules[i])).map((p) => p.name);
    const patternTimetables = config.patterns.map((p, i) => {
      const grids = hasTimetable ? buildPatternGrids(state, isPlainObject8(schedules[i]) ? schedules[i] : {}, classes, teacherNameById) : { baseTimetable: {}, timetableDetails: {} };
      return {
        patternId: p.id,
        patternName: p.name,
        baseTimetable: grids.baseTimetable,
        timetableDetails: grids.timetableDetails
      };
    });
    const baseTimetable = patternTimetables[0]?.baseTimetable ?? {};
    const timetableDetails = patternTimetables[0]?.timetableDetails ?? {};
    const warnings = [];
    if (!(state.teachers || []).length)
      warnings.push("教員が登録されていません。");
    if (!hasTimetable) {
      warnings.push("時間割が未生成のため、基本時間割（baseTimetable / timetableDetails / patternTimetables）は空です。名簿・クラス・教科担当のみ連携します。");
    } else if (config.mode === "multi" && missingPatternNames.length > 0) {
      warnings.push(`「${missingPatternNames.join("」「")}」の時間割が未生成のため、そのパターンのグリッドは空です。`);
    }
    if ((state.unassigned || []).length > 0) {
      warnings.push(`未配置の授業が${state.unassigned.length}件あります。これらは基本時間割に含まれていません。`);
    }
    return {
      format: HOKYO_LINK_FORMAT,
      version: HOKYO_LINK_VERSION,
      exportedAt: options.exportedAt || new Date().toISOString(),
      source: { app: "時間割NAVI（旧Smart TimeTable）", appVersion: options.appVersion },
      fiscalYear: parseFiscalYear(state.fiscalYear),
      classes,
      grades: state.grades || {},
      teachers,
      subjects: (state.subjects || []).map((s) => ({
        name: s.name,
        stdHours: s.stdHours || {},
        defaultRoom: s.defaultRoom || "通常教室"
      })),
      rooms: (state.rooms || []).map((r) => ({ name: r.name, capacity: r.capacity || 1 })),
      subjectAssignments,
      weekPatterns: {
        mode: config.mode,
        patterns: config.patterns.map((p) => ({ id: p.id, name: p.name })),
        rotation: [...config.rotation],
        anchors: { ...config.anchors }
      },
      hasTimetable,
      unassignedCount: (state.unassigned || []).length,
      baseTimetable,
      timetableDetails,
      patternTimetables,
      warnings
    };
  }

  // ../../ts-spaces/smart-timetable/server/src/engine/driveSync.ts
  var driveSaveDelayMs = 5000;
  var DRIVE_ENVELOPE_MAX_BYTES = 8 * 1024 * 1024;
  function isPlainObject9(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function buildDriveEnvelope(data, deviceId, appVersion, now) {
    return {
      data,
      meta: {
        updatedAt: (now ?? new Date).toISOString(),
        deviceId,
        appVersion
      }
    };
  }
  function parseDriveEnvelope(raw) {
    try {
      if (!isPlainObject9(raw))
        return null;
      if (!isPlainObject9(raw.data))
        return null;
      if (!isPlainObject9(raw.meta))
        return null;
      const { updatedAt, deviceId, appVersion } = raw.meta;
      if (typeof updatedAt !== "string")
        return null;
      if (Number.isNaN(Date.parse(updatedAt)))
        return null;
      if (typeof deviceId !== "string")
        return null;
      if (typeof appVersion !== "string")
        return null;
      return {
        data: raw.data,
        meta: { updatedAt, deviceId, appVersion }
      };
    } catch {
      return null;
    }
  }
  function checkDriveConflict(serverUpdatedAt, baseUpdatedAt) {
    if (serverUpdatedAt === null)
      return false;
    if (baseUpdatedAt === null)
      return true;
    return serverUpdatedAt !== baseUpdatedAt;
  }
  function shouldDriveSave(args) {
    const delayMs = args.delayMs ?? driveSaveDelayMs;
    if (args.now - args.lastChangeAt < delayMs)
      return false;
    if (args.lastAttemptAt !== null && args.now - args.lastAttemptAt < delayMs) {
      return false;
    }
    return true;
  }
  function sanitizeDriveMemo(memo) {
    const cleaned = memo.replace(/[\\/:*?"<>|]/g, "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
    return cleaned === "" ? "引き継ぎ保存" : cleaned;
  }
  function buildSnapshotFileName(memo, now) {
    const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const dateText = `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}`;
    const timeText = `${pad(jst.getUTCHours())}${pad(jst.getUTCMinutes())}`;
    return `${dateText} ${timeText} ${sanitizeDriveMemo(memo)}.json`;
  }
  var SNAPSHOT_FILE_NAME_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})(\d{2}) (.+)\.json$/;
  function parseSnapshotFileName(fileName) {
    const m = SNAPSHOT_FILE_NAME_PATTERN.exec(fileName);
    if (!m)
      return null;
    const [, year, month, day, hour, minute, memo] = m;
    const mo = Number(month);
    const d = Number(day);
    const h = Number(hour);
    const mi = Number(minute);
    if (mo < 1 || mo > 12)
      return null;
    if (d < 1 || d > 31)
      return null;
    if (h > 23 || mi > 59)
      return null;
    return {
      dateText: `${year}-${month}-${day}`,
      timeText: `${hour}${minute}`,
      memo
    };
  }
  function isValidSnapshotFileName(fileName) {
    if (typeof fileName !== "string")
      return false;
    if (!/^\d{4}-\d{2}-\d{2} \d{4} .+\.json$/.test(fileName))
      return false;
    if (fileName.includes("/") || fileName.includes("\\"))
      return false;
    if (fileName.includes(".."))
      return false;
    return true;
  }
  function resolveStartupSource(args) {
    const { server, localExists, baseUpdatedAt } = args;
    if (server === null && !localExists)
      return "fresh";
    if (server !== null && !localExists)
      return "server";
    if (server === null && localExists)
      return "local";
    if (server !== null && server.meta.updatedAt === baseUpdatedAt) {
      return "local";
    }
    return "choice";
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
    patternKeys: 16,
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
  function isPlainObject10(v) {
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
      } else if (isPlainObject10(v)) {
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
      if (!isPlainObject10(item))
        return `${label}の中身の形式が不正です`;
    }
    return null;
  }
  function validateStateInput(state) {
    if (!isPlainObject10(state))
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
      if (!isPlainObject10(state.grades))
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
      if (!isPlainObject10(state.periods))
        return "時限数データの形式が不正です";
      const gradeKeys = Object.keys(state.periods);
      if (gradeKeys.length > INPUT_LIMITS.gradeKeys)
        return "学年の数が上限を超えています";
      for (const g of gradeKeys) {
        const byDay = state.periods[g];
        if (!isPlainObject10(byDay))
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
          if (!isPlainObject10(sub.stdHours))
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
        if (b.classTeachers !== undefined && b.classTeachers !== null) {
          if (!isPlainObject10(b.classTeachers))
            return "学年一斉のクラス別担当形式が不正です";
          if (Object.keys(b.classTeachers).length > INPUT_LIMITS.targets)
            return "学年一斉のクラス別担当数が上限を超えています";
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
      if (!isPlainObject10(state.classAssignments))
        return "クラス担当データの形式が不正です";
      const classKeys = Object.keys(state.classAssignments);
      if (classKeys.length > INPUT_LIMITS.classes)
        return "クラス数が上限を超えています";
      for (const cls of classKeys) {
        const data = state.classAssignments[cls];
        if (!isPlainObject10(data))
          return "クラス担当データの形式が不正です";
        if (data.overrides === undefined || data.overrides === null)
          continue;
        if (!isPlainObject10(data.overrides))
          return "クラス担当の詳細データ形式が不正です";
        for (const sid of Object.keys(data.overrides)) {
          const ovr = data.overrides[sid];
          if (!isPlainObject10(ovr))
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
      if (!isPlainObject10(state.globalBlocks))
        return "全校不可枠データの形式が不正です";
      if (Object.keys(state.globalBlocks).length > INPUT_LIMITS.globalBlocks) {
        return "全校不可枠の数が上限を超えています";
      }
    }
    if (state.advancedRules !== undefined && state.advancedRules !== null) {
      if (!isPlainObject10(state.advancedRules))
        return "配置ルールデータの形式が不正です";
    }
    return null;
  }
  function checkLesson(lesson) {
    if (!isPlainObject10(lesson))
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
  var SCHEDULE_DAY_KEYS = ["月", "火", "水", "木", "金", "土", "日"];
  function validateScheduleInput(schedule, label) {
    if (schedule === undefined || schedule === null)
      return null;
    if (!isPlainObject10(schedule))
      return `${label}の形式が不正です`;
    let err;
    if (err = checkStructure(schedule, label))
      return err;
    const keys = Object.keys(schedule);
    if (keys.length > 0 && !keys.some((k) => SCHEDULE_DAY_KEYS.includes(k))) {
      if (keys.length > INPUT_LIMITS.patternKeys) {
        return `${label}の週パターンの数が上限を超えています`;
      }
      for (const patternId of keys) {
        const grid = schedule[patternId];
        if (!isPlainObject10(grid))
          return `${label}の形式が不正です`;
        const gridErr = validateScheduleGrid(grid, label);
        if (gridErr)
          return gridErr;
      }
      return null;
    }
    return validateScheduleGrid(schedule, label);
  }
  function validateScheduleGrid(schedule, label) {
    let err;
    const dayKeys = Object.keys(schedule);
    if (dayKeys.length > INPUT_LIMITS.dayKeys)
      return `${label}の曜日の数が上限を超えています`;
    for (const d of dayKeys) {
      const byPeriod = schedule[d];
      if (!isPlainObject10(byPeriod))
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
      if (!isPlainObject10(input.options))
        return "出力オプションの形式が不正です";
      for (const group of ["pdf", "spreadsheet"]) {
        const v = input.options[group];
        if (v !== undefined && v !== null && !isPlainObject10(v)) {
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
  var DRIVE_LIMITS = {
    maxEnvelopeBytes: 8 * 1024 * 1024,
    maxDeviceIdLength: 64,
    maxAppVersionLength: 32,
    maxMemoLength: 100
  };
  var ISO_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
  function jsonByteLength(value) {
    const text = JSON.stringify(value) ?? "";
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(text).length;
    }
    return text.length;
  }
  function validateDriveEnvelope(envelope) {
    if (!isPlainObject10(envelope))
      return "自動保存データの形式が不正です";
    if (!isPlainObject10(envelope.data))
      return "自動保存データの中身の形式が不正です";
    if (!isPlainObject10(envelope.meta))
      return "自動保存データの更新情報の形式が不正です";
    const { updatedAt, deviceId, appVersion } = envelope.meta;
    if (typeof updatedAt !== "string" || !ISO_DATE_TIME_PATTERN.test(updatedAt)) {
      return "自動保存データの更新日時の形式が不正です";
    }
    if (Number.isNaN(Date.parse(updatedAt))) {
      return "自動保存データの更新日時が不正です";
    }
    if (typeof deviceId !== "string" || deviceId.length < 1 || deviceId.length > DRIVE_LIMITS.maxDeviceIdLength) {
      return `端末IDは1〜${DRIVE_LIMITS.maxDeviceIdLength}文字の文字列で指定してください`;
    }
    if (typeof appVersion !== "string" || appVersion.length < 1 || appVersion.length > DRIVE_LIMITS.maxAppVersionLength) {
      return `アプリの版数は1〜${DRIVE_LIMITS.maxAppVersionLength}文字の文字列で指定してください`;
    }
    if (jsonByteLength(envelope) > DRIVE_LIMITS.maxEnvelopeBytes) {
      return `自動保存データが大きすぎます（上限 ${Math.floor(DRIVE_LIMITS.maxEnvelopeBytes / (1024 * 1024))}MB）`;
    }
    return null;
  }
  function validateDriveSnapshotName(fileName) {
    if (typeof fileName !== "string" || fileName.length === 0) {
      return "引き継ぎ保存のファイル名がありません";
    }
    if (!/^\d{4}-\d{2}-\d{2} \d{4} .+\.json$/.test(fileName)) {
      return "引き継ぎ保存のファイル名の形式が不正です";
    }
    if (fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
      return "引き継ぎ保存のファイル名に使用できない文字があります";
    }
    return null;
  }
  function validateDriveMemo(memo) {
    if (typeof memo !== "string")
      return "メモの形式が不正です";
    if (memo.length > DRIVE_LIMITS.maxMemoLength) {
      return `メモは${DRIVE_LIMITS.maxMemoLength}文字以内で入力してください`;
    }
    return null;
  }

  // build/server-entry.ts
  globalThis.__TT = {
    generateSchedule,
    buildExportSheets,
    handleImportFromValues,
    INPUT_LIMITS,
    validateExportInput,
    validateGenerateInput,
    validateImportInput,
    buildHokyoLinkDataFromState,
    driveSync: {
      buildDriveEnvelope,
      parseDriveEnvelope,
      checkDriveConflict,
      shouldDriveSave,
      driveSaveDelayMs,
      buildSnapshotFileName,
      parseSnapshotFileName,
      isValidSnapshotFileName,
      resolveStartupSource,
      sanitizeDriveMemo
    },
    DRIVE_LIMITS,
    validateDriveEnvelope,
    validateDriveSnapshotName,
    validateDriveMemo
  };
})();

// scheduler.js — Pure JS Calendar, WBS Hierarchy, Dependency & CPM Critical Path Engine
// Zero DOM dependencies; works in browser (window.ProjectScheduler) and Node.js (module.exports).

(function (root) {
  'use strict';

  const MS_PER_DAY = 86400000;

  // ── Date <-> Integer Day Index (UTC-based, immune to DST/timezone) ──────
  function parseDateStr(str) {
    if (!str || typeof str !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
    if (!m) return null;
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10) - 1;
    const d = parseInt(m[3], 10);
    const utc = Date.UTC(y, mo, d);
    const dt = new Date(utc);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo || dt.getUTCDate() !== d) {
      return null;
    }
    return Math.floor(utc / MS_PER_DAY);
  }

  function formatDateIdx(dayIdx) {
    if (dayIdx === null || dayIdx === undefined || !Number.isFinite(dayIdx)) return '';
    const dt = new Date(dayIdx * MS_PER_DAY);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getTodayIdx() {
    const now = new Date();
    return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / MS_PER_DAY);
  }

  // Day of week: 0=Mon, 1=Tue, ..., 6=Sun
  function weekdayMon0(dayIdx) {
    // 1970-01-01 was Thursday (index 3 in Mon=0..Sun=6)
    return (((dayIdx + 3) % 7) + 7) % 7;
  }

  // ── Project Calendar ────────────────────────────────────────────────────
  function createCalendar(workWeekdays, exceptions) {
    let bits = typeof workWeekdays === 'string' && workWeekdays.length === 7
      ? workWeekdays
      : '1111100';
    // Safety fallback: if no weekday is enabled, default to Mon-Fri to prevent infinite loops
    if (!bits.includes('1')) {
      bits = '1111100';
    }

    const excMap = new Map();
    if (Array.isArray(exceptions)) {
      for (const exc of exceptions) {
        const s = parseDateStr(exc.start_date);
        const e = parseDateStr(exc.end_date || exc.start_date);
        if (s === null || e === null || e < s) continue;
        const type = exc.type === 'workday' ? 'workday' : 'holiday';
        // Guard against absurdly huge ranges (> 20 years)
        const span = Math.min(e - s, 7300);
        for (let d = s; d <= s + span; d++) {
          excMap.set(d, type);
        }
      }
    }

    function isWorkday(dayIdx) {
      const override = excMap.get(dayIdx);
      if (override === 'holiday') return false;
      if (override === 'workday') return true;
      return bits[weekdayMon0(dayIdx)] === '1';
    }

    function nextWorkday(dayIdx) {
      let d = dayIdx;
      for (let i = 0; i < 4000; i++) {
        if (isWorkday(d)) return d;
        d++;
      }
      return dayIdx;
    }

    function prevWorkday(dayIdx) {
      let d = dayIdx;
      for (let i = 0; i < 4000; i++) {
        if (isWorkday(d)) return d;
        d--;
      }
      return dayIdx;
    }

    // Move by `delta` working days (delta > 0 forward, delta < 0 backward)
    function addWorkdays(dayIdx, delta) {
      let d = dayIdx;
      if (delta === 0) return d;
      const step = delta > 0 ? 1 : -1;
      let remaining = Math.abs(delta);
      let guard = 0;
      while (remaining > 0 && guard < 20000) {
        d += step;
        guard++;
        if (isWorkday(d)) {
          remaining--;
        }
      }
      return d;
    }

    // Inclusive count of workdays in [startIdx, endIdx]
    function workdaysInclusive(startIdx, endIdx) {
      if (endIdx < startIdx) return 0;
      let count = 0;
      for (let d = startIdx; d <= endIdx; d++) {
        if (isWorkday(d)) count++;
      }
      return count;
    }

    // Signed workday difference from a to b:
    // if b == a -> 0; if b > a -> number of workdays in (a, b]; if b < a -> -number of workdays in [b, a)
    function workdaysDiff(a, b) {
      if (a === b) return 0;
      if (b > a) {
        let count = 0;
        for (let d = a + 1; d <= b; d++) {
          if (isWorkday(d)) count++;
        }
        return count;
      } else {
        let count = 0;
        for (let d = b; d < a; d++) {
          if (isWorkday(d)) count++;
        }
        return -count;
      }
    }

    return {
      isWorkday,
      nextWorkday,
      prevWorkday,
      addWorkdays,
      workdaysInclusive,
      workdaysDiff,
    };
  }

  // ── Predecessor String Parser & Formatter ───────────────────────────────
  // Supports: "3", "3, 5", "10FS+2", "7SS-1", "4FF+3d", "2SF"
  function parsePredecessorsString(str, rowNumToTaskId) {
    const trimmed = String(str || '').trim();
    if (!trimmed) return { ok: true, links: [] };

    const tokens = trimmed.split(/[,，;；]+/).map((s) => s.trim()).filter(Boolean);
    const links = [];
    const seen = new Set();

    for (const tok of tokens) {
      const m = /^(\d+)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d+)?\s*d?$/i.exec(tok);
      if (!m) {
        return { ok: false, error: 'syntax', token: tok };
      }
      const rowNum = parseInt(m[1], 10);
      const predId = rowNumToTaskId.get(rowNum);
      if (predId === undefined) {
        return { ok: false, error: 'unknown_id', token: tok, rowNum };
      }
      const type = (m[2] || 'FS').toUpperCase();
      const lag = m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0;
      const key = `${predId}:${type}:${lag}`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({ predecessor_id: predId, type, lag_days: lag });
      }
    }
    return { ok: true, links };
  }

  function formatPredecessorsString(taskId, taskLinks, taskIdToRowNum) {
    const incoming = (taskLinks || []).filter((lk) => lk.successor_id === taskId);
    if (incoming.length === 0) return '';
    return incoming
      .map((lk) => {
        const num = taskIdToRowNum.get(lk.predecessor_id);
        if (num === undefined) return null;
        const type = (lk.type || 'FS').toUpperCase();
        const lag = parseInt(lk.lag_days || 0, 10);
        if (type === 'FS' && lag === 0) return String(num);
        if (lag === 0) return `${num}${type}`;
        const sign = lag > 0 ? '+' : '';
        return `${num}${type}${sign}${lag}`;
      })
      .filter(Boolean)
      .join(', ');
  }

  // ── Hierarchy Builder ───────────────────────────────────────────────────
  function buildHierarchy(tasks) {
    const taskMap = new Map();
    const childrenMap = new Map();

    tasks.forEach((t) => {
      taskMap.set(t.id, t);
      childrenMap.set(t.id, []);
    });

    tasks.forEach((t) => {
      if (t.parent_id !== null && t.parent_id !== undefined && taskMap.has(t.parent_id)) {
        childrenMap.get(t.parent_id).push(t.id);
      }
    });

    const rowNumToTaskId = new Map();
    const taskIdToRowNum = new Map();
    const meta = new Map();

    // Compute WBS numbers in list order
    const siblingCounters = new Map(); // parentKey -> count

    tasks.forEach((t, idx) => {
      const rowNum = idx + 1;
      rowNumToTaskId.set(rowNum, t.id);
      taskIdToRowNum.set(t.id, rowNum);

      // Compute ancestors (guard against corrupted parent cycle)
      const ancestors = [];
      const visited = new Set([t.id]);
      let curParent = t.parent_id;
      while (curParent !== null && curParent !== undefined && taskMap.has(curParent) && !visited.has(curParent)) {
        visited.add(curParent);
        ancestors.push(curParent);
        curParent = taskMap.get(curParent).parent_id;
      }

      const level = ancestors.length + 1;
      const parentKey = ancestors.length > 0 ? ancestors[0] : '__ROOT__';
      const nextCount = (siblingCounters.get(parentKey) || 0) + 1;
      siblingCounters.set(parentKey, nextCount);

      const parentWbs = ancestors.length > 0 && meta.has(ancestors[0])
        ? meta.get(ancestors[0]).wbs
        : '';
      const wbs = parentWbs ? `${parentWbs}.${nextCount}` : String(nextCount);

      const childrenIds = childrenMap.get(t.id) || [];
      const isSummary = childrenIds.length > 0;
      const visible = !ancestors.some((aid) => !!taskMap.get(aid).collapsed);

      meta.set(t.id, {
        rowNum,
        wbs,
        level,
        isSummary,
        childrenIds,
        ancestorIds: ancestors,
        descendantIds: [],
        leafDescendantIds: [],
        visible,
      });
    });

    // Populate descendantIds & leafDescendantIds bottom-up
    function collectDescendants(id) {
      const m = meta.get(id);
      const desc = [];
      const leaves = [];
      for (const cid of m.childrenIds) {
        desc.push(cid);
        const cm = meta.get(cid);
        if (!cm.isSummary) {
          leaves.push(cid);
        } else {
          const sub = collectDescendants(cid);
          for (const d of sub.desc) desc.push(d);
          for (const l of sub.leaves) leaves.push(l);
        }
      }
      m.descendantIds = desc;
      m.leafDescendantIds = leaves;
      return { desc, leaves };
    }

    tasks.forEach((t) => {
      if (meta.get(t.id).level === 1 && meta.get(t.id).isSummary) {
        collectDescendants(t.id);
      }
    });

    return { taskMap, meta, rowNumToTaskId, taskIdToRowNum };
  }

  // ── Cycle & Ancestor Validation ─────────────────────────────────────────
  function validateLinks(tasks, taskLinks) {
    const { taskMap, meta } = buildHierarchy(tasks);

    // 1. Check self-link & ancestor/descendant dependency (Q10)
    for (const lk of taskLinks) {
      if (!taskMap.has(lk.predecessor_id) || !taskMap.has(lk.successor_id)) continue;
      if (lk.predecessor_id === lk.successor_id) {
        return { ok: false, reason: 'self_link', link: lk };
      }
      const predMeta = meta.get(lk.predecessor_id);
      const succMeta = meta.get(lk.successor_id);
      if (succMeta.ancestorIds.includes(lk.predecessor_id) || predMeta.ancestorIds.includes(lk.successor_id)) {
        return { ok: false, reason: 'ancestor_link', link: lk };
      }
    }

    // 2. Build expanded leaf-level dependency graph for cycle detection
    const adj = new Map();
    const leafIds = [];
    for (const t of tasks) {
      if (!meta.get(t.id).isSummary) {
        leafIds.push(t.id);
        adj.set(t.id, []);
      }
    }

    for (const lk of taskLinks) {
      if (!taskMap.has(lk.predecessor_id) || !taskMap.has(lk.successor_id)) continue;
      const pm = meta.get(lk.predecessor_id);
      const sm = meta.get(lk.successor_id);
      const sources = pm.isSummary ? pm.leafDescendantIds : [lk.predecessor_id];
      const targets = sm.isSummary ? sm.leafDescendantIds : [lk.successor_id];
      for (const u of sources) {
        for (const v of targets) {
          if (u === v) return { ok: false, reason: 'cycle', link: lk };
          adj.get(u).push(v);
        }
      }
    }

    // Kahn's topological sort to detect cycles
    const indeg = new Map();
    for (const id of leafIds) indeg.set(id, 0);
    for (const u of leafIds) {
      for (const v of adj.get(u)) {
        indeg.set(v, (indeg.get(v) || 0) + 1);
      }
    }
    const queue = [];
    for (const id of leafIds) {
      if (indeg.get(id) === 0) queue.push(id);
    }
    let visitedCount = 0;
    while (queue.length > 0) {
      const u = queue.shift();
      visitedCount++;
      for (const v of adj.get(u)) {
        const next = indeg.get(v) - 1;
        indeg.set(v, next);
        if (next === 0) queue.push(v);
      }
    }

    if (visitedCount < leafIds.length) {
      return { ok: false, reason: 'cycle' };
    }
    return { ok: true };
  }

  // ── Main Schedule + CPM Computation ─────────────────────────────────────
  function computeSchedule(projectData, todayIdxOverride) {
    const project = projectData.project || {};
    const tasks = projectData.tasks || [];
    const taskLinks = projectData.task_links || [];
    const exceptions = projectData.calendar_exceptions || [];

    const cal = createCalendar(project.work_weekdays, exceptions);
    const rawProjStart = parseDateStr(project.start_date) ?? getTodayIdx();
    const projStart = cal.nextWorkday(rawProjStart);
    const todayIdx = todayIdxOverride !== undefined ? todayIdxOverride : getTodayIdx();

    const { taskMap, meta, rowNumToTaskId, taskIdToRowNum } = buildHierarchy(tasks);

    // Collect leaf tasks and expand links to leaf-level edges
    const leafIds = [];
    const inEdges = new Map();  // v -> [{ u, type, lag }]
    const outEdges = new Map(); // u -> [{ v, type, lag }]
    for (const t of tasks) {
      if (!meta.get(t.id).isSummary) {
        leafIds.push(t.id);
        inEdges.set(t.id, []);
        outEdges.set(t.id, []);
      }
    }

    for (const lk of taskLinks) {
      if (!taskMap.has(lk.predecessor_id) || !taskMap.has(lk.successor_id)) continue;
      const pm = meta.get(lk.predecessor_id);
      const sm = meta.get(lk.successor_id);
      if (sm.ancestorIds.includes(lk.predecessor_id) || pm.ancestorIds.includes(lk.successor_id)) continue;

      const sources = pm.isSummary ? pm.leafDescendantIds : [lk.predecessor_id];
      const targets = sm.isSummary ? sm.leafDescendantIds : [lk.successor_id];
      const type = (lk.type || 'FS').toUpperCase();
      const lag = parseInt(lk.lag_days || 0, 10);

      for (const u of sources) {
        for (const v of targets) {
          if (u === v) continue;
          inEdges.get(v).push({ u, type, lag });
          outEdges.get(u).push({ v, type, lag });
        }
      }
    }

    // Topological sort of leaf tasks
    const indeg = new Map();
    for (const id of leafIds) indeg.set(id, inEdges.get(id).length);
    const queue = [];
    for (const id of leafIds) {
      if (indeg.get(id) === 0) queue.push(id);
    }
    const topo = [];
    while (queue.length > 0) {
      const u = queue.shift();
      topo.push(u);
      for (const edge of outEdges.get(u)) {
        const next = indeg.get(edge.v) - 1;
        indeg.set(edge.v, next);
        if (next === 0) queue.push(edge.v);
      }
    }
    // If any cycle somehow persisted in stored data, append remaining nodes gracefully
    const hasCycle = topo.length < leafIds.length;
    if (hasCycle) {
      const inTopo = new Set(topo);
      for (const id of leafIds) {
        if (!inTopo.has(id)) topo.push(id);
      }
    }

    // ── Forward Pass ──
    const ES = new Map();
    const EF_planned = new Map();
    const EF_eff = new Map();
    const DUR = new Map();

    for (const id of topo) {
      const t = taskMap.get(id);
      const dur = t.is_milestone ? 1 : Math.max(1, parseInt(t.duration, 10) || 1);
      DUR.set(id, dur);

      let es = projStart;

      // Manual start (SNET constraint)
      const msIdx = parseDateStr(t.manual_start);
      if (msIdx !== null) {
        const msWork = cal.nextWorkday(msIdx);
        if (msWork > es) es = msWork;
      }

      // Incoming dependency constraints
      for (const { u, type, lag } of inEdges.get(id)) {
        if (!ES.has(u)) continue;
        let cand = projStart;
        if (type === 'FS') {
          cand = cal.addWorkdays(EF_eff.get(u), 1 + lag);
        } else if (type === 'SS') {
          cand = cal.addWorkdays(ES.get(u), lag);
        } else if (type === 'FF') {
          const reqFinish = cal.addWorkdays(EF_eff.get(u), lag);
          cand = cal.addWorkdays(reqFinish, -(dur - 1));
        } else if (type === 'SF') {
          const reqFinish = cal.addWorkdays(ES.get(u), lag);
          cand = cal.addWorkdays(reqFinish, -(dur - 1));
        }
        cand = cal.nextWorkday(cand);
        if (cand > es) es = cand;
      }

      const efPlanned = cal.addWorkdays(es, dur - 1);
      const afIdx = parseDateStr(t.actual_finish);
      // Q6: if actual_finish is set, it drives successor scheduling
      const efEff = afIdx !== null ? afIdx : efPlanned;

      ES.set(id, es);
      EF_planned.set(id, efPlanned);
      EF_eff.set(id, efEff);
    }

    // Project Finish
    let projFinish = projStart;
    for (const id of leafIds) {
      const ef = EF_eff.get(id);
      if (ef > projFinish) projFinish = ef;
    }

    // ── Backward Pass (CPM) ──
    const LS = new Map();
    const LF = new Map();
    const totalFloat = new Map();
    const isCritical = new Map();

    for (let i = topo.length - 1; i >= 0; i--) {
      const u = topo[i];
      const durU = DUR.get(u);
      let lf = projFinish;

      for (const { v, type, lag } of outEdges.get(u)) {
        if (!LS.has(v)) continue;
        let candLF = projFinish;
        if (type === 'FS') {
          candLF = cal.prevWorkday(cal.addWorkdays(LS.get(v), -(1 + lag)));
        } else if (type === 'SS') {
          const candLS = cal.prevWorkday(cal.addWorkdays(LS.get(v), -lag));
          candLF = cal.addWorkdays(candLS, durU - 1);
        } else if (type === 'FF') {
          candLF = cal.prevWorkday(cal.addWorkdays(LF.get(v), -lag));
        } else if (type === 'SF') {
          const candLS = cal.prevWorkday(cal.addWorkdays(LF.get(v), -lag));
          candLF = cal.addWorkdays(candLS, durU - 1);
        }
        if (candLF < lf) lf = candLF;
      }

      const ls = cal.addWorkdays(lf, -(durU - 1));
      LS.set(u, ls);
      LF.set(u, lf);

      const flt = cal.workdaysDiff(EF_eff.get(u), lf);
      totalFloat.set(u, flt);
      isCritical.set(u, flt <= 0);
    }

    // ── Assemble Result per Task (Leaves + Summary Roll-up) ──
    const results = new Map();

    for (const id of leafIds) {
      const t = taskMap.get(id);
      const m = meta.get(id);
      const startIdx = ES.get(id);
      const plannedIdx = EF_planned.get(id);
      const effIdx = EF_eff.get(id);
      const afIdx = parseDateStr(t.actual_finish);
      const pct = afIdx !== null ? 100 : (parseFloat(t.percent_complete) || 0);
      const isOverdue = (todayIdx > plannedIdx) && (pct < 100);
      const isDelayed = afIdx !== null && afIdx > plannedIdx;

      results.set(id, {
        id,
        rowNum: m.rowNum,
        wbs: m.wbs,
        level: m.level,
        isSummary: false,
        visible: m.visible,
        duration: DUR.get(id),
        startIdx,
        plannedFinishIdx: plannedIdx,
        effectiveFinishIdx: effIdx,
        startStr: formatDateIdx(startIdx),
        plannedFinishStr: formatDateIdx(plannedIdx),
        effectiveFinishStr: formatDateIdx(effIdx),
        percentComplete: pct,
        totalFloat: totalFloat.get(id),
        isCritical: isCritical.get(id),
        isOverdue,
        isDelayed,
        predecessorsStr: formatPredecessorsString(id, taskLinks, taskIdToRowNum),
      });
    }

    // Summary roll-up bottom-up (sort summaries by level DESC)
    const summaryTasks = tasks
      .filter((t) => meta.get(t.id).isSummary)
      .sort((a, b) => meta.get(b.id).level - meta.get(a.id).level);

    for (const t of summaryTasks) {
      const m = meta.get(t.id);
      const childResults = m.childrenIds.map((cid) => results.get(cid)).filter(Boolean);

      let minStart = projStart;
      let maxPlanned = projStart;
      let maxEff = projStart;
      let minFloat = Infinity;
      let anyCritical = false;
      let anyOverdue = false;
      let anyDelayed = false;

      if (childResults.length > 0) {
        minStart = Math.min(...childResults.map((c) => c.startIdx));
        maxPlanned = Math.max(...childResults.map((c) => c.plannedFinishIdx));
        maxEff = Math.max(...childResults.map((c) => c.effectiveFinishIdx));
        minFloat = Math.min(...childResults.map((c) => c.totalFloat));
        anyCritical = childResults.some((c) => c.isCritical);
        anyOverdue = childResults.some((c) => c.isOverdue);
        anyDelayed = childResults.some((c) => c.isDelayed);
      }

      // Duration-weighted % complete across leaf descendants
      const leaves = m.leafDescendantIds.map((lid) => results.get(lid)).filter(Boolean);
      let weightedSum = 0;
      let totalWeight = 0;
      for (const lr of leaves) {
        const w = lr.duration || 1;
        weightedSum += lr.percentComplete * w;
        totalWeight += w;
      }
      const pct = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
      const dur = Math.max(1, cal.workdaysInclusive(minStart, maxEff));

      results.set(t.id, {
        id: t.id,
        rowNum: m.rowNum,
        wbs: m.wbs,
        level: m.level,
        isSummary: true,
        visible: m.visible,
        duration: dur,
        startIdx: minStart,
        plannedFinishIdx: maxPlanned,
        effectiveFinishIdx: maxEff,
        startStr: formatDateIdx(minStart),
        plannedFinishStr: formatDateIdx(maxPlanned),
        effectiveFinishStr: formatDateIdx(maxEff),
        percentComplete: pct,
        totalFloat: Number.isFinite(minFloat) ? minFloat : 0,
        isCritical: anyCritical,
        isOverdue: anyOverdue,
        isDelayed: anyDelayed,
        predecessorsStr: formatPredecessorsString(t.id, taskLinks, taskIdToRowNum),
      });
    }

    // Overall project summary
    let overallWeighted = 0;
    let overallWeight = 0;
    for (const id of leafIds) {
      const r = results.get(id);
      overallWeighted += r.percentComplete * r.duration;
      overallWeight += r.duration;
    }
    const overallPercent = overallWeight > 0 ? Math.round(overallWeighted / overallWeight) : 0;
    const totalDuration = leafIds.length > 0 ? cal.workdaysInclusive(projStart, projFinish) : 0;

    return {
      cal,
      projectStartIdx: projStart,
      projectFinishIdx: projFinish,
      projectStartStr: formatDateIdx(projStart),
      projectFinishStr: formatDateIdx(projFinish),
      totalDuration,
      overallPercent,
      hasCycle,
      results,
      meta,
      rowNumToTaskId,
      taskIdToRowNum,
    };
  }

  const api = {
    parseDateStr,
    formatDateIdx,
    getTodayIdx,
    createCalendar,
    parsePredecessorsString,
    formatPredecessorsString,
    buildHierarchy,
    validateLinks,
    computeSchedule,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ProjectScheduler = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);

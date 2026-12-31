// milestones.js — Project Milestone Timeline Chart (P5)

(function () {
  'use strict';

  const MS_PER_DAY = 86400000;
  const MS_COLORS = [
    { key: '',        hex: '#dde3f0', labelZh: '預設（白）', labelEn: 'Default' },
    { key: 'amber',   hex: '#fbbf24', labelZh: '金黃',       labelEn: 'Amber' },
    { key: 'cyan',    hex: '#38bdf8', labelZh: '天藍',       labelEn: 'Cyan' },
    { key: 'emerald', hex: '#4ade80', labelZh: '翠綠',       labelEn: 'Green' },
    { key: 'magenta', hex: '#f472b6', labelZh: '桃紅',       labelEn: 'Magenta' },
  ];
  const MS_COLOR_HEX = Object.fromEntries(MS_COLORS.filter((c) => c.key).map((c) => [c.key, c.hex]));
  const MS_STATE = {
    scalePct: 100, // 30% ~ 250%
    lastBaseSvgW: 920,
  };

  function clampScalePct(val) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) return 100;
    return Math.max(30, Math.min(250, n));
  }

  function updateScaleControlsUI() {
    const slider = document.getElementById('milestoneZoomSlider');
    const valEl = document.getElementById('milestoneZoomVal');
    if (slider) slider.value = String(MS_STATE.scalePct);
    if (valEl) valEl.textContent = `${MS_STATE.scalePct}%`;
  }

  function persistScaleToStore() {
    if (ProjectStore.data && ProjectStore.data.project) {
      if (!ProjectStore.data.project.export_settings) {
        ProjectStore.data.project.export_settings = {};
      }
      ProjectStore.data.project.export_settings.milestone_scale_pct = MS_STATE.scalePct;
      if (typeof setDirty === 'function') setDirty(true);
    }
  }

  function initMilestones() {
    const slider = document.getElementById('milestoneZoomSlider');
    if (slider) {
      slider.addEventListener('input', () => {
        MS_STATE.scalePct = clampScalePct(slider.value);
        updateScaleControlsUI();
        persistScaleToStore();
        renderMilestones();
      });
    }

    const btnFit = document.getElementById('btnMilestoneFitWidth');
    if (btnFit) {
      btnFit.addEventListener('click', () => {
        const chartWrap = document.getElementById('milestoneSvgWrap');
        if (!chartWrap || !MS_STATE.lastBaseSvgW) return;
        const availW = Math.max(480, (chartWrap.clientWidth || 920) - 16);
        const pct = clampScalePct(Math.round((availW / MS_STATE.lastBaseSvgW) * 100));
        MS_STATE.scalePct = pct;
        updateScaleControlsUI();
        persistScaleToStore();
        renderMilestones();
      });
    }

    const tbody = document.getElementById('milestoneTbody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ms-color]');
        if (!btn || !ProjectStore.data) return;
        const taskId = parseInt(btn.dataset.taskId, 10);
        const colorKey = btn.dataset.msColor || '';
        const task = (ProjectStore.data.tasks || []).find((t) => t.id === taskId);
        if (!task) return;
        if ((task.milestone_color || '') === colorKey) return;
        task.milestone_color = colorKey;
        if (typeof setDirty === 'function') setDirty(true);
        renderMilestones();
      });
    }

    updateScaleControlsUI();
  }

  function syncFromStore() {
    const saved = ProjectStore.data?.project?.export_settings?.milestone_scale_pct;
    MS_STATE.scalePct = saved !== undefined ? clampScalePct(saved) : 100;
    const tbody = document.getElementById('milestoneTbody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ms-color]');
        if (!btn || !ProjectStore.data) return;
        const taskId = parseInt(btn.dataset.taskId, 10);
        const colorKey = btn.dataset.msColor || '';
        const task = (ProjectStore.data.tasks || []).find((t) => t.id === taskId);
        if (!task) return;
        if ((task.milestone_color || '') === colorKey) return;
        task.milestone_color = colorKey;
        if (typeof setDirty === 'function') setDirty(true);
        renderMilestones();
      });
    }

    updateScaleControlsUI();
  }

  function escSvg(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDisplayDate(isoStr) {
    if (!isoStr) return '—';
    return window.PT.lang === 'zh_TW' ? isoStr.replace(/-/g, '/') : isoStr;
  }

  function getMilestoneStatus(task, res) {
    // Q12: completed (solid), incomplete (hollow), delayed/overdue (red)
    if (res.isDelayed) return 'delayed';
    if (res.percentComplete >= 100) return 'completed';
    if (res.isOverdue) return 'overdue';
    return 'upcoming';
  }

  // Measure rendered text width for collision-free milestone label staggering
  let _measureCtx = null;
  function measureTextWidth(text, font) {
    const s = String(text ?? '');
    if (!s) return 0;
    try {
      if (!_measureCtx && typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        _measureCtx = canvas.getContext('2d');
      }
      if (_measureCtx) {
        _measureCtx.font = font;
        // Slight safety multiplier (1.06) to cover system/SVG font metric differences
        return Math.ceil(_measureCtx.measureText(s).width * 1.06);
      }
    } catch (_) {
      // Fallback below
    }
    let w = 0;
    for (const ch of s) {
      w += ch.charCodeAt(0) > 255 ? 13 : 7.5;
    }
    return Math.ceil(w);
  }

  function renderMilestones() {
    const chartWrap = document.getElementById('milestoneSvgWrap');
    const tbody = document.getElementById('milestoneTbody');
    const summaryBar = document.getElementById('milestoneSummaryBar');
    if (!chartWrap || !tbody || !ProjectStore.data || !ProjectStore.schedule) return;

    const tasks = ProjectStore.data.tasks || [];
    const sched = ProjectStore.schedule;

    // Project schedule summary: date range, total workdays, total calendar days
    if (summaryBar) {
      const hasTasks = tasks.length > 0;
      const startDisp = formatDisplayDate(sched.projectStartStr);
      const finishDisp = formatDisplayDate(sched.projectFinishStr);
      const workDays = hasTasks ? sched.totalDuration : 0;
      const calDays = hasTasks ? Math.max(1, sched.projectFinishIdx - sched.projectStartIdx + 1) : 0;
      summaryBar.innerHTML = `
        <span class="ms-sum-item">${escSvg(window.PT.ms_summary_range)}：<strong>${escSvg(startDisp)} ~ ${escSvg(finishDisp)}</strong></span>
        <span class="ms-sum-sep">|</span>
        <span class="ms-sum-item">${escSvg(window.PT.ms_summary_workdays)}：<strong>${workDays}</strong> ${escSvg(window.PT.wbs_unit_days)}</span>
        <span class="ms-sum-sep">|</span>
        <span class="ms-sum-item">${escSvg(window.PT.ms_summary_caldays)}：<strong>${calDays}</strong> ${escSvg(window.PT.ms_unit_caldays)}</span>
      `;
    }

    const milestones = [];
    for (const t of tasks) {
      const r = sched.results.get(t.id);
      if (r && !r.isSummary && t.is_milestone) {
        milestones.push({
          task: t,
          res: r,
          status: getMilestoneStatus(t, r),
        });
      }
    }

    milestones.sort((a, b) => a.res.effectiveFinishIdx - b.res.effectiveFinishIdx || a.res.rowNum - b.res.rowNum);

    if (milestones.length === 0) {
      chartWrap.innerHTML = `<div class="gantt-empty">${escSvg(window.PT.ms_empty)}</div>`;
      tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:24px">${escSvg(window.PT.ms_empty)}</td></tr>`;
      return;
    }

    // ── 1. Render SVG Timeline ──
    const minIdx = Math.min(sched.projectStartIdx, milestones[0].res.effectiveFinishIdx) - 5;
    const maxIdx = Math.max(sched.projectFinishIdx, milestones[milestones.length - 1].res.effectiveFinishIdx) + 10;
    const spanDays = Math.max(15, maxIdx - minIdx);

    // Pre-measure label widths so we can guarantee zero horizontal overlap & no edge clipping
    const nameFont = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif';
    const dateFont = '400 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const labelMeta = milestones.map((m) => {
      const dateText = formatDisplayDate(m.res.effectiveFinishStr);
      const nameW = measureTextWidth(m.task.name, nameFont);
      const dateW = measureTextWidth(dateText, dateFont);
      const boxW = Math.max(nameW, dateW, 64);
      return { dateText, halfW: boxW / 2 + 12 };
    });

    const maxHalfW = Math.max(...labelMeta.map((lm) => lm.halfW), 80);
    const padX = Math.min(200, Math.max(80, Math.ceil(maxHalfW) + 12));
    const baseSvgW = Math.max(920, Math.min(2800, spanDays * 10 + padX * 2));
    MS_STATE.lastBaseSvgW = baseSvgW;
    const svgW = Math.max(padX * 2 + 220, Math.round(baseSvgW * (MS_STATE.scalePct / 100)));
    const innerW = svgW - padX * 2;
    const dayToX = (d) => padX + ((d - minIdx) / spanDays) * innerW;

    // Assign alternating top/bottom sides & lowest non-overlapping vertical tier per side
    const rightEdgeByLane = new Map(); // `${side}_${tier}` -> rightmost occupied x
    let maxTopTier = 0;
    let maxBottomTier = 0;

    function findFreeTier(side, leftX) {
      let tier = 0;
      while (true) {
        const key = `${side}_${tier}`;
        const prevRight = rightEdgeByLane.get(key);
        if (prevRight === undefined || leftX >= prevRight) {
          return tier;
        }
        tier++;
      }
    }

    const placements = milestones.map((m, i) => {
      const cx = dayToX(m.res.effectiveFinishIdx);
      const { dateText, halfW } = labelMeta[i];
      const leftX = cx - halfW;
      const rightX = cx + halfW;

      const preferredSide = i % 2 === 0 ? 'T' : 'B';
      const altSide = preferredSide === 'T' ? 'B' : 'T';
      const prefTier = findFreeTier(preferredSide, leftX);
      const altTier = findFreeTier(altSide, leftX);

      // Prefer alternating above/below; switch side only if the opposite side is noticeably less crowded
      let side = preferredSide;
      let tier = prefTier;
      if (altTier + 1 < prefTier) {
        side = altSide;
        tier = altTier;
      }

      rightEdgeByLane.set(`${side}_${tier}`, rightX);
      if (side === 'T') maxTopTier = Math.max(maxTopTier, tier);
      else maxBottomTier = Math.max(maxBottomTier, tier);

      return { m, cx, side, tier, dateText };
    });

    const tierStep = 46;
    const topBaseStem = 38;
    const bottomBaseStem = 44; // Extra clearance below month tick labels (axisY + 20)
    const axisY = Math.max(150, 34 + topBaseStem + maxTopTier * tierStep + 34);
    const bottomSpace = Math.max(150, bottomBaseStem + maxBottomTier * tierStep + 46);
    const svgH = axisY + bottomSpace;

    // Month ticks along the horizontal axis
    const monthTicks = [];
    const startDt = new Date(minIdx * MS_PER_DAY);
    let curY = startDt.getUTCFullYear();
    let curM = startDt.getUTCMonth();
    for (let guard = 0; guard < 120; guard++) {
      const mIdx = Math.floor(Date.UTC(curY, curM, 1) / MS_PER_DAY);
      if (mIdx > maxIdx) break;
      if (mIdx >= minIdx) {
        const x = dayToX(mIdx);
        const label = `${curY}/${String(curM + 1).padStart(2, '0')}`;
        monthTicks.push(
          `<line x1="${x}" y1="${axisY - 6}" x2="${x}" y2="${axisY + 6}" stroke="#4a5370" stroke-width="1.2"/>` +
          `<text x="${x}" y="${axisY + 20}" text-anchor="middle" fill="#6d7792" font-size="10.5">${label}</text>`
        );
      }
      curM++;
      if (curM > 11) { curM = 0; curY++; }
    }

    // Today marker
    const todayIdx = ProjectScheduler.getTodayIdx();
    let todayHtml = '';
    if (todayIdx >= minIdx && todayIdx <= maxIdx) {
      const tx = dayToX(todayIdx);
      todayHtml =
        `<line x1="${tx}" y1="24" x2="${tx}" y2="${svgH - 20}" stroke="#e05555" stroke-width="1.2" stroke-dasharray="4,3"/>` +
        `<text x="${tx}" y="18" text-anchor="middle" fill="#e05555" font-size="10" font-weight="700">TODAY</text>`;
    }

    // Render milestone nodes using computed non-overlapping placements
    const nodesHtml = placements.map(({ m, cx, side, tier, dateText }) => {
      const isTop = side === 'T';
      const dir = isTop ? -1 : 1;
      const stemLen = (isTop ? topBaseStem : bottomBaseStem) + tier * tierStep;
      const labelY = axisY + dir * stemLen;

      // Color & fill based on status (Q12)
      let fill = '#141720';
      let stroke = '#5b8af5';
      let textColor = '#dde3f0';
      if (m.status === 'completed') {
        fill = '#4caf7d';
        stroke = '#4caf7d';
        textColor = '#7dd9a8';
      } else if (m.status === 'delayed') {
        fill = '#e05555';
        stroke = '#e05555';
        textColor = '#ff9b9b';
      } else if (m.status === 'overdue') {
        fill = '#141720';
        stroke = '#e05555';
        textColor = '#ff9b9b';
      }

      // Override label, stem, and diamond colors if user selected a series color for this milestone
      const customHex = MS_COLOR_HEX[m.task.milestone_color || ''];
      if (customHex) {
        textColor = customHex;
        stroke = customHex;
        fill = (m.status === 'completed' || m.status === 'delayed') ? customHex : '#141720';
      }

      const r = 9;
      const nameY = isTop ? labelY - 14 : labelY + 14;
      const dateY = isTop ? labelY - 2 : labelY + 26;

      return (
        `<g class="ms-node">` +
          `<line x1="${cx}" y1="${axisY + dir * r}" x2="${cx}" y2="${labelY}" stroke="${stroke}" stroke-width="1.2" opacity="0.75"/>` +
          `<polygon points="${cx},${axisY - r} ${cx + r},${axisY} ${cx},${axisY + r} ${cx - r},${axisY}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
          `<text x="${cx}" y="${nameY}" text-anchor="middle" fill="${textColor}" font-size="12" font-weight="700">${escSvg(m.task.name)}</text>` +
          `<text x="${cx}" y="${dateY}" text-anchor="middle" fill="#8893a8" font-size="10.5">${escSvg(dateText)}</text>` +
        `</g>`
      );
    });

    chartWrap.innerHTML = `
      <svg width="${svgW}" height="${svgH}" xmlns="http://www.w3.org/2000/svg" class="ms-svg">
        <line x1="${padX - 20}" y1="${axisY}" x2="${svgW - padX + 20}" y2="${axisY}" stroke="#4a5370" stroke-width="2.5" stroke-linecap="round"/>
        ${monthTicks.join('')}
        ${todayHtml}
        ${nodesHtml.join('')}
      </svg>
    `;

    // ── 2. Render Milestone Detail Table ──
    const isZh = window.PT.lang === 'zh_TW';
    tbody.innerHTML = milestones.map((m) => {
      const badgeMap = {
        completed: `<span class="ms-badge ms-badge--done">${escSvg(window.PT.ms_status_done)}</span>`,
        delayed:   `<span class="ms-badge ms-badge--late">${escSvg(window.PT.ms_status_delayed)}</span>`,
        overdue:   `<span class="ms-badge ms-badge--late">${escSvg(window.PT.ms_status_overdue)}</span>`,
        upcoming:  `<span class="ms-badge ms-badge--todo">${escSvg(window.PT.ms_status_upcoming)}</span>`,
      };
      const curColor = m.task.milestone_color || '';
      const nameColorStyle = MS_COLOR_HEX[curColor] ? `color:${MS_COLOR_HEX[curColor]};` : '';
      const swatchesHtml = MS_COLORS.map((c) => {
        const activeCls = curColor === c.key ? ' ms-color-dot--active' : '';
        const title = isZh ? c.labelZh : c.labelEn;
        return `<button type="button" class="ms-color-dot${activeCls}" data-task-id="${m.task.id}" data-ms-color="${c.key}" style="background:${c.hex}" title="${escSvg(title)}" aria-label="${escSvg(title)}"></button>`;
      }).join('');
      return `
        <tr>
          <td style="font-family:monospace;color:var(--text2)">${escSvg(m.res.wbs)}</td>
          <td style="font-weight:600;${nameColorStyle}">◆ ${escSvg(m.task.name)}</td>
          <td>${escSvg(formatDisplayDate(m.res.plannedFinishStr))}</td>
          <td>${escSvg(formatDisplayDate(m.task.actual_finish))}</td>
          <td>${badgeMap[m.status]}</td>
          <td style="text-align:center"><div class="ms-color-picker">${swatchesHtml}</div></td>
        </tr>
      `;
    }).join('');
  }

  window.ProjectMilestones = {
    init: initMilestones,
    syncFromStore,
    render: renderMilestones,
  };
})();

// milestones.js — Project Milestone Timeline Chart (P5)

(function () {
  'use strict';

  const MS_PER_DAY = 86400000;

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
      tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted" style="padding:24px">${escSvg(window.PT.ms_empty)}</td></tr>`;
      return;
    }

    // ── 1. Render SVG Timeline ──
    const minIdx = Math.min(sched.projectStartIdx, milestones[0].res.effectiveFinishIdx) - 5;
    const maxIdx = Math.max(sched.projectFinishIdx, milestones[milestones.length - 1].res.effectiveFinishIdx) + 10;
    const spanDays = Math.max(15, maxIdx - minIdx);

    const padX = 80;
    const svgW = Math.max(920, Math.min(2600, spanDays * 10 + padX * 2));
    const innerW = svgW - padX * 2;
    const axisY = 170;
    const svgH = 340;

    const dayToX = (d) => padX + ((d - minIdx) / spanDays) * innerW;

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

    // Milestone nodes with alternating above/below callouts & tier staggering to avoid overlap
    const nodesHtml = [];
    const lastXBySlot = new Map(); // slotKey -> last x

    milestones.forEach((m, i) => {
      const cx = dayToX(m.res.effectiveFinishIdx);
      const isTop = i % 2 === 0;
      const dir = isTop ? -1 : 1;

      // Pick a vertical tier (0, 1, 2) that doesn't collide horizontally with recent labels
      let tier = 0;
      for (let t = 0; t < 3; t++) {
        const key = `${isTop ? 'T' : 'B'}_${t}`;
        const prevX = lastXBySlot.get(key);
        if (prevX === undefined || cx - prevX > 130) {
          tier = t;
          break;
        }
        tier = (t + 1) % 3;
      }
      lastXBySlot.set(`${isTop ? 'T' : 'B'}_${tier}`, cx);

      const stemLen = 36 + tier * 38;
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

      const r = 9;
      const dateText = formatDisplayDate(m.res.effectiveFinishStr);
      const nameY = isTop ? labelY - 14 : labelY + 14;
      const dateY = isTop ? labelY - 2 : labelY + 26;

      nodesHtml.push(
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
    tbody.innerHTML = milestones.map((m) => {
      const badgeMap = {
        completed: `<span class="ms-badge ms-badge--done">${escSvg(window.PT.ms_status_done)}</span>`,
        delayed:   `<span class="ms-badge ms-badge--late">${escSvg(window.PT.ms_status_delayed)}</span>`,
        overdue:   `<span class="ms-badge ms-badge--late">${escSvg(window.PT.ms_status_overdue)}</span>`,
        upcoming:  `<span class="ms-badge ms-badge--todo">${escSvg(window.PT.ms_status_upcoming)}</span>`,
      };
      return `
        <tr>
          <td style="font-family:monospace;color:var(--text2)">${escSvg(m.res.wbs)}</td>
          <td style="font-weight:600">◆ ${escSvg(m.task.name)}</td>
          <td>${escSvg(formatDisplayDate(m.res.plannedFinishStr))}</td>
          <td>${escSvg(formatDisplayDate(m.task.actual_finish))}</td>
          <td>${badgeMap[m.status]}</td>
        </tr>
      `;
    }).join('');
  }

  window.ProjectMilestones = {
    render: renderMilestones,
  };
})();

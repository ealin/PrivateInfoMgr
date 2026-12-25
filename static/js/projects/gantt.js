// gantt.js — Pure SVG Gantt Chart with Timescale Zoom, Summary Enclosure, Dependency Arrows & Critical Path (P4)

(function () {
  'use strict';

  const ROW_H = 38;       // Must match .wbs-table tbody tr height
  const HEADER_H = 46;    // Two-tier timescale header height (matches WBS thead)
  const MS_PER_DAY = 86400000;

  const SCALE_PRESETS = {
    day:     26,
    week:    14,
    month:   6,
    quarter: 3,
  };

  const Gantt = {
    scale: 'day',
    pxPerDay: 26,
    leftLabelMode: 'none', // 'none' | 'resource' | 'finish_date'
    scrollSyncing: false,
  };

  function persistScaleToStore() {
    if (ProjectStore.data && ProjectStore.data.project) {
      if (!ProjectStore.data.project.export_settings) {
        ProjectStore.data.project.export_settings = {};
      }
      ProjectStore.data.project.export_settings.gantt_view_scale = Gantt.scale;
      ProjectStore.data.project.export_settings.gantt_px_per_day = Gantt.pxPerDay;
      setDirty(true);
    }
  }

  function initGantt() {
    const scaleBtns = document.querySelectorAll('[data-gantt-scale]');
    scaleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = btn.dataset.ganttScale;
        Gantt.scale = sc;
        Gantt.pxPerDay = SCALE_PRESETS[sc] || 20;
        const slider = document.getElementById('ganttZoomSlider');
        if (slider) slider.value = Gantt.pxPerDay;
        persistScaleToStore();
        updateScaleButtons();
        renderGantt();
      });
    });

    const slider = document.getElementById('ganttZoomSlider');
    if (slider) {
      slider.value = Gantt.pxPerDay;
      slider.addEventListener('input', () => {
        const px = parseFloat(slider.value);
        if (!isNaN(px) && px >= 2) {
          Gantt.pxPerDay = px;
          if (px >= 20) Gantt.scale = 'day';
          else if (px >= 10) Gantt.scale = 'week';
          else if (px >= 4.5) Gantt.scale = 'month';
          else Gantt.scale = 'quarter';
          persistScaleToStore();
          updateScaleButtons();
          renderGantt();
        }
      });
    }

    const leftLabelSel = document.getElementById('ganttLeftLabelSelect');
    if (leftLabelSel) {
      leftLabelSel.value = Gantt.leftLabelMode;
      leftLabelSel.addEventListener('change', () => {
        Gantt.leftLabelMode = leftLabelSel.value || 'none';
        if (ProjectStore.data && ProjectStore.data.project) {
          if (!ProjectStore.data.project.export_settings) {
            ProjectStore.data.project.export_settings = {};
          }
          ProjectStore.data.project.export_settings.gantt_left_label = Gantt.leftLabelMode;
          setDirty(true);
        }
        renderGantt();
      });
    }

    setupSplitter();
    setupScrollSync();
    updateScaleButtons();
  }

  function updateScaleButtons() {
    document.querySelectorAll('[data-gantt-scale]').forEach((btn) => {
      btn.classList.toggle('btn--primary', btn.dataset.ganttScale === Gantt.scale);
      btn.classList.toggle('btn--ghost', btn.dataset.ganttScale !== Gantt.scale);
    });
  }

  function setupSplitter() {
    const splitter = document.getElementById('wbsGanttSplitter');
    const splitWrap = document.getElementById('wbsGanttSplit');
    const leftPane = document.getElementById('wbsPane');
    if (!splitter || !splitWrap || !leftPane) return;

    let dragging = false;
    splitter.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      document.body.style.cursor = 'col-resize';
      splitter.classList.add('wbs-splitter--active');
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const rect = splitWrap.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const minW = 280;
      const maxW = Math.max(minW, rect.width - 260);
      const clamped = Math.max(minW, Math.min(maxW, relX));
      leftPane.style.flex = `0 0 ${clamped}px`;
    });

    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = '';
      splitter.classList.remove('wbs-splitter--active');
    });
  }

  function setupScrollSync() {
    const wbsScroll = document.getElementById('wbsPane');
    const ganttScroll = document.getElementById('ganttScroll');
    if (!wbsScroll || !ganttScroll) return;

    wbsScroll.addEventListener('scroll', () => {
      if (Gantt.scrollSyncing) return;
      Gantt.scrollSyncing = true;
      ganttScroll.scrollTop = wbsScroll.scrollTop;
      requestAnimationFrame(() => { Gantt.scrollSyncing = false; });
    });

    ganttScroll.addEventListener('scroll', () => {
      if (Gantt.scrollSyncing) return;
      Gantt.scrollSyncing = true;
      wbsScroll.scrollTop = ganttScroll.scrollTop;
      requestAnimationFrame(() => { Gantt.scrollSyncing = false; });
    });
  }

  function escSvg(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dateFromIdx(idx) {
    return new Date(idx * MS_PER_DAY);
  }

  function formatShortDate(idx) {
    const d = dateFromIdx(idx);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  }

  function renderGantt() {
    const container = document.getElementById('ganttSvgWrap');
    if (!container || !ProjectStore.data || !ProjectStore.schedule) return;

    const tasks = ProjectStore.data.tasks || [];
    const links = ProjectStore.data.task_links || [];
    const sched = ProjectStore.schedule;
    const showCritical = document.getElementById('chkShowCritical')?.checked ?? true;

    const visibleRows = [];
    for (const t of tasks) {
      const r = sched.results.get(t.id);
      if (r && r.visible) {
        visibleRows.push({ task: t, res: r });
      }
    }

    if (visibleRows.length === 0) {
      container.innerHTML = `<div class="gantt-empty">${escSvg(window.PT.gantt_empty)}</div>`;
      return;
    }

    const rowIndexMap = new Map();
    visibleRows.forEach((item, idx) => rowIndexMap.set(item.task.id, idx));

    // Timeline date bounds with dynamic right padding so right-side labels are never clipped
    const pxPerDay = Gantt.pxPerDay;
    const extraLeftPx = Gantt.leftLabelMode !== 'none' ? 96 : 0;

    const estimateTextPx = (str) => {
      let w = 0;
      for (const ch of String(str || '')) {
        w += ch.charCodeAt(0) > 255 ? 12.5 : 7.4;
      }
      return w;
    };

    const padBefore = pxPerDay >= 14 ? 3 : 7;
    const minIdx = Math.min(sched.projectStartIdx, ...visibleRows.map((v) => v.res.startIdx)) - padBefore;

    let maxNeededDay = Math.max(sched.projectFinishIdx, ...visibleRows.map((v) => v.res.effectiveFinishIdx)) + (pxPerDay >= 14 ? 10 : 21);
    for (const { task, res } of visibleRows) {
      const isMs = !res.isSummary && !!task.is_milestone;
      const rightLabel = res.isSummary
        ? `${task.name} (${res.percentComplete}%)`
        : (isMs ? `${task.name} (${res.startStr})` : `${task.name}${res.isOverdue ? ' ⚠️' : ''}`);
      const labelPx = estimateTextPx(rightLabel) + 56;
      const labelDays = Math.ceil(labelPx / pxPerDay);
      const anchorDay = isMs ? res.startIdx + 1 : res.effectiveFinishIdx + 1;
      if (anchorDay + labelDays > maxNeededDay) {
        maxNeededDay = anchorDay + labelDays;
      }
    }

    const maxIdx = maxNeededDay;
    const totalDays = Math.max(14, maxIdx - minIdx + 1);
    const chartWidth = Math.max(600, extraLeftPx + Math.ceil(totalDays * pxPerDay));
    const bodyHeight = visibleRows.length * ROW_H;
    const totalHeight = HEADER_H + bodyHeight;

    const dayToX = (dayIdx) => extraLeftPx + (dayIdx - minIdx) * pxPerDay;

    // Resource type id -> name lookup (fallback if resource_name is empty)
    const resTypeNameMap = new Map();
    for (const rt of (ProjectStore.data.resource_types || [])) {
      resTypeNameMap.set(rt.id, rt.name || '');
    }

    const formatMonthDay = (idx) => {
      const dt = dateFromIdx(idx);
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${m}/${d}`;
    };

    // ── 1. Build Header (Top Tier + Bottom Tier) & Grid Lines ──
    const topCells = [];
    const botCells = [];
    const nonWorkRects = [];
    const gridLines = [];

    if (extraLeftPx > 0) {
      topCells.push(`<rect x="0" y="0" width="${extraLeftPx}" height="${HEADER_H}" fill="#1e2236" stroke="#2e3450" stroke-width="0.8"/>`);
    }

    // Non-workday shading (when day columns are wide enough to read)
    if (pxPerDay >= 8) {
      for (let d = minIdx; d <= maxIdx; d++) {
        if (!sched.cal.isWorkday(d)) {
          nonWorkRects.push(
            `<rect x="${dayToX(d)}" y="0" width="${pxPerDay}" height="${bodyHeight}" fill="rgba(255,255,255,0.032)"/>`
          );
        }
      }
    }

    // Header tiers based on scale
    if (Gantt.scale === 'day' || Gantt.scale === 'week') {
      // Top tier: Year-Month
      let curYM = '';
      let segStart = minIdx;
      for (let d = minIdx; d <= maxIdx + 1; d++) {
        const dt = dateFromIdx(d);
        const ym = d <= maxIdx ? `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}` : '';
        if (ym !== curYM) {
          if (curYM) {
            const x = dayToX(segStart);
            const w = (d - segStart) * pxPerDay;
            topCells.push(
              `<rect x="${x}" y="0" width="${w}" height="22" fill="#242840" stroke="#2e3450" stroke-width="1"/>` +
              (w >= 46 ? `<text x="${x + 6}" y="15" fill="#dde3f0" font-size="11" font-weight="600">${curYM}</text>` : '')
            );
          }
          curYM = ym;
          segStart = d;
        }
      }

      if (Gantt.scale === 'day') {
        for (let d = minIdx; d <= maxIdx; d++) {
          const x = dayToX(d);
          const dt = dateFromIdx(d);
          const isWknd = !sched.cal.isWorkday(d);
          botCells.push(
            `<rect x="${x}" y="22" width="${pxPerDay}" height="24" fill="${isWknd ? '#1a1e2e' : '#1e2236'}" stroke="#2e3450" stroke-width="0.6"/>` +
            `<text x="${x + pxPerDay / 2}" y="38" text-anchor="middle" fill="${isWknd ? '#5a6278' : '#8893a8'}" font-size="10.5">${dt.getUTCDate()}</text>`
          );
          gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${bodyHeight}" stroke="#252a42" stroke-width="0.6"/>`);
        }
      } else {
        // Week ticks (every Monday)
        for (let d = minIdx; d <= maxIdx; d++) {
          const dow = (((d + 3) % 7) + 7) % 7; // 0 = Mon
          if (dow === 0 || d === minIdx) {
            const x = dayToX(d);
            const w = Math.min(7 - (dow === 0 ? 0 : dow), maxIdx - d + 1) * pxPerDay;
            botCells.push(
              `<rect x="${x}" y="22" width="${w}" height="24" fill="#1e2236" stroke="#2e3450" stroke-width="0.8"/>` +
              (w >= 26 ? `<text x="${x + 4}" y="38" fill="#8893a8" font-size="10.5">${formatShortDate(d)}</text>` : '')
            );
            gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${bodyHeight}" stroke="#2a304a" stroke-width="0.8"/>`);
          }
        }
      }
    } else {
      // Month / Quarter scales: Top tier = Year, Bottom tier = Month or Quarter
      let curY = '';
      let yStart = minIdx;
      for (let d = minIdx; d <= maxIdx + 1; d++) {
        const y = d <= maxIdx ? String(dateFromIdx(d).getUTCFullYear()) : '';
        if (y !== curY) {
          if (curY) {
            const x = dayToX(yStart);
            const w = (d - yStart) * pxPerDay;
            topCells.push(
              `<rect x="${x}" y="0" width="${w}" height="22" fill="#242840" stroke="#2e3450" stroke-width="1"/>` +
              (w >= 34 ? `<text x="${x + 6}" y="15" fill="#dde3f0" font-size="11" font-weight="600">${curY}</text>` : '')
            );
          }
          curY = y;
          yStart = d;
        }
      }

      let curSeg = '';
      let segStart = minIdx;
      for (let d = minIdx; d <= maxIdx + 1; d++) {
        const dt = dateFromIdx(d);
        let seg = '';
        if (d <= maxIdx) {
          if (Gantt.scale === 'month') {
            seg = `${dt.getUTCFullYear()}-${dt.getUTCMonth() + 1}`;
          } else {
            const q = Math.floor(dt.getUTCMonth() / 3) + 1;
            seg = `${dt.getUTCFullYear()}-Q${q}`;
          }
        }
        if (seg !== curSeg) {
          if (curSeg) {
            const x = dayToX(segStart);
            const w = (d - segStart) * pxPerDay;
            const label = Gantt.scale === 'month'
              ? `${curSeg.split('-')[1]}M`
              : curSeg.split('-')[1];
            botCells.push(
              `<rect x="${x}" y="22" width="${w}" height="24" fill="#1e2236" stroke="#2e3450" stroke-width="0.8"/>` +
              (w >= 22 ? `<text x="${x + w / 2}" y="38" text-anchor="middle" fill="#8893a8" font-size="10.5">${label}</text>` : '')
            );
            gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${bodyHeight}" stroke="#2a304a" stroke-width="0.8"/>`);
          }
          curSeg = seg;
          segStart = d;
        }
      }
    }

    // Horizontal row lines
    const rowBgLines = [];
    for (let i = 0; i < visibleRows.length; i++) {
      const y = i * ROW_H;
      const isSummary = visibleRows[i].res.isSummary;
      const isMs = !isSummary && !!visibleRows[i].task.is_milestone;
      const rowFill = isMs
        ? 'rgba(245,185,91,0.09)'
        : (isSummary ? 'rgba(255,255,255,0.02)' : 'transparent');
      rowBgLines.push(
        `<rect x="0" y="${y}" width="${chartWidth}" height="${ROW_H}" fill="${rowFill}" data-gantt-row="${visibleRows[i].task.id}"/>` +
        `<line x1="0" y1="${y + ROW_H}" x2="${chartWidth}" y2="${y + ROW_H}" stroke="#252a42" stroke-width="0.8"/>`
      );
    }

    // ── 2. Summary Enclosure Boxes (subtasks visually enclosed in parent) ──
    const enclosureBoxes = [];
    for (let i = 0; i < visibleRows.length; i++) {
      const { task, res } = visibleRows[i];
      if (!res.isSummary) continue;
      const m = sched.meta.get(task.id);
      if (!m || m.descendantIds.length === 0) continue;

      // Find deepest visible descendant row index
      let lastRowIdx = i;
      for (const did of m.descendantIds) {
        const di = rowIndexMap.get(did);
        if (di !== undefined && di > lastRowIdx) {
          lastRowIdx = di;
        }
      }
      if (lastRowIdx <= i) continue; // collapsed

      const x1 = dayToX(res.startIdx) - 3;
      const x2 = dayToX(res.effectiveFinishIdx + 1) + 3;
      const y1 = i * ROW_H + 4;
      const y2 = (lastRowIdx + 1) * ROW_H - 3;
      const alpha = Math.min(0.18, 0.06 + (res.level - 1) * 0.045);
      const borderAlpha = Math.min(0.55, 0.28 + (res.level - 1) * 0.1);
      enclosureBoxes.push(
        `<rect x="${x1}" y="${y1}" width="${Math.max(12, x2 - x1)}" height="${y2 - y1}" rx="6" ` +
        `fill="rgba(91,138,245,${alpha.toFixed(3)})" stroke="rgba(91,138,245,${borderAlpha.toFixed(2)})" stroke-width="1" stroke-dasharray="4,2"/>`
      );
    }

    // ── 3. Dependency Arrows (FS / SS / FF / SF) ──
    const arrowEls = [];
    for (const lk of links) {
      const pIdx = rowIndexMap.get(lk.predecessor_id);
      const sIdx = rowIndexMap.get(lk.successor_id);
      if (pIdx === undefined || sIdx === undefined) continue;

      const pRes = visibleRows[pIdx].res;
      const sRes = visibleRows[sIdx].res;
      const pTask = visibleRows[pIdx].task;
      const sTask = visibleRows[sIdx].task;
      const type = (lk.type || 'FS').toUpperCase();

      const pIsMs = !pRes.isSummary && !!pTask.is_milestone;
      const sIsMs = !sRes.isSummary && !!sTask.is_milestone;

      const pStartX = pIsMs ? dayToX(pRes.startIdx) + pxPerDay / 2 - 7 : dayToX(pRes.startIdx);
      const pEndX = pIsMs ? dayToX(pRes.startIdx) + pxPerDay / 2 + 7 : dayToX(pRes.effectiveFinishIdx + 1);
      const sStartX = sIsMs ? dayToX(sRes.startIdx) + pxPerDay / 2 - 7 : dayToX(sRes.startIdx);
      const sEndX = sIsMs ? dayToX(sRes.startIdx) + pxPerDay / 2 + 7 : dayToX(sRes.effectiveFinishIdx + 1);

      const y1 = pIdx * ROW_H + ROW_H / 2;
      const y2 = sIdx * ROW_H + ROW_H / 2;

      const xFrom = (type === 'SS' || type === 'SF') ? pStartX : pEndX;
      const xTo = (type === 'FF' || type === 'SF') ? sEndX : sStartX;
      const dirFrom = (type === 'SS' || type === 'SF') ? -1 : 1;
      const dirTo = (type === 'FF' || type === 'SF') ? 1 : -1;

      const isCritLink = showCritical && pRes.isCritical && sRes.isCritical;
      const isLongSpan = Math.abs(sIdx - pIdx) > 5;

      let stroke, marker, dashAttr, opacity;
      if (isLongSpan) {
        stroke = isCritLink ? '#f59e0b' : '#38bdf8';
        marker = isCritLink ? 'url(#ganttArrowLongCrit)' : 'url(#ganttArrowLong)';
        dashAttr = ' stroke-dasharray="5,4"';
        opacity = isCritLink ? '0.85' : '0.8';
      } else {
        stroke = isCritLink ? '#e05555' : '#7b89a8';
        marker = isCritLink ? 'url(#ganttArrowCrit)' : 'url(#ganttArrow)';
        dashAttr = '';
        opacity = '0.88';
      }

      const stub = 10;
      let pts;
      const xOut = xFrom + dirFrom * stub;
      const xIn = xTo + dirTo * stub;

      if ((dirFrom === 1 && xOut <= xIn) || (dirFrom === -1 && xOut >= xIn)) {
        const midX = (xOut + xIn) / 2;
        pts = `${xFrom},${y1} ${midX},${y1} ${midX},${y2} ${xTo},${y2}`;
      } else {
        const midY = y2 > y1 ? y1 + ROW_H / 2 : y1 - ROW_H / 2;
        pts = `${xFrom},${y1} ${xOut},${y1} ${xOut},${midY} ${xIn},${midY} ${xIn},${y2} ${xTo},${y2}`;
      }

      arrowEls.push(
        `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="${isCritLink ? 1.5 : 1.15}"${dashAttr} marker-end="${marker}" opacity="${opacity}"/>`
      );
    }

    // ── 4. Task Bars, Summary Brackets & Milestones ──
    const barEls = [];
    for (let i = 0; i < visibleRows.length; i++) {
      const { task, res } = visibleRows[i];
      const yCenter = i * ROW_H + ROW_H / 2;
      const isCrit = showCritical && res.isCritical;
      const isMs = !res.isSummary && !!task.is_milestone;

      const xStart = dayToX(res.startIdx);
      const xEnd = dayToX(res.effectiveFinishIdx + 1);
      const barW = Math.max(6, xEnd - xStart);

      if (res.isSummary) {
        // Classic MS Project bracketed summary bar
        const topY = i * ROW_H + 10;
        const barH = 9;
        const color = isCrit ? '#e05555' : '#94a8d8';
        const progW = Math.round(barW * (res.percentComplete / 100));
        barEls.push(
          `<g class="gantt-bar-summary">` +
            `<rect x="${xStart}" y="${topY}" width="${barW}" height="${barH}" rx="2" fill="${color}" opacity="0.45"/>` +
            (progW > 0 ? `<rect x="${xStart}" y="${topY}" width="${progW}" height="${barH}" rx="2" fill="${color}"/>` : '') +
            `<polygon points="${xStart},${topY + barH} ${xStart + 6},${topY + barH} ${xStart},${topY + barH + 6}" fill="${color}"/>` +
            `<polygon points="${xStart + barW},${topY + barH} ${xStart + barW - 6},${topY + barH} ${xStart + barW},${topY + barH + 6}" fill="${color}"/>` +
            `<text x="${xStart + barW + 8}" y="${topY + 9}" fill="#dde3f0" font-size="11" font-weight="600">${escSvg(task.name)} (${res.percentComplete}%)</text>` +
          `</g>`
        );
      } else if (isMs) {
        // Milestone diamond ◆
        const cx = xStart + pxPerDay / 2;
        const r = 7;
        const fill = isCrit ? '#e05555' : '#f5b95b';
        barEls.push(
          `<g class="gantt-bar-ms">` +
            `<polygon points="${cx},${yCenter - r} ${cx + r},${yCenter} ${cx},${yCenter + r} ${cx - r},${yCenter}" fill="${fill}" stroke="#141720" stroke-width="1"/>` +
            `<text x="${cx + r + 7}" y="${yCenter + 4}" fill="${fill}" font-size="11.5" font-weight="600">${escSvg(task.name)} (${escSvg(res.startStr)})</text>` +
          `</g>`
        );
      } else {
        // Regular task bar
        const barH = 18;
        const topY = yCenter - barH / 2;
        const baseColor = isCrit ? 'rgba(224,85,85,0.45)' : 'rgba(91,138,245,0.42)';
        const borderColor = isCrit ? '#e05555' : '#5b8af5';
        const progColor = isCrit ? '#e05555' : '#5b8af5';
        const progW = Math.round(barW * (res.percentComplete / 100));
        const label = `${task.name}${res.isOverdue ? ' ⚠️' : ''}`;

        let leftLabelText = '';
        if (Gantt.leftLabelMode === 'resource') {
          leftLabelText = (task.resource_name || '').trim() || resTypeNameMap.get(task.resource_type_id) || '';
        } else if (Gantt.leftLabelMode === 'finish_date') {
          leftLabelText = formatMonthDay(res.plannedFinishIdx);
        }
        const leftLabelSvg = leftLabelText
          ? `<text x="${xStart - 7}" y="${yCenter + 4}" text-anchor="end" fill="#9aa6c0" font-size="11">${escSvg(leftLabelText)}</text>`
          : '';

        barEls.push(
          `<g class="gantt-bar-task">` +
            leftLabelSvg +
            `<rect x="${xStart}" y="${topY}" width="${barW}" height="${barH}" rx="4" fill="${baseColor}" stroke="${borderColor}" stroke-width="1.2"/>` +
            (progW > 0 ? `<rect x="${xStart}" y="${topY}" width="${progW}" height="${barH}" rx="4" fill="${progColor}"/>` : '') +
            `<text x="${xStart + barW + 7}" y="${yCenter + 4}" fill="${isCrit ? '#ff9b9b' : '#cbd4e6'}" font-size="11">${escSvg(label)}</text>` +
          `</g>`
        );
      }
    }

    // ── 5. Today Vertical Line (header badge + body dashed line) ──
    const todayIdx = ProjectScheduler.getTodayIdx();
    let todayHeaderHtml = '';
    let todayBodyHtml = '';
    if (todayIdx >= minIdx && todayIdx <= maxIdx) {
      const tx = dayToX(todayIdx) + pxPerDay / 2;
      todayHeaderHtml =
        `<rect x="${tx - 18}" y="2" width="36" height="16" rx="3" fill="#e05555"/>` +
        `<text x="${tx}" y="13" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700">TODAY</text>`;
      todayBodyHtml =
        `<line x1="${tx}" y1="0" x2="${tx}" y2="${bodyHeight}" stroke="#e05555" stroke-width="1.4" stroke-dasharray="4,3"/>`;
    }

    const lastParts = {
      visibleRows,
      chartWidth,
      bodyHeight,
      topCellsHtml: topCells.join(''),
      botCellsHtml: botCells.join(''),
      todayHeaderHtml,
      nonWorkHtml: nonWorkRects.join(''),
      gridHtml: gridLines.join(''),
      rowBgHtml: rowBgLines.join(''),
      enclosureHtml: enclosureBoxes.join(''),
      arrowHtml: arrowEls.join(''),
      barHtml: barEls.join(''),
      todayBodyHtml,
    };
    Gantt.lastRender = lastParts;

    container.innerHTML = `
      <div class="gantt-sticky-header" style="width:${chartWidth}px">
        <svg width="${chartWidth}" height="${HEADER_H}" xmlns="http://www.w3.org/2000/svg" class="gantt-svg">
          <g class="gantt-header">${lastParts.topCellsHtml}${lastParts.botCellsHtml}</g>
          <g class="gantt-today-hdr">${lastParts.todayHeaderHtml}</g>
        </svg>
      </div>
      <svg width="${chartWidth}" height="${bodyHeight}" xmlns="http://www.w3.org/2000/svg" class="gantt-svg">
        <defs>
          <marker id="ganttArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#7b89a8"/>
          </marker>
          <marker id="ganttArrowCrit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#e05555"/>
          </marker>
          <marker id="ganttArrowLong" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#38bdf8"/>
          </marker>
          <marker id="ganttArrowLongCrit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#f59e0b"/>
          </marker>
        </defs>
        <g class="gantt-nonwork">${lastParts.nonWorkHtml}</g>
        <g class="gantt-grid">${lastParts.gridHtml}${lastParts.rowBgHtml}</g>
        <g class="gantt-enclosures">${lastParts.enclosureHtml}</g>
        <g class="gantt-arrows">${lastParts.arrowHtml}</g>
        <g class="gantt-bars">${lastParts.barHtml}</g>
        <g class="gantt-today">${lastParts.todayBodyHtml}</g>
      </svg>
    `;
  }

  // Export the complete Gantt chart (matching current view settings) as a single stitched PNG image
  function exportGanttImage() {
    if (!ProjectStore.data || !ProjectStore.schedule) return;
    renderGantt();
    const parts = Gantt.lastRender;
    if (!parts || !parts.visibleRows || parts.visibleRows.length === 0) {
      showToast(window.PT.gantt_empty, true);
      return;
    }

    const proj = ProjectStore.data.project || {};
    const sched = ProjectStore.schedule;
    const isZh = window.PT.lang === 'zh_TW';
    const fmtD = (s) => (s && isZh ? s.replace(/-/g, '/') : (s || ''));
    const calDays = Math.max(1, sched.projectFinishIdx - sched.projectStartIdx + 1);
    const metaText = `${fmtD(sched.projectStartStr)} ~ ${fmtD(sched.projectFinishStr)}  |  ${sched.totalDuration} ${window.PT.wbs_unit_days} / ${calDays} ${window.PT.ms_unit_caldays}`;

    const BANNER_H = 44;
    const WBS_COL_W = 54;
    const NAME_COL_W = 290;
    const LEFT_W = WBS_COL_W + NAME_COL_W;
    const totalW = LEFT_W + parts.chartWidth;
    const totalH = BANNER_H + HEADER_H + parts.bodyHeight;
    const fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang TC", "Microsoft JhengHei", "Segoe UI", sans-serif';

    // Build left WBS task-list strip aligned 1:1 with Gantt rows
    const leftRowsSvg = [];
    parts.visibleRows.forEach(({ task, res }, i) => {
      const ry = i * ROW_H;
      const isMs = !res.isSummary && !!task.is_milestone;
      const bg = isMs
        ? '#2f2c33'
        : (res.isSummary ? '#23273d' : '#1e2236');
      const indent = (res.level - 1) * 14;
      const fs = res.level === 1 ? 13.5 : (res.level === 2 ? 12.5 : 11.5);
      const fw = res.level === 1 ? 700 : (res.level === 2 || isMs ? 600 : 400);
      const nameColor = isMs ? '#f5c97b' : (res.level === 1 ? '#f0f4ff' : '#dde3f0');
      const prefix = isMs ? '◆ ' : '';
      const rawName = `${prefix}${task.name || ''}`;
      // Simple clip via SVG clipPath so long names stay neatly inside left strip
      leftRowsSvg.push(
        `<rect x="0" y="${ry}" width="${LEFT_W}" height="${ROW_H}" fill="${bg}"/>` +
        `<line x1="0" y1="${ry + ROW_H}" x2="${LEFT_W}" y2="${ry + ROW_H}" stroke="#2e3450" stroke-width="0.8"/>` +
        `<line x1="${WBS_COL_W}" y1="${ry}" x2="${WBS_COL_W}" y2="${ry + ROW_H}" stroke="#2e3450" stroke-width="0.6"/>` +
        `<text x="8" y="${ry + 23}" fill="#8893a8" font-size="11.5" font-family="SFMono-Regular, Consolas, monospace">${escSvg(res.wbs)}</text>` +
        `<text x="${WBS_COL_W + 10 + indent}" y="${ry + 23}" fill="${nameColor}" font-size="${fs}" font-weight="${fw}" clip-path="url(#ganttLeftClip)">${escSvg(rawName)}</text>`
      );
    });

    const fullSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
        <style>text { font-family: ${fontFamily}; }</style>
        <defs>
          <clipPath id="ganttLeftClip">
            <rect x="${WBS_COL_W + 4}" y="0" width="${NAME_COL_W - 10}" height="${parts.bodyHeight}"/>
          </clipPath>
          <marker id="ganttArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#7b89a8"/>
          </marker>
          <marker id="ganttArrowCrit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#e05555"/>
          </marker>
          <marker id="ganttArrowLong" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#38bdf8"/>
          </marker>
          <marker id="ganttArrowLongCrit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="#f59e0b"/>
          </marker>
        </defs>

        <!-- Overall Dark Background -->
        <rect x="0" y="0" width="${totalW}" height="${totalH}" fill="#141720"/>

        <!-- Top Title Banner -->
        <rect x="0" y="0" width="${totalW}" height="${BANNER_H}" fill="#1c2030"/>
        <line x1="0" y1="${BANNER_H}" x2="${totalW}" y2="${BANNER_H}" stroke="#2e3450" stroke-width="1"/>
        <text x="16" y="28" fill="#f0f4ff" font-size="16" font-weight="700">${escSvg(proj.name || '')}</text>
        <text x="${totalW - 16}" y="27" text-anchor="end" fill="#8893a8" font-size="12">${escSvg(metaText)}</text>

        <!-- Left WBS Header -->
        <g transform="translate(0, ${BANNER_H})">
          <rect x="0" y="0" width="${LEFT_W}" height="${HEADER_H}" fill="#242840" stroke="#2e3450" stroke-width="1"/>
          <line x1="${WBS_COL_W}" y1="0" x2="${WBS_COL_W}" y2="${HEADER_H}" stroke="#2e3450" stroke-width="0.8"/>
          <text x="8" y="28" fill="#8893a8" font-size="11.5" font-weight="600">WBS</text>
          <text x="${WBS_COL_W + 10}" y="28" fill="#8893a8" font-size="11.5" font-weight="600">${escSvg(isZh ? '工作名稱' : 'Task Name')}</text>
        </g>

        <!-- Left WBS Rows -->
        <g transform="translate(0, ${BANNER_H + HEADER_H})">
          ${leftRowsSvg.join('')}
        </g>

        <!-- Right Gantt Header -->
        <g transform="translate(${LEFT_W}, ${BANNER_H})">
          ${parts.topCellsHtml}
          ${parts.botCellsHtml}
          ${parts.todayHeaderHtml}
        </g>

        <!-- Right Gantt Body -->
        <g transform="translate(${LEFT_W}, ${BANNER_H + HEADER_H})">
          ${parts.nonWorkHtml}
          ${parts.gridHtml}
          ${parts.rowBgHtml}
          ${parts.enclosureHtml}
          ${parts.arrowHtml}
          ${parts.barHtml}
          ${parts.todayBodyHtml}
        </g>

        <!-- Vertical divider between left WBS strip and Gantt chart -->
        <line x1="${LEFT_W}" y1="${BANNER_H}" x2="${LEFT_W}" y2="${totalH}" stroke="#3f4768" stroke-width="1.5"/>
      </svg>
    `.trim();

    const safeName = (proj.name || 'project').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'project';
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const svgBlob = new Blob([fullSvg], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      try {
        // Render at 2x DPI for crisp text, auto-capping to browser canvas limits
        const maxSide = 14000;
        let scale = 2;
        if (totalW * scale > maxSide || totalH * scale > maxSide) {
          scale = Math.min(maxSide / totalW, maxSide / totalH, 1.5);
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(totalW * scale));
        canvas.height = Math.max(1, Math.round(totalH * scale));
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, totalW, totalH);
        URL.revokeObjectURL(svgUrl);

        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            // Fallback: download SVG directly
            const fallbackUrl = URL.createObjectURL(svgBlob);
            const a = document.createElement('a');
            a.href = fallbackUrl;
            a.download = `${safeName}_gantt_${stamp}.svg`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(fallbackUrl), 10000);
            showToast(window.PT.exp_done, false);
            return;
          }
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `${safeName}_gantt_${stamp}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(pngUrl), 15000);
          showToast(window.PT.exp_done, false);
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(svgUrl);
        showToast(err.message || window.PT.exp_failed, true);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(svgUrl);
      showToast(window.PT.exp_failed, true);
    };
    img.src = svgUrl;
  }

  function syncFromStore() {
    const cfg = ProjectStore.data?.project?.export_settings || {};
    const savedLabel = cfg.gantt_left_label || 'none';
    Gantt.leftLabelMode = ['none', 'resource', 'finish_date'].includes(savedLabel) ? savedLabel : 'none';
    const sel = document.getElementById('ganttLeftLabelSelect');
    if (sel) sel.value = Gantt.leftLabelMode;

    const savedScale = cfg.gantt_view_scale || 'day';
    Gantt.scale = ['day', 'week', 'month', 'quarter'].includes(savedScale) ? savedScale : 'day';
    const savedPx = parseFloat(cfg.gantt_px_per_day);
    Gantt.pxPerDay = (!isNaN(savedPx) && savedPx >= 2 && savedPx <= 44)
      ? savedPx
      : (SCALE_PRESETS[Gantt.scale] || 26);
    const slider = document.getElementById('ganttZoomSlider');
    if (slider) slider.value = Gantt.pxPerDay;
    updateScaleButtons();
  }

  window.ProjectGantt = {
    init: initGantt,
    syncFromStore,
    render: renderGantt,
    exportImage: exportGanttImage,
  };
})();

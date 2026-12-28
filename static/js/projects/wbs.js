// wbs.js — WBS Hierarchy Editor & Auto-Schedule UI Controller (P2 + P3)

(function () {
  'use strict';

  const WBS = {
    selectedTaskId: null,
    showCritical: true,
    showFloat: false,
    phase: 'design', // 'design' (hide actual_finish & percent) | 'tracking' (show both)
    noteEditingTaskId: null,
    clipboard: null, // { mode: 'copy'|'cut', rootId, sourceIds: Set, tasks: [], links: [] }
  };

  function initWBS() {
    const btnAdd = document.getElementById('btnWbsAdd');
    if (!btnAdd) return;

    btnAdd.addEventListener('click', addTask);
    document.getElementById('btnWbsDelete').addEventListener('click', deleteSelectedTask);
    document.getElementById('btnWbsCopy')?.addEventListener('click', copySelectedTask);
    document.getElementById('btnWbsCut')?.addEventListener('click', cutSelectedTask);
    document.getElementById('btnWbsPaste')?.addEventListener('click', pasteTask);
    document.getElementById('btnWbsIndent').addEventListener('click', indentSelectedTask);
    document.getElementById('btnWbsOutdent').addEventListener('click', outdentSelectedTask);
    document.getElementById('btnWbsUp').addEventListener('click', () => moveSelectedTask(-1));
    document.getElementById('btnWbsDown').addEventListener('click', () => moveSelectedTask(1));
    document.getElementById('btnWbsExpandAll').addEventListener('click', () => setCollapseLevel(99));
    document.getElementById('btnWbsCollapseL1').addEventListener('click', () => setCollapseLevel(1));
    document.getElementById('btnWbsCollapseL2').addEventListener('click', () => setCollapseLevel(2));

    const chkCrit = document.getElementById('chkShowCritical');
    if (chkCrit) {
      chkCrit.checked = WBS.showCritical;
      chkCrit.addEventListener('change', () => {
        WBS.showCritical = chkCrit.checked;
        renderWBS();
        if (window.ProjectGantt) window.ProjectGantt.render();
      });
    }

    const chkFloat = document.getElementById('chkShowFloat');
    if (chkFloat) {
      chkFloat.checked = WBS.showFloat;
      chkFloat.addEventListener('change', () => {
        WBS.showFloat = chkFloat.checked;
        renderWBS();
      });
    }

    const btnPhase = document.getElementById('btnToggleWbsPhase');
    if (btnPhase) {
      btnPhase.addEventListener('click', () => {
        WBS.phase = WBS.phase === 'tracking' ? 'design' : 'tracking';
        if (ProjectStore.data && ProjectStore.data.project) {
          if (!ProjectStore.data.project.export_settings) {
            ProjectStore.data.project.export_settings = {};
          }
          ProjectStore.data.project.export_settings.wbs_phase = WBS.phase;
          setDirty(true);
        }
        updatePhaseButton();
        renderWBS();
      });
      updatePhaseButton();
    }

    // Note modal handlers
    const btnNoteSave = document.getElementById('btnWbsNoteSave');
    if (btnNoteSave) {
      btnNoteSave.addEventListener('click', saveNoteModal);
    }
    const btnNoteCancel = document.getElementById('btnWbsNoteCancel');
    if (btnNoteCancel) {
      btnNoteCancel.addEventListener('click', closeNoteModal);
    }
    const btnNoteClose = document.getElementById('btnWbsNoteClose');
    if (btnNoteClose) {
      btnNoteClose.addEventListener('click', closeNoteModal);
    }

    // Keyboard shortcuts when WBS tab is active and no modal is open
    // Note: On macOS, external keyboards often map the Insert key to e.key === 'Help' / e.code === 'Insert'
    document.addEventListener('keydown', (e) => {
      const panelWbs = document.getElementById('panel-wbs');
      if (!panelWbs || panelWbs.hidden) return;
      const noteModal = document.getElementById('modalWbsNote');
      const expModal = document.getElementById('modalExportSettings');
      if ((noteModal && !noteModal.hidden) || (expModal && !expModal.hidden)) return;

      const isInsertKey =
        e.key === 'Insert' ||
        e.code === 'Insert' ||
        e.key === 'Help' ||
        e.keyCode === 45;

      if (isInsertKey) {
        e.preventDefault();
        e.stopPropagation();
        addTask();
        return;
      }

      if (e.key === 'Delete') {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && WBS.selectedTaskId !== null) {
          e.preventDefault();
          deleteTaskById(WBS.selectedTaskId);
        }
        return;
      }

      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const inEditable = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);

      if (!inEditable && (e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = (e.key || '').toLowerCase();
        if (key === 'c') {
          e.preventDefault();
          copySelectedTask();
          return;
        }
        if (key === 'x') {
          e.preventDefault();
          cutSelectedTask();
          return;
        }
        if (key === 'v') {
          e.preventDefault();
          pasteTask();
          return;
        }
      }

      if (!inEditable && e.key === 'Escape' && WBS.clipboard) {
        e.preventDefault();
        clearClipboard();
        renderWBS();
      }
    }, true);
  }

  // ── Core Schedule Recompute + Render ────────────────────────────────────
  function recomputeAndRender() {
    if (!ProjectStore.data) return;
    ProjectStore.schedule = ProjectScheduler.computeSchedule(ProjectStore.data);
    renderWBS();
    updateSummaryBar();
    if (window.ProjectGantt) window.ProjectGantt.render();
    if (window.ProjectMilestones) window.ProjectMilestones.render();
    if (window.ProjectCost) {
      window.ProjectCost.renderResources();
      window.ProjectCost.renderCost();
    }
  }

  function updateSummaryBar() {
    const bar = document.getElementById('wbsSummaryBar');
    const sched = ProjectStore.schedule;
    if (!bar || !sched) return;

    const tasks = ProjectStore.data.tasks || [];
    if (tasks.length === 0) {
      bar.innerHTML = `<span class="text-muted">${escapeHtml(window.PT.wbs_summary_empty)}</span>`;
      return;
    }

    const finishLabel = formatDisplayDate(sched.projectFinishStr);
    bar.innerHTML = `
      <span>${escapeHtml(window.PT.wbs_summary_finish)}: <strong>${escapeHtml(finishLabel)}</strong></span>
      <span class="wbs-sum-sep">|</span>
      <span>${escapeHtml(window.PT.wbs_summary_duration)}: <strong>${sched.totalDuration}</strong> ${escapeHtml(window.PT.wbs_unit_days)}</span>
      <span class="wbs-sum-sep">|</span>
      <span>${escapeHtml(window.PT.wbs_summary_progress)}: <strong>${sched.overallPercent}%</strong></span>
    `;
  }

  function formatDisplayDate(isoStr) {
    if (!isoStr) return '';
    return window.PT.lang === 'zh_TW' ? isoStr.replace(/-/g, '/') : isoStr;
  }

  // ── Subtree Helpers (maintain contiguous tree ordering) ─────────────────
  function getSubtreeRange(tasks, index) {
    const rootId = tasks[index].id;
    const subtreeIds = new Set([rootId]);
    let end = index;
    for (let i = index + 1; i < tasks.length; i++) {
      if (tasks[i].parent_id !== null && subtreeIds.has(tasks[i].parent_id)) {
        subtreeIds.add(tasks[i].id);
        end = i;
      } else {
        break;
      }
    }
    return { start: index, end, ids: subtreeIds };
  }

  function findTaskIndex(taskId) {
    return (ProjectStore.data?.tasks || []).findIndex((t) => t.id === taskId);
  }

  // ── Add / Delete / Indent / Outdent / Move ──────────────────────────────
  function addTask() {
    if (!ProjectStore.data) return;
    const tasks = ProjectStore.data.tasks;
    const newId = ProjectStore.nextTempId();

    let insertIdx = tasks.length;
    let parentId = null;

    const selIdx = findTaskIndex(WBS.selectedTaskId);
    if (selIdx !== -1) {
      const selTask = tasks[selIdx];
      const selMeta = ProjectStore.schedule?.meta?.get(selTask.id);
      if (selMeta && selMeta.isSummary) {
        if (selTask.collapsed) {
          // Insert as next sibling after collapsed subtree
          const range = getSubtreeRange(tasks, selIdx);
          insertIdx = range.end + 1;
          parentId = selTask.parent_id;
        } else {
          // Insert as first child of expanded summary
          insertIdx = selIdx + 1;
          parentId = selTask.id;
        }
      } else {
        // Insert right below selected leaf with same parent
        insertIdx = selIdx + 1;
        parentId = selTask.parent_id;
      }
    }

    const newTask = {
      id: newId,
      parent_id: parentId,
      sort_order: insertIdx,
      name: window.PT.wbs_new_task_default,
      duration: 1,
      manual_start: '',
      actual_finish: '',
      percent_complete: 0,
      resource_type_id: null,
      resource_name: '',
      units: 1.0,
      is_milestone: 0,
      collapsed: 0,
      note: '',
    };

    tasks.splice(insertIdx, 0, newTask);
    WBS.selectedTaskId = newId;
    setDirty(true);
    recomputeAndRender();

    // Focus the new task name input
    const input = document.querySelector(`tr[data-task-id="${newId}"] .wbs-name-input`);
    if (input) {
      input.focus();
      input.select();
    }
  }

  function deleteSelectedTask() {
    if (!ProjectStore.data || WBS.selectedTaskId === null) {
      showToast(window.PT.wbs_select_to_delete, true);
      return;
    }
    deleteTaskById(WBS.selectedTaskId);
  }

  function deleteTaskById(taskId) {
    if (!ProjectStore.data || taskId === null || taskId === undefined) return;
    const tasks = ProjectStore.data.tasks;
    const idx = findTaskIndex(taskId);
    if (idx === -1) return;

    const task = tasks[idx];
    const range = getSubtreeRange(tasks, idx);
    const childCount = range.end - range.start;
    if (childCount > 0) {
      const msg = window.PT.wbs_confirm_delete_subtree.replace('{n}', childCount);
      if (!confirm(msg)) return;
    } else {
      const msg = window.PT.wbs_confirm_delete_task.replace('{name}', task.name || `#${idx + 1}`);
      if (!confirm(msg)) return;
    }

    tasks.splice(range.start, childCount + 1);
    ProjectStore.data.task_links = ProjectStore.data.task_links.filter(
      (lk) => !range.ids.has(lk.predecessor_id) && !range.ids.has(lk.successor_id)
    );

    if (WBS.clipboard && WBS.clipboard.mode === 'cut') {
      for (const delId of range.ids) {
        if (WBS.clipboard.sourceIds.has(delId)) {
          clearClipboard();
          break;
        }
      }
    }

    // Move selection to adjacent task if any
    if (tasks.length === 0) {
      WBS.selectedTaskId = null;
    } else if (range.ids.has(WBS.selectedTaskId)) {
      const nextIdx = Math.min(range.start, tasks.length - 1);
      WBS.selectedTaskId = tasks[nextIdx].id;
    }

    setDirty(true);
    recomputeAndRender();
  }

  // ── Copy / Cut / Paste (with full subtree) ──────────────────────────────
  function updateClipboardButtons() {
    const btnPaste = document.getElementById('btnWbsPaste');
    if (btnPaste) {
      btnPaste.disabled = !WBS.clipboard;
    }
  }

  function clearClipboard() {
    WBS.clipboard = null;
    updateClipboardButtons();
  }

  function captureSubtreeToClipboard(mode) {
    if (!ProjectStore.data) return;
    if (WBS.selectedTaskId === null) {
      showToast(window.PT.wbs_select_task, true);
      return;
    }
    const tasks = ProjectStore.data.tasks || [];
    const idx = findTaskIndex(WBS.selectedTaskId);
    if (idx === -1) {
      showToast(window.PT.wbs_select_task, true);
      return;
    }

    const range = getSubtreeRange(tasks, idx);
    const subtreeTasks = tasks.slice(range.start, range.end + 1).map((t) => ({ ...t }));
    const internalLinks = (ProjectStore.data.task_links || [])
      .filter((lk) => range.ids.has(lk.predecessor_id) && range.ids.has(lk.successor_id))
      .map((lk) => ({ ...lk }));

    WBS.clipboard = {
      mode,
      rootId: tasks[idx].id,
      sourceIds: new Set(range.ids),
      tasks: subtreeTasks,
      links: internalLinks,
    };
    updateClipboardButtons();
    renderWBS();

    const childCount = subtreeTasks.length - 1;
    const rootName = subtreeTasks[0].name || `#${idx + 1}`;
    if (mode === 'copy') {
      const msg = childCount > 0
        ? window.PT.wbs_copied_subtree.replace('{name}', rootName).replace('{n}', childCount)
        : window.PT.wbs_copied.replace('{name}', rootName);
      showToast(msg);
    } else {
      const msg = childCount > 0
        ? window.PT.wbs_cut_subtree.replace('{name}', rootName).replace('{n}', childCount)
        : window.PT.wbs_cut_msg.replace('{name}', rootName);
      showToast(msg);
    }
  }

  function copySelectedTask() {
    captureSubtreeToClipboard('copy');
  }

  function cutSelectedTask() {
    captureSubtreeToClipboard('cut');
  }

  function getPasteInsertionPoint(tasks) {
    let insertIdx = tasks.length;
    let parentId = null;

    const selIdx = findTaskIndex(WBS.selectedTaskId);
    if (selIdx !== -1) {
      const selTask = tasks[selIdx];
      const selMeta = ProjectStore.schedule?.meta?.get(selTask.id);
      if (selMeta && selMeta.isSummary) {
        if (selTask.collapsed) {
          const range = getSubtreeRange(tasks, selIdx);
          insertIdx = range.end + 1;
          parentId = selTask.parent_id;
        } else {
          insertIdx = selIdx + 1;
          parentId = selTask.id;
        }
      } else {
        insertIdx = selIdx + 1;
        parentId = selTask.parent_id;
      }
    }
    return { insertIdx, parentId, selIdx };
  }

  function pasteTask() {
    if (!ProjectStore.data) return;
    if (!WBS.clipboard || !WBS.clipboard.tasks || WBS.clipboard.tasks.length === 0) {
      showToast(window.PT.wbs_clipboard_empty, true);
      return;
    }

    const tasks = ProjectStore.data.tasks;
    const clip = WBS.clipboard;

    if (clip.mode === 'cut') {
      const cutRootIdx = findTaskIndex(clip.rootId);
      if (cutRootIdx === -1) {
        clearClipboard();
        showToast(window.PT.wbs_clipboard_empty, true);
        return;
      }
      const cutRange = getSubtreeRange(tasks, cutRootIdx);
      const { insertIdx, parentId, selIdx } = getPasteInsertionPoint(tasks);

      // Disallow pasting a cut subtree onto itself or any of its descendants
      if (selIdx !== -1 && cutRange.ids.has(tasks[selIdx].id)) {
        showToast(window.PT.wbs_err_paste_self, true);
        return;
      }

      const cutLen = cutRange.end - cutRange.start + 1;
      const finalInsertIdx = cutRange.end < insertIdx ? insertIdx - cutLen : insertIdx;

      // Build candidate task array to validate links before mutating
      const candidateTasks = tasks.map((t) => ({ ...t }));
      const movedBlock = candidateTasks.splice(cutRange.start, cutLen);
      movedBlock[0].parent_id = parentId;
      candidateTasks.splice(finalInsertIdx, 0, ...movedBlock);

      const check = ProjectScheduler.validateLinks(candidateTasks, ProjectStore.data.task_links);
      if (!check.ok) {
        showToast(window.PT.wbs_err_paste_link, true);
        return;
      }

      // Commit move
      const realBlock = tasks.splice(cutRange.start, cutLen);
      realBlock[0].parent_id = parentId;
      tasks.splice(finalInsertIdx, 0, ...realBlock);

      const pastedRootId = realBlock[0].id;
      const rootName = realBlock[0].name || '';
      const childCount = realBlock.length - 1;

      WBS.selectedTaskId = pastedRootId;
      clearClipboard();
      setDirty(true);
      recomputeAndRender();

      const msg = childCount > 0
        ? window.PT.wbs_pasted_subtree.replace('{name}', rootName).replace('{n}', childCount)
        : window.PT.wbs_pasted.replace('{name}', rootName);
      showToast(msg);
      return;
    }

    // Copy mode: duplicate entire subtree with fresh IDs and remapped internal links
    const { insertIdx, parentId } = getPasteInsertionPoint(tasks);
    const idMap = new Map();
    const newTasks = clip.tasks.map((src, i) => {
      const freshId = ProjectStore.nextTempId();
      idMap.set(src.id, freshId);
      return {
        ...src,
        id: freshId,
        parent_id: i === 0 ? parentId : idMap.get(src.parent_id),
      };
    });

    const newLinks = clip.links
      .filter((lk) => idMap.has(lk.predecessor_id) && idMap.has(lk.successor_id))
      .map((lk) => ({
        id: ProjectStore.nextTempId(),
        predecessor_id: idMap.get(lk.predecessor_id),
        successor_id: idMap.get(lk.successor_id),
        type: lk.type,
        lag_days: lk.lag_days,
      }));

    tasks.splice(insertIdx, 0, ...newTasks);
    if (newLinks.length > 0) {
      ProjectStore.data.task_links.push(...newLinks);
    }

    const pastedRootId = newTasks[0].id;
    const rootName = newTasks[0].name || '';
    const childCount = newTasks.length - 1;

    WBS.selectedTaskId = pastedRootId;
    setDirty(true);
    recomputeAndRender();

    const msg = childCount > 0
      ? window.PT.wbs_pasted_subtree.replace('{name}', rootName).replace('{n}', childCount)
      : window.PT.wbs_pasted.replace('{name}', rootName);
    showToast(msg);
  }

  function indentSelectedTask() {
    if (!ProjectStore.data || WBS.selectedTaskId === null) return;
    const tasks = ProjectStore.data.tasks;
    const idx = findTaskIndex(WBS.selectedTaskId);
    if (idx <= 0) return;

    const task = tasks[idx];
    // Find immediately preceding sibling (same parent_id)
    let prevSiblingIdx = -1;
    for (let i = idx - 1; i >= 0; i--) {
      if (tasks[i].parent_id === task.parent_id) {
        prevSiblingIdx = i;
        break;
      }
      // Stop if we hit our own parent
      if (tasks[i].id === task.parent_id) break;
    }
    if (prevSiblingIdx === -1) return;

    const newParent = tasks[prevSiblingIdx];
    const oldParentId = task.parent_id;
    task.parent_id = newParent.id;

    // Validate that indenting does not create ancestor/descendant dependency conflict
    const check = ProjectScheduler.validateLinks(tasks, ProjectStore.data.task_links);
    if (!check.ok) {
      task.parent_id = oldParentId;
      showToast(window.PT.wbs_err_indent_link, true);
      return;
    }

    // Ensure new parent is expanded & not a milestone
    newParent.collapsed = 0;
    newParent.is_milestone = 0;

    setDirty(true);
    recomputeAndRender();
  }

  function outdentSelectedTask() {
    if (!ProjectStore.data || WBS.selectedTaskId === null) return;
    const tasks = ProjectStore.data.tasks;
    const idx = findTaskIndex(WBS.selectedTaskId);
    if (idx === -1) return;

    const task = tasks[idx];
    if (task.parent_id === null || task.parent_id === undefined) return;

    const parentIdx = findTaskIndex(task.parent_id);
    if (parentIdx === -1) return;
    const parentTask = tasks[parentIdx];

    // Extract this task's subtree and move it right after old parent's remaining subtree
    const myRange = getSubtreeRange(tasks, idx);
    const parentRange = getSubtreeRange(tasks, parentIdx);

    const movedBlock = tasks.splice(myRange.start, myRange.end - myRange.start + 1);
    movedBlock[0].parent_id = parentTask.parent_id;

    // Insert right after parent's remaining descendants
    const newInsertPos = parentRange.end - (myRange.end - myRange.start);
    tasks.splice(newInsertPos, 0, ...movedBlock);

    setDirty(true);
    recomputeAndRender();
  }

  function moveSelectedTask(direction) {
    // direction: -1 (up) or +1 (down), swaps subtree with adjacent sibling
    if (!ProjectStore.data || WBS.selectedTaskId === null) return;
    const tasks = ProjectStore.data.tasks;
    const idx = findTaskIndex(WBS.selectedTaskId);
    if (idx === -1) return;

    const task = tasks[idx];
    const myRange = getSubtreeRange(tasks, idx);

    if (direction === -1) {
      // Find previous sibling
      let prevIdx = -1;
      for (let i = idx - 1; i >= 0; i--) {
        if (tasks[i].parent_id === task.parent_id) {
          prevIdx = i;
          break;
        }
        if (tasks[i].id === task.parent_id) break;
      }
      if (prevIdx === -1) return;
      const myBlock = tasks.splice(myRange.start, myRange.end - myRange.start + 1);
      tasks.splice(prevIdx, 0, ...myBlock);
    } else {
      // Next sibling starts right after myRange.end
      const nextIdx = myRange.end + 1;
      if (nextIdx >= tasks.length || tasks[nextIdx].parent_id !== task.parent_id) return;
      const nextRange = getSubtreeRange(tasks, nextIdx);
      const nextBlock = tasks.splice(nextRange.start, nextRange.end - nextRange.start + 1);
      tasks.splice(myRange.start, 0, ...nextBlock);
    }

    setDirty(true);
    recomputeAndRender();
  }

  function setCollapseLevel(maxExpandedLevel) {
    if (!ProjectStore.data || !ProjectStore.schedule) return;
    const meta = ProjectStore.schedule.meta;
    ProjectStore.data.tasks.forEach((t) => {
      const m = meta.get(t.id);
      if (m && m.isSummary) {
        t.collapsed = m.level >= maxExpandedLevel ? 1 : 0;
      }
    });
    recomputeAndRender();
  }

  function toggleCollapse(taskId) {
    const idx = findTaskIndex(taskId);
    if (idx === -1) return;
    ProjectStore.data.tasks[idx].collapsed = ProjectStore.data.tasks[idx].collapsed ? 0 : 1;
    recomputeAndRender();
  }

  function updatePhaseButton() {
    const btn = document.getElementById('btnToggleWbsPhase');
    if (!btn) return;
    const isTracking = WBS.phase === 'tracking';
    btn.textContent = isTracking ? window.PT.wbs_switch_to_design : window.PT.wbs_switch_to_tracking;
    btn.classList.toggle('btn--primary', isTracking);
    btn.classList.toggle('btn--ghost', !isTracking);
  }

  function syncFromStore() {
    const saved = ProjectStore.data?.project?.export_settings?.wbs_phase || 'design';
    WBS.phase = saved === 'tracking' ? 'tracking' : 'design';
    clearClipboard();
    updatePhaseButton();
  }

  // ── Render WBS Table ────────────────────────────────────────────────────
  function renderWBS() {
    const tbody = document.getElementById('wbsTbody');
    const thFloat = document.getElementById('thWbsFloat');
    const thActual = document.getElementById('thWbsActualFinish');
    const thPct = document.getElementById('thWbsPercent');
    if (!tbody || !ProjectStore.data || !ProjectStore.schedule) return;

    const isTracking = WBS.phase === 'tracking';
    if (thFloat) thFloat.style.display = WBS.showFloat ? '' : 'none';
    if (thActual) thActual.style.display = isTracking ? '' : 'none';
    if (thPct) thPct.style.display = isTracking ? '' : 'none';

    const tasks = ProjectStore.data.tasks || [];
    const resTypes = ProjectStore.data.resource_types || [];
    const sched = ProjectStore.schedule;
    const colCount = 13 + (isTracking ? 2 : 0) + (WBS.showFloat ? 1 : 0);

    if (tasks.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${colCount}" class="text-center text-muted" style="padding:32px">${escapeHtml(window.PT.wbs_empty)}</td></tr>`;
      return;
    }

    const resOptionsHtml = [
      `<option value="">—</option>`,
      ...resTypes.map((r) => `<option value="${r.id}">${escapeHtml(r.name)}</option>`),
    ].join('');

    const rowsHtml = [];
    for (const t of tasks) {
      const r = sched.results.get(t.id);
      if (!r || !r.visible) continue;

      const isSel = t.id === WBS.selectedTaskId;
      const isCrit = WBS.showCritical && r.isCritical;
      const isSummary = r.isSummary;
      const isMs = !isSummary && !!t.is_milestone;
      const levelClass = `wbs-level-${Math.min(r.level, 4)}`;
      const indentPx = (r.level - 1) * 14;

      const rowClasses = ['wbs-row', levelClass];
      if (isSel) rowClasses.push('wbs-row--selected');
      if (isSummary) rowClasses.push('wbs-row--summary');
      if (isMs) rowClasses.push('wbs-row--milestone');
      if (isCrit && !isSummary) rowClasses.push('wbs-row--critical');
      if (WBS.clipboard && WBS.clipboard.mode === 'cut' && WBS.clipboard.sourceIds.has(t.id)) {
        rowClasses.push('wbs-row--cut');
      }

      // Toggle button for summary, spacer for leaf
      const toggleHtml = isSummary
        ? `<button type="button" class="wbs-collapse-btn" data-action="toggle" title="${escapeHtml(window.PT.wbs_toggle_collapse)}">${t.collapsed ? '▶' : '▼'}</button>`
        : `<span class="wbs-collapse-spacer"></span>`;

      const msIcon = isMs ? `<span class="wbs-ms-diamond" title="Milestone">◆</span>` : '';
      const overdueIcon = r.isOverdue ? `<span class="wbs-overdue-icon" title="${escapeHtml(window.PT.wbs_overdue_tip)}">⚠️</span>` : '';
      const pinIcon = (!isSummary && t.manual_start) ? `<span class="wbs-pin-icon" title="${escapeHtml(window.PT.wbs_manual_start_tip)}">📌</span>` : '';

      const floatCell = WBS.showFloat
        ? `<td class="wbs-td-num ${r.totalFloat <= 0 ? 'wbs-float-zero' : ''}">${r.totalFloat}</td>`
        : '';

      const hasNote = !!(t.note && t.note.trim());

      rowsHtml.push(`
        <tr class="${rowClasses.join(' ')}" data-task-id="${t.id}">
          <td class="wbs-td-id">${r.rowNum}</td>
          <td class="wbs-td-wbs">${escapeHtml(r.wbs)}</td>
          <td class="wbs-td-note">
            <button type="button" class="wbs-note-btn ${hasNote ? 'wbs-note-btn--has' : ''}" data-action="note" title="${escapeHtml(hasNote ? t.note : window.PT.wbs_note_add)}">📝</button>
          </td>
          <td class="wbs-td-name">
            <div class="wbs-name-cell" style="padding-left:${indentPx}px">
              ${toggleHtml}
              ${msIcon}
              <div class="wbs-name-marquee-wrap">
                <input type="text" class="wbs-cell-input wbs-name-input" data-field="name" value="${escapeHtml(t.name)}" title="${escapeHtml(t.name)}">
                <span class="wbs-name-marquee-text" aria-hidden="true"></span>
              </div>
              ${overdueIcon}
            </div>
          </td>
          <td class="wbs-td-dur">
            ${isSummary || isMs
              ? `<span class="wbs-readonly-val">${r.duration}</span>`
              : `<input type="number" class="wbs-cell-input wbs-num-input" data-field="duration" min="1" step="1" value="${r.duration}">`
            }
          </td>
          <td class="wbs-td-date">
            ${isSummary
              ? `<span class="wbs-readonly-val">${escapeHtml(formatDisplayDate(r.startStr))}</span>`
              : `<div class="wbs-date-wrap">${pinIcon}<input type="date" class="wbs-cell-input wbs-date-input" data-field="manual_start" value="${escapeHtml(r.startStr)}"></div>`
            }
          </td>
          <td class="wbs-td-date">
            ${isSummary || isMs
              ? `<span class="wbs-readonly-val">${escapeHtml(formatDisplayDate(r.plannedFinishStr))}</span>`
              : `<input type="date" class="wbs-cell-input wbs-date-input" data-field="planned_finish" value="${escapeHtml(r.plannedFinishStr)}">`
            }
          </td>
          ${isTracking ? `
          <td class="wbs-td-date">
            ${isSummary
              ? `<span class="wbs-readonly-val">${r.effectiveFinishStr !== r.plannedFinishStr ? escapeHtml(formatDisplayDate(r.effectiveFinishStr)) : '—'}</span>`
              : `<input type="date" class="wbs-cell-input wbs-date-input ${r.isDelayed ? 'wbs-date-delayed' : ''}" data-field="actual_finish" value="${escapeHtml(t.actual_finish || '')}">`
            }
          </td>
          <td class="wbs-td-pct">
            ${isSummary
              ? `<span class="wbs-readonly-val">${r.percentComplete}%</span>`
              : `<input type="number" class="wbs-cell-input wbs-num-input" data-field="percent_complete" min="0" max="100" step="5" value="${r.percentComplete}">`
            }
          </td>` : ''}
          <td class="wbs-td-pred">
            <input type="text" class="wbs-cell-input wbs-pred-input" data-field="predecessors" value="${escapeHtml(r.predecessorsStr)}" placeholder="e.g. 1FS+2">
          </td>
          <td class="wbs-td-res">
            ${isSummary || isMs
              ? `<span class="wbs-readonly-val text-muted">—</span>`
              : `<select class="wbs-cell-select" data-field="resource_type_id" data-selected="${t.resource_type_id ?? ''}">${resOptionsHtml}</select>`
            }
          </td>
          <td class="wbs-td-rname">
            ${isSummary
              ? `<span class="wbs-readonly-val text-muted">—</span>`
              : `<input type="text" class="wbs-cell-input" data-field="resource_name" value="${escapeHtml(t.resource_name || '')}">`
            }
          </td>
          <td class="wbs-td-units">
            ${isSummary || isMs
              ? `<span class="wbs-readonly-val text-muted">—</span>`
              : `<input type="number" class="wbs-cell-input wbs-num-input" data-field="units" min="0" step="0.5" value="${t.units ?? 1}">`
            }
          </td>
          <td class="wbs-td-ms">
            ${isSummary
              ? `<span class="text-muted">—</span>`
              : `<input type="checkbox" class="wbs-ms-check" data-field="is_milestone" ${isMs ? 'checked' : ''}>`
            }
          </td>
          ${floatCell}
          <td class="wbs-td-del">
            <button type="button" class="wbs-del-btn" data-action="delete" title="${escapeHtml(window.PT.wbs_delete_task)}">&times;</button>
          </td>
        </tr>
      `);
    }

    tbody.innerHTML = rowsHtml.join('');

    // Set selected value for each resource_type <select>
    tbody.querySelectorAll('select[data-field="resource_type_id"]').forEach((sel) => {
      sel.value = sel.dataset.selected || '';
    });

    bindRowEvents(tbody);
  }

  function bindRowEvents(tbody) {
    // Row selection on mousedown/click
    tbody.querySelectorAll('tr.wbs-row').forEach((tr) => {
      const taskId = parseInt(tr.dataset.taskId, 10);

      tr.addEventListener('mousedown', () => {
        if (WBS.selectedTaskId !== taskId) {
          WBS.selectedTaskId = taskId;
          tbody.querySelectorAll('tr.wbs-row--selected').forEach((el) => el.classList.remove('wbs-row--selected'));
          tr.classList.add('wbs-row--selected');
        }
      });

      // Collapse toggle
      const toggleBtn = tr.querySelector('[data-action="toggle"]');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleCollapse(taskId);
        });
      }

      // Note button
      const noteBtn = tr.querySelector('[data-action="note"]');
      if (noteBtn) {
        noteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openNoteModal(taskId);
        });
      }

      // Per-row delete button
      const delBtn = tr.querySelector('[data-action="delete"]');
      if (delBtn) {
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteTaskById(taskId);
        });
      }

      // Tab / Shift+Tab for Indent / Outdent inside name input + Hover Marquee
      const nameInput = tr.querySelector('.wbs-name-input');
      const marqueeWrap = tr.querySelector('.wbs-name-marquee-wrap');
      const marqueeSpan = tr.querySelector('.wbs-name-marquee-text');
      if (nameInput && marqueeWrap && marqueeSpan) {
        nameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            WBS.selectedTaskId = taskId;
            if (e.shiftKey) {
              outdentSelectedTask();
            } else {
              indentSelectedTask();
            }
          }
        });

        marqueeWrap.addEventListener('mouseenter', () => {
          if (document.activeElement === nameInput) return;
          const overflow = nameInput.scrollWidth - nameInput.clientWidth;
          if (overflow > 4) {
            marqueeSpan.textContent = nameInput.value;
            marqueeWrap.style.setProperty('--marquee-shift', `-${overflow + 14}px`);
            marqueeWrap.style.setProperty('--marquee-dur', `${Math.max(2.6, (overflow / 42) * 2).toFixed(2)}s`);
            marqueeWrap.classList.add('wbs-name-marquee--active');
          }
        });

        const stopMarquee = () => {
          marqueeWrap.classList.remove('wbs-name-marquee--active');
        };
        marqueeWrap.addEventListener('mouseleave', stopMarquee);
        nameInput.addEventListener('focus', stopMarquee);
      }

      // Field change handlers & Enter-to-next-row-name navigation
      tr.querySelectorAll('[data-field]').forEach((el) => {
        const field = el.dataset.field;
        const evt = (field === 'name' || field === 'resource_name') ? 'input' : 'change';
        el.addEventListener(evt, () => handleFieldEdit(taskId, field, el));

        if (el.tagName === 'INPUT' && el.type !== 'checkbox') {
          el.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
            e.preventDefault();

            const nextTr = tr.nextElementSibling;
            const nextTaskId = nextTr && nextTr.dataset.taskId
              ? parseInt(nextTr.dataset.taskId, 10)
              : null;

            // Commit pending change if this field saves on 'change'
            if (evt === 'change') {
              el.blur();
            }

            if (nextTaskId !== null) {
              WBS.selectedTaskId = nextTaskId;
              const liveTbody = document.getElementById('wbsTbody');
              if (liveTbody) {
                liveTbody.querySelectorAll('tr.wbs-row--selected').forEach((row) => row.classList.remove('wbs-row--selected'));
                const targetTr = liveTbody.querySelector(`tr[data-task-id="${nextTaskId}"]`);
                if (targetTr) {
                  targetTr.classList.add('wbs-row--selected');
                  const targetName = targetTr.querySelector('.wbs-name-input');
                  if (targetName) {
                    targetName.focus();
                    targetName.select();
                  }
                }
              }
            }
          });
        }
      });
    });
  }

  function handleFieldEdit(taskId, field, el) {
    const idx = findTaskIndex(taskId);
    if (idx === -1) return;
    const task = ProjectStore.data.tasks[idx];
    const sched = ProjectStore.schedule;
    const res = sched?.results?.get(taskId);

    if (field === 'name') {
      task.name = el.value;
      el.title = el.value;
      setDirty(true);
      if (window.ProjectGantt) window.ProjectGantt.render();
      if (window.ProjectMilestones) window.ProjectMilestones.render();
      return; // Avoid re-rendering WBS DOM on every keystroke so cursor stays put
    }

    if (field === 'resource_name') {
      task.resource_name = el.value;
      setDirty(true);
      if (window.ProjectGantt) window.ProjectGantt.render();
      return;
    }

    if (field === 'duration') {
      const val = Math.max(1, parseInt(el.value, 10) || 1);
      task.duration = val;
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'manual_start') {
      task.manual_start = el.value || '';
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'planned_finish') {
      if (!el.value || !res) {
        recomputeAndRender();
        return;
      }
      const targetIdx = ProjectScheduler.parseDateStr(el.value);
      if (targetIdx === null || targetIdx < res.startIdx) {
        showToast(window.PT.wbs_err_finish_before_start, true);
        recomputeAndRender();
        return;
      }
      const newDur = Math.max(1, sched.cal.workdaysInclusive(res.startIdx, targetIdx));
      task.duration = newDur;
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'actual_finish') {
      task.actual_finish = el.value || '';
      if (task.actual_finish) {
        // Q6: setting actual finish marks 100% complete
        task.percent_complete = 100;
      }
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'percent_complete') {
      const pct = Math.max(0, Math.min(100, parseFloat(el.value) || 0));
      task.percent_complete = pct;
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'predecessors') {
      const parsed = ProjectScheduler.parsePredecessorsString(el.value, sched.rowNumToTaskId);
      if (!parsed.ok) {
        const msg = parsed.error === 'unknown_id'
          ? window.PT.wbs_err_pred_unknown.replace('{id}', parsed.rowNum)
          : window.PT.wbs_err_pred_syntax;
        showToast(msg, true);
        el.value = res ? res.predecessorsStr : '';
        return;
      }

      // Build candidate links list replacing incoming links for this task
      const otherLinks = ProjectStore.data.task_links.filter((lk) => lk.successor_id !== taskId);
      const newIncoming = parsed.links.map((lk) => ({
        id: ProjectStore.nextTempId(),
        predecessor_id: lk.predecessor_id,
        successor_id: taskId,
        type: lk.type,
        lag_days: lk.lag_days,
      }));
      const candidateLinks = [...otherLinks, ...newIncoming];

      const validation = ProjectScheduler.validateLinks(ProjectStore.data.tasks, candidateLinks);
      if (!validation.ok) {
        let msg = window.PT.wbs_err_cycle;
        if (validation.reason === 'self_link') msg = window.PT.wbs_err_self_link;
        else if (validation.reason === 'ancestor_link') msg = window.PT.wbs_err_ancestor_link;
        showToast(msg, true);
        el.value = res ? res.predecessorsStr : '';
        return;
      }

      ProjectStore.data.task_links = candidateLinks;
      setDirty(true);
      recomputeAndRender();
      return;
    }

    if (field === 'resource_type_id') {
      task.resource_type_id = el.value ? parseInt(el.value, 10) : null;
      setDirty(true);
      if (window.ProjectGantt) window.ProjectGantt.render();
      if (window.ProjectCost) {
        window.ProjectCost.renderResources();
        window.ProjectCost.renderCost();
      }
      return;
    }

    if (field === 'units') {
      const u = Math.max(0, parseFloat(el.value) || 0);
      task.units = u;
      setDirty(true);
      if (window.ProjectCost) window.ProjectCost.renderCost();
      return;
    }

    if (field === 'is_milestone') {
      task.is_milestone = el.checked ? 1 : 0;
      if (task.is_milestone) {
        task.duration = 1;
      }
      setDirty(true);
      recomputeAndRender();
      return;
    }
  }

  // ── Note Modal ──────────────────────────────────────────────────────────
  function openNoteModal(taskId) {
    const idx = findTaskIndex(taskId);
    if (idx === -1) return;
    const task = ProjectStore.data.tasks[idx];
    WBS.noteEditingTaskId = taskId;
    document.getElementById('wbsNoteModalTitle').textContent = `${window.PT.wbs_note_title} — ${task.name || ''}`;
    document.getElementById('wbsNoteTextarea').value = task.note || '';
    document.getElementById('modalWbsNote').removeAttribute('hidden');
    document.getElementById('wbsNoteTextarea').focus();
  }

  function saveNoteModal() {
    if (WBS.noteEditingTaskId !== null) {
      const idx = findTaskIndex(WBS.noteEditingTaskId);
      if (idx !== -1) {
        const val = document.getElementById('wbsNoteTextarea').value;
        if (ProjectStore.data.tasks[idx].note !== val) {
          ProjectStore.data.tasks[idx].note = val;
          setDirty(true);
          renderWBS();
        }
      }
    }
    closeNoteModal();
  }

  function closeNoteModal() {
    WBS.noteEditingTaskId = null;
    document.getElementById('modalWbsNote').setAttribute('hidden', '');
  }

  // Expose to workspace.js & future modules
  window.ProjectWBS = {
    init: initWBS,
    syncFromStore,
    recomputeAndRender,
  };
})();

// workspace.js — Single-page project workspace state, dirty tracking, save/discard, and Info/Calendar tab

const ProjectStore = {
  projectId: null,
  data: null, // { project, calendar_exceptions, resource_types, tasks, task_links }
  isDirty: false,
  tempIdSeq: -1,

  nextTempId() {
    return this.tempIdSeq--;
  },
};

const baseDocTitle = document.title;

document.addEventListener('DOMContentLoaded', () => {
  const root = document.getElementById('projectWorkspace');
  if (!root) return;
  ProjectStore.projectId = parseInt(root.dataset.projectId, 10);

  setupTabs();
  setupToolbar();
  setupTitleMarqueeObserver();
  setupInfoForm();
  setupExceptionsForm();
  setupUnsavedGuard();
  if (window.ProjectGantt) window.ProjectGantt.init();
  if (window.ProjectMilestones) window.ProjectMilestones.init();
  if (window.ProjectCost) window.ProjectCost.init();
  if (window.ProjectWBS) window.ProjectWBS.init();
  if (window.ProjectExport) window.ProjectExport.init();

  loadProjectFromServer();
});

// ── Tabs ──────────────────────────────────────────────────────────────────
function setupTabs() {
  const tabs = document.querySelectorAll('.proj-tab');
  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      tabs.forEach((b) => b.classList.toggle('proj-tab--active', b === btn));
      document.querySelectorAll('.proj-tab-panel').forEach((panel) => {
        panel.hidden = panel.id !== `panel-${target}`;
      });
    });
  });
}

// ── Toolbar & Dirty State ─────────────────────────────────────────────────
function setupToolbar() {
  document.getElementById('btnSaveProject').addEventListener('click', saveProjectToServer);
  document.getElementById('btnDiscardProject').addEventListener('click', discardChanges);

  // Ctrl/Cmd + S shortcut
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (ProjectStore.isDirty) {
        saveProjectToServer();
      }
    }
  });
}

function setDirty(dirty) {
  ProjectStore.isDirty = dirty;
  const badge = document.getElementById('wsDirtyBadge');
  const btnSave = document.getElementById('btnSaveProject');
  const btnDiscard = document.getElementById('btnDiscardProject');

  if (dirty) {
    badge.removeAttribute('hidden');
    btnSave.disabled = false;
    btnSave.classList.add('btn--save-dirty');
    btnDiscard.disabled = false;
    document.title = `● ${ProjectStore.data?.project?.name || ''} — ${baseDocTitle.split('—').pop().trim()}`;
  } else {
    badge.setAttribute('hidden', '');
    btnSave.disabled = true;
    btnSave.classList.remove('btn--save-dirty');
    btnDiscard.disabled = true;
    const pname = ProjectStore.data?.project?.name;
    document.title = pname ? `${pname} — ${baseDocTitle.split('—').pop().trim()}` : baseDocTitle;
  }
  updateProjectTitleMarquee();
}

function updateProjectTitleMarquee() {
  const wrap = document.getElementById('wsProjectTitleWrap');
  const titleEl = document.getElementById('wsProjectTitle');
  if (!wrap || !titleEl) return;

  titleEl.classList.remove('proj-title--marquee');
  const overflow = titleEl.scrollWidth - wrap.clientWidth;
  if (overflow > 2) {
    const dur = Math.max(4.5, (overflow / 35) * 2.4 + 2.0);
    titleEl.style.setProperty('--title-marquee-shift', `-${overflow + 12}px`);
    titleEl.style.setProperty('--title-marquee-dur', `${dur.toFixed(2)}s`);
    titleEl.classList.add('proj-title--marquee');
  } else {
    titleEl.style.removeProperty('--title-marquee-shift');
    titleEl.style.removeProperty('--title-marquee-dur');
  }
}

function setupTitleMarqueeObserver() {
  const topbar = document.querySelector('.proj-topbar');
  if (topbar && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => updateProjectTitleMarquee());
    ro.observe(topbar);
  }
  window.addEventListener('resize', updateProjectTitleMarquee);
  requestAnimationFrame(updateProjectTitleMarquee);
}

function setupUnsavedGuard() {
  window.addEventListener('beforeunload', (e) => {
    if (ProjectStore.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  const backBtn = document.getElementById('btnBackToList');
  if (backBtn) {
    backBtn.addEventListener('click', (e) => {
      if (ProjectStore.isDirty && !confirm(window.PT.unsaved_leave)) {
        e.preventDefault();
      }
    });
  }
}

// ── Load / Save / Discard ─────────────────────────────────────────────────
async function loadProjectFromServer() {
  try {
    const res = await fetch(`/projects/api/${ProjectStore.projectId}`);
    if (!res.ok) throw new Error(window.PT.load_failed);
    ProjectStore.data = await res.json();
    renderAll();
    setDirty(false);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function saveProjectToServer() {
  const p = ProjectStore.data?.project;
  if (!p || !p.name.trim()) {
    showToast(window.PT.name_required, true);
    return;
  }
  if (!p.start_date) {
    showToast(window.PT.invalid_data, true);
    return;
  }

  const btnSave = document.getElementById('btnSaveProject');
  btnSave.disabled = true;
  try {
    const res = await fetch(`/projects/api/${ProjectStore.projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ProjectStore.data),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || window.PT.save_failed);
    ProjectStore.data = result;
    renderAll();
    setDirty(false);
    showToast(window.PT.saved_ok, false);
  } catch (err) {
    btnSave.disabled = false;
    showToast(err.message, true);
  }
}

function discardChanges() {
  if (!ProjectStore.isDirty) return;
  if (!confirm(window.PT.discard_confirm)) return;
  loadProjectFromServer();
}

// ── Render All ────────────────────────────────────────────────────────────
function renderAll() {
  if (!ProjectStore.data) return;
  const p = ProjectStore.data.project;

  const titleEl = document.getElementById('wsProjectTitle');
  titleEl.textContent = p.name;
  titleEl.title = p.name;
  updateProjectTitleMarquee();
  document.getElementById('infoName').value = p.name || '';
  document.getElementById('infoStartDate').value = p.start_date || '';
  document.getElementById('infoCurrency').value = p.currency || 'USD';
  document.getElementById('infoDaysPerMonth').value = p.days_per_month ?? 22;

  const bits = (p.work_weekdays || '1111100').padEnd(7, '0');
  document.querySelectorAll('#infoWeekdays input[type="checkbox"]').forEach((cb) => {
    const idx = parseInt(cb.value, 10);
    cb.checked = bits[idx] === '1';
  });

  renderExceptions();
  if (window.ProjectGantt) window.ProjectGantt.syncFromStore();
  if (window.ProjectMilestones) window.ProjectMilestones.syncFromStore();
  if (window.ProjectWBS) {
    window.ProjectWBS.syncFromStore();
    window.ProjectWBS.recomputeAndRender();
  }
  if (window.ProjectCost) {
    window.ProjectCost.syncFromStore();
    window.ProjectCost.renderResources();
    window.ProjectCost.renderCost();
  }
}

// ── Project Info Form Bindings ────────────────────────────────────────────
function setupInfoForm() {
  const nameEl = document.getElementById('infoName');
  const startEl = document.getElementById('infoStartDate');
  const currEl = document.getElementById('infoCurrency');
  const dpmEl = document.getElementById('infoDaysPerMonth');
  const wdEl = document.getElementById('infoWeekdays');

  nameEl.addEventListener('input', () => {
    if (!ProjectStore.data) return;
    ProjectStore.data.project.name = nameEl.value;
    const titleEl = document.getElementById('wsProjectTitle');
    titleEl.textContent = nameEl.value.trim() || '—';
    titleEl.title = nameEl.value.trim();
    updateProjectTitleMarquee();
    setDirty(true);
  });

  startEl.addEventListener('change', () => {
    if (!ProjectStore.data) return;
    ProjectStore.data.project.start_date = startEl.value;
    setDirty(true);
    if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
  });

  currEl.addEventListener('input', () => {
    if (!ProjectStore.data) return;
    ProjectStore.data.project.currency = currEl.value.trim() || 'USD';
    setDirty(true);
    if (window.ProjectCost) {
      window.ProjectCost.renderResources();
      window.ProjectCost.renderCost();
    }
  });

  dpmEl.addEventListener('input', () => {
    if (!ProjectStore.data) return;
    const v = parseFloat(dpmEl.value);
    if (!isNaN(v) && v > 0) {
      ProjectStore.data.project.days_per_month = v;
      setDirty(true);
      if (window.ProjectCost) window.ProjectCost.renderCost();
    }
  });

  wdEl.addEventListener('change', () => {
    if (!ProjectStore.data) return;
    const bits = ['0', '0', '0', '0', '0', '0', '0'];
    wdEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      const idx = parseInt(cb.value, 10);
      if (idx >= 0 && idx < 7) bits[idx] = cb.checked ? '1' : '0';
    });
    const str = bits.join('');
    ProjectStore.data.project.work_weekdays = str;

    // Auto-suggest days_per_month: 5 workdays -> 22, 6 workdays -> 26
    const workCount = bits.filter((b) => b === '1').length;
    if (workCount === 5) {
      ProjectStore.data.project.days_per_month = 22;
      dpmEl.value = 22;
    } else if (workCount === 6) {
      ProjectStore.data.project.days_per_month = 26;
      dpmEl.value = 26;
    }

    setDirty(true);
    if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
  });
}

// ── Calendar Exceptions ───────────────────────────────────────────────────
function setupExceptionsForm() {
  const startEl = document.getElementById('excStartDate');
  const endEl = document.getElementById('excEndDate');

  // Auto-fill end_date when start_date is picked and end_date is empty or earlier
  startEl.addEventListener('change', () => {
    if (!endEl.value || endEl.value < startEl.value) {
      endEl.value = startEl.value;
    }
  });

  document.getElementById('btnAddException').addEventListener('click', () => {
    if (!ProjectStore.data) return;
    const s = startEl.value;
    const e = endEl.value || s;
    const type = document.getElementById('excType').value;
    const note = document.getElementById('excNote').value.trim();

    if (!s || e < s) {
      showToast(window.PT.exc_invalid_dates, true);
      return;
    }

    ProjectStore.data.calendar_exceptions.push({
      id: ProjectStore.nextTempId(),
      start_date: s,
      end_date: e,
      type,
      note,
    });
    ProjectStore.data.calendar_exceptions.sort((a, b) => a.start_date.localeCompare(b.start_date));

    startEl.value = '';
    endEl.value = '';
    document.getElementById('excNote').value = '';
    renderExceptions();
    setDirty(true);
    if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
  });
}

function renderExceptions() {
  const tbody = document.getElementById('exceptionsTbody');
  const list = ProjectStore.data?.calendar_exceptions || [];

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted">${escapeHtml(window.PT.exc_empty)}</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map((exc, idx) => {
    const range = exc.start_date === exc.end_date
      ? exc.start_date
      : `${exc.start_date} ~ ${exc.end_date}`;
    const isHoliday = exc.type === 'holiday';
    const badgeClass = isHoliday ? 'exc-badge--holiday' : 'exc-badge--workday';
    const badgeLabel = isHoliday ? window.PT.exc_holiday : window.PT.exc_workday;
    return `
      <tr>
        <td>${escapeHtml(range)}</td>
        <td><span class="exc-badge ${badgeClass}">${escapeHtml(badgeLabel)}</span></td>
        <td>${escapeHtml(exc.note || '—')}</td>
        <td style="text-align:right">
          <button type="button" class="btn btn--danger btn--sm" onclick="removeException(${idx})">&times;</button>
        </td>
      </tr>
    `;
  }).join('');
}

function removeException(index) {
  if (!ProjectStore.data) return;
  ProjectStore.data.calendar_exceptions.splice(index, 1);
  renderExceptions();
  setDirty(true);
  if (window.ProjectWBS) window.ProjectWBS.recomputeAndRender();
}

// ── Helpers ───────────────────────────────────────────────────────────────
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimer = null;
function showToast(msg, isError = false) {
  let el = document.getElementById('projToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'projToast';
    document.body.appendChild(el);
  }
  el.className = isError ? 'proj-toast proj-toast--error' : 'proj-toast';
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.display = 'none';
  }, 2600);
}

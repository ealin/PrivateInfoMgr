// list.js — Project list page controller

let cachedProjects = [];

document.addEventListener('DOMContentLoaded', () => {
  const btnNew = document.getElementById('btnNewProject');
  if (btnNew) {
    btnNew.addEventListener('click', openCreateModal);
  }

  const btnCopy = document.getElementById('btnCopyProject');
  if (btnCopy) {
    btnCopy.addEventListener('click', () => openCopyModal(null));
  }

  const form = document.getElementById('formCreateProject');
  if (form) {
    form.addEventListener('submit', handleCreateProject);
  }

  const copyForm = document.getElementById('formCopyProject');
  if (copyForm) {
    copyForm.addEventListener('submit', handleCopyProjectSubmit);
  }

  const copySourceSel = document.getElementById('copySourceProject');
  if (copySourceSel) {
    copySourceSel.addEventListener('change', () => {
      const selProj = cachedProjects.find((p) => String(p.id) === copySourceSel.value);
      if (selProj) {
        document.getElementById('copyNewName').value = `${selProj.name} (Copy)`;
      }
    });
  }

  const btnBackupDb = document.getElementById('btnBackupProjectsDb');
  if (btnBackupDb) {
    btnBackupDb.addEventListener('click', () => {
      window.location.href = '/projects/api/backup';
    });
  }

  const btnRestoreDb = document.getElementById('btnRestoreProjectsDb');
  const restoreInput = document.getElementById('restoreProjectsFileInput');
  if (btnRestoreDb && restoreInput) {
    btnRestoreDb.addEventListener('click', () => restoreInput.click());
    restoreInput.addEventListener('change', () => handleRestoreProjectsDb(restoreInput));
  }

  // Auto-update days_per_month when weekday checkboxes change in create modal
  const wdContainer = document.getElementById('newProjWeekdays');
  if (wdContainer) {
    wdContainer.addEventListener('change', () => {
      const daysInput = document.getElementById('newProjDaysPerMonth');
      const suggested = suggestDaysPerMonth(readWeekdayBits(wdContainer));
      if (suggested !== null && daysInput) {
        daysInput.value = suggested;
      }
    });
  }

  loadProjects();
});

function readWeekdayBits(container) {
  const boxes = container.querySelectorAll('input[type="checkbox"]');
  const bits = ['0', '0', '0', '0', '0', '0', '0'];
  boxes.forEach((cb) => {
    const idx = parseInt(cb.value, 10);
    if (idx >= 0 && idx < 7) {
      bits[idx] = cb.checked ? '1' : '0';
    }
  });
  return bits.join('');
}

function suggestDaysPerMonth(weekdayBits) {
  const count = weekdayBits.split('').filter((c) => c === '1').length;
  if (count === 5) return 22;
  if (count === 6) return 26;
  return null;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function loadProjects() {
  const grid = document.getElementById('projectsGrid');
  try {
    const res = await fetch('/projects/api/list');
    if (!res.ok) throw new Error(window.PT.load_failed);
    cachedProjects = await res.json();
    renderProjects(cachedProjects);
  } catch (err) {
    grid.innerHTML = `<div class="proj-empty" style="grid-column:1/-1;color:#f08080">${escapeHtml(err.message)}</div>`;
  }
}

function renderProjects(list) {
  const grid = document.getElementById('projectsGrid');
  const btnCopy = document.getElementById('btnCopyProject');
  if (btnCopy) {
    btnCopy.disabled = !list || list.length === 0;
  }
  if (!list || list.length === 0) {
    grid.innerHTML = `<div class="proj-empty" style="grid-column:1/-1">${escapeHtml(window.PT.empty_list)}</div>`;
    return;
  }

  grid.innerHTML = list.map((p) => {
    const taskLabel = window.PT.task_count.replace('{n}', p.task_count ?? 0);
    return `
      <div class="proj-card">
        <div class="proj-card-title">${escapeHtml(p.name)}</div>
        <div class="proj-card-meta">
          <span>${escapeHtml(window.PT.start_date)}：${escapeHtml(p.start_date)}</span>
          <span>${escapeHtml(taskLabel)}</span>
          <span style="color:var(--text3)">${escapeHtml(window.PT.updated_at)}：${escapeHtml(p.updated_at || '')}</span>
        </div>
        <div class="proj-card-actions">
          <a href="/projects/${p.id}" class="btn btn--primary btn--sm" style="text-decoration:none;flex:1">${escapeHtml(window.PT.open)}</a>
          <button type="button" class="btn btn--ghost btn--sm" onclick="openCopyModal(${p.id})">${escapeHtml(window.PT.copy)}</button>
          <button type="button" class="btn btn--danger btn--sm" onclick="deleteProject(${p.id}, '${escapeHtml(p.name).replace(/'/g, "\\'")}')">${escapeHtml(window.PT.delete)}</button>
        </div>
      </div>
    `;
  }).join('');
}

function openCreateModal() {
  const modal = document.getElementById('modalCreateProject');
  const form = document.getElementById('formCreateProject');
  form.reset();

  // Default start date to today
  document.getElementById('newProjStartDate').value = new Date().toISOString().split('T')[0];
  document.getElementById('newProjCurrency').value = 'USD';
  document.getElementById('newProjDaysPerMonth').value = 22;

  // Populate copy-rates dropdown from existing projects
  const sel = document.getElementById('newProjCopyRates');
  sel.innerHTML = `<option value="">${escapeHtml(window.PT.no_copy_rates)}</option>`;
  cachedProjects.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    sel.appendChild(opt);
  });

  modal.removeAttribute('hidden');
  document.getElementById('newProjName').focus();
}

function closeCreateModal() {
  const modal = document.getElementById('modalCreateProject');
  modal.setAttribute('hidden', '');
}

async function handleCreateProject(e) {
  e.preventDefault();
  const wdContainer = document.getElementById('newProjWeekdays');
  const payload = {
    name: document.getElementById('newProjName').value.trim(),
    start_date: document.getElementById('newProjStartDate').value,
    currency: document.getElementById('newProjCurrency').value.trim() || 'USD',
    work_weekdays: readWeekdayBits(wdContainer),
    days_per_month: parseFloat(document.getElementById('newProjDaysPerMonth').value) || 22,
    copy_rates_from_id: document.getElementById('newProjCopyRates').value || null,
  };

  if (!payload.name) {
    alert(window.PT.name_required);
    return;
  }

  try {
    const res = await fetch('/projects/api/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || window.PT.save_failed);
    closeCreateModal();
    window.location.href = `/projects/${data.id}`;
  } catch (err) {
    alert(err.message);
  }
}

function openCopyModal(preselectId) {
  if (!cachedProjects || cachedProjects.length === 0) return;
  const sel = document.getElementById('copySourceProject');
  sel.innerHTML = '';
  cachedProjects.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    sel.appendChild(opt);
  });

  if (preselectId !== null && preselectId !== undefined) {
    sel.value = String(preselectId);
  }
  const chosen = cachedProjects.find((p) => String(p.id) === sel.value) || cachedProjects[0];
  const nameInput = document.getElementById('copyNewName');
  nameInput.value = chosen ? `${chosen.name} (Copy)` : '';
  document.getElementById('copyClearProgress').checked = false;

  document.getElementById('modalCopyProject').removeAttribute('hidden');
  nameInput.focus();
  nameInput.select();
}

function closeCopyModal() {
  document.getElementById('modalCopyProject').setAttribute('hidden', '');
}

async function handleCopyProjectSubmit(e) {
  e.preventDefault();
  const sourceId = document.getElementById('copySourceProject').value;
  const newName = document.getElementById('copyNewName').value.trim();
  const clearProgress = document.getElementById('copyClearProgress').checked;

  if (!sourceId || !newName) {
    alert(window.PT.name_required);
    return;
  }

  try {
    const res = await fetch(`/projects/api/${sourceId}/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName, clear_progress: clearProgress }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || window.PT.save_failed);
    closeCopyModal();
    loadProjects();
  } catch (err) {
    alert(err.message);
  }
}

async function deleteProject(id, name) {
  const msg = window.PT.confirm_delete.replace('{name}', name);
  if (!confirm(msg)) return;
  try {
    const res = await fetch(`/projects/api/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || window.PT.delete_failed);
    loadProjects();
  } catch (err) {
    alert(err.message);
  }
}

async function handleRestoreProjectsDb(input) {
  if (!input.files || input.files.length === 0) return;
  const file = input.files[0];

  if (!confirm(window.PT.backup_restore_confirm)) {
    input.value = '';
    return;
  }

  const btn = document.getElementById('btnRestoreProjectsDb');
  const origText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = window.PT.loading;
  }

  try {
    const fd = new FormData();
    fd.append('backup_file', file);
    const res = await fetch('/projects/api/restore', {
      method: 'POST',
      body: fd,
    });
    const data = await res.json();
    if (res.ok && data.success) {
      alert(data.message);
      loadProjects();
    } else {
      alert(data.error || window.PT.backup_restore_failed);
    }
  } catch (err) {
    alert(`${window.PT.backup_restore_failed} ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
    input.value = '';
  }
}

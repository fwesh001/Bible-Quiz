(function () {
  // Same-origin by default, including custom local ports.
  const API_BASE = document.querySelector('meta[name="quiz-api-base"]')?.content.trim().replace(/\/$/, '') || '';
  const body = document.getElementById('questions-body');
  const reportsBody = document.getElementById('reports-body');
  const feedbackBody = document.getElementById('feedback-body');
  const btnRefresh = document.getElementById('btn-refresh');
  const btnRefreshReports = document.getElementById('btn-refresh-reports');
  const btnRefreshFeedback = document.getElementById('btn-refresh-feedback');
  const btnApproveSelected = document.getElementById('btn-approve-selected');
  const btnDeleteSelected = document.getElementById('btn-delete-selected');
  const selectAllBox = document.getElementById('select-all');
  const btnBack = document.getElementById('btn-back');
  const loginSection = document.getElementById('login');
  const pwdInput = document.getElementById('adminPassword');
  const btnDoLogin = document.getElementById('btn-do-login');
  const loginMsg = document.getElementById('login-msg');

  // Search Tab Elements
  const searchBody = document.getElementById('search-body');
  const searchInput = document.getElementById('search-input');
  const searchStatus = document.getElementById('search-status');
  const searchCategory = document.getElementById('search-category');
  const searchStats = document.getElementById('search-stats');
  const btnSearchRefresh = document.getElementById('btn-search-refresh');

  let allQuestions = []; // Combined pool for search

  function getAdminKey() {
    return sessionStorage.getItem('adminKey') || null;
  }

  // Local toast helper (mirrors main app)
  function showToast(message, type = 'info', timeout = 3500) {
    try {
      // Try to find toast container on page, otherwise create minimal toast using alert fallback
      let container = document.getElementById('toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container';
        container.setAttribute('role', 'status');
        document.body.appendChild(container);
      }
      const t = document.createElement('div');
      t.className = 'toast ' + (type || 'info');
      t.textContent = message;
      container.appendChild(t);
      const removeAfter = Math.max(800, timeout);
      setTimeout(() => {
        t.style.animation = 'toast-out 240ms ease-in forwards';
        setTimeout(() => { try { container.removeChild(t); } catch (e) { } }, 260);
      }, removeAfter);
    } catch (e) { try { alert(message); } catch (e) { } }
  }

  function setAdminKey(k) {
    if (k) sessionStorage.setItem('adminKey', k);
    else sessionStorage.removeItem('adminKey');
  }

  function showConfirm(msg) {
    const modal = document.getElementById('custom-modal');
    if (modal.open) return Promise.resolve(false);
    const trigger = document.activeElement;
    const confirm = document.getElementById('modal-confirm');
    document.getElementById('modal-msg').textContent = msg;
    const destructive = /delete/i.test(msg);
    confirm.className = destructive ? 'danger' : 'primary';
    confirm.textContent = destructive ? 'Delete' : 'Confirm';
    modal.returnValue = '';
    return new Promise(resolve => {
      modal.addEventListener('close', () => {
        if (trigger?.isConnected) trigger.focus();
        resolve(modal.returnValue === 'confirm');
      }, { once: true });
      modal.showModal();
    });
  }

  function requireAuthUI() {
    const ready = Boolean(getAdminKey());
    loginSection.hidden = ready;
    document.getElementById('admin-workspace').hidden = !ready;
  }

  const bodyMessages = new Map([[body, 5], [reportsBody, 4], [feedbackBody, 5], [searchBody, 4]]);
  function showRowsMessage(target, message) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    row.className = 'table-message';
    row.setAttribute('role', 'row');
    cell.setAttribute('role', 'cell');
    cell.colSpan = bodyMessages.get(target);
    cell.textContent = message;
    row.append(cell);
    target.replaceChildren(row);
    if (target === body) updateSelection();
  }

  function updateSelection() {
    const boxes = [...body.querySelectorAll('.q-select')];
    const selected = boxes.filter(box => box.checked).length;
    selectAllBox.disabled = boxes.length === 0;
    selectAllBox.checked = boxes.length > 0 && boxes.length === selected;
    selectAllBox.indeterminate = selected > 0 && selected < boxes.length;
    btnApproveSelected.disabled = selected === 0;
    btnDeleteSelected.disabled = selected === 0;
    document.getElementById('selection-count').textContent = selected ? `${selected} selected` : '';
  }

  function wireDisclosure(summary, details, id) {
    summary.setAttribute('role', 'row');
    details.setAttribute('role', 'row');
    for (const cell of [...summary.cells, ...details.cells]) cell.setAttribute('role', 'cell');
    details.id = id;
    const button = summary.querySelector('.expand-btn');
    button.setAttribute('aria-controls', id);
    button.setAttribute('aria-expanded', 'false');
    button.textContent = 'Details';
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') === 'true';
      details.hidden = open;
      button.setAttribute('aria-expanded', String(!open));
      button.textContent = open ? 'Details' : 'Close';
    });
  }

  function statusBadge(value, fallback) {
    const status = String(value || fallback).toUpperCase();
    const known = { PENDING: 'pending', APPROVED: 'approved', 'IN FILE': 'in-file', OPEN: 'open', RESOLVED: 'resolved' };
    const supported = Object.hasOwn(known, status);
    return `<span class="status-badge status-${supported ? known[status] : 'neutral'}">${escapeHtml(status)}</span>`;
  }

  pwdInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); btnDoLogin.click(); }
  });

  async function readAdminResponse(response, fallback) {
    if (response.status === 401) {
      setAdminKey(null);
      requireAuthUI();
      loginMsg.textContent = 'Your session ended. Sign in again.';
      throw new Error('Sign in again to continue.');
    }
    if (!response.ok) throw new Error(fallback);
    return response.json();
  }

  async function doLogin() {
    loginMsg.textContent = '';
    const pwd = pwdInput.value || '';
    if (!pwd) { loginMsg.textContent = 'Enter password'; return; }
    btnDoLogin.disabled = true;
    try {
      const res = await fetch(API_BASE + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pwd }) });
      if (!res.ok) throw new Error('Login failed');
      const j = await res.json();
      if (j.admin_key) {
        setAdminKey(j.admin_key);
        pwdInput.value = '';
        requireAuthUI();
        document.querySelector('#admin-main section:not([hidden]) h1')?.focus();
        loadQuestions();
        loadReports();
        loadFeedback();
      }
      else throw new Error(j.message || 'Invalid response');
    } catch (err) { loginMsg.textContent = err.message; }
    finally { btnDoLogin.disabled = false; }
  }

  async function loadQuestions() {
    showRowsMessage(body, 'Loading submissions…');
    try {
      const res = await fetch(API_BASE + '/admin/questions', { headers: { 'Admin-Key': getAdminKey() } });
      const list = await readAdminResponse(res, 'Failed to load questions');
      renderList(list || []);
    } catch (err) { showRowsMessage(body, err.message); }
  }

  function renderList(list, targetBody = body) {
    if (!list || list.length === 0) {
      showRowsMessage(targetBody, 'No questions found.');
      return;
    }
    targetBody.innerHTML = '';
    list.forEach(q => {
      const isApproved = (q.status || 'PENDING').toUpperCase() === 'APPROVED';
      const isFile = (q.source === 'File');

      // Summary row: shows checkbox, id, full question, status and an expand toggle
      const summary = document.createElement('tr');
      summary.className = 'q-summary';
      summary.innerHTML = `
        ${targetBody === body ? `<td data-label="Select"><input type="checkbox" aria-label="Select question ${escapeHtml(q.id)}" class="q-select" data-id="${escapeHtml(q.id)}" /></td>` : ''}
        <td data-label="ID">${escapeHtml(q.id)}</td>
        <td data-label="Question Content"><div class="q-text">${escapeHtml(q.question || '')}</div></td>
        <td data-label="Status" class="status-col">
          ${statusBadge(q.status, 'PENDING')}
        </td>
        <td data-label="Expand" class="controls">
          <button data-action="toggle" data-id="${escapeHtml(q.id)}" class="expand-btn">Details</button>
        </td>
      `;

      // Details row: hidden by default, contains the full editable fields + actions
      const details = document.createElement('tr');
      details.className = 'expanded-row';
      details.hidden = true;
      details.innerHTML = `
        <td colspan="${targetBody === body ? 5 : 4}">
          <div class="expanded-grid">
            <div class="col left">
              <label class="subtitle">Question</label>
              <textarea aria-label="Question" data-field="question" data-id="${escapeHtml(q.id)}" style="width:100%;min-height:80px" ${isFile ? 'readonly' : ''}>${escapeHtml(q.question || '')}</textarea>
              <div class="field-block"><label class="subtitle">Reference</label><input aria-label="Reference" data-field="reference" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.reference || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div class="field-block"><label class="subtitle">Fact</label><input aria-label="Fact" data-field="fact" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.fact || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
            </div>
            <div class="col right">
              <label class="subtitle">Options</label>
              <div><input aria-label="Option A" data-field="option_a" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.option_a || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div><input aria-label="Option B" data-field="option_b" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.option_b || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div><input aria-label="Option C" data-field="option_c" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.option_c || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div><input aria-label="Option D" data-field="option_d" data-id="${escapeHtml(q.id)}" value="${escapeHtml(q.option_d || '')}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div style="margin-top:8px">
                <label class="subtitle">Correct</label>
                <select aria-label="Correct option" data-field="correct_index" data-id="${escapeHtml(q.id)}" ${isFile ? 'disabled' : ''}>
                  <option value="0" ${q.correct_index == 0 ? 'selected' : ''}>A</option>
                  <option value="1" ${q.correct_index == 1 ? 'selected' : ''}>B</option>
                  <option value="2" ${q.correct_index == 2 ? 'selected' : ''}>C</option>
                  <option value="3" ${q.correct_index == 3 ? 'selected' : ''}>D</option>
                </select>
              </div>
              <div style="margin-top:8px"><label class="subtitle">Category</label><input aria-label="Scripture category" data-field="category" data-id="${escapeHtml(q.id)}" value="${escapeHtml(normalizeScriptureCategory(q.category) ?? q.category)}" style="width:100%" ${isFile ? 'readonly' : ''} /></div>
              <div class="row-actions">
                ${!isFile ? `
                  <button data-action="save" data-id="${escapeHtml(q.id)}" class="primary">Save</button>
                  ${!isApproved ? `<button data-action="approve" data-id="${escapeHtml(q.id)}" class="secondary">Approve</button>` : ''}
                  <button data-action="del" data-id="${escapeHtml(q.id)}" class="danger">Delete</button>
                ` : `<span style="font-size:12px; color:var(--text-2);">Source: questions.js</span>`}
              </div>
            </div>
          </div>
        </td>
      `;

      wireDisclosure(summary, details, `${targetBody.id}-details-${escapeHtml(q.id)}`);

      targetBody.appendChild(summary);
      targetBody.appendChild(details);
    });

    if (targetBody === body) updateSelection();

    // Attach handlers for action buttons in the whole table body
    targetBody.querySelectorAll('.expanded-row button[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = btn.dataset.id;
        const action = btn.dataset.action;
        if (action === 'save') saveQuestion(id, btn.closest('.expanded-row'));
        if (action === 'approve') approveQuestion(id);
        if (action === 'del') deleteQuestion(id);
      });
    });
  }

  async function saveQuestion(id, row) {
    const fields = collectFieldsFor(row);
    try {
      const res = await fetch(`${API_BASE}/admin/edit/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Admin-Key': getAdminKey() },
        body: JSON.stringify(fields)
      });
      await readAdminResponse(res, 'Save failed');
      showToast('Changes saved', 'success');
      const preview = row.previousElementSibling?.querySelector('.q-text');
      if (preview && fields.question) preview.textContent = fields.question;
      // If we are in search mode, we don't necessarily want to reload everything, 
      // but we should update the in-memory allQuestions if we want search to stay current.
      const q = allQuestions.find(x => String(x.id) === String(id));
      if (q) Object.assign(q, fields);
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function loadAllData() {
    if (!searchBody) return;
    showRowsMessage(searchBody, 'Loading question bank…');
    try {
      // 1. Fetch from DB
      const res = await fetch(API_BASE + '/admin/questions', { headers: { 'Admin-Key': getAdminKey() } });
      const dbData = await readAdminResponse(res, 'Failed to load questions');
      const dbQs = dbData.map(q => ({
        ...q,
        status: (q.status || 'PENDING').toUpperCase(),
        source: 'Database'
      }));

      // 2. Load from Global bibleQuestions (from questions.js)
      let fileQs = [];
      if (typeof bibleQuestions !== 'undefined') {
        fileQs = bibleQuestions.map((q, idx) => ({
          ...q,
          id: `F-${idx + 1}`,
          status: 'IN FILE',
          source: 'File',
          // Map array options to fields
          option_a: q.options ? q.options[0] : '',
          option_b: q.options ? q.options[1] : '',
          option_c: q.options ? q.options[2] : '',
          option_d: q.options ? q.options[3] : '',
          correct_index: q.correct !== undefined ? q.correct : 0
        }));
      }

      allQuestions = [...dbQs, ...fileQs];
      runSearch();
    } catch (err) {
      showRowsMessage(searchBody, err.message);
      if (!getAdminKey()) return;
      showToast('The live bank is unavailable. Showing bundled questions.', 'warning');
      if (typeof bibleQuestions !== 'undefined') {
        allQuestions = bibleQuestions.map((q, idx) => ({
          ...q, id: `F-${idx + 1}`, status: 'IN FILE', source: 'File',
          option_a: q.options ? q.options[0] : '',
          option_b: q.options ? q.options[1] : '',
          option_c: q.options ? q.options[2] : '',
          option_d: q.options ? q.options[3] : '',
          correct_index: q.correct
        }));
        runSearch();
      }
    }
  }

  function runSearch() {
    if (!searchBody) return;
    const query = (searchInput.value || '').toLowerCase().trim();
    const statusFilter = (searchStatus.value || 'ALL').toUpperCase();
    const catFilter = normalizeScriptureCategory(searchCategory.value);

    const filtered = allQuestions.filter(q => {
      // Status Filter
      if (statusFilter !== 'ALL' && (q.status || 'PENDING').toUpperCase() !== statusFilter) return false;

      // Category Filter
      if (catFilter !== SCRIPTURE_CATEGORIES.ALL && normalizeScriptureCategory(q.category) !== catFilter) return false;

      // Text Search
      if (!query) return true;
      const content = [
        q.question,
        q.option_a, q.option_b, q.option_c, q.option_d,
        q.reference,
        q.fact,
        normalizeScriptureCategory(q.category) ?? q.category
      ].join(' ').toLowerCase();

      return content.includes(query);
    });

    searchStats.textContent = `Showing ${filtered.length} of ${allQuestions.length} total questions.`;
    renderList(filtered, searchBody);
  }

  function collectFieldsFor(row) {
    const rowFields = {};
    const selectors = ['question', 'option_a', 'option_b', 'option_c', 'option_d', 'correct_index', 'category', 'reference', 'fact'];
    selectors.forEach(f => {
      const el = row.querySelector(`[data-field="${f}"]`);
      if (!el) return;
      if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') rowFields[f] = el.value;
    });
    // convert correct_index, if present, to number
    if ('correct_index' in rowFields) rowFields.correct_index = parseInt(rowFields.correct_index, 10);
    return rowFields;
  }



  function refreshQuestionViews() {
    loadQuestions();
    if (!document.getElementById('search-section').hidden) loadAllData();
  }

  async function approveQuestion(id, reload = true) {
    try {
      const res = await fetch(`${API_BASE}/admin/approve/${id}`, { method: 'POST', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Approve failed');
      const j = await res.json();
      showToast(j.message || 'Approved', 'success');
      if (reload) refreshQuestionViews();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function deleteQuestion(id, reload = true) {
    // hard delete via new DELETE endpoint
    if (reload) {
      const confirmed = await showConfirm('Are you sure you want to permanently delete this question?');
      if (!confirmed) return;
    }
    try {
      const res = await fetch(`${API_BASE}/admin/delete/${id}`, { method: 'DELETE', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Delete failed');
      const j = await res.json();
      showToast(j.message || 'Deleted', 'success');
      if (reload) refreshQuestionViews();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function approveSelected() {
    const checkboxes = Array.from(document.querySelectorAll('.q-select:checked'));
    if (checkboxes.length === 0) { showToast('No items selected', 'warning'); return; }

    const confirmed = await showConfirm(`Approve ${checkboxes.length} items?`);
    if (!confirmed) return;

    for (const cb of checkboxes) {
      const id = cb.dataset.id;
      await approveQuestion(id, false);
    }
    loadQuestions();
  }

  async function deleteSelected() {
    const checkboxes = Array.from(document.querySelectorAll('.q-select:checked'));
    if (checkboxes.length === 0) { showToast('No items selected', 'warning'); return; }

    const confirmed = await showConfirm(`Permanently delete ${checkboxes.length} items? This cannot be undone.`);
    if (!confirmed) return;

    for (const cb of checkboxes) {
      const id = cb.dataset.id;
      await deleteQuestion(id, false);
    }
    loadQuestions();
  }

  async function loadReports() {
    if (!reportsBody) return;
    showRowsMessage(reportsBody, 'Loading reports…');
    try {
      const res = await fetch(API_BASE + '/admin/reports', { headers: { 'Admin-Key': getAdminKey() } });
      const list = await readAdminResponse(res, 'Failed to load reports');
      renderReports(list || []);
    } catch (err) { showRowsMessage(reportsBody, err.message); }
  }

  async function loadFeedback() {
    if (!feedbackBody) return;
    showRowsMessage(feedbackBody, 'Loading feedback…');
    try {
      const res = await fetch(API_BASE + '/admin/feedback', { headers: { 'Admin-Key': getAdminKey() } });
      const list = await readAdminResponse(res, 'Failed to load feedback');
      renderFeedback(list || []);
    } catch (err) { showRowsMessage(feedbackBody, err.message); }
  }

  function renderReports(list) {
    if (!reportsBody) return;
    if (!list || list.length === 0) { showRowsMessage(reportsBody, 'No reports.'); return; }
    reportsBody.innerHTML = '';
    list.forEach(r => {
      const summary = document.createElement('tr');
      summary.className = 'r-summary';
      const shortQ = (r.question_text || '').length > 180 ? (r.question_text || '').slice(0, 177) + '...' : (r.question_text || 'Unknown');
      summary.innerHTML = `
        <td data-label="ID">${escapeHtml(r.id)}</td>
        <td data-label="Reported Question"><div class="q-text">${escapeHtml(shortQ)}</div></td>
        <td data-label="Status">${statusBadge(r.status, 'OPEN')}</td>
        <td data-label="Expand" class="controls"><button data-action="toggle-report" data-id="${escapeHtml(r.id)}" class="expand-btn">Details</button></td>
      `;

      const details = document.createElement('tr');
      details.className = 'expanded-row';
      details.hidden = true;
      details.innerHTML = `
        <td colspan="4">
          <div class="expanded-grid">
            <div class="col left">
              <label class="subtitle">Full Question</label>
              <div style="white-space:pre-wrap; background:transparent; color:var(--text);">${escapeHtml(r.question_text || 'Unknown')}</div>
              <div style="margin-top:12px;"><label class="subtitle">Reason</label><div style="white-space:pre-wrap; color:var(--muted);">${escapeHtml(r.reason || 'No reason')}</div></div>
            </div>
            <div class="col right">
              <label class="subtitle">Reported At</label>
              <div class="subtitle">${new Date(r.created_at).toLocaleString()}</div>
              <div class="row-actions">
                ${r.status !== 'RESOLVED' ? `<button data-action="resolve" data-id="${escapeHtml(r.id)}" class="primary">Resolve</button>` : ''}
                <button data-action="del-report" data-id="${escapeHtml(r.id)}" class="danger">Delete</button>
              </div>
            </div>
          </div>
        </td>
      `;

      // Toggle handler
      wireDisclosure(summary, details, `reports-details-${escapeHtml(r.id)}`);

      reportsBody.appendChild(summary);
      reportsBody.appendChild(details);

      // Attach action handlers for this item's buttons
      details.querySelectorAll('button[data-action]').forEach(b => {
        const act = b.dataset.action;
        const id = b.dataset.id;
        if (act === 'resolve') b.addEventListener('click', () => { window.resolveReport(id); });
        if (act === 'del-report') b.addEventListener('click', () => { window.deleteReport(id); });
      });
    });
  }

  function renderFeedback(list) {
    if (!feedbackBody) return;
    if (!list || list.length === 0) { showRowsMessage(feedbackBody, 'No feedback yet.'); return; }
    feedbackBody.innerHTML = '';
    list.forEach(item => {
      const summary = document.createElement('tr');
      summary.className = 'r-summary';
      const shortMsg = (item.message || '').length > 180 ? (item.message || '').slice(0, 177) + '...' : (item.message || 'No message');
      summary.innerHTML = `
        <td data-label="ID">${escapeHtml(item.id)}</td>
        <td data-label="Type"><span class="status-badge">${escapeHtml(item.type || 'BUG')}</span></td>
        <td data-label="Feedback"><div class="q-text">${escapeHtml(shortMsg)}</div></td>
        <td data-label="Status">${statusBadge(item.status, 'OPEN')}</td>
        <td data-label="Expand" class="controls"><button data-action="toggle-feedback" data-id="${escapeHtml(item.id)}" class="expand-btn">Details</button></td>
      `;

      const details = document.createElement('tr');
      details.className = 'expanded-row';
      details.hidden = true;
      details.innerHTML = `
        <td colspan="5">
          <div class="expanded-grid">
            <div class="col left">
              <label class="subtitle">Full Feedback</label>
              <div style="white-space:pre-wrap; color:var(--text);">${escapeHtml(item.message || '')}</div>
              <div style="margin-top:12px;"><label class="subtitle">Context</label><div style="white-space:pre-wrap; color:var(--muted);">${escapeHtml(item.context_text || 'No context')}</div></div>
            </div>
            <div class="col right">
              <label class="subtitle">Submitted At</label>
              <div class="subtitle">${item.created_at ? new Date(item.created_at).toLocaleString() : 'Unknown'}</div>
              <div class="row-actions">
                ${(item.status || 'OPEN') !== 'RESOLVED' ? `<button data-action="resolve-feedback" data-id="${escapeHtml(item.id)}" class="primary">Resolve</button>` : ''}
                <button data-action="del-feedback" data-id="${escapeHtml(item.id)}" class="danger">Delete</button>
              </div>
            </div>
          </div>
        </td>
      `;

      wireDisclosure(summary, details, `feedback-details-${escapeHtml(item.id)}`);

      feedbackBody.appendChild(summary);
      feedbackBody.appendChild(details);

      details.querySelectorAll('button[data-action]').forEach(b => {
        const act = b.dataset.action;
        const id = b.dataset.id;
        if (act === 'resolve-feedback') b.addEventListener('click', () => { window.resolveFeedback(id); });
        if (act === 'del-feedback') b.addEventListener('click', () => { window.deleteFeedback(id); });
      });
    });
  }

  // Expose these to global scope so onclick handlers work
  window.resolveReport = async function (id) {
    const confirmed = await showConfirm('Are you sure you want to resolve this report?');
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE}/admin/resolve-report/${id}`, { method: 'POST', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Failed');
      showToast('Resolved', 'success');
      loadReports();
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.deleteReport = async function (id) {
    const confirmed = await showConfirm('Delete this report? This action cannot be undone.');
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE}/admin/delete-report/${id}`, { method: 'DELETE', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Failed');
      showToast('Deleted', 'success');
      loadReports();
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.resolveFeedback = async function (id) {
    const confirmed = await showConfirm('Are you sure you want to resolve this feedback?');
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE}/admin/resolve-feedback/${id}`, { method: 'POST', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Failed');
      showToast('Feedback resolved', 'success');
      loadFeedback();
    } catch (e) { showToast(e.message, 'error'); }
  };

  window.deleteFeedback = async function (id) {
    const confirmed = await showConfirm('Delete this feedback? This action cannot be undone.');
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE}/admin/delete-feedback/${id}`, { method: 'DELETE', headers: { 'Admin-Key': getAdminKey() } });
      if (!res.ok) throw new Error('Failed');
      showToast('Feedback deleted', 'success');
      loadFeedback();
    } catch (e) { showToast(e.message, 'error'); }
  };

  function escapeHtml(str) {

    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Wire UI
  btnRefresh.addEventListener('click', () => loadQuestions());
  if (btnRefreshReports) btnRefreshReports.addEventListener('click', () => loadReports());
  if (btnRefreshFeedback) btnRefreshFeedback.addEventListener('click', () => loadFeedback());
  if (btnSearchRefresh) btnSearchRefresh.addEventListener('click', () => loadAllData());

  if (searchInput) searchInput.addEventListener('input', runSearch);
  if (searchStatus) searchStatus.addEventListener('change', runSearch);
  if (searchCategory) searchCategory.addEventListener('change', runSearch);


  selectAllBox.addEventListener('change', event => {
    for (const box of body.querySelectorAll('.q-select')) box.checked = event.target.checked;
    updateSelection();
  });
  body.addEventListener('change', event => {
    if (event.target.matches('.q-select')) updateSelection();
  });
  updateSelection();

  if (btnApproveSelected) btnApproveSelected.addEventListener('click', approveSelected);
  if (btnDeleteSelected) btnDeleteSelected.addEventListener('click', deleteSelected);

  btnBack.addEventListener('click', () => { window.location.href = 'index.html'; });
  btnDoLogin.addEventListener('click', doLogin);

  const views = [
    ['tab-questions', 'questions-section'],
    ['tab-reports', 'reports-section', loadReports],
    ['tab-feedback', 'feedback-section', loadFeedback],
    ['tab-search', 'search-section', loadAllData]
  ].map(([tab, section, load]) => ({
    tab: document.getElementById(tab), section: document.getElementById(section), load
  }));
  for (const view of views) {
    view.tab.addEventListener('click', () => {
      for (const entry of views) {
        const active = entry === view;
        entry.section.hidden = !active;
        entry.tab.classList.toggle('active', active);
        if (active) entry.tab.setAttribute('aria-current', 'true');
        else entry.tab.removeAttribute('aria-current');
      }
      view.section.querySelector('h1').focus();
      view.load?.();
    });
  }

  // initial
  requireAuthUI();
  if (getAdminKey()) {
    loadQuestions();
    loadReports();
    loadFeedback();
  }

})();

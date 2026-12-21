const passcodeInput = document.getElementById('passcodeInput');
const loginBtn = document.getElementById('loginBtn');
const loginMsg = document.getElementById('loginMsg');
const loginView = document.getElementById('loginView');
const manageView = document.getElementById('manageView');
const historyView = document.getElementById('historyView');
const topbar = document.getElementById('topbar');
const logoutBtn = document.getElementById('logoutBtn');
const newStudentNameInput = document.getElementById('newStudentNameInput');
const newStudentContactInput = document.getElementById('newStudentContactInput');
const newStudentRemarkInput = document.getElementById('newStudentRemarkInput');
const addStudentBtn = document.getElementById('addStudentBtn');
const studentsSearchInput = document.getElementById('studentsSearchInput');
const studentsLoadMoreBtn = document.getElementById('studentsLoadMoreBtn');
const manageMsg = document.getElementById('manageMsg');
const studentsList = document.getElementById('studentsList');
const historyWeek = document.getElementById('historyWeek');
const historyBus = document.getElementById('historyBus');
const historyLocation = document.getElementById('historyLocation');
const historyName = document.getElementById('historyName');
const historyRefreshBtn = document.getElementById('historyRefreshBtn');
const historyDeleteSelectedBtn = document.getElementById('historyDeleteSelectedBtn');
const historySelectAll = document.getElementById('historySelectAll');
const historyMsg = document.getElementById('historyMsg');
const historyRows = document.getElementById('historyRows');

const ADMIN_TOKEN_KEY = 'novashuttle_admin_token';
const STUDENTS_VISIBLE_LIMIT = 5;
let allStudents = [];
let studentsExpanded = false;
let notificationEventSource = null;
let unreadNotificationCount = 0;
let notificationPanelOpen = false;
const recentNotifications = [];
const knownNotificationIds = new Set();
let notificationBellBtn = null;
let notificationBellBadge = null;
let notificationPanel = null;
let notificationPanelList = null;
let notificationsStarted = false;

function setMsg(el, text, type = '') {
  el.textContent = text;
  el.className = `msg ${type}`.trim();
}

function getToken() {
  return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
}

function setToken(token) {
  localStorage.setItem(ADMIN_TOKEN_KEY, token);
}

function clearToken() {
  localStorage.removeItem(ADMIN_TOKEN_KEY);
}

function handleAdminAuthFailure(message = 'Session expired. Please login again.') {
  stopNotificationsPolling();
  notificationsStarted = false;
  clearToken();
  showLoginView();
  setMsg(loginMsg, message, 'error');
}

function formatNotificationTime(iso) {
  if (!iso) {
    return '';
  }

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function updateNotificationBadge() {
  if (!notificationBellBadge) {
    return;
  }

  if (unreadNotificationCount <= 0) {
    notificationBellBadge.style.display = 'none';
    notificationBellBadge.textContent = '';
    return;
  }

  notificationBellBadge.style.display = 'inline-flex';
  notificationBellBadge.textContent = unreadNotificationCount > 99 ? '99+' : String(unreadNotificationCount);
}

function renderNotificationPanelList() {
  if (!notificationPanelList) {
    return;
  }

  notificationPanelList.innerHTML = '';
  if (!recentNotifications.length) {
    const empty = document.createElement('div');
    empty.textContent = 'No notifications yet.';
    empty.style.color = '#64748b';
    empty.style.fontSize = '0.84rem';
    notificationPanelList.appendChild(empty);
    return;
  }

  recentNotifications.forEach((item) => {
    const row = document.createElement('div');
    row.style.padding = '8px 0';
    row.style.borderBottom = '1px solid #e2e8f0';

    const msg = document.createElement('div');
    msg.textContent = item.message;
    msg.style.fontSize = '0.85rem';
    msg.style.color = '#0f172a';

    const time = document.createElement('div');
    time.textContent = formatNotificationTime(item.createdAt);
    time.style.fontSize = '0.74rem';
    time.style.color = '#64748b';
    time.style.marginTop = '4px';

    row.appendChild(msg);
    row.appendChild(time);
    notificationPanelList.appendChild(row);
  });
}

function closeNotificationPanel() {
  notificationPanelOpen = false;
  if (notificationPanel) {
    notificationPanel.style.display = 'none';
  }
}

function openNotificationPanel() {
  notificationPanelOpen = true;
  unreadNotificationCount = 0;
  updateNotificationBadge();
  renderNotificationPanelList();
  if (notificationPanel) {
    notificationPanel.style.display = 'block';
  }
}

function ensureNotificationBell() {
  if (notificationBellBtn) {
    return;
  }

  const topbarActions = topbar ? topbar.querySelector('div') : null;
  if (!topbarActions) {
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';

  notificationBellBtn = document.createElement('button');
  notificationBellBtn.type = 'button';
  notificationBellBtn.className = 'ghost-btn';
  notificationBellBtn.textContent = '🔔';
  notificationBellBtn.setAttribute('aria-label', 'Notifications');
  notificationBellBtn.style.padding = '8px 11px';
  notificationBellBtn.style.minWidth = '44px';

  notificationBellBadge = document.createElement('span');
  notificationBellBadge.style.position = 'absolute';
  notificationBellBadge.style.top = '-6px';
  notificationBellBadge.style.right = '-6px';
  notificationBellBadge.style.background = '#dc2626';
  notificationBellBadge.style.color = '#fff';
  notificationBellBadge.style.borderRadius = '999px';
  notificationBellBadge.style.fontSize = '0.68rem';
  notificationBellBadge.style.fontWeight = '700';
  notificationBellBadge.style.minWidth = '18px';
  notificationBellBadge.style.height = '18px';
  notificationBellBadge.style.padding = '0 4px';
  notificationBellBadge.style.display = 'none';
  notificationBellBadge.style.alignItems = 'center';
  notificationBellBadge.style.justifyContent = 'center';
  notificationBellBadge.style.lineHeight = '1';

  notificationPanel = document.createElement('section');
  notificationPanel.style.position = 'absolute';
  notificationPanel.style.top = '40px';
  notificationPanel.style.right = '0';
  notificationPanel.style.width = '320px';
  notificationPanel.style.maxHeight = '320px';
  notificationPanel.style.overflow = 'auto';
  notificationPanel.style.background = '#fff';
  notificationPanel.style.border = '1px solid #dbe3ef';
  notificationPanel.style.borderRadius = '10px';
  notificationPanel.style.padding = '10px 12px';
  notificationPanel.style.boxShadow = '0 14px 28px rgba(15, 23, 42, 0.14)';
  notificationPanel.style.display = 'none';
  notificationPanel.style.zIndex = '1200';

  const panelTitle = document.createElement('h3');
  panelTitle.textContent = 'Notifications';
  panelTitle.style.margin = '0 0 8px';
  panelTitle.style.fontSize = '0.92rem';

  notificationPanelList = document.createElement('div');

  notificationPanel.appendChild(panelTitle);
  notificationPanel.appendChild(notificationPanelList);
  renderNotificationPanelList();

  wrapper.appendChild(notificationBellBtn);
  wrapper.appendChild(notificationBellBadge);
  wrapper.appendChild(notificationPanel);
  topbarActions.insertBefore(wrapper, logoutBtn);

  notificationBellBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (notificationPanelOpen) {
      closeNotificationPanel();
      return;
    }
    openNotificationPanel();
  });

  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) {
      closeNotificationPanel();
    }
  });
}

function addNotificationEntry(notification, { countUnread }) {
  const id = Number(notification.id) || `${notification.createdAtMs || 0}-${notification.message || ''}`;
  if (knownNotificationIds.has(id)) {
    return;
  }

  knownNotificationIds.add(id);
  recentNotifications.unshift({
    id,
    message: notification.message || '',
    createdAt: notification.createdAt || ''
  });
  if (recentNotifications.length > 50) {
    const removed = recentNotifications.splice(50);
    removed.forEach((entry) => knownNotificationIds.delete(entry.id));
  }

  if (countUnread) {
    unreadNotificationCount += 1;
    updateNotificationBadge();
  }

  renderNotificationPanelList();
}

function ensureNotificationToastContainer() {
  let container = document.getElementById('roleNotificationToasts');
  if (container) {
    return container;
  }

  container = document.createElement('div');
  container.id = 'roleNotificationToasts';
  container.style.position = 'fixed';
  container.style.top = '18px';
  container.style.right = '18px';
  container.style.zIndex = '9999';
  container.style.display = 'grid';
  container.style.gap = '8px';
  container.style.maxWidth = '360px';
  document.body.appendChild(container);
  return container;
}

function showRoleNotificationToast(message) {
  const container = ensureNotificationToastContainer();
  const toast = document.createElement('div');
  toast.style.background = '#0f172a';
  toast.style.color = '#fff';
  toast.style.borderRadius = '10px';
  toast.style.padding = '10px 10px 10px 12px';
  toast.style.fontSize = '0.85rem';
  toast.style.boxShadow = '0 10px 24px rgba(15, 23, 42, 0.25)';
  toast.style.display = 'flex';
  toast.style.alignItems = 'flex-start';
  toast.style.justifyContent = 'space-between';
  toast.style.gap = '10px';

  const text = document.createElement('span');
  text.textContent = message;
  text.style.lineHeight = '1.35';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.style.border = '0';
  closeBtn.style.background = 'transparent';
  closeBtn.style.color = '#fff';
  closeBtn.style.fontSize = '0.9rem';
  closeBtn.style.cursor = 'pointer';
  closeBtn.style.padding = '0 2px';
  closeBtn.style.lineHeight = '1';
  closeBtn.addEventListener('click', () => {
    toast.remove();
  });

  toast.appendChild(text);
  toast.appendChild(closeBtn);
  container.appendChild(toast);
}

function stopNotificationsPolling() {
  if (notificationEventSource) {
    notificationEventSource.close();
    notificationEventSource = null;
  }

  closeNotificationPanel();
}

async function loadInitialNotifications() {
  const token = getToken();
  if (!token) {
    return;
  }

  const response = await fetch('/api/admin/notifications?limit=20', {
    headers: headers(false)
  });

  if (response.status === 401) {
    handleAdminAuthFailure();
    return;
  }

  if (!response.ok) {
    return;
  }

  const payload = await response.json();
  const notifications = Array.isArray(payload.notifications) ? payload.notifications : [];
  notifications.sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0));

  notifications.forEach((notification) => {
    if (notification.message) {
      addNotificationEntry(notification, { countUnread: false });
    }
  });
}

function startNotificationsPolling() {
  stopNotificationsPolling();
  notificationsStarted = true;
  ensureNotificationBell();
  unreadNotificationCount = 0;
  recentNotifications.length = 0;
  knownNotificationIds.clear();
  updateNotificationBadge();
  renderNotificationPanelList();
  void loadInitialNotifications();

  const token = getToken();
  if (!token) {
    return;
  }

  const streamUrl = `/api/admin/notifications/stream?token=${encodeURIComponent(token)}`;
  notificationEventSource = new EventSource(streamUrl);

  notificationEventSource.addEventListener('notification', (event) => {
    try {
      const notification = JSON.parse(event.data || '{}');
      if (!notification.message) {
        return;
      }

      addNotificationEntry(notification, { countUnread: !notificationPanelOpen });
      showRoleNotificationToast(notification.message);
    } catch (_error) {
      // Ignore malformed stream data and wait for next event.
    }
  });

  notificationEventSource.onerror = () => {
    if (notificationEventSource) {
      notificationEventSource.close();
      notificationEventSource = null;
    }
  };
}

function formatDate(iso) {
  if (!iso) {
    return '-';
  }

  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }

  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function formatTime(hhmm) {
  if (!hhmm || !hhmm.includes(':')) {
    return hhmm || '-';
  }

  const [hRaw, mRaw] = hhmm.split(':').map(Number);
  const ampm = hRaw >= 12 ? 'PM' : 'AM';
  const hour = hRaw % 12 || 12;
  return `${hour}:${String(mRaw).padStart(2, '0')} ${ampm}`;
}

function formatDateTime(iso) {
  if (!iso) {
    return '-';
  }

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }

  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function headers(withJson = true) {
  const h = {};
  if (withJson) {
    h['Content-Type'] = 'application/json';
  }
  h.Authorization = `Bearer ${getToken()}`;
  return h;
}

function normalizeSearchText(value) {
  return String(value || '').trim().toLowerCase();
}

function getHistorySelectionCheckboxes() {
  return Array.from(historyRows.querySelectorAll('input[data-booking-id]'));
}

function updateHistoryBulkControls() {
  const checkboxes = getHistorySelectionCheckboxes();
  const selectedCount = checkboxes.filter((checkbox) => checkbox.checked).length;

  if (historySelectAll) {
    historySelectAll.disabled = checkboxes.length === 0;
    historySelectAll.checked = checkboxes.length > 0 && selectedCount === checkboxes.length;
    historySelectAll.indeterminate = selectedCount > 0 && selectedCount < checkboxes.length;
  }

  if (historyDeleteSelectedBtn) {
    historyDeleteSelectedBtn.disabled = selectedCount === 0;
    historyDeleteSelectedBtn.textContent = selectedCount > 0 ? `Delete Selected (${selectedCount})` : 'Delete Selected';
  }
}

function updateStudentsLoadMoreButton(totalCount, shownCount) {
  if (!studentsLoadMoreBtn) {
    return;
  }

  if (totalCount <= STUDENTS_VISIBLE_LIMIT) {
    studentsLoadMoreBtn.classList.add('hidden');
    return;
  }

  const remaining = totalCount - shownCount;
  if (studentsExpanded) {
    studentsLoadMoreBtn.textContent = 'Hide';
  } else {
    studentsLoadMoreBtn.textContent = `Load more (${remaining})`;
  }

  studentsLoadMoreBtn.classList.remove('hidden');
}

function applyStudentFilter(options = {}) {
  const { resetExpanded = true } = options;
  if (resetExpanded) {
    studentsExpanded = false;
  }

  const query = normalizeSearchText(studentsSearchInput ? studentsSearchInput.value : '');
  if (!query) {
    renderStudents(allStudents);
    return;
  }

  const filtered = allStudents.filter((student) => {
    const name = normalizeSearchText(student.fullName);
    const contact = normalizeSearchText(student.contactNumber);
    const remark = normalizeSearchText(student.remark);
    return name.includes(query) || contact.includes(query) || remark.includes(query);
  });

  renderStudents(filtered);
}

function renderStudents(students) {
  studentsList.innerHTML = '';

  if (!students.length) {
    const empty = document.createElement('div');
    empty.className = 'item-sub';
    empty.textContent = 'No matching students found.';
    studentsList.appendChild(empty);
    updateStudentsLoadMoreButton(0, 0);
    return;
  }

  const visibleStudents = studentsExpanded ? students : students.slice(0, STUDENTS_VISIBLE_LIMIT);

  visibleStudents.forEach((student, index) => {
    const item = document.createElement('div');
    item.className = 'item';

    const left = document.createElement('div');
    left.className = 'item-left';

    const itemIndex = document.createElement('div');
    itemIndex.className = 'item-index';
    itemIndex.textContent = `${index + 1}.`;

    const details = document.createElement('div');
    details.className = 'item-main';

    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = student.fullName;

    const sub = document.createElement('div');
    sub.className = 'item-sub';
    const remarkText = student.remark ? ` | Remark: ${student.remark}` : '';
    sub.textContent = `Contact: ${student.contactNumber || '-'}${remarkText}`;

    details.appendChild(title);
    details.appendChild(sub);
    left.appendChild(itemIndex);
    left.appendChild(details);

    const actions = document.createElement('div');
    actions.className = 'actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', async () => {
      const nextName = window.prompt('Update full name', student.fullName);
      if (!nextName) {
        return;
      }

      const nextContact = window.prompt('Update contact number', student.contactNumber || '');
      if (!nextContact) {
        return;
      }

      const nextRemark = window.prompt('Update remark (optional)', student.remark || '');

      try {
        const response = await fetch(`/api/admin/students/${student.id}`, {
          method: 'PUT',
          headers: headers(),
          body: JSON.stringify({
            fullName: nextName,
            contactNumber: nextContact,
            remark: nextRemark || ''
          })
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || 'Unable to update student.');
        }

        setMsg(manageMsg, 'Student updated.', 'success');
        await loadStudents();
      } catch (error) {
        setMsg(manageMsg, error.message, 'error');
      }
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', async () => {
      if (!window.confirm(`Delete ${student.fullName}?`)) {
        return;
      }

      try {
        deleteBtn.disabled = true;
        setMsg(manageMsg, 'Deleting student...', 'success');
        const response = await fetch(`/api/admin/students/${student.id}`, {
          method: 'DELETE',
          headers: headers(false)
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || 'Unable to delete student.');
        }

        allStudents = allStudents.filter((entry) => entry.id !== student.id);
        applyStudentFilter({ resetExpanded: false });
        setMsg(manageMsg, 'Student deleted.', 'success');
      } catch (error) {
        deleteBtn.disabled = false;
        setMsg(manageMsg, error.message, 'error');
      }
    });

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);

    item.appendChild(left);
    item.appendChild(actions);
    studentsList.appendChild(item);
  });

  updateStudentsLoadMoreButton(students.length, visibleStudents.length);
}

function renderHistoryRows(bookings) {
  historyRows.innerHTML = '';

  if (!bookings.length) {
    renderNoHistoryRowsState();
    return;
  }

  bookings.forEach((booking) => {
    const row = document.createElement('tr');
    row.dataset.bookingId = String(booking.bookingId);
    row.dataset.studentName = booking.studentName || '';

    const selectCell = document.createElement('td');
    const selectCheckbox = document.createElement('input');
    selectCheckbox.type = 'checkbox';
    selectCheckbox.dataset.bookingId = String(booking.bookingId);
    selectCheckbox.setAttribute('aria-label', `Select booking for ${booking.studentName || 'student'}`);
    selectCell.appendChild(selectCheckbox);
    row.appendChild(selectCell);

    const cells = [
      formatDate(booking.date),
      formatTime(booking.time),
      booking.bus || '-',
      booking.location || '-',
      booking.studentName || '-',
      booking.contactNumber || '-',
      formatDateTime(booking.createdAt)
    ];

    cells.forEach((value) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.appendChild(cell);
    });

    const actionCell = document.createElement('td');
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', async () => {
      const whenText = `${formatDate(booking.date)} ${formatTime(booking.time)}`;
      if (!window.confirm(`Delete booking for ${booking.studentName} at ${whenText}?`)) {
        return;
      }

      try {
        deleteBtn.disabled = true;
        setMsg(historyMsg, 'Deleting booking...', 'success');
        const response = await fetch(`/api/admin/bookings/${booking.bookingId}`, {
          method: 'DELETE',
          headers: headers(false)
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || 'Unable to delete booking.');
        }

        row.remove();
        if (!historyRows.querySelector('tr')) {
          renderNoHistoryRowsState();
        }
        updateHistoryBulkControls();
        setMsg(historyMsg, 'Booking deleted successfully.', 'success');
      } catch (error) {
        deleteBtn.disabled = false;
        setMsg(historyMsg, error.message, 'error');
      }
    });

    actionCell.appendChild(deleteBtn);
    row.appendChild(actionCell);

    historyRows.appendChild(row);
  });

  updateHistoryBulkControls();
}

function renderNoHistoryRowsState() {
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = 9;
  cell.textContent = 'No booking history found for this filter.';
  row.appendChild(cell);
  historyRows.appendChild(row);
  updateHistoryBulkControls();
}

function renderWeekOptions(availableWeeks, selectedWeek) {
  historyWeek.innerHTML = '';

  (availableWeeks || []).forEach((week) => {
    const option = document.createElement('option');
    option.value = week;
    option.textContent = week;
    if (week === selectedWeek) {
      option.selected = true;
    }
    historyWeek.appendChild(option);
  });
}

async function loadHistory() {
  const params = new URLSearchParams();
  if (historyWeek.value) {
    params.set('weekStart', historyWeek.value);
  }
  if (historyBus.value) {
    params.set('bus', historyBus.value);
  }
  if (historyLocation.value) {
    params.set('location', historyLocation.value);
  }
  if (historyName.value.trim()) {
    params.set('studentName', historyName.value.trim());
  }

  const response = await fetch(`/api/admin/bookings?${params.toString()}`, {
    headers: headers(false)
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'Unable to load booking history.');
  }

  renderWeekOptions(payload.availableWeeks || [], payload.weekStart || '');
  if (!historyWeek.value && payload.weekStart) {
    historyWeek.value = payload.weekStart;
  }
  renderHistoryRows(payload.bookings || []);
  setMsg(historyMsg, `Showing week ${payload.weekStart} to ${payload.weekEnd}.`, 'success');
}

async function loadStudents() {
  const response = await fetch('/api/admin/students', {
    headers: headers(false)
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'Unable to load students.');
  }
  allStudents = payload.students || [];
  applyStudentFilter();
}

async function showManageView() {
  document.body.classList.remove('auth-screen');
  loginView.classList.add('hidden');
  manageView.classList.remove('hidden');
  historyView.classList.remove('hidden');
  logoutBtn.classList.remove('hidden');
  topbar.classList.remove('hidden');
  await loadStudents();
  await loadHistory();
  if (!notificationsStarted) {
    startNotificationsPolling();
  }
}

function showLoginView() {
  stopNotificationsPolling();
  notificationsStarted = false;
  document.body.classList.add('auth-screen');
  loginView.classList.remove('hidden');
  manageView.classList.add('hidden');
  historyView.classList.add('hidden');
  logoutBtn.classList.add('hidden');
  topbar.classList.add('hidden');
}

async function doLogout() {
  stopNotificationsPolling();
  notificationsStarted = false;
  try {
    const token = getToken();
    if (token) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: headers(false)
      });
    }
  } finally {
    clearToken();
    showLoginView();
    setMsg(loginMsg, 'Logged out.', 'success');
  }
}

loginBtn.addEventListener('click', async () => {
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ passcode: passcodeInput.value })
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || 'Login failed.');
    }

    setToken(payload.token);
    setMsg(loginMsg, 'Login successful.', 'success');
    await showManageView();
  } catch (error) {
    setMsg(loginMsg, error.message, 'error');
  }
});

addStudentBtn.addEventListener('click', async () => {
  const fullName = newStudentNameInput.value.trim();
  const contactNumber = newStudentContactInput.value.trim();
  const remark = newStudentRemarkInput.value.trim();

  if (!fullName) {
    setMsg(manageMsg, 'Please enter full name.', 'error');
    return;
  }

  if (!contactNumber) {
    setMsg(manageMsg, 'Please enter contact number.', 'error');
    return;
  }

  try {
    const response = await fetch('/api/admin/students', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ fullName, contactNumber, remark })
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || 'Unable to add student.');
    }

    newStudentNameInput.value = '';
    newStudentContactInput.value = '';
    newStudentRemarkInput.value = '';
    setMsg(manageMsg, 'Student added.', 'success');
    await loadStudents();
    await loadHistory();
  } catch (error) {
    setMsg(manageMsg, error.message, 'error');
  }
});

historyRefreshBtn.addEventListener('click', async () => {
  try {
    await loadHistory();
  } catch (error) {
    setMsg(historyMsg, error.message, 'error');
  }
});

if (studentsSearchInput) {
  studentsSearchInput.addEventListener('input', () => {
    applyStudentFilter();
  });
}

if (studentsLoadMoreBtn) {
  studentsLoadMoreBtn.addEventListener('click', () => {
    studentsExpanded = !studentsExpanded;
    applyStudentFilter({ resetExpanded: false });
  });
}

historyRows.addEventListener('change', (event) => {
  const checkbox = event.target;
  if (!(checkbox instanceof HTMLInputElement)) {
    return;
  }

  if (!checkbox.dataset.bookingId) {
    return;
  }

  updateHistoryBulkControls();
});

if (historySelectAll) {
  historySelectAll.addEventListener('change', () => {
    const checkboxes = getHistorySelectionCheckboxes();
    checkboxes.forEach((checkbox) => {
      checkbox.checked = historySelectAll.checked;
    });
    updateHistoryBulkControls();
  });
}

if (historyDeleteSelectedBtn) {
  historyDeleteSelectedBtn.addEventListener('click', async () => {
    const selectedRows = getHistorySelectionCheckboxes()
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => ({
        id: Number(checkbox.dataset.bookingId),
        row: checkbox.closest('tr')
      }))
      .filter((entry) => entry.id && entry.row);

    if (!selectedRows.length) {
      setMsg(historyMsg, 'Please tick booking rows to delete.', 'error');
      return;
    }

    if (!window.confirm(`Delete ${selectedRows.length} selected booking(s)?`)) {
      return;
    }

    let deletedCount = 0;
    let failedCount = 0;

    try {
      historyDeleteSelectedBtn.disabled = true;
      setMsg(historyMsg, `Deleting ${selectedRows.length} booking(s)...`, 'success');

      for (const entry of selectedRows) {
        const response = await fetch(`/api/admin/bookings/${entry.id}`, {
          method: 'DELETE',
          headers: headers(false)
        });
        const payload = await response.json();
        if (!response.ok) {
          failedCount += 1;
          continue;
        }

        deletedCount += 1;
        entry.row.remove();
        void payload;
      }

      if (!historyRows.querySelector('tr')) {
        renderNoHistoryRowsState();
      } else {
        updateHistoryBulkControls();
      }

      if (failedCount > 0) {
        setMsg(historyMsg, `Deleted ${deletedCount} booking(s). ${failedCount} failed, please refresh and retry.`, 'error');
      } else {
        setMsg(historyMsg, `Deleted ${deletedCount} booking(s).`, 'success');
      }
    } catch (error) {
      setMsg(historyMsg, error.message, 'error');
      updateHistoryBulkControls();
    }
  });
}

historyWeek.addEventListener('change', () => {
  void loadHistory().catch((error) => {
    setMsg(historyMsg, error.message, 'error');
  });
});

logoutBtn.addEventListener('click', () => {
  void doLogout();
});

(async () => {
  const token = getToken();
  if (!token) {
    showLoginView();
    return;
  }

  try {
    await showManageView();
  } catch (_error) {
    clearToken();
    showLoginView();
  }
})();

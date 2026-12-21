const daysContainer = document.getElementById('daysContainer');
const messageEl = document.getElementById('message');
const pageTitle = document.getElementById('pageTitle');
const weekText = document.getElementById('weekText');
const busATab = document.getElementById('busATab');
const busBTab = document.getElementById('busBTab');
const residenceFilter = document.getElementById('residenceFilter');
const previousWeekBtn = document.getElementById('previousWeekBtn');
const historyModal = document.getElementById('historyModal');
const historyModalCloseBtn = document.getElementById('historyModalCloseBtn');
const historyBusATab = document.getElementById('historyBusATab');
const historyBusBTab = document.getElementById('historyBusBTab');
const historyResidenceFilter = document.getElementById('historyResidenceFilter');
const historyWeekFilter = document.getElementById('historyWeekFilter');
const historyDaysContainer = document.getElementById('historyDaysContainer');
const historyModalMessage = document.getElementById('historyModalMessage');
const refreshBtn = document.getElementById('refreshBtn');
const downloadBtn = document.getElementById('downloadBtn');
const backBtn = document.getElementById('backBtn');
const logoutBtn = document.getElementById('logoutBtn');

const ADMIN_TOKEN_KEY = 'novashuttle_admin_token';
const DRIVER_TOKEN_KEY = 'novashuttle_driver_token';
const isDriverMode = Boolean(window.NOVA_DRIVER_MODE);
const XLSX_CDN_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';

let activeLocation = 'ALL';
let activeBus = 'A';
let selectedWeekStart = '';
let lastPayload = null;
let availableWeeks = [];
const driverPayloadCache = new Map();
const driverPayloadPending = new Map();
let xlsxLoadPromise = null;
let mainLoadRequestId = 0;
let historyLoadRequestId = 0;
let notificationEventSource = null;
let notificationReconnectTimerId = null;
let unreadNotificationCount = 0;
let notificationPanelOpen = false;
const recentNotifications = [];
const knownNotificationIds = new Set();
let notificationBellBtn = null;
let notificationBellBadge = null;
let notificationPanel = null;
let notificationPanelList = null;
let notificationsStarted = false;

const historyState = {
  bus: 'A',
  location: 'ALL',
  weekStart: ''
};

function token() {
  const key = isDriverMode ? DRIVER_TOKEN_KEY : ADMIN_TOKEN_KEY;
  return localStorage.getItem(key) || '';
}

function handleRoleAuthFailure() {
  stopNotificationsPolling();
  notificationsStarted = false;
  if (isDriverMode) {
    localStorage.removeItem(DRIVER_TOKEN_KEY);
    window.location.href = '/driverlogin';
    return;
  }

  localStorage.removeItem(ADMIN_TOKEN_KEY);
  window.location.href = '/adminportal';
}

function notificationsEndpoint() {
  return isDriverMode ? '/api/driver/notifications' : '/api/admin/notifications';
}

function notificationsStreamEndpoint() {
  return isDriverMode ? '/api/driver/notifications/stream' : '/api/admin/notifications/stream';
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

  const actionsEl = document.querySelector('.actions');
  if (!actionsEl) {
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.display = 'inline-flex';

  notificationBellBtn = document.createElement('button');
  notificationBellBtn.type = 'button';
  notificationBellBtn.className = 'btn';
  notificationBellBtn.textContent = '🔔';
  notificationBellBtn.setAttribute('aria-label', 'Notifications');
  notificationBellBtn.style.minWidth = '40px';
  notificationBellBtn.style.justifyContent = 'center';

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
  actionsEl.insertBefore(wrapper, backBtn);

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
  toast.textContent = message;
  toast.style.background = '#0f172a';
  toast.style.color = '#fff';
  toast.style.borderRadius = '10px';
  toast.style.padding = '10px 12px';
  toast.style.fontSize = '0.85rem';
  toast.style.boxShadow = '0 10px 24px rgba(15, 23, 42, 0.25)';
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.remove();
  }, 6000);
}

function stopNotificationsPolling() {
  if (notificationReconnectTimerId) {
    window.clearTimeout(notificationReconnectTimerId);
    notificationReconnectTimerId = null;
  }

  if (notificationEventSource) {
    notificationEventSource.close();
    notificationEventSource = null;
  }

  closeNotificationPanel();
}

async function loadInitialNotifications() {
  const accessToken = token();
  if (!accessToken) {
    return;
  }

  const response = await fetch(`${notificationsEndpoint()}?limit=20`, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });

  if (response.status === 401) {
    handleRoleAuthFailure();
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

  const accessToken = token();
  if (!accessToken) {
    return;
  }

  const streamUrl = `${notificationsStreamEndpoint()}?token=${encodeURIComponent(accessToken)}`;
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

    if (!token()) {
      return;
    }

    if (notificationReconnectTimerId) {
      return;
    }

    notificationReconnectTimerId = window.setTimeout(async () => {
      notificationReconnectTimerId = null;
      const currentToken = token();
      if (!currentToken) {
        return;
      }

      const authCheck = await fetch(`${notificationsEndpoint()}?limit=1`, {
        headers: {
          Authorization: `Bearer ${currentToken}`
        }
      });

      if (authCheck.status === 401) {
        handleRoleAuthFailure();
        return;
      }

      startNotificationsPolling();
    }, 3000);
  };
}

function setMessage(text, type = '') {
  messageEl.textContent = text;
  messageEl.className = `message ${type}`.trim();
}

function isAbortError(error) {
  return Boolean(error && error.name === 'AbortError');
}

function handleLoadError(error) {
  if (isAbortError(error)) {
    return;
  }
  setMessage(error.message, 'error');
}

function handleHistoryLoadError(error) {
  if (isAbortError(error)) {
    return;
  }
  setHistoryMessage(error.message, 'error');
}

function fmtDay(date) {
  const d = new Date(`${date}T00:00:00`);
  const raw = d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric'
  });
  return raw.replace(',', ' -');
}

function fmtTime(hhmm) {
  if (!hhmm || !hhmm.includes(':')) {
    return hhmm || '-';
  }
  const [h, m] = hhmm.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

function directionLabel(direction) {
  return direction === 'INBOUND' ? 'Return' : 'Depart';
}

function toIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function previousWeek(isoDate) {
  const dt = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dt.getTime())) {
    return '';
  }
  dt.setDate(dt.getDate() - 7);
  return toIsoDate(dt);
}

function residenceLabel(location) {
  if (location === 'AERA') {
    return 'Aera';
  }
  if (location === 'HELIX') {
    return 'Helix';
  }
  return 'All';
}

function updateTabState() {
  const isA = activeBus === 'A';
  busATab.classList.toggle('active', isA);
  busBTab.classList.toggle('active', !isA);
  busATab.setAttribute('aria-selected', isA ? 'true' : 'false');
  busBTab.setAttribute('aria-selected', !isA ? 'true' : 'false');

  pageTitle.textContent = 'Driver View';
}

function setHistoryMessage(text, type = '') {
  if (!historyModalMessage) {
    return;
  }

  historyModalMessage.textContent = text;
  historyModalMessage.className = `message ${type}`.trim();
}

function updateHistoryBusTabState() {
  if (!historyBusATab || !historyBusBTab) {
    return;
  }

  const isA = historyState.bus === 'A';
  historyBusATab.classList.toggle('active', isA);
  historyBusBTab.classList.toggle('active', !isA);
  historyBusATab.setAttribute('aria-selected', isA ? 'true' : 'false');
  historyBusBTab.setAttribute('aria-selected', !isA ? 'true' : 'false');
}

function renderHistoryWeekOptions() {
  if (!historyWeekFilter) {
    return;
  }

  historyWeekFilter.innerHTML = '';
  const weeks = availableWeeks.length ? availableWeeks : [historyState.weekStart].filter(Boolean);
  weeks.forEach((week) => {
    const option = document.createElement('option');
    option.value = week;
    option.textContent = week;
    if (week === historyState.weekStart) {
      option.selected = true;
    }
    historyWeekFilter.appendChild(option);
  });
}

function buildDriverPayloadCacheKey(endpoint, bus, location, weekStart) {
  return `${endpoint}|${bus}|${location}|${weekStart || ''}`;
}

function ensureXlsxLoaded() {
  if (window.XLSX) {
    return Promise.resolve(window.XLSX);
  }

  if (xlsxLoadPromise) {
    return xlsxLoadPromise;
  }

  xlsxLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = XLSX_CDN_URL;
    script.async = true;
    script.onload = () => {
      if (window.XLSX) {
        resolve(window.XLSX);
        return;
      }
      reject(new Error('Excel exporter was loaded but is unavailable.'));
    };
    script.onerror = () => {
      reject(new Error('Unable to load Excel exporter. Please check your connection and retry.'));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    xlsxLoadPromise = null;
    throw error;
  });

  return xlsxLoadPromise;
}

async function fetchDriverPayload({ bus, location, weekStart }, options = {}) {
  const { forceRefresh = false, includeWeeks = false } = options;
  const accessToken = token();
  const endpoint = isDriverMode ? '/api/driver/view' : '/api/admin/driver-view';
  const query = new URLSearchParams();
  query.set('bus', bus);
  query.set('location', location);
  if (includeWeeks) {
    query.set('includeWeeks', '1');
  }
  if (weekStart) {
    query.set('weekStart', weekStart);
  }

  const cacheKey = buildDriverPayloadCacheKey(endpoint, bus, location, weekStart);
  if (!forceRefresh && driverPayloadCache.has(cacheKey)) {
    return driverPayloadCache.get(cacheKey);
  }

  if (!forceRefresh && driverPayloadPending.has(cacheKey)) {
    return driverPayloadPending.get(cacheKey);
  }

  const requestPromise = (async () => {
    const response = await fetch(`${endpoint}?${query.toString()}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || 'Unable to load driver view.');
    }

    driverPayloadCache.set(cacheKey, payload);
    return payload;
  })();

  driverPayloadPending.set(cacheKey, requestPromise);

  try {
    return await requestPromise;
  } finally {
    driverPayloadPending.delete(cacheKey);
  }
}

function renderHistoryDays(payload) {
  if (!historyDaysContainer) {
    return;
  }

  historyDaysContainer.innerHTML = '';
  const fragment = document.createDocumentFragment();

  (payload.days || []).forEach((day) => {
    const card = document.createElement('section');
    card.className = 'mini-card';

    const title = document.createElement('h3');
    title.className = 'mini-day';
    title.textContent = fmtDay(day.date);
    card.appendChild(title);

    const slots = day.slots || [];
    if (!slots.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No bookings on this day.';
      card.appendChild(empty);
    } else {
      slots.forEach((slot) => {
        card.appendChild(createSlotRow(slot));
      });
    }

    fragment.appendChild(card);
  });

  if (!payload.days || !payload.days.length) {
    const empty = document.createElement('section');
    empty.className = 'mini-card';
    empty.textContent = 'No booking slots for this week.';
    fragment.appendChild(empty);
  }

  historyDaysContainer.appendChild(fragment);
}

async function loadHistoryModalData(options = {}) {
  const requestId = ++historyLoadRequestId;
  const { forceRefresh = false } = options;
  setHistoryMessage('Loading schedule history...', 'success');
  const payload = await fetchDriverPayload(historyState, { forceRefresh, includeWeeks: true });

  if (requestId !== historyLoadRequestId) {
    return;
  }

  availableWeeks = payload.availableWeeks || availableWeeks;
  historyState.weekStart = payload.weekStart || historyState.weekStart;
  if (historyResidenceFilter) {
    historyResidenceFilter.value = historyState.location;
  }

  renderHistoryWeekOptions();
  updateHistoryBusTabState();
  renderHistoryDays(payload);
  setHistoryMessage(`Showing ${payload.weekStart} to ${payload.weekEnd}.`, 'success');
}

function openHistoryModal() {
  if (!historyModal) {
    return;
  }

  historyState.bus = activeBus;
  historyState.location = activeLocation;
  historyState.weekStart = selectedWeekStart || (lastPayload && lastPayload.weekStart) || '';
  historyModal.classList.remove('hidden');
  void loadHistoryModalData().catch(handleHistoryLoadError);
}

function closeHistoryModal() {
  if (!historyModal) {
    return;
  }

  historyModal.classList.add('hidden');
}

function createStudentRow(student) {
  const row = document.createElement('div');
  row.className = 'student';

  const left = document.createElement('span');
  left.className = 'student-left';

  const userIcon = document.createElement('span');
  userIcon.className = 'student-icon';
  userIcon.textContent = '◌';

  const name = document.createElement('span');
  name.textContent = student.studentName || '-';

  left.appendChild(userIcon);
  left.appendChild(name);

  const right = document.createElement('span');
  right.className = 'student-right muted';

  const phoneIcon = document.createElement('span');
  phoneIcon.className = 'student-icon';
  phoneIcon.textContent = '◔';

  const contact = document.createElement('span');
  contact.textContent = student.contactNumber || '-';

  right.appendChild(phoneIcon);
  right.appendChild(contact);

  row.appendChild(left);
  row.appendChild(right);
  return row;
}

function createSlotRow(slot) {
  const row = document.createElement('article');
  row.className = 'slot-row';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slot-btn';

  const left = document.createElement('div');
  left.className = 'slot-left';

  const clock = document.createElement('span');
  clock.className = 'student-icon';
  clock.textContent = '◷';

  const time = document.createElement('span');
  time.className = 'slot-time';
  time.textContent = fmtTime(slot.time);

  const dirBadge = document.createElement('span');
  dirBadge.className = 'badge badge-dark';
  dirBadge.textContent = directionLabel(slot.direction);

  const locationBadge = document.createElement('span');
  locationBadge.className = 'badge badge-location';
  locationBadge.textContent = residenceLabel(slot.location);

  const paxBadge = document.createElement('span');
  paxBadge.className = 'badge badge-soft';
  paxBadge.textContent = `${slot.pax} pax`;

  left.appendChild(clock);
  left.appendChild(time);
  left.appendChild(dirBadge);
  left.appendChild(locationBadge);
  left.appendChild(paxBadge);

  const arrow = document.createElement('span');
  arrow.className = 'slot-arrow';
  arrow.textContent = '⌄';

  btn.appendChild(left);
  btn.appendChild(arrow);

  const details = document.createElement('div');
  details.className = 'details';

  const students = slot.students || [];
  students.forEach((student) => details.appendChild(createStudentRow(student)));

  btn.addEventListener('click', () => {
    details.classList.toggle('open');
    arrow.textContent = details.classList.contains('open') ? '⌃' : '⌄';
  });

  row.appendChild(btn);
  row.appendChild(details);
  return row;
}

function renderDays(payload) {
  daysContainer.innerHTML = '';

  if (!payload.days || !payload.days.length) {
    const card = document.createElement('section');
    card.className = 'card';
    card.textContent = 'No booking slots for this week.';
    daysContainer.appendChild(card);
    return;
  }

  const fragment = document.createDocumentFragment();

  payload.days.forEach((day) => {
    const card = document.createElement('section');
    card.className = 'card';

    const title = document.createElement('h2');
    title.className = 'day-title';
    title.innerHTML = `<span class="day-icon">◫</span>${fmtDay(day.date)}`;
    card.appendChild(title);

    const slots = day.slots || [];
    if (!slots.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No bookings on this day.';
      card.appendChild(empty);
    } else {
      slots.forEach((slot) => {
        card.appendChild(createSlotRow(slot));
      });
    }

    fragment.appendChild(card);
  });

  daysContainer.appendChild(fragment);
}

async function loadDriverView(options = {}) {
  const requestId = ++mainLoadRequestId;
  const { forceRefresh = false } = options;
  const accessToken = token();
  if (!accessToken) {
    if (isDriverMode) {
      setMessage('Driver login required. Please login at /driverlogin first.', 'error');
    } else {
      setMessage('Admin login required. Please login at /adminportal first.', 'error');
    }
    return;
  }

  setMessage('Loading weekly history...', 'success');
  const payload = await fetchDriverPayload({
    location: activeLocation,
    bus: activeBus,
    weekStart: selectedWeekStart
  }, { forceRefresh, includeWeeks: false });

  if (requestId !== mainLoadRequestId) {
    return;
  }

  lastPayload = payload;
  selectedWeekStart = payload.weekStart || selectedWeekStart;
  if (Array.isArray(payload.availableWeeks) && payload.availableWeeks.length) {
    availableWeeks = payload.availableWeeks;
  }

  updateTabState();
  residenceFilter.value = activeLocation;

  weekText.textContent = `Weekly shuttle bookings by time (${payload.weekStart} to ${payload.weekEnd})`;
  renderDays(payload);
  setMessage('');
  if (!notificationsStarted) {
    startNotificationsPolling();
  }
}

function csvEscape(value) {
  const text = String(value ?? '');
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function flattenRows(payload) {
  const rows = [];

  (payload.days || []).forEach((day) => {
    (day.slots || []).forEach((slot) => {
      const students = slot.students || [];
      if (!students.length) {
        rows.push({
          date: day.date,
          time: slot.time,
          residence: slot.location || '-',
          student_name: '',
          contact_number: ''
        });
        return;
      }

      students.forEach((student) => {
        rows.push({
          date: day.date,
          time: slot.time,
          residence: slot.location || '-',
          student_name: student.studentName || '',
          contact_number: student.contactNumber || ''
        });
      });
    });
  });

  return rows;
}

async function fetchExportPayload(bus) {
  const accessToken = token();
  const endpoint = isDriverMode ? '/api/driver/view' : '/api/admin/driver-view';
  const query = new URLSearchParams();
  query.set('location', 'ALL');
  if (lastPayload && lastPayload.weekStart) {
    query.set('weekStart', lastPayload.weekStart);
  }
  query.set('bus', bus);

  const response = await fetch(`${endpoint}?${query.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'Unable to fetch export data.');
  }

  return payload;
}

async function downloadSchedule() {
  if (!lastPayload) {
    setMessage('Load data first before downloading.', 'error');
    return;
  }

  setMessage('Preparing Excel file...', 'success');

  try {
    const XLSX = await ensureXlsxLoaded();
    const workbook = XLSX.utils.book_new();
    const payloadA = await fetchExportPayload('A');
    const payloadB = await fetchExportPayload('B');
    const rowsA = flattenRows(payloadA);
    const rowsB = flattenRows(payloadB);

    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rowsA), 'Bus A');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rowsB), 'Bus B');

    const weekTag = (lastPayload.weekStart || '').replace(/[^0-9-]/g, '') || 'week';
    XLSX.writeFile(workbook, `driver-view-week-${weekTag}.xlsx`);
    setMessage('Excel downloaded.', 'success');
  } catch (error) {
    setMessage(error.message || 'Unable to export Excel.', 'error');
  }
}

busATab.addEventListener('click', () => {
  if (activeBus === 'A') {
    return;
  }
  activeBus = 'A';
  updateTabState();
  void loadDriverView().catch(handleLoadError);
});

busBTab.addEventListener('click', () => {
  if (activeBus === 'B') {
    return;
  }
  activeBus = 'B';
  updateTabState();
  void loadDriverView().catch(handleLoadError);
});

residenceFilter.addEventListener('change', () => {
  const nextLocation = String(residenceFilter.value || 'ALL').toUpperCase();
  if (nextLocation === activeLocation) {
    return;
  }
  activeLocation = nextLocation;
  void loadDriverView().catch(handleLoadError);
});

refreshBtn.addEventListener('click', () => {
  void loadDriverView({ forceRefresh: true }).catch(handleLoadError);
});

previousWeekBtn.addEventListener('click', () => {
  openHistoryModal();
});

downloadBtn.addEventListener('click', () => {
  void downloadSchedule();
});

backBtn.addEventListener('click', () => {
  if (window.history.length > 1) {
    window.history.back();
    return;
  }

  window.location.href = isDriverMode ? '/driverlogin' : '/adminportal';
});

if (historyModalCloseBtn) {
  historyModalCloseBtn.addEventListener('click', () => {
    closeHistoryModal();
  });
}

if (historyModal) {
  historyModal.addEventListener('click', (event) => {
    if (event.target === historyModal) {
      closeHistoryModal();
    }
  });
}

if (historyBusATab) {
  historyBusATab.addEventListener('click', () => {
    if (historyState.bus === 'A') {
      return;
    }
    historyState.bus = 'A';
    updateHistoryBusTabState();
    void loadHistoryModalData().catch(handleHistoryLoadError);
  });
}

if (historyBusBTab) {
  historyBusBTab.addEventListener('click', () => {
    if (historyState.bus === 'B') {
      return;
    }
    historyState.bus = 'B';
    updateHistoryBusTabState();
    void loadHistoryModalData().catch(handleHistoryLoadError);
  });
}

if (historyResidenceFilter) {
  historyResidenceFilter.addEventListener('change', () => {
    const nextLocation = String(historyResidenceFilter.value || 'ALL').toUpperCase();
    if (nextLocation === historyState.location) {
      return;
    }
    historyState.location = nextLocation;
    void loadHistoryModalData().catch(handleHistoryLoadError);
  });
}

if (historyWeekFilter) {
  historyWeekFilter.addEventListener('change', () => {
    historyState.weekStart = String(historyWeekFilter.value || '').trim();
    if (!historyState.weekStart) {
      return;
    }
    void loadHistoryModalData().catch(handleHistoryLoadError);
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && historyModal && !historyModal.classList.contains('hidden')) {
    closeHistoryModal();
  }
});

if (isDriverMode) {
  logoutBtn.style.display = 'inline-flex';
  logoutBtn.addEventListener('click', async () => {
    const driverToken = token();
    stopNotificationsPolling();
    notificationsStarted = false;
    try {
      if (driverToken) {
        await fetch('/api/driver/logout', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${driverToken}`
          }
        });
      }
    } finally {
      localStorage.removeItem(DRIVER_TOKEN_KEY);
      window.location.href = '/driverlogin';
    }
  });
}

updateTabState();
void loadDriverView().catch(handleLoadError);
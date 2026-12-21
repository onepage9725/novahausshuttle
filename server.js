const path = require('path');
const crypto = require('crypto');
require('dotenv').config();
const express = require('express');
const dayjs = require('dayjs');
const {
  initDb,
  getActiveWeekStart,
  ensureTripsForDate,
  listTripsByDate,
  tryBookTrip,
  getTripsByIds,
  listStudentBookingsByDates,
  verifyStudentName,
  getStudentProfileByName,
  listStudents,
  createStudent,
  updateStudent,
  deleteStudent,
  listBookingHistory,
  deleteBookingById,
  listStudentWeekBookings,
  replaceStudentDayBookings,
  listDriverWeekView,
  invalidateDriverWeekEnsureCache
} = require('./src/db');

const VALID_LOCATIONS = new Set(['AERA', 'HELIX']);
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || 'NovaAdmin123@';
const DRIVER_PASSCODE_A = process.env.DRIVER_PASSCODE_A || 'Nova123123@';
const DRIVER_PASSCODE_B = process.env.DRIVER_PASSCODE_B || 'Nova123123@@';
const SESSION_SECRET = process.env.SESSION_SECRET || 'novashuttle-session-secret-change-me';
const WEEK_TRIPS_CACHE_TTL_MS = 15 * 1000;
const DRIVER_VIEW_CACHE_TTL_MS = 15 * 1000;
const weekTripsCache = new Map();
const driverViewCache = new Map();
const roleNotifications = [];
const adminNotificationClients = new Set();
const driverNotificationClients = new Set();
const MAX_ROLE_NOTIFICATIONS = 200;
let nextRoleNotificationId = 1;

const app = express();
const PORT = process.env.PORT || 3000;
let dbInitPromise = null;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/logo.png', express.static(path.join(__dirname, 'logo.png')));
app.use('/novahauslogo.png', express.static(path.join(__dirname, 'novahauslogo.png')));

function ensureDbInitialized() {
  if (!dbInitPromise) {
    dbInitPromise = initDb().catch((error) => {
      dbInitPromise = null;
      throw error;
    });
  }

  return dbInitPromise;
}

app.use('/api', async (_req, res, next) => {
  try {
    await ensureDbInitialized();
    return next();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

function createAdminToken() {
  const token = createSignedSessionToken({ role: 'admin' });
  return { token };
}

function createDriverToken(bus) {
  const token = createSignedSessionToken({ role: 'driver', bus });
  return { token, expiresAt: null, bus };
}

function encodeSessionPayload(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function signSessionPayload(encodedPayload) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest('base64url');
}

function createSignedSessionToken(payload) {
  const encodedPayload = encodeSessionPayload({
    ...payload,
    issuedAt: Date.now()
  });
  const signature = signSessionPayload(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

function verifySignedSessionToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) {
    return null;
  }

  const expectedSignature = signSessionPayload(encodedPayload);
  const providedBuf = Buffer.from(providedSignature, 'utf8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_error) {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const session = verifySignedSessionToken(token);

  if (!token || !session || session.role !== 'admin') {
    return res.status(401).json({ error: 'Unauthorized admin access.' });
  }

  req.adminSession = session;
  return next();
}

function requireDriver(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const session = verifySignedSessionToken(token);

  if (!token || !session || session.role !== 'driver') {
    return res.status(401).json({ error: 'Unauthorized driver access.' });
  }

  if (!['A', 'B'].includes(String(session.bus || '').toUpperCase())) {
    return res.status(401).json({ error: 'Unauthorized driver access.' });
  }

  req.driverSession = session;
  return next();
}

function buildWeekTripsCacheKey(location, weekStart) {
  return `${location}|${weekStart}`;
}

function getCachedWeekTrips(cacheKey) {
  const entry = weekTripsCache.get(cacheKey);
  if (!entry) {
    return null;
  }

  if (Date.now() > entry.expiresAt) {
    weekTripsCache.delete(cacheKey);
    return null;
  }

  return entry.payload;
}

function setCachedWeekTrips(cacheKey, payload) {
  weekTripsCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + WEEK_TRIPS_CACHE_TTL_MS
  });
}

function invalidateWeekTripsCache() {
  weekTripsCache.clear();
  driverViewCache.clear();
  invalidateDriverWeekEnsureCache();
}

function buildDriverViewCacheKey({ endpoint, location, bus, weekStart, includeWeeks }) {
  return [endpoint, location || 'ALL', bus || 'ALL', weekStart || '', includeWeeks ? '1' : '0'].join('|');
}

function getCachedDriverView(cacheKey) {
  const entry = driverViewCache.get(cacheKey);
  if (!entry) {
    return null;
  }

  if (Date.now() > entry.expiresAt) {
    driverViewCache.delete(cacheKey);
    return null;
  }

  return entry.payload;
}

function setCachedDriverView(cacheKey, payload) {
  driverViewCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + DRIVER_VIEW_CACHE_TTL_MS
  });
}

function logDriverViewTiming({ endpoint, source, bus, location, includeWeeks, weekStart, startedAt }) {
  const durationMs = Date.now() - startedAt;
  console.info(
    '[driver-view]',
    `endpoint=${endpoint}`,
    `source=${source}`,
    `bus=${bus || 'ALL'}`,
    `location=${location || 'ALL'}`,
    `includeWeeks=${includeWeeks ? '1' : '0'}`,
    `weekStart=${weekStart || '-'}`,
    `durationMs=${durationMs}`
  );
}

function createRoleNotification(message) {
  const entry = {
    id: nextRoleNotificationId++,
    message,
    createdAt: new Date().toISOString(),
    createdAtMs: Date.now()
  };

  roleNotifications.push(entry);
  if (roleNotifications.length > MAX_ROLE_NOTIFICATIONS) {
    roleNotifications.splice(0, roleNotifications.length - MAX_ROLE_NOTIFICATIONS);
  }

  const payload = JSON.stringify(entry);
  for (const client of adminNotificationClients) {
    client.write(`event: notification\n`);
    client.write(`data: ${payload}\n\n`);
  }
  for (const client of driverNotificationClients) {
    client.write(`event: notification\n`);
    client.write(`data: ${payload}\n\n`);
  }
}

function formatTripTime(time) {
  const [hourRaw, minuteRaw] = String(time || '').split(':').map(Number);
  if (!Number.isInteger(hourRaw) || !Number.isInteger(minuteRaw)) {
    return String(time || '-');
  }

  const hour12 = hourRaw % 12 || 12;
  const ampm = hourRaw >= 12 ? 'PM' : 'AM';
  return `${hour12}:${String(minuteRaw).padStart(2, '0')} ${ampm}`;
}

function buildChangeNotificationMessage(studentName, results) {
  const dayChanges = (results || []).map((entry) => {
    const dayLabel = dayjs(entry.date, 'YYYY-MM-DD', true).format('dddd YYYY-MM-DD');
    const trips = Array.isArray(entry.trips) ? entry.trips : [];
    if (!trips.length) {
      return `${dayLabel}: skipped`;
    }

    const times = trips
      .map((trip) => ({
        timeRaw: String(trip.time || ''),
        label: formatTripTime(trip.time)
      }))
      .sort((a, b) => a.timeRaw.localeCompare(b.timeRaw))
      .map((item) => item.label);

    return `${dayLabel}: ${times.join(', ')}`;
  });

  return `${studentName} changed shuttle time: ${dayChanges.join(' | ')}`;
}

function listRoleNotifications({ sinceMs, limit }) {
  const boundedLimit = Math.min(Math.max(limit || 20, 1), 100);
  const normalizedSinceMs = Number.isFinite(sinceMs) && sinceMs > 0 ? sinceMs : 0;
  const visible = normalizedSinceMs > 0
    ? roleNotifications.filter((item) => item.createdAtMs > normalizedSinceMs)
    : roleNotifications;

  return visible.slice(-boundedLimit);
}

app.post('/api/admin/login', (req, res) => {
  const passcode = String(req.body.passcode || '');
  if (passcode !== ADMIN_PASSCODE) {
    return res.status(401).json({ error: 'Invalid passcode.' });
  }

  const session = createAdminToken();
  return res.json({ success: true, token: session.token });
});

app.post('/api/admin/logout', requireAdmin, (req, res) => {
  return res.json({ success: true });
});

app.post('/api/driver/login', (req, res) => {
  const passcode = String(req.body.passcode || '');

  if (passcode === DRIVER_PASSCODE_A) {
    const session = createDriverToken('A');
    return res.json({ success: true, token: session.token, expiresAt: session.expiresAt, bus: 'A' });
  }

  if (passcode === DRIVER_PASSCODE_B) {
    const session = createDriverToken('B');
    return res.json({ success: true, token: session.token, expiresAt: session.expiresAt, bus: 'B' });
  }

  return res.status(401).json({ error: 'Invalid driver passcode.' });
});

app.post('/api/driver/logout', requireDriver, (req, res) => {
  return res.json({ success: true });
});

app.get('/api/driver/session', requireDriver, (req, res) => {
  return res.json({ success: true, bus: req.driverSession.bus || 'A' });
});

app.get('/api/admin/notifications', requireAdmin, (req, res) => {
  const sinceMs = Number(req.query.sinceMs || 0);
  const limit = Number(req.query.limit || 20);
  const notifications = listRoleNotifications({ sinceMs, limit });
  return res.json({ success: true, notifications });
});

app.get('/api/driver/notifications', requireDriver, (req, res) => {
  const sinceMs = Number(req.query.sinceMs || 0);
  const limit = Number(req.query.limit || 20);
  const notifications = listRoleNotifications({ sinceMs, limit });
  return res.json({ success: true, notifications });
});

app.get('/api/admin/notifications/stream', (req, res) => {
  const token = String(req.query.token || '').trim();
  const session = verifySignedSessionToken(token);
  if (!token || !session || session.role !== 'admin') {
    return res.status(401).json({ error: 'Unauthorized admin access.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(`event: ready\ndata: {"ok":true}\n\n`);

  adminNotificationClients.add(res);

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    adminNotificationClients.delete(res);
  });
});

app.get('/api/driver/notifications/stream', (req, res) => {
  const token = String(req.query.token || '').trim();
  const session = verifySignedSessionToken(token);
  if (!token || !session || session.role !== 'driver') {
    return res.status(401).json({ error: 'Unauthorized driver access.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(`event: ready\ndata: {"ok":true}\n\n`);

  driverNotificationClients.add(res);

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    driverNotificationClients.delete(res);
  });
});

app.get('/api/admin/students', requireAdmin, async (_req, res) => {
  try {
    const students = await listStudents();
    return res.json({ students });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/admin/students', requireAdmin, async (req, res) => {
  try {
    const student = await createStudent(req.body.fullName, req.body.contactNumber, req.body.remark);
    return res.json({ success: true, student });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.put('/api/admin/students/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!id || Number.isNaN(id)) {
    return res.status(400).json({ error: 'Invalid student id.' });
  }

  try {
    const student = await updateStudent(id, req.body.fullName, req.body.contactNumber, req.body.remark);
    return res.json({ success: true, student });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.delete('/api/admin/students/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!id || Number.isNaN(id)) {
    return res.status(400).json({ error: 'Invalid student id.' });
  }

  try {
    await deleteStudent(id);
    return res.json({ success: true });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

app.get('/adminportal', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'adminportal.html'));
});

app.get('/adminhistory', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'adminhistory.html'));
});

app.get('/driverlogin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'driverlogin.html'));
});

app.get('/driverview', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'driverview.html'));
});

app.get('/api/admin/bookings', requireAdmin, async (req, res) => {
  const weekStart = req.query.weekStart ? String(req.query.weekStart) : '';
  const bus = req.query.bus ? String(req.query.bus).toUpperCase() : '';
  const location = req.query.location ? String(req.query.location).toUpperCase() : '';
  const studentName = req.query.studentName ? String(req.query.studentName).trim() : '';

  if (weekStart && !dayjs(weekStart, 'YYYY-MM-DD', true).isValid()) {
    return res.status(400).json({ error: 'Invalid weekStart date format. Use YYYY-MM-DD.' });
  }

  if (bus && !['A', 'B'].includes(bus)) {
    return res.status(400).json({ error: 'Invalid bus filter.' });
  }

  if (location && !VALID_LOCATIONS.has(location)) {
    return res.status(400).json({ error: 'Invalid location filter.' });
  }

  try {
    const payload = await listBookingHistory({
      weekStart: weekStart || null,
      bus: bus || null,
      location: location || null,
      studentName: studentName || null
    });

    return res.json(payload);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/admin/driver-view', requireAdmin, async (req, res) => {
  const startedAt = Date.now();
  const locationRaw = req.query.location ? String(req.query.location).toUpperCase() : '';
  const location = locationRaw && locationRaw !== 'ALL' ? locationRaw : '';
  const bus = req.query.bus ? String(req.query.bus).toUpperCase() : '';
  const weekStart = req.query.weekStart ? String(req.query.weekStart) : '';
  const includeWeeks = String(req.query.includeWeeks || '') === '1';

  if (location && !VALID_LOCATIONS.has(location)) {
    return res.status(400).json({ error: 'Invalid location filter.' });
  }

  if (bus && !['A', 'B'].includes(bus)) {
    return res.status(400).json({ error: 'Invalid bus filter.' });
  }

  if (weekStart && !dayjs(weekStart, 'YYYY-MM-DD', true).isValid()) {
    return res.status(400).json({ error: 'Invalid weekStart date format. Use YYYY-MM-DD.' });
  }

  const cacheKey = buildDriverViewCacheKey({
    endpoint: 'admin',
    location,
    bus,
    weekStart,
    includeWeeks
  });

  const cachedPayload = getCachedDriverView(cacheKey);
  if (cachedPayload) {
    logDriverViewTiming({
      endpoint: 'admin',
      source: 'cache',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.json(cachedPayload);
  }

  try {
    const payload = await listDriverWeekView({
      location: location || null,
      bus: bus || null,
      weekStart: weekStart || null,
      includeAvailableWeeks: includeWeeks
    });
    setCachedDriverView(cacheKey, payload);
    logDriverViewTiming({
      endpoint: 'admin',
      source: 'db',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.json(payload);
  } catch (error) {
    logDriverViewTiming({
      endpoint: 'admin',
      source: 'error',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/driver/view', requireDriver, async (req, res) => {
  const startedAt = Date.now();
  const locationRaw = req.query.location ? String(req.query.location).toUpperCase() : '';
  const location = locationRaw && locationRaw !== 'ALL' ? locationRaw : '';
  const bus = req.query.bus ? String(req.query.bus).toUpperCase() : 'A';
  const weekStart = req.query.weekStart ? String(req.query.weekStart) : '';
  const includeWeeks = String(req.query.includeWeeks || '') === '1';

  if (location && !VALID_LOCATIONS.has(location)) {
    return res.status(400).json({ error: 'Invalid location filter.' });
  }

  if (!['A', 'B'].includes(bus)) {
    return res.status(400).json({ error: 'Invalid bus filter.' });
  }

  if (weekStart && !dayjs(weekStart, 'YYYY-MM-DD', true).isValid()) {
    return res.status(400).json({ error: 'Invalid weekStart date format. Use YYYY-MM-DD.' });
  }

  const cacheKey = buildDriverViewCacheKey({
    endpoint: 'driver',
    location,
    bus,
    weekStart,
    includeWeeks
  });

  const cachedPayload = getCachedDriverView(cacheKey);
  if (cachedPayload) {
    logDriverViewTiming({
      endpoint: 'driver',
      source: 'cache',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.json(cachedPayload);
  }

  try {
    const payload = await listDriverWeekView({
      location: location || null,
      bus,
      weekStart: weekStart || null,
      includeAvailableWeeks: includeWeeks
    });
    setCachedDriverView(cacheKey, payload);
    logDriverViewTiming({
      endpoint: 'driver',
      source: 'db',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.json(payload);
  } catch (error) {
    logDriverViewTiming({
      endpoint: 'driver',
      source: 'error',
      bus,
      location,
      includeWeeks,
      weekStart,
      startedAt
    });
    return res.status(500).json({ error: error.message });
  }
});

app.delete('/api/admin/bookings/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!id || Number.isNaN(id)) {
    return res.status(400).json({ error: 'Invalid booking id.' });
  }

  try {
    const result = await deleteBookingById(id);
    invalidateWeekTripsCache();
    return res.json(result);
  } catch (error) {
    if (String(error.message || '').toLowerCase().includes('not found')) {
      return res.status(404).json({ error: error.message });
    }
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/students/verify', async (req, res) => {
  try {
    const student = await getStudentProfileByName(req.body.fullName);
    if (!student) {
      return res.status(401).json({ error: 'Name not found. Please enter full name with correct capital letters and spacing.' });
    }

    return res.json({ success: true, student });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/students/week-bookings', async (req, res) => {
  const fullName = String(req.query.fullName || '').trim();
  if (!fullName) {
    return res.status(400).json({ error: 'Student full name is required.' });
  }

  try {
    const valid = await verifyStudentName(fullName);
    if (!valid) {
      return res.status(401).json({ error: 'Name not found. Please enter full name with correct capital letters and spacing.' });
    }

    const payload = await listStudentWeekBookings(fullName);
    return res.json(payload);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.post('/api/students/change-days', async (req, res) => {
  const studentName = String(req.body.studentName || '').trim();
  const changes = Array.isArray(req.body.changes) ? req.body.changes : [];

  if (!studentName) {
    return res.status(400).json({ error: 'Student name is required.' });
  }

  if (changes.length === 0) {
    return res.status(400).json({ error: 'No day changes submitted.' });
  }

  try {
    const valid = await verifyStudentName(studentName);
    if (!valid) {
      return res.status(401).json({ error: 'Name not found. Please enter full name with correct capital letters and spacing.' });
    }

    const results = [];
    for (const change of changes) {
      const date = String((change && change.date) || '').trim();
      const tripIds = Array.isArray(change && change.tripIds) ? change.tripIds : [];

      if (!dayjs(date, 'YYYY-MM-DD', true).isValid()) {
        return res.status(400).json({ error: 'Invalid date found in day changes.' });
      }

      const result = await replaceStudentDayBookings(studentName, date, tripIds);
      results.push(result);
    }

    invalidateWeekTripsCache();
    createRoleNotification(buildChangeNotificationMessage(studentName, results));
    return res.json({ success: true, results });
  } catch (error) {
    return res.status(409).json({ error: error.message });
  }
});

app.get('/api/trips', async (req, res) => {
  const date = req.query.date;
  const location = (req.query.location || 'AERA').toUpperCase();

  if (!date || !dayjs(date, 'YYYY-MM-DD', true).isValid()) {
    return res.status(400).json({
      error: 'Please provide a valid date in YYYY-MM-DD format.'
    });
  }

  if (!VALID_LOCATIONS.has(location)) {
    return res.status(400).json({
      error: 'Invalid location selected.'
    });
  }

  try {
    await ensureTripsForDate(date, location);
    const trips = await listTripsByDate(date, location);
    return res.json({ date, location, trips });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('/api/week-trips', async (req, res) => {
  const date = req.query.date;
  const location = (req.query.location || 'AERA').toUpperCase();

  if (date && !dayjs(date, 'YYYY-MM-DD', true).isValid()) {
    return res.status(400).json({
      error: 'Please provide a valid date in YYYY-MM-DD format.'
    });
  }

  if (!VALID_LOCATIONS.has(location)) {
    return res.status(400).json({
      error: 'Invalid location selected.'
    });
  }

  let activeWeekStart;
  try {
    activeWeekStart = await getActiveWeekStart();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  const cacheKey = buildWeekTripsCacheKey(location, activeWeekStart);
  const cachedPayload = getCachedWeekTrips(cacheKey);
  if (cachedPayload) {
    return res.json({
      anchorDate: date || activeWeekStart,
      ...cachedPayload
    });
  }

  const monday = new Date(`${activeWeekStart}T00:00:00`);

  let days = [];
  try {
    const jobs = Array.from({ length: 5 }, (_unused, i) => i).map(async (i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const targetDate = dayjs(d).format('YYYY-MM-DD');

      await ensureTripsForDate(targetDate, location);
      const trips = await listTripsByDate(targetDate, location);

      return {
        date: targetDate,
        location,
        trips
      };
    });

    days = await Promise.all(jobs);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  const responsePayload = {
    location,
    weekStart: activeWeekStart,
    days
  };

  setCachedWeekTrips(cacheKey, responsePayload);

  return res.json({
    anchorDate: date || activeWeekStart,
    ...responsePayload
  });
});

app.post('/api/book', async (req, res) => {
  const { tripId, studentName } = req.body;

  if (!tripId || Number.isNaN(Number(tripId))) {
    return res.status(400).json({
      error: 'Invalid trip selected.'
    });
  }

  let selectedTrip;
  try {
    const rows = await getTripsByIds([Number(tripId)]);
    selectedTrip = rows[0];
    if (!selectedTrip) {
      return res.status(400).json({ error: 'Invalid trip selected.' });
    }
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  const normalizedStudentName = String(studentName || '').trim();
  if (normalizedStudentName) {
    try {
      const existingBookings = await listStudentBookingsByDates(normalizedStudentName, [selectedTrip.date]);
      const hasConflict = existingBookings.some(
        (booking) => booking.date === selectedTrip.date && booking.direction === selectedTrip.direction
      );

      if (hasConflict) {
        return res.status(409).json({
          error: `You already have a ${selectedTrip.direction.toLowerCase()} booking on ${selectedTrip.date}. Only one is allowed per day.`
        });
      }
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  let result;
  try {
    result = await tryBookTrip(Number(tripId), normalizedStudentName || null);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  if (!result.success) {
    return res.status(409).json({
      error: 'This shuttle is now full. Please select another time.'
    });
  }

  invalidateWeekTripsCache();

  return res.json({
    success: true,
    trip: result.trip
  });
});

function countByDayDirection(trips) {
  const counts = new Map();

  trips.forEach((trip) => {
    const key = `${trip.date}|${trip.direction}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  return counts;
}

app.post('/api/book-batch', async (req, res) => {
  const studentName = String(req.body.studentName || '').trim();
  const selections = Array.isArray(req.body.selections) ? req.body.selections : [];

  if (!studentName) {
    return res.status(400).json({ error: 'Student name is required.' });
  }

  if (selections.length === 0) {
    return res.status(400).json({ error: 'Please select at least one timeslot before proceeding.' });
  }

  const tripIds = selections
    .map((item) => Number(item && item.tripId))
    .filter((id) => Number.isInteger(id) && id > 0);

  const uniqueTripIds = Array.from(new Set(tripIds));
  if (uniqueTripIds.length !== selections.length) {
    return res.status(400).json({ error: 'Duplicate trip selections are not allowed.' });
  }

  try {
    const studentValid = await verifyStudentName(studentName);
    if (!studentValid) {
      return res.status(401).json({ error: 'Name not found. Please enter full name with correct capital letters and spacing.' });
    }

    const selectedTrips = await getTripsByIds(uniqueTripIds);
    if (selectedTrips.length !== uniqueTripIds.length) {
      return res.status(400).json({ error: 'One or more selected timeslots are invalid. Please refresh and try again.' });
    }

    const requestedCounts = countByDayDirection(selectedTrips);
    for (const [key, count] of requestedCounts.entries()) {
      if (count > 1) {
        const [date, direction] = key.split('|');
        return res.status(409).json({
          error: `Only one ${direction.toLowerCase()} trip can be selected on ${date}.`
        });
      }
    }

    const selectedDates = Array.from(new Set(selectedTrips.map((trip) => trip.date)));
    const existingBookings = await listStudentBookingsByDates(studentName, selectedDates);
    const existingCounts = countByDayDirection(existingBookings);

    for (const [key, requested] of requestedCounts.entries()) {
      const existing = existingCounts.get(key) || 0;
      if (existing + requested > 1) {
        const [date, direction] = key.split('|');
        return res.status(409).json({
          error: `You already have a ${direction.toLowerCase()} booking on ${date}. Only one is allowed per day.`
        });
      }
    }

    const bookedTrips = [];
    try {
      for (const trip of selectedTrips) {
        const result = await tryBookTrip(trip.id, studentName);
        if (!result.success) {
          throw new Error('One of the selected trips is now full. Please review your selections and submit again.');
        }
        bookedTrips.push(result.trip);
      }
    } catch (bookingError) {
      // Roll back any successful bookings from this batch to prevent partial saves.
      if (bookedTrips.length > 0) {
        try {
          const rollbackDates = Array.from(new Set(bookedTrips.map((trip) => trip.date).filter(Boolean)));
          const currentStudentBookings = await listStudentBookingsByDates(studentName, rollbackDates);

          for (const trip of bookedTrips) {
            const matchingBooking = currentStudentBookings.find((booking) => booking.tripId === trip.id);
            if (matchingBooking) {
              await deleteBookingById(matchingBooking.id);
            }
          }
        } catch (rollbackError) {
          return res.status(500).json({
            error: `Booking failed and automatic rollback also failed. ${rollbackError.message}`
          });
        }
      }

      const message = bookingError && bookingError.message
        ? bookingError.message
        : 'Unable to submit selected trips.';

      const statusCode = message.toLowerCase().includes('full') ? 409 : 500;
      return res.status(statusCode).json({ error: message, bookedCount: 0 });
    }

    invalidateWeekTripsCache();
    return res.json({
      success: true,
      bookedCount: bookedTrips.length,
      trips: bookedTrips
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function startServer() {
  try {
    await ensureDbInitialized();
    app.listen(PORT, () => {
      console.log(`NovaHaus shuttle app running at http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('Failed to initialize server:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  void startServer();
}

module.exports = app;
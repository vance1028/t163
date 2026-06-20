'use strict';

const { getPool } = require('../db');
const { hashPassword } = require('../utils/password');

/** 数据仓储层：SQL 集中此处，路由层只调用这些 async 方法，对外返回 camelCase。 */

/* ----------------------------- 映射 ----------------------------- */
function mapUser(r) {
  if (!r) return null;
  return { id: r.id, username: r.username, name: r.name, role: r.role, status: r.status, createdAt: r.created_at };
}
function mapUserWithHash(r) { return r ? { ...mapUser(r), passwordHash: r.password_hash } : null; }
function mapCanteen(r) {
  if (!r) return null;
  return { id: r.id, code: r.code, name: r.name, district: r.district, address: r.address, lng: r.lng ? Number(r.lng) : null, lat: r.lat ? Number(r.lat) : null, capacity: r.capacity, keepWarmMinutes: r.keep_warm_minutes, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}
function mapElder(r) {
  if (!r) return null;
  return { id: r.id, code: r.code, name: r.name, gender: r.gender, age: r.age, phone: r.phone, subsidyLevel: r.subsidy_level, dietary: r.dietary, canteenId: r.canteen_id, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}
function mapMeal(r) {
  if (!r) return null;
  return { id: r.id, canteenId: r.canteen_id, serveDate: r.serve_date, mealType: r.meal_type, dishName: r.dish_name, priceCents: r.price_cents, keepWarmMinutes: r.keep_warm_minutes, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
}
function mapOrder(r) {
  if (!r) return null;
  return { id: r.id, elderId: r.elder_id, mealId: r.meal_id, diningType: r.dining_type, qty: r.qty, amountCents: r.amount_cents, subsidyCents: r.subsidy_cents, payCents: r.pay_cents, status: r.status, deliveryAddressId: r.delivery_address_id, twStart: r.tw_start, twEnd: r.tw_end, createdAt: r.created_at, updatedAt: r.updated_at };
}

/* ----------------------------- 用户 ----------------------------- */
async function getUserByUsername(u) { const [r] = await getPool().query('SELECT * FROM users WHERE username=?', [u]); return mapUserWithHash(r[0]); }
async function getUserById(id) { const [r] = await getPool().query('SELECT * FROM users WHERE id=?', [id]); return mapUser(r[0]); }
async function listUsers() { const [r] = await getPool().query('SELECT * FROM users ORDER BY id'); return r.map(mapUser); }
async function createUser({ username, password, name, role = 'VIEWER', status = 'ACTIVE' }) {
  const [x] = await getPool().query('INSERT INTO users (username,password_hash,name,role,status) VALUES (?,?,?,?,?)', [username, hashPassword(password), name, role, status]);
  return getUserById(x.insertId);
}
async function updateUser(id, f) {
  const sets = []; const p = [];
  for (const [k, col] of Object.entries({ name: 'name', role: 'role', status: 'status' })) if (f[k] !== undefined) { sets.push(`${col}=?`); p.push(f[k]); }
  if (f.password !== undefined) { sets.push('password_hash=?'); p.push(hashPassword(f.password)); }
  if (sets.length) { p.push(id); await getPool().query(`UPDATE users SET ${sets.join(',')} WHERE id=?`, p); }
  return getUserById(id);
}
async function deleteUser(id) { const [x] = await getPool().query('DELETE FROM users WHERE id=?', [id]); return x.affectedRows > 0; }
async function countUsers() { const [r] = await getPool().query('SELECT COUNT(*) AS n FROM users'); return r[0].n; }

/* ----------------------------- 助餐点 ----------------------------- */
async function listCanteens({ district, status, keyword } = {}) {
  const w = []; const p = [];
  if (district) { w.push('district=?'); p.push(district); }
  if (status) { w.push('status=?'); p.push(status); }
  if (keyword) { w.push('(code LIKE ? OR name LIKE ?)'); const k = `%${keyword}%`; p.push(k, k); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM canteens ${c} ORDER BY id DESC`, p); return r.map(mapCanteen);
}
async function getCanteenById(id) { const [r] = await getPool().query('SELECT * FROM canteens WHERE id=?', [id]); return mapCanteen(r[0]); }
async function getCanteenByCode(code) { const [r] = await getPool().query('SELECT * FROM canteens WHERE code=?', [code]); return mapCanteen(r[0]); }
async function createCanteen(d) {
  const [x] = await getPool().query('INSERT INTO canteens (code,name,district,address,lng,lat,capacity,keep_warm_minutes,status) VALUES (?,?,?,?,?,?,?,?,?)',
    [d.code, d.name, d.district, d.address || '', d.lng ?? null, d.lat ?? null, d.capacity || 0, d.keepWarmMinutes ?? 45, d.status || 'OPEN']);
  return getCanteenById(x.insertId);
}
async function updateCanteen(id, d) {
  const sets = []; const p = [];
  for (const [k, col] of Object.entries({ name: 'name', district: 'district', address: 'address', lng: 'lng', lat: 'lat', capacity: 'capacity', keepWarmMinutes: 'keep_warm_minutes', status: 'status' })) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE canteens SET ${sets.join(',')} WHERE id=?`, p); }
  return getCanteenById(id);
}
async function deleteCanteen(id) { const [x] = await getPool().query('DELETE FROM canteens WHERE id=?', [id]); return x.affectedRows > 0; }

/* ----------------------------- 长者 ----------------------------- */
async function listElders({ canteenId, subsidyLevel, status, keyword } = {}) {
  const w = []; const p = [];
  if (canteenId !== undefined) { w.push('canteen_id=?'); p.push(canteenId); }
  if (subsidyLevel) { w.push('subsidy_level=?'); p.push(subsidyLevel); }
  if (status) { w.push('status=?'); p.push(status); }
  if (keyword) { w.push('(code LIKE ? OR name LIKE ? OR phone LIKE ?)'); const k = `%${keyword}%`; p.push(k, k, k); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM elders ${c} ORDER BY id DESC`, p); return r.map(mapElder);
}
async function getElderById(id) { const [r] = await getPool().query('SELECT * FROM elders WHERE id=?', [id]); return mapElder(r[0]); }
async function getElderByCode(code) { const [r] = await getPool().query('SELECT * FROM elders WHERE code=?', [code]); return mapElder(r[0]); }
async function createElder(d) {
  const [x] = await getPool().query('INSERT INTO elders (code,name,gender,age,phone,subsidy_level,dietary,canteen_id,status) VALUES (?,?,?,?,?,?,?,?,?)',
    [d.code, d.name, d.gender || 'U', d.age || 0, d.phone || '', d.subsidyLevel || 'C', d.dietary || '', d.canteenId ?? null, d.status || 'ACTIVE']);
  return getElderById(x.insertId);
}
async function updateElder(id, d) {
  const map = { name: 'name', gender: 'gender', age: 'age', phone: 'phone', subsidyLevel: 'subsidy_level', dietary: 'dietary', canteenId: 'canteen_id', status: 'status' };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE elders SET ${sets.join(',')} WHERE id=?`, p); }
  return getElderById(id);
}
async function deleteElder(id) { const [x] = await getPool().query('DELETE FROM elders WHERE id=?', [id]); return x.affectedRows > 0; }

/* ----------------------------- 餐次 ----------------------------- */
async function listMeals({ canteenId, serveDate, mealType, status } = {}) {
  const w = []; const p = [];
  if (canteenId !== undefined) { w.push('canteen_id=?'); p.push(canteenId); }
  if (serveDate) { w.push('serve_date=?'); p.push(serveDate); }
  if (mealType) { w.push('meal_type=?'); p.push(mealType); }
  if (status) { w.push('status=?'); p.push(status); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM meals ${c} ORDER BY serve_date DESC, id DESC`, p); return r.map(mapMeal);
}
async function getMealById(id) { const [r] = await getPool().query('SELECT * FROM meals WHERE id=?', [id]); return mapMeal(r[0]); }
async function createMeal(d) {
  const [x] = await getPool().query('INSERT INTO meals (canteen_id,serve_date,meal_type,dish_name,price_cents,keep_warm_minutes,status) VALUES (?,?,?,?,?,?,?)',
    [d.canteenId, d.serveDate, d.mealType || 'LUNCH', d.dishName, d.priceCents || 0, d.keepWarmMinutes ?? null, d.status || 'PUBLISHED']);
  return getMealById(x.insertId);
}
async function updateMeal(id, d) {
  const map = { serveDate: 'serve_date', mealType: 'meal_type', dishName: 'dish_name', priceCents: 'price_cents', keepWarmMinutes: 'keep_warm_minutes', status: 'status' };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE meals SET ${sets.join(',')} WHERE id=?`, p); }
  return getMealById(id);
}
async function deleteMeal(id) { const [x] = await getPool().query('DELETE FROM meals WHERE id=?', [id]); return x.affectedRows > 0; }

/* ----------------------------- 订餐 ----------------------------- */
async function listOrders({ elderId, mealId, status } = {}) {
  const w = []; const p = [];
  if (elderId !== undefined) { w.push('elder_id=?'); p.push(elderId); }
  if (mealId !== undefined) { w.push('meal_id=?'); p.push(mealId); }
  if (status) { w.push('status=?'); p.push(status); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM orders ${c} ORDER BY id DESC`, p); return r.map(mapOrder);
}
async function getOrderById(id) { const [r] = await getPool().query('SELECT * FROM orders WHERE id=?', [id]); return mapOrder(r[0]); }
async function createOrder(d) {
  const [x] = await getPool().query('INSERT INTO orders (elder_id,meal_id,dining_type,qty,amount_cents,subsidy_cents,pay_cents,status,delivery_address_id,tw_start,tw_end) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [d.elderId, d.mealId, d.diningType || 'DINE_IN', d.qty || 1, d.amountCents || 0, d.subsidyCents || 0, d.payCents || 0, d.status || 'RESERVED',
      d.deliveryAddressId ?? null, d.twStart ?? null, d.twEnd ?? null]);
  return getOrderById(x.insertId);
}
async function updateOrder(id, d) {
  const map = { diningType: 'dining_type', qty: 'qty', amountCents: 'amount_cents', subsidyCents: 'subsidy_cents', payCents: 'pay_cents', status: 'status', deliveryAddressId: 'delivery_address_id', twStart: 'tw_start', twEnd: 'tw_end' };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE orders SET ${sets.join(',')} WHERE id=?`, p); }
  return getOrderById(id);
}

/* ----------------------------- 配送地址 ----------------------------- */
function mapDeliveryAddress(r) {
  if (!r) return null;
  return {
    id: r.id, elderId: r.elder_id, label: r.label, address: r.address,
    lng: Number(r.lng), lat: Number(r.lat), floor: r.floor,
    isDefault: !!r.is_default, status: r.status,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
async function listDeliveryAddresses({ elderId, status } = {}) {
  const w = []; const p = [];
  if (elderId !== undefined) { w.push('elder_id=?'); p.push(elderId); }
  if (status) { w.push('status=?'); p.push(status); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM delivery_addresses ${c} ORDER BY is_default DESC, id ASC`, p);
  return r.map(mapDeliveryAddress);
}
async function getDeliveryAddressById(id) {
  const [r] = await getPool().query('SELECT * FROM delivery_addresses WHERE id=?', [id]);
  return mapDeliveryAddress(r[0]);
}
async function createDeliveryAddress(d) {
  if (d.isDefault) {
    await getPool().query('UPDATE delivery_addresses SET is_default=0, updated_at=CURRENT_TIMESTAMP(3) WHERE elder_id=?', [d.elderId]);
  }
  const [x] = await getPool().query(
    'INSERT INTO delivery_addresses (elder_id,label,address,lng,lat,floor,is_default,status) VALUES (?,?,?,?,?,?,?,?)',
    [d.elderId, d.label || '家', d.address, d.lng, d.lat, d.floor || '', d.isDefault ? 1 : 0, d.status || 'ACTIVE']
  );
  return getDeliveryAddressById(x.insertId);
}
async function updateDeliveryAddress(id, d) {
  if (d.isDefault) {
    const addr = await getDeliveryAddressById(id);
    if (addr) await getPool().query('UPDATE delivery_addresses SET is_default=0, updated_at=CURRENT_TIMESTAMP(3) WHERE elder_id=?', [addr.elderId]);
  }
  const map = { label: 'label', address: 'address', lng: 'lng', lat: 'lat', floor: 'floor', isDefault: 'is_default', status: 'status' };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE delivery_addresses SET ${sets.join(',')} WHERE id=?`, p); }
  return getDeliveryAddressById(id);
}
async function deleteDeliveryAddress(id) {
  const [x] = await getPool().query('DELETE FROM delivery_addresses WHERE id=?', [id]);
  return x.affectedRows > 0;
}

/* ----------------------------- 配送员 ----------------------------- */
function mapDeliveryStaff(r) {
  if (!r) return null;
  return {
    id: r.id, code: r.code, name: r.name, phone: r.phone, canteenId: r.canteen_id,
    workStart: r.work_start, workEnd: r.work_end, maxCapacity: r.max_capacity,
    vehicleType: r.vehicle_type, avgSpeedKmh: Number(r.avg_speed_kmh), status: r.status,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
async function listDeliveryStaff({ canteenId, status, keyword } = {}) {
  const w = []; const p = [];
  if (canteenId !== undefined) { w.push('canteen_id=?'); p.push(canteenId); }
  if (status) { w.push('status=?'); p.push(status); }
  if (keyword) { w.push('(code LIKE ? OR name LIKE ?)'); const k = `%${keyword}%`; p.push(k, k); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM delivery_staff ${c} ORDER BY id DESC`, p);
  return r.map(mapDeliveryStaff);
}
async function getDeliveryStaffById(id) {
  const [r] = await getPool().query('SELECT * FROM delivery_staff WHERE id=?', [id]);
  return mapDeliveryStaff(r[0]);
}
async function getDeliveryStaffByCode(code) {
  const [r] = await getPool().query('SELECT * FROM delivery_staff WHERE code=?', [code]);
  return mapDeliveryStaff(r[0]);
}
async function createDeliveryStaff(d) {
  const [x] = await getPool().query(
    'INSERT INTO delivery_staff (code,name,phone,canteen_id,work_start,work_end,max_capacity,vehicle_type,avg_speed_kmh,status) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [d.code, d.name, d.phone || '', d.canteenId, d.workStart || '10:00:00', d.workEnd || '14:00:00',
      d.maxCapacity || 5, d.vehicleType || 'EBIKE', d.avgSpeedKmh || 20, d.status || 'ACTIVE']
  );
  return getDeliveryStaffById(x.insertId);
}
async function updateDeliveryStaff(id, d) {
  const map = {
    name: 'name', phone: 'phone', canteenId: 'canteen_id',
    workStart: 'work_start', workEnd: 'work_end', maxCapacity: 'max_capacity',
    vehicleType: 'vehicle_type', avgSpeedKmh: 'avg_speed_kmh', status: 'status',
  };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE delivery_staff SET ${sets.join(',')} WHERE id=?`, p); }
  return getDeliveryStaffById(id);
}
async function deleteDeliveryStaff(id) {
  const [x] = await getPool().query('DELETE FROM delivery_staff WHERE id=?', [id]);
  return x.affectedRows > 0;
}

/* ----------------------------- 配送路线 & 站点 ----------------------------- */
function mapDeliveryRoute(r) {
  if (!r) return null;
  return {
    id: r.id, staffId: r.staff_id, serveDate: r.serve_date, mealType: r.meal_type,
    startTime: r.start_time, endTime: r.end_time,
    totalDistance: r.total_distance, totalDuration: r.total_duration, orderCount: r.order_count,
    status: r.status, planner: r.planner, remark: r.remark,
    createdAt: r.created_at, updatedAt: r.updated_at, stops: [],
  };
}
function mapDeliveryRouteStop(r) {
  if (!r) return null;
  return {
    id: r.id, routeId: r.route_id, stopIndex: r.stop_index, orderId: r.order_id,
    addressSnapshot: r.address_snapshot, lng: Number(r.lng), lat: Number(r.lat),
    twStart: r.tw_start, twEnd: r.tw_end,
    eta: r.eta, etd: r.etd,
    waitMinutes: r.wait_minutes, serviceMinutes: r.service_minutes,
    legDistance: r.leg_distance, legDuration: r.leg_duration,
    status: r.status,
  };
}

async function listDeliveryRoutes({ staffId, serveDate, mealType, status } = {}) {
  const w = []; const p = [];
  if (staffId !== undefined) { w.push('staff_id=?'); p.push(staffId); }
  if (serveDate) { w.push('serve_date=?'); p.push(serveDate); }
  if (mealType) { w.push('meal_type=?'); p.push(mealType); }
  if (status) { w.push('status=?'); p.push(status); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM delivery_routes ${c} ORDER BY serve_date DESC, id DESC`, p);
  return r.map(mapDeliveryRoute);
}

async function getDeliveryRouteById(id) {
  const [r] = await getPool().query('SELECT * FROM delivery_routes WHERE id=?', [id]);
  const route = mapDeliveryRoute(r[0]);
  if (!route) return null;
  const [stops] = await getPool().query('SELECT * FROM delivery_route_stops WHERE route_id=? ORDER BY stop_index ASC', [id]);
  route.stops = stops.map(mapDeliveryRouteStop);
  return route;
}

async function getDeliveryRoutesWithStops({ staffId, serveDate, mealType, status } = {}) {
  const routes = await listDeliveryRoutes({ staffId, serveDate, mealType, status });
  if (routes.length === 0) return [];
  const ids = routes.map(r => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const [stops] = await getPool().query(
    `SELECT * FROM delivery_route_stops WHERE route_id IN (${placeholders}) ORDER BY route_id, stop_index`,
    ids
  );
  const stopMap = new Map();
  for (const s of stops) {
    if (!stopMap.has(s.route_id)) stopMap.set(s.route_id, []);
    stopMap.get(s.route_id).push(mapDeliveryRouteStop(s));
  }
  for (const r of routes) {
    r.stops = stopMap.get(r.id) || [];
  }
  return routes;
}

async function createDeliveryRoute(d) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [x] = await conn.query(
      'INSERT INTO delivery_routes (staff_id,serve_date,meal_type,start_time,end_time,total_distance,total_duration,order_count,status,planner,remark) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [d.staffId, d.serveDate, d.mealType || 'LUNCH', d.startTime || null, d.endTime || null,
        d.totalDistance || 0, d.totalDuration || 0, d.orderCount || 0, d.status || 'PLANNED',
        d.planner || 'HEURISTIC_V1', d.remark || '']
    );
    const routeId = x.insertId;
    if (d.stops && d.stops.length > 0) {
      const vals = d.stops.map(s => [
        routeId, s.stopIndex, s.orderId, s.addressSnapshot, s.lng, s.lat,
        s.twStart, s.twEnd, s.eta, s.etd,
        s.waitMinutes || 0, s.serviceMinutes || 2,
        s.legDistance || 0, s.legDuration || 0,
        s.status || 'PENDING'
      ]);
      await conn.query(
        'INSERT INTO delivery_route_stops (route_id,stop_index,order_id,address_snapshot,lng,lat,tw_start,tw_end,eta,etd,wait_minutes,service_minutes,leg_distance,leg_duration,status) VALUES ?',
        [vals]
      );
      await conn.query('UPDATE delivery_routes SET order_count=? WHERE id=?', [d.stops.length, routeId]);
    }
    await conn.commit();
    return getDeliveryRouteById(routeId);
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function updateDeliveryRoute(id, d) {
  const map = { status: 'status', remark: 'remark' };
  const sets = []; const p = [];
  for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${col}=?`); p.push(d[k]); }
  if (sets.length) { sets.push('updated_at=CURRENT_TIMESTAMP(3)'); p.push(id); await getPool().query(`UPDATE delivery_routes SET ${sets.join(',')} WHERE id=?`, p); }
  return getDeliveryRouteById(id);
}

async function deleteDeliveryRoute(id) {
  const [x] = await getPool().query('DELETE FROM delivery_routes WHERE id=?', [id]);
  return x.affectedRows > 0;
}

/* ----------------------------- 不可配送订单 ----------------------------- */
function mapUndeliverableOrder(r) {
  if (!r) return null;
  return {
    id: r.id, orderId: r.order_id, serveDate: r.serve_date, mealType: r.meal_type,
    reasonCode: r.reason_code, reason: r.reason, createdAt: r.created_at,
  };
}
async function listUndeliverableOrders({ serveDate, mealType, reasonCode } = {}) {
  const w = []; const p = [];
  if (serveDate) { w.push('serve_date=?'); p.push(serveDate); }
  if (mealType) { w.push('meal_type=?'); p.push(mealType); }
  if (reasonCode) { w.push('reason_code=?'); p.push(reasonCode); }
  const c = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const [r] = await getPool().query(`SELECT * FROM undeliverable_orders ${c} ORDER BY id DESC`, p);
  return r.map(mapUndeliverableOrder);
}
async function createUndeliverableOrder(d) {
  const [x] = await getPool().query(
    'INSERT INTO undeliverable_orders (order_id,serve_date,meal_type,reason_code,reason) VALUES (?,?,?,?,?)',
    [d.orderId, d.serveDate, d.mealType, d.reasonCode, d.reason]
  );
  const [r] = await getPool().query('SELECT * FROM undeliverable_orders WHERE id=?', [x.insertId]);
  return mapUndeliverableOrder(r[0]);
}
async function clearUndeliverableOrders({ serveDate, mealType }) {
  const [x] = await getPool().query(
    'DELETE FROM undeliverable_orders WHERE serve_date=? AND meal_type=?',
    [serveDate, mealType]
  );
  return x.affectedRows;
}

/* ----------------------------- 辅助：加载待配送订单（含地址坐标） ----------------------------- */
async function getDeliveryOrdersForPlanning({ canteenId, serveDate, mealType }) {
  const sql = `
    SELECT o.id, o.elder_id, o.meal_id, o.qty, o.tw_start, o.tw_end,
           da.address, da.lng, da.lat,
           COALESCE(m.keep_warm_minutes, c.keep_warm_minutes) AS keep_warm_minutes
    FROM orders o
    JOIN elders e ON e.id = o.elder_id
    JOIN meals m ON m.id = o.meal_id
    JOIN canteens c ON c.id = m.canteen_id
    JOIN delivery_addresses da ON da.id = o.delivery_address_id
    WHERE o.dining_type = 'DELIVERY'
      AND o.status = 'RESERVED'
      AND m.canteen_id = ?
      AND m.serve_date = ?
      AND m.meal_type = ?
      AND da.status = 'ACTIVE'
      AND o.tw_start IS NOT NULL
      AND o.tw_end IS NOT NULL
    ORDER BY o.id
  `;
  const [rows] = await getPool().query(sql, [canteenId, serveDate, mealType]);
  return rows.map(r => ({
    id: r.id, elderId: r.elder_id, mealId: r.meal_id, qty: r.qty,
    address: r.address, lng: Number(r.lng), lat: Number(r.lat),
    twStart: r.tw_start, twEnd: r.tw_end,
    keepWarmMinutes: Number(r.keep_warm_minutes),
  }));
}

module.exports = {
  mapUser, mapCanteen, mapElder, mapMeal, mapOrder,
  getUserByUsername, getUserById, listUsers, createUser, updateUser, deleteUser, countUsers,
  listCanteens, getCanteenById, getCanteenByCode, createCanteen, updateCanteen, deleteCanteen,
  listElders, getElderById, getElderByCode, createElder, updateElder, deleteElder,
  listMeals, getMealById, createMeal, updateMeal, deleteMeal,
  listOrders, getOrderById, createOrder, updateOrder,
  mapDeliveryAddress, listDeliveryAddresses, getDeliveryAddressById, createDeliveryAddress, updateDeliveryAddress, deleteDeliveryAddress,
  mapDeliveryStaff, listDeliveryStaff, getDeliveryStaffById, getDeliveryStaffByCode, createDeliveryStaff, updateDeliveryStaff, deleteDeliveryStaff,
  mapDeliveryRoute, mapDeliveryRouteStop, listDeliveryRoutes, getDeliveryRouteById, getDeliveryRoutesWithStops, createDeliveryRoute, updateDeliveryRoute, deleteDeliveryRoute,
  mapUndeliverableOrder, listUndeliverableOrders, createUndeliverableOrder, clearUndeliverableOrders,
  getDeliveryOrdersForPlanning,
};

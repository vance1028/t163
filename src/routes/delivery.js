'use strict';

const express = require('express');
const store = require('../data/store');
const planner = require('../delivery/planner');
const { authRequired, requireRole } = require('../auth');
const { sendData, sendError, parseId } = require('../utils/http');

const router = express.Router();
router.use(authRequired);

/* ----------------------------- 配送地址 ----------------------------- */

router.get('/addresses', async (req, res, next) => {
  try {
    const { elderId, status } = req.query;
    const f = {};
    if (elderId !== undefined) f.elderId = Number(elderId);
    if (status) f.status = status;
    return sendData(res, 200, await store.listDeliveryAddresses(f));
  } catch (e) { return next(e); }
});

router.get('/addresses/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const addr = await store.getDeliveryAddressById(id);
    if (!addr) return sendError(res, 404, '配送地址不存在');
    return sendData(res, 200, addr);
  } catch (e) { return next(e); }
});

router.post('/addresses', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const { elderId, label, address, lng, lat, floor, isDefault } = req.body || {};
    if (!elderId || !address || lng === undefined || lat === undefined) {
      return sendError(res, 400, '长者、地址、经纬度不能为空');
    }
    const elder = await store.getElderById(Number(elderId));
    if (!elder) return sendError(res, 400, '长者不存在');
    const addr = await store.createDeliveryAddress({
      elderId: Number(elderId),
      label, address,
      lng: Number(lng), lat: Number(lat),
      floor, isDefault: !!isDefault,
    });
    return sendData(res, 201, addr);
  } catch (e) { return next(e); }
});

router.put('/addresses/:id', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const addr = await store.getDeliveryAddressById(id);
    if (!addr) return sendError(res, 404, '配送地址不存在');
    const d = {};
    for (const k of ['label', 'address', 'lng', 'lat', 'floor', 'isDefault', 'status']) {
      if (req.body[k] !== undefined) {
        d[k] = (k === 'lng' || k === 'lat') ? Number(req.body[k]) :
               (k === 'isDefault') ? !!req.body[k] : req.body[k];
      }
    }
    return sendData(res, 200, await store.updateDeliveryAddress(id, d));
  } catch (e) { return next(e); }
});

router.delete('/addresses/:id', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const ok = await store.deleteDeliveryAddress(id);
    if (!ok) return sendError(res, 404, '配送地址不存在');
    return sendData(res, 200, { ok: true });
  } catch (e) { return next(e); }
});

/* ----------------------------- 配送员 ----------------------------- */

router.get('/staff', async (req, res, next) => {
  try {
    const { canteenId, status, keyword } = req.query;
    const f = {};
    if (canteenId !== undefined) f.canteenId = Number(canteenId);
    if (status) f.status = status;
    if (keyword) f.keyword = keyword;
    return sendData(res, 200, await store.listDeliveryStaff(f));
  } catch (e) { return next(e); }
});

router.get('/staff/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const s = await store.getDeliveryStaffById(id);
    if (!s) return sendError(res, 404, '配送员不存在');
    return sendData(res, 200, s);
  } catch (e) { return next(e); }
});

router.post('/staff', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const { code, name, phone, canteenId, workStart, workEnd, maxCapacity, vehicleType, avgSpeedKmh } = req.body || {};
    if (!code || !name || !canteenId) return sendError(res, 400, '编号、姓名、助餐点不能为空');
    const canteen = await store.getCanteenById(Number(canteenId));
    if (!canteen) return sendError(res, 400, '助餐点不存在');
    const staff = await store.createDeliveryStaff({
      code, name, phone,
      canteenId: Number(canteenId),
      workStart, workEnd,
      maxCapacity: maxCapacity ? Number(maxCapacity) : undefined,
      vehicleType,
      avgSpeedKmh: avgSpeedKmh ? Number(avgSpeedKmh) : undefined,
    });
    return sendData(res, 201, staff);
  } catch (e) { return next(e); }
});

router.put('/staff/:id', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const s = await store.getDeliveryStaffById(id);
    if (!s) return sendError(res, 404, '配送员不存在');
    const d = {};
    for (const k of ['name', 'phone', 'canteenId', 'workStart', 'workEnd', 'maxCapacity', 'vehicleType', 'avgSpeedKmh', 'status']) {
      if (req.body[k] !== undefined) {
        d[k] = (k === 'canteenId' || k === 'maxCapacity' || k === 'avgSpeedKmh') ? Number(req.body[k]) : req.body[k];
      }
    }
    return sendData(res, 200, await store.updateDeliveryStaff(id, d));
  } catch (e) { return next(e); }
});

router.delete('/staff/:id', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const ok = await store.deleteDeliveryStaff(id);
    if (!ok) return sendError(res, 404, '配送员不存在');
    return sendData(res, 200, { ok: true });
  } catch (e) { return next(e); }
});

/* ----------------------------- 路线规划 ----------------------------- */

router.post('/routes/plan', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const { canteenId, serveDate, mealType = 'LUNCH', serviceMinutes } = req.body || {};
    if (!canteenId || !serveDate) return sendError(res, 400, '助餐点和配送日期不能为空');

    const canteen = await store.getCanteenById(Number(canteenId));
    if (!canteen) return sendError(res, 400, '助餐点不存在');

    const orders = await store.getDeliveryOrdersForPlanning({
      canteenId: Number(canteenId), serveDate, mealType,
    });

    const staffList = await store.listDeliveryStaff({ canteenId: Number(canteenId), status: 'ACTIVE' });

    const depot = { lng: canteen.lng || 0, lat: canteen.lat || 0 };
    if (!canteen.lng || !canteen.lat) {
      if (orders.length > 0) {
        depot.lng = orders[0].lng;
        depot.lat = orders[0].lat;
      }
    }

    const plannerOrders = orders.map(o => ({
      id: o.id,
      lng: o.lng, lat: o.lat,
      address: o.address,
      qty: o.qty || 1,
      twStartMin: planner.timeToMinutesOfDay(o.twStart),
      twEndMin: planner.timeToMinutesOfDay(o.twEnd),
      keepWarmMin: o.keepWarmMinutes,
    }));

    const plannerStaff = staffList.map(s => ({
      id: s.id,
      workStartMin: planner.timeToMinutesOfDay(s.workStart),
      workEndMin: planner.timeToMinutesOfDay(s.workEnd),
      maxCapacity: s.maxCapacity,
      speedKmh: s.avgSpeedKmh,
      status: s.status,
    }));

    const result = planner.planRoutes({
      orders: plannerOrders,
      staffList: plannerStaff,
      depot,
      serveDate,
      mealType,
      opts: { serviceMinutes: serviceMinutes ? Number(serviceMinutes) : undefined },
    });

    await store.clearUndeliverableOrders({ serveDate, mealType });

    const savedRoutes = [];
    for (const r of result.routes) {
      const formatted = planner.formatRouteWithDates(r, serveDate);
      const saved = await store.createDeliveryRoute(formatted);
      savedRoutes.push(saved);
    }

    for (const u of result.undeliverableOrders) {
      await store.createUndeliverableOrder({
        orderId: u.orderId, serveDate, mealType,
        reasonCode: u.reasonCode, reason: u.reason,
      });
    }

    const undeliverable = await store.listUndeliverableOrders({ serveDate, mealType });

    return sendData(res, 200, {
      summary: result.summary,
      routes: savedRoutes,
      undeliverableOrders: undeliverable,
    });
  } catch (e) { return next(e); }
});

router.get('/routes', async (req, res, next) => {
  try {
    const { staffId, serveDate, mealType, status } = req.query;
    const f = {};
    if (staffId !== undefined) f.staffId = Number(staffId);
    if (serveDate) f.serveDate = serveDate;
    if (mealType) f.mealType = mealType;
    if (status) f.status = status;
    const routes = await store.getDeliveryRoutesWithStops(f);
    return sendData(res, 200, routes);
  } catch (e) { return next(e); }
});

router.get('/routes/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const r = await store.getDeliveryRouteById(id);
    if (!r) return sendError(res, 404, '配送路线不存在');
    return sendData(res, 200, r);
  } catch (e) { return next(e); }
});

router.put('/routes/:id', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const r = await store.getDeliveryRouteById(id);
    if (!r) return sendError(res, 404, '配送路线不存在');
    const d = {};
    if (req.body.status !== undefined) d.status = req.body.status;
    if (req.body.remark !== undefined) d.remark = req.body.remark;
    return sendData(res, 200, await store.updateDeliveryRoute(id, d));
  } catch (e) { return next(e); }
});

router.delete('/routes/:id', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const ok = await store.deleteDeliveryRoute(id);
    if (!ok) return sendError(res, 404, '配送路线不存在');
    return sendData(res, 200, { ok: true });
  } catch (e) { return next(e); }
});

/* ----------------------------- 重排 ----------------------------- */

router.post('/routes/:id/add-orders', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const { orderIds } = req.body || {};
    if (!orderIds || !Array.isArray(orderIds) || orderIds.length === 0) {
      return sendError(res, 400, '请提供要加的订单ID列表');
    }
    const existing = await store.getDeliveryRouteById(id);
    if (!existing) return sendError(res, 404, '配送路线不存在');

    const canteen = await store.getCanteenById(
      (await store.getDeliveryStaffById(existing.staffId)).canteenId
    );

    const depot = { lng: canteen.lng || 0, lat: canteen.lat || 0 };

    const existingOrders = existing.stops.map(s => ({
      id: s.orderId, lng: s.lng, lat: s.lat, address: s.addressSnapshot,
      twStartMin: planner.timeToMinutesOfDay(s.twStart),
      twEndMin: planner.timeToMinutesOfDay(s.twEnd),
      keepWarmMin: 45, qty: 1,
    }));

    const newOrderList = [];
    for (const oid of orderIds) {
      const o = await store.getOrderById(oid);
      if (!o) return sendError(res, 400, `订单 ${oid} 不存在`);
      const addrs = await store.listDeliveryAddresses({ elderId: o.elderId, status: 'ACTIVE' });
      if (addrs.length === 0) return sendError(res, 400, `订单 ${oid} 的长者没有配送地址`);
      const da = addrs.find(a => a.isDefault) || addrs[0];
      newOrderList.push({
        id: o.id, lng: da.lng, lat: da.lat, address: da.address,
        twStartMin: planner.timeToMinutesOfDay(o.twStart || '11:00:00'),
        twEndMin: planner.timeToMinutesOfDay(o.twEnd || '11:30:00'),
        keepWarmMin: 45, qty: o.qty || 1,
      });
    }

    const staffList = await store.listDeliveryStaff({ canteenId: canteen.id, status: 'ACTIVE' });
    const plannerStaff = staffList.map(s => ({
      id: s.id,
      workStartMin: planner.timeToMinutesOfDay(s.workStart),
      workEndMin: planner.timeToMinutesOfDay(s.workEnd),
      maxCapacity: s.maxCapacity,
      speedKmh: s.avgSpeedKmh,
      status: s.status,
    }));

    const existingRoutesForPlanner = [existing].map(r => ({
      staffId: r.staffId,
      stops: r.stops.map(s => ({
        order: {
          id: s.orderId, lng: s.lng, lat: s.lat, address: s.addressSnapshot,
          twStartMin: planner.timeToMinutesOfDay(s.twStart),
          twEndMin: planner.timeToMinutesOfDay(s.twEnd),
          keepWarmMin: 45, qty: 1,
        },
      })),
    }));

    const result = planner.addOrdersToPlan({
      existingRoutes: existingRoutesForPlanner,
      newOrders: newOrderList,
      staffList: plannerStaff,
      depot,
      serveDate: existing.serveDate,
      mealType: existing.mealType,
    });

    await store.deleteDeliveryRoute(id);
    const savedRoutes = [];
    for (const r of result.routes) {
      const formatted = planner.formatRouteWithDates(r, existing.serveDate);
      savedRoutes.push(await store.createDeliveryRoute(formatted));
    }

    for (const u of result.undeliverableOrders) {
      await store.createUndeliverableOrder({
        orderId: u.orderId, serveDate: existing.serveDate, mealType: existing.mealType,
        reasonCode: u.reasonCode, reason: u.reason,
      });
    }

    return sendData(res, 200, { routes: savedRoutes, undeliverableOrders: result.undeliverableOrders });
  } catch (e) { return next(e); }
});

router.post('/routes/staff-leave', requireRole('ADMIN', 'OPERATOR'), async (req, res, next) => {
  try {
    const { staffId, serveDate, mealType = 'LUNCH' } = req.body || {};
    if (!staffId || !serveDate) return sendError(res, 400, '配送员和日期不能为空');

    const staff = await store.getDeliveryStaffById(Number(staffId));
    if (!staff) return sendError(res, 400, '配送员不存在');

    const canteen = await store.getCanteenById(staff.canteenId);
    const depot = { lng: canteen.lng || 0, lat: canteen.lat || 0 };

    const existingRoutes = await store.getDeliveryRoutesWithStops({
      serveDate, mealType, status: 'PLANNED',
    });

    const existingRoutesForPlanner = existingRoutes.map(r => ({
      staffId: r.staffId,
      stops: r.stops.map(s => ({
        order: {
          id: s.orderId, lng: s.lng, lat: s.lat, address: s.addressSnapshot,
          twStartMin: planner.timeToMinutesOfDay(s.twStart),
          twEndMin: planner.timeToMinutesOfDay(s.twEnd),
          keepWarmMin: 45, qty: 1,
        },
      })),
    }));

    const staffList = await store.listDeliveryStaff({ canteenId: canteen.id, status: 'ACTIVE' });
    const plannerStaff = staffList.map(s => ({
      id: s.id,
      workStartMin: planner.timeToMinutesOfDay(s.workStart),
      workEndMin: planner.timeToMinutesOfDay(s.workEnd),
      maxCapacity: s.maxCapacity,
      speedKmh: s.avgSpeedKmh,
      status: s.status,
    }));

    const result = planner.replanAfterStaffLeave({
      existingRoutes: existingRoutesForPlanner,
      leaveStaffId: Number(staffId),
      staffList: plannerStaff,
      depot, serveDate, mealType,
    });

    for (const r of existingRoutes) {
      await store.deleteDeliveryRoute(r.id);
    }

    const savedRoutes = [];
    for (const r of result.routes) {
      const formatted = planner.formatRouteWithDates(r, serveDate);
      savedRoutes.push(await store.createDeliveryRoute(formatted));
    }

    for (const u of result.undeliverableOrders) {
      await store.createUndeliverableOrder({
        orderId: u.orderId, serveDate, mealType,
        reasonCode: u.reasonCode, reason: u.reason,
      });
    }

    return sendData(res, 200, {
      summary: result.summary,
      routes: savedRoutes,
      undeliverableOrders: result.undeliverableOrders,
    });
  } catch (e) { return next(e); }
});

/* ----------------------------- 不可配送订单 ----------------------------- */

router.get('/undeliverable', async (req, res, next) => {
  try {
    const { serveDate, mealType, reasonCode } = req.query;
    const f = {};
    if (serveDate) f.serveDate = serveDate;
    if (mealType) f.mealType = mealType;
    if (reasonCode) f.reasonCode = reasonCode;
    return sendData(res, 200, await store.listUndeliverableOrders(f));
  } catch (e) { return next(e); }
});

module.exports = router;

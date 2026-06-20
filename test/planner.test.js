'use strict';

const test = require('node:test');
const assert = require('node:assert');

const planner = require('../src/delivery/planner');

const DEPOT = { lng: 116.4074, lat: 39.9042 };

function makeOrder(id, lng, lat, twStart, twEnd, keepWarm = 45, qty = 1) {
  return {
    id,
    lng, lat,
    twStartMin: planner.timeToMinutesOfDay(twStart),
    twEndMin: planner.timeToMinutesOfDay(twEnd),
    keepWarmMin: keepWarm,
    qty,
    address: `测试地址${id}`,
  };
}

function makeStaff(id, maxCapacity = 5, workStart = '09:00', workEnd = '13:00', speedKmh = 20) {
  return {
    id,
    maxCapacity,
    workStartMin: planner.timeToMinutesOfDay(workStart),
    workEndMin: planner.timeToMinutesOfDay(workEnd),
    speedKmh,
    status: 'ACTIVE',
  };
}

test('haversine 距离计算：同一点距离为 0', () => {
  const dist = planner.haversineDistanceMeters(DEPOT, DEPOT);
  assert.strictEqual(dist, 0);
});

test('haversine 距离计算：两点距离为正', () => {
  const a = { lng: 116.4074, lat: 39.9042 };
  const b = { lng: 116.4174, lat: 39.9042 };
  const dist = planner.haversineDistanceMeters(a, b);
  assert.ok(dist > 0);
  assert.ok(dist < 2000);
});

test('单配送员单订单：满足时间窗和保温，路线可行', () => {
  const order = makeOrder(1, 116.41, 39.91, '11:00', '11:30', 45);
  const staff = makeStaff(1, 5, '10:00', '12:00');
  const stops = [{ order }];
  const ev = planner.evaluateRoute(DEPOT, staff, stops);
  assert.strictEqual(ev.feasible, true, `应该可行，违规: ${JSON.stringify(ev.violations)}`);
  assert.ok(ev.depotDepartureMin >= staff.workStartMin, '出发时间不早于上班时间');
});

test('保温校验按送达时间算，不含服务时间', () => {
  const lng = DEPOT.lng + 0.01;
  const lat = DEPOT.lat + 0.005;
  const order = makeOrder(1, lng, lat, '10:10', '11:00', 10);
  const staff = makeStaff(1, 5, '09:00', '12:00', 30);

  const depMin = planner.timeToMinutesOfDay('10:00');
  const ev = planner.evaluateRoute(DEPOT, staff, [{ order }], {
    serviceMinutes: 20,
    autoDeparture: false,
    depotDepartureMin: depMin,
  });

  const driveTime = ev.stops[0].legDuration;
  const arrival = ev.stops[0].etaMin;
  const timeSinceDep = arrival - depMin;

  assert.ok(timeSinceDep > driveTime - 1 && timeSinceDep < driveTime + 1 + ev.stops[0].waitMin,
    `到达-出发 ≈ 行驶+等待时间`);

  const keepWarmOk = timeSinceDep <= order.keepWarmMin + 1e-6;
  assert.strictEqual(ev.feasible, keepWarmOk,
    `保温违规与否只跟送达时间有关（${timeSinceDep.toFixed(1)}分钟），跟服务时间（20分钟）无关`);

  const leaveTime = ev.stops[0].etdMin;
  const leaveSinceDep = leaveTime - depMin;
  assert.ok(leaveSinceDep > order.keepWarmMin,
    `如果按离开时间算会超过保温（${leaveSinceDep.toFixed(1)}分钟 > ${order.keepWarmMin}分钟），但我们按送达时间算，所以通过`);
});

test('出发时间自动优化：不会一上班就出发，而是尽量晚出发减少等待', () => {
  const order = makeOrder(1, 116.41, 39.91, '11:00', '11:30', 60);
  const staff = makeStaff(1, 5, '08:00', '14:00');
  const stops = [{ order }];
  const ev = planner.evaluateRoute(DEPOT, staff, stops);
  assert.ok(ev.feasible);

  const dep = ev.depotDepartureMin;
  const workStart = staff.workStartMin;
  assert.ok(dep > workStart + 60, `出发时间应该比上班时间晚很多，而不是一上班就走：出发${planner.formatMin(dep)}, 上班${planner.formatMin(workStart)}`);
  assert.ok(ev.stops[0].waitMin < 10, '等待时间应该很少，因为出发时间优化过');
});

test('时间窗冲突：订单时间窗在工作时段外，不可配送', () => {
  const order = makeOrder(1, 116.41, 39.91, '06:00', '06:30', 45);
  const staff = makeStaff(1, 5, '09:00', '13:00');
  const diag = planner.diagnoseOrder(order, [staff], DEPOT);
  assert.strictEqual(diag.feasibleSolo, false, '单独送也不可行');
  assert.ok(diag.reasonCode === 'TIME_WINDOW_VIOLATION' || diag.reasonCode === 'WORK_HOUR_VIOLATION',
    `原因码应该是时间窗/工时相关，实际是：${diag.reasonCode}`);
});

test('保温冲突：保温时限太短，任何配送员都送不到', () => {
  const order = makeOrder(1, 116.5, 39.95, '11:00', '12:00', 5);
  const staff = makeStaff(1, 5, '09:00', '14:00', 20);
  const diag = planner.diagnoseOrder(order, [staff], DEPOT);
  assert.strictEqual(diag.feasibleSolo, false, '保温太短，单独送也不可行');
  assert.strictEqual(diag.reasonCode, 'KEEP_WARM_VIOLATION', `原因码应为保温冲突，实际：${diag.reasonCode}`);
});

test('容量上限：订单数量超过单个配送员载量', () => {
  const orders = [];
  for (let i = 1; i <= 6; i++) {
    orders.push(makeOrder(i, DEPOT.lng + 0.001, DEPOT.lat + 0.001, '11:00', '12:00', 60, 1));
  }
  const staff = makeStaff(1, 3, '09:00', '14:00', 30);
  const result = planner.planRoutes({
    orders, staffList: [staff], depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.routes.length, 1, '应该有 1 条路线');
  assert.strictEqual(result.routes[0].assignedOrderIds.length, 3, '只能装 3 单');
  assert.strictEqual(result.undeliverableOrders.length, 3, '应该有 3 单装不下');

  const firstUndeliv = result.undeliverableOrders[0];
  assert.strictEqual(firstUndeliv.feasibleSolo, true, '单送是可行的，只是装不下');
  assert.strictEqual(firstUndeliv.reasonCode, 'CAPACITY_LIMIT',
    `单送可行但装不下，原因应为 CAPACITY_LIMIT，实际：${firstUndeliv.reasonCode}`);
});

test('多配送员多订单：负载均衡，订单分配均匀', () => {
  const orders = [];
  for (let i = 1; i <= 8; i++) {
    orders.push(makeOrder(i, 116.41 + i * 0.003, 39.905 + (i % 2) * 0.01, '11:00', '12:00', 90, 1));
  }
  const staffList = [
    makeStaff(1, 10, '09:00', '14:00', 25),
    makeStaff(2, 10, '09:00', '14:00', 25),
  ];
  const result = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.routes.length, 2, '两个配送员都应该用上');
  const diff = Math.abs(result.routes[0].assignedOrderIds.length - result.routes[1].assignedOrderIds.length);
  assert.ok(diff <= 2, `订单数差异不应过大：${result.routes[0].assignedOrderIds.length} vs ${result.routes[1].assignedOrderIds.length}`);
  assert.strictEqual(result.undeliverableOrders.length, 0, '应该全部能配送');
});

test('加单重排：在已有路线上加新订单', () => {
  const orders = [];
  for (let i = 1; i <= 3; i++) {
    orders.push(makeOrder(i, 116.41 + i * 0.003, 39.91, '11:00', '12:00', 60, 1));
  }
  const staffList = [makeStaff(1, 10, '09:00', '14:00', 25)];
  const result1 = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result1.routes[0].assignedOrderIds.length, 3);

  const newOrders = [makeOrder(100, 116.42, 39.915, '11:15', '11:45', 60, 1)];
  const result2 = planner.addOrdersToPlan({
    existingRoutes: result1.routes,
    newOrders,
    staffList,
    depot: DEPOT,
    serveDate: new Date(),
    mealType: 'lunch',
  });
  assert.strictEqual(result2.routes[0].assignedOrderIds.length, 4, '加单后应该有 4 单');
  assert.ok(result2.routes[0].assignedOrderIds.includes(100), '新单应该被分配');
});

test('请假重排：配送员请假，订单分给其他人', () => {
  const orders = [];
  for (let i = 1; i <= 6; i++) {
    orders.push(makeOrder(i, 116.41 + i * 0.003, 39.905 + (i % 2) * 0.005, '11:00', '12:30', 90, 1));
  }
  const staffList = [
    makeStaff(1, 10, '09:00', '14:00', 25),
    makeStaff(2, 10, '09:00', '14:00', 25),
  ];
  const result1 = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result1.routes.length, 2);

  const result2 = planner.replanAfterStaffLeave({
    existingRoutes: result1.routes,
    leaveStaffId: 1,
    staffList,
    depot: DEPOT,
    serveDate: new Date(),
    mealType: 'lunch',
  });
  assert.strictEqual(result2.routes.length, 1, '只剩一个配送员的路线');
  assert.strictEqual(result2.routes[0].staffId, 2, '剩下的应该是 2 号配送员');
  const totalOrders = result2.routes.reduce((s, r) => s + r.assignedOrderIds.length, 0)
    + result2.undeliverableOrders.length;
  assert.strictEqual(totalOrders, 6, '所有订单要么被分配要么不可配送，总数不变');
});

test('不可配送订单返回详细冲突信息', () => {
  const orders = [
    makeOrder('bad_tw', 116.5, 39.95, '05:00', '05:30', 45),
    makeOrder('bad_kw', 116.5, 39.95, '11:00', '12:00', 3),
  ];
  const staffList = [makeStaff(1, 5, '09:00', '13:00', 20)];
  const result = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.undeliverableOrders.length, 2);
  for (const uo of result.undeliverableOrders) {
    assert.ok(uo.reasonCode, '应该有 reasonCode');
    assert.ok(uo.reason, '应该有 reason 描述');
    assert.ok(uo.detailViolations, '应该有 detailViolations 详细信息');
    assert.ok(Array.isArray(uo.detailViolations), 'detailViolations 应该是数组');
    assert.ok(uo.detailViolations.length > 0, '至少有一个配送员的违规详情');
    assert.ok(uo.detailViolations[0].violations, '每个配送员应有 violations 列表');
  }
});

test('缺少时间窗或保温配置的订单直接判为不可配送', () => {
  const orders = [
    { id: 'no_tw', lng: 116.41, lat: 39.91, keepWarmMin: 30 },
    { id: 'no_kw', lng: 116.41, lat: 39.91, twStartMin: 660, twEndMin: 690 },
    { id: 'invalid_tw', lng: 116.41, lat: 39.91, twStartMin: 700, twEndMin: 600, keepWarmMin: 30 },
  ];
  const staffList = [makeStaff(1)];
  const result = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.undeliverableOrders.length, 3);
  const codes = result.undeliverableOrders.map(u => u.reasonCode);
  assert.ok(codes.includes('NO_TIME_WINDOW'), '缺少时间窗应被识别');
  assert.ok(codes.includes('NO_KEEP_WARM'), '缺少保温应被识别');
  assert.ok(codes.includes('INVALID_TIME_WINDOW'), '时间窗无效应被识别');
});

test('无可用配送员时全部订单不可配送', () => {
  const orders = [makeOrder(1, 116.41, 39.91, '11:00', '12:00', 45)];
  const staffList = [];
  const result = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.routes.length, 0);
  assert.strictEqual(result.undeliverableOrders.length, 1);
  assert.strictEqual(result.undeliverableOrders[0].reasonCode, 'NO_STAFF');
});

test('每条路线都有 depotDepartureMin 出发时间字段', () => {
  const orders = [
    makeOrder(1, 116.41, 39.91, '11:00', '11:30', 60),
    makeOrder(2, 116.42, 39.92, '11:15', '11:45', 60),
  ];
  const staffList = [makeStaff(1, 5, '09:00', '14:00', 25)];
  const result = planner.planRoutes({
    orders, staffList, depot: DEPOT, serveDate: new Date(), mealType: 'lunch',
  });
  assert.strictEqual(result.routes.length, 1);
  assert.ok(result.routes[0].depotDepartureMin !== undefined, '路线应包含出发时间');
  assert.ok(typeof result.routes[0].depotDepartureMin === 'number', '出发时间应为数字');
  assert.ok(result.routes[0].depotDepartureMin >= staffList[0].workStartMin, '出发不早于上班');
});

test('formatRouteWithDates 能正确格式化日期时间', () => {
  const order = makeOrder(1, 116.41, 39.91, '11:00', '11:30', 60);
  const staff = makeStaff(1, 5, '10:00', '13:00');
  const ev = planner.evaluateRoute(DEPOT, staff, [{ order }]);
  const route = {
    staffId: 1,
    serveDate: new Date('2025-01-15'),
    mealType: 'lunch',
    stops: ev.stops,
    depotDepartureMin: ev.depotDepartureMin,
    totalDistance: ev.totalDistance,
    totalDuration: ev.totalDuration,
    assignedOrderIds: [1],
  };
  const formatted = planner.formatRouteWithDates(route, new Date('2025-01-15'));
  assert.ok(formatted.startTime instanceof Date, 'startTime 应为 Date');
  assert.ok(formatted.endTime instanceof Date, 'endTime 应为 Date');
  assert.strictEqual(formatted.stops.length, 1);
  assert.ok(formatted.stops[0].eta instanceof Date, '每站 eta 应为 Date');
  assert.strictEqual(typeof formatted.stops[0].twStart, 'string', '时间窗应为字符串');
});

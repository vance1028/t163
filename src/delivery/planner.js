'use strict';

/**
 * 带时间窗和保温时限的多配送员送餐路线规划
 *
 * 设计原则：
 *   - 纯逻辑层，不碰数据库，输入输出都是 plain object
 *   - 策略可替换：默认 HEURISTIC_V1，以后可接入 OR-Tools / 遗传算法等
 *   - 约束硬执行：时间窗、保温、载量、工作时段，不满足就进不可行集
 *   - 扰动支持：支持在已有路线基础上加单 / 减配送员重排
 */

/* ----------------------------- 距离 / 时间 工具 ----------------------------- */

const EARTH_RADIUS_KM = 6371.0;
const DEG_TO_RAD = Math.PI / 180;

function haversineDistanceMeters(a, b) {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h))) * 1000;
}

function estimateDriveTimeMinutes(distanceMeters, speedKmh) {
  return (distanceMeters / 1000) / speedKmh * 60;
}

function addMinutes(date, minutes) {
  const d = new Date(date);
  d.setTime(d.getTime() + minutes * 60 * 1000);
  return d;
}

function timeToMinutesOfDay(t) {
  if (typeof t === 'string') {
    const [h, m = 0, s = 0] = t.split(':').map(Number);
    return h * 60 + m + s / 60;
  }
  if (t instanceof Date) {
    return t.getHours() * 60 + t.getMinutes() + t.getSeconds() / 60;
  }
  return 0;
}

function minutesOfDayToDate(baseDate, minutes) {
  const d = new Date(baseDate);
  d.setHours(0, 0, 0, 0);
  d.setTime(d.getTime() + Math.round(minutes * 60 * 1000));
  return d;
}

/* ----------------------------- 输入 / 输出 类型 ----------------------------- */

/**
 * 订单：
 *   { id, lng, lat, twStartMin, twEndMin, keepWarmMin, qty, address, elderName }
 * 配送员：
 *   { id, lng, lat, workStartMin, workEndMin, maxCapacity, speedKmh }
 * 规划参数：
 *   { serveDate, mealType, serviceMinutes?, depotDepartureMin? }
 */

/* ----------------------------- 单条路线可行性评估 ----------------------------- */

/**
 * 计算纯行驶+服务的累计时间（不含等待）
 * 返回数组：driveTo[i] = 从 depot 出发到第 i 站的纯行驶+服务时间之和，单位分钟
 * 也返回最后一站返回 depot 的时间
 */
function computeDriveProfile(depot, staff, stops, serviceMin) {
  const driveTo = [];
  let accum = 0;
  let prevPoint = { lng: depot.lng, lat: depot.lat };

  for (let i = 0; i < stops.length; i++) {
    const order = stops[i].order;
    const legDist = haversineDistanceMeters(prevPoint, order);
    const legDur = estimateDriveTimeMinutes(legDist, staff.speedKmh);
    accum += legDur;
    driveTo.push(accum);
    accum += serviceMin;
    prevPoint = order;
  }

  const returnLegDist = haversineDistanceMeters(prevPoint, depot);
  const returnLegDur = estimateDriveTimeMinutes(returnLegDist, staff.speedKmh);

  return { driveTo, returnLegDur };
}

/**
 * 给一条 stop 序列（不含起点），计算每站的 eta/etd/wait/leg，
 * 返回 { feasible, stops, totalDistance, totalDuration, violations, depotDepartureMin }
 *
 * stops 输入格式：[{ order, ... }]
 * 输出会在每个 stop 上补 eta/etd/waitMin/legDist/legDur
 *
 * 支持两种模式：
 *   1. 固定出发时间：传入 depotDepartureMin
 *   2. 自动选最优出发时间（默认）：autoDeparture=true，自动选最晚可行出发时间
 */
function evaluateRoute(depot, staff, stops, opts = {}) {
  const serviceMin = opts.serviceMinutes ?? 2;
  const autoDeparture = opts.autoDeparture !== false;

  if (stops.length === 0) {
    return {
      feasible: true,
      stops: [],
      totalDistance: 0,
      totalDuration: 0,
      totalQty: 0,
      violations: [],
      depotDepartureMin: staff.workStartMin,
    };
  }

  let depotDepartureMin = opts.depotDepartureMin ?? staff.workStartMin;

  if (autoDeparture) {
    const optimal = findOptimalDeparture(depot, staff, stops, serviceMin);
    if (optimal) {
      depotDepartureMin = optimal;
    }
  }

  const resultStops = [];
  let totalDist = 0;
  let violations = [];
  let prevPoint = { lng: depot.lng, lat: depot.lat };
  let currTimeMin = depotDepartureMin;

  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const order = s.order;
    const legDist = haversineDistanceMeters(prevPoint, order);
    const legDur = estimateDriveTimeMinutes(legDist, staff.speedKmh);

    let arrivalMin = currTimeMin + legDur;
    let waitMin = 0;

    if (arrivalMin < order.twStartMin) {
      waitMin = order.twStartMin - arrivalMin;
      arrivalMin = order.twStartMin;
    }

    const leaveMin = arrivalMin + serviceMin;
    totalDist += legDist;

    if (arrivalMin > order.twEndMin + 1e-6) {
      violations.push({
        stopIndex: i, code: 'TIME_WINDOW_VIOLATION',
        message: `晚到 ${(arrivalMin - order.twEndMin).toFixed(1)} 分钟`,
      });
    }

    const timeSinceDeparture = arrivalMin - depotDepartureMin;
    if (timeSinceDeparture > order.keepWarmMin + 1e-6) {
      violations.push({
        stopIndex: i, code: 'KEEP_WARM_VIOLATION',
        message: `出餐到送达 ${timeSinceDeparture.toFixed(1)} 分钟，超过保温时限 ${order.keepWarmMin} 分钟`,
      });
    }

    resultStops.push({
      ...s,
      order,
      legDistance: Math.round(legDist),
      legDuration: Math.round(legDur),
      etaMin: arrivalMin,
      etdMin: leaveMin,
      waitMin: Math.round(waitMin),
      serviceMin,
    });

    prevPoint = order;
    currTimeMin = leaveMin;
  }

  const returnLegDist = haversineDistanceMeters(prevPoint, depot);
  const returnLegDur = estimateDriveTimeMinutes(returnLegDist, staff.speedKmh);
  const backToDepotMin = currTimeMin + returnLegDur;
  totalDist += returnLegDist;

  if (backToDepotMin > staff.workEndMin + 1e-6) {
    violations.push({
      stopIndex: stops.length, code: 'WORK_HOUR_VIOLATION',
      message: `返回助餐点 ${formatMin(backToDepotMin)}，晚于下班时间 ${formatMin(staff.workEndMin)}`,
    });
  }

  const totalDur = currTimeMin - depotDepartureMin;

  const totalQty = stops.reduce((s, x) => s + (x.order.qty || 1), 0);
  if (totalQty > staff.maxCapacity) {
    violations.push({
      stopIndex: -1, code: 'CAPACITY_VIOLATION',
      message: `带餐 ${totalQty} 份，超过上限 ${staff.maxCapacity} 份`,
    });
  }

  return {
    feasible: violations.length === 0,
    stops: resultStops,
    totalDistance: Math.round(totalDist),
    totalDuration: Math.round(totalDur),
    totalQty,
    violations,
    depotDepartureMin,
  };
}

/**
 * 解析法计算最晚可行出发时间
 * 返回最佳出发时间（分钟数），如果找不到可行解返回 null
 *
 * 分析：
 *   - 保温约束：越早出发越容易违规（等待时间占保温）
 *   - 时间窗/工时约束：越晚出发越容易违规
 *   - 可行域为 [D_min, D_max]，取 D_max 作为最优解（最晚出发，减少等待）
 *
 * D_min 由最早出发时间 + 保温约束下界决定
 * D_max 由时间窗上界 + 工时上界决定
 */
function findOptimalDeparture(depot, staff, stops, serviceMin) {
  const { driveTo, returnLegDur } = computeDriveProfile(depot, staff, stops, serviceMin);

  for (let i = 0; i < stops.length; i++) {
    if (driveTo[i] > stops[i].order.keepWarmMin + 1e-6) {
      return null;
    }
  }

  let dMin = staff.workStartMin;
  for (let i = 0; i < stops.length; i++) {
    const minForKw = stops[i].order.twStartMin - stops[i].order.keepWarmMin;
    if (minForKw > dMin) dMin = minForKw;
  }

  let dMax = Infinity;
  for (let i = 0; i < stops.length; i++) {
    const maxForTw = stops[i].order.twEndMin - driveTo[i];
    if (maxForTw < dMax) dMax = maxForTw;
  }
  const totalServiceAndDrive = stops.length > 0 ? driveTo[stops.length - 1] + serviceMin : 0;
  const maxForWork = staff.workEndMin - returnLegDur - totalServiceAndDrive;
  if (maxForWork < dMax) dMax = maxForWork;

  if (dMin > dMax + 1e-6) {
    return null;
  }

  return dMax - 1e-4;
}

function formatMin(m) {
  const h = Math.floor(m / 60);
  const mm = Math.floor(m % 60);
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/* ----------------------------- 启发式插入 ----------------------------- */

/**
 * 尝试把一个订单插入到路线的最优位置，返回新路线评估结果或 null（完全插不进去）
 */
function tryInsertBest(depot, staff, currentStops, newOrder, opts) {
  let best = null;
  const n = currentStops.length;

  for (let pos = 0; pos <= n; pos++) {
    const candidate = [...currentStops.slice(0, pos), { order: newOrder }, ...currentStops.slice(pos)];
    const ev = evaluateRoute(depot, staff, candidate, opts);
    if (ev.feasible) {
      if (!best || ev.totalDistance < best.totalDistance) {
        best = ev;
      }
    }
  }
  return best;
}

/* ----------------------------- 单配送员多轮插入构造 ----------------------------- */

/**
 * 给一个配送员分配订单子集，构造一条尽量短的可行路线。
 * 采用"最远优先 + 最佳位置插入"的启发式。
 *
 * 返回 { route, assignedOrderIds, unassignedOrders }
 * unassignedOrders 是由于容量/约束塞不下的订单
 */
function buildRouteForStaff(depot, staff, orders, opts) {
  const remaining = [...orders];
  let stops = [];
  const assigned = new Set();

  remaining.sort((a, b) => {
    const da = haversineDistanceMeters(depot, a);
    const db = haversineDistanceMeters(depot, b);
    return db - da;
  });

  let changed = true;
  while (changed && remaining.length > 0) {
    changed = false;
    let bestInsert = null;
    let bestOrderIdx = -1;

    for (let i = 0; i < remaining.length; i++) {
      const order = remaining[i];
      const cand = tryInsertBest(depot, staff, stops, order, opts);
      if (cand) {
        if (!bestInsert || cand.totalDistance < bestInsert.totalDistance) {
          bestInsert = cand;
          bestOrderIdx = i;
        }
      }
    }

    if (bestInsert) {
      stops = bestInsert.stops;
      assigned.add(remaining[bestOrderIdx].id);
      remaining.splice(bestOrderIdx, 1);
      changed = true;
    }
  }

  const finalEval = evaluateRoute(depot, staff, stops, opts);

  return {
    staffId: staff.id,
    stops: finalEval.stops,
    totalDistance: finalEval.totalDistance,
    totalDuration: finalEval.totalDuration,
    totalQty: finalEval.totalQty,
    depotDepartureMin: finalEval.depotDepartureMin,
    assignedOrderIds: Array.from(assigned),
    feasible: finalEval.feasible,
    violations: finalEval.violations,
  };
}

/* ----------------------------- 不可配送原因诊断 ----------------------------- */

/**
 * 诊断单个订单为什么不可配送
 * 返回 { reasonCode, reason, detailViolations }
 */
function diagnoseOrder(order, staffList, depot, opts = {}) {
  const serviceMin = opts.serviceMinutes ?? 2;
  const violationsByStaff = [];

  for (const staff of staffList) {
    const ev = evaluateRoute(depot, staff, [{ order }], { serviceMinutes: serviceMin });
    if (ev.feasible) {
      return {
        feasibleSolo: true,
        reasonCode: 'CAPACITY_LIMIT',
        reason: '订单本身可配送，但现有配送员已满载，无法承接更多订单',
      };
    }
    violationsByStaff.push({
      staffId: staff.id,
      violations: ev.violations.map(v => ({ code: v.code, message: v.message })),
    });
  }

  const allCodes = new Set();
  for (const vs of violationsByStaff) {
    for (const v of vs.violations) allCodes.add(v.code);
  }

  const reasons = [];
  if (allCodes.has('TIME_WINDOW_VIOLATION')) {
    reasons.push({ code: 'TIME_WINDOW_VIOLATION', text: '送达时间窗与配送员工作时段不匹配，或行驶时间过长无法准时送达' });
  }
  if (allCodes.has('KEEP_WARM_VIOLATION')) {
    reasons.push({ code: 'KEEP_WARM_VIOLATION', text: '保温时限太短，任何配送员都无法在时限内送达' });
  }
  if (allCodes.has('WORK_HOUR_VIOLATION')) {
    reasons.push({ code: 'WORK_HOUR_VIOLATION', text: '订单时间窗超出配送员工作时段' });
  }
  if (allCodes.has('CAPACITY_VIOLATION')) {
    reasons.push({ code: 'CAPACITY_VIOLATION', text: '单份订单数量超过配送员最大载量' });
  }

  const primaryCode = reasons.length > 0 ? reasons[0].code : 'INFEASIBLE';
  const reasonTexts = reasons.map(r => r.text).join('；');

  return {
    feasibleSolo: false,
    reasonCode: primaryCode,
    reason: reasonTexts || '无法满足配送约束',
    detailViolations: violationsByStaff,
  };
}

/* ----------------------------- 多配送员分配 ----------------------------- */

/**
 * 主入口：为给定的订单集合和配送员集合规划路线。
 *
 * @param {Object}   params
 * @param {Array}    params.orders     订单数组
 * @param {Array}    params.staffList  配送员数组
 * @param {Object}   params.depot      起点助餐点 { lng, lat }（暂按同一助餐点出餐；后续可扩展为每人一个起点）
 * @param {Object}   [params.opts]     额外参数
 * @param {Date}     params.serveDate  配送日期
 * @param {string}   params.mealType   餐别
 * @returns {Object}  { routes, undeliverableOrders, summary }
 */
function planRoutes({ orders, staffList, depot, serveDate, mealType, opts = {} }) {
  const serviceMin = opts.serviceMinutes ?? 2;

  const undeliverable = [];
  let remainingOrders = [...orders];
  const routes = [];

  for (const o of remainingOrders) {
    if (o.twStartMin === undefined || o.twEndMin === undefined) {
      undeliverable.push({ orderId: o.id, reasonCode: 'NO_TIME_WINDOW', reason: '订单没有设置送达时间窗' });
    }
    if (!o.keepWarmMin || o.keepWarmMin <= 0) {
      undeliverable.push({ orderId: o.id, reasonCode: 'NO_KEEP_WARM', reason: '订单缺少保温时限配置' });
    }
    if (o.twStartMin > o.twEndMin) {
      undeliverable.push({ orderId: o.id, reasonCode: 'INVALID_TIME_WINDOW', reason: '时间窗开始晚于结束' });
    }
  }
  const badIds = new Set(undeliverable.map(x => x.orderId));
  remainingOrders = remainingOrders.filter(o => !badIds.has(o.id));

  const activeStaff = staffList.filter(s => s.status === undefined || s.status === 'ACTIVE');
  if (activeStaff.length === 0) {
    for (const o of remainingOrders) {
      undeliverable.push({ orderId: o.id, reasonCode: 'NO_STAFF', reason: '没有可用的配送员' });
    }
    return {
      routes: [],
      undeliverableOrders: undeliverable,
      summary: { totalOrders: orders.length, routed: 0, undeliverable: undeliverable.length },
    };
  }

  remainingOrders.sort((a, b) => {
    const spanA = a.twEndMin - a.twStartMin;
    const spanB = b.twEndMin - b.twStartMin;
    return spanA - spanB;
  });

  let round = 0;
  const maxRounds = Math.ceil(remainingOrders.length / Math.max(1, activeStaff.length)) + 1;
  let assignedThisRound = true;

  while (assignedThisRound && remainingOrders.length > 0 && round < maxRounds) {
    assignedThisRound = false;
    round += 1;

    for (const staff of activeStaff) {
      if (remainingOrders.length === 0) break;

      const existingRoute = routes.find(r => r.staffId === staff.id);
      const currentStops = existingRoute ? existingRoute.stops : [];

      let bestInsert = null;
      let bestOrderIdx = -1;

      for (let i = 0; i < remainingOrders.length; i++) {
        const order = remainingOrders[i];
        const cand = tryInsertBest(depot, staff, currentStops, order, { serviceMinutes: serviceMin });
        if (cand) {
          const distCost = cand.totalDistance;
          if (!bestInsert || distCost < bestInsert.totalDistance) {
            bestInsert = cand;
            bestOrderIdx = i;
          }
        }
      }

      if (bestInsert) {
        const order = remainingOrders[bestOrderIdx];
        if (existingRoute) {
          existingRoute.stops = bestInsert.stops;
          existingRoute.totalDistance = bestInsert.totalDistance;
          existingRoute.totalDuration = bestInsert.totalDuration;
          existingRoute.totalQty = bestInsert.totalQty;
          existingRoute.depotDepartureMin = bestInsert.depotDepartureMin;
          existingRoute.assignedOrderIds.push(order.id);
        } else {
          routes.push({
            staffId: staff.id,
            stops: bestInsert.stops,
            totalDistance: bestInsert.totalDistance,
            totalDuration: bestInsert.totalDuration,
            totalQty: bestInsert.totalQty,
            depotDepartureMin: bestInsert.depotDepartureMin,
            assignedOrderIds: [order.id],
          });
        }
        remainingOrders.splice(bestOrderIdx, 1);
        assignedThisRound = true;
      }
    }
  }

  balanceLoad(routes, activeStaff, depot, { serviceMinutes: serviceMin });

  for (const o of remainingOrders) {
    const diag = diagnoseOrder(o, activeStaff, depot, { serviceMinutes: serviceMin });
    undeliverable.push({
      orderId: o.id,
      reasonCode: diag.reasonCode,
      reason: diag.reason,
      feasibleSolo: diag.feasibleSolo,
      detailViolations: diag.detailViolations,
    });
  }

  for (const r of routes) {
    r.serveDate = serveDate;
    r.mealType = mealType;
  }

  const totalRouted = routes.reduce((s, r) => s + r.assignedOrderIds.length, 0);
  return {
    routes,
    undeliverableOrders: undeliverable,
    summary: {
      totalOrders: orders.length,
      routed: totalRouted,
      undeliverable: undeliverable.length,
      totalDistance: routes.reduce((s, r) => s + r.totalDistance, 0),
      staffUsed: routes.length,
    },
  };
}

/* ----------------------------- 负载均衡 ----------------------------- */

/**
 * 简单的负载均衡：如果某个配送员订单数明显多，尝试把末尾的订单挪给更闲的同事
 */
function balanceLoad(routes, staffList, depot, opts) {
  if (routes.length <= 1) return;

  let improved = true;
  let guard = 20;

  while (improved && guard-- > 0) {
    improved = false;

    routes.sort((a, b) => b.assignedOrderIds.length - a.assignedOrderIds.length);

    const mostLoaded = routes[0];
    const leastLoaded = routes[routes.length - 1];
    if (mostLoaded.assignedOrderIds.length - leastLoaded.assignedOrderIds.length <= 1) break;

    const mostStaff = staffList.find(s => s.id === mostLoaded.staffId);
    const leastStaff = staffList.find(s => s.id === leastLoaded.staffId);
    if (!mostStaff || !leastStaff) break;

    for (let i = mostLoaded.stops.length - 1; i >= 0; i--) {
      const order = mostLoaded.stops[i].order;
      const cand = tryInsertBest(depot, leastStaff, leastLoaded.stops, order, opts);
      if (cand) {
        leastLoaded.stops = cand.stops;
        leastLoaded.totalDistance = cand.totalDistance;
        leastLoaded.totalDuration = cand.totalDuration;
        leastLoaded.totalQty = cand.totalQty;
        leastLoaded.depotDepartureMin = cand.depotDepartureMin;
        leastLoaded.assignedOrderIds.push(order.id);

        mostLoaded.stops.splice(i, 1);
        const ev = evaluateRoute(depot, mostStaff, mostLoaded.stops, opts);
        mostLoaded.totalDistance = ev.totalDistance;
        mostLoaded.totalDuration = ev.totalDuration;
        mostLoaded.totalQty = ev.totalQty;
        mostLoaded.depotDepartureMin = ev.depotDepartureMin;
        mostLoaded.assignedOrderIds = mostLoaded.stops.map(s => s.order.id);

        improved = true;
        break;
      }
    }
  }
}

/* ----------------------------- 扰动重排 ----------------------------- */

/**
 * 在已有路线基础上临时加单
 * 输入：现有 routes、要加的订单列表、staffList、depot、opts
 * 输出：新的 routes + undeliverable
 */
function addOrdersToPlan({ existingRoutes, newOrders, staffList, depot, serveDate, mealType, opts = {} }) {
  const allOrders = [];
  for (const r of existingRoutes) {
    for (const s of r.stops) {
      allOrders.push(s.order);
    }
  }
  allOrders.push(...newOrders);

  const routeStaff = existingRoutes.map(r => r.staffId);
  const extraStaff = staffList.filter(s => !routeStaff.includes(s.id) && (s.status === undefined || s.status === 'ACTIVE'));

  return planRoutes({
    orders: allOrders,
    staffList: staffList.filter(s => s.status === undefined || s.status === 'ACTIVE'),
    depot, serveDate, mealType, opts,
  });
}

/**
 * 配送员请假重排：把某位配送员的订单全部拿出来重新分给其他人
 */
function replanAfterStaffLeave({ existingRoutes, leaveStaffId, staffList, depot, serveDate, mealType, opts = {} }) {
  const orphanOrders = [];
  const keptRoutes = [];

  for (const r of existingRoutes) {
    if (r.staffId === leaveStaffId) {
      for (const s of r.stops) orphanOrders.push(s.order);
    } else {
      keptRoutes.push(r);
    }
  }

  if (orphanOrders.length === 0) {
    return { routes: keptRoutes, undeliverableOrders: [], summary: { orphaned: 0, reassigned: 0 } };
  }

  const availableStaff = staffList.filter(
    s => s.id !== leaveStaffId && (s.status === undefined || s.status === 'ACTIVE')
  );

  const reassigned = [];
  const undeliverable = [];

  for (const order of orphanOrders) {
    let bestRoute = null;
    let bestInsert = null;

    for (const r of keptRoutes) {
      const staff = availableStaff.find(s => s.id === r.staffId);
      if (!staff) continue;
      const cand = tryInsertBest(depot, staff, r.stops, order, opts);
      if (cand) {
        if (!bestInsert || cand.totalDistance - r.totalDistance < bestInsert.totalDistance - bestRoute.totalDistance) {
          bestRoute = r;
          bestInsert = cand;
        }
      }
    }

    if (bestRoute && bestInsert) {
      bestRoute.stops = bestInsert.stops;
      bestRoute.totalDistance = bestInsert.totalDistance;
      bestRoute.totalDuration = bestInsert.totalDuration;
      bestRoute.totalQty = bestInsert.totalQty;
      bestRoute.depotDepartureMin = bestInsert.depotDepartureMin;
      bestRoute.assignedOrderIds.push(order.id);
      reassigned.push(order.id);
    } else {
      const diag = diagnoseOrder(order, availableStaff, depot, opts);
      undeliverable.push({
        orderId: order.id,
        reasonCode: diag.reasonCode,
        reason: '配送员请假后，' + diag.reason,
        feasibleSolo: diag.feasibleSolo,
        detailViolations: diag.detailViolations,
      });
    }
  }

  return {
    routes: keptRoutes,
    undeliverableOrders: undeliverable,
    summary: { orphaned: orphanOrders.length, reassigned: reassigned.length, undeliverable: undeliverable.length },
  };
}

/* ----------------------------- 输出格式化 ----------------------------- */

/**
 * 把 planner 的内部表达（分钟数）转成日期时间格式，方便存入数据库
 * route 里的 stops 每个都会带上 eta / etd（Date）以及 twStart / twEnd（time string）
 */
function formatRouteWithDates(route, serveDate) {
  const base = new Date(serveDate);
  const stops = route.stops.map((s, idx) => ({
    stopIndex: idx,
    orderId: s.order.id,
    addressSnapshot: s.order.address || '',
    lng: s.order.lng,
    lat: s.order.lat,
    twStart: formatMin(s.order.twStartMin) + ':00',
    twEnd: formatMin(s.order.twEndMin) + ':00',
    eta: minutesOfDayToDate(base, s.etaMin),
    etd: minutesOfDayToDate(base, s.etdMin),
    waitMinutes: s.waitMin,
    serviceMinutes: s.serviceMin,
    legDistance: s.legDistance,
    legDuration: s.legDuration,
  }));

  let startTime = null;
  if (route.stops.length > 0) {
    if (route.depotDepartureMin !== undefined) {
      startTime = minutesOfDayToDate(base, route.depotDepartureMin);
    } else {
      startTime = minutesOfDayToDate(base, route.stops[0].etaMin - route.stops[0].waitMin - route.stops[0].legDuration);
    }
  }
  const endTime = route.stops.length > 0
    ? minutesOfDayToDate(base, route.stops[route.stops.length - 1].etdMin)
    : null;

  return {
    staffId: route.staffId,
    serveDate,
    mealType: route.mealType,
    startTime,
    endTime,
    totalDistance: route.totalDistance,
    totalDuration: route.totalDuration,
    orderCount: route.assignedOrderIds.length,
    stops,
    assignedOrderIds: route.assignedOrderIds,
  };
}

/* ----------------------------- 导出 ----------------------------- */

module.exports = {
  haversineDistanceMeters,
  estimateDriveTimeMinutes,
  computeDriveProfile,
  evaluateRoute,
  tryInsertBest,
  buildRouteForStaff,
  planRoutes,
  balanceLoad,
  addOrdersToPlan,
  replanAfterStaffLeave,
  diagnoseOrder,
  findOptimalDeparture,
  formatRouteWithDates,
  timeToMinutesOfDay,
  minutesOfDayToDate,
  formatMin,
};

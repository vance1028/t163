'use strict';

const store = require('./data/store');

/**
 * 种子数据：管理员/食堂工作人员/观察员各一个账号，
 * 外加若干助餐点、长者、餐次与订餐，方便本地起步与「功能迭代」类任务直接有数据可用。
 * 幂等：库中已有用户则跳过。
 */
async function seed() {
  if ((await store.countUsers()) > 0) return { skipped: true };

  await store.createUser({ username: 'admin', password: 'admin123', name: '系统管理员', role: 'ADMIN' });
  await store.createUser({ username: 'operator', password: 'operator123', name: '张师傅', role: 'OPERATOR' });
  await store.createUser({ username: 'viewer', password: 'viewer123', name: '李社工', role: 'VIEWER' });

  const c1 = await store.createCanteen({ code: 'CT-CG-001', name: '城关街道长者食堂', district: '城关区', address: '幸福路12号', lng: 116.4060, lat: 39.9030, capacity: 80, keepWarmMinutes: 45, status: 'OPEN' });
  const c2 = await store.createCanteen({ code: 'CT-JN-002', name: '江南社区助餐点', district: '江南区', address: '滨河东路5号', lng: 116.4200, lat: 39.9150, capacity: 50, keepWarmMinutes: 40, status: 'OPEN' });
  await store.createCanteen({ code: 'CT-GX-003', name: '高新颐养中心餐厅', district: '高新区', address: '科苑路88号', lng: 116.4500, lat: 39.9300, capacity: 60, keepWarmMinutes: 50, status: 'CLOSED' });

  const e1 = await store.createElder({ code: 'E-0001', name: '王秀英', gender: 'F', age: 78, phone: '13800000001', subsidyLevel: 'A', dietary: '低盐、忌花生', canteenId: c1.id });
  const e2 = await store.createElder({ code: 'E-0002', name: '赵建国', gender: 'M', age: 82, phone: '13800000002', subsidyLevel: 'B', dietary: '糖尿病、少糖', canteenId: c1.id });
  const e3 = await store.createElder({ code: 'E-0003', name: '陈桂兰', gender: 'F', age: 69, phone: '13800000003', subsidyLevel: 'C', dietary: '', canteenId: c2.id });

  const m1 = await store.createMeal({ canteenId: c1.id, serveDate: '2026-06-18', mealType: 'LUNCH', dishName: '清蒸鲈鱼套餐', priceCents: 1500, status: 'PUBLISHED' });
  const m2 = await store.createMeal({ canteenId: c1.id, serveDate: '2026-06-18', mealType: 'DINNER', dishName: '番茄牛腩面', priceCents: 1200, status: 'PUBLISHED' });
  await store.createMeal({ canteenId: c2.id, serveDate: '2026-06-18', mealType: 'LUNCH', dishName: '香菇鸡肉饭', priceCents: 1300, status: 'PUBLISHED' });

  const o1 = await store.createOrder({ elderId: e1.id, mealId: m1.id, diningType: 'DINE_IN', qty: 1, amountCents: 1500, subsidyCents: 900, payCents: 600, status: 'RESERVED' });
  await store.updateOrder(o1.id, { status: 'SERVED' });

  const da1 = await store.createDeliveryAddress({ elderId: e1.id, label: '家', address: '幸福路12号2栋3单元501', lng: 116.4074, lat: 39.9042, floor: '5楼', isDefault: true });
  const da2 = await store.createDeliveryAddress({ elderId: e2.id, label: '家', address: '幸福路18号1栋2单元302', lng: 116.4100, lat: 39.9060, floor: '3楼', isDefault: true });
  const da3 = await store.createDeliveryAddress({ elderId: e3.id, label: '家', address: '滨河东路5号小区4栋', lng: 116.4150, lat: 39.9100, floor: '8楼', isDefault: true });

  const o2 = await store.createOrder({ elderId: e2.id, mealId: m2.id, diningType: 'DELIVERY', qty: 1, amountCents: 1200, subsidyCents: 600, payCents: 600, status: 'RESERVED', deliveryAddressId: da2.id, twStart: '11:00:00', twEnd: '11:30:00' });

  const ds1 = await store.createDeliveryStaff({ code: 'DS-001', name: '刘师傅', phone: '13900000001', canteenId: c1.id, workStart: '10:00:00', workEnd: '13:30:00', maxCapacity: 6, vehicleType: 'EBIKE', avgSpeedKmh: 20, status: 'ACTIVE' });
  const ds2 = await store.createDeliveryStaff({ code: 'DS-002', name: '陈师傅', phone: '13900000002', canteenId: c1.id, workStart: '10:30:00', workEnd: '14:00:00', maxCapacity: 5, vehicleType: 'EBIKE', avgSpeedKmh: 22, status: 'ACTIVE' });

  return { skipped: false, users: 3, canteens: 3, elders: 3, meals: 3, orders: 3, deliveryAddresses: 3, deliveryStaff: 2 };
}

if (require.main === module) {
  const { getPool, ensureSchema, waitForDb, close } = require('./db');
  (async () => {
    await waitForDb();
    await ensureSchema();
    getPool();
    const result = await seed();
    // eslint-disable-next-line no-console
    console.log('种子数据写入结果:', JSON.stringify(result));
    await close();
  })().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { seed };

-- 社区长者助餐运营管理平台 表结构（全程 utf8mb4，确保中文正常）
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  username      VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  name          VARCHAR(64) NOT NULL,
  role          VARCHAR(16) NOT NULL DEFAULT 'VIEWER',
  status        VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 助餐点（社区食堂）
CREATE TABLE IF NOT EXISTS canteens (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code        VARCHAR(32) NOT NULL UNIQUE,
  name        VARCHAR(128) NOT NULL,
  district    VARCHAR(64) NOT NULL,
  address     VARCHAR(255) NOT NULL DEFAULT '',
  lng         DECIMAL(12, 8) NULL,
  lat         DECIMAL(12, 8) NULL,
  capacity    INT NOT NULL DEFAULT 0,
  keep_warm_minutes INT NOT NULL DEFAULT 45,
  status      VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 长者档案
CREATE TABLE IF NOT EXISTS elders (
  id            INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code          VARCHAR(32) NOT NULL UNIQUE,
  name          VARCHAR(64) NOT NULL,
  gender        VARCHAR(8) NOT NULL DEFAULT 'U',
  age           INT NOT NULL DEFAULT 0,
  phone         VARCHAR(32) NOT NULL DEFAULT '',
  subsidy_level VARCHAR(8) NOT NULL DEFAULT 'C',
  dietary       VARCHAR(255) NOT NULL DEFAULT '',
  canteen_id    INT UNSIGNED NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_elder_canteen FOREIGN KEY (canteen_id) REFERENCES canteens(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 餐次（某助餐点某日某餐别提供的菜品）
CREATE TABLE IF NOT EXISTS meals (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  canteen_id  INT UNSIGNED NOT NULL,
  serve_date  DATE NOT NULL,
  meal_type   VARCHAR(16) NOT NULL DEFAULT 'LUNCH',
  dish_name   VARCHAR(128) NOT NULL,
  price_cents INT NOT NULL DEFAULT 0,
  status      VARCHAR(16) NOT NULL DEFAULT 'PUBLISHED',
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_meal_canteen FOREIGN KEY (canteen_id) REFERENCES canteens(id) ON DELETE CASCADE,
  INDEX idx_meal_date (serve_date),
  INDEX idx_meal_canteen (canteen_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 订餐
CREATE TABLE IF NOT EXISTS orders (
  id           INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  elder_id     INT UNSIGNED NOT NULL,
  meal_id      INT UNSIGNED NOT NULL,
  dining_type  VARCHAR(16) NOT NULL DEFAULT 'DINE_IN',
  qty          INT NOT NULL DEFAULT 1,
  amount_cents INT NOT NULL DEFAULT 0,
  subsidy_cents INT NOT NULL DEFAULT 0,
  pay_cents    INT NOT NULL DEFAULT 0,
  status       VARCHAR(16) NOT NULL DEFAULT 'RESERVED',
  delivery_address_id INT UNSIGNED NULL,
  tw_start     TIME NULL,
  tw_end       TIME NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_order_elder FOREIGN KEY (elder_id) REFERENCES elders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_meal FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE,
  INDEX idx_order_status (status),
  INDEX idx_order_elder (elder_id),
  INDEX idx_order_meal (meal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 长者送餐地址
CREATE TABLE IF NOT EXISTS delivery_addresses (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  elder_id    INT UNSIGNED NOT NULL,
  label       VARCHAR(64) NOT NULL DEFAULT '家',
  address     VARCHAR(255) NOT NULL,
  lng         DECIMAL(12, 8) NOT NULL,
  lat         DECIMAL(12, 8) NOT NULL,
  floor       VARCHAR(32) NOT NULL DEFAULT '',
  is_default  TINYINT(1) NOT NULL DEFAULT 0,
  status      VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_da_elder FOREIGN KEY (elder_id) REFERENCES elders(id) ON DELETE CASCADE,
  INDEX idx_da_elder (elder_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 配送员
CREATE TABLE IF NOT EXISTS delivery_staff (
  id            INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code          VARCHAR(32) NOT NULL UNIQUE,
  name          VARCHAR(64) NOT NULL,
  phone         VARCHAR(32) NOT NULL DEFAULT '',
  canteen_id    INT UNSIGNED NOT NULL,
  work_start    TIME NOT NULL DEFAULT '10:00:00',
  work_end      TIME NOT NULL DEFAULT '14:00:00',
  max_capacity  INT NOT NULL DEFAULT 5,
  vehicle_type  VARCHAR(16) NOT NULL DEFAULT 'EBIKE',
  avg_speed_kmh DECIMAL(5,2) NOT NULL DEFAULT 20.00,
  status        VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_ds_canteen FOREIGN KEY (canteen_id) REFERENCES canteens(id) ON DELETE CASCADE,
  INDEX idx_ds_canteen (canteen_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 餐品保温时限配置：canteens 表默认值已在 CREATE TABLE 中定义；meals 表可按餐次覆盖
-- （字段迁移由 ensureSchema 中的编程方式保证，兼容已有库）

-- 配送路线
CREATE TABLE IF NOT EXISTS delivery_routes (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  staff_id       INT UNSIGNED NOT NULL,
  serve_date     DATE NOT NULL,
  meal_type      VARCHAR(16) NOT NULL DEFAULT 'LUNCH',
  start_time     DATETIME(3) NULL,
  end_time       DATETIME(3) NULL,
  total_distance INT NOT NULL DEFAULT 0,
  total_duration INT NOT NULL DEFAULT 0,
  order_count    INT NOT NULL DEFAULT 0,
  status         VARCHAR(16) NOT NULL DEFAULT 'PLANNED',
  planner        VARCHAR(32) NOT NULL DEFAULT 'HEURISTIC_V1',
  remark         VARCHAR(255) NOT NULL DEFAULT '',
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_dr_staff FOREIGN KEY (staff_id) REFERENCES delivery_staff(id) ON DELETE CASCADE,
  INDEX idx_dr_date (serve_date),
  INDEX idx_dr_staff_date (staff_id, serve_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 路线停靠点
CREATE TABLE IF NOT EXISTS delivery_route_stops (
  id              INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  route_id        INT UNSIGNED NOT NULL,
  stop_index      INT NOT NULL,
  order_id        INT UNSIGNED NOT NULL,
  address_snapshot VARCHAR(255) NOT NULL,
  lng             DECIMAL(12, 8) NOT NULL,
  lat             DECIMAL(12, 8) NOT NULL,
  tw_start        TIME NOT NULL,
  tw_end          TIME NOT NULL,
  eta             DATETIME(3) NOT NULL,
  etd             DATETIME(3) NOT NULL,
  wait_minutes    INT NOT NULL DEFAULT 0,
  service_minutes INT NOT NULL DEFAULT 2,
  leg_distance    INT NOT NULL DEFAULT 0,
  leg_duration    INT NOT NULL DEFAULT 0,
  status          VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_drs_route FOREIGN KEY (route_id) REFERENCES delivery_routes(id) ON DELETE CASCADE,
  CONSTRAINT fk_drs_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  INDEX idx_drs_route (route_id),
  INDEX idx_drs_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 不可配送订单记录
CREATE TABLE IF NOT EXISTS undeliverable_orders (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id    INT UNSIGNED NOT NULL,
  serve_date  DATE NOT NULL,
  meal_type   VARCHAR(16) NOT NULL,
  reason_code VARCHAR(32) NOT NULL,
  reason      VARCHAR(255) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_uo_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  INDEX idx_uo_date (serve_date),
  INDEX idx_uo_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

/**
 * ============================================================
 * db.js —— 数据库层
 * ------------------------------------------------------------
 * 职责：连接数据库、建表、首次启动时写入示例玩家，
 *       以及对外的增删改查函数。
 *
 * 用的是 @libsql/client，它同时支持两种数据库：
 *   - 本地开发：SQLite 文件（项目文件夹里的 data/inhouse.db）
 *   - 线上部署：Turso 云数据库（通过环境变量切换，代码不用动）
 * 备份本地数据 = 复制 data/inhouse.db 这一个文件。
 * ============================================================
 */

const { createClient } = require("@libsql/client");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");

// ---------- 数据库连接 ----------
// 线上（Render）会设置 TURSO_DATABASE_URL / TURSO_AUTH_TOKEN 两个环境变量，
// 于是自动连 Turso 云数据库；本地没有这两个变量，就用项目里的 SQLite 文件。
let db;
if (process.env.TURSO_DATABASE_URL) {
  db = createClient({
    url: process.env.TURSO_DATABASE_URL,
    authToken: process.env.TURSO_AUTH_TOKEN,
  });
  console.log("数据库：Turso 云数据库");
} else {
  const DATA_DIR = path.join(__dirname, "data");
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  db = createClient({ url: "file:" + path.join(DATA_DIR, "inhouse.db") });
  console.log("数据库：本地文件 data/inhouse.db");
}

// ---------- 段位白名单（校验用，顺序即展示顺序） ----------
const RANKS = [
  "先锋", "卫士", "十字军", "执政官",
  "传奇", "万古流芳", "超凡入圣", "冠绝一世",
];

// ============================================================
// 密码处理：scrypt 哈希 + 随机盐，格式为 "盐:哈希"（十六进制）
// ============================================================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

// 校验密码是否正确（用 timingSafeEqual 防止时序攻击）
function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

// ============================================================
// 数据格式转换：数据库行 -> 接口返回的对象（绝不返回密码哈希）
// ============================================================
function rowToPlayer(row) {
  return {
    id: Number(row.id),
    nickname: row.nickname,
    rank: row.rank,
    rankTier: row.rank_tier === null ? null : Number(row.rank_tier), // 下划线命名 -> 驼峰命名
    positions: JSON.parse(row.positions),
    heroes: JSON.parse(row.heroes),
    style: row.style,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ============================================================
// 对外查询函数（全部是异步的，调用时要 await）
// ============================================================

// 查询全部玩家（按段位从高到低、再按昵称排序）
async function listPlayers() {
  const { rows } = await db.execute("SELECT * FROM players");
  const players = rows.map(rowToPlayer);
  // 段位越高排越前：RANKS 数组下标越大段位越高
  players.sort((a, b) => {
    const diff = RANKS.indexOf(b.rank) - RANKS.indexOf(a.rank);
    return diff !== 0 ? diff : a.nickname.localeCompare(b.nickname, "zh-CN");
  });
  return players;
}

// 按 id 查单个玩家（找不到返回 null）
async function getPlayer(id) {
  const { rows } = await db.execute({ sql: "SELECT * FROM players WHERE id = ?", args: [id] });
  return rows.length ? rowToPlayer(rows[0]) : null;
}

// 新增玩家，返回新玩家的完整对象
async function createPlayer(data) {
  const result = await db.execute({
    sql: `INSERT INTO players (nickname, rank, rank_tier, positions, heroes, style, password_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      data.nickname,
      data.rank,
      data.rankTier,
      JSON.stringify(data.positions),
      JSON.stringify(data.heroes),
      data.style,
      hashPassword(data.password),
    ],
  });
  return getPlayer(Number(result.lastInsertRowid));
}

// 校验某个 id 的玩家密码是否正确（修改资料前调用）
// 返回：true = 正确；false = 密码错；null = 玩家不存在
async function checkPlayerPassword(id, password) {
  const { rows } = await db.execute({
    sql: "SELECT password_hash FROM players WHERE id = ?", args: [id],
  });
  if (!rows.length) return null;
  return verifyPassword(password, rows[0].password_hash);
}

// 修改玩家资料；data.newPassword 填了就同时换密码，为 null 则保持原密码
async function updatePlayer(id, data) {
  let passwordHash;
  if (data.newPassword) {
    passwordHash = hashPassword(data.newPassword);
  } else {
    const { rows } = await db.execute({
      sql: "SELECT password_hash FROM players WHERE id = ?", args: [id],
    });
    passwordHash = rows[0].password_hash; // 取回原来的哈希写回去
  }
  await db.execute({
    sql: `UPDATE players
          SET nickname = ?, rank = ?, rank_tier = ?, positions = ?, heroes = ?, style = ?,
              password_hash = ?, updated_at = datetime('now', 'localtime')
          WHERE id = ?`,
    args: [
      data.nickname,
      data.rank,
      data.rankTier,
      JSON.stringify(data.positions),
      JSON.stringify(data.heroes),
      data.style,
      passwordHash,
      id,
    ],
  });
  return getPlayer(id);
}

// ============================================================
// 示例玩家（仅数据库为空时写入一次，方便演示）
// 所有示例玩家的编辑密码都是：123456
// 线上想从零开始：在 Render 设置环境变量 NO_SEED=1 即可不写入
// ============================================================
const SAMPLE = [
  {
    nickname: "夜色", rank: "传奇", rankTier: 4, positions: [1, 3],
    heroes: [
      { name: "幻影刺客", stars: 5 }, { name: "主宰", stars: 4 },
      { name: "斯拉克", stars: 4 }, { name: "幽鬼", stars: 4 }, { name: "露娜", stars: 3 },
    ],
    style: "老大哥型 Carry，对线稳得可怕，补刀几乎不漏。中期喜欢单机发育，队友叫不动，但出山就是一波收割，团战胜负手。",
  },
  {
    nickname: "奶茶不加糖", rank: "万古流芳", rankTier: 2, positions: [2],
    heroes: [
      { name: "影魔", stars: 5 }, { name: "祈求者", stars: 5 },
      { name: "风暴之灵", stars: 4 }, { name: "帕克", stars: 4 }, { name: "圣堂刺客", stars: 3 },
    ],
    style: "中单操作怪，喜欢秀，顺风超神逆风上头。被抓两次就开始闷头刷，需要队友多喊他回来打架。",
  },
  {
    nickname: "河马先生", rank: "超凡入圣", rankTier: 1, positions: [4, 5],
    heroes: [
      { name: "大地之灵", stars: 5 }, { name: "戴泽", stars: 5 },
      { name: "拉比克", stars: 4 }, { name: "巫医", stars: 4 }, { name: "暗影萨满", stars: 4 },
    ],
    style: "全队大脑，指挥型辅助。视野布控教科书级别，记对面技能 CD 比记自己生日还熟，BP 阶段的话事人。",
  },
  {
    nickname: "烈火", rank: "执政官", rankTier: 3, positions: [3, 5],
    heroes: [
      { name: "斧王", stars: 5 }, { name: "潮汐猎人", stars: 4 },
      { name: "半人马战行者", stars: 4 }, { name: "军团指挥官", stars: 3 },
    ],
    style: "对线凶但容易上头，开团果断不含糊。顺风局是战神，逆风局喜欢裸跳刀赌一把——赌赢了就翻，赌输了下一把。",
  },
  {
    nickname: "一只小鹿", rank: "卫士", rankTier: 5, positions: [5],
    heroes: [
      { name: "水晶室女", stars: 5 }, { name: "树精卫士", stars: 4 },
      { name: "巫医", stars: 3 }, { name: "寒冬飞龙", stars: 3 }, { name: "光之守卫", stars: 3 },
    ],
    style: "团队气氛担当，保人细致，买眼从不手软。团战站位偶尔迷路，但从不放弃任何一个队友，逆风局士气担当。",
  },
  {
    nickname: "老六", rank: "十字军", rankTier: 2, positions: [4],
    heroes: [
      { name: "帕吉", stars: 4 }, { name: "赏金猎人", stars: 5 },
      { name: "司夜刺客", stars: 4 }, { name: "小小", stars: 3 },
    ],
    style: "游走型四号位，神出鬼没。钩子命中率五五开但气势满分，最爱蹲在对面野区搞心态，人称内战第一搅屎棍。",
  },
  {
    nickname: "星辰", rank: "传奇", rankTier: 1, positions: [1, 2],
    heroes: [
      { name: "美杜莎", stars: 4 }, { name: "炼金术士", stars: 4 },
      { name: "露娜", stars: 4 }, { name: "卓尔游侠", stars: 3 }, { name: "龙骑士", stars: 3 },
    ],
    style: "刷子型核心，补刀机器，口头禅是“20 分钟前别叫我打架”。装备成型后就是移动炮台，守高能力全队第一。",
  },
  {
    nickname: "白泽", rank: "冠绝一世", rankTier: null, positions: [2, 3],
    heroes: [
      { name: "祈求者", stars: 5 }, { name: "帕克", stars: 5 },
      { name: "灰烬之灵", stars: 5 }, { name: "殁境神蚀者", stars: 4 }, { name: "伐木机", stars: 4 },
    ],
    style: "队内天花板，英雄池深不见底。一边打游戏一边给全队讲课，内战 BP 环节的实际教练，谁跟他一队谁涨胜率。",
  },
];

// ============================================================
// 初始化：建表 + 按需写入示例玩家（server.js 启动前必须先调用）
// ============================================================
async function init() {
  // 建表（如果表已存在则什么都不做）
  await db.execute(`
    CREATE TABLE IF NOT EXISTS players (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      nickname      TEXT NOT NULL UNIQUE,        -- 昵称，全站唯一
      rank          TEXT NOT NULL,               -- 段位名称（8 选 1）
      rank_tier     INTEGER,                     -- 段位内星阶 1~5，冠绝一世为 NULL
      positions     TEXT NOT NULL,               -- 擅长位置，JSON 字符串如 "[1,3]"
      heroes        TEXT NOT NULL,               -- 英雄池，JSON 字符串 [{"name":"影魔","stars":5}]
      style         TEXT NOT NULL DEFAULT '',    -- 打法风格介绍
      password_hash TEXT NOT NULL,               -- 编辑密码的哈希（不存明文）
      created_at    TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at    TEXT DEFAULT (datetime('now', 'localtime'))
    )
  `);

  // 数据库为空 且 没有设置 NO_SEED 环境变量时，写入示例玩家
  const { rows } = await db.execute("SELECT COUNT(*) AS n FROM players");
  if (Number(rows[0].n) > 0 || process.env.NO_SEED) return;

  for (const p of SAMPLE) {
    await createPlayer({ ...p, password: "123456" });
  }
  console.log(`已写入 ${SAMPLE.length} 个示例玩家（编辑密码均为 123456）`);
}

module.exports = { RANKS, init, listPlayers, getPlayer, createPlayer, checkPlayerPassword, updatePlayer };

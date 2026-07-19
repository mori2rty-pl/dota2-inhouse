/**
 * ============================================================
 * server.js —— 后端服务入口
 * ------------------------------------------------------------
 * 职责：
 *   1. 提供 API 接口（前端通过它们读写数据库）
 *      - GET  /api/players      获取全部玩家
 *      - POST /api/players      登记新玩家（需要设置编辑密码）
 *      - PUT  /api/players/:id  修改玩家资料（需要验证编辑密码）
 *   2. 把 public/ 目录下的前端页面直接发给浏览器
 *
 * 启动方式：node server.js（或 npm start），默认端口 3000
 * ============================================================
 */

const express = require("express");
const path = require("node:path");
const { RANKS, init, listPlayers, createPlayer, checkPlayerPassword, updatePlayer, getPlayer } = require("./db");

const app = express();
const PORT = process.env.PORT || 3000; // 部署平台会通过环境变量指定端口

app.use(express.json()); // 解析 JSON 格式的请求体

// 静态文件：public/ 里的 index.html / style.css / app.js 直接可访问
app.use(express.static(path.join(__dirname, "public")));

// ============================================================
// 数据校验：把前端提交的内容检查一遍，返回错误信息（null = 通过）
// ============================================================
function validatePlayer(body, { needPassword }) {
  const { nickname, rank, rankTier, positions, heroes, style } = body;

  if (!nickname || typeof nickname !== "string" || nickname.trim().length === 0 || nickname.trim().length > 20) {
    return "昵称必填，且不能超过 20 个字符";
  }
  if (!RANKS.includes(rank)) {
    return "段位不合法";
  }
  // 冠绝一世没有星阶；其余段位必须是 1~5
  if (rank === "冠绝一世") {
    if (rankTier !== null && rankTier !== undefined) return "冠绝一世没有星阶";
  } else if (!Number.isInteger(rankTier) || rankTier < 1 || rankTier > 5) {
    return "星阶必须是 1~5";
  }
  if (!Array.isArray(positions) || positions.length === 0 ||
      !positions.every((p) => Number.isInteger(p) && p >= 1 && p <= 5)) {
    return "擅长位置必须是 1~5 号位中的至少一个";
  }
  if (!Array.isArray(heroes) || heroes.length === 0 ||
      !heroes.every((h) => h && typeof h.name === "string" && h.name.trim() &&
                           Number.isInteger(h.stars) && h.stars >= 1 && h.stars <= 5)) {
    return "英雄池至少要有一个英雄，且熟练度为 1~5 星";
  }
  if (style !== undefined && typeof style !== "string") {
    return "打法介绍必须是文字";
  }
  if (style && style.length > 500) {
    return "打法介绍不能超过 500 字";
  }
  if (needPassword && (typeof body.password !== "string" || body.password.length < 4)) {
    return "编辑密码至少 4 位";
  }
  return null; // 校验通过
}

// 把请求体整理成存数据库用的统一格式
function normalizePlayer(body) {
  return {
    nickname: body.nickname.trim(),
    rank: body.rank,
    rankTier: body.rank === "冠绝一世" ? null : body.rankTier,
    positions: [...new Set(body.positions)].sort(), // 去重并排序
    heroes: body.heroes.map((h) => ({ name: h.name.trim(), stars: h.stars })),
    style: (body.style || "").trim(),
  };
}

// ============================================================
// API 接口
// ============================================================

// 获取全部玩家（首页卡片列表用）
app.get("/api/players", async (req, res) => {
  res.json(await listPlayers());
});

// 登记新玩家
app.post("/api/players", async (req, res) => {
  const error = validatePlayer(req.body, { needPassword: true });
  if (error) return res.status(400).json({ error });

  try {
    const player = await createPlayer({ ...normalizePlayer(req.body), password: req.body.password });
    res.status(201).json(player);
  } catch (e) {
    // SQLite 的 UNIQUE 约束：昵称被别人先注册了
    if (String(e.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "这个昵称已经被登记过了" });
    }
    throw e;
  }
});

// 修改玩家资料（需要验证编辑密码）
app.put("/api/players/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "玩家 id 不合法" });

  const error = validatePlayer(req.body, { needPassword: true });
  if (error) return res.status(400).json({ error });

  // 先验证密码：null = 玩家不存在，false = 密码错误
  const ok = await checkPlayerPassword(id, req.body.password);
  if (ok === null) return res.status(404).json({ error: "玩家不存在" });
  if (ok === false) return res.status(403).json({ error: "编辑密码错误" });

  try {
    // newPassword 是可选的：填了就换新密码，留空则保持原密码
    const player = await updatePlayer(id, {
      ...normalizePlayer(req.body),
      newPassword: req.body.newPassword || null,
    });
    res.json(player);
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "这个昵称已经被别人用了" });
    }
    throw e;
  }
});

// ============================================================
// 启动服务（先初始化数据库：建表 + 写入示例玩家）
// ============================================================
init().then(() => {
  app.listen(PORT, () => {
    console.log(`内战玩家资料库已启动：http://localhost:${PORT}`);
  });
}).catch((e) => {
  console.error("数据库初始化失败：", e);
  process.exit(1);
});

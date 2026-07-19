/**
 * ============================================================
 * app.js —— 前端页面逻辑
 * ------------------------------------------------------------
 * 职责：
 *   1. 从后端 GET /api/players 拉取玩家数据并渲染卡片
 *   2. 段位 / 位置筛选 + 昵称 / 英雄名搜索
 *   3. 点击卡片展开完整资料
 *   4. 弹窗表单：登记新玩家（POST）、修改资料（PUT，需密码）
 * ============================================================
 */

// ---------- 段位列表（顺序即段位从低到高，索引+1 对应徽章样式 rank-1~8） ----------
const RANKS = [
  "先锋", "卫士", "十字军", "执政官",
  "传奇", "万古流芳", "超凡入圣", "冠绝一世",
];

// 星阶数字 -> 罗马数字展示
const TIER_ROMAN = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ"];

// 内存中缓存的全部玩家数据（筛选/搜索都在浏览器本地做，不用反复请求）
let allPlayers = [];

// ============================================================
// 数据加载
// ============================================================
async function loadPlayers() {
  const res = await fetch("/api/players");
  allPlayers = await res.json();
  renderCards();
}

// ============================================================
// 卡片渲染
// ============================================================

// 生成星级字符串，如 3 星 -> ★★★☆☆
function starText(stars) {
  let html = "";
  for (let i = 1; i <= 5; i++) {
    html += i <= stars ? "★" : `<span class="star-off">★</span>`;
  }
  return html;
}

// 生成段位徽章文字，如「传奇 Ⅳ」；冠绝一世没有星阶
function rankText(p) {
  return p.rankTier ? `${p.rank} ${TIER_ROMAN[p.rankTier - 1]}` : p.rank;
}

// 段位对应的样式类名（rank-1 ~ rank-8）
function rankClass(p) {
  return `rank-${RANKS.indexOf(p.rank) + 1}`;
}

// 转义 HTML，防止昵称/介绍里混入 HTML 代码破坏页面
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function renderCards() {
  const list = document.getElementById("player-list");
  const players = getFilteredPlayers();

  // 更新结果数量提示和空状态
  document.getElementById("result-count").textContent =
    `共 ${players.length} 名玩家` + (players.length !== allPlayers.length ? `（全部 ${allPlayers.length} 名）` : "");
  document.getElementById("empty-tip").hidden = players.length !== 0;

  list.innerHTML = players.map((p) => {
    // 折叠时只展示前 3 个英雄，展开后显示全部
    const heroRows = p.heroes.map((h, i) => `
      <div class="hero-item ${i >= 3 ? "card-extra" : ""}">
        <span>${escapeHtml(h.name)}</span>
        <span class="hero-stars">${starText(h.stars)}</span>
      </div>`).join("");

    return `
    <article class="player-card" data-id="${p.id}">
      <div class="card-head">
        <div class="avatar ${rankClass(p)}">${escapeHtml(p.nickname[0])}</div>
        <div>
          <div class="player-name">${escapeHtml(p.nickname)}</div>
          <span class="rank-badge ${rankClass(p)}">${rankText(p)}</span>
        </div>
      </div>

      <div class="positions">
        ${p.positions.map((pos) => `<span class="position-tag">${pos} 号位</span>`).join("")}
      </div>

      <div class="hero-list">${heroRows}</div>

      <p class="play-style">${escapeHtml(p.style)}</p>

      <div class="card-extra">
        <div class="extra-row"><span>登记时间</span><b>${p.createdAt}</b></div>
        <div class="extra-row"><span>最近更新</span><b>${p.updatedAt}</b></div>
        <button class="btn-ghost btn-edit" data-edit-id="${p.id}">✎ 修改我的资料</button>
      </div>

      <span class="expand-hint">点击卡片展开 / 收起</span>
    </article>`;
  }).join("");
}

// ============================================================
// 筛选 + 搜索（段位、位置、关键词三者同时生效）
// ============================================================
function getFilteredPlayers() {
  const rank = document.getElementById("rank-filter").value;
  const position = document.getElementById("position-filter").value;
  const query = document.getElementById("search-input").value.trim().toLowerCase();

  return allPlayers.filter((p) => {
    if (rank !== "all" && p.rank !== rank) return false;
    if (position !== "all" && !p.positions.includes(Number(position))) return false;
    if (query) {
      // 关键词同时匹配昵称和英雄名
      const inName = p.nickname.toLowerCase().includes(query);
      const inHero = p.heroes.some((h) => h.name.toLowerCase().includes(query));
      if (!inName && !inHero) return false;
    }
    return true;
  });
}

// ============================================================
// 登记 / 修改资料弹窗
// ============================================================
const modal = document.getElementById("form-modal");
let editingId = null; // null = 登记新模式；数字 = 正在修改的玩家 id

// 打开弹窗：mode 为 "create"（登记）或玩家对象（修改）
function openModal(player) {
  editingId = player ? player.id : null;

  document.getElementById("form-title").textContent = player ? "修改我的资料" : "登记我的资料";
  document.getElementById("password-label").textContent = player ? "输入编辑密码验证身份 *" : "设置编辑密码 *";
  document.getElementById("new-password-field").hidden = !player; // 换密码框只在修改时显示
  document.getElementById("form-error").hidden = true;

  // 填充表单（登记时填空/默认值）
  document.getElementById("f-nickname").value = player ? player.nickname : "";
  document.getElementById("f-rank").value = player ? player.rank : "传奇";
  syncTierSelect(player ? player.rankTier : 3);
  document.getElementById("f-style").value = player ? player.style : "";
  document.getElementById("f-password").value = "";
  document.getElementById("f-new-password").value = "";

  // 位置多选
  document.querySelectorAll(".position-option").forEach((el) => {
    el.classList.toggle("selected", !!player && player.positions.includes(Number(el.dataset.pos)));
  });

  // 英雄池行
  const heroBox = document.getElementById("f-heroes");
  heroBox.innerHTML = "";
  (player ? player.heroes : [{ name: "", stars: 3 }]).forEach((h) => addHeroRow(h));

  modal.hidden = false;
}

function closeModal() {
  modal.hidden = true;
  editingId = null;
}

// 星阶下拉：冠绝一世时隐藏，其余段位可选 1~5
function syncTierSelect(selectedTier) {
  const rank = document.getElementById("f-rank").value;
  const isImmortal = rank === "冠绝一世";
  document.getElementById("tier-field").style.display = isImmortal ? "none" : "";
  const sel = document.getElementById("f-rank-tier");
  sel.innerHTML = TIER_ROMAN.map((r, i) =>
    `<option value="${i + 1}" ${i + 1 === selectedTier ? "selected" : ""}>${r}</option>`).join("");
}

// 添加一行英雄输入（名称 + 星级 + 删除按钮）
function addHeroRow(hero) {
  const row = document.createElement("div");
  row.className = "hero-row";
  row.innerHTML = `
    <input type="text" placeholder="英雄名" maxlength="20" value="${hero ? escapeHtml(hero.name) : ""}">
    <select>${[1, 2, 3, 4, 5].map((s) =>
      `<option value="${s}" ${hero && hero.stars === s ? "selected" : ""}>${"★".repeat(s)}</option>`).join("")}
    </select>
    <button type="button" class="btn-remove-hero" title="删除这个英雄">✕</button>`;
  row.querySelector(".btn-remove-hero").addEventListener("click", () => row.remove());
  document.getElementById("f-heroes").appendChild(row);
}

// 从表单收集数据，返回提交给后端的对象；数据不完整时抛错提示
function collectForm() {
  const positions = [...document.querySelectorAll(".position-option.selected")]
    .map((el) => Number(el.dataset.pos));
  const heroes = [...document.querySelectorAll(".hero-row")]
    .map((row) => ({
      name: row.querySelector("input").value.trim(),
      stars: Number(row.querySelector("select").value),
    }))
    .filter((h) => h.name !== "");

  const rank = document.getElementById("f-rank").value;
  return {
    nickname: document.getElementById("f-nickname").value.trim(),
    rank,
    rankTier: rank === "冠绝一世" ? null : Number(document.getElementById("f-rank-tier").value),
    positions,
    heroes,
    style: document.getElementById("f-style").value.trim(),
    password: document.getElementById("f-password").value,
    newPassword: document.getElementById("f-new-password").value || null,
  };
}

function showFormError(msg) {
  const el = document.getElementById("form-error");
  el.textContent = msg;
  el.hidden = false;
}

// 提交表单：登记走 POST，修改走 PUT
async function submitForm(e) {
  e.preventDefault();
  const data = collectForm();

  // 前端先做一次基础检查（后端还会再查一遍）
  if (!data.nickname) return showFormError("请填写昵称");
  if (data.positions.length === 0) return showFormError("请至少选择一个擅长位置");
  if (data.heroes.length === 0) return showFormError("请至少填写一个英雄");
  if (data.password.length < 4) return showFormError("编辑密码至少 4 位");

  const isEdit = editingId !== null;
  const res = await fetch(isEdit ? `/api/players/${editingId}` : "/api/players", {
    method: isEdit ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  const result = await res.json();
  if (!res.ok) return showFormError(result.error || "保存失败，请稍后再试");

  closeModal();
  await loadPlayers(); // 重新拉取数据，页面立刻看到最新资料
}

// ============================================================
// 页面初始化：填充下拉框、绑定事件
// ============================================================
function init() {
  // 段位筛选下拉框
  document.getElementById("rank-filter").innerHTML =
    `<option value="all">全部段位</option>` +
    RANKS.map((r) => `<option value="${r}">${r}</option>`).join("");

  // 位置筛选下拉框
  document.getElementById("position-filter").innerHTML =
    `<option value="all">全部位置</option>` +
    [1, 2, 3, 4, 5].map((p) => `<option value="${p}">${p} 号位</option>`).join("");

  // 表单里的段位下拉框
  document.getElementById("f-rank").innerHTML =
    RANKS.map((r) => `<option value="${r}">${r}</option>`).join("");

  // 位置多选按钮（1~5 号位）
  document.getElementById("f-positions").innerHTML =
    [1, 2, 3, 4, 5].map((p) =>
      `<span class="position-option" data-pos="${p}">${p} 号位</span>`).join("");

  // ----- 事件绑定 -----
  // 筛选和搜索：任何变化都重新渲染
  ["rank-filter", "position-filter", "search-input"].forEach((id) => {
    document.getElementById(id).addEventListener("input", renderCards);
  });

  // 点击卡片：展开/收起；点「修改资料」按钮则打开修改弹窗
  document.getElementById("player-list").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      e.stopPropagation();
      const player = allPlayers.find((p) => p.id === Number(editBtn.dataset.editId));
      if (player) openModal(player);
      return;
    }
    const card = e.target.closest(".player-card");
    if (card) card.classList.toggle("expanded");
  });

  // 弹窗相关
  document.getElementById("btn-register").addEventListener("click", () => openModal(null));
  document.getElementById("btn-cancel").addEventListener("click", closeModal);
  document.getElementById("btn-add-hero").addEventListener("click", () => addHeroRow(null));
  document.getElementById("f-rank").addEventListener("change", () => syncTierSelect(3));
  document.getElementById("player-form").addEventListener("submit", submitForm);

  // 位置多选按钮的选中切换
  document.getElementById("f-positions").addEventListener("click", (e) => {
    const opt = e.target.closest(".position-option");
    if (opt) opt.classList.toggle("selected");
  });

  // 点弹窗遮罩（表单框以外的部分）关闭弹窗
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  loadPlayers();
}

init();

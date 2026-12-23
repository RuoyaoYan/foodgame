// 《吃》网页原型 —— 核心逻辑
// 循环：农场/集市拿食材 → 厨房猜配方研发、出餐 → 店铺货架自动卖菜赚金币 → 开通城市、买家具
(() => {
  const D = window.GAME_DATA;
  I18N.applyData(D);      // 非中文时，把食材 / 料理 / 城市等名称换成当前语言
  I18N.applyDOM();        // 把 index.html 里的固定文字换成当前语言
  const SAVE_KEY = "xunwei_save_v1";
  const ING = Object.fromEntries(D.ingredients.map(i => [i.id, i]));
  const CITY = Object.fromEntries(D.cities.map(c => [c.id, c]));
  const DISH = Object.fromEntries(D.dishes.map(d => [d.id, d]));
  const ZONE = Object.fromEntries(D.farm.zones.map(z => [z.id, z]));
  const PCARD = Object.fromEntries(D.postcards.map(p => [p.id, p]));
  const OD = D.orders;
  const FURN = Object.fromEntries(D.furniture.map(f => [f.id, f]));
  const METHOD = Object.fromEntries(D.methods.map(m => [m.id, m]));
  // todo = 开发中：只进图鉴，不能买、种、做
  const RAW = D.ingredients.filter(i => i.kind === "raw" && !i.todo);
  const PROC = D.ingredients.filter(i => i.kind === "processed" && !i.todo);
  const CAT = Object.fromEntries(D.categories.map(c => [c.id, c]));
  // 所有“锅里能做出来的东西”：加工品 + 料理
  const RECIPES = [...PROC.map(i => ({ ...i, ingredients: i.inputs, isProc: true })), ...D.dishes];
  const FM = D.farm;
  const SH = D.shop;
  const BOOK = Object.fromEntries(D.books.map(b => [b.id, b]));
  const bookOf = dishId => D.books.find(b => b.dishes.includes(dishId));
  // 一本书需要开通哪个国家才有资格上架：看书上的 country（主题国家），不用等书里所有食材的国家都开通
  //   （书里用到别国食材的菜，等那个国家开通了才做得出来）；没写 country 才退回旧规则：书里所有菜的原材料所在国家
  const SHELF_MAX = 8;   // 书店任何时候最多摆几本“买得到”的书（书架窗口）
  const rawCities = id => { const i = ING[id]; return i.kind === "raw" ? (i.city ? [i.city] : []) : (i.inputs || []).flatMap(rawCities); };
  const DISH_CITIES = id => [...new Set(DISH[id].ingredients.flatMap(rawCities))];
  const BOOK_CITIES = Object.fromEntries(D.books.map(b => [b.id, b.country ? [b.country] : (b.requires || [...new Set(b.dishes.flatMap(DISH_CITIES))])]));
  // 书架窗口：按 order 排好的总顺序里，取前 SHELF_MAX 本“没买、国家已开通、前置书已买”的书
  const shelfBooks = () => D.books.filter(b => !S.books.includes(b.id) && BOOK_CITIES[b.id].every(c => S.cities.includes(c)) && (!b.after || S.books.includes(b.after)))
    .sort((a, b) => (a.order || 0) - (b.order || 0)).slice(0, SHELF_MAX);
  // 菜的“出处”：有关卡的国家显示国家，没有关卡的外国菜显示 origin 国名，都没有就显示“世界”
  // 书名：中文 / 日语用《》，英语直接显示书名
  const bookName = n => (I18N.lang === "en" ? n : `《${n}》`);
  const placeOf = d => d.city && CITY[d.city] ? CITY[d.city] : { emoji: "🌍", name: T(d.origin || "世界") };
  // 装扮（我的家 + 特色小店共用）、特色小店、食材研究
  const DC = D.decor, SP = D.specialty, RS = D.research;
  const WALL = Object.fromEntries(DC.walls.map(w => [w.id, w]));
  const FLOOR = Object.fromEntries(DC.floors.map(w => [w.id, w]));
  // 能摆的东西 = 带加成的家具（每件 1 件）+ 摆设（可以买很多件）
  const DITEM = Object.fromEntries([...D.furniture.map(f => [f.id, { ...f, furn: true, size: 1, charm: SP.furnCharm, tags: [] }]), ...DC.items.map(i => [i.id, i])]);
  const SPSHOP = Object.fromEntries(SP.shops.map(s => [s.id, s]));
  const PACK = Object.fromEntries(DC.packs.map(p => [p.country, p]));
  // 每家主题店能卖的料理 = 它那几本食谱书里的料理
  const SP_DISHES = Object.fromEntries(SP.shops.map(s => [s.id, new Set(s.books.filter(b => BOOK[b]).flatMap(b => BOOK[b].dishes))]));
  const DEF_WALL = DC.walls[0].id, DEF_FLOOR = DC.floors[0].id;

  // ---------- 存档 ----------
  // 累计计数器（成就用）：bought 买食材 / cooked 出餐 / harvested 收获次数 / earned 累计收入 / delivered 完成订单 / fails 下锅失败 / nightCooked 深夜做菜 / longAway 久别归来
  const STATS0 = { bought: 0, cooked: 0, harvested: 0, earned: 0, delivered: 0, fails: 0, nightCooked: 0, longAway: 0 };
  function newState() {
    return {
      gold: D.config.startGold,
      cities: [D.config.startCity],
      inventory: {},          // 食材库存
      dishes: [],             // 已研发的菜（图鉴）
      processed: [],          // 已研发的加工品
      recipes: [],            // 已购买的菜谱
      seenIngs: [],           // 见过的食材（食材图鉴）
      dishStock: {},          // 成菜库存
      orders: [],             // 特别订单 [{id, card, city, items:[{dish|method|city, n}]}]
      orderNext: 0,           // 下一张特别订单出现的时间戳
      postcards: [],          // 收集到的明信片 id
      devPc: {},              // 开发者模式自动送的明信片：id → 原来的剧情进度（关掉开发者模式时收回）
      pcDates: {},            // 收到每张明信片的时间（邮戳用）
      story: {},              // 每位顾客的剧情订单做到第几张 { 明信片id: 已完成张数 }
      shelfCount: SH.startShelves,
      shelves: [],            // [{dish, count, last}]
      farm: {},               // 农场区域 { 区域id: { spots: [下次可收获的时间戳] } }，开局免费的区域在 normalize 里补上；等级 = 已开通国家数
      furniture: [],
      home: { wall: DEF_WALL, floor: DEF_FLOOR, items: [] },   // 我的家：墙面、地板、摆放的东西 [{id, x, y, f 翻转, s 大小}]
      looks: [DEF_WALL, DEF_FLOOR],   // 买到的墙面 / 地板
      decor: {},              // 买到的摆设 { 摆设id: 件数 }
      packs: ["china"],        // 买下的家具包（按国家）
      sp: {},                 // 开张的特色小店 { 主题id: { shelfCount, shelves, wall, floor, items } }
      lab: { benches: RS.startBenches, jobs: [], lv: {} },   // 食材研究：研究台数、进行中的研究 [{id, to, end}]、每种食材的研究等级
      settings: { music: true, sfx: true, devView: false },
      mastery: {},            // 料理熟练度点数 { 料理id: 点数 }
      stats: { ...STATS0 },
      methodsUsed: [],        // 用过的做法（成就）
      achievements: [],       // 已达成的成就
      achClaimed: [],         // 已领取奖励的成就
      methods: D.methods.filter(m => !m.unlockCost).map(m => m.id),   // 已解锁的做法
      books: D.books.filter(b => !b.price).map(b => b.id),              // 已拥有的食谱书
      sold: 0,
      v: 3,                   // 存档版本：2 = 关卡改为国家、食谱书按主题重编；3 = 食谱书一本一个元素
      lastSeen: Date.now(),
    };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (s && typeof s.gold === "number") {
        const st = migrate(Object.assign(newState(), s), s);
        // 旧存档没有记录完成过几张订单：按已走完的剧情订单折算（开发者模式送的不算）
        const told = Object.entries(st.story).reduce((n, [id, k]) => n + (id in st.devPc ? st.devPc[id] : k), 0);
        st.stats = Object.assign({ ...STATS0, delivered: told }, st.stats);
        st.settings = Object.assign({ music: true, sfx: true, devView: false }, st.settings);
        // 手动领取之前的旧存档：已达成的成就当时已经自动发过奖，直接算领过
        if (!Array.isArray(s.achClaimed)) st.achClaimed = [...st.achievements];
        return st;
      }
    } catch (e) {}
    return newState();
  }
  // 旧存档迁移：v0.4 之前的食材 id 合并/改名，旧农场格式清空
  function migrate(st, raw) {
    const RENAME = { minced_pork: "pork", pork_belly: "pork", tenderloin: "pork", tofu_skin: "tofu",
      pecorino: "cheese", cream_cheese: "cheese", milk_cheese: "cheese", herring: "fish_fillet", shiratama_flour: "glutinous_rice", shiratama: "glutinous_rice", sakura_paste: "sakura", natural_yeast: "yeast", brandy: "liquor", raw_noodles: "noodles",
      spaghetti: "noodles", chili: "spicy_spice", sichuan_pepper: "spicy_spice", scallion: "onion", nori: "seaweed",
      duck_blood: "mushroom", pea: "broad_bean", bamboo_shoot: "mushroom", goose: "duck", mung_bean: "soybean", oats: "rye", warabi_flour: "starch", daikon: "carrot", mandarin: "orange", koji: "yeast", kelp: "seaweed" };
    const DROP = ["sweet_paste", "doubanjiang", "yellow_paste", "guanciale", "garlic_sprout", "celery", "winter_melon"];
    const fixMap = obj => {
      const out = {};
      for (const [k, v] of Object.entries(obj || {})) {
        const id = RENAME[k] || k;
        if (DROP.includes(id) || !ING[id]) continue;
        out[id] = (out[id] || 0) + v;
      }
      return out;
    };
    st.inventory = fixMap(st.inventory);
    if (!raw.seenIngs) st.seenIngs = Object.keys(st.inventory);
    st.seenIngs = [...new Set(st.seenIngs.map(k => RENAME[k] || k))].filter(k => ING[k]);
    st.processed = [...new Set((st.processed || []).map(k => RENAME[k] || k))].filter(k => ING[k]);
    // v0.23：删掉的重复料理换成保留下来的那道
    // 现在图鉴里还有的菜不换（否则像“焦糖苹果”这样后来又加回来的菜，每次读档都会被换掉）
    const DM = Object.fromEntries(Object.entries((D.migration || {}).dishMap || {}).filter(([k]) => !DISH[k]));
    const remap = arr => [...new Set((arr || []).map(k => DM[k] || k))];
    st.dishes = remap(st.dishes); st.recipes = remap(st.recipes);
    if (st.dishStock) for (const [k, v] of Object.entries(st.dishStock)) if (DM[k]) { st.dishStock[DM[k]] = (st.dishStock[DM[k]] || 0) + v; delete st.dishStock[k]; }
    (st.shelves || []).forEach(sh => { if (sh.dish && DM[sh.dish]) sh.dish = DM[sh.dish]; });
    st.dishes = (st.dishes || []).filter(k => DISH[k]);
    // 已删除的菜：从成菜库存和货架上清掉
    st.postcards = (st.postcards || []).filter(id => PCARD[id]);
    if (!st.pcDates || typeof st.pcDates !== "object") st.pcDates = {};
    if (!st.devPc || typeof st.devPc !== "object") st.devPc = {};
    if (!st.story || typeof st.story !== "object") st.story = {};
    // 旧存档：已经拿到的明信片，视为这位顾客的剧情已走完
    st.postcards.forEach(id => { if (PCARD[id].orders && !(st.story[id] >= PCARD[id].orders.length)) st.story[id] = PCARD[id].orders.length; });
    st.orders = (st.orders || []).filter(o => o && PCARD[o.card] && Array.isArray(o.items) && o.items.every(it => !it.dish || DISH[it.dish]));
    if (typeof st.orderNext !== "number") st.orderNext = 0;
    st.dishStock = Object.fromEntries(Object.entries(st.dishStock || {}).filter(([k]) => DISH[k]));
    (st.shelves || []).forEach(sh => { if (sh.dish && !DISH[sh.dish]) { sh.dish = null; sh.count = 0; } });
    st.recipes = (st.recipes || []).filter(k => DISH[k]);
    const base = D.methods.filter(m => !m.unlockCost).map(m => m.id);
    st.methods = [...new Set([...base, ...(st.methods || [])])].filter(k => D.methods.some(m => m.id === k));
    // v0.11：关卡由城市改为国家。旧城市 id 合并成国家；旧食谱书按里面的菜折算成新书
    const MG = D.migration || {};
    st.cities = [...new Set([D.config.startCity, ...(st.cities || []).map(c => (MG.cityMap || {})[c] || c)])].filter(c => CITY[c]);
    // 只在 v2 之前的旧存档上折算一次旧书，之后不再重复发书
    const legacy = !(raw.v >= 2);
    const legacyDishes = legacy ? (st.books || []).flatMap(k => (MG.oldBookDishes || {})[k] || []) : [];
    // v0.23：食谱书按“一本书一个元素”重排。买过的旧书，换成它原来那些菜现在所在的书（只折算一次）
    const regrouped = !(raw.v >= 3) ? (st.books || []).flatMap(k => (MG.bookMap || {})[k] || []) : [];
    st.v = 3;
    // 食谱书：赠送的书 + 旧存档里已经研发过 / 买过菜谱的菜所在的书
    const owned = new Set([...D.books.filter(b => !b.price).map(b => b.id), ...(st.books || [])]);
    regrouped.forEach(k => owned.add(k));
    legacyDishes.forEach(id => { const b = bookOf(id); if (b) owned.add(b.id); });
    [...st.dishes, ...st.recipes].forEach(id => { const b = bookOf(id); if (b) owned.add(b.id); });
    st.books = [...owned].filter(k => BOOK[k]);
    // v0.15：农场改为《洋果子店》式的区域随机收获，旧的地块直接作废
    delete st.fields; delete st.pens; delete st.fieldCount; delete st.penCount;
    if (!st.farm || typeof st.farm !== "object") st.farm = {};
    Object.keys(st.farm).forEach(k => { if (!ZONE[k]) delete st.farm[k]; });
    // v0.31：装扮 / 特色小店 / 食材研究。旧存档里买过的家具按原来的位置摆进房间
    if (!raw.home || typeof raw.home !== "object") st.home = { wall: DEF_WALL, floor: DEF_FLOOR,
      items: (st.furniture || []).filter(id => FURN[id]).map(id => ({ id, x: FURN[id].x, y: Math.max(18, FURN[id].y + 8), f: 0, s: 1 })) };
    const fixScene = sc => {
      if (!WALL[sc.wall]) sc.wall = DEF_WALL;
      if (!FLOOR[sc.floor]) sc.floor = DEF_FLOOR;
      sc.items = (Array.isArray(sc.items) ? sc.items : []).filter(it => it && DITEM[it.id]);
    };
    fixScene(st.home);
    st.looks = [...new Set([DEF_WALL, DEF_FLOOR, ...(st.looks || [])])].filter(k => WALL[k] || FLOOR[k]);
    if (!st.decor || typeof st.decor !== "object") st.decor = {};
    // v0.38：家具按国家分成家具包。旧存档里已经有的家具，它们所属的家具包直接算买过
    if (!Array.isArray(raw.packs)) st.packs = [...new Set(["china", ...(st.furniture || []), ...Object.keys(st.decor)].map(id => DITEM[id] ? DITEM[id].country : id))];
    st.packs = st.packs.filter(c => PACK[c]);
    Object.keys(st.decor).forEach(k => { if (!DITEM[k] || DITEM[k].furn) delete st.decor[k]; });
    if (!st.sp || typeof st.sp !== "object") st.sp = {};
    Object.keys(st.sp).forEach(k => {
      const s = st.sp[k];
      if (!SPSHOP[k] || !s) { delete st.sp[k]; return; }
      fixScene(s);
      s.shelves = (s.shelves || []).map(sh => (sh.dish && !DISH[sh.dish] ? { dish: null, count: 0, last: Date.now() } : sh));
      if (typeof s.shelfCount !== "number") s.shelfCount = SPSHOP[k].shelves;
    });
    st.lab = Object.assign({ benches: RS.startBenches, jobs: [], lv: {} }, st.lab);
    st.lab.jobs = (st.lab.jobs || []).filter(j => j && ING[j.id]);
    Object.keys(st.lab.lv).forEach(k => { if (!ING[k]) delete st.lab.lv[k]; });
    return st;
  }
  function save() {
    S.lastSeen = Date.now();
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {}
  }
  let S = load();
  devPostcards();   // 开发者模式开着时，新增的明信片也自动解锁
  function normalize() {
    while (S.shelves.length < S.shelfCount) S.shelves.push({ dish: null, count: 0, last: Date.now() });
    Object.values(S.sp).forEach(s => { while (s.shelves.length < s.shelfCount) s.shelves.push({ dish: null, count: 0, last: Date.now() }); });
    D.farm.zones.forEach(z => { if (!z.unlockCost && !S.farm[z.id]) S.farm[z.id] = { spots: [] }; });
    const n = farmSpots();
    Object.values(S.farm).forEach(f => { delete f.level; while (f.spots.length < n) f.spots.push(0); f.spots.length = n; });
  }
  normalize();

  let pot = [];
  let streetTab = "food";     // 商店街：food 食品街 / books 书店 / hardware 五金店
  let currentTab = "home";
  let homeSub = "dishes";
  let lastUnlocked = null;
  let method = null;          // 厨房当前选择的做法
  let dexCat = "all";         // 食材图鉴当前分类

  // ---------- 加成 ----------
  const bonus = eff => S.furniture.reduce((s, id) => s + (FURN[id].effect === eff ? FURN[id].value : 0), 0);
  // 熟练度
  const MS = D.mastery;
  const masteryLv = id => { const xp = S.mastery[id] || 0; let lv = 1; MS.levels.forEach((need, i) => { if (xp >= need) lv = i + 1; }); return lv; };
  const nextNeed = id => MS.levels[masteryLv(id)];   // undefined = 满级
  // 食材研究：等级 1～5。品质加料理售价，产量加农场掉落 / 加工品产出
  const rLv = id => S.lab.lv[id] || 1;
  const qualityOf = d => Math.min(RS.qualityCap, [...new Set(d.ingredients)].reduce((s, x) => s + RS.qualityPerLv * (rLv(x) - 1), 0));
  const effYield = r => r.yield + (RS.procYieldPlus[rLv(r.id) - 1] || 0);
  const priceOf = d => Math.round(d.sellPrice * (1 + bonus("sellPrice")) * (1 + MS.priceBonusPerLevel * (masteryLv(d.id) - 1)) * (1 + qualityOf(d)));
  const masteryText = id => { const lv = masteryLv(id), nx = nextNeed(id); return nx !== undefined ? T("熟练度 Lv.{0}（{1}/{2}）", lv, S.mastery[id] || 0, nx) : T("熟练度 Lv.{0}（满级）", lv); };
  function gainMastery(id, n) {
    const before = masteryLv(id);
    S.mastery[id] = (S.mastery[id] || 0) + n; S.stats.cooked += n;
    const after = masteryLv(id);
    if (after > before) setTimeout(() => toast(T("⭐ {0} 熟练度升到 Lv.{1}！售价 +{2}%", DISH[id].name, after, Math.round(MS.priceBonusPerLevel * (after - 1) * 100))), 900);
  }
  const sellIntervalMs = () => SH.sellIntervalSec * 1000 / (1 + bonus("sellSpeed"));
  // 农场（参考《洋果子店》）：每个区域有几个收获点，点一下随机掉落池子里的食材，然后冷却
  function farmLv() { return S.cities.length; }   // 农场等级 = 已开通的国家数
  function farmSpots() { return Math.min(FM.maxSpots, 1 + Math.floor((farmLv() - 1) / FM.spotsEvery)); }
  const farmCdMs = () => FM.cooldownSec * 1000 / (1 + bonus("farmSpeed"));
  const zonePool = z => z.pool.filter(id => ING[id] && !ING[id].todo && S.cities.includes(ING[id].city));
  const readySpots = (now = Date.now()) => Object.values(S.farm).reduce((s, f) => s + f.spots.filter(t => t <= now).length, 0);
  // 收获一个点：返回 { 食材id: 份数 }
  function harvest(zid, idx) {
    const f = S.farm[zid], z = ZONE[zid], now = Date.now();
    if (!f || f.spots[idx] > now) return null;
    const pool = zonePool(z); if (!pool.length) return null;
    const [lo, hi] = FM.drops, n = lo + Math.floor(Math.random() * (hi - lo + 1));
    const got = {};
    for (let k = 0; k < n; k++) {
      const id = pool[Math.floor(Math.random() * pool.length)];
      const c = 1 + (Math.random() < (RS.farmExtra[rLv(id) - 1] || 0) ? 1 : 0);   // 研究过的食材有几率多掉 1 份
      got[id] = (got[id] || 0) + c; addIng(id, c);
    }
    f.spots[idx] = now + farmCdMs(); S.stats.harvested++;
    return got;
  }
  const gotText = got => Object.entries(got).map(([id, n]) => `${ING[id].emoji}${ING[id].name}×${n}`).join(" ");

  // ---------- 店铺结算（在线、离线同一套逻辑） ----------
  // ---------- 装扮：已有几件、摆出去几件 ----------
  const allScenes = () => [S.home, ...Object.values(S.sp)];
  const ownedN = id => DITEM[id].furn ? (S.furniture.includes(id) ? 1 : 0) : (S.decor[id] || 0);
  const placedN = id => allScenes().reduce((s, sc) => s + sc.items.filter(it => it.id === id).length, 0);
  const freeN = id => ownedN(id) - placedN(id);
  // 家具包：买下某国的家具包后，这个国家的家具才能在“装扮”里买
  const packOwned = c => DEV() || S.packs.includes(c);
  const itemOpen = d => packOwned(d.country);
  // ---------- 特色小店：人气 = 墙面 + 地板 + 摆设（和主题最搭的摆设人气翻倍） ----------
  const itemCharm = (id, shopId) => { const d = DITEM[id]; return (d.charm || 0) * ((d.tags || []).includes(shopId) ? SP.tagMult : 1); };
  function charmOf(shopId) {
    const s = S.sp[shopId]; if (!s) return 0;
    return (WALL[s.wall].charm || 0) + (FLOOR[s.floor].charm || 0) + s.items.reduce((n, it) => n + itemCharm(it.id, shopId), 0);
  }
  const spSpeed = id => Math.min(SP.charmCap, charmOf(id) * SP.charmSpeedPer);
  const spStars = id => SP.stars.filter(t => charmOf(id) >= t).length;
  const starText = (n, max = 5) => "★".repeat(n) + "☆".repeat(Math.max(0, max - n));
  // 所有在卖的货架：主店 + 各家特色小店（各自的售卖间隔和卖价倍率）
  function shelfGroups() {
    const iv = sellIntervalMs();
    return [{ sp: null, shelves: S.shelves, iv, mult: 1 },
      ...Object.keys(S.sp).map(id => ({ sp: id, shelves: S.sp[id].shelves, iv: iv / (1 + spSpeed(id)), mult: 1 + SP.priceBonus }))];
  }
  const shelfPrice = (d, mult) => Math.round(priceOf(d) * mult);

  // ---------- 食材研究：研究台 ----------
  const canResearch = i => !i.todo && (DEV() || (i.kind === "raw" ? S.seenIngs.includes(i.id) : S.processed.includes(i.id)));
  const jobOf = id => S.lab.jobs.find(j => j.id === id);
  // 研究出新的加工品：原材料研究到 unlockProcLv 级，用到它、而且原料国家都已开通的加工品会被研究出来
  function procCandidates(id) {
    return PROC.filter(p => p.inputs.includes(id) && !S.processed.includes(p.id) && rawCities(p.id).every(c => S.cities.includes(c)));
  }
  function checkDiscoveries() {
    const found = [];
    Object.entries(S.lab.lv).forEach(([id, lv]) => {
      if (ING[id].kind !== "raw" || lv < RS.unlockProcLv) return;
      procCandidates(id).forEach(p => { if (!S.processed.includes(p.id)) { S.processed.push(p.id); addIng(p.id, effYield(p)); found.push(p); } });
    });
    return found;
  }
  function processLab(now = Date.now()) {
    const done = [];
    S.lab.jobs = S.lab.jobs.filter(j => {
      if (j.end > now) return true;
      S.lab.lv[j.id] = Math.max(rLv(j.id), j.to); done.push(j); return false;
    });
    return { done, found: done.length ? checkDiscoveries() : [] };
  }

  function processShop(now) {
    const capMs = D.config.offlineCapHours * 3600 * 1000;
    let gold = 0, sold = 0;
    shelfGroups().forEach(({ shelves, iv, mult }) => shelves.forEach(sh => {
      if (!sh.dish || sh.count <= 0) return;
      if (now - sh.last > capMs) sh.last = now - capMs;
      while (sh.count > 0 && now - sh.last >= iv) {
        sh.count--; sh.last += iv; gold += shelfPrice(DISH[sh.dish], mult); sold++;
      }
    }));
    S.gold += gold; S.sold += sold; S.stats.earned += gold;
    return { gold, sold };
  }

  // 离线结算（进入游戏后弹出）
  let offlineMsg = null;
  (function offline() {
    const away = Date.now() - S.lastSeen;
    if (away >= 12 * 3600 * 1000) S.stats.longAway++;
    const r = processShop(Date.now());
    const lab = processLab();
    const ready = readySpots();
    if (away > 30000 && (r.sold > 0 || ready > 0 || lab.done.length)) offlineMsg = { away, ...r, ready, lab };
  })();

  // ---------- 工具 ----------
  const $ = id => document.getElementById(id);
  // 流畅度：这些容器每秒都会被刷新，但多数时候内容并没有变。给它们的 innerHTML 加一道“没变就不写”的闸，
  // 避免整片 DOM 被销毁重建（食品街一次有上百张卡片）。
  (function dedupeInnerHTML(ids) {
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    ids.forEach(id => {
      const el = document.getElementById(id); if (!el) return;
      let last = null;
      Object.defineProperty(el, "innerHTML", {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { if (v === last) return; last = v; desc.set.call(this, v); },
      });
    });
  })(["room", "codexGrid", "unlockedList", "dexCats", "ingDex", "storageDishes", "storageIngs", "furnitureList", "achList",
      "farmZones", "shopBonus", "shelves", "shelfExpand", "cityList", "foodStreet", "bookstore", "hardware",
      "farmTabs", "furnitureShop", "farmHero", "labBenches", "labCats", "labList", "shopTabs", "spHead", "spScene", "spShelves", "spDecor", "spNew",
      "bag", "potItems", "methods", "quickCook", "bookViewerList", "saveInfo"]);
  const fmt = n => Math.floor(n).toLocaleString(I18N.locale);
  function fmtTime(sec) {
    sec = Math.max(0, Math.ceil(sec));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return h ? T("{0}小时{1}分", h, m) : m ? T("{0}分{1}秒", m, s) : T("{0}秒", s);
  }
  const pct = v => Math.round(v * 100) + "%";
  let toastTimer;
  function toast(text) {
    const t = $("toast");
    t.textContent = text; t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
  }
  function showModal(html) { $("modalCard").innerHTML = html; $("modal").classList.remove("hidden"); }
  $("modal").addEventListener("click", e => {
    if (e.target.id === "modal" || e.target.hasAttribute("data-close")) $("modal").classList.add("hidden");
  });
  // 开发者模式：金钱无限、所有东西都能买
  const DEV = () => S.settings.devView;
  // 开发者模式：自动解锁所有明信片；关掉时把“开发者模式送的”那几张收回（原来真正拿到的不动）
  function devPostcards() {
    if (S.settings.devView) {
      D.postcards.forEach(p => {
        if (S.postcards.includes(p.id)) return;
        S.devPc[p.id] = S.story[p.id] || 0;
        S.postcards.push(p.id); S.pcDates[p.id] = Date.now(); S.story[p.id] = (p.orders || []).length;
      });
    } else {
      Object.entries(S.devPc).forEach(([id, prev]) => {
        S.postcards = S.postcards.filter(x => x !== id); delete S.pcDates[id];
        if (prev) S.story[id] = prev; else delete S.story[id];
      });
      S.devPc = {};
    }
  }
  const hasBook = dishId => DEV() || S.books.includes((bookOf(dishId) || {}).id);
  // 买了食谱书 = 知道这本书里所有料理的完整配方
  const G = () => DEV() ? Infinity : S.gold;
  function spend(n) {
    if (DEV()) return true;
    if (G() < n) { toast(T("金币不够哦，先去店铺卖点菜吧")); return false; }
    S.gold -= n; return true;
  }
  function addIng(id, n) {
    S.inventory[id] = (S.inventory[id] || 0) + n;
    if (!S.seenIngs.includes(id)) S.seenIngs.push(id);
  }
  function twoClick(btn, label, confirmLabel, action) {   // 不用浏览器弹窗的二次确认
    if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; action(); return; }
    btn.dataset.armed = "1"; btn.textContent = confirmLabel;
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 3000);
  }

  // ---------- 美术：图片位置 + 水彩贴纸 ----------
  // 把图片放到 images/ingredients/<食材id>.png、images/dishes/<料理id>.png 或 images/postcards/<明信片id>.png 就会自动替换 emoji
  const WASH = ["#f2c4a9", "#c8dcae", "#b9d5e4", "#f4daa7", "#eeb3ab", "#d3c5e6", "#eed0ac", "#bfe0d2"];
  const artOK = {};
  function washOf(id) { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return WASH[h % WASH.length]; }
  // 图片地址带上版本号（和 sw.js 的 VERSION 一起改）：发版后浏览器不会沿用之前缓存的“图片不存在”
  const ASSET_V = "v0.23";
  const artSrc = (kind, id) => `images/${kind}/${id}.png?${ASSET_V}`;
  let artDirty = false;
  function preloadArt() {
    // 成就图标先载入（每张只载一次），打开成就页时不会空着
    new Set(["achievements/cloche", "achievements/gift", "achievements/target", ...[...D.achievementCategories, ...D.titles, ...D.achievements].map(x => x.art)]).forEach(p => { new Image().src = `images/${p}.png?${ASSET_V}`; });
    const jobs = [...Object.keys(DITEM).map(id => ["decor", id]), ...D.ingredients.map(i => ["ingredients", i.id]), ...D.dishes.map(d => ["dishes", d.id]), ...D.postcards.map(p => ["postcards", p.id])];
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 60));
    (function batch() {          // 每批 20 张，放在空闲时间里，不和首屏抢带宽 / 主线程
      jobs.splice(0, 20).forEach(([kind, id]) => {
        const img = new Image();
        img.fetchPriority = "low";
        img.onload = () => {
          artOK[kind + "/" + id] = true;
          if (!artDirty) { artDirty = true; requestAnimationFrame(() => { artDirty = false; renderAll(); }); }   // 多张图同时到达，只重绘一次
        };
        img.src = artSrc(kind, id);
      });
      if (jobs.length) idle(batch);
    })();
  }
  function art(kind, id, emoji, size = "m", washOverride) {
    const has = kind && artOK[kind + "/" + id];
    return `<span class="sticker ${size}${has ? " has-img" : ""}" style="--wash:${washOverride || washOf(id)}">${has
      ? `<img src="${artSrc(kind, id)}" alt="">` : `<span class="emo">${emoji}</span>`}</span>`;
  }
  const ingArt = (id, size) => art("ingredients", id, ING[id].emoji, size);
  const dishArt = (d, size) => art("dishes", d.id, d.emoji, size);
  const lockArt = size => art(null, "lock", "🔒", size, "#e4dcd0");
  const emoArt = (emoji, size, key) => art(null, key || emoji, emoji, size);
  // 家具 / 摆设：images/decor/<id>.png（水彩透明图），没有图时退回 emoji
  const decorArt = (d, size) => art("decor", d.id, d.emoji, size);
  // 我的家的房间图：默认墙纸 + 木地板时用 images/rooms/home.jpg，换了别的墙面 / 地板就用花纹
  const ROOM_IMG = `images/rooms/home.jpg?${"v0.41"}`;

  // ---------- 导航 ----------
  $("bottomNav").addEventListener("click", e => {
    const b = e.target.closest("[data-tab]"); if (b) switchTab(b.dataset.tab);
  });
  function switchTab(name) {
    currentTab = name; editScene = null; sceneSel = null;
    const navTab = name;
    document.querySelectorAll("#bottomNav button").forEach(b => b.classList.toggle("active", b.dataset.tab === navTab));
    document.querySelectorAll(".panel").forEach(p => p.classList.toggle("active", p.id === "tab-" + name));
    $("mapPopup").classList.add("hidden");
    window.scrollTo({ top: 0 });
    renderAll();
  }

  // ---------- 开始界面 ----------
  const FOODS = ["🌶️","🥟","🍜","🍝","🧀","🥚","🍖","🫙","🥒","🧅","🍤","🥢","🍚","🫓"];
  $("floaters").innerHTML = Array.from({ length: 16 }, (_, i) => {
    const left = (i * 61) % 100, dur = 14 + (i * 7) % 12, delay = -((i * 3.7) % dur), size = 28 + (i * 11) % 30;
    return `<span style="left:${left}%;font-size:${size}px;animation-duration:${dur}s;animation-delay:${delay}s">${FOODS[i % FOODS.length]}</span>`;
  }).join("");
  function renderTitle() {
    const started = S.dishes.length || S.processed.length || S.cities.length > 1 || S.seenIngs.length || S.recipes.length;
    $("startBtn").textContent = started ? T("继续旅程") : T("开始旅程");
    $("newGameBtn").classList.toggle("hidden", !started);
    $("saveInfo").innerHTML = started
      ? T("图鉴 {0}/{1} · 已到过 {2} · 🪙 {3}", S.dishes.length, D.dishes.length, S.cities.map(c => CITY[c].name).join("、"), fmt(S.gold))
      : "";
  }
  function enterGame() {
    const t = $("title");
    t.classList.add("leaving");
    setTimeout(() => t.classList.add("gone"), 600);
    if (offlineMsg) {
      const m = offlineMsg; offlineMsg = null;
      setTimeout(() => showModal(`
        <div class="big">🌙</div>
        <h2>${T("欢迎回来！")}</h2>
        <p>${T("你离开了 {0}。", fmtTime(m.away / 1000))}<br>
        ${m.sold ? `${T("小店卖出了 <b>{0}</b> 份菜，赚了 <b>🪙 {1}</b>。", m.sold, fmt(m.gold))}<br>` : ""}
        ${m.ready ? T("农场有 <b>{0}</b> 个收获点可以收获了。", m.ready) : ""}
        ${m.lab && m.lab.done.length ? `<br>${T("🔬 研究完成：{0}", m.lab.done.map(j => `${ING[j.id].emoji}${ING[j.id].name} Lv.${j.to}`).join("、"))}` : ""}
        ${m.lab && m.lab.found.length ? `<br>${T("✨ 研究出了新的加工品：{0}", m.lab.found.map(p => p.emoji + p.name).join("、"))}` : ""}</p>
        <button class="primary" data-close>${T("好的")}</button>`), 450);
    }
    switchTab(currentTab);
  }
  $("startBtn").addEventListener("click", enterGame);
  $("newGameBtn").addEventListener("click", e => twoClick(e.target, T("重新开始"), T("再点一次确认（会清空存档）"), () => {
    S = newState(); normalize(); pot = []; offlineMsg = null; currentTab = "home"; save(); enterGame();
  }));
  function toTitle() {
    save(); renderTitle();
    const t = $("title"); t.classList.remove("gone");
    requestAnimationFrame(() => t.classList.remove("leaving"));
  }
  $("homeBtn").addEventListener("click", toTitle);

  // ---------- 我的家 ----------
  $("homeTabs").addEventListener("click", e => {
    const b = e.target.closest("[data-home]"); if (!b) return;
    homeSub = b.dataset.home; renderHome();
  });
  function renderHome() {
    document.querySelectorAll("#homeTabs button").forEach(b => b.classList.toggle("active", b.dataset.home === homeSub));
    document.querySelectorAll(".home-sub").forEach(el => el.classList.toggle("hidden", el.id !== "home-" + homeSub));
    renderRoom(); renderHomeTitle(); renderAchBadge();
    if (homeSub === "dishes") renderCodexEntry();
    renderCodex();
    if (homeSub === "unlocked") renderUnlocked();
    if (homeSub === "ingredients") renderIngDex();
    if (homeSub === "storage") renderStorage();
    if (homeSub === "furniture") renderFurniture();
    if (homeSub === "achievements") renderAchievements();
    if (homeSub === "postcards") renderPostcards();
  }
  function renderRoom() { $("room").innerHTML = sceneHtml("home"); $("room").className = "room scene" + (editScene === "home" ? " editing" : ""); $("room").dataset.scene = "home"; }

  // ---------- 装扮场景（我的家 / 特色小店共用）：墙面 + 地板 + 自由摆放的摆设 ----------
  // 场景 key："home" 或 "sp:<主题id>"。装扮模式下可以拖动摆设，点一下选中后可以翻转、放大缩小、收起。
  let editScene = null, sceneSel = null, decorTab = "items", decorCat = "all";
  const sceneOf = key => key === "home" ? S.home : S.sp[key.slice(3)];
  const shopOfKey = key => key && key.startsWith("sp:") ? SPSHOP[key.slice(3)] : null;
  const SIZES = [0.7, 0.85, 1, 1.2, 1.45];
  // 图层：每件东西有一个图层号 l（-9～9，默认 0，挂饰默认 -1）。图层高的一定挡在图层低的前面；
  // 同一图层里，越靠下（y 越大）越靠前。玩家可以在工具条里“上移一层 / 下移一层”。
  const LAYER_MAX = 9;
  const zOf = it => 10 + ((it.l || 0) + LAYER_MAX) * 100 + Math.round(it.y);
  function sceneHtml(key) {
    const sc = sceneOf(key); if (!sc) return "";
    const edit = editScene === key, shop = shopOfKey(key);
    const items = sc.items.map((it, i) => {
      const d = DITEM[it.id];
      return `<div class="sc-item${edit && sceneSel === i ? " sel" : ""}" data-sci="${i}" title="${d.name}"
        style="left:${it.x}%;top:${it.y}%;z-index:${zOf(it)};--sz:${(d.size || 1) * (it.s || 1)};--fx:${it.f ? -1 : 1}">${decorArt(d, "l")}</div>`;
    }).join("");
    const sel = edit && sceneSel !== null && sc.items[sceneSel];
    const tools = sel ? `<div class="sc-tools ${sel.y < 40 ? "below" : ""}" style="left:${Math.min(85, Math.max(15, sel.x))}%;top:${sel.y < 40 ? sel.y + 6 : sel.y - 22}%">
        <button data-scact="flip" data-key="${key}" title="${T("翻转")}">↔️</button>
        <button data-scact="small" data-key="${key}" title="${T("缩小")}">－</button>
        <button data-scact="big" data-key="${key}" title="${T("放大")}">＋</button>
        <button data-scact="down" data-key="${key}" title="${T("下移一层")}" ${(sel.l || 0) <= -LAYER_MAX ? "disabled" : ""}>⬇️</button>
        <span class="sc-layer" title="${T("图层高的挡在前面")}">${T("第 {0} 层", sel.l || 0)}</span>
        <button data-scact="up" data-key="${key}" title="${T("上移一层")}" ${(sel.l || 0) >= LAYER_MAX ? "disabled" : ""}>⬆️</button>
        <button data-scact="store" data-key="${key}" title="${T("收起")}">📦</button></div>` : "";
    const back = shop
      ? `<div class="sc-awning" style="--c:${shop.color}"></div><div class="sc-sign">${shop.emoji} ${shop.name}</div><div class="sc-counter"></div>`
      : sc.wall === DEF_WALL && sc.floor === DEF_FLOOR ? "" : `<div class="room-window">🌤️</div>`;
    const empty = !sc.items.length && !edit ? `<div class="room-empty">${shop ? T("店里空空的……点右上角“布置”摆点东西吧") : T("房间空空的……点右上角“布置”，或者去“装扮”里挑几件吧")}</div>` : "";
    const painted = !shop && sc.wall === DEF_WALL && sc.floor === DEF_FLOOR;
    return `${painted ? `<div class="room-bg" style="background-image:url('${ROOM_IMG}')"></div>`
      : `<div class="room-wall" style="background:${WALL[sc.wall].bg}"></div><div class="room-floor" style="background:${FLOOR[sc.floor].bg}"></div>`}
      ${back}${items}${tools}${empty}
      <button class="sc-edit ${edit ? "on" : ""}" data-scedit="${key}">${edit ? T("✔ 完成") : T("✏️ 布置")}</button>
      ${edit ? `<div class="sc-hint">${T("拖动摆设换位置；点一下选中，可以翻转、调大小、收起。下面可以换墙面、地板，添摆设。")}</div>` : ""}`;
  }
  // 装扮面板：墙面 / 地板 / 摆设（买、换上、摆进来）
  function decorPanel(key) {
    const sc = sceneOf(key), shop = shopOfKey(key), sid = shop && shop.id;
    const tabs = [["items", T("🪴 摆设")], ["walls", T("🧱 墙面")], ["floors", T("🟫 地板")]];
    let html = `<div class="pills wide dp-tabs">${tabs.map(([id, n]) => `<button class="${decorTab === id ? "active" : ""}" data-dpt="${id}">${n}</button>`).join("")}</div>`;
    if (decorTab === "walls" || decorTab === "floors") {
      const list = decorTab === "walls" ? DC.walls : DC.floors, cur = decorTab === "walls" ? sc.wall : sc.floor;
      html += list.map(w => {
        const own = S.looks.includes(w.id), on = cur === w.id;
        return `<div class="card look ${on ? "on" : ""}"><div class="look-swatch" style="background:${w.bg}"></div>
          <div class="name">${w.name}</div>${shop ? `<div class="meta">${T("人气 +{0}", w.charm || 0)}</div>` : ""}
          <div class="row">${on ? `<span class="meta">${T("✔ 使用中")}</span>` : own ? `<button class="ghost" data-look="${w.id}" data-key="${key}">${T("换上")}</button>`
            : `<button data-buylook="${w.id}" data-key="${key}" ${G() < w.price ? "disabled" : ""}>🪙 ${fmt(w.price)}</button>`}</div></div>`;
      }).join("");
    } else {
      // 按用途分类筛选：全部 / 已拥有 / 床与沙发 / 桌椅柜架 / ……
      const every = Object.values(DITEM);
      const all = every.filter(d => itemOpen(d) || ownedN(d.id) > 0);
      const lockedN = every.length - all.length;
      const cats = [["all", T("全部"), all.length], ["own", T("✔ 已拥有"), all.filter(d => ownedN(d.id)).length],
        ...DC.cats.map(c => [c.id, `${c.emoji} ${c.name}`, all.filter(d => d.cat === c.id).length])];
      if (!cats.some(c => c[0] === decorCat)) decorCat = "all";
      html += `<div class="pills wide dp-cats">${cats.map(([id, n, k]) => `<button class="${decorCat === id ? "active" : ""}" data-dcat="${id}">${n} <small>${k}</small></button>`).join("")}</div>`;
      let items = all.filter(d => decorCat === "all" || (decorCat === "own" ? ownedN(d.id) > 0 : d.cat === decorCat));
      if (sid) items = items.slice().sort((a, b) => itemCharm(b.id, sid) - itemCharm(a.id, sid));
      if (!items.length) html += `<p class="sub wide">${T("这一类还没有东西")}</p>`;
      if (lockedN) html += `<div class="card deco more-furn wide-card"><div class="name">${T("🪑 还有 {0} 件家具没解锁", lockedN)}</div>
        <div class="meta">${T("开通国家后，去商店街的家具店买那个国家的家具包，里面的家具就会出现在这里。")}</div>
        <div class="row"><button class="ghost" data-goshop="furniture">${T("去家具店")}</button></div></div>`;
      html += items.map(d => {
        const own = ownedN(d.id), free = own - placedN(d.id), match = sid && (d.tags || []).includes(sid);
        const info = d.furn ? `${EFFECT_TEXT[d.effect]} +${pct(d.value)}` : "";
        const charm = sid ? T("人气 +{0}", itemCharm(d.id, sid)) + (match ? ` · ${T("⭐ 本店最搭")}` : "") : "";
        const buy = d.furn && own ? "" : `<button data-buyitem="${d.id}" data-key="${key}" ${G() < d.price ? "disabled" : ""}>🪙 ${fmt(d.price)}</button>`;
        return `<div class="card deco ${match ? "match" : ""}">${decorArt(d, "l")}
          <div class="name">${d.name}</div>
          <div class="meta">${CITY[d.country] ? CITY[d.country].emoji + " " + CITY[d.country].name : ""}</div>
          ${info ? `<div class="meta">${info}</div>` : ""}${charm ? `<div class="meta">${charm}</div>` : ""}
          <div class="meta">${own ? T("有 {0} 件 · 空闲 {1} 件", own, free) : T("还没有")}</div>
          <div class="row">${free > 0 ? `<button class="ghost" data-place="${d.id}" data-key="${key}">${T("摆进来")}</button>` : ""}${buy}</div></div>`;
      }).join("");
    }
    return html;
  }
  function placeItem(key, id) {
    const sc = sceneOf(key); if (!sc || freeN(id) <= 0) return;
    const n = sc.items.length;
    const onWall = DITEM[id].cat === "wall";
    sc.items.push({ id, x: 30 + (n * 17) % 44, y: onWall ? 30 + (n * 5) % 12 : 62 + (n * 7) % 26, f: 0, s: 1, l: onWall ? -1 : 0 });
    editScene = key; sceneSel = sc.items.length - 1;
  }
  function rerenderScene(key) { if (key === "home") { renderRoom(); if (homeSub === "furniture") renderFurniture(); } else renderShop(); }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-scedit],[data-scact],[data-dpt],[data-dcat],[data-look],[data-buylook],[data-place],[data-buyitem]");
    if (!b || b.disabled) return;
    const key = b.dataset.key || b.dataset.scedit || editScene || "home";
    if (b.dataset.dcat) { decorCat = b.dataset.dcat; rerenderScene(b.closest("#spDecor") ? "sp:" + spView : "home"); return; }
    if (b.dataset.dpt) { decorTab = b.dataset.dpt; rerenderScene(b.closest("#spDecor") ? "sp:" + spView : "home"); return; }
    const sc = sceneOf(key); if (!sc) return;
    if (b.dataset.scedit) {
      editScene = editScene === key ? null : key; sceneSel = null; save();
      if (editScene && key === "home" && homeSub !== "furniture") { homeSub = "furniture"; renderHome(); }
      return rerenderScene(key);
    }
    if (b.dataset.scact) {
      const it = sc.items[sceneSel]; if (!it) return;
      const a = b.dataset.scact, si = SIZES.indexOf(it.s || 1);
      if (a === "flip") it.f = it.f ? 0 : 1;
      if (a === "small") it.s = SIZES[Math.max(0, (si < 0 ? 2 : si) - 1)];
      if (a === "big") it.s = SIZES[Math.min(SIZES.length - 1, (si < 0 ? 2 : si) + 1)];
      if (a === "up") it.l = Math.min(LAYER_MAX, (it.l || 0) + 1);
      if (a === "down") it.l = Math.max(-LAYER_MAX, (it.l || 0) - 1);
      if (a === "store") { sc.items.splice(sceneSel, 1); sceneSel = null; }
      save(); return rerenderScene(key);
    }
    if (b.dataset.look) { if (WALL[b.dataset.look]) sc.wall = b.dataset.look; else sc.floor = b.dataset.look; save(); return renderAll(); }
    if (b.dataset.buylook) {
      const id = b.dataset.buylook, w = WALL[id] || FLOOR[id];
      if (!S.looks.includes(id) && spend(w.price)) {
        S.looks.push(id); if (WALL[id]) sc.wall = id; else sc.floor = id;
        save(); toast(T("换上了「{0}」！", w.name)); renderAll();
      }
      return;
    }
    if (b.dataset.place) { placeItem(key, b.dataset.place); save(); return renderAll(); }
    if (b.dataset.buyitem) {
      const id = b.dataset.buyitem, d = DITEM[id];
      if (d.furn && S.furniture.includes(id)) return;
      if (!itemOpen(d)) { toast(T("先去家具店买{0}家具包", CITY[d.country].name)); return; }
      if (!spend(d.price)) return;
      if (d.furn) { S.furniture.push(id); toast(T("{0} {1} 买回来啦！{2} +{3}", d.emoji, d.name, EFFECT_TEXT[d.effect], pct(d.value))); }
      else { S.decor[id] = (S.decor[id] || 0) + 1; toast(T("{0} {1} 买回来啦！", d.emoji, d.name)); }
      placeItem(key, id); save(); renderAll();
    }
  });
  // 拖动摆设（只在装扮模式下）
  let scDrag = null;
  document.addEventListener("selectstart", e => { if (scDrag) e.preventDefault(); });
  document.addEventListener("pointerdown", e => {
    const el = e.target.closest(".scene.editing .sc-item"); if (!el) return;
    const box = el.closest(".scene");
    e.preventDefault();
    scDrag = { key: box.dataset.scene, i: +el.dataset.sci, el, box, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId };
    el.classList.add("dragging");
  });
  window.addEventListener("pointermove", e => {
    if (!scDrag || e.pointerId !== scDrag.id) return;
    if (Math.abs(e.clientX - scDrag.x0) + Math.abs(e.clientY - scDrag.y0) > 4) scDrag.moved = true;
    if (!scDrag.moved) return;
    const r = scDrag.box.getBoundingClientRect();
    scDrag.x = Math.max(4, Math.min(96, (e.clientX - r.left) / r.width * 100));
    scDrag.y = Math.max(12, Math.min(94, (e.clientY - r.top) / r.height * 100));
    Object.assign(scDrag.el.style, { left: scDrag.x + "%", top: scDrag.y + "%", zIndex: zOf({ l: (sceneOf(scDrag.key).items[scDrag.i] || {}).l, y: scDrag.y }) });
  });
  const scDrop = e => {
    if (!scDrag || e.pointerId !== scDrag.id) return;
    const d = scDrag; scDrag = null; d.el.classList.remove("dragging");
    const sc = sceneOf(d.key); if (!sc || !sc.items[d.i]) return;
    if (d.moved && d.x !== undefined) { sc.items[d.i].x = Math.round(d.x * 10) / 10; sc.items[d.i].y = Math.round(d.y * 10) / 10; sceneSel = d.i; save(); }
    else sceneSel = sceneSel === d.i ? null : d.i;
    rerenderScene(d.key);
  };
  window.addEventListener("pointerup", scDrop); window.addEventListener("pointercancel", scDrop);
  // ---------- 料理图鉴（全屏页）：按序号排、一页固定不滚动、翻页；未解锁只显示“？” ----------
  let codexQuery = "", codexPage = 0, codexPer = 32;
  const codexList = () => D.dishes.slice().sort((a, b) => a.no - b.no);
  const codexGot = d => S.dishes.includes(d.id) || DEV();   // 开发者模式：全部可见
  // 搜索：国家、食谱书名对所有料理有效；料理名 / 食材 / 做法只对已解锁的有效（避免剧透）
  function codexMatch(d, q) {
    if (!q) return true;
    const num = /^(?:#|no\.?\s*)?(\d{1,5})$/i.exec(q.trim());   // 搜编号：123 / #123 / No.123
    if (num && d.no === +num[1]) return true;
    const hay = [placeOf(d).name, bookOf(d.id).name, ...(codexGot(d) ? [d.name, METHOD[d.method].name, ...d.ingredients.map(x => ING[x].name)] : [])].join(" ");
    return hay.toLowerCase().includes(q.toLowerCase());
  }
  function renderCodexEntry() {
    $("codexEntryTotal").innerHTML = T("已解锁 <b>{0}</b> / {1} 道料理", D.dishes.filter(codexGot).length, D.dishes.length);
  }
  function codexLayout() {
    const g = $("codexGrid"), W = g.clientWidth, H = g.clientHeight;
    const cols = Math.max(7, Math.min(12, Math.floor(W / 118)));       // 每行至少 7 个
    const cw = (W - (cols - 1) * 7) / cols, ch = cw * 1.22;             // 卡片宽高比约 1:1.22
    const rows = Math.max(2, Math.floor((H + 8) / (ch + 8)));
    g.style.setProperty("--cols", cols); g.style.setProperty("--rows", rows);
    codexPer = cols * rows;
  }
  function renderCodex() {
    if ($("codex").classList.contains("hidden")) return;
    codexLayout();
    const q = codexQuery.trim();
    const list = codexList().filter(d => codexMatch(d, q));
    const pages = Math.max(1, Math.ceil(list.length / codexPer));
    codexPage = Math.max(0, Math.min(pages - 1, codexPage));
    const cur = list.slice(codexPage * codexPer, (codexPage + 1) * codexPer);
    let html = cur.map(d => {
      if (!codexGot(d)) return `<div class="cx-card locked"><div class="cx-pic"><span class="cx-q">?</span></div><div class="cx-bar"></div></div>`;
      return `<div class="cx-card ${d.id === lastUnlocked ? "flip" : ""}" data-dish="${d.id}" title="${d.name}">
        <div class="cx-pic">${codexPic(d)}</div>
        <div class="cx-bar"><span class="cx-no">${String(d.no).padStart(3, "0")}</span><span class="cx-nm">${d.name}</span></div></div>`;
    }).join("");
    if (!list.length) html = `<p class="sub cx-none">${T("没有找到和“{0}”有关的料理。", q)}</p>`;
    else for (let i = cur.length; i < codexPer; i++) html += `<div class="cx-card cx-empty"></div>`;
    $("codexGrid").innerHTML = html;
    $("codexTotal").innerHTML = T("已解锁 <b>{0}</b> / {1} 道料理", D.dishes.filter(codexGot).length, D.dishes.length);
    $("codexPgN").textContent = pages; $("codexPgIn").value = codexPage + 1; $("codexPgIn").max = pages;
    $("codexPrev").disabled = codexPage === 0; $("codexNext").disabled = codexPage >= pages - 1;
    $("codexDots").innerHTML = pages > 1 && pages <= 24 ? Array.from({ length: pages }, (_, i) => `<button class="cx-dot ${i === codexPage ? "on" : ""}" data-p="${i}"></button>`).join("") : "";
    lastUnlocked = null;
  }
  // 图鉴里的料理图：有图用图，没图用 emoji（尺寸跟着卡片走）
  const codexPic = d => artOK["dishes/" + d.id] ? `<img src="${artSrc("dishes", d.id)}" alt="">` : `<span class="cx-emo">${d.emoji}</span>`;
  const codexGo = p => { codexPage = p; renderCodex(); };
  function openCodex() { $("codex").classList.remove("hidden"); document.body.style.overflow = "hidden"; renderCodex(); }
  function closeCodex() { $("codex").classList.add("hidden"); document.body.style.overflow = ""; }
  $("openCodex").addEventListener("click", openCodex);
  $("codexClose").addEventListener("click", closeCodex);
  $("codexPrev").addEventListener("click", () => codexGo(codexPage - 1));
  $("codexNext").addEventListener("click", () => codexGo(codexPage + 1));
  $("codexPgIn").addEventListener("change", e => codexGo((+e.target.value || 1) - 1));
  $("codexDots").addEventListener("click", e => { const b = e.target.closest("[data-p]"); if (b) codexGo(+b.dataset.p); });
  $("codexGrid").addEventListener("click", openDishCard);
  let cxSwipe = null;
  $("codexGrid").addEventListener("pointerdown", e => { cxSwipe = e.clientX; });
  $("codexGrid").addEventListener("pointerup", e => { if (cxSwipe !== null && Math.abs(e.clientX - cxSwipe) > 60) codexGo(codexPage + (e.clientX < cxSwipe ? 1 : -1)); cxSwipe = null; });
  document.addEventListener("keydown", e => {
    if ($("codex").classList.contains("hidden") || !$("modal").classList.contains("hidden")) return;
    if (e.target.tagName === "INPUT") return;
    if (e.key === "ArrowLeft") codexGo(codexPage - 1);
    if (e.key === "ArrowRight") codexGo(codexPage + 1);
    if (e.key === "Escape") closeCodex();
  });
  window.addEventListener("resize", () => {
    if ($("codex").classList.contains("hidden")) return;
    const first = codexPage * codexPer; codexLayout(); codexPage = Math.floor(first / codexPer); renderCodex();
  });
  // 我的家 → 已解锁料理：按已拥有的食谱书分组，只显示已经研发出来的料理
  function renderUnlocked() {
    // 已拥有的书：分“已解锁的料理 / 未解锁的料理”两栏（试出来的菜归已解锁，不会再出现在未解锁里）；
    // 没买书但已经试出来的菜，也按它所在的书归到已解锁
    const books = D.books.filter(b => DEV() || S.books.includes(b.id) || b.dishes.some(id => S.dishes.includes(id))).sort((a, b) => (a.order || 0) - (b.order || 0));
    let html = books.map(b => {
      const own = DEV() || S.books.includes(b.id);
      const all = b.dishes.map(id => DISH[id]);
      const got = all.filter(d => S.dishes.includes(d.id)), left = all.filter(d => !S.dishes.includes(d.id));
      const gotCards = got.map(d => `<div class="card dish-mini" data-dish="${d.id}" title="${d.name}">${dishArt(d, "m")}
        <div class="name">${d.name}</div><div class="meta">Lv.${masteryLv(d.id)}</div></div>`).join("")
        || `<p class="sub wide">${T("还没有解锁的料理，随便搭配食材去厨房试试吧。")}</p>`;
      const leftCards = !own ? "" : left.length ? `<div class="bag-label wide">${T("🔒 未解锁的料理")} <small>${left.length}</small></div>` + left.map(d => `<div class="card dish-mini locked" data-dish="${d.id}">
        <div class="art-q">?</div><div class="name">？？？</div><div class="meta">${placeOf(d).emoji} ${placeOf(d).name}</div></div>`).join("")
        : `<p class="sub wide">${T("这本书里的料理都解锁了！")}</p>`;
      return `<div class="bag-label wide cat-head">${b.emoji} ${bookName(b.name)} <small>${got.length}/${b.dishes.length}</small>${own ? "" : ` <small>${T("（没有这本食谱书）")}</small>`}</div>`
        + `<div class="bag-label wide">${T("🔓 已解锁的料理")} <small>${got.length}</small></div>` + gotCards + leftCards;
    }).join("");
    if (!books.length) html = `<p class="sub wide">${T("还没有解锁的料理。随便搭配食材去厨房试试，或者去书店买一本食谱书。")}</p>`;
    $("unlockedList").innerHTML = html;
  }
  const debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  $("codexSearch").addEventListener("input", debounce(e => { codexQuery = e.target.value; codexPage = 0; renderCodex(); }));
  $("unlockedList").addEventListener("click", openDishCard);
  function openDishCard(e) {
    const el = e.target.closest("[data-dish]"); if (!el) return;
    const d = DISH[el.dataset.dish], got = S.dishes.includes(d.id), own = hasBook(d.id);
    if (!own && !got) { toast(T("还没试出来哦，去厨房随便搭配食材试试吧。")); return; }
    showModal(`${dishArt(d, "xl")}
      <h2>${d.name}</h2>
      <p class="sub">${placeOf(d).emoji} ${placeOf(d).name} · ${bookName(bookOf(d.id).name)} · ${T("售价 🪙{0}", priceOf(d))}</p>
      <div class="recipe">${recipeText(d)}</div>
      ${got ? `<p>${d.story}</p><p class="sub">${masteryText(d.id)} ${T("· 每升一级售价 +{0}%", Math.round(MS.priceBonusPerLevel * 100))}</p>`
            : `<p class="hint">💡 ${d.hint}</p><p class="sub">${T("还没研发：按配方去厨房做一次吧。")}</p>`}
      <p><button class="primary" data-close>${T("合上")}</button></p>`);
  }
  function renderIngDex() {
    const dev = S.settings.devView;
    const card = i => {
      const unlocked = i.kind === "raw" ? S.seenIngs.includes(i.id) : S.processed.includes(i.id);
      const show = unlocked || dev;
      let body;
      if (i.todo) {
        body = `<div class="todo-badge">${T("🚧 开发中")}</div>
          <div class="meta">${i.kind === "raw" ? T("原本有的（来源、价格待定）") : T("需要自己做的（配方待定）")}</div>
          ${show ? `<div class="story">${i.desc || ""}</div>${i.ref ? `<div class="recipe">${i.ref}</div>` : ""}` : ""}`;
      } else if (i.kind === "raw") {
        body = `<div class="meta">${CITY[i.city].emoji} ${CITY[i.city].name}${show ? ` ${T("· 集市 🪙{0}", i.price)}` : ""}</div>`;
      } else {
        body = show ? `<div class="story">${i.desc}</div><div class="recipe">${recipeText({ ...i, ingredients: i.inputs })}</div>`
              : `<div class="hint">${i.hint}</div>`;
      }
      return `<div class="card ${unlocked ? "" : "locked"} ${i.todo ? "todo" : ""}">
        ${show ? ingArt(i.id, "l") : lockArt("l")}
        <div class="name">${show ? i.name : "？？？"}</div>
        <div class="meta cat-tag">${CAT[i.category].emoji} ${CAT[i.category].name} · ${i.kind === "raw" ? T("原材料") : T("加工品")}</div>
        ${body}
      </div>`;
    };
    const cats = D.categories.filter(c => D.ingredients.some(i => i.category === c.id));
    const count = c => {
      const list = D.ingredients.filter(i => i.category === c.id);
      const got = list.filter(i => i.kind === "raw" ? S.seenIngs.includes(i.id) : S.processed.includes(i.id)).length;
      return `${got}/${list.length}`;
    };
    $("dexCats").innerHTML = `<button data-dexcat="all" class="${dexCat === "all" ? "active" : ""}">${T("全部")}</button>` +
      cats.map(c => `<button data-dexcat="${c.id}" class="${dexCat === c.id ? "active" : ""}">${c.emoji} ${c.name} <small>${count(c)}</small></button>`).join("");
    const shown = dexCat === "all" ? cats : cats.filter(c => c.id === dexCat);
    $("ingDex").innerHTML = shown.map(c => {
      const list = D.ingredients.filter(i => i.category === c.id);
      const raw = list.filter(i => i.kind === "raw"), proc = list.filter(i => i.kind === "processed");
      return `<div class="bag-label wide cat-head">${c.emoji} ${c.name}</div>
        ${raw.length ? `<div class="bag-label wide sub-head">${T("原本有的")}</div>${raw.map(card).join("")}` : ""}
        ${proc.length ? `<div class="bag-label wide sub-head">${T("需要自己做的")}</div>${proc.map(card).join("")}` : ""}`;
    }).join("");
    $("devNote").classList.toggle("hidden", !dev);
  }
  $("dexCats").addEventListener("click", e => {
    const b = e.target.closest("[data-dexcat]"); if (!b) return;
    dexCat = b.dataset.dexcat; renderIngDex();
  });
  function renderStorage() {
    const ds = D.dishes.filter(d => (S.dishStock[d.id] || 0) > 0);
    $("storageDishes").innerHTML = ds.length ? ds.map(d => `<div class="card">${dishArt(d, "m")}
      <div class="name">${d.name}</div><div class="meta">×${S.dishStock[d.id]} ${T("· 售价 🪙{0}", priceOf(d))}</div></div>`).join("")
      : `<p class="sub">${T("还没有做好的菜。")}</p>`;
    const is = D.ingredients.filter(i => (S.inventory[i.id] || 0) > 0);
    $("storageIngs").innerHTML = is.length ? is.map(i => `<div class="card">${ingArt(i.id, "m")}
      <div class="name">${i.name}</div><div class="meta">×${S.inventory[i.id]}</div></div>`).join("")
      : `<p class="sub">${T("仓库里没有食材。")}</p>`;
  }
  const EFFECT_TEXT = { sellPrice: T("卖价"), sellSpeed: T("顾客速度"), farmSpeed: T("农场生长") };
  // 我的家 → 装扮：带加成的家具 + 摆设 + 墙面 / 地板
  function renderFurniture() { $("furnitureList").innerHTML = decorPanel("home"); }
  function renderSettings() {
    document.querySelectorAll("[data-setting]").forEach(b => {
      const on = S.settings[b.dataset.setting];
      b.textContent = on ? T("开") : T("关"); b.classList.toggle("on", on);
    });
  }
  document.querySelectorAll("[data-setting]").forEach(b => b.addEventListener("click", () => {
    S.settings[b.dataset.setting] = !S.settings[b.dataset.setting]; if (b.dataset.setting === "devView") devPostcards(); save(); renderAll();
  }));
  $("toTitleBtn").addEventListener("click", toTitle);
  // 语言切换：存下选择后刷新页面（存档不受影响）
  function renderLangButtons(box) {
    box.innerHTML = I18N.langs.map(l => `<button class="${l.id === I18N.lang ? "picked" : "ghost"}" data-lang="${l.id}" lang="${l.id === "zh" ? "zh-CN" : l.id}">${l.name}</button>`).join("");
    box.addEventListener("click", e => {
      const b = e.target.closest("[data-lang]"); if (!b || b.dataset.lang === I18N.lang) return;
      save(); I18N.setLang(b.dataset.lang);
    });
  }
  renderLangButtons($("langBtns")); renderLangButtons($("titleLang"));
  $("resetBtn").addEventListener("click", e => twoClick(e.target, T("重置"), T("再点一次确认"), () => {
    S = newState(); normalize(); pot = []; save(); renderAll(); renderTitle(); toast(T("存档已重置"));
  }));

  // ---------- 农场（参考《洋果子店》：区域随机收获，升级加新食材、多收获点、多掉落） ----------
  // 农场页分两块：🌾 农场（区域场景 + 等级进度）/ 🔬 食材研究
  let farmView = "farm", labCat = "all";
  const spotsAt = lv => Math.min(FM.maxSpots, 1 + Math.floor((lv - 1) / FM.spotsEvery));
  function renderFarm() {
    $("farmTabs").innerHTML = [["farm", T("🌾 农场")], ["lab", T("🔬 食材研究") + (S.lab.jobs.length ? ` <small>${S.lab.jobs.length}</small>` : "")]]
      .map(([id, n]) => `<button class="${farmView === id ? "active" : ""}" data-farmview="${id}">${n}</button>`).join("");
    $("farm-main").classList.toggle("hidden", farmView !== "farm");
    $("farm-lab").classList.toggle("hidden", farmView !== "lab");
    if (farmView === "lab") return renderLab();
    const now = Date.now(), lv = farmLv(), spots = farmSpots(), maxLv = D.cities.length, n = readySpots(now);
    // 顶部：等级徽章 + 数值 + 等级进度条（每个点 = 一级；旗子 = 多一个收获点）
    const nextSpotLv = spots < FM.maxSpots ? 1 + spots * FM.spotsEvery : null;
    const opened = S.cities.map(c => CITY[c]);
    const track = Array.from({ length: maxLv }, (_, i) => {
      const L = i + 1, on = L <= lv, mile = L > 1 && spotsAt(L) > spotsAt(L - 1);
      return `<div class="ft-dot ${on ? "on" : ""} ${mile ? "mile" : ""} ${L === lv ? "cur" : ""}" title="Lv.${L}${mile ? " · " + T("收获点 {0} 个", spotsAt(L)) : ""}">
        <span>${on ? opened[i].emoji : L}</span>${mile ? `<i>🚩</i>` : ""}</div>`;
    }).join("");
    const growB = bonus("farmSpeed");
    $("farmHero").innerHTML = `<div class="fh-badge"><small>${T("农场")}</small><b>Lv.${lv}</b><small>/ ${maxLv}</small></div>
      <div class="fh-main">
        <div class="fh-chips">
          <span>📍 ${T("每个区域 {0} 个收获点", spots)}</span>
          <span>🧺 ${T("每次掉落 {0}～{1} 份", ...FM.drops)}</span>
          <span>⏱ ${T("冷却 {0}", fmtTime(farmCdMs() / 1000))}</span>
          ${growB ? `<span>🪴 ${T("生长 +{0}", pct(growB))}</span>` : ""}
        </div>
        <div class="ft-track">${track}</div>
        <div class="fh-next">${lv < maxLv ? T("再开通 1 个国家 → Lv.{0}，那里的食材也会长出来。", lv + 1) : T("农场已经满级啦！")}
          ${nextSpotLv ? " " + T("🚩 Lv.{0}：每个区域多一个收获点。", nextSpotLv) : ""}</div>
      </div>
      <button class="primary fh-collect" id="collectAll" ${n ? "" : "disabled"}>${n ? T("一键收获 ×{0}", n) : T("一键收获")}</button>`;
    // 区域：水彩小场景，收获点是一棵棵会长大的作物（外圈是生长进度）
    const cd = farmCdMs();
    $("farmZones").innerHTML = D.farm.zones.map(z => {
      const f = S.farm[z.id];
      const all = z.pool.filter(id => ING[id] && !ING[id].todo), pool = zonePool(z);
      const chips = pool.map(id => {
        const i = ING[id], l = rLv(id);
        return `<span class="fz-ing" title="${i.name}${l > 1 ? " · " + T("研究 Lv.{0}", l) : ""}">${i.emoji}${l > 1 ? `<sup>${l}</sup>` : ""}</span>`;
      }).join("");
      // 还没开通的国家：按国家合并成一个灰色小标签（🔒 🗼×5）
      const locked = {};
      all.filter(id => !S.cities.includes(ING[id].city)).forEach(id => { (locked[ING[id].city] = locked[ING[id].city] || []).push(ING[id].name); });
      const lockChips = Object.entries(locked).map(([c, names]) => `<span class="fz-more" title="${T("开通{0}后长出：{1}", CITY[c].name, names.join("、"))}">${CITY[c].emoji}×${names.length}</span>`).join("");
      const foot = `<div class="fz-pool"><div class="fz-pool-h">${T("会长出的食材 {0}/{1} 种", pool.length, all.length)}</div>${chips}${lockChips ? `<div class="fz-locked">🔒 ${lockChips}</div>` : ""}</div>`;
      if (!f) return `<div class="fz fz-${z.id} locked">
        <div class="fz-head"><span class="fz-emo">${z.emoji}</span><b>${z.name}</b><span class="fz-tag">${T("还没开垦")}</span></div>
        <div class="fz-scene"><div class="fz-fog"><div class="fz-lock">🔒</div>
          <button data-zone="${z.id}" ${G() < z.unlockCost ? "disabled" : ""}>${T("开垦 🪙{0}", fmt(z.unlockCost))}</button></div></div>${foot}</div>`;
      const ready = f.spots.filter(t => t <= now).length;
      const spotBtns = f.spots.map((t, idx) => {
        const ok = t <= now && pool.length, p = ok ? 1 : Math.max(0, Math.min(1, 1 - (t - now) / cd));
        const crop = ok ? ING[pool[(idx * 7 + z.id.length) % pool.length]].emoji : p > 0.5 ? "🌿" : "🌱";
        return `<button class="fz-spot ${ok ? "ready" : ""}" style="--p:${(p * 100).toFixed(1)}%" data-harvest="${z.id}" data-idx="${idx}" ${ok ? "" : "disabled"}>
          <span class="fz-crop">${crop}</span><span class="fz-t">${ok ? T("收获") : pool.length ? fmtTime((t - now) / 1000) : T("没有可收的")}</span></button>`;
      }).join("");
      return `<div class="fz fz-${z.id} ${ready && pool.length ? "ready" : ""}">
        <div class="fz-head"><span class="fz-emo">${z.emoji}</span><b>${z.name}</b><span class="fz-tag">${pool.length ? T("可收 {0}/{1}", ready, f.spots.length) : T("开通对应国家后才会长出东西")}</span></div>
        <div class="fz-scene"><div class="fz-spots">${spotBtns}</div></div>${foot}</div>`;
    }).join("");
  }
  // 收获时在手指 / 鼠标的位置飘出“+🥚×2”
  function floatGain(x, y, text) {
    const el = document.createElement("div");
    el.className = "float-gain"; el.textContent = text;
    el.style.left = x + "px"; el.style.top = y + "px";
    document.body.appendChild(el); setTimeout(() => el.remove(), 1400);
  }
  function buyZone(id) {
    const z = ZONE[id];
    if (!S.farm[z.id] && spend(z.unlockCost)) { S.farm[z.id] = { spots: [] }; toast(T("开垦了{0}！", z.name)); normalize(); save(); renderAll(); }
  }
  $("tab-farm").addEventListener("click", e => {
    const v = e.target.closest("[data-farmview]"); if (v) { farmView = v.dataset.farmview; return renderFarm(); }
    const zb = e.target.closest("[data-zone]"); if (zb && !zb.disabled) return buyZone(zb.dataset.zone);
    if (e.target.closest("#collectAll")) {
      const all = {};
      Object.keys(S.farm).forEach(zid => S.farm[zid].spots.forEach((_, idx) => {
        const got = harvest(zid, idx); if (got) Object.entries(got).forEach(([id, n]) => { all[id] = (all[id] || 0) + n; });
      }));
      if (Object.keys(all).length) { save(); toast(T("收获了：{0}", gotText(all))); floatGain(e.clientX, e.clientY, gotText(all)); renderAll(); }
      return;
    }
    const lc = e.target.closest("[data-labcat]"); if (lc) { labCat = lc.dataset.labcat; return renderLab(); }
    const rb = e.target.closest("[data-research]"); if (rb && !rb.disabled) return startResearch(rb.dataset.research);
    const t = e.target.closest("[data-harvest]"); if (!t || t.disabled) return;
    const got = harvest(t.dataset.harvest, +t.dataset.idx);
    if (got) { save(); floatGain(e.clientX, e.clientY, gotText(got)); renderAll(); }
  });

  // ---------- 食材研究 ----------
  // 研究一级：花金币 + 这种食材若干份 + 一段现实时间（关掉页面也照样计时）。研究台在五金店加买。
  function researchCost(id) { const lv = rLv(id); return lv >= RS.maxLv ? null : { gold: RS.goldCost[lv - 1], n: RS.ingCost[lv - 1], sec: RS.timeSec[lv - 1], to: lv + 1 }; }
  function researchBlock(id) {   // 不能开始研究的原因；能开始返回 ""
    const c = researchCost(id); if (!c) return T("已满级");
    if (jobOf(id)) return T("研究中");
    if (S.lab.jobs.length >= S.lab.benches) return T("研究台都在忙");
    if (G() < c.gold) return T("金币不够");
    if (!DEV() && (S.inventory[id] || 0) < c.n) return T("食材不够");
    return "";
  }
  function startResearch(id) {
    const c = researchCost(id), why = researchBlock(id);
    if (why) { toast(why); return; }
    if (!spend(c.gold)) return;
    if (!DEV()) S.inventory[id] -= c.n;
    S.lab.jobs.push({ id, to: c.to, end: Date.now() + c.sec * 1000 });
    save(); toast(T("🔬 开始研究 {0}{1} → Lv.{2}", ING[id].emoji, ING[id].name, c.to)); renderAll();
  }
  // 每一级带来的效果（给卡片上的说明用）
  function researchEffects(i, lv) {
    const out = [];
    if (lv > 1) out.push(T("品质：用到它的料理售价 +{0}", pct(RS.qualityPerLv * (lv - 1))));
    if (i.kind === "raw") { const x = RS.farmExtra[lv - 1] || 0; if (x && D.farm.zones.some(z => z.pool.includes(i.id))) out.push(T("产量：农场收获时 {0} 几率多掉 1 份", pct(x))); }
    else { const y = RS.procYieldPlus[lv - 1] || 0; if (y) out.push(T("产量：每次多做出 {0} 份", y)); }
    return out;
  }
  function researchNext(i) {
    const lv = rLv(i.id); if (lv >= RS.maxLv) return "";
    const parts = [T("品质 +{0}", pct(RS.qualityPerLv))];
    if (i.kind === "raw") {
      const nx = RS.farmExtra[lv] || 0, cur = RS.farmExtra[lv - 1] || 0;
      if (nx > cur && D.farm.zones.some(z => z.pool.includes(i.id))) parts.push(T("农场多掉 {0}", pct(nx)));
      if (lv + 1 === RS.unlockProcLv) { const k = procCandidates(i.id).length; if (k) parts.push(T("✨ 研究出 {0} 种新加工品", k)); }
    } else {
      const nx = RS.procYieldPlus[lv] || 0, cur = RS.procYieldPlus[lv - 1] || 0;
      if (nx > cur) parts.push(T("每次多做 {0} 份", nx));
    }
    return parts.join(" · ");
  }
  function renderLab() {
    const now = Date.now();
    const benches = Array.from({ length: S.lab.benches }, (_, k) => {
      const j = S.lab.jobs[k];
      if (!j) return `<div class="card bench idle"><div class="bench-ico">🧪</div><div class="name">${T("空闲的研究台")}</div><div class="meta">${T("从下面挑一种食材开始研究吧")}</div></div>`;
      const i = ING[j.id], total = RS.timeSec[j.to - 2] * 1000, p = Math.max(0, Math.min(1, 1 - (j.end - now) / total));
      return `<div class="card bench">${ingArt(j.id, "m")}<div class="name">${i.name}</div><div class="meta">Lv.${j.to - 1} → Lv.${j.to}</div>
        <div class="bar"><i style="width:${p * 100}%"></i></div><div class="meta">${T("还要 {0}", fmtTime((j.end - now) / 1000))}</div></div>`;
    }).join("");
    const more = S.lab.benches - RS.startBenches < RS.benchCosts.length
      ? `<div class="card bench add"><div class="bench-ico">➕</div><div class="name">${T("再添一张研究台")}</div><button class="ghost" data-goshop="hardware">${T("去五金店")}</button></div>` : "";
    $("labBenches").innerHTML = benches + more;
    const list = D.ingredients.filter(canResearch);
    const cats = D.categories.filter(c => list.some(i => i.category === c.id));
    const nLv = list.filter(i => rLv(i.id) > 1).length;
    $("labCats").innerHTML = `<button class="${labCat === "all" ? "active" : ""}" data-labcat="all">${T("全部")} <small>${list.length}</small></button>`
      + `<button class="${labCat === "done" ? "active" : ""}" data-labcat="done">${T("⭐ 研究过的")} <small>${nLv}</small></button>`
      + cats.map(c => `<button class="${labCat === c.id ? "active" : ""}" data-labcat="${c.id}">${c.emoji} ${c.name}</button>`).join("");
    const shown = list.filter(i => labCat === "all" || (labCat === "done" ? rLv(i.id) > 1 : i.category === labCat));
    $("labList").innerHTML = shown.length ? shown.map(i => {
      const lv = rLv(i.id), c = researchCost(i.id), job = jobOf(i.id), why = researchBlock(i.id), eff = researchEffects(i, lv);
      return `<div class="card lab-card ${job ? "busy" : ""} ${lv >= RS.maxLv ? "max" : ""}">${ingArt(i.id, "l")}
        <div class="name">${i.name}</div>
        <div class="stars" title="Lv.${lv}">${starText(lv, RS.maxLv)}</div>
        ${eff.length ? eff.map(t => `<div class="meta eff">${t}</div>`).join("") : `<div class="meta">${T("还没研究过")}</div>`}
        ${c ? `<div class="meta nx">${T("下一级：{0}", researchNext(i))}</div>
          <div class="meta">🪙${fmt(c.gold)} · ${i.emoji}×${c.n} <span class="${DEV() || (S.inventory[i.id] || 0) >= c.n ? "" : "missing"}">(${T("有 {0}", S.inventory[i.id] || 0)})</span> · ⏱${fmtTime(c.sec)}</div>
          <div class="row"><button data-research="${i.id}" ${why ? `disabled title="${why}"` : ""}>${job ? T("研究中…") : T("研究 → Lv.{0}", c.to)}</button></div>`
          : `<div class="meta">${T("✔ 已满级")}</div>`}
      </div>`;
    }).join("") : `<p class="sub wide">${T("还没有能研究的食材。先去食品街买点、或者在农场收获吧。")}</p>`;
  }
  // 研究完成：弹提示；研究出新加工品时弹窗
  function checkLab() {
    if (!S.lab.jobs.length) return;
    const r = processLab(); if (!r.done.length) return;
    save();
    r.done.forEach((j, k) => setTimeout(() => toast(T("🔬 {0}{1} 研究到 Lv.{2} 啦！", ING[j.id].emoji, ING[j.id].name, j.to)), k * 1900));
    if (r.found.length) showModal(`<div class="big">✨</div><h2>${T("研究出了新的加工品！")}</h2>
      <div class="found-list">${r.found.map(p => `<div>${ingArt(p.id, "m")}<b>${p.name}</b><span class="meta">${recipeText({ ...p, ingredients: p.inputs })}</span></div>`).join("")}</div>
      <p class="sub">${T("配方已经记进食材图鉴，还各送了一份放进背包。以后在厨房“已会做的”里可以一键加工。")}</p>
      <button class="primary" data-close>${T("太好了")}</button>`);
    renderAll();
  }

  // ---------- 厨房 ----------
  // 锅里放食材 + 选一个做法 → 加工品或料理（都要自己猜）
  const known = r => r.isProc ? S.processed.includes(r.id) : S.dishes.includes(r.id);
  const methodText = id => `${METHOD[id].emoji}${METHOD[id].name}`;
  function recipeText(r) { return r.ingredients.map(x => `${ING[x].emoji}${ING[x].name}`).join(" + ") + ` · ${methodText(r.method)}`; }
  function available(id) { return (S.inventory[id] || 0) - pot.filter(x => x === id).length; }
  function renderMethods() {
    $("methods").innerHTML = D.methods.map(m => {
      const ok = DEV() || S.methods.includes(m.id);
      return `<button class="method ${method === m.id ? "on" : ""} ${ok ? "" : "locked"}" data-method="${m.id}" ${ok ? "" : `title="${T("去商店街的五金店解锁")}"`}>
        <span>${ok ? m.emoji : "🔒"}</span>${m.name}</button>`;
    }).join("");
  }
  $("methods").addEventListener("click", e => {
    const b = e.target.closest("[data-method]"); if (!b) return;
    if (!DEV() && !S.methods.includes(b.dataset.method)) { toast(T("“{0}”还没解锁，去商店街的五金店看看吧", METHOD[b.dataset.method].name)); return; }
    method = method === b.dataset.method ? null : b.dataset.method; renderMethods();
  });
  function renderKitchen() {
    renderMethods();
    const owned = D.ingredients.filter(i => (S.inventory[i.id] || 0) > 0);
    const bagItem = i => {
      const n = available(i.id);
      return `<div class="ing ${n <= 0 ? "empty" : ""} ${i.kind}" draggable="${n > 0}" data-add="${i.id}">
        <span class="c">×${n}</span>${ingArt(i.id, "m")}<div class="n">${i.name}</div></div>`;
    };
    $("bag").innerHTML = owned.length
      ? D.categories.map(c => {
          const list = owned.filter(i => i.category === c.id);
          return list.length ? `<div class="bag-label">${c.emoji} ${c.name}</div>${list.map(bagItem).join("")}` : "";
        }).join("")
      : `<p class="sub">${T("背包空空的，去地图上的集市进货，或者去农场收取吧。")}</p>`;
    $("potItems").innerHTML = pot.map((id, idx) =>
      `<div class="ing" data-remove="${idx}" title="${T("点击拿出")}">${ingArt(id, "s")}<div class="n">${ING[id].name}</div></div>`).join("");
    $("potMethod").textContent = method ? `${T("做法：")}${methodText(method)}` : T("还没选做法");
    renderQuickCook();
  }
  const canMake = r => { const need = {}; r.ingredients.forEach(x => { need[x] = (need[x] || 0) + 1; }); return Math.min(...Object.entries(need).map(([x, c]) => Math.floor((S.inventory[x] || 0) / c))); };
  function renderQuickCook() {
    const list = RECIPES.filter(known);
    const card = r => {
      const n = canMake(r);
      const out = r.isProc ? T("得到 {0}×{1} · 仓库 {2}", r.emoji, effYield(r), S.inventory[r.id] || 0) : T("库存 {0} 份 · 🪙{1} · Lv.{2}", S.dishStock[r.id] || 0, priceOf(r), masteryLv(r.id));
      return `<div class="card">${r.isProc ? ingArt(r.id, "m") : dishArt(r, "m")}
        <div class="name">${r.name}</div>
        <div class="meta">${r.ingredients.map(x => `<span class="${(S.inventory[x] || 0) ? "" : "missing"}">${ING[x].emoji}${S.inventory[x] || 0}</span>`).join(" ")} · ${methodText(r.method)}</div>
        <div class="meta">${out}</div>
        <div class="row">
          <button data-make="${r.id}" data-n="1" ${n < 1 ? "disabled" : ""}>${T("做 1 次")}</button>
          <button class="ghost" data-make="${r.id}" data-n="${n}" ${n < 2 ? "disabled" : ""}>${T("全做")}${n > 1 ? " ×" + n : ""}</button>
        </div></div>`;
    };
    const procs = list.filter(r => r.isProc), dishes = list.filter(r => !r.isProc);
    $("quickCook").innerHTML = list.length
      ? `${procs.length ? `<div class="bag-label wide">${T("加工品")}</div>${procs.map(card).join("")}` : ""}
         ${dishes.length ? `<div class="bag-label wide">${T("料理")}</div>${dishes.map(card).join("")}` : ""}`
      : `<p class="sub">${T("还没有研发出任何东西。先在锅里试试看吧！")}</p>`;
  }
  // 做 n 次：加工品进背包（每次产 yield 份），料理进成菜库存
  function make(r, n) {
    n = Math.min(n, canMake(r)); if (n < 1) return 0;
    r.ingredients.forEach(x => S.inventory[x] -= n);
    if (r.isProc) addIng(r.id, n * effYield(r));
    else { S.dishStock[r.id] = (S.dishStock[r.id] || 0) + n; gainMastery(r.id, n); if (new Date().getHours() < 5) S.stats.nightCooked += n; }
    if (!S.methodsUsed.includes(r.method)) S.methodsUsed.push(r.method);
    return n;
  }
  $("quickCook").addEventListener("click", e => {
    const id = e.target.dataset.make; if (!id) return;
    const r = RECIPES.find(x => x.id === id), n = make(r, +e.target.dataset.n);
    if (n) {
      save();
      toast(r.isProc ? T("加工好了 {0} {1} ×{2}", r.emoji, r.name, n * effYield(r)) : T("做好了 {0} {1} ×{2}，去店铺上架吧", r.emoji, r.name, n));
      renderAll();
    }
  });
  function addToPot(id) {
    if (available(id) <= 0) return;
    pot.push(id); $("cookMsg").textContent = ""; renderKitchen();
  }
  $("bag").addEventListener("click", e => { const el = e.target.closest("[data-add]"); if (el) addToPot(el.dataset.add); });
  $("bag").addEventListener("dragstart", e => { const el = e.target.closest("[data-add]"); if (el) e.dataTransfer.setData("text/plain", el.dataset.add); });
  const potEl = $("pot");
  potEl.addEventListener("dragover", e => { e.preventDefault(); potEl.classList.add("over"); });
  potEl.addEventListener("dragleave", () => potEl.classList.remove("over"));
  potEl.addEventListener("drop", e => {
    e.preventDefault(); potEl.classList.remove("over");
    const id = e.dataTransfer.getData("text/plain"); if (ING[id]) addToPot(id);
  });
  $("potItems").addEventListener("click", e => {
    const el = e.target.closest("[data-remove]"); if (el) { pot.splice(+el.dataset.remove, 1); renderKitchen(); }
  });
  $("clearPot").addEventListener("click", () => { pot = []; $("cookMsg").textContent = ""; renderKitchen(); });

  const key = arr => [...arr].sort().join("|");
  $("cookBtn").addEventListener("click", () => {
    const msg = $("cookMsg");
    if (!pot.length) { msg.textContent = T("锅里还是空的呢～"); return; }
    if (!method) { msg.textContent = T("先在锅边选一个做法吧"); return; }
    const set = new Set(pot);
    const back = () => { pot = []; renderKitchen(); };
    const sameIngs = RECIPES.filter(r => key(r.ingredients) === key(pot));
    const match = sameIngs.find(r => r.method === method);   // 自由试菜：不需要买书，试出来就能做
    if (!match) {   // 零惩罚：食材原样退回，只给温馨提示
      S.stats.fails++;
      let tip = T("这个组合好像不太对劲……食材已经退回背包，换个搭配试试吧。");
      const close = RECIPES.find(r => r.ingredients.every(x => set.has(x)) || [...set].every(x => r.ingredients.includes(x)));
      if (sameIngs.length) tip = T("食材对了！但“{0}”好像不是正确的做法……（食材已退回）", METHOD[method].name);
      else if (close && [...set].every(x => close.ingredients.includes(x))) tip = T("闻起来有点意思！好像还少了点什么。（食材已退回）");
      else if (close) tip = T("味道有点杂，也许有的食材是多余的？（食材已退回）");
      msg.textContent = tip; return back();
    }
    pot = [];
    make(match, 1);
    if (known(match)) {
      save();
      msg.textContent = match.isProc ? T("加工好了 {0} ×{1}，已放进背包。", match.name, effYield(match)) : T("做好了一份「{0}」，去店铺上架吧！", match.name);
      renderAll(); return;
    }
    msg.textContent = "";
    if (match.isProc) {
      S.processed.push(match.id); save();
      showModal(`${ingArt(match.id, "xl")}
        <h2>${T("新加工品：{0}！", match.name)}</h2>
        <p>${match.desc}</p>
        <p>${T("得到 {0} {1} ×{2}，已放进背包。", match.emoji, match.name, effYield(match))}<br>${T("配方：{0}", recipeText(match))}</p>
        <button class="primary" data-close>${T("收入食材图鉴")}</button>`);
    } else {
      S.dishes.push(match.id); save();
      lastUnlocked = match.id;
      showModal(`${dishArt(match, "xl")}
        <h2>${T("研发成功：{0}！", match.name)}</h2>
        <p>${match.story}</p>
        <p>${T("已做好 1 份，可以拿去店铺卖 <b style=\"color:var(--accent-2)\">🪙{0}</b> / 份。", priceOf(match))}<br>${T("以后在厨房“已会做的”里可以一键出餐。")}</p>
        <button class="primary" data-close>${T("收入图鉴")}</button>`);
    }
    renderAll();
  });

  // ---------- 店铺 ----------
  // ---------- 特别订单 & 明信片 ----------
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const rint = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
  const itemMatch = (it, d) => it.dish ? d.id === it.dish : (!it.method || d.method === it.method) && (!it.city || d.city === it.city);
  // 一道菜现在买得到书、做得出来：所在食谱书需要的国家都已开通（可以还没研发）
  // 顾客点名的菜：这道菜用到的食材所在国家都已开通，并且玩家已经试出来过，或者手里有这本书（知道配方）
  const dishAvail = id => !!bookOf(id) && DISH_CITIES(id).every(c => S.cities.includes(c)) && (S.dishes.includes(id) || hasBook(id));
  const storyStep = p => S.story[p.id] || 0;
  // 旅行中的老顾客：明信片写了 after（他在家乡寄的那张），要先收到那张，他才会从新的国家来下单
  const travelOk = p => !p.after || S.postcards.includes(p.after);
  const homeOf = p => p.after && PCARD[p.after] ? CITY[PCARD[p.after].city] : null;
  const storyLeft = p => (p.orders || []).length > storyStep(p);
  function spawnOrder() {
    // 特别顾客只点家乡菜。还有剧情订单没做完的顾客，按顺序来下一张剧情订单；剧情走完的顾客下随机的家乡菜订单。
    const busy = S.orders.map(o => o.card);
    const localOf = c => D.dishes.filter(d => d.city === c && dishAvail(d.id));
    const cands = D.postcards.filter(p => S.cities.includes(p.city) && !busy.includes(p.id) && travelOk(p)).filter(p =>
      storyLeft(p) ? p.orders[storyStep(p)].items.every(it => dishAvail(it.dish)) : localOf(p.city).length);
    if (!cands.length) return false;
    const card = pick(cands), city = card.city;
    const base = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), card: card.id, city };
    if (storyLeft(card)) {
      const k = storyStep(card);
      S.orders.push({ ...base, step: k, items: card.orders[k].items.map(it => ({ ...it })) });
      return true;
    }
    const local = localOf(city);
    let items;
    if (Math.random() < OD.specificChance) {
      const a = pick(local), b = local.length > 1 && Math.random() < 0.3 ? pick(local.filter(d => d.id !== a.id)) : null;
      items = [a, b].filter(Boolean).map(d => ({ dish: d.id, n: rint(1, 3) }));
    } else {
      const ms = [...new Set(local.map(d => d.method))];
      items = [Math.random() < 0.5 ? { city, n: rint(2, 4) } : { city, method: pick(ms), n: rint(2, 3) }];
    }
    S.orders.push({ ...base, items });
    return true;
  }
  // 能不能交付：先满足点名的菜，再用库存最多的菜去凑条件。返回 [{dish, n}] 或 null
  function orderPlan(o) {
    const left = { ...S.dishStock }, plan = {};
    const items = o.items.slice().sort((a, b) => (b.dish ? 1 : 0) - (a.dish ? 1 : 0));
    for (const it of items) {
      let need = it.n;
      const cand = D.dishes.filter(d => (left[d.id] || 0) > 0 && itemMatch(it, d)).sort((a, b) => left[b.id] - left[a.id]);
      for (const d of cand) {
        const k = Math.min(need, left[d.id]); left[d.id] -= k; plan[d.id] = (plan[d.id] || 0) + k; need -= k;
        if (!need) break;
      }
      if (need) return null;
    }
    return Object.entries(plan).map(([dish, n]) => ({ dish, n }));
  }
  const orderHave = it => D.dishes.reduce((s, d) => s + (itemMatch(it, d) ? S.dishStock[d.id] || 0 : 0), 0);
  function itemText(it) {
    if (it.dish) {
      const d = DISH[it.dish];
      return `${d.emoji} ${d.name} ×${it.n}` + (S.dishes.includes(d.id) ? "" : ` <span class="meta">${T("（还没研发 · 在《{0}》里）", bookOf(d.id).name)}</span>`);
    }
    if (it.method) return T("任意{0}{1}的「{2}」料理 ×{3}", CITY[it.city].emoji, CITY[it.city].name, METHOD[it.method].name, it.n);
    return T("任意{0}{1}料理 ×{2}", CITY[it.city].emoji, CITY[it.city].name, it.n);
  }
  // 明信片模版：横版 3:2，正面是风景图（images/postcards/<id>.png，没有图时用 emoji + 水彩底），
  // 点一下翻到背面：左边是顾客写的话和署名，右边是邮票、邮戳和收件栏。
  const pcDate = id => { const t = S.pcDates && S.pcDates[id]; if (!t) return ""; const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; };
  const pcFront = p => artOK["postcards/" + p.id] ? `<img src="${artSrc("postcards", p.id)}" alt="">` : `<span class="pc-emo">${p.emoji}</span>`;
  function postcardHtml(p, fresh) {
    const c = CITY[p.city];
    return `<div class="pc-wrap">
      <div class="postcard" data-flip title="${T("点一下翻面")}">
        <div class="pc-face pc-front" style="--wash:${washOf(p.id)}">
          ${pcFront(p)}
          <div class="pc-caption">${p.title}<small>${c.emoji} ${c.name}</small></div>
        </div>
        <div class="pc-face pc-back">
          <div class="pc-head">POST CARD <span>${T("明信片")}</span></div>
          <div class="pc-left">
            <div class="pc-text">${p.text}</div>
            <div class="pc-from">—— ${p.from}</div>
            ${homeOf(p) ? `<div class="pc-trip">${T("✈️ 来自{0}{1}的老朋友", homeOf(p).emoji, homeOf(p).name)}</div>` : ""}
          </div>
          <div class="pc-right">
            <div class="pc-stamp"><span>${c.emoji}</span><small>${c.name}</small></div>
            <div class="pc-postmark"><b>${c.name}</b><i>${pcDate(p.id) || "★"}</i></div>
            <div class="pc-lines"><div>${T("致：小店店主")}</div><div></div><div></div></div>
          </div>
        </div>
      </div>
      <div class="row pc-tools"><span class="meta">${T("点一下明信片翻面")}</span><button class="ghost" data-pczoom="${p.id}">🔍 ${T("看大图")}</button></div>
      ${fresh ? `<div class="meta">${T("📮 收到了一张新明信片！可以在“我的家 → 明信片”里再看。")}</div>` : ""}
    </div>`;
  }
  document.addEventListener("click", e => {
    const z = e.target.closest("[data-pczoom]");
    if (z) {
      // 看大图：全屏显示明信片正面，点任意处或按 Esc 关闭
      const p = PCARD[z.dataset.pczoom], c = CITY[p.city];
      const box = document.createElement("div");
      box.className = "pc-lightbox";
      box.innerHTML = `<div class="pc-big" style="--wash:${washOf(p.id)}">${pcFront(p)}</div>
        <div class="pc-big-cap">${p.title} · ${c.emoji} ${c.name}<small>${T("点任意处关闭")}</small></div>`;
      const close = () => { box.remove(); document.removeEventListener("keydown", esc); };
      const esc = ev => { if (ev.key === "Escape") close(); };
      box.addEventListener("click", close); document.addEventListener("keydown", esc);
      document.body.appendChild(box);
      return;
    }
    const c = e.target.closest("[data-flip]"); if (c) c.classList.toggle("flipped");
  });
  function deliverOrder(id) {
    const o = S.orders.find(x => x.id === id); if (!o) return;
    const plan = orderPlan(o); if (!plan) { toast(T("库存不够，先去厨房做菜吧")); return; }
    let gold = 0;
    plan.forEach(({ dish, n }) => { S.dishStock[dish] -= n; gold += priceOf(DISH[dish]) * n; });
    gold = Math.round(gold * OD.goldMult);
    S.gold += gold; S.stats.earned += gold; S.stats.delivered++; S.orders = S.orders.filter(x => x !== o);
    const p = PCARD[o.card];
    // 剧情订单：推进一步；最后一步送明信片。随机订单只给金币。
    let fresh = false, more = false;
    if (o.step !== undefined) {
      S.story[p.id] = Math.max(storyStep(p), o.step + 1);
      if (S.story[p.id] >= p.orders.length) { fresh = !S.postcards.includes(p.id); if (fresh) { S.postcards.push(p.id); S.pcDates[p.id] = Date.now(); } }
      else more = true;
    }
    save(); renderAll();
    showModal(`<h3>${T("{0} 的回礼", p.from)}</h3><p>${T("得到 🪙{0}", fmt(gold))}</p>${fresh ? postcardHtml(p, true) : more ? `<p class="meta">${T("{0} 还会再来找你的。", p.from)}</p>` : ""}
      <div class="row"><button class="primary" data-close>${T("好")}</button></div>`);
  }
  function renderOrders() {
    const box = $("orders"); if (!box) return;
    if (!S.orders.length) { box.innerHTML = `<p class="sub">${T("暂时没有特别订单。玩着玩着，已开通国家的顾客会寄来订单。")}</p>`; return; }
    box.innerHTML = S.orders.map(o => {
      const p = PCARD[o.card], ok = !!orderPlan(o), story = o.step !== undefined;
      const last = story && o.step === p.orders.length - 1, say = story ? p.orders[o.step].say : "";
      return `<div class="card order ${ok ? "ready" : ""}">
        <div class="name">${p.emoji} ${T("{0} 的特别订单", p.from)}</div>
        <div class="meta">${CITY[o.city].emoji} ${CITY[o.city].name}${homeOf(p) ? ` · ${T("✈️ 从{0}{1}来旅行", homeOf(p).emoji, homeOf(p).name)}` : ""}${story && p.orders.length > 1 ? ` · ${T("剧情订单 {0}/{1}", o.step + 1, p.orders.length)}` : ""}</div>
        ${say ? `<div class="order-say">${T("「{0}」", say)}</div>` : ""}
        ${o.items.map(it => `<div class="order-item">${itemText(it)} <span class="meta">${T("（现有 {0}）", orderHave(it))}</span></div>`).join("")}
        <div class="meta">${T("回礼：售价 ×{0} 的金币", OD.goldMult)}${last && !S.postcards.includes(p.id) ? T(" + 📮明信片") : ""}</div>
        <div class="row"><button data-deliver="${o.id}" ${ok ? "" : "disabled"}>${T("交付")}</button><button class="ghost" data-decline="${o.id}">${T("婉拒")}</button></div>
      </div>`;
    }).join("");
  }
  function renderOrderBadge() {
    const b = document.querySelector('[data-tab="shop"]'); if (!b) return;
    let el = b.querySelector(".nav-badge");
    if (!S.orders.length) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("span"); el.className = "nav-badge"; b.appendChild(el); }
    el.textContent = S.orders.length;
  }
  function checkOrders(now = Date.now()) {
    if (!S.orderNext) S.orderNext = now + OD.firstAfterSec * 1000;
    if (now < S.orderNext) return;
    S.orderNext = now + rint(OD.spawnMinSec, OD.spawnMaxSec) * 1000;
    if (S.orders.length < OD.max && spawnOrder()) {
      save(); toast(T("📮 有一张新的特别订单，去店铺看看吧！")); renderOrderBadge();
      if (currentTab === "shop") renderOrders();
    }
  }
  $("orders").addEventListener("click", e => {
    const d = e.target.closest("[data-deliver]"); if (d && !d.disabled) return deliverOrder(d.dataset.deliver);
    const x = e.target.closest("[data-decline]");
    if (x) { S.orders = S.orders.filter(o => o.id !== x.dataset.decline); save(); renderOrders(); renderOrderBadge(); }
  });
  function renderPostcards() {
    const got = p => DEV() || S.postcards.includes(p.id);
    $("pcTotal").innerHTML = T("已收集 <b>{0}</b> / {1} 张明信片", D.postcards.filter(got).length, D.postcards.length);
    $("pcList").innerHTML = D.cities.map(c => {
      const ps = D.postcards.filter(p => p.city === c.id); if (!ps.length) return "";
      return `<h3>${c.emoji} ${c.name}</h3><div class="cards small pcs">${ps.map(p => got(p)
        ? `<div class="card pc-mini" data-pc="${p.id}"><div class="pc-mini-pic" style="--wash:${washOf(p.id)}">${pcFront(p)}</div><div class="name">${p.title}</div><div class="meta">${p.from}</div></div>`
        : `<div class="card pc-mini locked"><div class="pc-mini-pic">?</div><div class="meta">${T("还没收到")}</div></div>`).join("")}</div>`;
    }).join("");
  }
  $("pcList").addEventListener("click", e => {
    const c = e.target.closest("[data-pc]"); if (!c) return;
    showModal(postcardHtml(PCARD[c.dataset.pc]) + `<div class="row"><button class="primary" data-close>${T("好")}</button></div>`);
  });

  // 店铺页：🏪 主店 / 各家特色小店 / ＋ 开新店
  let spView = "main";
  function shelfCards(g) {
    const now = Date.now(), { shelves, iv, mult, sp } = g, spAttr = sp ? ` data-sp="${sp}"` : "";
    const stocked = D.dishes.filter(d => (S.dishStock[d.id] || 0) > 0 && (!sp || SP_DISHES[sp].has(d.id)));
    return shelves.map((sh, idx) => {
      if (!sh.dish) {
        return `<div class="card shelf empty-shelf">${emoArt(sp ? SPSHOP[sp].emoji : "🧺", "l", "shelf" + idx)}
          <div class="name">${T("空货架 {0}", idx + 1)}</div>
          <div class="row col">${stocked.length ? stocked.map(d =>
            `<button data-stock="${d.id}" data-idx="${idx}"${spAttr}>${T("摆上 {0}{1}（{2}）", d.emoji, d.name, S.dishStock[d.id])}</button>`).join("")
            : `<span class="meta">${sp ? T("没有这家店能卖的成菜。去厨房做几道{0}的料理吧", SPSHOP[sp].name) : T("没有成菜可以上架，先去厨房做菜吧")}</span>`}</div></div>`;
      }
      const d = DISH[sh.dish], stock = S.dishStock[d.id] || 0;
      const prog = sh.count > 0 ? Math.min(1, (now - sh.last) / iv) : 0;
      return `<div class="card shelf ${sh.count ? "" : "sold-out"}">${dishArt(d, "l")}
        <div class="name">${d.name}</div>
        <div class="meta">${sh.count ? T("在售 {0}/{1} 份 · 🪙{2}/份", sh.count, SH.shelfCapacity, shelfPrice(d, mult)) : T("已售罄！")}</div>
        <div class="bar"><i style="width:${prog * 100}%"></i></div>
        <div class="meta">${sh.count ? T("下一位顾客 {0}", fmtTime((iv - (now - sh.last)) / 1000)) : T("库存还有 {0} 份", stock)}</div>
        <div class="row">
          <button data-restock="${idx}"${spAttr} ${!stock || sh.count >= SH.shelfCapacity ? "disabled" : ""}>${T("补货")}</button>
          <button class="ghost" data-unstock="${idx}"${spAttr}>${T("撤下")}</button>
        </div></div>`;
    }).join("");
  }
  function renderShopTabs() {
    if (spView !== "main" && spView !== "new" && !S.sp[spView]) spView = "main";
    const tabs = [["main", T("🏪 主店")], ...Object.keys(S.sp).map(id => [id, `${SPSHOP[id].emoji} ${SPSHOP[id].name}`]), ["new", T("＋ 开特色小店")]];
    $("shopTabs").innerHTML = tabs.map(([id, n]) => `<button class="${spView === id ? "active" : ""}" data-spview="${id}">${n}</button>`).join("");
    ["main", "special", "new"].forEach(v => $("shop-" + v).classList.toggle("hidden", (spView === "main" || spView === "new" ? spView : "special") !== v));
  }
  function renderShop() {
    renderShopTabs();
    if (spView === "new") return renderSpNew();
    if (spView !== "main") return renderSpecial(spView);
    renderOrders();
    const iv = sellIntervalMs();
    const bp = bonus("sellPrice"), bs = bonus("sellSpeed");
    $("shopBonus").innerHTML = T("每个货架约 {0} 秒卖出一份", (iv / 1000).toFixed(1)) + (bp ? " " + T("· 卖价 +{0}", pct(bp)) : "") + (bs ? " " + T("· 顾客速度 +{0}", pct(bs)) : "") + " " + T("· 累计卖出 {0} 份", S.sold);
    $("shelves").innerHTML = shelfCards(shelfGroups()[0]);
    $("shelfExpand").innerHTML = S.shelfCount - SH.startShelves < SH.expandCosts.length
      ? `<button class="ghost" data-goshop="hardware">${T("🔨 想要更多货架？去商店街的五金店扩建")}</button>`
      : `<span class="sub">${T("货架已经扩建到最大啦")}</span>`;
  }
  // 一家特色小店：店面场景（可布置）+ 人气 + 货架（只能摆主题料理）+ 装修面板
  function renderSpecial(id) {
    const shop = SPSHOP[id], s = S.sp[id], key = "sp:" + id, g = shelfGroups().find(x => x.sp === id);
    const charm = charmOf(id), stars = spStars(id), nextStar = SP.stars[stars];
    const dishes = SP_DISHES[id], got = [...dishes].filter(x => S.dishes.includes(x)).length;
    $("spHead").innerHTML = `<div class="sp-title">${shop.emoji} ${shop.name} <span class="stars" title="${T("人气 {0}", charm)}">${starText(stars)}</span></div>
      <div class="sub">${shop.desc}</div>
      <div class="fh-chips">
        <span>💖 ${T("人气 {0}", charm)}${nextStar !== undefined ? ` <small>${T("（再 {0} 点升一颗星）", nextStar - charm)}</small>` : ""}</span>
        <span>🏃 ${T("顾客速度 +{0}", pct(spSpeed(id)))}</span>
        <span>💰 ${T("主题料理卖价 +{0}", pct(SP.priceBonus))}</span>
        <span>⏱ ${T("每个货架约 {0} 秒卖出一份", (g.iv / 1000).toFixed(1))}</span>
        <span>📖 ${T("主题料理 {0}/{1} 道已研发", got, dishes.size)}</span>
      </div>`;
    const sc = $("spScene");
    sc.className = "room scene shopfront" + (editScene === key ? " editing" : ""); sc.dataset.scene = key;
    sc.innerHTML = sceneHtml(key);
    $("spShelves").innerHTML = shelfCards(g);
    const k = s.shelfCount - shop.shelves;
    $("spExpand").innerHTML = k < shop.shelfCosts.length
      ? `<button class="ghost" data-spshelf="${id}" ${G() < shop.shelfCosts[k] ? "disabled" : ""}>${T("🧺 加一个货架 🪙{0}", fmt(shop.shelfCosts[k]))}</button>`
      : `<span class="sub">${T("货架已经扩建到最大啦")}</span>`;
    $("spDecorWrap").classList.toggle("hidden", editScene !== key);
    if (editScene === key) $("spDecor").innerHTML = decorPanel(key);
  }
  function renderSpNew() {
    $("spNew").innerHTML = SP.shops.map(shop => {
      const own = !!S.sp[shop.id], open = DEV() || S.cities.includes(shop.country), c = CITY[shop.country];
      const dishes = SP_DISHES[shop.id], got = [...dishes].filter(x => S.dishes.includes(x)).length;
      return `<div class="card taped sp-card ${open || own ? "" : "locked"}" style="--c:${shop.color}">
        <div class="sp-mini" style="--c:${shop.color}"><span>${shop.emoji}</span></div>
        <div class="name">${shop.name}</div>
        <div class="meta">${shop.desc}</div>
        <div class="meta">${T("主题料理 {0}/{1} 道已研发", got, dishes.size)} · ${T("卖价 +{0}", pct(SP.priceBonus))}</div>
        <div class="row">${own ? `<button class="ghost" data-spview="${shop.id}">${T("进店看看")}</button>`
          : open ? `<button data-spbuy="${shop.id}" ${G() < shop.price ? "disabled" : ""}>${T("开张 🪙{0}", fmt(shop.price))}</button>`
          : `<span class="meta">🔒 ${T("先开通 {0}{1}", c.emoji, c.name)}</span>`}</div></div>`;
    }).join("");
  }
  function openSpShop(id) {
    const shop = SPSHOP[id]; if (!shop || S.sp[id] || !(DEV() || S.cities.includes(shop.country))) return;
    if (!spend(shop.price)) return;
    S.sp[id] = { shelfCount: shop.shelves, shelves: [], wall: shop.wall, floor: shop.floor, items: [] };
    [shop.wall, shop.floor].forEach(l => { if (!S.looks.includes(l)) S.looks.push(l); });   // 开张送这家店的墙面和地板
    normalize(); save(); spView = id;
    if (currentTab !== "shop") switchTab("shop"); else renderAll();
    showModal(`<div class="big">${shop.emoji}</div><h2>${T("{0} 开张啦！", shop.name)}</h2>
      <p>${shop.desc}<br>${T("这家店的货架只摆主题料理，卖价 +{0}。点店面右上角的“布置”摆点东西，人气越高顾客来得越快。", pct(SP.priceBonus))}</p>
      <button class="primary" data-close>${T("开门营业")}</button>`);
  }
  document.addEventListener("click", e => {
    const v = e.target.closest("[data-spview]");
    if (v) { spView = v.dataset.spview; editScene = null; sceneSel = null; if (currentTab !== "shop") switchTab("shop"); else renderShop(); return; }
    const b = e.target.closest("[data-spbuy]"); if (b && !b.disabled) return openSpShop(b.dataset.spbuy);
    const x = e.target.closest("[data-spshelf]");
    if (x && !x.disabled) {
      const id = x.dataset.spshelf, s = S.sp[id], cost = SPSHOP[id].shelfCosts[s.shelfCount - SPSHOP[id].shelves];
      if (cost !== undefined && spend(cost)) { s.shelfCount++; normalize(); save(); toast(T("{0}多了一个货架！", SPSHOP[id].name)); renderAll(); }
    }
  });
  function stockShelf(sh, dishId) {
    const room = SH.shelfCapacity - (sh.dish === dishId ? sh.count : 0), n = Math.min(room, S.dishStock[dishId] || 0);
    if (n <= 0) return 0;
    if (sh.count === 0 || sh.dish !== dishId) { sh.last = Date.now(); sh.count = 0; }
    sh.dish = dishId; sh.count += n; S.dishStock[dishId] -= n;
    return n;
  }
  $("tab-shop").addEventListener("click", e => {
    const t = e.target.closest("button"); if (!t) return;
    const shelves = t.dataset.sp ? S.sp[t.dataset.sp].shelves : S.shelves;
    if (t.dataset.stock) {
      const n = stockShelf(shelves[+t.dataset.idx], t.dataset.stock);
      if (n) { save(); toast(T("上架了 {0} ×{1}", DISH[t.dataset.stock].name, n)); renderAll(); }
    }
    if (t.dataset.restock !== undefined) {
      const sh = shelves[+t.dataset.restock], n = stockShelf(sh, sh.dish);
      if (n) { save(); toast(T("补货 ×{0}", n)); renderAll(); }
    }
    if (t.dataset.unstock !== undefined) {
      const sh = shelves[+t.dataset.unstock];
      S.dishStock[sh.dish] = (S.dishStock[sh.dish] || 0) + sh.count;
      sh.dish = null; sh.count = 0; save(); renderAll();
    }
  });

  // ---------- 地图 ----------
  // ---------- 世界地图：缩放 + 拖动 ----------
  const MAP_FULL = { x: 6, y: 0, w: 356, h: 132 };
  let mapView = { ...MAP_FULL };
  const MIN_W = 40;
  function clampView(v) {
    v.w = Math.max(MIN_W, Math.min(MAP_FULL.w, v.w)); v.h = v.w * MAP_FULL.h / MAP_FULL.w;
    v.x = Math.max(MAP_FULL.x, Math.min(MAP_FULL.x + MAP_FULL.w - v.w, v.x));
    v.y = Math.max(MAP_FULL.y, Math.min(MAP_FULL.y + MAP_FULL.h - v.h, v.y));
    return v;
  }
  // 流畅度：水彩滤镜（feTurbulence）每次视角变化都要整张重算，很卡。
  // 拖动 / 缩放时先关掉滤镜（.moving），每帧最多更新一次视角，停下 180ms 后再打开滤镜。
  let viewRaf = 0, movingTimer = 0;
  function applyView() {
    const box = $("worldMap");
    box.classList.add("moving");
    clearTimeout(movingTimer);
    movingTimer = setTimeout(() => box.classList.remove("moving"), 180);
    if (!viewRaf) viewRaf = requestAnimationFrame(() => { viewRaf = 0; drawView(); });
  }
  function drawView() {
    const svg = $("worldMap").querySelector("svg"); if (!svg) return;
    svg.setAttribute("viewBox", `${mapView.x} ${mapView.y} ${mapView.w} ${mapView.h}`);
    const k = Math.max(0.35, mapView.w / MAP_FULL.w);   // 放大时图钉和城市名保持差不多大小
    svg.querySelectorAll(".pin").forEach(g => g.setAttribute("transform", `translate(${g.dataset.x},${g.dataset.y}) scale(${k})`));
    svg.querySelectorAll(".route").forEach(r => r.style.strokeWidth = 0.9 * k);
    $("mapZoomLabel").textContent = Math.round(MAP_FULL.w / mapView.w * 100) + "%";
    $("mapPopup").classList.add("hidden");
  }
  // 以地图上某点（0–1 的相对位置）为中心缩放
  function zoomAt(factor, fx = 0.5, fy = 0.5) {
    const nw = Math.max(MIN_W, Math.min(MAP_FULL.w, mapView.w / factor));
    const px = mapView.x + mapView.w * fx, py = mapView.y + mapView.h * fy;
    const nh = nw * MAP_FULL.h / MAP_FULL.w;
    mapView = clampView({ x: px - nw * fx, y: py - nh * fy, w: nw, h: nh });
    applyView();
  }
  (function setupMapControls() {
    const box = $("worldMap");
    const rel = (cx, cy) => { const r = box.getBoundingClientRect(); return [(cx - r.left) / r.width, (cy - r.top) / r.height]; };
    box.addEventListener("wheel", e => {
      e.preventDefault();
      const [fx, fy] = rel(e.clientX, e.clientY);
      zoomAt(e.deltaY < 0 ? 1.25 : 0.8, fx, fy);
    }, { passive: false });
    let drag = null, moved = false;
    const pointers = new Map();
    let pinch = null;
    box.addEventListener("pointerdown", e => {
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), w: mapView.w };
        drag = null; return;
      }
      drag = { x: e.clientX, y: e.clientY, vx: mapView.x, vy: mapView.y }; moved = false;
    });
    window.addEventListener("pointermove", e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const [fx, fy] = rel((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        zoomAt((mapView.w / pinch.w) * (d / pinch.d), fx, fy); moved = true; return;
      }
      if (!drag) return;
      const r = box.getBoundingClientRect();
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { moved = true; box.classList.add("dragging"); }
      mapView = clampView({ ...mapView, x: drag.vx - dx / r.width * mapView.w, y: drag.vy - dy / r.height * mapView.h });
      // 拖动时只用 CSS 平移整张图（显卡做，几乎不耗时），松手后再真正改 viewBox
      const svg = box.querySelector("svg");
      if (svg) {
        box.classList.add("moving"); clearTimeout(movingTimer);
        svg.style.transform = `translate(${(drag.vx - mapView.x) / mapView.w * r.width}px, ${(drag.vy - mapView.y) / mapView.h * r.height}px)`;
      }
    });
    const end = e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null;
      if (!pointers.size) {
        const svg = box.querySelector("svg");
        if (drag && svg && svg.style.transform) { svg.style.transform = ""; applyView(); }
        drag = null; box.classList.remove("dragging");
      }
    };
    window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
    // 拖动后松手不算点击
    box.addEventListener("click", e => { if (moved) { e.stopPropagation(); moved = false; } }, true);
    $("mapZoomIn").addEventListener("click", () => zoomAt(1.5));
    $("mapZoomOut").addEventListener("click", () => zoomAt(1 / 1.5));
    $("mapZoomReset").addEventListener("click", () => { mapView = { ...MAP_FULL }; applyView(); });
  })();
  let worldKey = "";
  function renderWorld() {
    const key = S.cities.join(",") + "|" + I18N.lang;
    if (key === worldKey && $("worldMap").querySelector("svg")) return;   // 已开通的国家没变就不重画整张地图
    worldKey = key;
    $("worldMap").innerHTML = WorldMap.render(
      D.cities.map(c => ({ ...c, open: S.cities.includes(c.id) })), D.config.startCity);
    drawView();
  }
  function cityProgress(id) {
    const total = D.dishes.filter(d => d.city === id).length;
    const done = D.dishes.filter(d => d.city === id && S.dishes.includes(d.id)).length;
    return T("图鉴 {0}/{1}", done, total);
  }
  function openPopup(id, evt) {
    const c = CITY[id], open = S.cities.includes(id);
    const pop = $("mapPopup"), wrap = pop.parentElement.getBoundingClientRect();
    const pin = evt.target.closest(".pin").getBoundingClientRect();
    pop.style.left = (pin.left + pin.width / 2 - wrap.left) + "px";
    pop.style.top = (pin.top - wrap.top + 8) + "px";
    pop.innerHTML = `<button class="x" data-closepop>×</button>
      <div class="name">${open ? c.emoji : "🔒"} ${c.name}</div>
      <div class="meta">${c.desc}<br>${open ? cityProgress(id) : T("开通需要 🪙 {0}", fmt(c.unlockCost))}</div>
      ${open ? `<button data-go="${id}">${T("逛商店街")}</button>`
             : `<button data-unlock="${id}" ${G() < c.unlockCost ? "disabled" : ""}>${T("开通航线")}</button>`}`;
    pop.classList.remove("hidden");
  }
  $("worldMap").addEventListener("click", e => {
    const pin = e.target.closest(".pin");
    if (pin) openPopup(pin.dataset.city, e); else $("mapPopup").classList.add("hidden");
  });
  $("mapPopup").addEventListener("click", e => {
    if (e.target.hasAttribute("data-closepop")) { $("mapPopup").classList.add("hidden"); return; }
    handleCityAction(e);
  });
  function renderMap() {
    $("cityList").innerHTML = D.cities.map(c => {
      const open = S.cities.includes(c.id);
      return `<div class="card taped ${open ? "" : "locked"}">
        ${open ? emoArt(c.emoji, "xl", c.id) : lockArt("xl")}
        <div class="name">${c.name}</div>
        <div class="meta">${c.desc}</div>
        <div class="meta">${open ? cityProgress(c.id) : T("开通需要 🪙 {0}", fmt(c.unlockCost))}</div>
        <div class="row">${open ? `<button data-go="${c.id}">${T("逛商店街")}</button>`
          : `<button data-unlock="${c.id}" ${G() < c.unlockCost ? "disabled" : ""}>${T("开通航线")}</button>`}</div>
      </div>`;
    }).join("");
  }
  $("cityList").addEventListener("click", handleCityAction);
  function handleCityAction(e) {
    const go = e.target.dataset.go, un = e.target.dataset.unlock;
    if (go) { streetTab = "food"; switchTab("market"); }
    if (un && spend(CITY[un].unlockCost)) {
      S.cities.push(un); normalize(); checkDiscoveries(); save();
      const farmNew = D.farm.zones.flatMap(z => z.pool).filter(id => ING[id] && !ING[id].todo && ING[id].city === un).map(id => ING[id].emoji + ING[id].name).join("、");
      showModal(`<div class="big">✈️</div><h2>${T("{0}航线已开通！", CITY[un].name)}</h2>
        <p>${CITY[un].desc}<br>${T("去当地集市看看有什么新食材吧。")}${farmNew ? `<br>${T("农场升到 Lv.{0}，也会长出 {1} 啦。", farmLv(), farmNew)}` : ""}</p>
        <button class="primary" data-close>${T("出发")}</button>`);
      streetTab = "food"; switchTab("market");
    }
  }

  // ---------- 商店街：食品街 / 书店 / 五金店 ----------
  const priceOfIng = i => i.price || D.config.todoPrice;
  // 食品街：正常模式卖“已开通城市的、已启用的原材料”；开发者模式什么都卖
  const buyableIngs = () => DEV() ? D.ingredients : RAW.filter(i => S.cities.includes(i.city));
  function renderStreet() {
    document.querySelectorAll("#streetTabs button").forEach(b => b.classList.toggle("active", b.dataset.street === streetTab));
    document.querySelectorAll(".street-sub").forEach(el => el.classList.toggle("hidden", el.id !== "street-" + streetTab));
    if (streetTab === "food") renderFoodStreet();
    if (streetTab === "books") renderBookstore();
    if (streetTab === "hardware") renderHardware();
    if (streetTab === "furniture") renderFurnitureShop();
  }
  function renderFoodStreet() {
    const list = buyableIngs();
    $("foodStreet").innerHTML = D.categories.map(c => {
      const items = list.filter(i => i.category === c.id);
      if (!items.length) return "";
      return `<div class="bag-label wide cat-head">${c.emoji} ${c.name}</div>` + items.map(i => {
        const pr = priceOfIng(i);
        return `<div class="card ${i.todo ? "todo" : ""}">${ingArt(i.id, "l")}
          <div class="name">${i.name}</div>
          <div class="meta">${i.city ? `${CITY[i.city].emoji} ${CITY[i.city].name} · ` : ""}🪙 ${pr} ${T("/ 份")}${i.todo ? T("（临时价）") : ""}</div>
          <div class="meta">${T("仓库")} ${S.inventory[i.id] || 0}</div>
          <div class="row">
            <button data-buy="${i.id}" data-n="1" ${G() < pr ? "disabled" : ""}>${T("买 1")}</button>
            <button class="ghost" data-buy="${i.id}" data-n="10" ${G() < pr * 10 ? "disabled" : ""}>${T("买 10")}</button>
          </div></div>`;
      }).join("");
    }).join("") || `<p class="sub">${T("还没有可买的食材。")}</p>`;
  }
  function renderBookstore() {
    // 书店只卖书：小卡片一行放好几本，不显示书里有哪些菜（买了以后去“我的家 → 已解锁料理”看）
    // 书架窗口：一次最多摆 SHELF_MAX 本“买得到”的书，买下一本才补上新的；已买的书去“我的家 → 已解锁料理”看
    // （开发者模式：没买的书全部摆出来）
    const shown = DEV() ? D.books.filter(b => !S.books.includes(b.id)).sort((a, b) => (a.order || 0) - (b.order || 0)) : shelfBooks();
    const head = `<p class="sub wide">${T("已拥有 {0} / {1} 本食谱书。书店一次最多摆 {2} 本，买下一本才会补上新的。", S.books.length, D.books.length, SHELF_MAX)}</p>`;
    $("bookstore").innerHTML = head + (shown.length ? shown.map(b => {
      const c = b.country && CITY[b.country];
      return `<div class="card book-mini">${emoArt(b.emoji, "m", "book-" + b.id)}
        <div class="name">${bookName(b.name)}</div>
        <div class="meta">${b.desc}</div>
        <div class="meta">${c ? c.emoji + " " + c.name + " · " : ""}${T("共 {0} 道菜", b.dishes.length)}</div>
        <div class="row"><button data-book="${b.id}" ${G() < b.price ? "disabled" : ""}>${T("购买 🪙{0}", fmt(b.price))}</button></div></div>`;
    }).join("") : `<p class="sub wide">${T("书店暂时没有新书了。开通新的国家，或者买下手里这些书，新的书就会陆续上架。")}</p>`);
  }
  // 🪑 家具店：每个国家一个家具包。开通国家后能买，买下后包里的家具出现在“我的家 → 装扮”里
  function renderFurnitureShop() {
    const byC = {};
    Object.values(DITEM).forEach(d => { (byC[d.country] = byC[d.country] || []).push(d); });
    $("furnitureShop").innerHTML = D.cities.filter(c => PACK[c.id] && byC[c.id]).map(c => {
      const list = byC[c.id], pk = PACK[c.id], own = S.packs.includes(c.id), open = DEV() || S.cities.includes(c.id);
      const have = list.filter(d => ownedN(d.id) > 0).length;
      return `<div class="card taped pack-card ${own ? "owned" : ""} ${open || own ? "" : "locked"}">
        <div class="pack-head"><span class="pack-flag">${c.emoji}</span><div><div class="name">${T("{0}家具包", c.name)}</div>
          <div class="meta">${T("{0} 件", list.length)}${own ? " · " + T("已有 {0} 件", have) : ""}</div></div></div>
        <div class="pack-items">${list.map(d => `<span title="${d.name}">${decorArt(d, "s")}</span>`).join("")}</div>
        <div class="row">${own ? `<span class="meta">${T("✔ 已购入")}</span><button class="ghost" data-godecor="1">${T("去装扮")}</button>`
          : open ? `<button data-packbuy="${c.id}" ${G() < pk.price ? "disabled" : ""}>${pk.price ? T("买下家具包 🪙{0}", fmt(pk.price)) : T("免费领取")}</button>`
          : `<span class="meta">🔒 ${T("先开通 {0}{1}", c.emoji, c.name)}</span>`}</div></div>`;
    }).join("");
  }
  function renderHardware() {
    const methods = D.methods.filter(m => m.unlockCost).map(m => {
      const own = S.methods.includes(m.id);
      return `<div class="card">${emoArt(m.emoji, "l", "m-" + m.id)}
        <div class="name">${m.name}</div><div class="meta">${T("新的食材制作方式")}</div>
        <div class="row">${own ? `<span class="meta">${T("✔ 已解锁")}</span>`
          : `<button data-method-buy="${m.id}" ${G() < m.unlockCost ? "disabled" : ""}>🪙 ${fmt(m.unlockCost)}</button>`}</div></div>`;
    }).join("");
    const zoneCards = D.farm.zones.filter(z => z.unlockCost).map(z => {
      const f = S.farm[z.id];
      return `<div class="card">${emoArt(z.emoji, "l", "hw-" + z.id)}
        <div class="name">${T("开垦{0}", z.name)}</div>
        <div class="meta">${T("新的农场区域")}</div>
        <div class="row">${f ? `<span class="meta">${T("✔ 已开垦")}</span>`
          : `<button data-zone="${z.id}" ${G() < z.unlockCost ? "disabled" : ""}>🪙 ${fmt(z.unlockCost)}</button>`}</div></div>`;
    }).join("");
    const extraShelf = S.shelfCount - SH.startShelves;
    const shelf = `<div class="card">${emoArt("🧺", "l", "hw-shelf")}
      <div class="name">${T("新货架")}</div><div class="meta">${T("现有 {0} 个", S.shelfCount)}</div>
      <div class="row">${extraShelf < SH.expandCosts.length
        ? `<button data-shelf-buy="1" ${G() < SH.expandCosts[extraShelf] ? "disabled" : ""}>🪙 ${fmt(SH.expandCosts[extraShelf])}</button>`
        : `<span class="meta">${T("已到上限")}</span>`}</div></div>`;
    const extraBench = S.lab.benches - RS.startBenches;
    const bench = `<div class="card">${emoArt("🧪", "l", "hw-bench")}
      <div class="name">${T("研究台")}</div><div class="meta">${T("现有 {0} 张 · 可以同时研究几种食材", S.lab.benches)}</div>
      <div class="row">${extraBench < RS.benchCosts.length
        ? `<button data-bench-buy="1" ${G() < RS.benchCosts[extraBench] ? "disabled" : ""}>🪙 ${fmt(RS.benchCosts[extraBench])}</button>`
        : `<span class="meta">${T("已到上限")}</span>`}</div></div>`;
    const spCard = `<div class="card">${emoArt("🏬", "l", "hw-sp")}
      <div class="name">${T("特色小店")}</div><div class="meta">${T("已开张 {0} / {1} 家", Object.keys(S.sp).length, SP.shops.length)}</div>
      <div class="row"><button class="ghost" data-spview="new">${T("去店铺开店")}</button></div></div>`;
    $("hardware").innerHTML = `<div class="bag-label wide cat-head">${T("🍳 新食材制作方式")}</div>${methods}
      <div class="bag-label wide cat-head">${T("🌾 新农场")}</div>${zoneCards}
      <div class="bag-label wide cat-head">${T("🔬 食材研究")}</div>${bench}
      <div class="bag-label wide cat-head">${T("🏪 新店（货架）")}</div>${shelf}${spCard}`;
  }
  $("streetTabs").addEventListener("click", e => {
    const b = e.target.closest("[data-street]"); if (!b) return;
    streetTab = b.dataset.street; renderStreet();
  });
  $("tab-market").addEventListener("click", e => {
    const pb = e.target.closest("[data-packbuy]");
    if (pb && !pb.disabled) {
      const c = pb.dataset.packbuy, pk = PACK[c];
      if (!S.packs.includes(c) && (DEV() || S.cities.includes(c)) && spend(pk.price)) {
        S.packs.push(c); save();
        toast(T("{0}{1}家具包到货啦！去“我的家 → 装扮”里挑吧", CITY[c].emoji, CITY[c].name)); renderAll();
      }
      return;
    }
    if (e.target.closest("[data-godecor]")) { homeSub = "furniture"; decorTab = "items"; decorCat = "all"; switchTab("home"); return; }
    const t = e.target.closest("button"); if (!t || t.disabled) return;
    const id = t.dataset.buy;
    if (id) {
      const n = +t.dataset.n, i = ING[id];
      if (spend(priceOfIng(i) * n)) { addIng(id, n); S.stats.bought += n; save(); toast(`${T("买到了")} ${i.emoji} ${i.name} ×${n}`); renderAll(); }
    }
    if (t.dataset.book) {
      const b = BOOK[t.dataset.book];
      if (spend(b.price)) {
        S.books.push(b.id); save();
        showModal(`<div class="big">${b.emoji}</div><h2>${T("买下了《{0}》！", b.name)}</h2>
          <p>${b.desc}<br>${T("书里的 {0} 道菜已经记进“我的家 → 已解锁料理”，看着配方和提示去厨房研发吧。", b.dishes.length)}</p>
          <button class="primary" data-close>${T("翻开看看")}</button>`);
        renderAll();
      }
    }
    if (t.dataset.methodBuy) {
      const m = METHOD[t.dataset.methodBuy];
      if (spend(m.unlockCost)) { S.methods.push(m.id); save(); toast(`${T("解锁了新做法：")}${m.emoji} ${m.name}`); renderAll(); }
    }
    if (t.dataset.zone) buyZone(t.dataset.zone);
    if (t.dataset.benchBuy) {
      const cost = RS.benchCosts[S.lab.benches - RS.startBenches];
      if (cost !== undefined && spend(cost)) { S.lab.benches++; save(); toast(T("多了一张研究台！")); renderAll(); }
    }
    if (t.dataset.shelfBuy) {
      const cost = SH.expandCosts[S.shelfCount - SH.startShelves];
      if (cost !== undefined && spend(cost)) { S.shelfCount++; normalize(); save(); toast(T("小店多了一个货架！")); renderAll(); }
    }
  });
  // 农场 / 店铺里的“去五金店”按钮
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-goshop]"); if (!b) return;
    streetTab = b.dataset.goshop; switchTab("market");
  });

  // ---------- 成就 ----------
  const ACAT = D.achievementCategories, ATIER = Object.fromEntries(D.achievementTiers.map(t => [t.id, t]));
  const ACH = Object.fromEntries(D.achievements.map(a => [a.id, a]));
  const achImg = (p, cls = "") => `<img class="ach-img ${cls}" src="images/${p}.png?${ASSET_V}" alt="" fetchpriority="high">`;   // p = "文件夹/文件名"
  const realCards = () => S.postcards.filter(id => PCARD[id] && !(id in S.devPc));   // 开发者模式送的明信片不算
  // 每种成就：v 当前进度；all（可选）= 当前内容的总数，给 target 写 "all" 的成就用
  const ACH_TYPES = {
    dishes: { v: () => S.dishes.filter(id => DISH[id]).length, all: D.dishes.length },
    dishesCity: { v: a => S.dishes.filter(id => DISH[id] && DISH[id].city === a.city).length },
    dishSet: { v: a => a.dishes.filter(id => S.dishes.includes(id)).length },
    books: { v: () => S.books.length, all: D.books.length },
    booksDone: { v: () => { const got = new Set(S.dishes); return D.books.filter(b => b.dishes.every(id => got.has(id))).length; }, all: D.books.length },
    cities: { v: () => S.cities.length, all: D.cities.length },
    bought: { v: () => S.stats.bought },
    methodUsed: { v: a => S.methodsUsed.includes(a.method) ? 1 : 0 },
    methodsUnlocked: { v: () => S.methods.length, all: D.methods.length },
    masteryLv: { v: () => Math.max(1, ...Object.keys(S.mastery).filter(id => DISH[id]).map(masteryLv)) },
    masteryMax: { v: () => Object.keys(S.mastery).filter(id => DISH[id] && masteryLv(id) >= MS.levels.length).length },
    cooked: { v: () => S.stats.cooked },
    zones: { v: () => Object.keys(S.farm).length, all: D.farm.zones.length },
    processed: { v: () => PROC.filter(p => S.processed.includes(p.id)).length, all: PROC.length },
    research: { v: a => Object.values(S.lab.lv).filter(l => l >= a.lv).length },
    sold: { v: () => S.sold },
    spShops: { v: () => Object.keys(S.sp).length, all: SP.shops.length },
    spStars: { v: () => Object.keys(S.sp).filter(id => spStars(id) >= SP.stars.length).length },
    postcards: { v: () => realCards().length, all: D.postcards.length },
    postcardSets: { v: () => { const got = new Set(realCards()); return D.cities.filter(c => { const ps = D.postcards.filter(p => p.city === c.id); return ps.length && ps.every(p => got.has(p.id)); }).length; } },
    decorOwned: { v: () => S.furniture.length + Object.values(S.decor).reduce((n, k) => n + k, 0) },
    packs: { v: () => S.packs.length, all: DC.packs.length },
    broke: { v: () => !DEV() && S.stats.earned >= 1000 && S.gold < 10 ? 1 : 0 },
    stat: { v: a => S.stats[a.stat] || 0 },
  };
  const achProgress = a => ACH_TYPES[a.type] ? ACH_TYPES[a.type].v(a) : 0;
  const achTarget = a => a.target === "all" ? ACH_TYPES[a.type].all : a.target;
  const achPoints = () => S.achClaimed.reduce((n, id) => n + (ACH[id] ? ATIER[ACH[id].tier].points : 0), 0);
  const ACH_MAX = D.achievements.reduce((n, a) => n + ATIER[a.tier].points, 0);
  const titleAt = pts => D.titles.filter(t => pts >= t.points).pop();
  const achDone = a => S.achievements.includes(a.id);
  const achReady = a => achDone(a) && !S.achClaimed.includes(a.id);   // 达成了、奖励还没领
  function checkAchievements() {
    if (!$("title").classList.contains("gone")) return;   // 还在开始界面：等进了游戏再提示，免得被挡住
    const got = D.achievements.filter(a => !achDone(a) && achProgress(a) >= achTarget(a));
    if (!got.length) return;
    got.forEach(a => S.achievements.push(a.id));
    const msgs = got.length > 3 ? [T("🏆 一口气达成 {0} 个成就！去“我的家 → 成就”领奖励吧", got.length)]   // 旧存档补算：合并成一条
      : got.map(a => T("🏆 达成成就「{0}」！去“我的家 → 成就”领奖励吧", a.name));
    msgs.forEach((m, i) => setTimeout(() => toast(m), 300 + (i + 1) * 1900));
    save(); renderAchBadge();
    if (currentTab === "home" && homeSub === "achievements") renderAchievements();
  }
  // 领奖励：金币和成就点都在领取时到账
  function claimAchievements(ids) {
    const before = titleAt(achPoints()), list = ids.map(id => ACH[id]).filter(a => a && achReady(a));
    if (!list.length) return;
    const sum = list.reduce((n, a) => n + a.reward, 0);
    list.forEach(a => S.achClaimed.push(a.id)); S.gold += sum;
    const after = titleAt(achPoints());
    save(); renderTop(); renderHomeTitle(); renderAchBadge(); renderAchievements();
    toast(T("🎁 领取了 🪙{0}！", fmt(sum)));
    if (after !== before) setTimeout(() => toast(T("🏅 获得新称号「{0}」！", after.name)), 1900);
  }
  // 有奖励没领时，底部“我的家”和“🏆 成就”标签上显示数量
  function renderAchBadge() {
    const n = D.achievements.filter(achReady).length;
    ['[data-tab="home"]', '[data-home="achievements"]'].forEach(sel => {
      const b = document.querySelector(sel); let el = b.querySelector(".nav-badge");
      if (!n) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement("span"); el.className = "nav-badge"; b.appendChild(el); }
      el.textContent = n;
    });
  }
  // “我的家”标题旁的称号牌，点一下去看成就
  function renderHomeTitle() { const t = titleAt(achPoints()); $("homeTitle").innerHTML = achImg(t.art, "xs") + t.name; }
  $("homeTitle").addEventListener("click", () => { homeSub = "achievements"; renderHome(); });

  let achCat = "near";   // 成就页当前分类；near = 快达成
  function achCard(a) {
    const tier = ATIER[a.tier], ok = achDone(a);
    // 长条卡片，一行一个：左 图标 / 中 名称、说明、进度 / 右 难度、奖励
    const row = (icon, main, side) => `<div class="card ach ${ok ? "done" : "locked"}${achReady(a) ? " ready" : ""}" style="--tier:${tier.color}">
      <div class="ach-icon">${icon}</div><div class="ach-main">${main}</div>
      <div class="ach-side"><span class="ach-tier">${tier.name}</span>${side}</div></div>`;
    if (a.cat === "secret" && !ok) return row(achImg("achievements/cloche"), `<div class="name">${T("？？？")}</div><div class="meta">${a.hint}</div>`, "");
    const target = achTarget(a), v = ok ? target : Math.min(achProgress(a), target);
    // 主题菜单：已经研发出来的亮出贴纸，没研发的只显示“？”（和图鉴一致，不剧透）
    const set = a.cat === "theme" ? `<div class="ach-set">${a.dishes.map(id => S.dishes.includes(id) ? `<span title="${DISH[id].name}">${dishArt(DISH[id], "s")}</span>` : `<span class="no">?</span>`).join("")}</div>` : "";
    return row(achImg(a.art), `<div class="name">${a.name}</div><div class="meta">${a.desc}</div>${set}
      <div class="ach-prog"><div class="bar"><i style="width:${v / target * 100}%"></i></div><span class="meta">${ok ? T("✔ 已达成") : `${fmt(v)} / ${fmt(target)}`}</span></div>`,
      achReady(a) ? `<button data-claim="${a.id}">${T("领取")} 🪙${fmt(a.reward)}</button>` : `<span class="ach-gold">${ok ? T("已领取") + " " : ""}🪙${fmt(a.reward)}</span>`);
  }
  function renderAchievements() {
    const pts = achPoints(), cur = titleAt(pts), next = D.titles.find(t => t.points > pts);
    const from = cur.points, w = next ? (pts - from) / (next.points - from) * 100 : 100;
    const near = D.achievements.filter(a => !achDone(a) && a.cat !== "secret")
      .map(a => ({ a, r: achProgress(a) / achTarget(a) })).sort((x, y) => y.r - x.r || x.a.tier - y.a.tier).slice(0, 8).map(x => x.a);
    // 能领奖励的排在最前面；“快达成”里也会列出所有还没领的
    const ready = D.achievements.filter(achReady);
    const list = achCat === "near" ? [...ready, ...near] : D.achievements.filter(a => a.cat === achCat).sort((x, y) => achReady(y) - achReady(x));
    const pill = (id, text) => `<button data-ach="${id}" class="${achCat === id ? "active" : ""}">${text}</button>`;
    $("achList").innerHTML = `<div class="ach-head wide">
        <div class="ach-title">${achImg(cur.art, "lg")}<b>${cur.name}</b></div>
        <div class="ach-sum">
          <div>${T("已达成 <b>{0}</b> / {1} 个成就", D.achievements.filter(achDone).length, D.achievements.length)} · ${T("成就点 <b>{0}</b> / {1}", pts, ACH_MAX)}</div>
          <div class="bar"><i style="width:${w}%"></i></div>
          <div class="meta">${next ? T("再得 {0} 点 → {1}", next.points - pts, next.name) : T("已经是最高称号啦！")}</div>
        </div>${ready.length ? `<button class="primary" id="claimAll">${achImg("achievements/gift", "xs")}${T("一键领取 ×{0}", ready.length)}</button>` : ""}</div>
      <div class="pills wide">${pill("near", achImg("achievements/target", "xs") + T("快达成"))}${ACAT.map(c => {
        const all = D.achievements.filter(a => a.cat === c.id);
        return pill(c.id, `${achImg(c.art, "xs")}${c.name} <small>${all.filter(achDone).length}/${all.length}</small>${all.some(achReady) ? achImg("achievements/gift", "xs end") : ""}`);
      }).join("")}</div>`
      + (list.length ? list.map(achCard).join("") : `<p class="sub wide">${T("能看到的成就都达成啦！剩下的，藏在意想不到的地方。")}</p>`);
  }
  $("achList").addEventListener("click", e => {
    const one = e.target.closest("[data-claim]"); if (one) return claimAchievements([one.dataset.claim]);
    if (e.target.closest("#claimAll")) return claimAchievements(D.achievements.map(a => a.id));
    const b = e.target.closest("[data-ach]"); if (!b) return;
    const x = $("achList").querySelector(".pills").scrollLeft;
    achCat = b.dataset.ach; renderAchievements(); $("achList").querySelector(".pills").scrollLeft = x;   // 手机上保留滑动位置
  });

  // ---------- 厨房：查看食谱书（可搜索，可一键放进锅里） ----------
  let bookQuery = "";
  function openBookViewer() { $("bookViewer").classList.remove("hidden"); $("bookSearch").value = bookQuery; renderBookViewer(); $("bookSearch").focus(); }
  function renderBookViewer() {
    const q = bookQuery.trim().toLowerCase();
    const books = D.books.filter(b => DEV() || S.books.includes(b.id));
    let html = books.map(b => {
      const num = /^(?:#|no\.?\s*)?(\d{1,5})$/i.exec(q);
      const list = b.dishes.map(id => DISH[id]).filter(d => !q || (num && d.no === +num[1]) || [d.name, METHOD[d.method].name, placeOf(d).name, ...d.ingredients.map(x => ING[x].name)].join(" ").toLowerCase().includes(q));
      if (!list.length) return "";
      return `<div class="bv-book">${b.emoji} ${bookName(b.name)}</div>` + list.map(d => {
        const got = S.dishes.includes(d.id), mOk = DEV() || S.methods.includes(d.method);
        const ings = d.ingredients.map(x => `<span class="${(S.inventory[x] || 0) ? "" : "missing"}">${ING[x].emoji}${ING[x].name}</span>`).join(" + ");
        return `<div class="bv-row">
          ${dishArt(d, "s")}
          <div class="bv-main"><b>${d.name}</b> ${got ? `<small>✔ Lv.${masteryLv(d.id)}</small>` : `<small>${T("未研发")}</small>`}<br>
            <span class="bv-ings">${ings} · ${METHOD[d.method].emoji}${METHOD[d.method].name}${mOk ? "" : " 🔒"}</span></div>
          <button class="ghost" data-fill="${d.id}">${T("放进锅里")}</button>
        </div>`;
      }).join("");
    }).join("");
    if (!books.length) html = `<p class="sub">${T("还没有食谱书，去商店街的书店看看吧。")}</p>`;
    else if (!html) html = `<p class="sub">${T("没有找到和“{0}”有关的食谱。", bookQuery)}</p>`;
    $("bookViewerList").innerHTML = html;
  }
  $("openBooks").addEventListener("click", openBookViewer);
  $("bookSearch").addEventListener("input", debounce(e => { bookQuery = e.target.value; renderBookViewer(); }));
  $("bookViewer").addEventListener("click", e => {
    if (e.target.id === "bookViewer" || e.target.hasAttribute("data-closebv")) { $("bookViewer").classList.add("hidden"); return; }
    const b = e.target.closest("[data-fill]"); if (!b) return;
    const d = DISH[b.dataset.fill];
    pot = []; const missing = [];
    d.ingredients.forEach(x => { if (available(x) > 0) pot.push(x); else if (!missing.includes(ING[x].name)) missing.push(ING[x].name); });
    if (DEV() || S.methods.includes(d.method)) method = d.method;
    $("bookViewer").classList.add("hidden");
    renderKitchen();
    $("cookMsg").textContent = missing.length ? T("还缺：{0}。先去商店街或农场弄来吧。", missing.join("、")) : T("「{0}」的食材已经放好，点“下锅！”吧。", d.name);
  });

  // ---------- 渲染与主循环 ----------
  function renderTop() {
    $("gold").textContent = DEV() ? "∞" : fmt(S.gold);
    $("onShelf").textContent = shelfGroups().reduce((n, g) => n + g.shelves.reduce((s, sh) => s + (sh.dish ? sh.count : 0), 0), 0);
  }
  function renderAll() {
    renderTop();
    if (currentTab === "home") renderHome();
    if (currentTab === "farm") renderFarm();
    if (currentTab === "kitchen") renderKitchen();
    if (currentTab === "shop") renderShop();
    if (currentTab === "map") { renderWorld(); renderMap(); }
    if (currentTab === "market") renderStreet();
    if (currentTab === "settings") renderSettings();
  }

  let shopAcc = 0, uiAcc = 0, saveAcc = 0, last = performance.now();
  function tick(now) {
    const dt = Math.min((now - last) / 1000, 1); last = now;
    shopAcc += dt; uiAcc += dt; saveAcc += dt;
    if (shopAcc > 0.25) {
      shopAcc = 0;
      const r = processShop(Date.now());
      if (r.sold) {
        renderTop();
        const c = $("shelfStat"); c.classList.remove("ping"); void c.offsetWidth; c.classList.add("ping");
      }
    }
    if (uiAcc > 1) {          // 每秒刷新计时与按钮状态（厨房不刷新，避免打断拖拽）
      uiAcc = 0; renderTop(); checkAchievements(); checkOrders(); checkLab(); renderOrderBadge();
      if (currentTab === "shop") renderShop();
      if (currentTab === "farm") renderFarm();
      if (currentTab === "market") renderStreet();
      if (currentTab === "map") renderMap();
      if (currentTab === "home" && homeSub === "furniture" && !scDrag) renderFurniture();
    }
    if (saveAcc > 5) { saveAcc = 0; save(); }
  }
  window.addEventListener("beforeunload", save);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { save(); return; }
    last = performance.now(); shopAcc = 1; uiAcc = 2;     // 切回来：马上结算店铺、刷新界面
    tick(last); renderAll();
  });

  // 测试用：网址后加 ?debug，在“设置”里出现调试按钮
  if (location.search.includes("debug")) {
    $("debugRow").innerHTML = `<div class="setting-row"><span>${T("🧪 调试")}</span><span>
      <button class="ghost" id="dbgGold">${T("+5000 金币")}</button>
      <button class="ghost" id="dbgTime">${T("时间快进 5 分钟")}</button></span></div>`;
    $("dbgGold").onclick = () => { S.gold += 5000; renderAll(); };
    $("dbgTime").onclick = () => {
      const ms = 5 * 60 * 1000;
      shelfGroups().forEach(g => g.shelves.forEach(sh => sh.last -= ms));
      S.lab.jobs.forEach(j => j.end -= ms); checkLab();
      Object.values(S.farm).forEach(f => { f.spots = f.spots.map(t => t - ms); });
      processShop(Date.now()); save(); renderAll(); toast(T("时间快进了 5 分钟"));
    };
  }

  renderTitle(); renderAchBadge();
  switchTab("home");
  preloadArt();
  setInterval(() => { if (!document.hidden) tick(performance.now()); }, 250);   // 页面不可见时不跑；店铺 / 农场按时间戳结算，不依赖帧率
})();

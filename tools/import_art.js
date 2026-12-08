// 批量导入图片：把你准备的图片按菜名或 id 放进游戏，并生成缺图清单。
//
// 用法（在项目根目录执行）：
//   npm install --no-save sharp
//   node tools/import_art.js <图片根目录>
//
// 图片根目录下建三个子文件夹（有几个建几个）：
//   dishes/       料理图   -> images/dishes/<id>.png       （最大 676x550）
//   ingredients/  食材图   -> images/ingredients/<id>.png  （最大 512x512）
//   postcards/    明信片   -> images/postcards/<id>.png    （最大 1500x1000，保持 3:2）
//
// 文件名可以是 id（如 shaobing.png），也可以是中文名（如 烧饼.png）。
// 找不到对应菜或食材的文件会列在输出里，不会被导入。
// 运行后会在 tools/ 下生成 missing_dishes.txt 等清单，列出还没有图的条目。

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const SRC = process.argv[2];
if (!SRC) {
  console.error("用法：node tools/import_art.js <图片根目录>");
  process.exit(1);
}

let sharp;
try {
  sharp = require("sharp");
} catch (e) {
  console.error("缺少 sharp，请先执行：npm install --no-save sharp");
  process.exit(1);
}

// 读取游戏数据（和游戏本身加载 data/game.js 的方式一样）
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data/game.js"), "utf8"), ctx);
const G = ctx.window.GAME_DATA;

const SPEC = {
  dishes: { items: G.dishes, size: { width: 676, height: 550 } },
  ingredients: { items: G.ingredients, size: { width: 512, height: 512 } },
  postcards: { items: G.postcards, size: { width: 1500, height: 1000 } },
};

(async () => {
  const report = {};
  for (const [kind, { items, size }] of Object.entries(SPEC)) {
    const dir = path.join(SRC, kind);
    if (!fs.existsSync(dir)) {
      report[kind] = "跳过（没有这个文件夹）";
      continue;
    }

    // 允许用 id 或中文名作为文件名
    const keyToId = new Map();
    for (const it of items) {
      keyToId.set(it.id, it.id);
      if (it.name) keyToId.set(it.name, it.id);
    }

    const outDir = path.join(ROOT, "images", kind);
    fs.mkdirSync(outDir, { recursive: true });

    let imported = 0;
    const unmatched = [];
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      const stem = f.replace(/\.[^.]+$/, "");
      const id = keyToId.get(stem);
      if (!id) {
        unmatched.push(f);
        continue;
      }
      await sharp(path.join(dir, f))
        .resize({ ...size, fit: "inside", withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toFile(path.join(outDir, id + ".png"));
      imported++;
    }

    // 生成缺图清单：数据里有、但 images/ 里还没有的条目
    const have = new Set(fs.readdirSync(outDir).map(x => x.replace(/\.png$/, "")));
    const missing = items.filter(it => !have.has(it.id));
    fs.writeFileSync(
      path.join(ROOT, "tools", `missing_${kind}.txt`),
      missing.map(it => `${it.id}\t${it.name || ""}`).join("\n") + "\n"
    );

    report[kind] = {
      导入: imported,
      无法匹配: unmatched,
      还缺图: missing.length,
      清单: `tools/missing_${kind}.txt`,
    };
  }

  console.log(JSON.stringify(report, null, 2));
  console.log("\n提示：图片有变化后，发布前记得把 game.js 里的 ASSET_V 和 sw.js 里的 VERSION 一起改。");
})();

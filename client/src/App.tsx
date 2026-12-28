import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { AnimatedNumber, SfxToggle, sfx, vibrate } from "./fx";

type GameData = ApiResponse<typeof api, "getGame">;
type DrawSummary = ApiResponse<typeof api, "drawCards">["summary"];
type GameState = NonNullable<GameData["state"]>;
type Item = GameState["inventory"][number];

const ORIGINS = [
  "村莊少年", "雜靈根外門弟子", "退婚贅婿", "種田凡人得神葫蘆", "宗門團寵小師弟",
  "聚寶盆小販", "重生歸來的廢柴少主", "被逐出師門的煉丹學徒", "山村獵戶之子", "魔修遺孤",
] as const;
const SYSTEMS = ["抽獎系統", "任務系統", "簽到系統", "複製系統", "打臉系統", "躺平系統"] as const;
// 輪迴專屬池（與 server 同步）：重生「新人生」混池＝原池＋專屬各 3，標輪迴專屬徽章；
// 首世開局抽不到選不到。重生兩選項：原身重生（同背景同系統同宿敵）/新人生，名字沿用不重取。
const NGPLUS_ORIGINS = ["轉世仙尊", "天道棄子", "輪迴者"] as const;
const NGPLUS_SYSTEMS = ["因果系統", "前世系統", "輪迴系統"] as const;
const ALL_ORIGINS = [...ORIGINS, ...NGPLUS_ORIGINS] as const;
const ALL_SYSTEMS = [...SYSTEMS, ...NGPLUS_SYSTEMS] as const;
const isNgPlusOrigin = (o: string) => (NGPLUS_ORIGINS as readonly string[]).includes(o);
const isNgPlusSystem = (sys: string) => (NGPLUS_SYSTEMS as readonly string[]).includes(sys);
// 舊存檔成就字串可能還寫舊標籤；只在顯示層換成「輪迴專屬」，不改存檔本身。
// 世數只留「第X世」一處，內容屬性一律用輪迴專屬，避免第4世還掛二週目。
const displayLabel = (s: string) => s.replaceAll("二週目專屬", "輪迴專屬").replaceAll("二週目", "輪迴專屬");
type RebirthMode = "original" | "newlife";
const REALMS = ["煉氣", "築基", "金丹", "元嬰", "化神", "煉虛", "合體", "大乘", "渡劫",
  "真仙", "金仙", "太乙", "大羅", "準聖", "聖人", "天道"]; // 渡劫後仙界篇，天道後重天無限疊
const LAYERS = 9;
const CULT_THRESHOLD = 240; // 每小層修為門檻（與 server 同步：煉氣一集 1-3 層、築基後每集 1 層、機緣才跳階）
const LAYER_NAMES = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const STAGE_MAP = ["山村外門", "宗門", "郡城", "州府", "上界", "仙界", "諸天萬界", "天道戰場", "虛空之巔",
  "仙界飛昇台", "仙域", "太乙仙域", "大羅天", "混沌海", "聖人道場", "天道源頭"];
const ENEMY_TIER = ["同門天驕", "宗門長老", "郡城世家", "州府霸主", "上界聖子", "仙界仙君", "諸天至尊", "天道化身", "法則與虛空本身",
  "仙界天驕", "金仙世家", "太乙仙君", "大羅金仙", "準聖大能", "聖人門徒", "天道意志"];

const ORIGIN_DESC: Record<string, string> = {
  "雜靈根外門弟子": "五行雜靈根，宗門墊底，掃地三年無人問津。（氣運 +5）",
  "退婚贅婿": "入贅三年受盡白眼，休書一到，系統覺醒。（靈石 +300）",
  "種田凡人得神葫蘆": "後山撿到一隻會說話的葫蘆，種啥長啥。（壽元 +30）",
  "宗門團寵小師弟": "師兄師姐搶著疼，長老睜一隻眼閉一隻眼。（聲望 +30，氣運 +10）",
  "聚寶盆小販": "坊市擺攤的，懷裡揣著個能複製靈石的破盆。（靈石 +800）",
  "重生歸來的廢柴少主": "前世含恨而終，重生回到十六歲那年。（氣運 +15）",
  "被逐出師門的煉丹學徒": "炸了師父的丹爐被掃地出門，手裡還攥著丹方。（靈石 +200）",
  "山村獵戶之子": "從小跟野獸搏鬥，筋骨強健，沒見過世面。（氣血上限 130）",
  "村莊少年": "村裡被村霸地主欺負的普通少年，先在村莊打臉，機緣到再選宗門。（氣運 +5，靈石 +100）",
  "魔修遺孤": "魔道大能之後，正派追殺上門，開局即魔修路線。（氣運 +10，魔威 30）",
  "轉世仙尊": "前世登臨絕巔的仙尊，轉世成廢柴少年被退婚，仙尊記憶甦醒。（氣運 +20，聲望 +10）",
  "天道棄子": "命格有缺被天道標記，宗門逐出、散修獨行，偏要逆天而修。（氣運 +5，靈石 +300）",
  "輪迴者": "九世輪迴記憶疊加，這一世身分被冒牌貨頂替，提前醒了。（氣運 +15，靈石 +200）",
};
const SYSTEM_DESC: Record<string, string> = {
  "抽獎系統": "抽卡八折，開局送 5 張抽卡券。歐皇專屬。",
  "任務系統": "任務獎勵 +50%，做任務就能變強。",
  "簽到系統": "每集自動簽到：靈石 +80、氣運 +1。",
  "複製系統": "獲得物品時有機率複製一份，抽卡也有機會。",
  "打臉系統": "打臉成功額外獎勵聲望與靈石，越打越富。",
  "躺平系統": "每集自動修煉 +8 並回復氣血，躺著也能升級。",
  "因果系統": "每集因果結算氣運 +2、聲望 +10；打臉時因果報應，聲望靈石再加碼。",
  "前世系統": "前世記憶先知先覺，每集撿漏修為 +40、靈石 +60。",
  "輪迴系統": "輪迴之力滋養，每集氣血 +20、氣運 +2、修為 +15。",
};

const RARITY_STYLE: Record<string, { text: string; border: string; bg: string }> = {
  "凡品": { text: "#a8b0bd", border: "rgba(168,176,189,0.45)", bg: "rgba(168,176,189,0.07)" },
  "靈品": { text: "#4ade80", border: "rgba(74,222,128,0.55)", bg: "rgba(74,222,128,0.08)" },
  "寶品": { text: "#60a5fa", border: "rgba(96,165,250,0.6)", bg: "rgba(96,165,250,0.09)" },
  "仙品": { text: "#c084fc", border: "rgba(192,132,252,0.65)", bg: "rgba(192,132,252,0.1)" },
  "神品": { text: "#ffd75e", border: "rgba(255,200,60,0.9)", bg: "rgba(255,190,40,0.13)" },
};

// 獎池品級門檻（與 server POOL_WEIGHTS_BY_MAJOR 同步）：上限隨大境界解鎖，修為與章節俱進
const POOL_RARITIES = ["凡品", "靈品", "寶品", "仙品", "神品"] as const;
const POOL_WEIGHTS_BY_MAJOR: Record<string, number>[] = [
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 0, "神品": 0 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 2, "神品": 0 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 6, "神品": 0 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 6, "神品": 2 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 6, "神品": 4 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 7, "神品": 5 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 7, "神品": 6 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 8, "神品": 7 },
  { "凡品": 40, "靈品": 35, "寶品": 17, "仙品": 8, "神品": 8 },
];
function poolInfo(realmIdx: number): { cap: string; capPct: string; nextHint: string } {
  const major = majorOf(realmIdx);
  const weights = POOL_WEIGHTS_BY_MAJOR[major] ?? POOL_WEIGHTS_BY_MAJOR[POOL_WEIGHTS_BY_MAJOR.length - 1] as Record<string, number>;
  const total = POOL_RARITIES.reduce((s, r) => s + (weights[r] ?? 0), 0);
  let cap: string = "凡品";
  for (const r of POOL_RARITIES) if ((weights[r] ?? 0) > 0) cap = r;
  const capPct = `${(((weights[cap] ?? 0) / total) * 100).toFixed(1)}%`;
  const nextHint = major === 0 ? "築基解鎖仙品（低機率）"
    : major === 1 ? "金丹仙品機率正常化・元嬰解鎖神品"
    : major === 2 ? "元嬰解鎖神品"
    : major === 3 ? "化神神品機率提升"
    : major < 8 ? `${REALMS[major + 1]}神品機率再提升`
    : "獎池已全開，神品機率封頂";
  return { cap, capPct, nextHint };
}

function realmMajorName(major: number): string {
  if (major < REALMS.length) return REALMS[major] ?? "煉氣";
  return `天道${major - REALMS.length + 2}重天`;
}
function realmName(idx: number): string {
  return `${realmMajorName(Math.floor(idx / LAYERS))}${LAYER_NAMES[idx % LAYERS] ?? "一"}層`;
}
const majorOf = (idx: number) => Math.floor(idx / LAYERS);

// 重生繼承（與 server 同步）：成仙（真仙 major>=9）後隨時可重生，紀錄頁常駐
// 入口＋繼承預覽；里程碑（真仙/大羅/聖人/天道）彈窗提醒一次可關閉，關閉不
// 是錯過。券獎勵真仙 +10 起、每多撐一個大境界 +5，預覽即時算再撐一境多多少。
const REBIRTH_MIN_MAJOR = 9;
const rebirthTicketBonus = (major: number) => 10 + Math.max(0, major - REBIRTH_MIN_MAJOR) * 5;
// 開局資源（與 server createInitialState 同步，預覽對帳用）
const rebirthStartTickets = (systemType: string) => (systemType === "抽獎系統" ? 5 : 2);
const ORIGIN_START_STONES: Record<string, number> = {
  "退婚贅婿": 300, "聚寶盆小販": 800, "被逐出師門的煉丹學徒": 200, "村莊少年": 100, "魔修遺孤": 200,
  "天道棄子": 300, "輪迴者": 200,
};
const rebirthStartStones = (origin: string) => 500 + (ORIGIN_START_STONES[origin] ?? 0);

const ROOT_TIERS = [
  { name: "雜靈根", mult: 1, need: 3 },
  { name: "真靈根", mult: 1.3, need: 5 },
  { name: "天靈根", mult: 1.8, need: 8 },
  { name: "變異靈根", mult: 2.5, need: 12 },
  { name: "混沌靈根", mult: 4, need: 20 },
  { name: "鴻蒙靈根", mult: 6, need: 0 },
] as const;
const rootTierOf = (state: GameState) =>
  ROOT_TIERS[Math.min(state.spiritRoot.tier, ROOT_TIERS.length - 1)] ?? ROOT_TIERS[0];
const isDurableType = (type: string) => type === "法寶" || type === "功法" || type === "靈寵";
// 損壞待修：耐久歸零不消失（+10 滿級也一樣），修復前不能祭出、戰力暫不生效
const isBroken = (i: Item) => isDurableType(i.type) && i.maxDurability > 0 && i.durability <= 0;
const isUniqueItem = (i: Item) => i.rarity === "仙品" || i.rarity === "神品" || i.type === "體質";
// 成長屬性：遞減成長、封頂 +10（與 server 同步）。倍率上限約 x2.71 < 品級階梯 x4，
// 低一品級滿成長永遠追不上高一品級 +0（寶品滿級 217 < 仙品+0 320 < 神品+0 1280）
// 覺醒詞綴戰力單件夾 +36%（與 server 同步）：仙滿級+滿詞綴 1181 < 神+0 1280，不破階梯
const MAX_ITEM_LEVEL = 10;
const affixPowerPct = (i: Item) =>
  Math.min(36, i.affixes.filter((a) => a.kind === "power").reduce((s, a) => s + a.value, 0));
// 進化戰力倍率 x1.15/x1.32，非神品硬夾高一品級之下不破階梯（與 server 同步）
const EVO_POWER_MULT = [1, 1.15, 1.32] as const;
const EVO_POWER_CAP: Record<string, number> = { "凡品": 19, "靈品": 79, "寶品": 319, "仙品": 1279 };
const effPower = (i: Item) => {
  const raw = Math.round(i.power * (1 + 2.2 * (1 - Math.pow(0.86, Math.min(Math.max(i.level, 0), MAX_ITEM_LEVEL))))
    * (1 + affixPowerPct(i) / 100)
    * (EVO_POWER_MULT[Math.min(Math.max(i.evoStage ?? 0, 0), 2)] ?? 1));
  const cap = EVO_POWER_CAP[i.rarity];
  return cap === undefined ? raw : Math.min(raw, cap);
};
type Affix = Item["affixes"][number];
const AFFIX_SCHOOL_STYLE: Record<string, string> = {
  "破軍": "#ff9a8a", "玄武": "#93c5fd", "青囊": "#4ade80",
  "聚寶": "#ffd75e", "威名": "#e8b64c", "天機": "#c084fc",
};
function affixEffectText(a: Affix): string {
  if (a.kind === "power") return `戰力 +${a.value}%`;
  if (a.kind === "cult") return `修為收益 +${a.value}%`;
  if (a.kind === "stones") return `靈石收益 +${a.value}%`;
  if (a.kind === "rep") return `聲望收益 +${a.value}%`;
  if (a.kind === "luck") return `每集氣運 +${a.value}`;
  return `耐久上限 +${a.value}`;
}
const rerollAffixPrice = (state: GameState, i: Item) =>
  (({ "寶品": 300, "仙品": 800, "神品": 2000 } as Record<string, number>)[i.rarity] ?? 300)
  * (1 + majorOf(state.realmIdx));

// ---------- 神器/靈寵進化路線（與 server EVO_CHAINS 同步：形態名/材料/加成） ----------
// 材料只由大事件決戰掉落；一階耗 1 件主材料，二階主材料＋核心（靈寵龍珠）。
type EvoMaterialKind = "blood" | "dragonPearl" | "spiritShard" | "daoShard";
const EVO_MATERIALS: Record<EvoMaterialKind, { label: string; icon: string; desc: string }> = {
  blood: { label: "神獸精血", icon: "🩸", desc: "靈寵吞服進化" },
  dragonPearl: { label: "龍珠", icon: "🔮", desc: "神獸二段進化核心" },
  spiritShard: { label: "器靈碎片", icon: "✦", desc: "法寶器靈甦醒" },
  daoShard: { label: "道韻碎片", icon: "☯", desc: "功法補全傳承" },
};
interface EvoChainClient {
  icon: string; material: EvoMaterialKind;
  bonusKind: "cult" | "stones" | "rep" | "luck"; bonusPerStage: number;
  forms: [string, string, string];
}
const EVO_CHAINS: Record<string, EvoChainClient> = {
  "雷紋豹": { icon: "🐆", material: "blood", bonusKind: "rep", bonusPerStage: 4, forms: ["雷紋豹", "紫電豹王", "九霄雷豹皇"] },
  "青鸞幼鳥": { icon: "🦚", material: "blood", bonusKind: "luck", bonusPerStage: 1, forms: ["青鸞幼鳥", "青鸞", "上古青鸞"] },
  "麒麟幼獸": { icon: "🦄", material: "blood", bonusKind: "luck", bonusPerStage: 1, forms: ["麒麟幼獸", "瑞麒麟", "始麒麟"] },
  "祖龍幼崽": { icon: "🐉", material: "blood", bonusKind: "rep", bonusPerStage: 5, forms: ["祖龍幼崽", "真龍", "祖龍"] },
  "紫金葫蘆": { icon: "🏺", material: "spiritShard", bonusKind: "luck", bonusPerStage: 1, forms: ["紫金葫蘆", "紫金仙葫", "斬仙葫蘆"] },
  "聚寶盆（仿）": { icon: "🪙", material: "spiritShard", bonusKind: "stones", bonusPerStage: 4, forms: ["聚寶盆（仿）", "小聚寶盆", "萬寶聚寶盆"] },
  "聚寶盆": { icon: "🪙", material: "spiritShard", bonusKind: "stones", bonusPerStage: 5, forms: ["聚寶盆", "聚寶金盆", "聚寶神盆"] },
  "誅仙劍胚": { icon: "🗡️", material: "spiritShard", bonusKind: "rep", bonusPerStage: 5, forms: ["誅仙劍胚", "誅仙劍", "誅仙劍陣"] },
  "山河社稷圖": { icon: "🗺️", material: "spiritShard", bonusKind: "cult", bonusPerStage: 5, forms: ["山河社稷圖", "山河社稷界", "洪荒山河圖"] },
  "東皇鐘": { icon: "🔔", material: "spiritShard", bonusKind: "rep", bonusPerStage: 5, forms: ["東皇鐘", "東皇古鐘", "混沌東皇鐘"] },
  "造化玉碟碎片": { icon: "💠", material: "spiritShard", bonusKind: "cult", bonusPerStage: 5, forms: ["造化玉碟碎片", "造化玉碟（殘）", "造化玉碟"] },
  "無主秘境寶圖": { icon: "🧭", material: "spiritShard", bonusKind: "luck", bonusPerStage: 1, forms: ["無主秘境寶圖", "上古秘境圖", "混沌秘境圖"] },
  "九轉玄功殘篇": { icon: "☯", material: "daoShard", bonusKind: "cult", bonusPerStage: 4, forms: ["九轉玄功殘篇", "九轉玄功", "盤古真身訣"] },
  "大衍神訣": { icon: "🔮", material: "daoShard", bonusKind: "cult", bonusPerStage: 4, forms: ["大衍神訣", "大衍神訣・大成", "大衍天機訣"] },
  "太上忘情錄": { icon: "📜", material: "daoShard", bonusKind: "cult", bonusPerStage: 5, forms: ["太上忘情錄", "太上忘情錄・真解", "太上道祖真經"] },
  "盤古開天訣": { icon: "🪓", material: "daoShard", bonusKind: "cult", bonusPerStage: 5, forms: ["盤古開天訣", "盤古開天訣・真解", "開天闢地訣"] },
  "血魔噬天訣": { icon: "🩸", material: "daoShard", bonusKind: "rep", bonusPerStage: 4, forms: ["血魔噬天訣", "血魔噬天訣・大成", "噬天魔功"] },
  "萬寶樓玲瓏塔": { icon: "🗼", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: ["萬寶樓玲瓏塔", "玲瓏寶塔", "萬寶玲瓏仙塔"] },
  "天機競拍令": { icon: "🪙", material: "spiritShard", bonusKind: "luck", bonusPerStage: 0, forms: ["天機競拍令", "天機令", "天機神令"] },
  "落錘定音鼓": { icon: "🥁", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: ["落錘定音鼓", "定音戰鼓", "落錘定音神鼓"] },
  "聚寶金蟾": { icon: "🐸", material: "blood", bonusKind: "stones", bonusPerStage: 0, forms: ["聚寶金蟾", "聚寶金蟾王", "招財神蟾"] },
  "乾坤拍賣槌": { icon: "🔨", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: ["乾坤拍賣槌", "乾坤定價槌", "乾坤神槌"] },
  "帝王綠靈髓": { icon: "💚", material: "spiritShard", bonusKind: "cult", bonusPerStage: 0, forms: ["帝王綠靈髓", "帝王綠玉髓", "帝王綠神髓"] },
  "血玉髓心": { icon: "❤️", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: ["血玉髓心", "血玉靈心", "血玉神心"] },
  "紫羅蘭玉魄": { icon: "💜", material: "daoShard", bonusKind: "cult", bonusPerStage: 0, forms: ["紫羅蘭玉魄", "紫羅蘭玉魂", "紫氣玉魄神訣"] },
  "龍石種翡翠心": { icon: "🐉", material: "spiritShard", bonusKind: "stones", bonusPerStage: 0, forms: ["龍石種翡翠心", "龍石翡翠心", "龍石神翡翠心"] },
};
function evoChainFor(baseName: string): EvoChainClient | null {
  const hit = EVO_CHAINS[baseName];
  if (hit) return hit;
  if (baseName.endsWith("鎮派功法")) {
    const sect = baseName.slice(0, -4);
    return { icon: "🏯", material: "daoShard", bonusKind: "cult", bonusPerStage: 4,
      forms: [baseName, `${sect}鎮派真訣`, `${sect}開派祖師真傳`] };
  }
  return null;
}
const evoStageOf = (i: { evoStage?: number }) => Math.min(Math.max(Math.round(i.evoStage ?? 0), 0), 2);
const evoEligibleItem = (i: Item) =>
  isDurableType(i.type) && (i.rarity === "寶品" || i.rarity === "仙品" || i.rarity === "神品")
  && evoChainFor(i.baseName || i.name) !== null;
function evoCost(chain: EvoChainClient, stage: number): { kind: EvoMaterialKind; count: number }[] {
  if (stage >= 2) return [];
  if (stage === 0) return [{ kind: chain.material, count: 1 }];
  return chain.material === "blood"
    ? [{ kind: "blood", count: 1 }, { kind: "dragonPearl", count: 1 }]
    : [{ kind: chain.material, count: 2 }];
}
const evoCostLabel = (cost: { kind: EvoMaterialKind; count: number }[]) =>
  cost.map((c) => `${EVO_MATERIALS[c.kind].icon}${EVO_MATERIALS[c.kind].label} x${c.count}`).join("＋");
const evoAffordable = (state: GameState, chain: EvoChainClient, stage: number) =>
  evoCost(chain, stage).every((c) => state.evoMaterials[c.kind] >= c.count);
function evoBonusLabel(chain: EvoChainClient, stage: number): string {
  if (stage <= 0) return "";
  const v = chain.bonusPerStage * stage;
  if (v <= 0) return `被動值 +${stage * 25}%`;
  if (chain.bonusKind === "luck") return `每集氣運 +${v}`;
  const label = chain.bonusKind === "cult" ? "修為收益" : chain.bonusKind === "stones" ? "靈石收益" : "聲望收益";
  return `${label} +${v}%`;
}
// 已備齊材料可進化者（劇情頁橫幅/背包提醒用）
function readyEvolutions(state: GameState): { label: string; next: string; where: string }[] {
  const out: { label: string; next: string; where: string }[] = [];
  for (const item of state.inventory) {
    if (!evoEligibleItem(item)) continue;
    const chain = evoChainFor(item.baseName || item.name) as EvoChainClient;
    const stage = evoStageOf(item);
    if (stage < 2 && evoAffordable(state, chain, stage)) {
      out.push({ label: item.name, next: chain.forms[stage + 1] ?? "", where: "背包" });
    }
  }
  for (const entry of state.protoCollection) {
    const chain = evoChainFor(entry.name);
    const stage = evoStageOf(entry);
    if (chain && stage < 2 && evoAffordable(state, chain, stage)) {
      out.push({ label: chain.forms[stage] ?? entry.name, next: chain.forms[stage + 1] ?? "", where: "紀錄頁寶物牆" });
    }
  }
  return out;
}
type EvolutionResult = ApiResponse<typeof api, "evolveItem">["evolution"];

function AffixChips({ item, compact }: { item: Item; compact?: boolean }) {
  if (!item.affixes.length) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1" aria-label={`${item.name}覺醒詞綴`}>
      {item.affixes.map((a) => (
        <span key={a.id}
          className={`rounded-md border px-1.5 py-0.5 font-bold ${compact ? "text-[10px]" : "text-[11px]"}`}
          style={{
            color: AFFIX_SCHOOL_STYLE[a.school] ?? "#ffd75e",
            borderColor: `${AFFIX_SCHOOL_STYLE[a.school] ?? "#ffd75e"}88`,
            background: "rgba(0,0,0,0.35)",
          }}>
          ✦ {a.label}・{affixEffectText(a)}
        </span>
      ))}
    </span>
  );
}
const displayName = (i: Item) => `${i.name}${evoStageOf(i) > 0 ? `・進化${evoStageOf(i)}階` : ""}${i.level > 0 ? ` +${i.level}${i.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}` : ""}`;
const REPAIR_COST: Record<string, number> = { "凡品": 5, "靈品": 10, "寶品": 30, "仙品": 80, "神品": 200 };
const repairCostOf = (state: GameState, i: Item) =>
  Math.max(0, i.maxDurability - i.durability) * (REPAIR_COST[i.rarity] ?? 30) * (1 + majorOf(state.realmIdx));

function DurabilityBar({ item }: { item: Item }) {
  if (item.maxDurability <= 0) return null;
  const pct = Math.max(0, Math.min(100, (item.durability / item.maxDurability) * 100));
  const broken = isBroken(item);
  const low = item.durability <= 1;
  return (
    <span className="mt-1.5 flex items-center gap-1.5" aria-label={`耐久 ${item.durability}/${item.maxDurability}`}>
      <span className="text-[10px] text-[var(--dim)]">耐久</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-black/60">
        <span className={`block h-full rounded-full ${low ? "bg-[var(--danger)]" : "bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"}`}
          style={{ width: `${pct}%` }} />
      </span>
      <span className={`text-[10px] font-bold ${low ? "text-[#ff9a8a]" : "text-[var(--dim)]"}`}>
        {item.durability}/{item.maxDurability}{broken ? "・損壞待修（不會消失）" : low ? "・快損壞，背包可修" : ""}
      </span>
    </span>
  );
}

// 戰力指數膨脹，公式與 server 同步：煉氣百級 → 渡劫京級
// 專屬被動寶物目錄（與 server 同步）：抽卡池抽不到、不佔背包、獲得即永久生效
const EXCLUSIVE_CATALOG = [
  { name: "萬寶樓玲瓏塔", kind: "rep", value: 15, rarity: "寶品", source: "拍賣會限定", passiveLabel: "聲望收益 +15%", powerPct: 0, icon: "🗼" },
  { name: "天機競拍令", kind: "pity", value: 5, rarity: "寶品", source: "拍賣會限定", passiveLabel: "抽卡保底縮短 5 抽", powerPct: 0, icon: "🪙" },
  { name: "落錘定音鼓", kind: "power", value: 10, rarity: "仙品", source: "拍賣會限定", passiveLabel: "戰力 +10%", powerPct: 10, icon: "🥁" },
  { name: "聚寶金蟾", kind: "stones", value: 15, rarity: "仙品", source: "拍賣會限定", passiveLabel: "靈石收益 +15%", powerPct: 0, icon: "🐸" },
  { name: "乾坤拍賣槌", kind: "power", value: 15, rarity: "神品", source: "拍賣會限定", passiveLabel: "戰力 +15%", powerPct: 15, icon: "🔨" },
  { name: "帝王綠靈髓", kind: "cult", value: 10, rarity: "寶品", source: "賭石限定", passiveLabel: "修為收益 +10%", powerPct: 0, icon: "💚" },
  { name: "血玉髓心", kind: "power", value: 5, rarity: "寶品", source: "賭石限定", passiveLabel: "戰力 +5%", powerPct: 5, icon: "❤️" },
  { name: "紫羅蘭玉魄", kind: "cult", value: 15, rarity: "仙品", source: "賭石限定", passiveLabel: "修為收益 +15%", powerPct: 0, icon: "💜" },
  { name: "龍石種翡翠心", kind: "stones", value: 10, rarity: "仙品", source: "賭石限定", passiveLabel: "靈石收益 +10%", powerPct: 0, icon: "🐉" },
] as const;
const passivePowerPct = (state: GameState) => state.protoCollection.reduce((sum, e) =>
  sum + (EXCLUSIVE_CATALOG.find((c) => c.name === e.name)?.powerPct ?? 0) * e.strength * (1 + 0.25 * evoStageOf(e)), 0);
// 被動總覽（與 server passiveTotals 同步）：機緣頁/狀態面板顯示貢獻，不再玩完無感
function passiveTotalsClient(state: GameState) {
  const totals = { power: 0, cult: 0, stones: 0, rep: 0, pity: 0 };
  for (const e of state.protoCollection) {
    const def = EXCLUSIVE_CATALOG.find((c) => c.name === e.name);
    if (def) totals[def.kind] += def.value * e.strength * (1 + 0.25 * evoStageOf(e));
  }
  return totals;
}
const fmtPct = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
type Debut = NonNullable<ApiResponse<typeof api, "settleAuction">["debut"]>;


// ---------- 本命技能（與 server SIGNATURE_SKILLS 同步） ----------
// 築基三選一、12 招三系、獨立按鈕四態（未覺醒/蓄力/可用/終極可用）、
// CD 3 集、進化雙門檻（二階金丹+用滿10、三階元嬰+終極滿3，終極只認決戰）、
// 戰力 +15%/+35%/+70% 獨立乘區、輪迴保留上限+1階或重抽。
const SIGNATURE_SKILLS = [
  { id: "huangtian", name: "荒天囚龍指", school: "爆發系", icon: "👆", imagery: "巨指囚龍、天地成籠", desc: "一指落下，天地囚籠，龍影盤旋鎮壓全場。" },
  { id: "fentian", name: "焚天火蓮印", school: "爆發系", icon: "🪷", imagery: "異火凝蓮、綻放焚天", desc: "數種火焰壓成一朵火蓮，綻放之時焚天煮海。" },
  { id: "duanlang", name: "斷浪焚天尺", school: "爆發系", icon: "📏", imagery: "重尺裂浪、火影壓頂", desc: "一尺斷浪分海，尺影帶火，當頭壓下無可躲。" },
  { id: "bahuang", name: "八荒崩天拳", school: "爆發系", icon: "👊", imagery: "拳勁崩山、八荒震盪", desc: "近身一拳，勁力透體，八荒為之震盪。" },
  { id: "jiuzhuan", name: "九轉燃天變", school: "爆種系", icon: "🔥", imagery: "燃血九轉、氣息節節攀升", desc: "燃燒精血九轉升華，戰力一轉強過一轉。" },
  { id: "shibei", name: "十倍燃血訣", school: "爆種系", icon: "🩸", imagery: "血氣沖霄、十倍爆發", desc: "秘法催動，瞬間爆發十倍戰力，越級如喝水。" },
  { id: "niming", name: "逆命狂化印", school: "爆種系", icon: "😈", imagery: "逆命狂化、魔紋爬滿全身", desc: "逆天改命之印，狂化之後理智與戰力一起燃燒。" },
  { id: "fenhun", name: "焚魂升龍變", school: "爆種系", icon: "🐲", imagery: "焚魂化龍、龍吟震天", desc: "焚燒魂力化身升龍，龍威之下萬獸臣服。" },
  { id: "suodi", name: "縮地成寸步", school: "身法系", icon: "👣", imagery: "一步千里、殘影連成線", desc: "縮地成寸，一步跨出已在千里之外，對手連影子都摸不到。" },
  { id: "kunpeng", name: "鯤鵬扶搖翼", school: "身法系", icon: "🪽", imagery: "鯤鵬展翼、扶搖九萬里", desc: "背生鯤鵬雙翼，扶搖直上，速度與威壓兼備。" },
  { id: "huanying", name: "幻影九重身", school: "身法系", icon: "🌫", imagery: "九重幻影、真假難辨", desc: "身化九重幻影，每一道都像真身，對手打空到崩潰。" },
  { id: "taxing", name: "踏星追月步", school: "身法系", icon: "✨", imagery: "踏星追月、步步生蓮", desc: "踏星辰追明月，步法玄奧，圍觀者只看見流光。" },
] as const;
const signatureDef = (id: string) => SIGNATURE_SKILLS.find((sk) => sk.id === id) ?? null;
const SIGNATURE_POWER_PCT = [0, 15, 35, 70, 100, 140] as const;
const signaturePowerPct = (state: GameState): number => {
  const sk = state.signatureSkill;
  if (!sk?.id || sk.stage < 1) return 0;
  return SIGNATURE_POWER_PCT[Math.min(sk.stage, SIGNATURE_POWER_PCT.length - 1)] ?? 0;
};
const signatureStageName = (stage: number): string =>
  ["未覺醒", "一階", "二階", "三階", "四階", "五階"][Math.min(Math.max(stage, 0), 5)] ?? `${stage}階`;
const signatureMaxStage = (state: GameState) => 3 + Math.max(0, state.signatureSkill.capBonus);
function signatureProgressText(state: GameState): string {
  const sk = state.signatureSkill;
  const major = majorOf(state.realmIdx);
  if (!sk.id) return sk.pendingChoices.length ? "築基已成，三選一待選" : "築基成功後三選一覺醒";
  if (sk.dormant || sk.stage < 1) return `前世本命沉睡中，築基自動覺醒（進化上限 ${signatureMaxStage(state)} 階）`;
  if (sk.stage === 1) return `進化二階：使用 ${Math.min(sk.uses, 10)}/10・需金丹${major >= 2 ? "（已達）" : "（未達）"}`;
  if (sk.stage === 2) return `進化三階：終極 ${Math.min(sk.ultimateSinceStage2, 3)}/3・需元嬰${major >= 3 ? "（已達）" : "（未達）"}`;
  if (sk.stage < signatureMaxStage(state)) {
    const needUlt = sk.stage === 3 ? 6 : 10;
    const needMajor = sk.stage === 3 ? 4 : 5;
    return `進化${signatureStageName(sk.stage + 1)}：終極 ${Math.min(sk.ultimateSinceStage2, needUlt)}/${needUlt}・需${realmMajorName(needMajor)}${major >= needMajor ? "（已達）" : "（未達）"}`;
  }
  return `${signatureStageName(sk.stage)}圓滿（輪迴保留可再 +1 階上限）`;
}
// 本命技觸發判定鏡像（與 server signatureTriggerPlan 同一規則，連發修復）：
// 大事件只決戰集自動終極、突破只演出集自動一次（CD 已好才放）、立威/壓制
// 不自動、宿敵只決戰集（最後登場）自動終極；取消 CD-1 提前逼出；上一集
// 剛觸發過本集不連放。動畫候選與伺服器結算共用此判定，播幾次結算幾次。
function rivalFinalAppearance(state: GameState): boolean {
  const r = state.rival;
  if (!r || r.faceSlaps === 0) return false;
  const heroMajor = majorOf(state.realmIdx);
  const maxMajor = r.archetype === "上界聖女" ? 4 : r.archetype === "仙界仙子" ? 15 : 2;
  return heroMajor > maxMajor
    || (heroMajor === maxMajor && state.realmIdx % LAYERS >= 6)
    || r.faceSlaps >= 5;
}
const rivalUltimateKey = (state: GameState): string => state.rival
  ? `${state.rebirthCount}:${state.rival.generation}:${state.rival.name}` : "";
interface NextSkillContext {
  arcFinale: boolean; rivalFinale: boolean; btPerformance: boolean; ultimate: boolean;
}
function nextSkillContext(state: GameState, opts: { suppressChoice?: boolean } = {}): NextSkillContext {
  const target = state.turn + 1;
  const arc = state.eventArc;
  const arcFinale = Boolean(arc && target >= arc.startTurn
    && target === arc.startTurn + arc.totalStages - 1);
  const bt = state.breakthroughArc;
  // 選壓制蓄勢時下一集是壓制集不是演出集，演出順延、不自動
  const btPerformance = Boolean(!opts.suppressChoice && bt && target === bt.performanceTurn);
  const rivalDue = Boolean(state.rival && target >= state.rival.nextReturnTurn);
  // 突破演出/壓制集宿敵不另佔集（伺服器 rivalDue=false），宿敵決戰不算在此集
  const rivalFinale = Boolean(rivalDue && !btPerformance && !opts.suppressChoice
    && rivalFinalAppearance(state));
  return { arcFinale, rivalFinale, btPerformance, ultimate: arcFinale || rivalFinale };
}
function predictNextSkillTrigger(state: GameState, opts: { suppressChoice?: boolean } = {}):
  { ultimate: boolean; btPerformance: boolean; reason: string } | null {
  const sk = state.signatureSkill;
  const target = state.turn + 1;
  if (!sk.id || sk.stage < 1 || sk.pendingChoices.length) return null;
  if (sk.lastTriggerTurn === target - 1) return null; // 無連續兩集觸發
  const ctx = nextSkillContext(state, opts);
  const cdReady = target >= sk.cooldownReadyTurn;
  if (sk.armed && (sk.awakening || cdReady)) {
    return { ultimate: ctx.ultimate, btPerformance: ctx.btPerformance, reason: sk.awakening ? "awakening" : "armed" };
  }
  if (ctx.arcFinale && !state.eventArc?.skillUltimateFired) {
    return { ultimate: true, btPerformance: ctx.btPerformance, reason: "arc-finale" };
  }
  if (ctx.rivalFinale && sk.lastRivalUltimateKey !== rivalUltimateKey(state)) {
    return { ultimate: true, btPerformance: ctx.btPerformance, reason: "rival-finale" };
  }
  if (ctx.btPerformance && cdReady && !state.breakthroughArc?.skillPerformanceFired) {
    return { ultimate: false, btPerformance: true, reason: "bt-performance" };
  }
  return null;
}
// 下一集不靠手動蓄勢也會自動觸發（決戰/宿敵決戰/突破演出）：以 armed/
// awakening 強制清除的副本判定，與 server signatureAutoPlan 同一規則。
// 自動觸發不可取消（也不需蓄勢），按鈕禁用＋文案講明；一般蓄勢可 toggle 取消。
function predictAutoSkillTrigger(state: GameState, opts: { suppressChoice?: boolean } = {}):
  { ultimate: boolean; btPerformance: boolean; reason: string } | null {
  const clone: GameState = {
    ...state,
    signatureSkill: { ...state.signatureSkill, armed: false, awakening: false },
  };
  return predictNextSkillTrigger(clone, opts);
}
type SignatureUiState = "unawakened" | "charging" | "ready" | "ultimate";
function signatureUiState(state: GameState, opts: { suppressChoice?: boolean } = {}):
  { kind: SignatureUiState; cdRemaining: number; label: string; autoLabel: string } {
  const sk = state.signatureSkill;
  if (!sk.id || sk.stage < 1) return { kind: "unawakened", cdRemaining: 0, label: "未覺醒", autoLabel: "" };
  const cdRemaining = Math.max(0, sk.cooldownReadyTurn - (state.turn + 1));
  const ctx = nextSkillContext(state, opts);
  const plan = predictNextSkillTrigger(state, opts);
  // 終極可用態只在下一集真的會自動終極/演出時亮（決戰強制或演出 CD 已好），
  // 立威/壓制/連戰非決戰不再誤亮；CD 中決戰照樣自動，標籤照亮但不可點按
  if (ctx.ultimate && plan) return { kind: "ultimate", cdRemaining, label: "終極可用", autoLabel: "下一集決戰自動終極" };
  if (ctx.btPerformance && plan) return { kind: "ultimate", cdRemaining, label: "演出自動", autoLabel: "下一集突破演出自動觸發" };
  if (cdRemaining > 0) return { kind: "charging", cdRemaining, label: "蓄力中", autoLabel: "" };
  return { kind: "ready", cdRemaining: 0, label: "可用", autoLabel: "" };
}

// ---------- 觸發動畫仲裁（戰前準備結束→拍賣/切石後→進下一集前，只播 1 個） ----------
// 優先序：終極技能 > 三階道具使用 > 一般技能；同優先度（多個三階道具）
// 加權抽選：未播過的新三階權重 4、舊的 1，且避開近 2 次播過的（全避無可避才放行）。
// 其餘同時觸發者不連播，動畫面板一行字列出。物品進化動畫不在此列（背包已有）。
type TriggerKind = "ultimate" | "item" | "skill";
interface TriggerCandidate {
  key: string; kind: TriggerKind; label: string; icon: string; color: string;
  sub: string; imagery: string; skillId: string; isNew: boolean;
}
interface TriggerAnimResult { winner: TriggerCandidate; others: TriggerCandidate[] }
const TRIGGER_RANK: Record<TriggerKind, number> = { ultimate: 3, item: 2, skill: 1 };
function arbitrateTriggers(
  candidates: TriggerCandidate[], recentKeys: string[], rng: () => number = Math.random,
): TriggerAnimResult | null {
  if (!candidates.length) return null;
  const topRank = Math.max(...candidates.map((c) => TRIGGER_RANK[c.kind]));
  const top = candidates.filter((c) => TRIGGER_RANK[c.kind] === topRank);
  let winner = top[0] as TriggerCandidate;
  if (top.length > 1) {
    const recent = recentKeys.slice(-2);
    const fresh = top.filter((c) => !recent.includes(c.key));
    const pool = fresh.length ? fresh : top;
    const weights = pool.map((c) => (c.isNew ? 4 : 1));
    let roll = rng() * weights.reduce((s, w) => s + w, 0);
    winner = pool[pool.length - 1] as TriggerCandidate;
    for (let i = 0; i < pool.length; i++) {
      roll -= weights[i] ?? 1;
      if (roll < 0) { winner = pool[i] as TriggerCandidate; break; }
    }
  }
  return { winner, others: candidates.filter((c) => c !== winner) };
}
const loadStringList = (key: string): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
};
// 本集推進將觸發的候選：技能（手動蓄勢/覺醒，或決戰/突破演出自動，判定
// 與 server signatureTriggerPlan 同步，動畫與結算一致）＋戰前準備選用的三階道具
function collectTriggerCandidates(state: GameState, prepItemIds: string[],
  opts: { suppressChoice?: boolean } = {}): TriggerCandidate[] {
  const out: TriggerCandidate[] = [];
  const sk = state.signatureSkill;
  const def = signatureDef(sk.id);
  if (def && sk.stage >= 1 && !sk.pendingChoices.length) {
    // 與伺服器結算同一判定：決戰/演出自動、手動蓄勢、CD/弧旗標/連發守衛
    const plan = predictNextSkillTrigger(state, opts);
    if (plan) {
      // 突破演出集展現三階終極形態，仲裁位階比照終極（優先序不變）；
      // 進化終極計數仍只認決戰，結算端 plan.ultimate 區分
      const ultimateKind = plan.ultimate || plan.btPerformance;
      out.push({
        key: `skill:${def.id}`, kind: ultimateKind ? "ultimate" : "skill",
        label: def.name, icon: def.icon,
        color: def.school === "爆種系" ? "#ff9a8a" : def.school === "身法系" ? "#3fd8c7" : "#ffd75e",
        sub: plan.ultimate
          ? `本命終極技・${signatureStageName(sk.stage)}・${def.school}`
          : plan.btPerformance ? `突破演出・本命技・${signatureStageName(sk.stage)}・${def.school}`
          : sk.awakening ? `本命技覺醒・${signatureStageName(sk.stage)}・${def.school}`
          : `本命技・${signatureStageName(sk.stage)}・${def.school}`,
        imagery: def.imagery, skillId: def.id, isNew: false,
      });
    }
  }
  const playedStage2 = loadStringList("trigger-anim-played-stage2");
  for (const id of prepItemIds) {
    const item = state.inventory.find((i) => i.id === id);
    if (!item || evoStageOf(item) < 2) continue;
    const chain = evoChainFor(item.baseName || item.name);
    out.push({
      key: `item:${item.id}`, kind: "item",
      label: chain?.forms[2] ?? item.name, icon: chain?.icon ?? "✨",
      color: (RARITY_STYLE[item.rarity] ?? RARITY_STYLE["寶品"] as { text: string }).text,
      sub: `${item.rarity}・${item.type}・三階終極形態祭出`,
      imagery: item.desc, skillId: "", isNew: !playedStage2.includes(item.id),
    });
  }
  return out;
}
// 12 招各一動畫母題（圖示動作＋粒子＋配色，參考神品進化光柱/射線/逐字）
const SKILL_MOTIFS: Record<string, { cls: string; particles: string; hue: string }> = {
  huangtian: { cls: "motif-finger", particles: "🐉", hue: "rgba(255,200,60,0.55)" },
  fentian: { cls: "motif-lotus", particles: "🔥", hue: "rgba(255,120,60,0.55)" },
  duanlang: { cls: "motif-slash", particles: "🌊", hue: "rgba(90,180,255,0.5)" },
  bahuang: { cls: "motif-punch", particles: "💥", hue: "rgba(255,170,80,0.55)" },
  jiuzhuan: { cls: "motif-spiral", particles: "🔥", hue: "rgba(255,80,50,0.55)" },
  shibei: { cls: "motif-surge", particles: "🩸", hue: "rgba(224,40,60,0.55)" },
  niming: { cls: "motif-demon", particles: "😈", hue: "rgba(170,90,255,0.55)" },
  fenhun: { cls: "motif-dragon", particles: "🐲", hue: "rgba(255,160,60,0.55)" },
  suodi: { cls: "motif-steps", particles: "👣", hue: "rgba(63,216,199,0.5)" },
  kunpeng: { cls: "motif-wings", particles: "🪶", hue: "rgba(120,220,255,0.5)" },
  huanying: { cls: "motif-ghost", particles: "🌫", hue: "rgba(180,200,230,0.5)" },
  taxing: { cls: "motif-stars", particles: "⭐", hue: "rgba(255,230,150,0.55)" },
};

function powerOf(state: GameState): number {
  const major = majorOf(state.realmIdx);
  const layer = state.realmIdx % LAYERS;
  const equip = state.inventory.reduce((s, i) =>
    s + ((isDurableType(i.type) && !isBroken(i)) || i.type === "體質" ? effPower(i) : 0), 0);
  const pow50 = Math.pow(50, Math.min(major, 60));
  return Math.floor((100 * pow50 * (1 + layer * 0.4 + state.cultivation / (CULT_THRESHOLD * 2.5)) + equip * pow50) * (1 + state.powerBonusPct / 100) * (1 + passivePowerPct(state) / 100) * (1 + signaturePowerPct(state) / 100)); // 本命技獨立乘區
}
function formatPower(v: number): string {
  const units: [number, string][] = [[1e52, "極"], [1e48, "載"], [1e44, "正"], [1e40, "澗"], [1e36, "溝"], [1e32, "穰"], [1e28, "秭"], [1e24, "𥝱"], [1e20, "垓"], [1e16, "京"], [1e12, "兆"], [1e8, "億"], [1e4, "萬"]];
  for (const [base, unit] of units) {
    if (v >= base) return `${(v / base).toFixed(2).replace(/\.?0+$/, "")}${unit}`;
  }
  return `${Math.floor(v)}`;
}
function medianMs(arr: number[]): number {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}
// 收斂式單預生成：莽/穩/騷不分叉劇情，開頭風格句由前端模板插入（不重跑模型）
const STYLE_OPENERS: Record<string, string[]> = {
  "莽": [
    "你一步踏出，氣息轟然炸開：「廢話少說，要打就打！」",
    "你冷笑一聲迎面而上：「就憑你，也配在我面前叫囂？」",
    "你袖袍一甩，當眾放話：「今天就讓你們看看，什麼叫打臉！」",
  ],
  "穩": [
    "你不動聲色退後半步，眼底精光一閃——早已布局妥當。",
    "你垂眸斂息，看似退讓，實則把每一步都算進了掌心。",
    "你微微一笑不爭口舌，悶聲把好處先攥進了手裡。",
  ],
  "騷": [
    "你忽然咧嘴一笑，反手就是一招誰也沒料到的騷操作。",
    "你掏了掏耳朵，一臉無辜：「啊？你剛剛說什麼來著？」",
    "你打了個哈欠，隨手一指——全場的目光都被你帶偏了。",
  ],
};
function styleOpener(state: GameState): string | null {
  // 壓制集有專屬文案池，不再疊日常集的「你選了…說到做到」固定模板句
  const arc = state.breakthroughArc;
  if (arc?.stage === "choice" && state.turn === arc.choiceTurn
    && arc.suppressCount > 0 && state.lastChoiceLabel.startsWith("壓制蓄勢")) return null;
  const pool = STYLE_OPENERS[state.lastChoiceStyle];
  if (!pool || !state.lastChoiceLabel) return null;
  const line = pool[state.turn % pool.length] ?? pool[0] ?? "";
  const thrill = state.lastChoiceThrill ? `，打的就是「${state.lastChoiceThrill}」` : "";
  return `你選了「${state.lastChoiceLabel}」${thrill}，說到做到。${line}`;
}
const pickRandom = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)] ?? (arr[0] as T);

const SURNAMES = ["林", "葉", "蕭", "楚", "沈", "陸", "顧", "蘇", "江", "秦"];
const GIVEN = ["凡", "澈", "塵", "玄", "逸", "寒", "九", "長生", "無忌", "天行", "青冥", "歸塵"];
const randomName = () => `${pickRandom(SURNAMES)}${pickRandom(GIVEN)}`;

type Tab = "story" | "bag" | "tasks" | "log";
type StoryEventKind = "auction" | "stone";
interface PrefetchSnap { startedAt: number; readyAt: number | null; promise: Promise<unknown>; episodeReadyAt?: number | null }
// 緩存空窗修復（前端可見性與重試）：下一集推演狀態以緩存實物為準
// （pregen 已備/btBuffer 演出集已備），prefetchStatus ready 只認本集；
// prefetch 回 ready:false/失敗以退避自動重觸發補備（共 4 次封頂），
// 返回準備/迎劫取消時 idle 立刻重觸發，不停在空窗乾等。
const PREFETCH_RETRY_DELAYS_MS = [2500, 6000, 15000, 30000];
type PrefetchStatus = "idle" | "generating" | "ready";
function nextEpisodeReady(
  state: GameState, status: PrefetchStatus, statusTurn: number | null,
): boolean {
  if (state.pregen?.turn === state.turn) return true;
  const arc = state.breakthroughArc;
  if (state.btBuffer && arc
    && state.btBuffer.fromRealmIdx === arc.fromRealmIdx
    && state.btBuffer.toRealmIdx === arc.toRealmIdx) return true;
  return status === "ready" && statusTurn === state.turn;
}

export function App() {
  const queryClient = useQueryClient();
  const game = useQuery({ queryKey: ["game"], queryFn: () => api.getGame({}) });
  const [tab, setTab] = useState<Tab>("story");
  const [toast, setToast] = useState("");
  const [drawn, setDrawn] = useState<Item[] | null>(null);
  const [drawCopied, setDrawCopied] = useState(false);
  const [drawModalOpen, setDrawModalOpen] = useState(false);
  const [drawNotices, setDrawNotices] = useState<string[]>([]);
  const [drawSummary, setDrawSummary] = useState<DrawSummary | null>(null);
  const [prepDrawLog, setPrepDrawLog] = useState<Item[]>([]);
  const [inherited, setInherited] = useState<string | null>(null);
  const [pendingChoice, setPendingChoice] = useState<string | null>(null);
  // 開局序章：取名後立刻顯示背景故事，第一章在背景生成，讀完點繼續
  const [showPrologue, setShowPrologue] = useState(false);
  const [openingStatus, setOpeningStatus] = useState<"idle" | "generating" | "ready" | "error">("idle");
  const [prologueShownMs, setPrologueShownMs] = useState<number | null>(null);
  const [openingReadyMs, setOpeningReadyMs] = useState<number | null>(null);
  const beginT0Ref = useRef<number | null>(null);
  const openingKeyRef = useRef<string>("");
  const [prepIndex, setPrepIndex] = useState<number | null>(null);
  const [prepItemIds, setPrepItemIds] = useState<string[]>([]);
  const [prepDrawnNames, setPrepDrawnNames] = useState<string[]>([]);
  const [lastElapsed, setLastElapsed] = useState<number | null>(null);
  const [tribResult, setTribResult] = useState<ApiResponse<typeof api, "resolveTribulation">["result"] | null>(null);
  // 雷劫互動先行：演出集推進當下先開雷劫彈窗遮住立威集生成，不露生成等待頁；
  // 抵擋若比伺服器回傳先完成，結算排隊等真待渡狀態到齊再送出
  const [tribIncoming, setTribIncoming] = useState(false);
  const queuedTribResolveRef = useRef<{ method: "hard" | "artifact" | "pill"; timingScore: number; perfectCount: number } | null>(null);
  // 雷劫分頁守衛（2026-12-27 誤觸修復）：彈窗僅劇情頁且不在戰前準備時開啟；
  // gather/選法階段可返回準備（tribDeferred），背包/其他分頁只顯示待渡徽章
  // +toast，回劇情頁點徽章/推進鈕才開。結算不丟：pendingTribulation 在
  // 伺服器、排隊結算在 queuedTribResolveRef，返回準備都不清掉。
  const [tribDeferred, setTribDeferred] = useState(false);
  const tribDeferredRef = useRef(false);
  const tribPrepIndexRef = useRef<number | null>(null); // 迎劫推進前的準備選項，返回準備/推進失敗時還原
  // 結算失敗不死局：錯誤顯示在彈窗內＋重試結算（同 method/分數重送，
  // 伺服器冪等回同一份快照），不需重整
  const [tribResolveError, setTribResolveError] = useState<string | null>(null);
  const lastTribResolveArgsRef = useRef<{ method: "hard" | "artifact" | "pill"; timingScore: number; perfectCount: number } | null>(null);
  const tribToastKeyRef = useRef("");
  const [evolutionResult, setEvolutionResult] = useState<EvolutionResult | null>(null);
  const [breakthroughAnim, setBreakthroughAnim] = useState<{ realmIdx: number; layers: number } | null>(null);
  const prevRealmRef = useRef<number | null>(null);
  // 收斂式單預生成：劇情一顯示就在背景推演下一集單一主線，推進時直接命中
  const prefetchRef = useRef<{ turn: number; promise: Promise<unknown>; startedAt: number; readyAt: number | null; settled: boolean } | null>(null);
  const [waitingPrefetch, setWaitingPrefetch] = useState(false);
  const [prefetchStatus, setPrefetchStatus] = useState<PrefetchStatus>("idle");
  const [prefetchTurn, setPrefetchTurn] = useState<number | null>(null);
  const prefetchRetryRef = useRef<{ turn: number; attempts: number; timer: number | undefined }>(
    { turn: -1, attempts: 0, timer: undefined });
  const gameTurnRef = useRef<number | null>(null);
  const gamePlayingRef = useRef(false);
  const advanceT0Ref = useRef<number | null>(null);
  // 劇情觸發機緣：推進當下開啟的拍賣/賭石彈窗（snapshot 固定競拍當下餘額/排程）
  const [storyEvent, setStoryEvent] = useState<{ kind: StoryEventKind; snapshot: GameState; snap: PrefetchSnap } | null>(null);
  // 觸發動畫（技能/三階道具仲裁只播 1 個）：與劇情生成重疊播放、不串行加等待；
  // 有拍賣/切石時先擱置，機緣結束、正式進下一集前才播
  const [triggerAnim, setTriggerAnim] = useState<(TriggerAnimResult & { startedAt: number }) | null>(null);
  const [advanceDone, setAdvanceDone] = useState(true);
  const pendingAnimRef = useRef<TriggerAnimResult | null>(null);
  const advancePromiseRef = useRef<Promise<unknown> | null>(null);
  const deferredEventRef = useRef<Record<StoryEventKind, number>>({ auction: 0, stone: 0 });
  const eventSettleFailedRef = useRef(false);
  const tribSnapRef = useRef<{ startedAt: number; snap: PrefetchSnap | null } | null>(null);
  const prevTribRef = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);

  const showToast = (msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), Math.min(8000, 3200 + msg.length * 45));
  };
  const setTribDeferredBoth = (v: boolean) => { tribDeferredRef.current = v; setTribDeferred(v); };
  // 預生成狀態重置（開局/放棄/重生）：清在途標記與重試計時，不留舊集狀態
  function resetPrefetch() {
    prefetchRef.current = null;
    setPrefetchStatus("idle");
    setPrefetchTurn(null);
    window.clearTimeout(prefetchRetryRef.current.timer);
    prefetchRetryRef.current = { turn: -1, attempts: 0, timer: undefined };
  }

  const scrollTop = () => {
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    window.setTimeout(() => window.scrollTo({ top: 0 }), 60);
  };
  const setState = (state: GameState) => {
    queryClient.setQueryData<GameData>(["game"], (old) => ({ state, log: old?.log ?? [], shop: old?.shop ?? [] }));
    void queryClient.invalidateQueries({ queryKey: ["game"] });
  };
  const onErr = (e: unknown) => { sfx.error(); showToast(e instanceof Error ? e.message : "系統出錯，請再試一次"); };

  // 背景生成第一章：用戶讀序章時就跑，好了只更新狀態不搶畫面；
  // state 更新後預生成 effect 會接著備第二集（與閱讀平行，不串行阻塞）
  const fireOpening = (key: string) => {
    if (openingKeyRef.current === key) return;
    openingKeyRef.current = key;
    setOpeningStatus("generating");
    api.generateOpening({})
      .then((r) => {
        setState(r.state);
        setOpeningStatus("ready");
        if (beginT0Ref.current) setOpeningReadyMs(Date.now() - beginT0Ref.current);
        if (r.usedFallback) showToast("系統推演逾時，先用備用劇情推進");
      })
      .catch(() => { openingKeyRef.current = ""; setOpeningStatus("error"); });
  };
  const start = useMutation({
    mutationFn: (args: { name: string; origin: (typeof ORIGINS)[number]; systemType: (typeof SYSTEMS)[number]; inheritedTalent: string | null }) =>
      api.beginGame(args),
    onSuccess: (r) => {
      // 序章立刻顯示（量測取名到顯示秒數），第一章同時背景生成
      resetPrefetch();
      setState(r.state); setTab("story"); setDrawn(null); setLastElapsed(null);
      setShowPrologue(true); setOpeningReadyMs(null);
      if (beginT0Ref.current) setPrologueShownMs(Date.now() - beginT0Ref.current);
      scrollTop();
      fireOpening(`${r.state.name}-prologue`);
    },
    onError: onErr,
  });
  const choose = useMutation({
    mutationFn: (args: { index: number; prepItemIds: string[]; prepDrawnNames: string[]; waitedMs: number; expectedTurn: number }) => api.chooseOption(args),
    onSuccess: (r) => {
      sfx.episode();
      setAdvanceDone(true);
      setState(r.state); setPendingChoice(null);
      setLastElapsed(advanceT0Ref.current ? Date.now() - advanceT0Ref.current : r.elapsedMs);
      advanceT0Ref.current = null;
      setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]);
      // 用戶已在 gather 返回準備/切去背包：不搶畫面、不清準備，待渡徽章提示，
      // 回劇情頁點徽章/迎劫鈕才開彈窗；否則照舊回劇情頁接棒雷劫彈窗
      if (tribDeferredRef.current && r.state.pendingTribulation) {
        if (r.notices.length) showToast(r.notices.join("；"));
      } else {
        setPrepIndex(null); setTab("story"); scrollTop();
        if (r.notices.length) showToast(r.notices.join("；"));
        else if (r.usedFallback) showToast("系統推演逾時，先用備用劇情推進");
      }
      // 真待渡狀態到齊，雷劫彈窗由合成狀態無縫接棒（同元件不重掛、抵擋進度保留）；
      // 若回來沒有待渡（異常），清掉排隊結算，免得下次雷劫誤送舊分數
      if (!r.state.pendingTribulation) queuedTribResolveRef.current = null;
      setTribIncoming(false);
    },
    onError: (e) => {
      setPendingChoice(null);
      setAdvanceDone(true); setTriggerAnim(null); pendingAnimRef.current = null;
      setTribIncoming(false);
      queuedTribResolveRef.current = null;
      // 迎劫推進失敗：還原戰前準備（選項/道具選擇都還在），可再準備後重迎
      if (tribPrepIndexRef.current !== null) {
        setPrepIndex(tribPrepIndexRef.current);
        setTribDeferredBoth(false);
        setTab("story");
      }
      onErr(e);
    },
  });
  const resolveTrib = useMutation({
    mutationFn: (args: { method: "hard" | "artifact" | "pill"; timingScore: number; perfectCount: number }) =>
      api.resolveTribulation(args),
    onSuccess: (r) => {
      // 渡劫成功有專屬演出，抑制小層突破動畫重複觸發（演出互斥：清掉排隊中的小層動畫，防大境界演出後補播）
      prevRealmRef.current = r.state.realmIdx;
      setBreakthroughAnim(null);
      setState(r.state);
      setTribResult(r.result);
      setTribResolveError(null);
      setTribDeferredBoth(false);
      tribPrepIndexRef.current = null;
      if (tribSnapRef.current) {
        tribSnapRef.current = null;
      }
      if (r.notices.length) showToast(r.notices.join("；"));
    },
    // 結算失敗不死局：錯誤留彈窗內顯示＋重試結算（同 method/分數重送冪等），
    // 不跳 toast 蓋掉彈窗、不需重整
    onError: (e) => {
      sfx.error();
      setTribResolveError(e instanceof Error ? e.message : "結算失敗，請重試結算");
    },
  });
  // 送出/重送結算的唯一入口：記住同組參數，失敗重試與逾時重新確認都重送同一組
  const submitTribResolve = (args: { method: "hard" | "artifact" | "pill"; timingScore: number; perfectCount: number }) => {
    lastTribResolveArgsRef.current = args;
    setTribResolveError(null);
    resolveTrib.mutate(args);
  };
  const retryTribResolve = () => {
    const args = lastTribResolveArgsRef.current;
    if (args && !resolveTrib.isPending) submitTribResolve(args);
  };
  // 排隊逾時 45 秒「重新確認狀態」：重抓存檔對帳——待渡還在就（重）送結算、
  // 已結算就以伺服器快照還原成功演出、結算送出中只對帳不重送，永不重複發獎
  const recheckTribStatus = async () => {
    try {
      const r = await game.refetch();
      const s = r.data?.state ?? null;
      if (!s) { showToast("⚡ 重新確認失敗：存檔讀不到，稍後再試"); return; }
      const args = lastTribResolveArgsRef.current;
      if (s.pendingTribulation) {
        if (queuedTribResolveRef.current) {
          const queued = queuedTribResolveRef.current;
          queuedTribResolveRef.current = null;
          setTribIncoming(false);
          submitTribResolve(queued);
          showToast("⚡ 待渡狀態已確認，結算送出中");
        } else if (args && !resolveTrib.isPending) {
          submitTribResolve(args);
          showToast("⚡ 待渡狀態已確認，結算重新送出（同分數，不重複結算）");
        } else {
          showToast("⚡ 待渡狀態已確認，結算仍在送出中，請稍候");
        }
        return;
      }
      const last = s.lastTribulation;
      if (args && last && last.turn === s.turn && last.method === args.method
        && last.timingScore === args.timingScore && last.rewards.length > 0) {
        queuedTribResolveRef.current = null;
        setTribIncoming(false);
        setTribResolveError(null);
        prevRealmRef.current = s.realmIdx;
        setBreakthroughAnim(null);
        setTribResult({
          kind: last.kind, method: last.method, methodLabel: last.methodLabel,
          targetRealm: last.targetRealm, bolts: last.bolts, boltName: last.boltName,
          dangerLabel: last.dangerLabel, timeLabel: last.timeLabel, age: last.age,
          rewardText: last.rewardText, rewards: last.rewards,
          powerBefore: last.powerBefore, powerAfter: last.powerAfter, powerGain: last.powerGain,
          timingScore: last.timingScore,
          timingLabel: last.timingScore >= 85 ? "完美渡劫" : last.timingScore >= 60 ? "穩健渡劫" : "驚險渡劫",
          perfectCount: last.perfectCount,
        });
        showToast("⚡ 已確認：結算其實已入帳，不重複結算");
        return;
      }
      showToast("⚡ 已重新確認：目前沒有待渡雷劫");
    } catch {
      showToast("⚡ 重新確認失敗：連線異常，稍後再試");
    }
  };
  const buy = useMutation({
    mutationFn: (shopId: string) => api.buyShopItem({ shopId }),
    onSuccess: (r) => {
      queryClient.setQueryData<GameData>(["game"], (old) => ({ state: r.state, log: old?.log ?? [], shop: r.shop }));
      showToast(r.message);
    },
    onError: onErr,
  });
  const draw = useMutation({
    mutationFn: (args: { count: 1 | 10 | "all"; payWith: "stones" | "tickets" }) => api.drawCards(args),
    onSuccess: (r) => {
      if (r.drawn.some((c) => c.rarity === "神品" || c.rarity === "仙品")) { sfx.reveal(); vibrate([40, 40, 80]); }
      else sfx.coin();
      setState(r.state); setDrawn(r.drawn); setDrawCopied(r.copied);
      setDrawNotices(r.notices); setDrawSummary(r.summary); setDrawModalOpen(true);
    },
    onError: onErr,
  });
  const useItem = useMutation({
    mutationFn: (itemId: string) => api.useItem({ itemId }),
    onSuccess: (r) => { setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const decompose = useMutation({
    mutationFn: (args: { itemId: string | null; lowRarityBulk: boolean }) => api.decomposeItems(args),
    onSuccess: (r) => { setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const repair = useMutation({
    mutationFn: (itemId: string) => api.repairItem({ itemId }),
    onSuccess: (r) => { setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const rerollAffix = useMutation({
    mutationFn: (args: { itemId: string; affixIndex: number }) => api.rerollAffix(args),
    onSuccess: (r) => { setState(r.state); showToast(r.message); sfx.reveal(); },
    onError: onErr,
  });
  const evolve = useMutation({
    mutationFn: (args: { targetKind: "item" | "passive"; itemId: string | null; passiveName: string | null; expectedStage: number }) =>
      api.evolveItem(args),
    onSuccess: (r) => { setState(r.state); setEvolutionResult(r.evolution); },
    onError: onErr,
  });
  const useAll = useMutation({
    mutationFn: () => api.useAllConsumables({}),
    onSuccess: (r) => { setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const setAutoUse = useMutation({
    mutationFn: (enabled: boolean) => api.setAutoUse({ enabled }),
    onSuccess: (r) => { setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const settleAuction = useMutation({
    mutationFn: (args: { result: "win" | "rob" | "fold"; finalPrice: number }) => api.settleAuction(args),
    onSuccess: (r) => setState(r.state),
    onError: onErr,
  });
  const settleStone = useMutation({
    mutationFn: (args: {
      tier: number; clueScore: number;
      windowSignal: "green" | "fog" | "white" | "crack";
      depth: "stop1" | "stop2" | "full";
      secondSignal: "full-green" | "extend" | "broken" | null;
    }) => api.settleStone(args),
    onSuccess: (r) => setState(r.state),
    onError: onErr,
  });
  const abandon = useMutation({
    mutationFn: () => api.abandonGame({}),
    onSuccess: () => {
      resetPrefetch(); setLastElapsed(null);
      setShowPrologue(false); setOpeningStatus("idle"); openingKeyRef.current = "";
      setPrologueShownMs(null); setOpeningReadyMs(null); beginT0Ref.current = null;
      queryClient.setQueryData<GameData>(["game"], { state: null, log: [], shop: [] });
      setDrawn(null); setTab("story"); setTribResult(null); setBreakthroughAnim(null);
      setTribIncoming(false); setTribDeferredBoth(false); setTribResolveError(null); tribPrepIndexRef.current = null; queuedTribResolveRef.current = null;
    },
    onError: onErr,
  });

  const ascension = useMutation({
    mutationFn: (args: { choice: "continue" | "rebirth"; mode?: RebirthMode; origin?: string | null; systemType?: string | null; skillChoice?: "retain" | "redraw" }) =>
      api.ascensionChoice({ choice: args.choice, mode: args.mode ?? "original", origin: args.origin ?? null, systemType: args.systemType ?? null, skillChoice: args.skillChoice ?? "retain" }),
    onSuccess: (r, args) => {
      showToast(r.message);
      if (args.choice === "rebirth") {
        resetPrefetch();
        setState(r.state); setTab("story"); setDrawn(null); setLastElapsed(null);
        setTribResult(null); setBreakthroughAnim(null);
        setTribIncoming(false); setTribDeferredBoth(false); setTribResolveError(null); tribPrepIndexRef.current = null; queuedTribResolveRef.current = null;
        setShowPrologue(true); setOpeningReadyMs(null);
        openingKeyRef.current = "";
        scrollTop();
        fireOpening(`${r.state.name}-rebirth-${Date.now()}`);
      } else {
        // 繼續修仙：同步境界基準並清小層動畫，防飛升演出後補播過期小境界動畫
        prevRealmRef.current = r.state.realmIdx;
        setBreakthroughAnim(null);
        setState(r.state);
      }
    },
    onError: onErr,
  });

  const chooseSkill = useMutation({
    mutationFn: (skillId: string) => api.chooseSignatureSkill({ skillId }),
    onSuccess: (r) => { sfx.reveal(); vibrate([40, 40, 80]); setState(r.state); showToast(r.message); },
    onError: onErr,
  });
  const armSkill = useMutation({
    // toggle：未蓄勢點按蓄勢、已蓄勢再點取消（不扣 CD 不計次、種子失效）；
    // suppressChoice 告知伺服器下一集是壓制集、演出自動順延可取消
    mutationFn: (suppressChoice: boolean) => api.armSignatureSkill({ suppressChoice }),
    onSuccess: (r) => { sfx.success(); setState(r.state); showToast(r.message); },
    onError: onErr,
  });

  const busy = choose.isPending || waitingPrefetch;

  // 全域音效委派（分級不吵）：一般按鈕極輕 tap；切頁/選項/推進/抽卡/購買各有專屬音；
  // 演出彈窗（拍賣/賭石/渡劫/登場）自帶聲光，標 data-sfx-zone="custom" 跳過委派避免疊音。
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      const el = (ev.target as HTMLElement | null)?.closest?.("button, summary, [role='button']") as HTMLElement | null;
      if (!el || el.hasAttribute("disabled") || el.closest("[data-sfx-zone='custom']")) return;
      const tier = el.dataset.sfx;
      if (tier === "none") return;
      const label = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`;
      if (tier === "advance" || /推進|下一集|出發|繼續修仙|進入劇情/.test(label)) sfx.advance();
      else if (tier === "draw" || /抽完|十抽|單抽|抽卡|抽獎/.test(label)) sfx.draw();
      else if (/選項\d/.test(label)) sfx.select();
      else if (/^(劇情|背包|機緣|任務|紀錄)$/.test((el.getAttribute("aria-label") ?? "").trim())) sfx.tab();
      else if (/購買|買下|領取|領獎/.test(label)) sfx.coin();
      else if (/放棄|確認放棄/.test(label)) sfx.warn();
      else if (/使用|服用|修復|分解|一鍵/.test(label)) sfx.success();
      else sfx.tap();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const prefetchSnap = (): PrefetchSnap | null => {
    const pf = prefetchRef.current;
    return pf ? { startedAt: pf.startedAt, readyAt: pf.readyAt, promise: pf.promise } : null;
  };

  const gameState = game.data?.state ?? null;
  const gameTurn = gameState?.turn ?? null;
  // 渡劫待渡期間也預生成下一集（伺服器以渡劫成功為前提寫）：渡劫互動遮住生成等待
  // 壓制三次壓滿的契機集只剩當場/閉關兩選項，照樣預生成演出集
  const gamePlaying = gameState?.status === "playing" && gameState.options.length >= 2;
  gameTurnRef.current = gameTurn;
  gamePlayingRef.current = gamePlaying;
  // 背景補備唯一入口：同集在途不重發（伺服器 in-flight 去重兜底）；ready 後
  // 自動續備下下集（待渡/演出期間伺服器照樣續備）；ready:false/失敗退避重試
  function firePrefetch(turn: number, force = false) {
    const existing = prefetchRef.current;
    if (existing && existing.turn === turn && (!existing.settled || !force)) return;
    setPrefetchStatus("generating");
    setPrefetchTurn(turn);
    const entry: { turn: number; promise: Promise<unknown>; startedAt: number; readyAt: number | null; settled: boolean } = {
      turn, startedAt: performance.now(), readyAt: null, settled: false,
      promise: Promise.resolve(null),
    };
    entry.promise = api.prefetchNext({})
      .then((r) => {
        entry.settled = true;
        entry.readyAt = performance.now();
        if (gameTurnRef.current !== turn) return r;
        if (r.ready) {
          setPrefetchStatus("ready");
          prefetchRetryRef.current.attempts = 0;
          // 下一集備好後再往前備一集緩衝（不擋推進，推進只等下一集）；
          // 續備回 ready:false 同樣退避重觸發，不停在空窗
          void api.prefetchNext({})
            .then((r2) => { if (!r2.ready) schedulePrefetchRetry(turn); return r2; })
            .catch(() => { schedulePrefetchRetry(turn); return null; });
        } else {
          setPrefetchStatus("idle");
          schedulePrefetchRetry(turn);
        }
        return r;
      })
      .catch(() => {
        entry.settled = true;
        if (gameTurnRef.current === turn) {
          setPrefetchStatus("idle");
          schedulePrefetchRetry(turn);
        }
        return null;
      });
    prefetchRef.current = entry;
  }
  function schedulePrefetchRetry(turn: number) {
    const retry = prefetchRetryRef.current;
    if (retry.turn !== turn) { retry.turn = turn; retry.attempts = 0; }
    const delay = PREFETCH_RETRY_DELAYS_MS[retry.attempts];
    if (delay === undefined) return; // 退避封頂：返回準備/取消時再手動重觸發
    retry.attempts += 1;
    window.clearTimeout(retry.timer);
    retry.timer = window.setTimeout(() => {
      if (gameTurnRef.current === turn && gamePlayingRef.current) firePrefetch(turn, true);
    }, delay);
  }
  // 返回準備/迎劫取消時 idle 立刻重觸發補備（重置退避，不等計時器）
  function ensurePrefetchOnReturn() {
    const turn = gameTurnRef.current;
    if (turn === null || !gamePlayingRef.current) return;
    const entry = prefetchRef.current;
    if (entry && entry.turn === turn && !entry.settled) return; // 推演中，不重發
    window.clearTimeout(prefetchRetryRef.current.timer);
    prefetchRetryRef.current = { turn, attempts: 0, timer: undefined };
    firePrefetch(turn, true);
  }
  useEffect(() => {
    if (gameTurn === null || !gamePlaying) return;
    if (prefetchRef.current?.turn === gameTurn) return;
    window.clearTimeout(prefetchRetryRef.current.timer);
    prefetchRetryRef.current = { turn: gameTurn, attempts: 0, timer: undefined };
    firePrefetch(gameTurn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameTurn, gamePlaying]);
  // gather 返回準備（prep 開啟）時 idle 自動重觸發：只認進入準備的轉換，
  // 準備中 status 翻 idle 走退避計時，不即時連發生成
  const prepOpenKey = `${prepIndex !== null}|${tribDeferred}`;
  const prevPrepOpenKeyRef = useRef(prepOpenKey);
  useEffect(() => {
    const entered = prepOpenKey !== prevPrepOpenKeyRef.current && prepIndex !== null;
    prevPrepOpenKeyRef.current = prepOpenKey;
    if (entered && prefetchStatus === "idle") ensurePrefetchOnReturn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepOpenKey, prepIndex, prefetchStatus]);

  // 渡劫遮等待量測起點：雷劫出現當下，背景同時預生成下一集（渡劫互動遮生成）
  const pendingTribNow = Boolean(game.data?.state?.pendingTribulation);
  useEffect(() => {
    if (pendingTribNow && !tribSnapRef.current) {
      tribSnapRef.current = { startedAt: performance.now(), snap: prefetchSnap() };
    } else if (pendingTribNow && tribSnapRef.current && !tribSnapRef.current.snap) {
      tribSnapRef.current.snap = prefetchSnap();
    }
    if (!pendingTribNow && !tribResult) tribSnapRef.current = null;
    // 渡劫結束後補備緩衝集（待渡期間已自動續備，這裡兜底 idle 空窗）
    if (prevTribRef.current && !pendingTribNow) ensurePrefetchOnReturn();
    prevTribRef.current = pendingTribNow;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTribNow, prefetchStatus]);

  // 雷劫互動先行時抵擋已完成、結算排隊中：真待渡一到立刻送出結算
  useEffect(() => {
    if (!pendingTribNow || !queuedTribResolveRef.current) return;
    const queued = queuedTribResolveRef.current;
    queuedTribResolveRef.current = null;
    submitTribResolve(queued);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTribNow]);

  // 雷劫彈窗分頁守衛：僅劇情頁且不在戰前準備全屏、且未主動返回準備時開啟；
  // 背包/任務/紀錄分頁只顯示雷劫待渡徽章＋toast（每場雷劫提示一次），
  // 回劇情頁點徽章才開，翻背包永不被雷劫全屏劫持
  const tribActive = Boolean(pendingTribNow || tribResult || tribIncoming);
  const tribVisible = tribActive && tab === "story" && prepIndex === null && !tribDeferred;
  useEffect(() => {
    if (!tribActive || tribResult) { tribToastKeyRef.current = ""; return; }
    if (tribVisible) { tribToastKeyRef.current = ""; return; }
    if (tab === "story") return; // 戰前準備中：徽章/迎劫鈕已提示，不再 toast 打擾翻道具
    const key = `${gameState?.turn ?? 0}-${gameState?.pendingTribulation?.triggeredTurn ?? "incoming"}`;
    if (tribToastKeyRef.current === key) return;
    tribToastKeyRef.current = key;
    showToast("⚡ 雷劫待渡：回劇情頁點「雷劫待渡」徽章迎劫，翻背包不會被打斷");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tribActive, tribVisible, tribResult, tab, gameState?.turn, gameState?.pendingTribulation?.triggeredTurn]);

  // 中途離開再回來：存檔還在序章階段就接著顯示序章、背景補生成第一章
  const needsOpening = Boolean(gameState && !gameState.openingReady);
  useEffect(() => {
    if (!needsOpening || !gameState) return;
    setShowPrologue(true);
    if (!beginT0Ref.current) beginT0Ref.current = Date.now();
    fireOpening(`${gameState.name}-prologue`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsOpening]);

  // 舊存檔凡品自動分解遷移提示（伺服器只回傳一次）
  const decomposeNotice = game.data?.state?.autoDecomposeNotice ?? "";
  const shownNoticeRef = useRef("");
  useEffect(() => {
    if (decomposeNotice && shownNoticeRef.current !== decomposeNotice) {
      shownNoticeRef.current = decomposeNotice;
      showToast(decomposeNotice);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decomposeNotice]);

  // 小層突破全屏動畫：境界上升時觸發（首次載入不播；渡劫成功由 resolveTrib 抑制）
  // 演出互斥（正式版 2026-12-25 修復，第三波合併時恢復）：待渡劫/渡劫演出/
  // 飛升選擇任一存在時清除且不排隊小層動畫，防最高規格演出結束後補播過期小境界動畫。
  const realmIdxNow = game.data?.state?.realmIdx ?? null;
  const ascensionPendingNow = Boolean(game.data?.state?.ascensionChoicePending);
  useEffect(() => {
    if (realmIdxNow === null) { prevRealmRef.current = null; return; }
    const prev = prevRealmRef.current;
    prevRealmRef.current = realmIdxNow;
    if (pendingTribNow || tribResult || ascensionPendingNow || tribIncoming) {
      setBreakthroughAnim(null);
      return;
    }
    if (prev !== null && realmIdxNow > prev && !showPrologue) {
      setBreakthroughAnim({ realmIdx: realmIdxNow, layers: realmIdxNow - prev });
    }
  }, [realmIdxNow, showPrologue, pendingTribNow, tribResult, ascensionPendingNow, tribIncoming]);

  if (game.isPending) {
    return (
      <div className="min-h-screen">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4">
          <div className="spin-slow text-5xl text-[var(--accent)]" aria-hidden>☯</div>
          <p className="text-sm text-[var(--dim)]">系統載入中…</p>
        </div>
      </div>
    );
  }
  if (game.error) {
    return (
      <div className="min-h-screen px-4 pt-16 text-center">
        <p className="text-[var(--danger)]">系統連線失敗</p>
        <button type="button" className="mt-4 rounded-lg border border-[var(--border)] px-5 py-2.5"
          onClick={() => void game.refetch()}>重新連線</button>
      </div>
    );
  }

  const state = game.data?.state ?? null;
  const log = game.data?.log ?? [];
  const bgmScene: BgmScene = busy ? "waiting"
    : !state ? "village"
    : state.pendingTribulation ? "battle"
    : state.breakthroughArc?.stage === "choice" || state.breakthroughArc?.stage === "performance" ? "breakthrough"
    : state.pendingFortune || state.lastDelta?.breakthrough ? "breakthrough"
    : state.route === "魔修" ? "demon"
    : prepIndex !== null ? "battle"
    : /危機|渡劫|心魔|夜襲/.test(state.lastDelta?.eventType ?? "") ? "battle"
    : /打臉|立威|清算|大比|擂台/.test(state.lastDelta?.eventType ?? "") ? "faceslap"
    : "village";

  // 推進劇情：排程集/坊市集先進機緣互動，背後同時推進（chooseOption）＋預生成下一集，
  // 互動結束無縫接劇情——互動遮住生成等待，不再是劇情備好後的手動小遊戲。
  // 結算順序：劇情先入帳、互動後結算，避免兩邊同時寫存檔競態覆寫。
  const handleAdvance = (args: { index: number; prepItemIds: string[]; prepDrawnNames: string[] }) => {
    if (!state || busy) return;
    advanceT0Ref.current = Date.now();
    setPendingChoice(state.options[args.index]?.label ?? null);
    const fromTurn = state.turn;
    const pf = prefetchRef.current;
    // 突破演出集推進＝迎劫：雷劫互動立刻先行遮住立威集生成，不等預生成、
    // 不露生成等待頁（伺服器命中立威緩衝即回，沒命中也在雷劫彈窗後生成）
    const tribNext = state.breakthroughArc?.stage === "performance"
      && state.turn === state.breakthroughArc.performanceTurn
      && state.realmIdx === state.breakthroughArc.fromRealmIdx
      && !state.pendingTribulation;
    if (tribNext) {
      // 已在戰前準備按「迎劫破境」確認：快照準備選項（gather 返回準備/
      // 推進失敗還原用）、離開準備全屏讓雷劫彈窗依守衛開啟
      tribPrepIndexRef.current = args.index;
      setTribDeferredBoth(false);
      setTribResolveError(null);
      lastTribResolveArgsRef.current = null;
      setPrepIndex(null);
      setTribIncoming(true);
    }
    // 壓制集是伺服器模板即時出集（零生成），不吃預生成的突破演出集——
    // 絕不等背景預生成跑完，選了就直接推進（2026-12-25 用戶回報選壓制還跑生成）
    const suppressChoice = state.breakthroughArc?.stage === "choice"
      && state.turn === state.breakthroughArc.choiceTurn
      && args.index === 2 && state.breakthroughArc.suppressCount < 3;
    const run = async () => {
      let waitedMs = 0;
      if (!tribNext && !suppressChoice && pf && pf.turn === fromTurn) {
        setWaitingPrefetch(true);
        const waitStart = Date.now();
        await Promise.race([
          pf.promise,
          new Promise((resolve) => window.setTimeout(resolve, 45000)),
        ]).catch(() => null);
        waitedMs = Date.now() - waitStart;
        setWaitingPrefetch(false);
      }
      return choose.mutateAsync({ ...args, waitedMs, expectedTurn: fromTurn });
    };
    // 觸發動畫仲裁：終極技能 > 三階道具使用 > 一般技能，只播 1 個；技能候選
    // 與伺服器結算同一判定（決戰/演出自動、壓制不自動、CD/弧旗標/連發守衛），
    // 播幾次結算幾次。渡劫集雷劫演出優先，技能動畫延到渡劫結束後播、不吞掉。
    // 歷史/新三階紀錄存本機（避近 2 次、新三階加權）
    const anim = arbitrateTriggers(
      collectTriggerCandidates(state, args.prepItemIds, { suppressChoice }),
      loadStringList("trigger-anim-history"),
    );
    if (anim) {
      const history = [...loadStringList("trigger-anim-history"), anim.winner.key].slice(-10);
      localStorage.setItem("trigger-anim-history", JSON.stringify(history));
      if (anim.winner.kind === "item") {
        const itemId = anim.winner.key.slice("item:".length);
        const played = loadStringList("trigger-anim-played-stage2");
        if (!played.includes(itemId)) {
          localStorage.setItem("trigger-anim-played-stage2", JSON.stringify([...played, itemId].slice(-60)));
        }
      }
    }
    const kind = dueStoryEvent(state, deferredEventRef.current);
    const advancePromise = run();
    advancePromiseRef.current = advancePromise;
    if (tribNext && !kind) {
      // 立威集手動蓄勢/宿敵決戰觸發的動畫延到渡劫演出結束後播，結算照常入帳
      pendingAnimRef.current = anim;
      void advancePromise.catch(() => null);
      return;
    }
    if (!kind) {
      // 無拍賣/切石：動畫與劇情生成同時跑（生成背景進行）；技能動畫播滿 2.5 秒停幀等確認、道具動畫 ≤1.4 秒自動收
      if (anim) { setAdvanceDone(false); setTriggerAnim({ ...anim, startedAt: Date.now() }); }
      void advancePromise.catch(() => null);
      return;
    }
    // 有拍賣/切石：動畫擱置到機緣結束、正式進下一集之前才播
    pendingAnimRef.current = anim;
    eventSettleFailedRef.current = false;
    const snap: PrefetchSnap = {
      startedAt: pf && pf.turn === fromTurn ? pf.startedAt : performance.now(),
      readyAt: null, episodeReadyAt: null, promise: Promise.resolve(null),
    };
    snap.promise = advancePromise.then(async () => {
      snap.episodeReadyAt = performance.now();
      // 推演窗口延伸到下一集預生成備好：互動期間背後一直在生成，遮等待照實量測
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      const pf2 = prefetchRef.current;
      if (pf2 && pf2.turn === fromTurn + 1) {
        await Promise.race([
          pf2.promise,
          new Promise((resolve) => window.setTimeout(resolve, 60000)),
        ]).catch(() => null);
      }
      snap.readyAt = performance.now();
    }).catch(() => {
      snap.episodeReadyAt = performance.now();
      snap.readyAt = performance.now();
    });
    setStoryEvent({ kind, snapshot: state, snap });
  };
  const closeStoryEvent = (kind: StoryEventKind, settled: boolean) => {
    setStoryEvent(null);
    setTab("story"); scrollTop();
    // 拍賣/切石結束、正式進下一集之前：播仲裁勝出的那 1 個觸發動畫（技能 2.5 秒停幀按確認進章節、道具 ≤1.4 秒自動收）；
    // 推進失敗（機緣未結算）就不播，免得對著舊集數放技能
    const anim = pendingAnimRef.current;
    pendingAnimRef.current = null;
    if (anim && !eventSettleFailedRef.current) {
      setAdvanceDone(true);
      setTriggerAnim({ ...anim, startedAt: Date.now() });
    }
    if (!settled || eventSettleFailedRef.current) {
      // 先離開不消失：抑制一次推進，下下次推進再自動進場（存錢/改天再切）
      deferredEventRef.current[kind] = (state?.turn ?? 0) + 1;
      if (!eventSettleFailedRef.current) {
        showToast(kind === "auction"
          ? "🔨 先離開拍賣會——推進一集存錢，之後推進會再自動進場"
          : "🪨 先離開賭石攤——之後推進路過坊市會再自動進攤");
      }
    } else {
      showToast(kind === "auction"
        ? "🔨 競拍結算已注入下一集劇情，推進看承接"
        : "🪨 切石結算已注入下一集劇情，推進看承接");
    }
    eventSettleFailedRef.current = false;
  };
  const settleAfterAdvance = async <T,>(settle: () => Promise<T>): Promise<T> => {
    try {
      await advancePromiseRef.current;
    } catch {
      eventSettleFailedRef.current = true;
      throw new Error("劇情推進失敗，本次機緣未結算——下次推進會再自動進場");
    }
    return settle();
  };
  // 進入雷劫：回劇情頁、離開戰前準備、解除返回準備狀態，彈窗依守衛開啟
  const enterTribulation = () => {
    setTab("story");
    setPrepIndex(null);
    setTribDeferredBoth(false);
    scrollTop();
  };
  // gather/選法階段返回準備：還原迎劫前的準備選項（重載待渡無快照用第一選項），
  // 待渡/排隊結算都不清，準備畫面推進鈕改「迎劫破境」隨時可回來渡
  const returnToPrepFromTrib = () => {
    setTribDeferredBoth(true);
    setTab("story");
    setPrepIndex(tribPrepIndexRef.current ?? 0);
    scrollTop();
    showToast("⚡ 雷劫待渡中：準備好後點「迎劫破境」回來渡，結算不會丟");
  };

  return (
    <div className="min-h-screen">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {busy && !storyEvent && !triggerAnim && !tribIncoming && !pendingChoice?.startsWith("壓制蓄勢") && <WaitingOverlay state={state} pendingChoice={pendingChoice} />}
      {state && !showPrologue && !storyEvent && tribVisible && (
        <TribulationOverlay
          state={state.pendingTribulation || tribResult || !state.breakthroughArc ? state : {
            ...state,
            pendingTribulation: {
              kind: state.breakthroughArc.kind,
              fromRealmIdx: state.breakthroughArc.fromRealmIdx,
              toRealmIdx: state.breakthroughArc.toRealmIdx,
              // 含壓制蓄勢連破，與伺服器 pendingTribulation.targetRealm 一致，接棒不跳字
              targetRealm: realmName(state.breakthroughArc.toRealmIdx
                + Math.min(state.breakthroughArc.suppressCount, 3)),
              overflow: 0, triggeredTurn: state.turn + 1,
              ...tribProfileClient(state.breakthroughArc.toRealmIdx, state.breakthroughArc.kind),
            },
          }}
          result={tribResult}
          // resolving 只代表結算請求真的送出中；立威集還在生成、真待渡未回來
          // （awaitingServer）絕不禁用選法/抵擋——互動先行遮生成，結算排隊送出，
          // 否則進雷劫整段按鈕半透明點不了（2026-12-25 用戶回報卡住）
          resolving={resolveTrib.isPending}
          awaitingServer={tribIncoming && !state.pendingTribulation}
          resolveError={tribResolveError}
          onRetryResolve={retryTribResolve}
          onRecheckStatus={() => void recheckTribStatus()}
          onReturnToPrep={returnToPrepFromTrib}
          onResolve={(method, timingScore, perfectCount) => {
            // 真待渡還沒回來先排隊，choose 回傳後 effect 立刻送出結算；
            // 參數先記下，排隊逾時重新確認/失敗重試都重送同一組
            lastTribResolveArgsRef.current = { method, timingScore, perfectCount };
            setTribResolveError(null);
            if (!state.pendingTribulation) {
              queuedTribResolveRef.current = { method, timingScore, perfectCount };
              return;
            }
            submitTribResolve({ method, timingScore, perfectCount });
          }}
          onClose={() => {
            setTribResult(null); setTribDeferredBoth(false); tribPrepIndexRef.current = null; scrollTop();
            const deferredAnim = pendingAnimRef.current;
            pendingAnimRef.current = null;
            if (deferredAnim) { setAdvanceDone(true); setTriggerAnim({ ...deferredAnim, startedAt: Date.now() }); }
          }}
        />
      )}
      {state && state.ascensionChoicePending && !showPrologue && !storyEvent && !triggerAnim && !state.pendingTribulation && !tribResult && (
        <AscensionChoiceOverlay state={state} busy={ascension.isPending}
          onContinue={() => ascension.mutate({ choice: "continue" })}
          onRebirth={(mode, origin, systemType, skillChoice) => ascension.mutate({ choice: "rebirth", mode, origin, systemType, skillChoice })} />
      )}
      {state && state.signatureSkill.pendingChoices.length > 0 && !showPrologue && !storyEvent && !triggerAnim && !state.pendingTribulation && !tribResult && !tribIncoming && (
        <SignatureChoiceOverlay state={state} busy={chooseSkill.isPending}
          onChoose={(skillId) => chooseSkill.mutate(skillId)} />
      )}
      {breakthroughAnim && state && breakthroughAnim.realmIdx === state.realmIdx && !showPrologue && !storyEvent && !triggerAnim && !state.pendingTribulation && !tribResult && !tribIncoming && !state.ascensionChoicePending && (
        <BreakthroughOverlay
          realmIdx={breakthroughAnim.realmIdx} layers={breakthroughAnim.layers}
          power={powerOf(state)}
          onClose={() => setBreakthroughAnim(null)}
        />
      )}
      {evolutionResult && (
        <EvolutionOverlay evolution={evolutionResult}
          onClose={() => { setEvolutionResult(null); scrollTop(); }} />
      )}
      {drawModalOpen && drawn && drawn.length > 0 && (
        <DrawResultModal drawn={drawn} copied={drawCopied} notices={drawNotices} summary={drawSummary}
          onClose={() => { setDrawModalOpen(false); setDrawn(null); setDrawNotices([]); setDrawCopied(false); setDrawSummary(null); }} />
      )}
      {storyEvent?.kind === "auction" && (
        <AuctionOverlay state={storyEvent.snapshot} settling={settleAuction.isPending}
          snap={storyEvent.snap}
          onSettle={(result, finalPrice) => settleAfterAdvance(async () => {
            const r = await settleAuction.mutateAsync({ result, finalPrice });
            return { message: r.message, itemLabel: r.itemLabel, debut: r.debut, evolution: r.evolution };
          })}
          onClose={(settled) => closeStoryEvent("auction", settled)} />
      )}
      {storyEvent?.kind === "stone" && (
        <StoneOverlay state={storyEvent.snapshot} settling={settleStone.isPending}
          snap={storyEvent.snap}
          onSettle={(args) => settleAfterAdvance(async () => {
            const r = await settleStone.mutateAsync(args);
            return { outcome: r.outcome, message: r.message, itemLabel: r.itemLabel, stonesDelta: r.stonesDelta, debut: r.debut, evolution: r.evolution };
          })}
          onClose={(settled) => closeStoryEvent("stone", settled)} />
      )}
      {triggerAnim && !storyEvent && (
        <TriggerAnimOverlay anim={triggerAnim} episodeReady={advanceDone}
          onClose={() => setTriggerAnim(null)} />
      )}
      {toast && (
        <div className="notice-in fixed inset-x-4 top-safe-offset-4 z-50 mx-auto max-w-md rounded-xl border border-[rgba(232,182,76,0.6)] bg-[#171207] px-4 py-3 text-center text-sm text-[#ffd75e] shadow-lg" role="status">
          {toast}
        </div>
      )}

      <div className="mx-auto w-full max-w-2xl px-4 pt-3">
        <div className="flex items-start justify-end gap-2">
          <SfxToggle />
          <div className="min-w-0 flex-1">
            <BgmControl scene={bgmScene}
              variant={state?.status === "playing" && tab === "log" ? "full" : "toggle"} />
          </div>
        </div>
      </div>
      {!state ? (
        <StartScreen
          inherited={inherited}
          starting={start.isPending}
          onStart={(name, origin, systemType) => {
            beginT0Ref.current = Date.now();
            start.mutate({ name, origin, systemType, inheritedTalent: inherited });
          }}
        />
      ) : showPrologue ? (
        <PrologueScreen
          state={state}
          openingStatus={openingStatus}
          prologueShownMs={prologueShownMs}
          openingReadyMs={openingReadyMs}
          prefetchStatus={prefetchStatus}
          onContinue={() => {
            setShowPrologue(false); setTab("story"); scrollTop();
            const shown = prologueShownMs !== null ? `背景故事 ${(prologueShownMs / 1000).toFixed(1)} 秒顯示` : "";
            const readyMs = Math.max(openingReadyMs ?? 0, state.openingGenMs);
            const ready = readyMs > 0 ? `第一章生成 ${(readyMs / 1000).toFixed(1)} 秒` : "";
            if (shown || ready) showToast([shown, ready].filter(Boolean).join("・"));
          }}
          onRetryOpening={() => fireOpening(`${state.name}-prologue-retry-${Date.now()}`)}
          onAbandon={() => abandon.mutate()}
          abandoning={abandon.isPending}
        />
      ) : (
        <>
          <main className="mx-auto w-full max-w-2xl px-4 pb-28">
            <StatusPanel state={state} onAbandon={() => abandon.mutate()} abandoning={abandon.isPending} />
            {tribActive && !tribVisible && !tribResult && state.status === "playing" && (
              <button type="button" onClick={enterTribulation}
                aria-label="雷劫待渡，回劇情頁迎劫"
                className="notice-in mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[rgba(224,74,58,0.7)] bg-[rgba(224,74,58,0.14)] px-4 py-3 text-sm font-black text-[#ffb0a3]">
                ⚡ 雷劫待渡{state.pendingTribulation ? `・${state.pendingTribulation.kind}・突破至${state.pendingTribulation.targetRealm}` : "・天劫將至"}
                <span className="font-bold text-[var(--dim)]">回劇情頁迎劫 ›</span>
              </button>
            )}
            {state.status !== "playing" ? (
              <EndingScreen
                state={state}
                onInherit={(talent) => { setInherited(talent); abandon.mutate(); }}
                onFresh={() => { setInherited(null); abandon.mutate(); }}
              />
            ) : tab === "story" && prepIndex !== null ? (
              <PrepScreen
                state={state} shop={game.data?.shop ?? []} prepIndex={prepIndex}
                option={state.options[prepIndex]} storyDeferred={deferredEventRef.current}
                prepItemIds={prepItemIds} prepDrawnNames={prepDrawnNames}
                onToggleItem={(id) => setPrepItemIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 3 ? prev : [...prev, id])}
                prepDrawLog={prepDrawLog} drawing={draw.isPending}
                onDraw={(count, payWith) => {
                  draw.mutate({ count, payWith }, {
                    onSuccess: (r) => {
                      setPrepDrawLog((prev) => [...prev, ...r.drawn]);
                      const rank: Record<string, number> = { "神品": 0, "仙品": 1, "寶品": 2, "靈品": 3, "凡品": 4 };
                      const names = r.drawn.filter((c) => !c.autoUsed || c.autoKind === "convert")
                        .sort((a, b) => (rank[a.rarity] ?? 9) - (rank[b.rarity] ?? 9))
                        .slice(0, 3).map((c) => c.name);
                      if (names.length) setPrepDrawnNames((prev) => [...prev, ...names].slice(-3));
                    },
                  });
                }}
                onBuy={(id) => buy.mutate(id)} buying={buy.isPending}
                tribMode={tribActive && !tribResult}
                tribLabel={state.pendingTribulation
                  ? `${state.pendingTribulation.kind}・突破至${state.pendingTribulation.targetRealm}`
                  : state.breakthroughArc ? `${state.breakthroughArc.kind}將至` : "雷劫將至"}
                onBack={() => {
                  setPrepIndex(null); setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]);
                  if (tribActive && !tribResult) setTribDeferredBoth(true);
                }}
                onAdvance={(skip) => {
                  // 雷劫待渡期間準備畫面的推進鈕＝迎劫入口，不送 chooseOption
                  if (tribActive && !tribResult) { enterTribulation(); return; }
                  handleAdvance({
                    index: prepIndex,
                    prepItemIds: skip ? [] : prepItemIds,
                    prepDrawnNames: skip ? [] : prepDrawnNames,
                  });
                }}
                advancing={tribActive && !tribResult ? false : busy}
                onArmSkill={(suppressChoice) => armSkill.mutate(suppressChoice)} armingSkill={armSkill.isPending}
                prefetchStatus={prefetchStatus} prefetchTurn={prefetchTurn}
                onConfirmCancel={ensurePrefetchOnReturn}
              />
            ) : tab === "story" ? (
              <StoryTab state={state} choosing={busy} lastElapsed={lastElapsed} prefetchStatus={prefetchStatus}
                onOpenBag={() => { setTab("bag"); scrollTop(); }}
                onChoose={(i) => { setPrepIndex(i); setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]); }} />
            ) : tab === "bag" ? (
              <BagTab state={state} onUse={(id) => useItem.mutate(id)} using={useItem.isPending}
                onDecomposeOne={(id) => decompose.mutate({ itemId: id, lowRarityBulk: false })}
                decomposing={decompose.isPending}
                onUseAll={() => useAll.mutate()} usingAll={useAll.isPending}
                onToggleAutoUse={(v) => setAutoUse.mutate(v)}
                onRepair={(id) => repair.mutate(id)} repairing={repair.isPending}
                onRerollAffix={(itemId, affixIndex) => rerollAffix.mutate({ itemId, affixIndex })}
                rerolling={rerollAffix.isPending}
                onEvolve={(item) => evolve.mutate({ targetKind: "item", itemId: item.id, passiveName: null, expectedStage: evoStageOf(item) })}
                evolving={evolve.isPending} />
            ) : tab === "tasks" ? (
              <TasksTab state={state} />
            ) : (
              <LogTab log={log} state={state}
                onEvolvePassive={(name, stage) => evolve.mutate({ targetKind: "passive", itemId: null, passiveName: name, expectedStage: stage })}
                evolving={evolve.isPending}
                onRebirth={(mode, origin, systemType, skillChoice) => ascension.mutate({ choice: "rebirth", mode, origin, systemType, skillChoice })} rebirthBusy={ascension.isPending} />
            )}
          </main>
          {state.status === "playing" && !showPrologue && (
            <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[rgba(7,9,13,0.94)] backdrop-blur pb-safe" aria-label="遊戲分頁">
              <div className="mx-auto grid max-w-2xl grid-cols-4">
                {([
                  ["story", "劇情", "📜"],
                  ["bag", "背包", "🎒"],
                  ["tasks", "任務", "🎯"],
                  ["log", "紀錄", "🗂"],
                ] as [Tab, string, string][]).map(([key, label, icon]) => (
                  <button
                    key={key} type="button" aria-label={key === "story" && tribActive && !tribVisible && !tribResult ? "劇情（雷劫待渡）" : label} aria-current={tab === key}
                    onClick={() => { setTab(key); scrollTop(); }}
                    className={`relative flex flex-col items-center gap-0.5 py-2.5 text-xs ${tab === key ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}
                  >
                    <span className="text-lg leading-none" aria-hidden>{icon}</span>
                    {label}
                    {key === "story" && tribActive && !tribVisible && !tribResult && (
                      <span className="absolute right-[18%] top-1 rounded-full bg-[var(--danger)] px-1.5 py-0.5 text-[10px] font-black leading-none text-white" aria-hidden>
                        ⚡待渡
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  );
}


// ---------- BGM：WebAudio 即時合成紅果短劇風格（不嵌入原曲音檔） ----------
type BgmScene = "village" | "faceslap" | "battle" | "breakthrough" | "demon" | "waiting";
const BGM_LABEL: Record<BgmScene, string> = {
  village: "村莊・古風日常",
  faceslap: "反轉・打臉",
  battle: "戰鬥・危機",
  breakthrough: "突破・機緣",
  demon: "魔修・暗黑",
  waiting: "推演・懸念",
};
const BGM_BPM: Record<BgmScene, number> = {
  village: 72, faceslap: 112, battle: 120, breakthrough: 84, demon: 60, waiting: 90,
};

interface BgmEngine {
  ctx: AudioContext;
  master: GainNode;
  timer: number;
  scene: BgmScene;
  pendingScene: BgmScene | null;
  step: number;
  nextTime: number;
  noise: AudioBuffer;
}

function bgmNote(e: BgmEngine, freq: number, time: number, dur: number,
  type: OscillatorType, vol: number, cutoff = 4000) {
  const osc = e.ctx.createOscillator();
  const gain = e.ctx.createGain();
  const filter = e.ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = cutoff;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(vol, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  osc.connect(filter).connect(gain).connect(e.master);
  osc.start(time);
  osc.stop(time + dur + 0.05);
}
function bgmKick(e: BgmEngine, time: number, vol = 0.5) {
  const osc = e.ctx.createOscillator();
  const gain = e.ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(140, time);
  osc.frequency.exponentialRampToValueAtTime(45, time + 0.12);
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
  osc.connect(gain).connect(e.master);
  osc.start(time);
  osc.stop(time + 0.2);
}
function bgmHat(e: BgmEngine, time: number, vol = 0.08) {
  const src = e.ctx.createBufferSource();
  src.buffer = e.noise;
  const filter = e.ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 7000;
  const gain = e.ctx.createGain();
  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
  src.connect(filter).connect(gain).connect(e.master);
  src.start(time);
  src.stop(time + 0.07);
}
function bgmBell(e: BgmEngine, freq: number, time: number, vol = 0.12) {
  bgmNote(e, freq, time, 1.4, "sine", vol, 6000);
  bgmNote(e, freq * 2.76, time, 0.7, "sine", vol * 0.35, 8000);
}

const PENTA = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25, 739.99]; // D 五聲音階
const MINOR_BASS = [110, 110, 130.81, 98]; // A A C G

function bgmScheduleStep(e: BgmEngine, step: number, time: number) {
  const bar = Math.floor(step / 8) % 4;
  const s8 = step % 8;
  switch (e.scene) {
    case "village": {
      // 古風五聲音階撥弦 + 笛感正弦長音，慢速
      const melody = [0, -1, 2, -1, 4, 3, 2, -1, 1, -1, 2, -1, 5, 4, 3, 2,
        0, -1, 2, -1, 4, -1, 6, 5, 4, 3, 2, 1, 2, -1, -1, -1];
      const idx = melody[step % 32] ?? -1;
      if (idx >= 0) bgmNote(e, PENTA[idx] ?? 440, time, 0.55, "triangle", 0.16, 2600);
      if (s8 === 0) bgmNote(e, (PENTA[[0, 3, 4, 2][bar] ?? 0] ?? 440) * 2, time, 2.2, "sine", 0.05, 3200);
      if (s8 === 0) bgmNote(e, [146.83, 196, 220, 164.81][bar] ?? 146.83, time, 2.4, "sine", 0.07, 1200);
      break;
    }
    case "faceslap": {
      // 反轉進行曲：低音弦樂脈衝 + 鼓點漸強
      const root = MINOR_BASS[bar] ?? 110;
      bgmNote(e, root, time, 0.22, "sawtooth", 0.14, 700);
      bgmNote(e, root * 2, time, 0.18, "sawtooth", 0.05, 900);
      if (s8 % 4 === 0) bgmKick(e, time, 0.42);
      if (s8 % 2 === 1) bgmHat(e, time, 0.05 + bar * 0.02);
      if (bar === 3 && s8 >= 4) bgmNote(e, 440 * Math.pow(2, (s8 - 4) / 12), time, 0.3, "square", 0.05, 2400);
      break;
    }
    case "battle": {
      // 120BPM 鼓點低音
      const root = [82.41, 82.41, 98, 73.42][bar] ?? 82.41;
      if (s8 % 2 === 0) bgmKick(e, time, 0.55);
      bgmHat(e, time, s8 % 2 === 1 ? 0.11 : 0.04);
      bgmNote(e, root * (s8 % 4 === 3 ? 1.5 : 1), time, 0.16, "sawtooth", 0.16, 600);
      if (s8 === 0) bgmNote(e, root * 4, time, 0.5, "square", 0.045, 1800);
      break;
    }
    case "breakthrough": {
      // 史詩弦樂上行 + 鐘聲
      const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [261.63, 329.63, 392], [196, 246.94, 293.66]];
      if (s8 === 0) {
        for (const f of chords[bar] ?? chords[0] ?? []) {
          bgmNote(e, f, time, 2.6, "sawtooth", 0.045, 1600);
          bgmNote(e, f * 1.003, time, 2.6, "sawtooth", 0.03, 1600);
        }
        bgmKick(e, time, 0.3);
      }
      const arp = [440, 523.25, 659.25, 880, 659.25, 523.25, 587.33, 783.99];
      bgmBell(e, arp[s8] ?? 440, time, 0.07);
      break;
    }
    case "demon": {
      // 低頻暗黑氛圍：失諧低鳴 + 稀疏魔鐘 + 心跳鼓
      if (s8 === 0) {
        bgmNote(e, 55, time, 3.2, "sawtooth", 0.13, 320);
        bgmNote(e, 55 * 1.01, time, 3.2, "sawtooth", 0.09, 320);
        bgmNote(e, 82.41, time, 3.2, "triangle", 0.08, 500);
        bgmKick(e, time, 0.5);
      }
      if (s8 === 3) bgmKick(e, time, 0.32);
      if (step % 32 === 12) bgmBell(e, 311.13, time, 0.09);
      if (step % 32 === 26) bgmBell(e, 233.08, time, 0.09);
      break;
    }
    case "waiting": {
      // 懸念脈衝
      if (s8 % 4 === 0) bgmKick(e, time, 0.36);
      if (s8 % 4 === 2) bgmKick(e, time, 0.22);
      bgmNote(e, 98, time, 0.14, "triangle", 0.1, 800);
      if (step % 16 === 14) bgmNote(e, 466.16, time, 0.8, "sine", 0.045, 3000);
      break;
    }
  }
}

function createBgmEngine(scene: BgmScene, volume: number): BgmEngine {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  master.gain.linearRampToValueAtTime(volume, ctx.currentTime + 0.8);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const engine: BgmEngine = {
    ctx, master, timer: 0, scene, pendingScene: null, step: 0,
    nextTime: ctx.currentTime + 0.1, noise,
  };
  engine.timer = window.setInterval(() => {
    const stepDur = 60 / BGM_BPM[engine.scene] / 2;
    while (engine.nextTime < engine.ctx.currentTime + 0.35) {
      // 合成模式也不中途切：場景變化排隊，樂句邊界（每 32 步）才換
      if (engine.pendingScene && engine.step % 32 === 0) {
        engine.scene = engine.pendingScene;
        engine.pendingScene = null;
      }
      bgmScheduleStep(engine, engine.step, engine.nextTime);
      engine.step += 1;
      engine.nextTime += stepDur;
    }
  }, 90);
  return engine;
}

// 原曲串流音源：Apple Music 官方 30 秒試聽直鏈（無廣告，播完循環同一首）
// 預設曲目囚籠：開啟即播囚籠試聽循環，不自動切去 Overturn/REVENGE；
// 其他曲目只在紀錄頁手動選，場景排隊預設也以囚籠為主。
// Apple 試聽載入失敗退回上方 WebAudio 合成。
interface BgmTrack { id: string; title: string; short: string; url: string; volFactor: number }
const BGM_TRACKS: BgmTrack[] = [
  { id: "qiulao", title: "囚籠 Ashe", short: "囚籠", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/4c/92/e6/4c92e6a7-5401-4106-c9d8-37bd554d6d48/mzaf_9234015137128142648.plus.aac.p.m4a", volFactor: 0.9 },
  { id: "overturn", title: "Overturn（反轉進行曲）GFY1994", short: "Overturn", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/e0/4f/65/e04f6578-0d7c-fabc-6ac0-02417bb6e587/mzaf_3381717397143344812.plus.aac.p.m4a", volFactor: 1 },
  { id: "revenge", title: "REVENGE (Super Slowed) 1HXSX", short: "REVENGE", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/1a/2e/96/1a2e962c-c044-07ad-d30e-4ad450476e7e/mzaf_1084949390464269104.plus.aac.p.m4a", volFactor: 1 },
];
const DEFAULT_TRACK = "qiulao";
const SCENE_TRACK: Record<BgmScene, string> = {
  faceslap: DEFAULT_TRACK, breakthrough: DEFAULT_TRACK,
  waiting: DEFAULT_TRACK, village: DEFAULT_TRACK,
  demon: DEFAULT_TRACK, battle: DEFAULT_TRACK,
};
const trackById = (id: string): BgmTrack =>
  BGM_TRACKS.find((t) => t.id === id) ?? (BGM_TRACKS[0] as BgmTrack);
const rotationNext = (id: string): string => {
  const i = BGM_TRACKS.findIndex((t) => t.id === id);
  return (BGM_TRACKS[(i + 1) % BGM_TRACKS.length] as BgmTrack).id;
};
const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

// 固定混音（無音量滑桿，只留音樂/音效開關）：BGM 壓低當底、音效固定壓過
// （fx.tsx SFX_FIXED_GAIN），關鍵音 duck 至 1/4。iOS Safari 不吃
// HTMLAudioElement.volume，原曲一律經 WebAudio GainNode 控制增益才有效；
// 合成 BGM 音量本就較低，固定增益略高於原曲。
const BGM_FIXED_GAIN = 0.2;
const BGM_SYNTH_FIXED_GAIN = 0.3;
const BGM_DUCK_FACTOR = 0.25;

function BgmControl(props: { scene: BgmScene; variant: "toggle" | "full" }) {
  // 預設開啟（記住開關）；瀏覽器擋自動播放，第一次任意觸控即開始播囚籠
  const [on, setOn] = useState(() => localStorage.getItem("bgm-on") !== "0");
  const [mode, setMode] = useState<"audio" | "synth" | null>(null);
  const [notice, setNotice] = useState(() =>
    localStorage.getItem("bgm-on") !== "0" ? "點任意處開始播放囚籠" : "");
  const [currentId, setCurrentId] = useState(DEFAULT_TRACK);
  const [repeatOne, setRepeatOne] = useState(false);
  const [progress, setProgress] = useState({ t: 0, d: 0 });
  const engineRef = useRef<BgmEngine | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // 原曲增益節點（固定混音；iOS 不吃 audio.volume，必須走 WebAudio）
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioGainRef = useRef<GainNode | null>(null);
  const fadeRef = useRef<number | undefined>(undefined);
  const sceneRef = useRef(props.scene);
  sceneRef.current = props.scene;
  const onRef = useRef(on);
  onRef.current = on;
  const currentRef = useRef(currentId);
  currentRef.current = currentId;
  const repeatRef = useRef(repeatOne);
  repeatRef.current = repeatOne;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const playedRef = useRef(false);
  const playTokenRef = useRef(0);

  const current = trackById(currentId);
  const queuedId = SCENE_TRACK[props.scene];
  const nextId = repeatOne || queuedId === currentId ? currentId : queuedId;
  const targetVol = () => BGM_FIXED_GAIN * trackById(currentRef.current).volFactor;

  // 目前增益：優先 GainNode（iOS 有效），圖建不起來才退回 audio.volume
  const getLevel = () => audioGainRef.current?.gain.value ?? audioRef.current?.volume ?? 0;
  const setLevel = (v: number) => {
    const level = Math.max(0, Math.min(1, v));
    if (audioGainRef.current) audioGainRef.current.gain.value = level;
    else if (audioRef.current) audioRef.current.volume = level;
  };

  // 把 <audio> 接上 WebAudio 增益（只需一次；需使用者手勢後呼叫，iOS 才出聲）
  const ensureAudioGraph = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === "suspended") void audioCtxRef.current.resume();
      return;
    }
    try {
      const AC = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(audio).connect(gain).connect(ctx.destination);
      audio.volume = 1; // 增益節點為唯一音量控制
      audioCtxRef.current = ctx;
      audioGainRef.current = gain;
      if (ctx.state === "suspended") void ctx.resume();
    } catch {
      // 建圖失敗（舊瀏覽器）：退回 audio.volume 固定值，桌面仍有效
      audioCtxRef.current = null;
      audioGainRef.current = null;
    }
  };

  const fadeAudio = (to: number, ms: number, done?: () => void) => {
    if (!audioRef.current) { done?.(); return; }
    window.clearInterval(fadeRef.current);
    const from = getLevel();
    const t0 = Date.now();
    fadeRef.current = window.setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms);
      setLevel(from + (to - from) * k);
      if (k >= 1) { window.clearInterval(fadeRef.current); done?.(); }
    }, 40);
  };

  // 關鍵音效 duck BGM：突破/渡劫/登場等專屬音響起時，BGM 壓到約 1/4 讓位，結束恢復
  const duckTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    const onDuck = (ev: Event) => {
      if (!onRef.current) return;
      const ms = (ev as CustomEvent<{ ms: number }>).detail?.ms ?? 1600;
      window.clearTimeout(duckTimerRef.current);
      if (modeRef.current === "audio" && audioRef.current) {
        fadeAudio(targetVol() * BGM_DUCK_FACTOR, 180);
      }
      const e = engineRef.current;
      if (e && modeRef.current === "synth") {
        e.master.gain.cancelScheduledValues(e.ctx.currentTime);
        e.master.gain.linearRampToValueAtTime(BGM_SYNTH_FIXED_GAIN * BGM_DUCK_FACTOR, e.ctx.currentTime + 0.18);
      }
      duckTimerRef.current = window.setTimeout(() => {
        if (!onRef.current) return;
        if (modeRef.current === "audio" && audioRef.current) fadeAudio(targetVol(), 500);
        const eng = engineRef.current;
        if (eng && modeRef.current === "synth") {
          eng.master.gain.cancelScheduledValues(eng.ctx.currentTime);
          eng.master.gain.linearRampToValueAtTime(BGM_SYNTH_FIXED_GAIN, eng.ctx.currentTime + 0.5);
        }
      }, ms);
    };
    window.addEventListener("sfx-duck", onDuck);
    return () => { window.removeEventListener("sfx-duck", onDuck); window.clearTimeout(duckTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startSynth = (why: string) => {
    setMode("synth");
    modeRef.current = "synth";
    setNotice(why);
    audioRef.current?.pause();
    if (!engineRef.current) {
      engineRef.current = createBgmEngine(sceneRef.current, BGM_SYNTH_FIXED_GAIN);
    } else {
      const e = engineRef.current;
      e.scene = sceneRef.current; e.pendingScene = null; e.step = 0;
      e.nextTime = e.ctx.currentTime + 0.1;
      void e.ctx.resume();
      const now = e.ctx.currentTime;
      e.master.gain.cancelScheduledValues(now);
      e.master.gain.setValueAtTime(0, now);
      e.master.gain.linearRampToValueAtTime(BGM_SYNTH_FIXED_GAIN, now + 0.6);
    }
  };

  // 播一首完整曲目（不 loop，播完由 onEnded 決定下一首）
  const playTrack = (id: string) => {
    const audio = audioRef.current;
    const track = trackById(id);
    setCurrentId(id);
    currentRef.current = id;
    setProgress({ t: 0, d: 0 });
    if (!audio) { startSynth("播放器未就緒，已退回合成 BGM"); return; }
    const token = ++playTokenRef.current;
    let settled = false;
    const fail = () => {
      if (!settled && onRef.current && playTokenRef.current === token) {
        settled = true;
        startSynth("原曲試聽載入失敗，已退回合成 BGM");
      }
    };
    audio.onerror = fail;
    audio.oncanplay = () => {
      if (settled || playTokenRef.current !== token) return;
      settled = true;
      setMode("audio");
      modeRef.current = "audio";
      setNotice("");
    };
    ensureAudioGraph();
    audio.loop = false;
    audio.src = track.url;
    setLevel(0);
    audio.play()
      .then(() => { if (playTokenRef.current === token) fadeAudio(targetVol(), 600); })
      .catch(fail);
    window.setTimeout(() => { if (!settled && audio.readyState < 3) fail(); }, 9000);
  };

  // 一首播完：預設囚籠試聽循環；手動選的其他曲目播完回囚籠，不自動輪播
  const handleEnded = () => {
    if (!onRef.current) return;
    const cur = currentRef.current;
    playTrack(repeatRef.current || cur === DEFAULT_TRACK ? cur : DEFAULT_TRACK);
  };

  // 固定混音後舊音量偏好不再讀取，清掉殘留
  useEffect(() => { localStorage.removeItem("bgm-volume"); }, []);

  useEffect(() => () => {
    const e = engineRef.current;
    if (e) { window.clearInterval(e.timer); void e.ctx.close(); }
    if (audioCtxRef.current) void audioCtxRef.current.close();
    window.clearInterval(fadeRef.current);
    audioRef.current?.pause();
  }, []);

  // 場景變化：原曲不中途切（只排隊下一首）；合成排隊到樂句邊界
  useEffect(() => {
    if (!on) return;
    const e = engineRef.current;
    if (e && modeRef.current === "synth") e.pendingScene = props.scene;
  }, [props.scene, on]);

  const startPlayback = () => {
    setOn(true);
    onRef.current = true;
    localStorage.setItem("bgm-on", "1");
    setNotice("原曲載入中…");
    const startId = playedRef.current ? currentRef.current : DEFAULT_TRACK;
    playedRef.current = true;
    playTrack(startId);
  };

  // 預設開啟但被自動播放限制擋下時，第一次任意點擊/觸控自動開始（點開關本身除外）
  useEffect(() => {
    if (!on || playedRef.current) return;
    const kick = (ev: Event) => {
      if ((ev.target as HTMLElement | null)?.closest?.("[data-bgm-toggle]")) return;
      window.removeEventListener("pointerdown", kick);
      if (onRef.current && !playedRef.current) startPlayback();
    };
    window.addEventListener("pointerdown", kick);
    return () => window.removeEventListener("pointerdown", kick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  const toggle = () => {
    if (on) {
      localStorage.setItem("bgm-on", "0");
      playTokenRef.current += 1;
      fadeAudio(0, 350, () => audioRef.current?.pause());
      const e = engineRef.current;
      if (e) {
        const now = e.ctx.currentTime;
        e.master.gain.cancelScheduledValues(now);
        e.master.gain.setValueAtTime(e.master.gain.value, now);
        e.master.gain.linearRampToValueAtTime(0, now + 0.4);
        window.setTimeout(() => { void e.ctx.suspend(); }, 450);
      }
      setOn(false);
      onRef.current = false;
      setNotice("");
    } else {
      startPlayback();
    }
  };

  const manualNext = () => {
    if (!on) { toggle(); return; }
    playTrack(rotationNext(currentRef.current));
  };
  const selectTrack = (id: string) => {
    if (on && id === currentRef.current && modeRef.current !== "synth") return;
    setOn(true);
    onRef.current = true;
    localStorage.setItem("bgm-on", "1");
    playedRef.current = true;
    setNotice("原曲載入中…");
    playTrack(id);
  };

  const audioEl = (
    // crossOrigin：Apple 試聽回 CORS *，經 WebAudio 增益才不會被靜音
    <audio ref={audioRef} preload="none" crossOrigin="anonymous" aria-hidden
      onEnded={handleEnded}
      onTimeUpdate={(ev) => {
        const a = ev.currentTarget;
        if (!a.duration) return;
        setProgress({ t: a.currentTime, d: a.duration });
        // 結尾最後 0.9 秒輕淡出，下一首淡入接上，不硬切
        const remain = a.duration - a.currentTime;
        if (onRef.current && modeRef.current === "audio" && remain < 0.9 && remain > 0) {
          setLevel(targetVol() * (remain / 0.9));
        }
      }} />
  );

  // 主頁面只留小開關；紀錄頁完整控制（選曲/下一首/循環/進度），音量固定混音無滑桿。
  // 同一個元件實例切換長相，audio 元素位置固定，切頁不中斷播放。
  if (props.variant === "toggle") {
    return (
      <div className="relative mb-2 flex justify-end" aria-label="背景音樂開關">
        {audioEl}
        <button type="button" data-bgm-toggle data-sfx="none" onClick={toggle} aria-pressed={on}
          aria-label={on ? "關閉背景音樂" : "開啟背景音樂"}
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${on
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          {on ? "🎵 BGM 開" : "🔇 BGM 關"}
        </button>
      </div>
    );
  }

  return (
    <div className="relative mb-3 rounded-xl border border-[var(--border)] bg-black/30 px-3 py-2" aria-label="背景音樂控制">
      {audioEl}
      <div className="flex items-center gap-2.5">
        <button type="button" data-bgm-toggle data-sfx="none" onClick={toggle} aria-pressed={on}
          aria-label={on ? "關閉背景音樂" : "開啟背景音樂"}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${on
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          {on ? "🎵 BGM 開" : "🔇 BGM 關"}
        </button>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--dim)]">
          {on
            ? mode === "audio" ? `播放中：${current.title}`
              : mode === "synth" ? `合成播放中：${BGM_LABEL[props.scene]}`
              : notice || "載入中…"
            : "BGM 已關；開啟即播囚籠試聽循環，選曲在這裡手動換"}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {BGM_TRACKS.map((t) => (
          <button key={t.id} type="button" aria-pressed={on && currentId === t.id}
            aria-label={`播放${t.title}`}
            onClick={() => selectTrack(t.id)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${on && currentId === t.id
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] text-[var(--dim)]"}`}>
            {on && currentId === t.id ? "▶ " : ""}{t.short}
          </button>
        ))}
        <button type="button" onClick={manualNext} aria-label="切到下一首"
          className="rounded-full border border-[var(--border)] px-2.5 py-1 text-[11px] font-bold text-[var(--dim)]">
          ⏭ 下一首
        </button>
        <button type="button" aria-pressed={repeatOne} aria-label="單曲循環"
          onClick={() => setRepeatOne((v) => !v)}
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${repeatOne
            ? "bg-[rgba(63,216,199,0.18)] text-[var(--jade)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          🔂 循環{repeatOne ? "：開" : ""}
        </button>
      </div>
      {on && mode === "audio" && (
        <div className="mt-2">
          <div className="h-1 overflow-hidden rounded-full bg-black/60" aria-hidden>
            <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
              style={{ width: `${progress.d > 0 ? Math.min(100, (progress.t / progress.d) * 100) : 0}%` }} />
          </div>
          <p className="mt-1 text-[11px] text-[var(--dim)]">
            {fmtTime(progress.t)} / {progress.d > 0 ? fmtTime(progress.d) : "--:--"}
            ・播完：{trackById(nextId).short}
            {repeatOne ? "（單曲循環）"
              : currentId === DEFAULT_TRACK ? "（囚籠試聽循環）"
              : "（手動曲目播完回囚籠）"}
          </p>
        </div>
      )}
      {on && notice && (
        <p className="mt-1.5 text-[11px] text-[#ff9a8a]">{notice}</p>
      )}
    </div>
  );
}

// ---------- 重生繼承：預覽＋常駐入口＋里程碑提醒 ----------
// 繼承預覽即時對帳：現在重生保留什麼/失去什麼/再撐一個大境界多多少。
// 數字與 server ascensionChoice 結算同步（被動含進化形態、材料、稱號、靈根
// 階級、成就保留；境界/背包/靈石/現有券重置；券獎勵隨境界遞增）。
function NgPlusBadge() {
  return (
    <span className="ml-1.5 inline-block rounded-full bg-[rgba(255,200,60,0.2)] px-1.5 py-0.5 align-middle text-[10px] font-black text-[#ffd75e]">
      輪迴專屬
    </span>
  );
}

// 出身/系統選擇器：開局頁與重生「新人生」共用（自選或抽）；
// 新人生傳入混池（原池＋輪迴專屬），專屬項標輪迴專屬徽章。
function OriginSystemPicker(props: {
  origins: readonly string[]; systems: readonly string[];
  origin: string; systemType: string;
  onOrigin: (o: string) => void; onSystemType: (sys: string) => void;
}) {
  const [rolling, setRolling] = useState<"origin" | "system" | "both" | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const roll = (which: "origin" | "system" | "both") => {
    if (rolling) return;
    setRolling(which);
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (which !== "system") props.onOrigin(pickRandom(props.origins));
      if (which !== "origin") props.onSystemType(pickRandom(props.systems));
      if (ticks >= 10) {
        window.clearInterval(timer);
        setRolling(null);
      }
    }, 70);
  };
  return (
    <div>
      <p className="text-center text-xs text-[var(--dim)]">出身與系統已隨機抽好，滿意就直接開始，不滿意重抽。</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[rgba(63,216,199,0.4)] bg-black/30 p-3.5">
          <p className="text-xs tracking-widest text-[var(--jade)]">出身</p>
          <p className="font-display mt-1.5 text-xl font-bold leading-snug">
            {props.origin}{isNgPlusOrigin(props.origin) && <NgPlusBadge />}
          </p>
          <p className="mt-1.5 min-h-10 text-xs leading-relaxed text-[var(--dim)]">{ORIGIN_DESC[props.origin]}</p>
          <button type="button" onClick={() => roll("origin")} disabled={rolling !== null}
            aria-label="重抽出身"
            className="mt-2 w-full rounded-lg border border-[rgba(63,216,199,0.5)] py-2 text-sm text-[var(--jade)] disabled:opacity-50">
            {rolling === "origin" || rolling === "both" ? "命運轉動中…" : "🎲 重抽出身"}
          </button>
        </div>
        <div className="rounded-xl border border-[rgba(232,182,76,0.5)] bg-black/30 p-3.5">
          <p className="text-xs tracking-widest text-[var(--accent)]">綁定系統</p>
          <p className="font-display mt-1.5 text-xl font-bold leading-snug">
            {props.systemType}{isNgPlusSystem(props.systemType) && <NgPlusBadge />}
          </p>
          <p className="mt-1.5 min-h-10 text-xs leading-relaxed text-[var(--dim)]">{SYSTEM_DESC[props.systemType]}</p>
          <button type="button" onClick={() => roll("system")} disabled={rolling !== null}
            aria-label="重抽系統"
            className="mt-2 w-full rounded-lg border border-[rgba(232,182,76,0.6)] py-2 text-sm text-[var(--accent)] disabled:opacity-50">
            {rolling === "system" || rolling === "both" ? "系統匹配中…" : "🎲 重抽系統"}
          </button>
        </div>
      </div>
      <button type="button" onClick={() => roll("both")} disabled={rolling !== null}
        aria-label="全部重抽"
        className="mt-3 w-full rounded-lg border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
        全部重抽
      </button>
      <button type="button" aria-expanded={showCustom} onClick={() => setShowCustom((v) => !v)}
        aria-label="自選出身與系統"
        className="mt-2.5 w-full rounded-lg border border-dashed border-[var(--border)] py-2.5 text-sm text-[var(--dim)]">
        {showCustom ? "收起自選選單 ▴" : "不想用抽的？自選出身 / 系統 ▾"}
      </button>
      {showCustom && (
        <div className="notice-in mt-3 rounded-xl border border-[var(--border)] bg-black/25 p-3.5">
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            背景與系統可以直接點選，也可以抽。非宗門出身先在村莊打臉惡霸地主，每 3–5 集遇機緣：
            拜入正派宗門、投身魔修血洗仇家，或散修獨行——選宗門本身就是機緣，有拜師禮包。
          </p>
          <div className="mt-3">
            <p className="text-xs tracking-widest text-[var(--jade)]">選出身（點選）{props.origins.some(isNgPlusOrigin) ? "・含輪迴專屬出身" : ""}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="listbox" aria-label="選擇出身">
              {props.origins.map((o) => (
                <button key={o} type="button" role="option" aria-selected={props.origin === o}
                  aria-label={`出身 ${o}${isNgPlusOrigin(o) ? "（輪迴專屬）" : ""}`}
                  onClick={() => props.onOrigin(o)}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold ${props.origin === o
                    ? "bg-[var(--jade)] text-black"
                    : "border border-[var(--border)] text-[var(--dim)]"}`}>
                  {o}{isNgPlusOrigin(o) && <span className="ml-1 text-[10px] font-black text-[#ffd75e]">輪迴專屬</span>}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs tracking-widest text-[var(--accent)]">選系統（點選）{props.systems.some(isNgPlusSystem) ? "・含輪迴專屬系統" : ""}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="listbox" aria-label="選擇系統類型">
              {props.systems.map((sys) => (
                <button key={sys} type="button" role="option" aria-selected={props.systemType === sys}
                  aria-label={`系統 ${sys}${isNgPlusSystem(sys) ? "（輪迴專屬）" : ""}`}
                  onClick={() => props.onSystemType(sys)}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold ${props.systemType === sys
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] text-[var(--dim)]"}`}>
                  {sys}{isNgPlusSystem(sys) && <span className="ml-1 text-[10px] font-black text-[#ffd75e]">輪迴專屬</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RebirthPreview({ state, mode, origin, systemType }: {
  state: GameState; mode: RebirthMode; origin: string; systemType: string;
}) {
  const major = majorOf(state.realmIdx);
  const bonus = rebirthTicketBonus(major);
  const layersToNext = (major + 1) * LAYERS - state.realmIdx;
  const title = state.identityTitle || realmName(state.realmIdx);
  const root = rootTierOf(state);
  const passiveNames = state.protoCollection.map((e) => {
    const chain = evoChainFor(e.name);
    const stage = evoStageOf(e);
    const form = chain?.forms[stage] ?? e.name;
    return `${form}${stage > 0 ? `（進化${stage}階）` : ""}${e.strength < 1 ? "（半效）" : ""}`;
  });
  const materials = (Object.keys(EVO_MATERIALS) as EvoMaterialKind[])
    .filter((k) => state.evoMaterials[k] > 0)
    .map((k) => `${EVO_MATERIALS[k].icon}${EVO_MATERIALS[k].label} x${state.evoMaterials[k]}`);
  const keep: string[] = [
    passiveNames.length
      ? `✦ 專屬被動寶物 ${passiveNames.length} 件（含進化形態）：${passiveNames.join("、")}`
      : "✦ 專屬被動寶物：尚無收集（拍賣會/賭石限定）",
    materials.length ? `🧬 進化材料：${materials.join("、")}` : "🧬 進化材料：目前沒有（大事件決戰掉落）",
    `🏷 前世稱號「前世・${title}」：修煉收益 +20%`,
    `🌱 ${root.name}（修煉 x${root.mult}）：靈根階級保留`,
    `🏆 成就 ${state.achievements.length} 項＋進化/機緣紀錄`,
    `🎟 抽卡券獎勵 +${bonus} 張（撐到${realmMajorName(major)}的獎勵；開局券 ${rebirthStartTickets(systemType)}＋獎勵＝重生後 ${rebirthStartTickets(systemType) + bonus} 張）`,
    mode === "original"
      ? `👤 名字「${state.name}」沿用不改（不能重新取名）・同背景「${origin}」同系統「${systemType}」同宿敵「${state.rival?.name ?? ""}」（帶模糊前世記憶），進入第 ${state.rebirthCount + 2} 世`
      : `👤 名字「${state.name}」沿用不改（不能重新取名）・新背景「${origin}」${isNgPlusOrigin(origin) ? "（輪迴專屬）" : ""}新系統「${systemType}」${isNgPlusSystem(systemType) ? "（輪迴專屬）" : ""}，進入第 ${state.rebirthCount + 2} 世`,
  ];
  const lose: string[] = [
    `⚡ 境界 ${realmName(state.realmIdx)} → 煉氣一層（修為與修為池歸零）`,
    `🎒 背包寶物 ${state.inventory.length} 件（含等級/詞綴/進化形態）不保留——被動寶物不佔背包，所以上方全保留`,
    `💎 靈石 ${state.spiritStones.toLocaleString("zh-TW")} → 開局 ${rebirthStartStones(origin).toLocaleString("zh-TW")}`,
    `🎟 現有抽卡券 ${state.tickets} 張不保留（換成上方獎勵）`,
    `🔥 永久戰力加成 +${state.powerBonusPct}%、氣運/聲望/魔威重置`,
    mode === "original"
      ? "📜 任務/大事件/劇情紀錄重置；宿敵同一人，重新結怨"
      : "📜 任務/宿敵/大事件/劇情紀錄重置，新的一世重新結緣",
  ];
  return (
    <div className="grid gap-3 text-left" aria-label="重生繼承預覽">
      <div>
        <p className="font-display text-sm font-black text-[var(--jade)]">✅ 現在重生，保留</p>
        <ul className="mt-1.5 grid gap-1 text-[13px] leading-relaxed text-[#d8d2c2]">
          {keep.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      <div>
        <p className="font-display text-sm font-black text-[#ff9a8a]">❌ 失去 / 重置</p>
        <ul className="mt-1.5 grid gap-1 text-[13px] leading-relaxed text-[#d8d2c2]">
          {lose.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      <p className="rounded-lg border border-[rgba(232,182,76,0.45)] bg-[rgba(232,182,76,0.07)] px-3 py-2 text-[13px] leading-relaxed">
        ⏳ 再撐到{realmMajorName(major + 1)}（還差 {layersToNext} 層）再重生：抽卡券獎勵 +5 → <b className="text-[#ffd75e]">+{bonus + 5} 張</b>，
        前世稱號再升一格。越晚重生繼承越多；現在重生，被動寶物與靈根也不虧。
      </p>
    </div>
  );
}

// 重生兩選項：原身重生（同背景同系統同宿敵，宿敵帶模糊前世記憶）vs
// 新人生（開局頁複用自選/抽，混池含輪迴專屬背景與系統各 3）。名字沿用不重取。
function RebirthChoicePanel(props: {
  state: GameState; busy: boolean;
  onRebirth: (mode: RebirthMode, origin: string | null, systemType: string | null, skillChoice: "retain" | "redraw") => void;
  onCancel: () => void; cancelLabel: string;
}) {
  const { state } = props;
  const [mode, setMode] = useState<RebirthMode | null>(null);
  const [origin, setOrigin] = useState<string>(() => pickRandom(ALL_ORIGINS));
  const [systemType, setSystemType] = useState<string>(() => pickRandom(ALL_SYSTEMS));
  const [skillChoice, setSkillChoice] = useState<"retain" | "redraw">("retain");
  const currentSkill = signatureDef(state.signatureSkill.id);
  if (mode === null) {
    return (
      <div aria-label="選擇重生方式">
        <p className="text-center text-sm leading-relaxed text-[#d8d2c2]">
          第 {state.rebirthCount + 2} 世怎麼活？名字「<b className="text-[#ffd75e]">{state.name}</b>」沿用不改，不能重新取名；
          被動寶物（含進化形態）、材料、稱號、靈根與成就兩條路都保留。
        </p>
        <button type="button" disabled={props.busy} onClick={() => setMode("original")}
          aria-label="原身重生：同背景同系統同宿敵"
          className="mt-4 w-full rounded-xl border border-[rgba(63,216,199,0.6)] bg-[rgba(63,216,199,0.06)] px-4 py-4 text-left disabled:opacity-50">
          <span className="font-display block text-lg font-black text-[var(--jade)]">♻️ 原身重生</span>
          <span className="mt-1 block text-[13px] leading-relaxed text-[#d8d2c2]">
            同背景「{state.origin}」同系統「{state.systemType}」同宿敵「{state.rival?.name ?? ""}」，
            前世記憶全開、先知先覺打臉；宿敵帶模糊前世記憶，覺得你眼熟心悸。適合想把同一人生贏得更爽的人。
          </span>
        </button>
        <button type="button" disabled={props.busy} onClick={() => setMode("newlife")}
          aria-label="新人生：自選或抽新背景新系統，含輪迴專屬"
          className="mt-3 w-full rounded-xl border border-[rgba(232,182,76,0.6)] bg-[rgba(232,182,76,0.06)] px-4 py-4 text-left disabled:opacity-50">
          <span className="font-display block text-lg font-black text-[#ffd75e]">🌈 新人生<NgPlusBadge /></span>
          <span className="mt-1 block text-[13px] leading-relaxed text-[#d8d2c2]">
            回到開局頁自選或抽：原 10 背景 6 系統＋輪迴專屬背景（轉世仙尊/天道棄子/輪迴者）
            與輪迴專屬系統（因果/前世/輪迴）混池，專屬項標「輪迴專屬」徽章。適合收集不同開局的人。
          </span>
        </button>
        <button type="button" disabled={props.busy} onClick={props.onCancel}
          aria-label={props.cancelLabel}
          className="mt-3 w-full rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
          {props.cancelLabel}
        </button>
      </div>
    );
  }
  const nextOrigin = mode === "original" ? state.origin : origin;
  const nextSystem = mode === "original" ? state.systemType : systemType;
  return (
    <div aria-label={mode === "original" ? "原身重生確認" : "新人生選擇"}>
      <p className="font-display text-center text-lg font-black">
        {mode === "original" ? "♻️ 原身重生" : "🌈 新人生"}
      </p>
      <p className="mt-1 text-center text-[13px] leading-relaxed text-[#d8d2c2]">
        名字「<b className="text-[#ffd75e]">{state.name}</b>」沿用不改，不能重新取名。
        {mode === "original"
          ? `同背景「${state.origin}」同系統「${state.systemType}」同宿敵「${state.rival?.name ?? ""}」（帶模糊前世記憶），前世記憶先知先覺。`
          : "自選或抽新背景新系統，混池含輪迴專屬，靈魂帶前世記憶轉世。"}
      </p>
      {mode === "newlife" && (
        <div className="mt-4">
          <OriginSystemPicker origins={ALL_ORIGINS} systems={ALL_SYSTEMS}
            origin={origin} systemType={systemType}
            onOrigin={setOrigin} onSystemType={setSystemType} />
        </div>
      )}
      {currentSkill && (
        <div className="mt-4" aria-label="本命技能輪迴選擇">
          <p className="text-xs tracking-widest text-[#ffd75e]">🌟 本命技能「{currentSkill.name}」{signatureStageName(state.signatureSkill.stage)}：輪迴怎麼處理？</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <button type="button" disabled={props.busy} onClick={() => setSkillChoice("retain")}
              aria-label={`保留本命技${currentSkill.name}，進化上限加一階`}
              aria-pressed={skillChoice === "retain"}
              className={`rounded-xl border px-3 py-2.5 text-left text-[13px] leading-relaxed disabled:opacity-50 ${skillChoice === "retain" ? "border-[rgba(255,200,60,0.9)] bg-[rgba(255,190,40,0.14)]" : "border-[var(--border)]"}`}>
              <b className="text-[#ffd75e]">保留{currentSkill.icon}</b><br />
              上限 +1 階（至 {signatureMaxStage(state) + 1} 階），築基自動覺醒
            </button>
            <button type="button" disabled={props.busy} onClick={() => setSkillChoice("redraw")}
              aria-label="重抽本命技能，築基重新三選一"
              aria-pressed={skillChoice === "redraw"}
              className={`rounded-xl border px-3 py-2.5 text-left text-[13px] leading-relaxed disabled:opacity-50 ${skillChoice === "redraw" ? "border-[rgba(63,216,199,0.9)] bg-[rgba(63,216,199,0.12)]" : "border-[var(--border)]"}`}>
              <b className="text-[var(--jade)]">重抽 🎲</b><br />
              放棄現招，築基重新三選一（12 招三系）
            </button>
          </div>
        </div>
      )}
      <div className="mt-4">
        <RebirthPreview state={state} mode={mode} origin={nextOrigin} systemType={nextSystem} />
      </div>
      <p className="mt-3 text-sm font-bold leading-relaxed">
        ⚠️ 確定要重生？境界回到煉氣一層、背包與靈石重置，<b>不可反悔</b>。
      </p>
      <button type="button" disabled={props.busy}
        onClick={() => props.onRebirth(mode, mode === "newlife" ? origin : null, mode === "newlife" ? systemType : null, skillChoice)}
        aria-label={mode === "original" ? "確認原身重生（不可反悔）" : "確認新人生重生（不可反悔）"}
        className="font-display mt-3 w-full rounded-xl bg-[var(--jade)] py-3.5 text-lg font-black leading-normal text-[#04241f] disabled:opacity-50">
        {props.busy ? "輪迴中…" : mode === "original" ? "確認原身重生，不可反悔" : "確認新人生，不可反悔"}
      </button>
      <button type="button" disabled={props.busy} onClick={() => setMode(null)}
        aria-label="返回重生方式選擇"
        className="mt-2 w-full rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
        返回選重生方式
      </button>
      <button type="button" disabled={props.busy} onClick={props.onCancel}
        aria-label={props.cancelLabel}
        className="mt-2 w-full rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
        {props.cancelLabel}
      </button>
    </div>
  );
}

// 紀錄頁常駐重生入口：成仙後隨時可重生（選方式＋雙確認防誤觸）；未成仙顯示解鎖預告。
function RebirthPanel({ state, busy, onRebirth }: {
  state: GameState; busy: boolean;
  onRebirth: (mode: RebirthMode, origin: string | null, systemType: string | null, skillChoice: "retain" | "redraw") => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const major = majorOf(state.realmIdx);
  useEffect(() => { setConfirming(false); }, [state.realmIdx, state.rebirthCount]);
  if (major < REBIRTH_MIN_MAJOR) {
    return (
      <div className="jade-frame mt-3 rounded-2xl p-4" aria-label="重生繼承（飛升後解鎖）">
        <p className="font-display text-lg font-black text-[var(--jade)]">♻️ 重生繼承（飛升後解鎖）</p>
        <p className="mt-1 text-sm leading-relaxed text-[#d8d2c2]">
          渡劫飛升成真仙後解鎖：成仙後這裡隨時可重生回煉氣一層，選原身重生（同背景同系統同宿敵）
          或新人生（自選/抽新背景新系統，含輪迴專屬轉世仙尊/因果系統等），名字沿用不重取；
          保留專屬被動寶物（含進化形態）、進化材料、前世稱號與靈根，抽卡券獎勵真仙 +10 起、每多撐一個大境界 +5。
          目前{realmName(state.realmIdx)}，距飛升還差 {REBIRTH_MIN_MAJOR * LAYERS - state.realmIdx} 層。
        </p>
      </div>
    );
  }
  return (
    <div className="jade-frame mt-3 rounded-2xl p-4" aria-label="重生繼承常駐入口">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-display text-lg font-black text-[var(--jade)]">♻️ 重生繼承・隨時可重生</p>
        <p className="shrink-0 text-sm font-black text-[#ffd75e]">現在重生券 +{rebirthTicketBonus(major)}</p>
      </div>
      <p className="mt-0.5 text-xs text-[var(--dim)]">
        已成仙，重生入口常駐在紀錄頁，不用等彈窗。里程碑（大羅/聖人/天道）會再提醒一次，關閉也不會錯過。
        重生可選原身重生或新人生（混池含輪迴專屬），名字沿用不重取。
      </p>
      {!confirming ? (
        <>
          <div className="mt-3">
            <RebirthPreview state={state} mode="original" origin={state.origin} systemType={state.systemType} />
          </div>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)}
            aria-label="重生繼承入口"
            className="mt-4 w-full rounded-xl border border-[rgba(63,216,199,0.6)] py-3.5 text-base font-black leading-normal text-[var(--jade)] disabled:opacity-50">
            ♻️ 重生繼承，重新打臉
          </button>
        </>
      ) : (
        <div className="mt-4 rounded-xl border border-[rgba(63,216,199,0.5)] bg-[rgba(63,216,199,0.06)] p-4">
          <RebirthChoicePanel state={state} busy={busy} onRebirth={onRebirth}
            onCancel={() => setConfirming(false)} cancelLabel="先不重生，繼續爽" />
        </div>
      )}
    </div>
  );
}

// 里程碑重生提醒：飛升/大羅/聖人/天道各彈一次，可關閉——關閉不是錯過，
// 紀錄頁常駐入口隨時可重生。永不強制結束。
const REBIRTH_MILESTONE_COPY: Record<number, { icon: string; title: string; line: string }> = {
  9: { icon: "🌈", title: "白日飛升", line: "仙門之後不是終點——真仙、金仙、太乙、大羅、準聖、聖人、天道，修仙之路無盡延續。" },
  12: { icon: "🌌", title: "證道大羅", line: "大羅天上，跳出三界外、不在五行中。仙界篇正酣，也到了可以考慮輪迴重修、帶著前世底蘊重新打臉的時機。" },
  14: { icon: "☀️", title: "立地成聖", line: "聖人之下皆螻蟻，你已是下棋的人。再往上是天道；或者輪迴一世，把這一世的底蘊全帶回去。" },
};
function AscensionChoiceOverlay(props: {
  state: GameState; busy: boolean;
  onContinue: () => void;
  onRebirth: (mode: RebirthMode, origin: string | null, systemType: string | null, skillChoice: "retain" | "redraw") => void;
}) {
  const [confirmRebirth, setConfirmRebirth] = useState(false);
  const { state } = props;
  const major = majorOf(state.realmIdx);
  const copy = REBIRTH_MILESTONE_COPY[major] ?? {
    icon: "👑", title: "登臨天道",
    line: "與天道平起平坐，天道之上還有重天。繼續登天無盡爽下去，或輪迴重生、帶著天道底蘊重新打臉。",
  };
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm" role="dialog" aria-modal="true"
      aria-label={`${copy.title}：繼續修仙或重生繼承`} data-sfx-zone="custom">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-5 py-8 pb-safe-offset-28 [&>*]:shrink-0">
        <p className="text-center text-5xl" aria-hidden>{copy.icon}</p>
        <h2 className="font-display mt-3 text-center text-3xl font-black leading-normal text-[#ffd75e]">
          {copy.title}
        </h2>
        <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
          {state.name}已踏入{realmName(state.realmIdx)}。{copy.line}接下來，怎麼爽？
        </p>
        <button type="button" disabled={props.busy} onClick={props.onContinue}
          aria-label="繼續修仙，不重生"
          className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-50">
          ⚡ 繼續{major >= 15 ? "登天" : "仙界篇"}，爽下去
        </button>
        <p className="mt-1.5 text-center text-xs leading-relaxed text-[var(--dim)]">
          境界、寶物、靈石全保留，劇情無盡推進。這個提醒每個里程碑只彈一次；
          之後想重生，<b className="text-[var(--jade)]">紀錄頁隨時有重生入口</b>，不會錯過。
        </p>
        {!confirmRebirth ? (
          <>
            <button type="button" disabled={props.busy} onClick={() => setConfirmRebirth(true)}
              aria-label="重生繼承"
              className="mt-5 w-full rounded-xl border border-[rgba(63,216,199,0.6)] py-3.5 text-base font-black leading-normal text-[var(--jade)] disabled:opacity-50">
              ♻️ 重生繼承，重新打臉
            </button>
            <p className="mt-1.5 text-center text-xs text-[var(--dim)]">
              現在重生抽卡券 +{rebirthTicketBonus(major)}，再撐一個大境界 +5——可選原身重生或新人生（含輪迴專屬），名字沿用不重取
            </p>
          </>
        ) : (
          <div className="mt-5 rounded-xl border border-[rgba(63,216,199,0.5)] bg-[rgba(63,216,199,0.06)] p-4">
            <RebirthChoicePanel state={state} busy={props.busy} onRebirth={props.onRebirth}
              onCancel={() => setConfirmRebirth(false)} cancelLabel="先不重生" />
          </div>
        )}
      </div>
    </div>
  );
}

function BreakthroughOverlay(props: { realmIdx: number; layers: number; power: number; onClose: () => void }) {
  useEffect(() => {
    sfx.breakthrough(); vibrate([30, 40, 60]);
    const timer = window.setTimeout(props.onClose, 1700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const particles = [8, 18, 30, 42, 55, 66, 78, 88, 24, 72];
  return (
    <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-hidden bg-black/85 px-6 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={`突破動畫，突破至${realmName(props.realmIdx)}`} onClick={props.onClose}>
      <div className="gold-flash pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,215,94,0.55),transparent_65%)]" aria-hidden />
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden
          className="aura-ring pointer-events-none absolute h-56 w-56 rounded-full border-2 border-[rgba(255,215,94,0.7)]"
          style={{ animationDelay: `${i * 0.35}s` }} />
      ))}
      {particles.map((left, i) => (
        <span key={i} aria-hidden
          className="aura-particle pointer-events-none absolute bottom-0 h-2 w-2 rounded-full bg-[#ffe9a8] shadow-[0_0_10px_rgba(255,215,94,0.95)]"
          style={{ left: `${left}%`, animationDelay: `${(i % 5) * 0.18}s` }} />
      ))}
      <p className="relative text-sm tracking-[0.5em] text-[var(--jade)]">靈 氣 匯 聚</p>
      <p className="font-display realm-pop relative mt-3 whitespace-nowrap text-center text-[clamp(2.5rem,14vw,3.75rem)] font-black text-[#ffd75e] drop-shadow-[0_0_32px_rgba(255,200,60,0.8)]">
        {realmName(props.realmIdx)}
      </p>
      <p className="font-display relative mt-3 text-2xl font-black tracking-[0.35em] text-[var(--text)]">
        {props.layers > 1 ? `連破 ${props.layers} 層！` : "突 破 ！"}
      </p>
      <p className="relative mt-2 text-sm text-[var(--dim)]">⚔️ 戰力 {formatPower(props.power)}</p>
      <button type="button" onClick={props.onClose} aria-label="跳過突破動畫"
        className="relative mt-8 rounded-full border border-[rgba(255,215,94,0.6)] px-5 py-2 text-sm text-[#ffd75e]">
        跳過動畫
      </button>
    </div>
  );
}

// ---------- 跨大境界雷劫考驗 ----------
type TribMethod = "hard" | "artifact" | "pill";
type TribResult = ApiResponse<typeof api, "resolveTribulation">["result"];
// 兇險檔案（道數/雷名/顏色/描述）由 server 依大境界決定：三道青雷→六道紫雷→九道金雷→滅世黑雷
const TRIB_ICON: Record<string, string> = { "築基試煉": "🏯", "雷劫": "⚡", "雷劫心魔雙考": "⚡", "九霄天劫": "🌩", "心魔劫": "🌀", "天道注視": "👁" };
const CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const TRIB_METHOD_LABELS: Record<string, Record<TribMethod, string>> = {
  "築基試煉": { hard: "天道築基（硬闖三關）", artifact: "祭法寶護關", pill: "服築基丹（丹藥築基）" },
  "心魔劫": { hard: "堅守本心硬扛", artifact: "祭法寶鎮心魔", pill: "嗑清心丹" },
  "天道注視": { hard: "直視天道硬扛", artifact: "祭法寶遮天機", pill: "嗑丹穩道心" },
};
// 兇險檔案與 server tribulationProfile 同步：演出集推進當下先以此合成待渡
// 狀態讓雷劫互動先行（遮住立威集生成），伺服器回傳真待渡後無縫接棒，
// 道數/雷名必須一致，否則抵擋中途道數會跳。
function tribProfileClient(toRealmIdx: number, kind: string) {
  const toMajor = Math.floor(toRealmIdx / LAYERS);
  if (kind === "築基試煉") {
    return { bolts: 3, boltName: "築基三關", boltColor: "#3fd8c7",
      dangerLabel: "築基三關：靈力關、肉身關、神識關（不扛雷，天道築基獎勵更高）" };
  }
  if (kind === "天道注視") {
    const bolts = Math.max(6, toMajor);
    return { bolts, boltName: "天道意志", boltColor: "#ff9a8a",
      dangerLabel: `天道意志親臨，${bolts} 道法則鎖鏈垂落，天罰將至` };
  }
  const table: [number, string, string, string][] = [
    [3, "青雷", "#3fd8c7", "三道青雷，雷雲初聚"],
    [3, "青雷", "#3fd8c7", "三道青雷，雷雲初聚"],
    [3, "青雷", "#3fd8c7", "金丹雷劫：三道青雷淬丹"],
    [5, "藍雷", "#60a5fa", "元嬰雙考：四道藍雷夾一重心魔幻境"],
    [6, "紫雷", "#c084fc", "化神雙考：六道紫雷夾心魔幻境，道心拷問"],
    [7, "赤雷", "#e04a3a", "煉虛雙考：七道赤雷，赤焰焚天，心魔伺機而動"],
    [8, "金雷", "#ffd75e", "合體雙考：八道金雷，天道意志親臨"],
    [9, "金雷", "#ffd75e", "大乘雙考：九道金雷，諸天震動"],
    [9, "滅世黑雷", "#8b5cf6", "渡劫雙考：九道滅世黑雷，法則崩碎"],
    [9, "滅世黑雷", "#8b5cf6", "九霄滅世黑雷，仙門洞開、飛升在即"],
    [9, "仙界紫霄雷", "#c084fc", "仙劫：九道紫霄仙雷夾心魔，仙域震動"],
    [9, "太乙金雷", "#ffd75e", "太乙仙劫：九道金雷淬仙體"],
    [9, "大羅混沌雷", "#8b5cf6", "大羅仙劫：混沌雷海翻湧，法則顯化"],
    [9, "準聖滅世雷", "#e04a3a", "準聖劫：滅世雷光貫穿混沌海"],
    [9, "聖人天罰", "#ff9a8a", "聖劫：天罰垂落，聖人道場諸天共震"],
    [9, "天道本源雷", "#ffffff", "天道劫：本源法則親自下場，天道源頭沸騰"],
  ];
  const [bolts, boltName, boltColor, dangerLabel] =
    table[Math.min(toMajor, table.length - 1)] ?? table[2] as [number, string, string, string];
  return { bolts, boltName, boltColor, dangerLabel };
}

// ---------- 可重排計時器：截止時鐘（賭石/拍賣/雷劫 later() 統一） ----------
// 所有 beat 以「虛擬毫秒」（正常速度時間）排程：虛擬時鐘以 rate 倍速推進
// （正常 1、加速 fastRate），later(fn, ms) 的截止＝虛擬現在＋ms，真實
// setTimeout 只等剩餘虛擬時間÷rate。加速/恢復切換時凍結虛擬現在、換
// rate 並把每個未觸發 beat 依剩餘虛擬時間等比縮放重排——已排好的計時器
// 不再用舊速度跑完（賭石第一刀按加速只快進度條的病灶）。進度條/時機
// 光圈以同一虛擬時鐘 rAF 驅動，與 beat 同一截止，永遠同步。
interface BeatTimerEntry { fn: () => void; deadlineVirtual: number; timeout: number }
function useBeatClock(fastRate: number) {
  const [fast, setFastState] = useState(false);
  const segRef = useRef({ virtualStart: 0, realStart: performance.now(), rate: 1 });
  const timersRef = useRef(new Map<number, BeatTimerEntry>());
  const nextIdRef = useRef(1);
  const virtualNow = (): number => {
    const seg = segRef.current;
    return seg.virtualStart + (performance.now() - seg.realStart) * seg.rate;
  };
  const armTimer = (id: number, entry: BeatTimerEntry) => {
    const remainReal = Math.max(0, (entry.deadlineVirtual - virtualNow()) / segRef.current.rate);
    entry.timeout = window.setTimeout(() => {
      timersRef.current.delete(id);
      entry.fn();
    }, remainReal);
  };
  const later = (fn: () => void, virtualMs: number): number => {
    const id = nextIdRef.current++;
    const entry: BeatTimerEntry = { fn, deadlineVirtual: virtualNow() + virtualMs, timeout: 0 };
    timersRef.current.set(id, entry);
    armTimer(id, entry);
    return id;
  };
  const cancelAll = () => {
    timersRef.current.forEach((entry) => window.clearTimeout(entry.timeout));
    timersRef.current.clear();
  };
  const setFast = (next: boolean) => {
    const frozenVirtual = virtualNow();
    segRef.current = {
      virtualStart: frozenVirtual, realStart: performance.now(),
      rate: next ? fastRate : 1,
    };
    setFastState(next);
    // 未觸發 beat 全部依剩餘虛擬時間等比縮放重排
    timersRef.current.forEach((entry, id) => {
      window.clearTimeout(entry.timeout);
      armTimer(id, entry);
    });
  };
  useEffect(() => cancelAll, []);
  return {
    fast, later, cancelAll, virtualNow,
    toggleFast: () => setFast(segRef.current.rate === 1),
    rate: () => segRef.current.rate,
  };
}

function TribulationOverlay(props: {
  state: GameState; result: TribResult | null; resolving: boolean; awaitingServer: boolean;
  resolveError: string | null;
  onResolve: (method: TribMethod, timingScore: number, perfectCount: number) => void; onClose: () => void;
  onRetryResolve: () => void; onRecheckStatus: () => void; onReturnToPrep: () => void;
}) {
  const pending = props.state.pendingTribulation;
  const result = props.result;
  const kind = result?.kind ?? pending?.kind ?? "雷劫";
  const bolts = result?.bolts ?? pending?.bolts ?? 3;
  const boltName = result?.boltName ?? pending?.boltName ?? "青雷";
  const dangerLabel = result?.dangerLabel ?? pending?.dangerLabel ?? "三道青雷，雷雲初聚";
  const cfg = { icon: TRIB_ICON[kind] ?? "⚡", color: pending?.boltColor ?? "#ffd75e" };
  const isGate = kind === "築基試煉";
  // 先選法再演：雷雲匯聚（短）→ 選渡法 → 逐道時機抵擋 → 結算
  const [phase, setPhase] = useState<"gather" | "choose" | "strikes">("gather");
  const [method, setMethod] = useState<TribMethod | null>(null);
  const [boltIdx, setBoltIdx] = useState(0); // 目前第幾道（0-based）
  // ready 子階段：選法後第一發蓄勢開始前不渲染光圈、抵擋禁用，空窗點擊
  // 忽略不扣分；startBolt 同幀掛光圈＋判定計時（同一虛擬截止時鐘）
  const [boltState, setBoltState] = useState<"ready" | "charge" | "struck">("ready");
  const [grades, setGrades] = useState<{ label: string; score: number }[]>([]);
  const [lastGrade, setLastGrade] = useState<{ label: string; score: number } | null>(null);
  const chargeStartVirtualRef = useRef<number | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const resolvedRef = useRef(false);
  // 結算排隊狀態（跳過/抵擋完成後）：顯示生成進度＋已等秒數，不再只剩
  // 停用按鈕乾等；逾時 45 秒提供「重新確認狀態」對帳重送，不需重整
  const [finishedAt, setFinishedAt] = useState<number | null>(null);
  const [queueNow, setQueueNow] = useState(() => Date.now());
  const finished = finishedAt !== null;
  const queueElapsedSec = finishedAt !== null ? Math.max(0, Math.floor((queueNow - finishedAt) / 1000)) : 0;
  useEffect(() => {
    if (!finished || result) return;
    setQueueNow(Date.now());
    const t = window.setInterval(() => setQueueNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [finished, result]);
  const gradesRef = useRef<{ label: string; score: number }[]>([]);
  // chargeMs 曲線不變；加速倍率＝chargeMs/300，加速時蓄勢真實 300ms，
  // 評分門檻以虛擬毫秒計（完美 diff≤200、穩健≤500），切換速度等比重算
  const chargeMs = bolts <= 3 ? 2600 : bolts <= 6 ? 2200 : 1900;
  const clock = useBeatClock(chargeMs / 300);
  const { fast, later } = clock;

  // 雷雲匯聚一拍就進選法（點畫面任意處也可立刻跳過），不再劈完才選
  useEffect(() => {
    if (result) return;
    sfx.heartbeat();
    const t = window.setTimeout(() => setPhase((p) => (p === "gather" ? "choose" : p)), 1400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 時機光圈以虛擬截止時鐘 rAF 驅動（與判定同一時鐘、切換速度等比縮放；
  // 功能性時機提示，reduced-motion 下保留不關閉）
  useEffect(() => {
    if (boltState !== "charge") return;
    let raf = 0;
    const tick = () => {
      const el = ringRef.current;
      const start = chargeStartVirtualRef.current;
      if (el && start !== null) {
        const progress = Math.min(1, Math.max(0, (clock.virtualNow() - start) / chargeMs));
        el.style.transform = `scale(${2.1 - 1.1 * progress})`;
        el.style.opacity = `${0.25 + 0.75 * progress}`;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boltState, boltIdx, chargeMs]);

  const finishAll = (all: { label: string; score: number }[], m: TribMethod) => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    // 計時器全取消：加速鈕隨之隱藏，畫面切結算排隊進度
    clock.cancelAll();
    setFinishedAt(Date.now());
    const score = Math.round(all.reduce((s, g) => s + g.score, 0) / Math.max(1, all.length));
    const perfect = all.filter((g) => g.score >= 100).length;
    props.onResolve(m, score, perfect);
  };

  const startBolt = (idx: number, m: TribMethod) => {
    // 同幀掛光圈與判定計時：chargeStartVirtual 與光圈 rAF 共用虛擬時鐘，
    // 第一發照光圈重合點抵擋 diff≈0 得完美（舊版光圈早判定 900ms 必太早）
    chargeStartVirtualRef.current = clock.virtualNow();
    setBoltIdx(idx);
    setBoltState("charge");
    setLastGrade(null);
    sfx.charge((chargeMs / clock.rate()) / 1000);
    // 沒點抵擋：天雷落下硬吃（必過，但這道只拿基礎分）
    later(() => {
      if (gradesRef.current.length > idx) return;
      strike(idx, m, { label: isGate ? "硬闖過關" : "硬吃天雷", score: 15 });
    }, chargeMs + 650);
  };

  const strike = (idx: number, m: TribMethod, grade: { label: string; score: number }) => {
    if (gradesRef.current.length > idx) return;
    const all = [...gradesRef.current, grade];
    gradesRef.current = all;
    setGrades(all);
    setLastGrade(grade);
    setBoltState("struck");
    if (grade.score >= 100) { sfx.perfect(); vibrate([30, 40, 60]); }
    else if (grade.score >= 70) { sfx.good(); vibrate(35); }
    else { sfx.thunder(); vibrate(90); }
    later(() => {
      if (idx + 1 < bolts) startBolt(idx + 1, m);
      else finishAll(all, m);
    }, 1500);
  };

  const tapResist = () => {
    // ready/struck 空窗點擊忽略不扣分（按鈕同時禁用，雙守衛）
    if (!method || boltState !== "charge" || gradesRef.current.length > boltIdx) return;
    const start = chargeStartVirtualRef.current;
    if (start === null) return;
    // 虛擬毫秒判定：蓄勢中切加速/恢復等比重算，光圈重合點恆為 chargeMs，
    // 門檻不變（完美 diff≤200、穩健≤500）
    const elapsedVirtual = clock.virtualNow() - start;
    const diff = Math.abs(elapsedVirtual - chargeMs);
    const grade = diff <= 200 ? { label: "完美抵擋！", score: 100 }
      : diff <= 500 ? { label: "穩健抵擋", score: 70 }
      : elapsedVirtual < chargeMs ? { label: "出手太早", score: 40 }
      : { label: "出手稍晚", score: 40 };
    strike(boltIdx, method, grade);
  };

  const chooseMethod = (m: TribMethod) => {
    sfx.click();
    setMethod(m);
    setPhase("strikes");
    setBoltIdx(0);
    setBoltState("ready"); // ready 子階段：900 虛擬毫秒後 startBolt 同幀起光圈
    setLastGrade(null);
    chargeStartVirtualRef.current = null;
    gradesRef.current = [];
    setGrades([]);
    later(() => startBolt(0, m), 900);
  };

  const skipStrikes = () => {
    if (!method || resolvedRef.current) return;
    clock.cancelAll();
    const rest = Array.from({ length: bolts - gradesRef.current.length },
      () => ({ label: "穩健抵擋", score: 70 }));
    const all = [...gradesRef.current, ...rest];
    gradesRef.current = all;
    setGrades(all);
    setBoltState("struck");
    setLastGrade({ label: "跳過演出・剩餘穩健抵擋", score: 70 });
    finishAll(all, method);
  };

  const bestArtifact = [...props.state.inventory]
    .filter((i) => isDurableType(i.type) && i.durability > 0)
    .sort((a, b) => effPower(b) - effPower(a))[0];
  const bagPill = props.state.inventory.find((i) => i.type === "丹藥");
  const labels = TRIB_METHOD_LABELS[kind] ?? { hard: "硬扛天雷", artifact: "祭法寶擋劫", pill: "嗑丹渡劫" };
  const toMajor = pending ? Math.floor(pending.toRealmIdx / LAYERS) : 1;
  const methods: { method: TribMethod; icon: string; reward: string }[] = [
    { method: "hard", icon: "💪", reward: isGate
      ? `不用丹藥硬闖三關，天道築基根基最穩：永久戰力 +${6 + toMajor * 2}%・氣血上限 +${10 + toMajor * 5}，獎勵比丹藥築基更高`
      : `${boltName}淬體：永久戰力 +${6 + toMajor * 2}%・氣血上限 +${10 + toMajor * 5}，戰力漲最兇（獎勵隨兇險放大）` },
    { method: "artifact", icon: "🔮", reward: bestArtifact
      ? `祭「${displayName(bestArtifact)}」擋劫：耗耐久 2（剩 ${Math.max(1, bestArtifact.durability - 2)}/${bestArtifact.maxDurability}，不損毀）・雷紋強化等級 +${toMajor >= 6 ? 2 : 1}・永久戰力 +${2 + toMajor}%`
      : `無法寶可用：系統借護體虛影擋劫・靈石獎勵・永久戰力 +${2 + toMajor}%` },
    { method: "pill", icon: "💊", reward: isGate
      ? `服「${bagPill?.name ?? "系統贈的築基丹"}」丹藥築基，穩妥過關：壽元 +${30 + toMajor * 20} 年・氣運 +${5 + toMajor * 2}・抽卡券 +1`
      : `嗑「${bagPill?.name ?? "系統贈的渡劫丹"}」：壽元 +${30 + toMajor * 20} 年・氣運 +${5 + toMajor * 2}・抽卡券 +1，活最久` },
  ];
  const currentScore = grades.length
    ? Math.round(grades.reduce((s, g) => s + g.score, 0) / grades.length) : null;

  return (
    <div data-sfx-zone="custom" className="fixed inset-0 z-[60] overflow-y-auto bg-[rgba(2,3,8,0.96)]"
      onClick={phase === "gather" && !result ? () => setPhase("choose") : undefined}
      role="dialog" aria-modal="true" aria-label={result ? `渡劫成功，突破至${result.targetRealm}` : `${kind}考驗`}>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-44 overflow-hidden" aria-hidden>
        {[6, 26, 48, 70, 88].map((left, i) => (
          <div key={i} className="storm-cloud absolute -top-14 h-36 w-56 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(70,80,110,0.95),rgba(10,12,22,0)70%)]"
            style={{ left: `${left - 14}%`, animationDelay: `${i * 0.45}s` }} />
        ))}
      </div>
      {phase === "strikes" && boltState === "struck" && !result && !isGate && (
        <>
          <div key={`flash-${boltIdx}`} className="trib-flash pointer-events-none absolute inset-0"
            style={{ background: `radial-gradient(ellipse_at_top, ${cfg.color}66, transparent 60%)` }} aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center" aria-hidden>
            <svg key={`bolt-${boltIdx}`} className="bolt-strike h-[46vh] w-24" viewBox="0 0 100 300"
              style={{ filter: `drop-shadow(0 0 18px ${cfg.color})` }}>
              <polygon points="58,0 30,120 48,120 22,300 78,105 56,105 84,0" fill={cfg.color} />
            </svg>
          </div>
        </>
      )}
      {result && (
        <div className="gold-flash pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,215,94,0.5),transparent_65%)]" aria-hidden />
      )}

      <div key={phase === "strikes" && boltState === "struck" ? `shake-${boltIdx}` : "still"}
        className={`relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center [&>*]:shrink-0 px-5 pt-10 pb-safe-offset-28 ${phase === "strikes" && boltState === "struck" && !result ? "screen-shake" : ""}`}>
        {result ? (
          <>
            <p className="text-6xl" aria-hidden>{cfg.icon}</p>
            <p className="font-display realm-pop mt-3 whitespace-nowrap text-center text-5xl font-black leading-tight text-[#ffd75e] drop-shadow-[0_0_28px_rgba(255,200,60,0.85)]">
              {result.kind === "築基試煉" ? "築基成功" : "渡劫成功"}
            </p>
            <p className="font-display mt-1.5 whitespace-nowrap text-center text-2xl font-black tracking-[0.2em] text-[#ffe9a8]">
              突破至{result.targetRealm}
            </p>
            <p className="mt-2 text-balance text-center text-sm text-[var(--dim)]">閉關{result.timeLabel}，以「{result.methodLabel}」通過{result.kind}——{result.dangerLabel}（現年 {result.age} 歲）</p>
            <p className="mt-2 rounded-full bg-black/40 px-3 py-1 text-sm font-black text-[var(--jade)]">
              🎯 {result.timingLabel}・抵擋 {result.timingScore} 分・完美 {result.perfectCount}/{result.bolts} 道
            </p>
            <div className="power-surge mt-5 text-center" aria-label={`戰力從 ${formatPower(result.powerBefore)} 漲到 ${formatPower(result.powerAfter)}`}>
              <p className="text-xs tracking-[0.35em] text-[var(--dim)]">⚔️ 戰 力 跳 漲</p>
              <p className="font-display mt-1 whitespace-nowrap text-[clamp(1.5rem,8.5vw,2.25rem)] font-black text-[#ffd75e]">
                {formatPower(result.powerBefore)} →{" "}
                <AnimatedNumber value={result.powerAfter} durationMs={1400}
                  format={(v) => formatPower(Math.round(v))} />
              </p>
              <p className="mt-1 text-lg font-black text-[var(--jade)]">
                +<AnimatedNumber value={result.powerGain} durationMs={1400}
                  format={(v) => formatPower(Math.round(v))} />
              </p>
            </div>
            <ul className="mt-5 grid w-full gap-1.5" aria-label="渡劫獎勵清單">
              {result.rewards.map((r) => (
                <li key={r} className="text-balance rounded-lg bg-[rgba(255,200,60,0.1)] px-3 py-2 text-center text-sm text-[#ffe9a8]">{r}</li>
              ))}
            </ul>
            <button type="button" onClick={() => { sfx.coin(); props.onClose(); }} aria-label="繼續修仙"
              className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)]">
              繼續修仙
            </button>
          </>
        ) : pending && phase === "gather" ? (
          <>
            <p className={`${kind === "心魔劫" || kind === "天道注視" ? "eye-pulse" : ""} text-7xl`} aria-hidden>{cfg.icon}</p>
            <p className="font-display mt-4 text-center text-4xl font-black tracking-wide" style={{ color: cfg.color }}>
              {kind}將至
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
              {props.state.breakthroughArc?.method === "instant"
                ? <>⚡ 當場渡劫・戰中破境{props.state.breakthroughArc.suppressCount > 0 ? `・壓制蓄勢 ${props.state.breakthroughArc.suppressCount} 層一次爆發連破` : ""}<br /></>
                : props.state.breakthroughArc?.method === "seclusion"
                  ? <>🧘 先接招後閉關衝關・根基最穩{props.state.breakthroughArc.suppressCount > 0 ? `・壓制蓄勢 ${props.state.breakthroughArc.suppressCount} 層一次爆發連破` : ""}<br /></>
                  : null}
              {dangerLabel}
              <br />描述再兇險也一定突破，成功即踏入
              <span className="font-black text-[#ffd75e]">{pending.targetRealm}</span>
              <br />先選渡法，再逐道抓準時機抵擋——抵擋越準，獎勵檔位越高。
              <br /><span className="text-[var(--jade)]">{props.state.breakthroughArc
                ? "☯ 突破結束直接接上新境界立威集"
                : "☯ 下一集劇情背景預生成中，渡劫結束直接接上"}</span>
            </p>
            <button type="button" aria-label="跳過雷雲匯聚，直接選渡法"
              onClick={() => setPhase("choose")}
              className="mt-10 rounded-full border px-5 py-2 text-sm" style={{ borderColor: cfg.color, color: cfg.color }}>
              點任意處，選渡法
            </button>
            <button type="button" aria-label="返回戰前準備，稍後再迎劫"
              onClick={(e) => { e.stopPropagation(); props.onReturnToPrep(); }}
              className="mt-3 rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--dim)]">
              ← 返回準備（雷劫待渡，不丟結算）
            </button>
          </>
        ) : pending && phase === "choose" ? (
          <>
            <p className="text-5xl" aria-hidden>{cfg.icon}</p>
            <p className="font-display mt-3 whitespace-nowrap text-center text-[clamp(1.35rem,7vw,1.875rem)] font-black" style={{ color: cfg.color }}>
              {kind}已至，先選渡法
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
              {dangerLabel}。選好渡法後，{isGate ? "三關逐關" : `${bolts} 道${boltName}逐道`}落下——
              <span className="font-bold text-[var(--jade)]">光圈收攏到定位的瞬間點「抵擋」</span>，
              完美抵擋越多，結算加碼越大。<span className="font-bold text-[var(--jade)]">一定突破，差別只在獎勵</span>。
              <br />成功即突破至<span className="font-black text-[#ffd75e]">{pending.targetRealm}</span>
              {pending.overflow > 0 ? `・溢出修為 ${pending.overflow} 渡後入帳` : ""}
            </p>
            <div className="mt-5 grid w-full gap-2.5">
              {methods.map((m) => (
                <button key={m.method} type="button" disabled={props.resolving}
                  onClick={() => chooseMethod(m.method)}
                  aria-label={`渡劫方式：${labels[m.method]}`}
                  className="rounded-2xl border bg-[var(--surface)] p-4 text-left disabled:opacity-50"
                  style={{ borderColor: `${cfg.color}88` }}>
                  <span className="font-display text-lg font-black" style={{ color: cfg.color }}>
                    {m.icon} {labels[m.method]}
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-[var(--dim)]">{m.reward}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-center text-[11px] text-[var(--dim)]">
              🎯 抵擋評分：完美 100・穩健 70・太早/太晚 40・硬吃 15；平均 85+ 完美渡劫加碼，60+ 穩健加碼
            </p>
            <button type="button" aria-label="返回戰前準備，稍後再迎劫"
              onClick={props.onReturnToPrep}
              className="mt-3 rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--dim)]">
              ← 返回準備（雷劫待渡，不丟結算）
            </button>
          </>
        ) : pending ? (
          <>
            <p className="text-5xl" aria-hidden>{cfg.icon}</p>
            <p className="font-display mt-2 whitespace-nowrap text-center text-[clamp(1.35rem,7.5vw,1.875rem)] font-black" style={{ color: cfg.color }}>
              {isGate
                ? `第${CN_NUM[boltIdx] ?? boltIdx + 1}關・${["靈力關", "肉身關", "神識關"][boltIdx] ?? "神識關"}`
                : `第${CN_NUM[boltIdx] ?? boltIdx + 1}道${boltName}${boltIdx + 1 >= bolts ? "・最兇一道" : ""}`}
            </p>
            <p className="mt-1 text-center text-sm text-[var(--dim)]">
              以「{method ? labels[method] : ""}」迎劫
              {currentScore !== null && <>・目前抵擋 <span className="font-black text-[var(--jade)]">{currentScore} 分</span></>}
            </p>
            <div className="mt-4 flex gap-1.5" aria-label={`天雷進度 ${grades.length}/${bolts}`}>
              {Array.from({ length: bolts }, (_, i) => i).map((n) => {
                const g = grades[n];
                return (
                  <span key={n} className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black"
                    style={g
                      ? { backgroundColor: g.score >= 100 ? "#ffd75e" : g.score >= 70 ? cfg.color : "rgba(255,255,255,0.18)", color: "#111" }
                      : { backgroundColor: "rgba(0,0,0,0.6)", color: "var(--dim)" }}>
                    {g ? (g.score >= 100 ? "完" : g.score >= 70 ? "穩" : g.score >= 40 ? "偏" : "吃") : n + 1}
                  </span>
                );
              })}
            </div>

            {/* 時機光圈：ready 子階段不渲染，startBolt 同幀掛上並以虛擬
                截止時鐘 rAF 收攏，與判定計時同步；外圈與內圈重合瞬間點抵擋 */}
            <div className="relative mt-6 flex h-44 w-44 items-center justify-center" aria-hidden>
              <div className="absolute h-24 w-24 rounded-full border-2 border-dashed" style={{ borderColor: cfg.color }} />
              {boltState === "charge" && (
                <div key={`ring-${boltIdx}`} ref={ringRef} className="absolute h-24 w-24 rounded-full border-4"
                  style={{
                    borderColor: cfg.color,
                    boxShadow: `0 0 24px ${cfg.color}`,
                    transform: "scale(2.1)", opacity: 0.25,
                  }} />
              )}
              <span className="text-6xl">{boltState === "struck" ? (lastGrade && lastGrade.score >= 70 ? "🛡️" : cfg.icon) : cfg.icon}</span>
            </div>
            <p className="min-h-7 text-center text-lg font-black" style={{ color: cfg.color }} role="status">
              {boltState === "ready"
                ? (isGate ? "關卡威壓將至…光圈出現後重合瞬間點抵擋" : `${boltName}將至…光圈出現後重合瞬間點抵擋`)
                : boltState === "charge"
                  ? (isGate ? "關卡威壓匯聚中…光圈重合瞬間點抵擋！" : `${boltName}蓄勢中…光圈重合瞬間點抵擋！`)
                  : lastGrade ? `${lastGrade.label}（${lastGrade.score} 分）` : ""}
            </p>
            <button type="button" onClick={tapResist}
              disabled={boltState !== "charge" || props.resolving || finished}
              aria-label={finished ? "結算排隊中" : isGate ? "抵擋這一關" : "抵擋這一道天雷"}
              className="font-display mt-3 w-full rounded-2xl py-5 text-2xl font-black leading-normal tracking-[0.3em] text-black disabled:opacity-40"
              style={{ backgroundColor: cfg.color, boxShadow: `0 0 32px ${cfg.color}88` }}>
              {finished ? "⚡ 結算排隊中…" : "🛡️ 抵 擋"}
            </button>
            <div className="mt-3 flex w-full items-center justify-between gap-2">
              {/* 跳過/抵擋完成後計時器全取消，加速鈕隱藏，不留無效控制 */}
              {!finished && (
                <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速演出"}
                  aria-pressed={fast}
                  onClick={() => clock.toggleFast()}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
                  {fast ? "⏩ 加速中（點恢復）" : "⏩ 加速演出"}
                </button>
              )}
              <button type="button" aria-label={finished ? "結算排隊中" : "跳過抵擋演出，直接結算"}
                onClick={skipStrikes} disabled={props.resolving || finished || grades.length >= bolts}
                className={`rounded-full border px-4 py-2 text-xs disabled:opacity-40 ${finished ? "ml-auto" : ""}`}
                style={{ borderColor: cfg.color, color: cfg.color }}>
                {finished ? "⚡ 結算排隊中…" : "跳過演出（剩餘算穩健）"}
              </button>
            </div>
            {finished && (
              <div className="mt-4 w-full rounded-2xl border border-[var(--border)] bg-black/40 p-4" role="status"
                aria-label={`結算排隊中，已等待 ${queueElapsedSec} 秒`}>
                <p className="text-center text-sm font-black text-[#ffe9a8]">
                  ⚡ 結算排隊中・已等待 {queueElapsedSec} 秒
                </p>
                {/* 生成進度以真實階段呈現（不假裝百分比）：劇情生成→待渡確認→結算入帳 */}
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10" aria-hidden>
                  <div className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: props.resolveError ? "66%" : props.awaitingServer ? "33%" : props.resolving ? "82%" : "66%",
                      backgroundColor: cfg.color,
                    }} />
                </div>
                <ul className="mt-3 grid gap-1.5 text-left text-xs">
                  <li className={props.awaitingServer ? "font-bold text-[#ffe9a8]" : "text-[var(--jade)]"}>
                    {props.awaitingServer ? "⏳" : "✅"} 立威集劇情生成{props.awaitingServer ? "中（雷劫演出遮住等待，生成慢也會在這裡顯示進度）" : "完成"}
                  </li>
                  <li className={props.awaitingServer ? "text-[var(--dim)]" : "text-[var(--jade)]"}>
                    {props.awaitingServer ? "⌛" : "✅"} 待渡狀態確認{props.awaitingServer ? "：等劇情回來即自動送出結算" : "完成"}
                  </li>
                  <li className={props.resolveError ? "font-bold text-[#ffb0a3]" : props.resolving ? "font-bold text-[#ffe9a8]" : "text-[var(--dim)]"}>
                    {props.resolveError ? "❌ 結算失敗，待重試" : props.resolving ? "⏳ 雷劫結算入帳中" : "⌛ 雷劫結算排隊中"}
                  </li>
                </ul>
                {props.resolveError && (
                  <div className="mt-3 rounded-xl border border-[rgba(224,74,58,0.65)] bg-[rgba(224,74,58,0.12)] p-3">
                    <p className="text-center text-sm font-bold text-[#ffb0a3]">結算失敗：{props.resolveError}</p>
                    <p className="mt-1 text-center text-xs text-[var(--dim)]">同渡法、同分數重送，不重複結算、不需重整。</p>
                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      <button type="button" onClick={props.onRetryResolve} disabled={props.resolving}
                        aria-label="重試結算"
                        className="font-display rounded-xl bg-[var(--accent)] py-2.5 font-black text-[var(--on-accent)] disabled:opacity-50">
                        {props.resolving ? "結算送出中…" : "🔁 重試結算"}
                      </button>
                      <button type="button" onClick={props.onRecheckStatus} disabled={props.resolving}
                        aria-label="重新確認狀態"
                        className="rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
                        重新確認狀態
                      </button>
                    </div>
                  </div>
                )}
                {!props.resolveError && queueElapsedSec >= 45 && (
                  <div className="mt-3 text-center">
                    <p className="text-xs text-[var(--dim)]">已等待超過 45 秒，生成或結算可能卡住——重新確認狀態會對帳重送，不重複結算。</p>
                    <button type="button" onClick={props.onRecheckStatus}
                      aria-label="重新確認狀態"
                      className="font-display mt-2 w-full rounded-xl bg-[var(--accent)] py-3 font-black text-[var(--on-accent)]">
                      🔍 重新確認狀態
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

// ---------- 推演等待畫面 ----------
const WAIT_TIPS = [
  "【系統】選什麼都爽：三個選項每集依劇情生成，殊途同歸回同一主線，差別在爽法與獎勵。",
  "【系統】獎池品級隨境界解鎖：煉氣封頂寶品、築基仙品低機率、金丹正常、元嬰起神品——修為與章節俱進，別指望煉氣抽東皇鐘。每十抽保底寶品，50 抽保底不超過當前上限，溢出轉成長精華。抽卡左邊 10 抽、右邊全部抽完，不夠 10 抽才單抽。抽卡券獎池抽不到，只由任務與劇情獎勵領取。",
  "【系統】丹藥抽到自動服用入帳，不囤背包；符籙留著戰前準備用。",
  "【系統】築基不扛雷（築基丹/三關試煉，天道築基獎勵更高）；金丹起雷劫，元嬰起雷劫＋心魔雙考，怎麼渡都贏。迎劫推進前會確認、戰前準備推進鈕在清單最下方翻道具不誤觸；雷劫彈窗只在劇情頁開，翻背包只顯示待渡徽章，雷雲匯聚/選法階段可返回準備稍後再迎；跳過演出結算排隊會顯示生成進度與已等秒數，逾時可重新確認狀態，結算失敗彈窗內可同分數重試、不重複結算不需重整。",
  "【系統】任務完成自動結算領獎，不用手動領；打臉任務獎勵最肥。",
  "【系統】騷操作必掉機緣，腦洞也是戰力。",
  "【系統】選項不標莽/穩/騷、順序每集打亂，憑內容選——你的選擇會悄悄改變之後劇情的瘋狂程度：常選騷操作，世界越來越離譜；選穩佈局，場面降溫克制。",
  "【系統】拍賣與賭石錨定大事件：每週期各一場輪流，一場在週期中段、一場在大事件前一集戰前補給——決戰前先補給，別把靈石抽光。九宮格被動寶物（拍賣 5＋賭石 4）未收集者優先出現；重複獲得轉該寶物進化進度 +1（一階需 2、二階需 3，集滿直接進化播演出，滿階轉靈石＋抽卡券）——二周目集滿也不落空。",
  "【系統】法寶功法靈寵有耐久與等級：重複抽到不堆疊，直接升等補耐久；耐久歸零只是損壞待修、永不消失（+10 滿級也一樣），背包花靈石修回滿、費用隨品級。靈根抽到自動融合。",
  "【系統】戰力看品級：基礎戰力每高一品 x4，成長遞減封頂 +10——寶品滿級 217，仙品 +0 就 320，神品 +0 高達 1280，低品級疊再多也壓不過高品級。",
  "【系統】時間會流逝：打臉數日、閉關秘境數月、渡劫數年，境界越高單集跨度越長，不會化神還十六歲。",
  "【系統】大事件連戰鎖境：連戰 2-3 集期間境界鎖定、每集只跨數日，修為戰意蓄勢壓而不發；決戰大勝後造化灌體一次連破結算，壓縮的歲月閉關一次補跳。決戰集是專屬章節，篇幅與群像規格都高於日常集。",
  "【系統】聲望高了，宗門團寵與拍賣撿漏都會找上門。",
  "【系統】神器靈寵有進化路線：寶品以上法寶/功法/靈寵與被動寶物各有三段形態（如祖龍幼崽吃神獸精血→真龍→祖龍），材料只由大事件決戰掉落，背包/寶物牆點進化，下一集劇情點名新形態。",
  "【系統】戰力隨境界指數膨脹：煉氣百級，渡劫京級，後期戰天戰地戰空氣。",
  "【系統】本命技能：築基成功三選一（12 招三系），獨立按鈕在戰前準備階段（系統商城後、物品使用上方），不進物品欄、不佔道具名額。CD 3 集，點按蓄勢下一集釋放、再點一次可取消（不扣 CD 不計次數，決戰/演出自動觸發不可取消），推進時先播技能動畫（完整播放約 2.5 秒停在最後一幀，按「確認」才進章節，劇情在背景生成；與三階道具同時觸發只播一個：終極技＞三階道具＞一般技能，其餘一行列出，確認鍵只加技能動畫，升級動畫維持自動播）；自動觸發收斂不連發：大事件只決戰集自動終極、突破只演出集自動一次（CD 已好才放）、立威/壓制不自動、宿敵只決戰集自動終極，上一集剛放過下一集不連放。進化雙門檻拉長：二階需金丹＋使用滿 10 次、三階需元嬰＋終極滿 3 次，戰力 +15%/+35%/+70% 與裝備詞綴分開結算；輪迴可保留上限 +1 階或重抽。",
  "【系統】煉氣期一集可連破 1-3 層；築基後一階一階穩步升，每集只升一層——拍賣奪寶、賭石大漲、渡劫抵擋九十分以上、宿敵大打臉頓悟等機緣降臨時，才能連破跳階。跨大境界過考驗，雷越劈越兇（青雷→紫雷→金雷→滅世黑雷），但一定突破。",
];

function WaitingOverlay(props: {
  state: GameState | null; pendingChoice: string | null;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const timer = window.setInterval(() => setElapsed(Date.now() - t0), 100);
    return () => window.clearInterval(timer);
  }, []);
  const sec = elapsed / 1000;
  const stage = sec < 3 ? "推演天機" : sec < 7 ? "結算機緣" : sec < 12 ? "生成選項" : "天機較慢，系統加急中";
  const pct = Math.min(95, 100 * (1 - Math.exp(-sec / 6)));
  // 平台推演不提供逐字串流，字數以近集位數推估（目標劇情 200-280 字）
  const history = props.state?.genHistoryMs ?? [];
  const medianSec = history.length >= 3 ? medianMs(history) / 1000 : 18;
  const estChars = Math.min(280, Math.round(240 * Math.min(1, sec / Math.max(4, medianSec))));

  const personal: string[] = [];
  const st = props.state;
  if (st) {
    personal.push(`【戰績】${st.name}・${realmName(st.realmIdx)}・第 ${st.turn} 集，已打臉 ${st.faceSlaps} 次。`);
    const best = [...st.inventory].sort((a, b) => effPower(b) - effPower(a))[0];
    if (best) personal.push(`【鎮包之寶】${best.rarity}「${displayName(best)}」戰力 ${effPower(best)}，劇情中會派上用場。`);
    if (st.achievements.length) personal.push(`【成就】已解鎖 ${st.achievements.length} 項：${displayLabel(st.achievements[st.achievements.length - 1] ?? "")}`);
    if (st.lifespanLeft <= 15) personal.push(`【系統】壽元剩 ${Math.ceil(st.lifespanLeft)} 年，延壽機緣已在路上，突破在即。`);
  }
  const tips = [...personal, ...WAIT_TIPS];
  const tip = tips[Math.floor(sec / 3.5) % tips.length] ?? WAIT_TIPS[0];

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 px-6 backdrop-blur-sm" role="status" aria-label="系統推演中">
      <div className="relative flex h-36 w-36 items-center justify-center" aria-hidden>
        <div className="orbit-ring absolute inset-0 rounded-full border border-dashed border-[rgba(232,182,76,0.5)]" />
        <div className="orbit-ring-rev absolute inset-3 rounded-full border border-[rgba(63,216,199,0.35)]" />
        <span className="orbit-dot absolute left-1/2 top-0 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[var(--accent)] shadow-[0_0_12px_rgba(232,182,76,0.9)]" />
        <span className="orbit-dot-rev absolute bottom-3 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-[var(--jade)] shadow-[0_0_10px_rgba(63,216,199,0.9)]" />
        <div className="spin-slow text-6xl text-[var(--accent)] drop-shadow-[0_0_18px_rgba(232,182,76,0.6)]">☯</div>
      </div>

      <p className="font-display mt-5 text-xl font-black tracking-[0.25em] text-[var(--accent)]">{stage}…</p>
      {props.pendingChoice && (
        <p className="mt-2 max-w-sm text-center text-sm text-[var(--text)]">
          你選了「<span className="font-bold text-[#ffd75e]">{props.pendingChoice}</span>」，天機正在結算
        </p>
      )}
      <div className="mt-5 w-full max-w-sm" aria-hidden>
        <div className="h-2.5 overflow-hidden rounded-full border border-[rgba(232,182,76,0.4)] bg-black/60">
          <div className="h-full rounded-full bg-gradient-to-r from-[#b97f1e] via-[var(--accent)] to-[#ffe9a8] transition-[width] duration-200"
            style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-1.5 text-right text-xs text-[var(--dim)]">
          已推演 {sec.toFixed(1)} 秒・劇情生成約 {estChars}/240 字（估算）
          {history.length >= 3 && `・近 ${history.length} 集位數 ${medianSec.toFixed(1)} 秒`}
        </p>
      </div>

      <p key={tip} className="notice-in jade-frame mt-4 min-h-12 w-full max-w-sm rounded-xl bg-[rgba(63,216,199,0.06)] px-4 py-3 text-center text-sm leading-relaxed text-[var(--jade)]">
        {tip}
      </p>
      <div className="mt-3 flex gap-1.5" aria-hidden>
        {["推演天機", "結算機緣", "生成選項"].map((label, i) => (
          <span key={label} className={`rounded-full px-2.5 py-1 text-[11px] ${
            (sec < 3 ? 0 : sec < 7 ? 1 : 2) === i
              ? "bg-[rgba(232,182,76,0.2)] font-bold text-[#ffd75e]"
              : "bg-black/40 text-[var(--dim)]"}`}>{label}</span>
        ))}
      </div>
    </div>
  );
}

// ---------- 開局序章（背景故事，系統未覺醒的低谷段） ----------
// 取名後立刻顯示（程式內建文本，每種出身 5 篇隨機抽）；第一章在背景生成，
// 讀完點繼續多半已備好，等待變成閱讀。
// 重生序章改三幕分段演出（前世落幕→輪迴→新身睜眼）：逐段點擊、可跳過，
// 伺服器模板注入前世稱號/宿敵名/最強寶物；舊存檔無 prologueActs 時把全文
// 段落切三幕照樣演出。宿敵預告與進入第一章在最後一幕才出現。
function PrologueScreen(props: {
  state: GameState;
  openingStatus: "idle" | "generating" | "ready" | "error";
  prologueShownMs: number | null;
  openingReadyMs: number | null;
  prefetchStatus: "idle" | "generating" | "ready";
  onContinue: () => void;
  onRetryOpening: () => void;
  onAbandon: () => void;
  abandoning: boolean;
}) {
  const { state } = props;
  const [genSec, setGenSec] = useState(0);
  useEffect(() => {
    if (props.openingStatus !== "generating") return;
    const t0 = Date.now();
    const timer = window.setInterval(() => setGenSec((Date.now() - t0) / 1000), 200);
    return () => window.clearInterval(timer);
  }, [props.openingStatus]);
  const ready = props.openingStatus === "ready" || state.openingReady;
  const paragraphs = state.prologue.split("\n").filter(Boolean);
  const isRebirth = state.rebirthCount > 0;
  const acts = !isRebirth ? [] : state.prologueActs.length >= 3 ? state.prologueActs : (() => {
    const third = Math.max(1, Math.ceil(paragraphs.length / 3));
    const titles = ["前世落幕", "輪迴", state.rebirthMode === "newlife" ? "新身睜眼" : "原身睜眼"];
    return titles.map((title, i) => ({
      kicker: ["第一幕", "第二幕", "第三幕"][i] ?? "",
      title,
      body: paragraphs.slice(i * third, (i + 1) * third).join("\n"),
    })).filter((a) => a.body);
  })();
  const ceremony = acts.length >= 2;
  const [actIdx, setActIdx] = useState(0);
  useEffect(() => { setActIdx(0); }, [state.prologueTitle, state.rebirthCount]);
  // 換幕回頂：下一幕按鈕在頁尾，不回頂會停在新一幕的半路
  useEffect(() => { if (ceremony) window.scrollTo({ top: 0 }); }, [actIdx, ceremony]);
  const act = ceremony ? acts[Math.min(actIdx, acts.length - 1)] : undefined;
  const lastAct = !ceremony || actIdx >= acts.length - 1;
  const actParagraphs = act ? act.body.split("\n").filter(Boolean) : paragraphs;
  return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-16 pt-6">
      <div className="text-center">
        <div className="text-4xl text-[var(--accent)]" aria-hidden>☯</div>
        <p className="mt-3 text-xs tracking-[0.35em] text-[var(--dim)]">— 系統覺醒之前 —</p>
        <h1 className="font-display mt-1.5 text-3xl font-black tracking-wide">
          {state.prologueTitle || `序章・${state.origin}`}
        </h1>
        <p className="mt-2 text-sm text-[var(--dim)]">
          {state.name}・十六歲・{state.origin}
          {isNgPlusOrigin(state.origin) && <NgPlusBadge />}
          {isRebirth && (
            <span className="ml-1.5 inline-block rounded-full bg-[rgba(63,216,199,0.16)] px-1.5 py-0.5 align-middle text-[10px] font-black text-[var(--jade)]">
              第{state.rebirthCount + 1}世・{state.rebirthMode === "newlife" ? "轉世新人生" : "原身重生"}
            </span>
          )}
        </p>
      </div>

      {ceremony && act && (
        <div className="mt-6 flex items-center justify-center gap-2" aria-label={`序章三幕進度：第 ${actIdx + 1} 幕，共 ${acts.length} 幕`}>
          {acts.map((a, i) => (
            <span key={a.kicker} className={`rounded-full px-2.5 py-1 text-xs font-black ${i === actIdx
              ? "bg-[rgba(232,182,76,0.2)] text-[#ffd75e] ring-1 ring-[rgba(232,182,76,0.7)]"
              : i < actIdx ? "text-[var(--jade)]" : "text-[var(--dim)] opacity-60"}`}>
              {i < actIdx ? "✓ " : ""}{a.kicker}・{a.title}
            </span>
          ))}
        </div>
      )}

      <section key={ceremony ? actIdx : "full"} className="sys-frame story-in mt-4 rounded-2xl p-5"
        aria-label={ceremony && act ? `序章${act.kicker}・${act.title}` : "背景故事"}>
        {ceremony && act && (
          <p className="realm-pop font-display mb-4 text-center text-2xl font-black tracking-[0.2em] text-[#ffd75e]">
            {act.kicker}・{act.title}
          </p>
        )}
        <div className="novel-body font-display text-[17px] leading-loose">
          {actParagraphs.map((para, i) => (
            <p key={i} className={i === 0 ? "novel-dropcap" : para.startsWith("「") ? "novel-dialogue" : undefined}>
              {para}
            </p>
          ))}
        </div>
        {lastAct && (
          <p className="mt-5 border-t border-[rgba(232,182,76,0.25)] pt-3 text-center text-sm text-[var(--dim)]">
            —— 而命運的齒輪，正在這一夜悄悄轉動。
          </p>
        )}
      </section>

      {ceremony && !lastAct && (
        <>
          <button
            type="button"
            onClick={() => setActIdx((i) => Math.min(i + 1, acts.length - 1))}
            className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)]"
            aria-label={`下一幕：${acts[actIdx + 1]?.kicker}・${acts[actIdx + 1]?.title}`}
          >
            {acts[actIdx + 1]?.kicker}・{acts[actIdx + 1]?.title} →
          </button>
          <div className="mt-3 flex items-center justify-between text-xs text-[var(--dim)]">
            <span>{ready ? "第一章已備好，演完三幕即可進入" : `第一章背景生成中… ${genSec.toFixed(0)} 秒`}</span>
            <button type="button" onClick={() => setActIdx(acts.length - 1)}
              className="underline underline-offset-2" aria-label="跳過序章演出，直接到最後一幕">
              跳過演出 ≫
            </button>
          </div>
        </>
      )}

      {lastAct && state.rival && (
        <section className="mt-4 rounded-xl border border-[rgba(224,74,58,0.45)] bg-[rgba(224,74,58,0.07)] px-4 py-3" aria-label="宿敵預告">
          <p className="font-display font-black text-[#ff9a8a]">
            🤡 宿敵・{state.rival.archetype}（名字第一章揭曉）
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--text)]">
            {state.rival.relation}，口頭禪「{state.rival.catchphrase}」。
            第一章她/他就會來羞辱你——之後每隔一兩集就帶著更強的靠山回來刷臉，每次都被打臉，
            只能望著你的背影望塵莫及。
            {state.rival.pastLifeMemory && "她/他帶模糊前世記憶，見你莫名眼熟心悸，嘴上更兇掩飾心虛。"}
          </p>
          <p className="mt-1.5 text-sm leading-relaxed">
            <span className="font-bold text-[var(--jade)]">即將綁定{state.systemType}{isNgPlusSystem(state.systemType) && <NgPlusBadge />}：</span>
            <span className="text-[var(--text)]">{SYSTEM_DESC[state.systemType]}</span>
          </p>
        </section>
      )}

      {lastAct && (
        <>
          <button
            type="button"
            disabled={!ready}
            onClick={props.onContinue}
            className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-60"
            aria-label={ready ? "繼續，進入第一章系統覺醒" : "第一章生成中"}
          >
            {ready
              ? "⚡ 繼續——系統覺醒，第一章"
              : props.openingStatus === "error"
                ? "第一章生成失敗"
                : `☯ 第一章生成中… ${genSec.toFixed(0)} 秒（先讀序章）`}
          </button>
          {ceremony && (
            <div className="mt-3 text-center">
              <button type="button" onClick={() => setActIdx(0)}
                className="text-xs text-[var(--dim)] underline underline-offset-2" aria-label="重看序章三幕演出">
                ↺ 重看三幕
              </button>
            </div>
          )}
        </>
      )}
      {!ready && props.openingStatus === "generating" && (
        <p key={Math.floor(genSec / 4)} className="notice-in jade-frame mt-3 rounded-xl bg-[rgba(63,216,199,0.06)] px-4 py-3 text-center text-sm leading-relaxed text-[var(--jade)]">
          {WAIT_TIPS[Math.floor(genSec / 4) % WAIT_TIPS.length]}
        </p>
      )}
      {props.openingStatus === "error" && (
        <button type="button" onClick={props.onRetryOpening}
          className="mt-2.5 w-full rounded-lg border border-[rgba(232,182,76,0.6)] py-2.5 text-sm text-[var(--accent)]">
          重新生成第一章
        </button>
      )}
      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--dim)]">
        {ready ? "第一章已備好，讀完序章即可進入劇情" : "第一章背景生成中，先讀序章"}
      </p>
      <div className="mt-4 text-center">
        <button type="button" disabled={props.abandoning} onClick={props.onAbandon}
          className="text-xs text-[var(--dim)] underline underline-offset-2">
          {isRebirth ? "放棄這一世（繼承全失，回到開局）" : "放棄這一局，重新取名"}
        </button>
      </div>
    </main>
  );
}

// ---------- 開局 ----------
function StartScreen(props: {
  inherited: string | null;
  starting: boolean;
  onStart: (name: string, origin: (typeof ORIGINS)[number], systemType: (typeof SYSTEMS)[number]) => void;
}) {
  const [name, setName] = useState(randomName);
  const [origin, setOrigin] = useState<string>(() => pickRandom(ORIGINS));
  const [systemType, setSystemType] = useState<string>(() => pickRandom(SYSTEMS));

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-10 pt-6">
      <div className="text-center">
        <div className="text-4xl text-[var(--accent)]" aria-hidden>☯</div>
        <h1 className="font-display mt-2 text-3xl font-black tracking-wide">修仙系統模擬器</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          廢柴開局、系統覺醒、抽卡打臉、一路飛升。<br />怎麼選都爽，差別只在爽法。<br />
        </p>
        {props.inherited && (
          <p className="mx-auto mt-3 w-fit rounded-full border border-[rgba(232,182,76,0.6)] bg-[rgba(232,182,76,0.1)] px-3 py-1 text-xs text-[#ffd75e]">
            繼承天賦：{props.inherited}（修煉速度 +20%）
          </p>
        )}
      </div>

      <section className="sys-frame mt-6 rounded-2xl p-4" aria-label="抽出身與系統">
        <label htmlFor="hero-name" className="text-xs tracking-widest text-[var(--dim)]">道號</label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="hero-name" value={name} maxLength={12}
            onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/40 px-3 py-2.5 font-display text-lg outline-none focus:border-[var(--accent)]"
            aria-label="主角名字"
          />
          <button type="button" onClick={() => setName(randomName())}
            className="shrink-0 rounded-lg border border-[var(--border)] px-3 text-sm text-[var(--dim)]">
            隨機
          </button>
        </div>

        <div className="mt-4">
          <OriginSystemPicker origins={ORIGINS} systems={SYSTEMS}
            origin={origin} systemType={systemType}
            onOrigin={setOrigin} onSystemType={setSystemType} />
        </div>
        <button
          type="button" disabled={props.starting || !name.trim()}
          onClick={() => props.onStart(name.trim(), origin as (typeof ORIGINS)[number], systemType as (typeof SYSTEMS)[number])}
          className="font-display mt-3 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-50"
        >
          {props.starting ? "系統覺醒中…" : "⚡ 開始修仙，系統覺醒"}
        </button>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">煉氣一層 → 渡劫飛升 → 仙界篇（真仙→金仙→太乙→大羅→準聖→聖人→天道）無盡延續<br />成仙後可重生：原身重生同背景同宿敵，或新人生自選/抽（含輪迴專屬轉世仙尊・因果系統），名字沿用不重取<br />舞台：山村 → 宗門 → 上界 → 仙界 → 諸天 → 戰天道、戰虛空</p>
      </section>
    </main>
  );
}

// ---------- 狀態面板 ----------
// ---------- 小丑宿敵卡 ----------
function RivalCard({ state }: { state: GameState }) {
  const r = state.rival;
  if (!r && !state.pastRivals.length) return null;
  const gap = r ? state.realmIdx - r.realmIdx : 0;
  const gapText = !r ? "" : gap >= 9 ? "已被你遠遠甩開" : gap > 0 ? "已被你甩在身後" : "還敢跟你叫囂";
  return (
    <section className="mt-3 rounded-xl border border-[rgba(224,74,58,0.45)] bg-[rgba(224,74,58,0.07)] px-3.5 py-3" aria-label="宿敵卡">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-display font-black text-[#ff9a8a]">🤡 宿敵・{r ? r.archetype : "已退場"}</span>
        {r && <span className="font-display text-lg font-black">{r.name}</span>}
        {r && <span className="text-xs text-[var(--dim)]">{realmName(r.realmIdx)}・{gapText}</span>}
      </p>
      {r && (
        <>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            {r.relation}。口頭禪「{r.catchphrase}」，標誌動作：{r.signature}。
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            <span className="rounded-full bg-[rgba(224,74,58,0.18)] px-2 py-0.5 font-bold text-[#ff9a8a]">👋 被打臉 {r.faceSlaps} 次</span>
            <span className="rounded-full bg-black/35 px-2 py-0.5 text-[var(--dim)]">心態：{r.mood}</span>
            {r.pastLifeMemory && (
              <span className="rounded-full bg-[rgba(255,200,60,0.16)] px-2 py-0.5 font-bold text-[#ffd75e]">🌫 模糊前世記憶：覺得你眼熟心悸</span>
            )}
            <span className="rounded-full bg-black/35 px-2 py-0.5 text-[var(--dim)]">
              {r.faceSlaps === 0 ? "即將登場羞辱你" : `還會帶靠山「${r.nextAid}」回來送臉`}
            </span>
          </div>
          <div className="mt-2" aria-label="與宿敵境界差距">
            <div className="flex items-center gap-2 text-[10px] text-[var(--dim)]">
              <span className="w-14 shrink-0">{r.name} {realmName(r.realmIdx)}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/60">
                <span className="block h-full rounded-full bg-[#e0564a]"
                  style={{ width: `${Math.max(4, Math.min(100, ((r.realmIdx + 1) / Math.max(1, state.realmIdx + 1)) * 100))}%` }} />
              </span>
              <span className="shrink-0">你 {realmName(state.realmIdx)}</span>
            </div>
          </div>
        </>
      )}
      {state.pastRivals.length > 0 && (
        <p className="mt-2 text-[11px] leading-relaxed text-[var(--dim)]">
          🌫 已望塵莫及退場：{state.pastRivals.join("；")}
        </p>
      )}
    </section>
  );
}

function StatusPanel(props: { state: GameState; onAbandon: () => void; abandoning: boolean }) {
  const { state } = props;
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const hpPct = Math.max(0, Math.min(100, (state.hp / state.maxHp) * 100));
  const danger = state.lifespanLeft <= 10;

  return (
    <section className="sys-frame rounded-2xl p-4" aria-label="角色狀態">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display break-words text-xl font-black leading-snug">
            {state.name}
            <span className="mt-0.5 flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs font-normal leading-relaxed text-[var(--dim)]">
              <span className="whitespace-nowrap">{state.identityTitle || state.origin}</span>
              {state.turn > 3 && state.identityTitle && state.identityTitle !== state.origin
                ? <span className="whitespace-nowrap opacity-70">・出身{state.origin}</span> : null}
              {state.identityPrevTitle && state.turn + 1 - state.identityChangedTurn <= 2 && state.turn > 3
                ? <span className="whitespace-nowrap text-[#ffe9a8]">・情報未傳開，對手還認舊身份</span> : null}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-[var(--accent)]">
            【{state.systemType}】{isNgPlusSystem(state.systemType) && <NgPlusBadge />}
            {isNgPlusOrigin(state.origin) && <span className="text-[var(--dim)]">出身{state.origin}</span>}
            {isNgPlusOrigin(state.origin) && <NgPlusBadge />}
            {state.rebirthCount > 0 && (
              <span className="ml-1.5 inline-block rounded-full bg-[rgba(63,216,199,0.16)] px-1.5 py-0.5 align-middle text-[10px] font-black text-[var(--jade)]">
                第{state.rebirthCount + 1}世・{state.rebirthMode === "newlife" ? "轉世新人生" : "原身重生"}
              </span>
            )}
            {state.inheritedTalent ? `・${state.inheritedTalent}` : ""}
          </p>
          <p className="mt-1.5 flex flex-wrap gap-1.5">
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${
              state.route === "魔修" ? "bg-[rgba(224,74,58,0.18)] text-[#ff9a8a]"
              : state.route === "正派" ? "bg-[rgba(63,216,199,0.14)] text-[var(--jade)]"
              : "bg-black/40 text-[var(--dim)]"}`}>
              {state.route === "未定" ? "🧭 尚未拜入宗門・村莊闖蕩"
                : state.route === "魔修" ? `😈 魔修路線${state.sect ? `・${state.sect}` : ""}`
                : state.route === "散修" ? "🧭 散修獨行"
                : `🏯 正派${state.sect ? `・${state.sect}` : ""}`}
            </span>
            {state.pendingFortune && (
              <span className="whitespace-nowrap rounded-full bg-[rgba(255,200,60,0.18)] px-2 py-0.5 text-[11px] font-bold text-[#ffd75e]">
                ✨ 機緣降臨：選宗門！
              </span>
            )}
            {state.pendingTribulation && (
              <span className="whitespace-nowrap rounded-full bg-[rgba(224,74,58,0.2)] px-2 py-0.5 text-[11px] font-bold text-[#ff9a8a]">
                ⚡ {state.pendingTribulation.kind}待渡：突破至{state.pendingTribulation.targetRealm}
              </span>
            )}
            {signatureDef(state.signatureSkill.id) && state.signatureSkill.stage >= 1 && (
              <span className="whitespace-nowrap rounded-full bg-[rgba(255,200,60,0.16)] px-2 py-0.5 text-[11px] font-bold text-[#ffd75e]">
                🌟 {signatureDef(state.signatureSkill.id)?.name}・{signatureStageName(state.signatureSkill.stage)}（戰力 +{signaturePowerPct(state)}%）
              </span>
            )}
          </p>
        </div>
        <div className="max-w-[42%] shrink-0 text-right">
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            第 {state.turn} 集・{state.age} 歲
            {state.lastDelta?.timeLabel ? <span className="text-[var(--jade)]">（本集歲月 +{state.lastDelta.timeLabel}）</span> : null}
          </p>
          {confirmAbandon ? (
            <span className="mt-1 flex gap-1">
              <button type="button" disabled={props.abandoning} onClick={props.onAbandon}
                className="rounded-md bg-[var(--danger)] px-2 py-1 text-xs text-white">確認放棄</button>
              <button type="button" onClick={() => setConfirmAbandon(false)}
                className="rounded-md border border-[var(--border)] px-2 py-1 text-xs">取消</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmAbandon(true)}
              className="mt-1 text-xs text-[var(--dim)] underline underline-offset-2">放棄本局</button>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-4xl font-black leading-none text-[var(--accent)] drop-shadow-[0_0_14px_rgba(232,182,76,0.45)]">
            {realmName(state.realmIdx)}
          </p>
          <p className="mt-1.5 break-words text-xs leading-relaxed text-[var(--dim)]">
            {state.pendingTribulation
              ? `⚡ ${state.pendingTribulation.kind}待渡：成功突破至${state.pendingTribulation.targetRealm}`
              : state.realmIdx + 1 >= REALMS.length * LAYERS ? "下一關：九霄天劫，渡過即飛升"
              : (state.realmIdx + 1) % LAYERS === 0 ? `下一境：${realmName(state.realmIdx + 1)}（跨大境界・${state.realmIdx + 1 === LAYERS ? "築基試煉" : "雷劫關"}）`
              : `下一境：${realmName(state.realmIdx + 1)}`}
            ・舞台「{state.route === "未定" && !state.sect && majorOf(state.realmIdx) === 0 ? "村莊" : state.sect ? `${state.sect}・${STAGE_MAP[majorOf(state.realmIdx)]}` : STAGE_MAP[majorOf(state.realmIdx)]}」
            ・對手：{state.route === "未定" && !state.sect && majorOf(state.realmIdx) === 0 ? "村霸、地主與退婚家" : state.route === "魔修" ? "正派追殺者與魔道同門" : ENEMY_TIER[majorOf(state.realmIdx)]}
          </p>
        </div>
        <div className="shrink-0 text-right" aria-label={`戰力 ${formatPower(powerOf(state))}`}>
          <p className="text-[11px] tracking-widest text-[var(--dim)]">⚔️ 戰力</p>
          <p className="font-display text-3xl font-black leading-tight text-[#ffd75e] drop-shadow-[0_0_16px_rgba(255,200,60,0.55)]">
            {formatPower(powerOf(state))}
          </p>
          {state.lastDelta && state.lastDelta.powerGain > 0 && state.status === "playing" && (
            <span key={`${state.turn}-${state.lastDelta.powerGain}`}
              className="power-float block whitespace-nowrap text-sm font-black leading-tight text-[var(--jade)]">
              +{formatPower(state.lastDelta.powerGain)}
            </span>
          )}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={`靈根 ${rootTierOf(state).name}，修煉倍率 ${rootTierOf(state).mult}`}>
        <span className="rounded-full bg-[rgba(63,216,199,0.14)] px-2 py-0.5 font-bold text-[var(--jade)]">
          🌱 靈根：{rootTierOf(state).name}・修煉 x{rootTierOf(state).mult}
        </span>
        <span className="text-[var(--dim)]">
          {rootTierOf(state).need > 0
            ? `靈根精華 ${state.spiritRoot.essence}/${rootTierOf(state).need}，滿額進階${ROOT_TIERS[state.spiritRoot.tier + 1]?.name ?? ""}（抽到靈根自動融合）`
            : "靈根已圓滿，常駐生效"}
        </span>
      </p>
      {state.protoCollection.length > 0 && (() => {
        const t = passiveTotalsClient(state);
        const parts = [
          ...(t.power > 0 ? [`戰力 +${fmtPct(t.power)}`] : []),
          ...(t.cult > 0 ? [`修為 +${fmtPct(t.cult)}`] : []),
          ...(t.stones > 0 ? [`靈石 +${fmtPct(t.stones)}`] : []),
          ...(t.rep > 0 ? [`聲望 +${fmtPct(t.rep)}`] : []),
          ...(t.pity > 0 ? [`保底 -${t.pity}抽`] : []),
        ];
        return (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
            aria-label={`專屬被動 ${state.protoCollection.length} 件：${parts.join("、")}`}>
            <span className="rounded-full bg-[rgba(255,200,60,0.14)] px-2 py-0.5 font-bold text-[#ffd75e]">
              ✦ 被動寶物 {state.protoCollection.length} 件
            </span>
            <span className="text-[var(--dim)]">{parts.join("・")}・永久生效</span>
          </p>
        );
      })()}
      {(() => {
        const mats = (Object.keys(EVO_MATERIALS) as EvoMaterialKind[])
          .filter((k) => state.evoMaterials[k] > 0);
        const ready = readyEvolutions(state);
        if (!mats.length && !ready.length) return null;
        return (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
            aria-label={`進化材料：${mats.map((k) => `${EVO_MATERIALS[k].label} ${state.evoMaterials[k]}`).join("、")}${ready.length ? `；${ready.length} 件可進化` : ""}`}>
            <span className="rounded-full bg-[rgba(255,200,60,0.14)] px-2 py-0.5 font-bold text-[#ffd75e]">🧬 進化材料</span>
            <span className="text-[var(--dim)]">
              {mats.map((k) => `${EVO_MATERIALS[k].icon}${EVO_MATERIALS[k].label} x${state.evoMaterials[k]}`).join("・")}
              {ready.length ? `・✨ ${ready.length} 件可進化（背包/寶物牆）` : "・大事件決戰掉落"}
            </span>
          </p>
        );
      })()}
      <div className="mt-2" aria-label={`修為進度 ${state.cultivation}/${CULT_THRESHOLD}`}>
        <div className="h-3 overflow-hidden rounded-full border border-[rgba(232,182,76,0.4)] bg-black/60">
          <div
            className={`h-full rounded-full transition-all duration-700 ${state.pendingTribulation
              ? "bg-gradient-to-r from-[#e04a3a] via-[#ffd75e] to-[#fff3c4]"
              : "bg-gradient-to-r from-[#b97f1e] via-[var(--accent)] to-[#ffe9a8]"}`}
            style={{ width: `${Math.max(0, Math.min(100, (state.cultivation / CULT_THRESHOLD) * 100))}%` }}
          />
        </div>
        <p className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-[var(--dim)]">
          <span>
            {state.pendingTribulation
              ? `⚡ 修為已滿・${state.pendingTribulation.kind}待渡，成功突破至${state.pendingTribulation.targetRealm}`
              : (state.realmIdx + 1) % LAYERS === 0
                ? state.realmIdx + 1 === LAYERS
                  ? `距築基試煉還差 ${CULT_THRESHOLD - state.cultivation} 修為（滿格觸發築基三關，不扛雷）`
                  : `距雷劫還差 ${CULT_THRESHOLD - state.cultivation} 修為（滿格觸發跨大境界考驗）`
                : `距下一層（${realmName(state.realmIdx + 1)}）還差 ${CULT_THRESHOLD - state.cultivation} 修為`}
          </span>
          <span>修為 {state.cultivation}/{CULT_THRESHOLD}</span>
        </p>
        {state.cultivationPool > 0 && (
          <p className="mt-1 rounded-lg bg-[rgba(63,216,199,0.1)] px-2 py-1 text-xs text-[var(--jade)]" aria-label="丹藥修為已積蓄">
            🏺 丹藥修為已積蓄，推進劇情時化作突破
          </p>
        )}
      </div>

      <div className="mt-1 grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
        {[
          ["靈石", `${state.spiritStones}`, "💎"],
          ["抽卡券", `${state.tickets}`, "🎟"],
          ["氣運", `${state.luck}`, "🍀"],
          state.route === "魔修" ? ["魔威", `${state.demonMight}`, "😈"] : ["聲望", `${state.reputation}`, "🏮"],
          ["壽元", `${Math.ceil(state.lifespanLeft)} 年`, "⏳"],
          ["打臉", `${state.faceSlaps} 次`, "👋"],
        ].map(([label, value, icon]) => (
          <div key={label} className="rounded-lg bg-black/35 px-1 py-2">
            <p className="text-[11px] text-[var(--dim)]">{icon} {label}</p>
            <p className={`mt-0.5 text-sm font-bold ${label === "壽元" && state.lifespanLeft <= 10 ? "text-[var(--danger)]" : ""}`}>{value}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2" aria-label={`氣血 ${state.hp}/${state.maxHp}`}>
        <span className="text-[11px] text-[var(--dim)]">❤️ 氣血</span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/60">
          <div className={`h-full rounded-full transition-all duration-500 ${hpPct <= 25 ? "bg-[var(--danger)]" : "bg-[#e0564a]"}`}
            style={{ width: `${hpPct}%` }} />
        </div>
        <span className="text-[11px] text-[var(--dim)]">{state.hp}/{state.maxHp}</span>
      </div>
      {danger && state.status === "playing" && (
        <p className="notice-in mt-2 rounded-lg border border-[rgba(224,74,58,0.6)] bg-[rgba(224,74,58,0.12)] px-3 py-2 text-center text-xs text-[#ff9a8a]">
          ⏳ 壽元將盡，突破延壽的機緣就在下一集——選什麼都行，系統兜底。
        </p>
      )}
      <RivalCard state={state} />
    </section>
  );
}

// ---------- 劇情 ----------
function DeltaChips({ state }: { state: GameState }) {
  const d = state.lastDelta;
  if (!d) return null;
  const all = d.rewards.length ? d.rewards : [];
  const prep = all.filter((r) => r.startsWith("附加條件："));
  const numeric = all.filter((r) => !r.startsWith("附加條件：") && r.length <= 12 && /[+＋]/.test(r));
  const rest = all.filter((r) => !prep.includes(r) && !numeric.includes(r));
  const fallback: string[] = [];
  if (!all.length) {
    const push = (label: string, v: number) => { if (v !== 0) fallback.push(`${label} ${v > 0 ? "+" : ""}${v}`); };
    push("修為", d.cultivation); push("靈石", d.spiritStones); push("氣運", d.luck);
    push("聲望", d.reputation); push("氣血", d.hp);
    if (d.years > 0) fallback.push(`歲月 +${d.years} 年`);
    if (d.itemName) rest.push(`獲得：${d.itemName}`);
  }
  const chips = numeric.length ? numeric : fallback;
  if (!chips.length && !rest.length && !prep.length && !d.breakthrough) return null;
  return (
    <div className="mt-3">
      {state.pendingTribulation && (
        <p className="font-display notice-in mb-2 rounded-xl border border-[rgba(224,74,58,0.8)] bg-[rgba(224,74,58,0.14)] px-3 py-2.5 text-center text-lg font-black text-[#ff9a8a]">
          ⚡ {state.pendingTribulation.kind}將至！渡劫成功突破至{state.pendingTribulation.targetRealm}
        </p>
      )}
      {d.breakthrough && !state.pendingTribulation && (
        <p className="font-display notice-in mb-2 rounded-xl border border-[rgba(255,200,60,0.8)] bg-[rgba(255,190,40,0.14)] px-3 py-2.5 text-center text-lg font-black text-[#ffd75e]">
          {d.breakthroughKind === "tribulation"
            ? state.lastTribulation?.kind === "築基試煉" ? `🏯 築基成功・${d.breakthrough}` : `⚡ 渡劫成功・${d.breakthrough}`
            : `🎉 突破！${d.breakthrough}`}
        </p>
      )}
      <div aria-label="本集收穫清單">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--dim)]">{d.eventType}</span>
          <span className="text-[11px] font-bold text-[var(--accent)]">🎁 本集收穫</span>
          {chips.map((c) => (
            <span key={c} className="rounded-full bg-[rgba(63,216,199,0.14)] px-2 py-0.5 text-[11px] font-medium text-[var(--jade)]">
              {c}
            </span>
          ))}
          {d.powerGain > 0 && (
            <span className="rounded-full bg-[rgba(255,200,60,0.16)] px-2 py-0.5 text-[11px] font-black text-[#ffd75e]">
              ⚔️ 戰力 +{formatPower(d.powerGain)}
            </span>
          )}
        </div>
        {rest.length > 0 && (
          <ul className="mt-2 grid gap-1.5">
            {rest.map((r) => (
              <li key={r} className="break-words rounded-lg bg-[rgba(63,216,199,0.09)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--jade)]">
                {r}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// 劇情分段：AI 已換行就用其分段；舊劇情無換行則依句拆段，對話獨立成段
function storyParagraphs(story: string): string[] {
  const byLine = story.split(/\n+/).map((t) => t.trim()).filter(Boolean);
  if (byLine.length >= 3) return byLine;
  const sentences = story.match(/[^。！？…]+[。！？…]+[」』]?|[^。！？…]+$/g) ?? [story];
  const paras: string[] = [];
  let buf = "";
  for (const raw of sentences) {
    const sent = raw.trim();
    if (!sent) continue;
    if (sent.startsWith("「")) {
      if (buf) { paras.push(buf); buf = ""; }
      paras.push(sent);
    } else {
      buf += sent;
      if (buf.length >= 42) { paras.push(buf); buf = ""; }
    }
  }
  if (buf) paras.push(buf);
  return paras.length ? paras : [story];
}


// ---------- 本命技能按鈕（戰前準備階段、商城後物品使用上方，獨立按鈕四態） ----------
function SignatureSkillBar(props: { state: GameState; onArm: (suppressChoice: boolean) => void; arming: boolean; suppressChoice?: boolean }) {
  const { state } = props;
  const sk = state.signatureSkill;
  const def = signatureDef(sk.id);
  const ui = signatureUiState(state, { suppressChoice: props.suppressChoice });
  const schoolColor = def?.school === "爆種系" ? "#ff9a8a" : def?.school === "身法系" ? "#3fd8c7" : "#ffd75e";
  // toggle：未蓄勢點按蓄勢（需 CD 已好）、已蓄勢再點取消（不扣 CD 不計次）；
  // 決戰/演出自動觸發與覺醒演出不可取消也不需蓄勢，按鈕禁用＋文案講明
  const auto = predictAutoSkillTrigger(state, { suppressChoice: props.suppressChoice });
  const awakeningLocked = sk.armed && sk.awakening;
  const canToggle = !props.arming && ui.kind !== "unawakened" && !sk.pendingChoices.length
    && (sk.armed ? !auto && !awakeningLocked : ui.cdRemaining === 0 && !auto);
  const autoLabel = auto?.btPerformance ? "下一集突破演出自動觸發" : "下一集決戰自動終極";
  const stateText = sk.pendingChoices.length
    ? "三選一待選"
    : ui.kind === "unawakened"
      ? sk.dormant && def ? `前世沉睡・築基覺醒` : "未覺醒・築基三選一"
      : awakeningLocked
        ? "覺醒演出・下一集自動釋放・不可取消"
        : sk.armed && auto
          ? `已蓄勢・${autoLabel}・不可取消`
          : sk.armed
            ? "已蓄勢・下一集釋放・再點一次取消（不扣 CD）"
            : auto
              ? `${ui.label}・${autoLabel}・不需蓄勢、不可取消`
              : ui.kind === "charging"
                ? `蓄力中 ${3 - ui.cdRemaining}/3・還差 ${ui.cdRemaining} 集`
                : "可用・點按蓄勢，下一集觸發（再點可取消）";
  return (
    <section className="mt-2.5" aria-label="本命技能按鈕">
      <button type="button" disabled={!canToggle}
        onClick={() => props.onArm(Boolean(props.suppressChoice))} aria-pressed={sk.armed}
        aria-label={def && sk.stage >= 1
          ? `本命技能${def.name}${signatureStageName(sk.stage)}，${stateText}，${signatureProgressText(state)}`
          : `本命技能${stateText}`}
        className={`w-full rounded-2xl px-4 py-3.5 text-left leading-normal disabled:opacity-100 ${sk.armed ? "skill-armed-glow border-2" : "border"} ${ui.kind === "ultimate" && !sk.armed ? "god-glow" : ""}`}
        style={{
          borderColor: sk.armed ? schoolColor
            : ui.kind === "ultimate" ? "rgba(255,200,60,0.95)"
            : ui.kind === "ready" ? "rgba(232,182,76,0.75)"
            : ui.kind === "charging" ? "rgba(154,163,178,0.45)" : "rgba(154,163,178,0.35)",
          background: sk.armed
            ? `linear-gradient(165deg, ${schoolColor}45, ${schoolColor}1f 55%, rgba(16,20,28,0.94))`
            : ui.kind === "ultimate"
              ? "linear-gradient(165deg, rgba(224,74,58,0.22), rgba(16,20,28,0.94) 45%, rgba(255,200,60,0.14))"
              : ui.kind === "ready"
                ? "linear-gradient(165deg, rgba(232,182,76,0.16), rgba(16,20,28,0.94) 55%)"
                : "rgba(16,20,28,0.85)",
          boxShadow: sk.armed ? `0 0 22px ${schoolColor}66, inset 0 0 18px ${schoolColor}33` : undefined,
        }}>
        <span className="flex items-center gap-3">
          <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-2xl ${ui.kind === "unawakened" ? "opacity-45 grayscale" : ""}`}
            style={{ borderColor: sk.armed ? schoolColor : `${schoolColor}88`, background: sk.armed ? schoolColor : "rgba(0,0,0,0.4)" }} aria-hidden>
            {def ? def.icon : "🌟"}
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-display block break-words text-lg font-black leading-snug" style={{ color: def && sk.stage >= 1 ? schoolColor : "var(--dim)" }}>
              {sk.armed ? "✅ " : ""}{def ? `${def.name}${sk.stage >= 1 ? `・${signatureStageName(sk.stage)}` : ""}` : "本命技能"}
              {def && sk.stage >= 1 && (
                <span className="ml-2 align-middle text-xs font-black text-[#ffd75e]">戰力 +{signaturePowerPct(state)}%</span>
              )}
            </span>
            <span className={`mt-0.5 block leading-relaxed ${sk.armed ? "text-sm font-black" : "text-xs text-[var(--dim)]"}`}
              style={sk.armed ? { color: schoolColor } : undefined}>
              {def ? `${def.school}・` : ""}{stateText}
            </span>
            <span className="block text-xs leading-relaxed text-[var(--dim)]">
              {signatureProgressText(state)}
              {def && sk.stage >= 1 ? `・已觸發 ${sk.uses} 次・終極 ${sk.ultimateUses} 次` : ""}
            </span>
          </span>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${
            sk.armed ? "text-[#1a1206]"
            : ui.kind === "ultimate" ? "bg-[rgba(255,200,60,0.25)] text-[#ffd75e]"
            : ui.kind === "ready" ? "bg-[rgba(232,182,76,0.2)] text-[var(--accent)]"
            : "bg-black/45 text-[var(--dim)]"}`}
            style={sk.armed ? { background: schoolColor, boxShadow: `0 0 14px ${schoolColor}` } : undefined}>
            {awakeningLocked ? "🔒 覺醒演出"
              : sk.armed && auto ? "🔒 自動觸發"
                : sk.armed ? "✅ 已蓄勢" : ui.label}
          </span>
        </span>
        {ui.kind === "charging" && (
          <span className="mt-2.5 flex gap-1.5" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full"
                style={{ background: i < 3 - ui.cdRemaining ? "linear-gradient(90deg,#b97f1e,#ffd75e)" : "rgba(255,255,255,0.14)" }} />
            ))}
          </span>
        )}
      </button>
      <p className="mt-1.5 text-center text-[11px] text-[var(--dim)]">
        獨立按鈕：不進物品欄、不佔道具名額・CD 3 集・點按蓄勢、再點取消（不扣 CD 不計次數）・大事件只決戰自動終極、突破只演出集自動一次、立威/壓制不自動、宿敵只決戰集自動（自動觸發不可取消）
      </p>
    </section>
  );
}

// 築基三選一彈窗：三張技能卡，點選即時、下一集覺醒演出
function SignatureChoiceOverlay(props: { state: GameState; busy: boolean; onChoose: (skillId: string) => void }) {
  const { state } = props;
  const choices = state.signatureSkill.pendingChoices
    .map((id) => signatureDef(id)).filter((d): d is NonNullable<typeof d> => Boolean(d));
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/88 backdrop-blur-sm" role="dialog" aria-modal="true"
      aria-label="本命技能三選一" data-sfx-zone="custom">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-5 py-8 pb-safe-offset-28 [&>*]:shrink-0">
        <p className="text-center text-5xl" aria-hidden>🌟</p>
        <h2 className="font-display mt-3 text-center text-3xl font-black leading-normal text-[#ffd75e]">
          本命技能覺醒
        </h2>
        <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
          {majorOf(state.realmIdx) > 1
            ? "本命技能系統開啟——你早已築基、境界不變，系統補備三系隨機三招，選一招作你的本命技。"
            : "築基已成，丹田深處三道光華亮起——三系隨機三招，選一招作你的本命技。"}
          點選即時，<b className="text-[#ffd75e]">下一集覺醒演出</b>；戰前準備獨立按鈕、CD 3 集、
          進化雙門檻（二階金丹＋用滿 10 次、三階元嬰＋終極滿 3 次），戰力 +15% 起、與裝備詞綴分開結算。
        </p>
        <div className="mt-5 grid gap-3">
          {choices.map((def) => {
            const color = def.school === "爆種系" ? "#ff9a8a" : def.school === "身法系" ? "#3fd8c7" : "#ffd75e";
            return (
              <button key={def.id} type="button" disabled={props.busy}
                onClick={() => props.onChoose(def.id)}
                aria-label={`選擇本命技能${def.name}，${def.school}`}
                className="card-flip w-full rounded-2xl border px-4 py-4 text-left leading-normal disabled:opacity-50"
                style={{ borderColor: `${color}aa`, background: "linear-gradient(165deg, rgba(232,182,76,0.12), rgba(16,20,28,0.96) 55%)" }}>
                <span className="flex items-center gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-2xl"
                    style={{ borderColor: `${color}88`, background: "rgba(0,0,0,0.4)" }} aria-hidden>{def.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-display block text-xl font-black leading-snug" style={{ color }}>{def.name}</span>
                    <span className="text-xs font-bold text-[var(--dim)]">{def.school}・一階戰力 +15%・{def.imagery}</span>
                  </span>
                </span>
                <span className="mt-2 block text-sm leading-relaxed text-[#d8d2c2]">{def.desc}</span>
                <span className="mt-1 block text-xs leading-relaxed text-[var(--dim)]">
                  進化：二階（金丹＋使用 10 次，+35%）→ 三階終極（元嬰＋決戰終極 3 次，+70%）
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-center text-xs text-[var(--dim)]">
          選定後在戰前準備階段蓄勢（商城後、物品使用上方），不進物品欄、不佔道具名額；輪迴可保留上限 +1 階或重抽。
        </p>
      </div>
    </div>
  );
}

// 觸發動畫：仲裁勝出者獨播（12 招各一母題/三階道具登場），參考神品進化光柱+射線+逐字；
// 其餘同時觸發者面板一行列出，不連播。仲裁不變：終極技能 > 三階道具使用 > 一般技能。
// 技能動畫確認鍵（2026-12-27 用戶定案）：技能/終極完整播放約 2.5 秒、停在最後一幀
// 顯示技能名，玩家按「確認」才進章節——技能每隔幾集才出現，按一下是實質回饋；
// 劇情生成在背景進行（advancePromise 不等動畫），確認時未生成完在同一畫面顯示載入、
// 生成好自動進章節，不白屏。三階道具動畫維持 ≤1.4 秒自動播/可跳過，確認鍵只加技能；
// 升級（突破）動畫維持自動播不加確認（BreakthroughOverlay 不經此元件）。
const SKILL_ANIM_MS = 2500;
function TriggerAnimOverlay(props: {
  anim: TriggerAnimResult & { startedAt: number }; episodeReady: boolean; onClose: () => void;
}) {
  const { winner, others } = props.anim;
  const isSkill = winner.kind === "skill" || winner.kind === "ultimate";
  const motif = SKILL_MOTIFS[winner.skillId] ?? { cls: "motif-item", particles: "✨", hue: "rgba(255,200,60,0.5)" };
  const [played, setPlayed] = useState(false); // 技能動畫播滿 2.5 秒停幀，確認鍵浮現
  const [confirmed, setConfirmed] = useState(false); // 已確認但劇情未生成完：顯示載入等生成
  useEffect(() => {
    if (winner.kind === "ultimate") { sfx.fanfare(); vibrate([70, 50, 130]); }
    else { sfx.reveal(); vibrate([40, 40, 80]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useEffect(() => {
    // 依賴只綁 startedAt/episodeReady：頁面高頻 re-render 時 interval 不被反覆重置，
    // 否則 80ms 計時永遠跑不到、動畫卡住不收（probe 實測抓到）
    const check = () => {
      const elapsed = Date.now() - props.anim.startedAt;
      if (isSkill) {
        // 技能：播滿 2.5 秒停最後一幀等確認，絕不自動收（生成先好也等玩家確認）
        if (elapsed >= SKILL_ANIM_MS) setPlayed(true);
      } else if (elapsed >= 1400 || (props.episodeReady && elapsed >= 700)) {
        onCloseRef.current(); // 三階道具：維持自動播收尾
      }
    };
    const timer = window.setInterval(check, 80);
    check();
    return () => window.clearInterval(timer);
  }, [props.anim.startedAt, props.episodeReady, isSkill]);
  // 確認後劇情生成完成 → 自動進章節（載入畫面不白屏、不需再按一次）
  useEffect(() => {
    if (confirmed && props.episodeReady) onCloseRef.current();
  }, [confirmed, props.episodeReady]);
  const particleSpots = [
    { left: "12%", delay: "0s" }, { left: "28%", delay: "0.18s" }, { left: "44%", delay: "0.05s" },
    { left: "58%", delay: "0.24s" }, { left: "72%", delay: "0.1s" }, { left: "86%", delay: "0.3s" },
  ];
  const content = (
    <>
      <span aria-hidden className="debut-pillar pointer-events-none absolute left-1/2 top-0 h-full w-44 -translate-x-1/2 blur-md"
        style={{ background: `linear-gradient(to bottom, transparent, ${motif.hue} 45%, transparent)` }} />
      <span aria-hidden className="debut-rays pointer-events-none absolute left-1/2 top-1/2 h-[130vmax] w-[130vmax] -translate-x-1/2 -translate-y-1/2 opacity-20"
        style={{ background: `repeating-conic-gradient(from 0deg, ${motif.hue} 0deg 6deg, transparent 6deg 18deg)` }} />
      {[0, 1].map((i) => (
        <span key={i} aria-hidden
          className="aura-ring pointer-events-none absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
          style={{ borderColor: winner.color, animationDelay: `${i * 0.35}s`, ...(isSkill ? { animationDuration: "2.2s" } : {}) }} />
      ))}
      {particleSpots.map((spot, i) => (
        <span key={i} aria-hidden className="motif-particle pointer-events-none absolute bottom-[18%] text-3xl"
          style={{ left: spot.left, animationDelay: spot.delay, ...(isSkill ? { animationDuration: "2.4s" } : {}) }}>{motif.particles}</span>
      ))}
      <span className="relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center px-6 py-10">
        <span className="crowd-in rounded-full px-3 py-1 text-xs font-black tracking-[0.3em]"
          style={{ color: winner.color, background: "rgba(0,0,0,0.5)", border: `1px solid ${winner.color}88` }}>
          {winner.kind === "ultimate" ? "🌟 本 命 終 極 技" : winner.kind === "item" ? "🏆 三 階 道 具 祭 出" : "🌟 本 命 技 能"}
        </span>
        <span aria-hidden className={`${motif.cls} mt-5 block text-[7.5rem] leading-none`}
          style={{ filter: `drop-shadow(0 0 44px ${winner.color})`, ...(isSkill ? { animationDuration: "2.2s" } : {}) }}>{winner.icon}</span>
        <span className="font-display mt-3 block whitespace-nowrap text-[clamp(2rem,11vw,3.1rem)] font-black leading-tight"
          style={{ color: winner.color, textShadow: `0 0 36px ${winner.color}` }} aria-hidden>
          {[...winner.label].map((ch, i) => (
            <span key={i} className="debut-char inline-block" style={{ animationDelay: `${0.12 + i * 0.07}s` }}>{ch}</span>
          ))}
        </span>
        <span className="crowd-in mt-2 block text-sm font-bold text-[#ffe9a8]">{winner.sub}</span>
        <span className="crowd-in mt-1 block max-w-sm text-sm leading-relaxed text-[var(--dim)]">{winner.imagery}</span>
        {others.length > 0 && (
          <span className="crowd-in mt-4 block w-full rounded-xl border border-[rgba(232,182,76,0.5)] bg-[rgba(23,18,7,0.85)] px-3.5 py-2.5 text-sm font-bold text-[#ffd75e]">
            ⚡ 同時觸發：{others.map((o) => `${o.icon} ${o.label}`).join("、")}
          </span>
        )}
        {isSkill && !played && (
          // CSS 計時備援：JS interval 在背景/節流環境可能被凍結，animationend 保證
          // 2.5 秒後確認鍵必浮現（比照三階道具 trigger-anim-life 的生命週期保證）
          <span aria-hidden className="skill-played-timer pointer-events-none absolute h-px w-px opacity-0"
            onAnimationEnd={() => setPlayed(true)} />
        )}
        {isSkill ? (
          confirmed ? (
            <span className="mt-7 block" role="status" aria-label="技能已確認，劇情推演中">
              <span aria-hidden className="spin-slow mx-auto block h-9 w-9 rounded-full border-[3px] border-[rgba(232,182,76,0.25)] border-t-[var(--accent)]" />
              <span className="mt-3 block text-sm font-bold tracking-[0.25em] text-[#ffe9a8]">☯ 劇 情 推 演 中 …</span>
              <span className="mt-1 block text-xs text-[var(--dim)]">「{winner.label}」已釋放，生成完成自動進章節</span>
            </span>
          ) : played ? (
            <button type="button" autoFocus
              onClick={() => { sfx.success(); if (props.episodeReady) props.onClose(); else setConfirmed(true); }}
              aria-label={`確認技能${winner.label}已釋放，進入章節${props.episodeReady ? "" : "（劇情推演中）"}`}
              className="font-display crowd-in mt-7 block w-full max-w-xs rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-[0.3em] text-[var(--on-accent)] shadow-[0_0_32px_rgba(232,182,76,0.5)]">
              確 認
            </button>
          ) : (
            <span className="mt-7 block text-[11px] tracking-[0.3em] text-[var(--dim)]" role="status">
              技 能 演 出 中 …
            </span>
          )
        ) : (
          <span className="mt-6 block text-[11px] tracking-[0.3em] text-[var(--dim)]">點 任 意 處 跳 過</span>
        )}
      </span>
    </>
  );
  if (isSkill) {
    // 技能動畫不套 trigger-anim-life 自動淡出（停幀等確認），點畫面不跳過
    return (
      <div data-sfx-zone="custom" role="dialog" aria-modal="true"
        aria-label={`${winner.sub}：${winner.label}技能動畫，完整播放後按確認進入章節${others.length ? `；同時觸發：${others.map((o) => o.label).join("、")}` : ""}`}
        className="fixed inset-0 z-[65] block w-full overflow-hidden bg-[rgba(3,4,8,0.96)] text-center">
        {content}
      </div>
    );
  }
  return (
    <button type="button" onClick={props.onClose} data-sfx-zone="custom"
      onAnimationEnd={(e) => { if (e.animationName === "trigger-anim-life") props.onClose(); }}
      aria-label={`${winner.sub}：${winner.label}觸發動畫，點任意處跳過${others.length ? `；同時觸發：${others.map((o) => o.label).join("、")}` : ""}`}
      className="trigger-anim-life fixed inset-0 z-[65] block w-full cursor-pointer overflow-hidden bg-[rgba(3,4,8,0.96)] text-center">
      {content}
    </button>
  );
}

function StoryTab(props: { state: GameState; choosing: boolean; lastElapsed: number | null; prefetchStatus: "idle" | "generating" | "ready"; onChoose: (i: number) => void; onOpenBag: () => void }) {
  const { state } = props;
  const [paper, setPaper] = useState(() => localStorage.getItem("story-paper") === "1");
  const [serif, setSerif] = useState(() => localStorage.getItem("story-serif") !== "0");
  const baseParas = storyParagraphs(state.story);
  const opener = styleOpener(state);
  const paras = opener && baseParas.length
    ? [baseParas[0] as string, opener, ...baseParas.slice(1)]
    : baseParas;
  const btArc = state.breakthroughArc;
  const btChoice = btArc?.stage === "choice" && state.turn === btArc.choiceTurn;
  const btPerformance = btArc?.stage === "performance" && state.turn === btArc.performanceTurn;
  const btLabel = state.lastDelta?.btLabel || "";
  const eventName = btLabel && !btLabel.startsWith("契機")
    ? btLabel
    : state.lastDelta?.tribulationKind || state.lastDelta?.eventType || "日常";
  // 大事件專屬排版：章節名（連戰・階段／決戰・場景）＋紅金框，決戰集標題放大
  const arcChapter = state.lastDelta?.arcChapter || "";
  const isArc = Boolean(state.lastDelta?.arcLabel);
  const isArcFinale = isArc && (state.lastDelta?.arcStage ?? 0) >= (state.lastDelta?.arcTotal ?? 1);
  return (
    <section className="mt-4" aria-label="劇情">
      {state.systemNotice && (
        <p key={`${state.turn}-notice`} className="notice-in jade-frame rounded-xl bg-[rgba(63,216,199,0.06)] px-3.5 py-2.5 text-sm font-medium text-[var(--jade)]">
          <span className="mr-1.5 rounded bg-[rgba(63,216,199,0.18)] px-1.5 py-0.5 text-[11px] font-black">系統</span>
          {state.systemNotice}
        </p>
      )}
      {state.lastDelta?.arcLabel ? (
        <div key={`${state.turn}-arc`} className="arc-frame notice-in mt-3 rounded-xl px-3.5 py-2.5"
          aria-label={`大事件${state.lastDelta.arcLabel}，第${state.lastDelta.arcStage}集，共${state.lastDelta.arcTotal}集`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-display text-base font-black text-[#ffb3a3]">
              ⚔️ 大事件・{state.lastDelta.arcLabel}
            </p>
            <p className="text-xs font-black tracking-widest text-[#ffd75e]">
              連戰 {state.lastDelta.arcStage}/{state.lastDelta.arcTotal}
              {state.lastDelta.arcStage >= state.lastDelta.arcTotal ? "・落幕" : "・未完"}
            </p>
          </div>
          <div className="mt-2 flex gap-1.5" aria-hidden>
            {Array.from({ length: state.lastDelta.arcTotal }, (_, i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full"
                style={{
                  background: i < (state.lastDelta?.arcStage ?? 0)
                    ? "linear-gradient(90deg,#e04a3a,#ffd75e)" : "rgba(255,255,255,0.14)",
                }} />
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--dim)]">
            {state.lastDelta.arcStage >= state.lastDelta.arcTotal
              ? "大事件落幕：連戰蓄勢一次結算，造化灌體連破、歲月閉關補跳，決戰大獎已入帳——下一場連戰正在醞釀。"
              : "連戰鎖境中：境界鎖定、本集只跨數日，修為戰意蓄勢壓而不發——決戰大勝後一次灌體連破。拍賣/賭石/渡劫順延至決戰後，宿敵只會混入敵方陣營，專心連戰。"}
          </p>
        </div>
      ) : null}
      {(() => {
        const ready = readyEvolutions(state);
        if (!ready.length) return null;
        const first = ready[0] as { label: string; next: string; where: string };
        return (
          <button type="button" onClick={props.onOpenBag}
            aria-label={`進化材料已齊：${first.label}可進化為${first.next}，去${first.where}進化`}
            className="notice-in mt-3 w-full rounded-xl border border-[rgba(255,200,60,0.65)] bg-[rgba(255,190,40,0.12)] px-3.5 py-2.5 text-left text-sm font-bold text-[#ffe9a8]">
            🧬 進化材料已齊：「{first.label}」可進化為「{first.next}」{ready.length > 1 ? `等 ${ready.length} 件` : ""}——點我去{first.where}進化，形態與台詞都會變
          </button>
        );
      })()}
      {btLabel ? (
        <div key={`${state.turn}-bt`} className="arc-frame notice-in mt-3 rounded-xl px-3.5 py-2.5"
          aria-label={`突破關卡${btLabel}，第${state.lastDelta?.btStage}階段，共${state.lastDelta?.btTotal}階段`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-display text-base font-black text-[#ffd75e]">
              ⚡ {btLabel}
            </p>
            <p className="text-xs font-black tracking-widest text-[#ffb3a3]">
              破境之路 {state.lastDelta?.btStage}/{state.lastDelta?.btTotal}
              {btChoice && btArc && btArc.suppressCount > 0 ? `・已蓄勢 ${btArc.suppressCount}/3 層` : ""}
            </p>
          </div>
          <div className="mt-2 flex gap-1.5" aria-hidden>
            {Array.from({ length: state.lastDelta?.btTotal ?? 3 }, (_, i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full"
                style={{
                  background: i < (state.lastDelta?.btStage ?? 0)
                    ? "linear-gradient(90deg,#ffd75e,#e04a3a)" : "rgba(255,255,255,0.14)",
                }} />
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--dim)]">
            {btChoice && btArc && btArc.suppressCount >= 3
              ? "壓無可壓，天劫感應——這一集必須突破。"
              : btChoice
              ? "九層圓滿，契機已至——怎麼破，由你選。"
              : btLabel.startsWith("突破")
                ? "契機已至，考驗將至——這一關，破給全場看。"
                : "新境界威壓全場——明知你已突破，還敢來挑釁。"}
          </p>
        </div>
      ) : null}
      <article key={state.turn}
        className={`story-in mt-3 rounded-2xl border p-5 ${paper ? "novel-paper border-[#d8c49a] bg-[#f3e9d2] text-[#2b2118] shadow-[inset_0_0_40px_rgba(160,120,60,0.18)]" : isArc ? "arc-frame" : "border-[var(--border)] bg-[var(--surface)]"}`}
        aria-label={`第${state.turn}集劇情正文`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className={`font-display font-black tracking-wide ${isArcFinale ? "text-2xl" : "text-xl"} ${paper ? (isArc ? "text-[#8a2a12]" : "text-[#5a3d12]") : isArc ? "text-[#ffb3a3]" : "text-[var(--accent)]"}`}>
              第{state.turn}集・{arcChapter || eventName}
            </h2>
            <p className={`mt-0.5 text-xs ${paper ? "text-[#8a7350]" : "text-[var(--dim)]"}`}>
              {state.name}・{realmName(state.realmIdx)}・{state.age}歲
              {state.lastDelta?.timeLabel ? `・本集歲月 ${state.lastDelta.timeLabel}` : ""}
              {state.lastDelta?.arcLocked ? "・🔒 連戰鎖境・蓄勢中" : isArcFinale ? "・🏆 蓄勢一次結算" : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <button type="button" aria-label={paper ? "切換暗色閱讀背景" : "切換紙色閱讀背景"} aria-pressed={paper}
              onClick={() => { setPaper(!paper); localStorage.setItem("story-paper", paper ? "0" : "1"); }}
              className={`rounded-full border px-2.5 py-1 text-[11px] ${paper ? "border-[#c9ae7c] text-[#5a3d12]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              {paper ? "🌙 暗色" : "📜 紙色"}
            </button>
            <button type="button" aria-label={serif ? "切換黑體字體" : "切換襯線字體"} aria-pressed={serif}
              onClick={() => { setSerif(!serif); localStorage.setItem("story-serif", serif ? "0" : "1"); }}
              className={`rounded-full border px-2.5 py-1 text-[11px] ${paper ? "border-[#c9ae7c] text-[#5a3d12]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              {serif ? "襯線" : "黑體"}
            </button>
          </div>
        </div>
        <div className={`novel-body mt-4 text-base ${serif ? "font-display" : ""}`} aria-label="劇情段落">
          {paras.map((para, i) => {
            const isHook = i === paras.length - 1 && paras.length >= 3;
            // 只有純對話段（以「開頭）才走金色引用排版；敘述段夾對話照常敘述，
            // 否則壓制集等段段有引號的劇情整頁金字、看起來雜亂（2026-12-25）
            const isDialogue = para.startsWith("「") && !isHook;
            return (
              <p key={i}
                className={`${i === 0 ? "novel-dropcap" : ""} ${isDialogue ? "novel-dialogue" : ""} ${isHook ? "novel-hook" : ""}`}
                style={isHook ? { color: paper ? "#8a5a00" : "#ffd75e" }
                  : isDialogue ? { color: paper ? "#6b3a1f" : "#ffe9a8" } : undefined}>
                {para}
              </p>
            );
          })}
        </div>
        {paper
          ? <div className="mt-4 rounded-xl bg-[#241a0e] px-3 pb-3"><DeltaChips state={state} /></div>
          : <DeltaChips state={state} />}
      </article>

      <p className="font-display mt-5 text-center text-sm tracking-[0.3em] text-[var(--dim)]">
        {btChoice ? "— 契 機 已 至 ， 你 選 突 破 方 式 —"
          : btPerformance ? "— 考 驗 將 至 ， 你 選 去 向 —"
          : "— 下 一 集 ， 你 選 —"}
      </p>
      <p className="mt-1 text-center text-[11px] text-[var(--dim)]">
        {btChoice && btArc && btArc.suppressCount >= 3
          ? "壓制三次已滿，天劫感應壓無可壓：當場破境或閉關衝關二選一；選定後先進戰前準備（可跳過）"
          : btChoice
          ? "選擇即契機：當場破境、閉關衝關，或壓制蓄勢（上限三次）連破更多層；選定後先進戰前準備（可跳過）"
          : btPerformance
            ? "考驗將至，選定去向迎劫破境；選定後先進戰前準備（可跳過）"
            : "選定後先進戰前準備：抽獎、逛商城、用道具當附加條件（可跳過）"}
      </p>
      {/* 選項卡：隱去莽/穩/騷標籤與邊框色、順序由伺服器打亂，憑內容選；
          等高排版，爽點/獎勵各佔一行（2026-12-25 離譜值改版） */}
      <div className="mt-3 grid gap-2.5">
        {state.options.map((opt, i) => (
          <button
            key={`${state.turn}-${i}`} type="button" disabled={props.choosing}
            onClick={() => props.onChoose(i)}
            aria-label={`選項${i + 1}：${opt.label}`}
            className={`flex min-h-[6.75rem] flex-col rounded-2xl border bg-[var(--surface)] p-4 text-left transition-colors active:bg-[var(--surface2)] disabled:opacity-50 ${btChoice ? "god-glow" : ""}`}
            style={{ borderColor: btChoice ? "rgba(255,200,60,0.85)" : "rgba(232,182,76,0.35)" }}
          >
            <span className="flex items-start gap-2.5">
              <span className="font-display mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[rgba(232,182,76,0.55)] text-xs font-black leading-none text-[var(--accent)]">{i + 1}</span>
              <span className="font-display min-w-0 flex-1 text-base font-bold leading-6">{opt.label}</span>
            </span>
            <span className="mt-2 block text-xs leading-5 text-[var(--dim)]">🔥 爽點：{opt.risk}</span>
            <span className="block text-xs leading-5 text-[var(--dim)]">🎁 {opt.rewardHint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------- 系統商城 ----------
type ShopItem = GameData["shop"][number];
function ShopList(props: { state: GameState; shop: ShopItem[]; onBuy: (id: string) => void; buying: boolean }) {
  if (!props.shop.length) return <p className="text-sm text-[var(--dim)]">商城貨架刷新中…</p>;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {props.shop.map((item) => {
        const style = RARITY_STYLE[item.rarity] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
        const afford = props.state.spiritStones >= item.price;
        return (
          <div key={item.id} className="rounded-xl border p-3" style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.35))` }}>
            <p className="text-[11px] tracking-widest" style={{ color: style.text }}>{item.rarity}・{item.type}</p>
            <p className="font-display mt-0.5 font-black" style={{ color: style.text }}>{item.name}</p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{item.desc}</p>
            <p className="mt-1 text-xs text-[var(--jade)]">效果：{item.effect}</p>
            <button type="button" disabled={props.buying || !afford} onClick={() => props.onBuy(item.id)}
              aria-label={`購買${item.name}，${item.price}靈石`}
              className="mt-2 w-full rounded-lg border border-[rgba(232,182,76,0.6)] py-2 text-sm font-bold text-[var(--accent)] disabled:opacity-40">
              💎 {item.price} 靈石買下
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ---------- 戰前準備 ----------
function PrepScreen(props: {
  state: GameState; shop: ShopItem[]; prepIndex: number;
  option: GameState["options"][number] | undefined;
  storyDeferred: Record<StoryEventKind, number>;
  prepItemIds: string[]; prepDrawnNames: string[]; onToggleItem: (id: string) => void;
  prepDrawLog: Item[]; drawing: boolean; onDraw: (count: 1 | 10 | "all", payWith: "stones" | "tickets") => void;
  onBuy: (id: string) => void; buying: boolean;
  onBack: () => void; onAdvance: (skip: boolean) => void; advancing: boolean;
  onArmSkill: (suppressChoice: boolean) => void; armingSkill: boolean;
  // 雷劫待渡中返回準備：推進鈕改迎劫入口，劇情已推進、附加條件已結算
  tribMode: boolean; tribLabel: string;
  // 下一集推演狀態（待渡/迎劫前顯示）；迎劫確認取消時 idle 重觸發補備
  prefetchStatus: PrefetchStatus; prefetchTurn: number | null;
  onConfirmCancel: () => void;
}) {
  const { state } = props;
  const discount = state.systemType === "抽獎系統";
  const priceScale = 1 + majorOf(state.realmIdx);
  const singleCost = Math.round(100 * priceScale * (discount ? 0.8 : 1));
  const tenCost = Math.round(900 * priceScale * (discount ? 0.8 : 1));
  // 全部抽完：十連價優先、餘數單抽價（與伺服器一致）
  const affordable = (balance: number, tenPrice: number, singlePrice: number) => {
    const tens = Math.floor(balance / tenPrice);
    const singles = Math.floor((balance - tens * tenPrice) / singlePrice);
    return { count: tens * 10 + singles, cost: tens * tenPrice + singles * singlePrice };
  };
  const allStones = affordable(state.spiritStones, tenCost, singleCost);
  const allTickets = affordable(state.tickets, 9, 1);
  const [showAllItems, setShowAllItems] = useState(false);
  const rarityRank: Record<string, number> = { "神品": 0, "仙品": 1, "寶品": 2, "靈品": 3, "凡品": 4 };
  const prepItems = [...state.inventory].sort((a, b) =>
    (a.type === "符籙" ? 0 : 1) - (b.type === "符籙" ? 0 : 1) ||
    (rarityRank[a.rarity] ?? 9) - (rarityRank[b.rarity] ?? 9) || effPower(b) - effPower(a));
  const visiblePrepItems = showAllItems ? prepItems : prepItems.slice(0, 12);
  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  // 迎劫（突破演出集）推進確認：翻道具誤觸推進鈕不再直接引動雷劫，
  // 先確認「迎劫破境／再準備一下」，取消留在戰前準備
  const tribNext = !props.tribMode
    && state.breakthroughArc?.stage === "performance"
    && state.turn === state.breakthroughArc.performanceTurn
    && state.realmIdx === state.breakthroughArc.fromRealmIdx
    && !state.pendingTribulation;
  const tribTarget = state.breakthroughArc
    ? realmName(state.breakthroughArc.toRealmIdx + Math.min(state.breakthroughArc.suppressCount, 3))
    : "";
  const [confirmTribSkip, setConfirmTribSkip] = useState<boolean | null>(null);
  const requestAdvance = (skip: boolean) => {
    if (tribNext) { setConfirmTribSkip(skip); return; }
    props.onAdvance(skip);
  };
  return (
    <section className="mt-4" aria-label="戰前準備">
      <div className="sys-frame rounded-2xl p-4">
        <p className="font-display text-xl font-black text-[var(--accent)]">⚔️ 戰前準備</p>
        {props.tribMode ? (
          <p className="mt-1.5 text-sm">
            <span className="font-bold text-[#ffb0a3]">⚡ 雷劫待渡準備</span>
            <span className="text-[var(--dim)]">（迎劫前的最後整理）</span>
          </p>
        ) : props.option && (
          <p className="mt-1.5 text-sm">
            你選了：<span className="font-bold text-[#ffd75e]">{props.option.label}</span>
            <span className="text-[var(--dim)]">（🔥 {props.option.risk}）</span>
          </p>
        )}
        <p className="mt-1 text-xs text-[var(--dim)]">抽獎、購物、用道具都會變成本集附加條件，劇情必須兌現效果。💎 {state.spiritStones}・🎟 {state.tickets}</p>
        {props.tribMode && (
          <p className="notice-in mt-2 rounded-lg border border-[rgba(224,74,58,0.7)] bg-[rgba(224,74,58,0.14)] px-3 py-2 text-xs font-bold text-[#ffb0a3]"
            aria-label="雷劫待渡提示">
            ⚡ 雷劫待渡・{props.tribLabel}：劇情已推進、附加條件已結算，這裡可抽卡購物整理背包；準備好點「迎劫破境」回來渡，結算不會丟。
          </p>
        )}
        {tribNext && (
          <p className="notice-in mt-2 rounded-lg border border-[rgba(224,74,58,0.7)] bg-[rgba(224,74,58,0.14)] px-3 py-2 text-xs font-bold text-[#ffb0a3]"
            aria-label="迎劫提示">
            ⚡ 本集推進即迎劫：{state.breakthroughArc?.kind}引動，突破至{tribTarget}。推進前會再確認，翻道具不會誤觸渡劫。
          </p>
        )}
        {(props.tribMode || tribNext) && (
          <p className={`notice-in mt-2 rounded-lg border px-3 py-2 text-xs font-bold ${nextEpisodeReady(state, props.prefetchStatus, props.prefetchTurn)
            ? "border-[rgba(63,216,199,0.55)] bg-[rgba(63,216,199,0.1)] text-[var(--jade)]"
            : "border-[rgba(232,182,76,0.55)] bg-[rgba(232,182,76,0.1)] text-[#ffd75e]"}`}
            aria-label="下一集推演狀態">
            {nextEpisodeReady(state, props.prefetchStatus, props.prefetchTurn)
              ? "☯ 下一集已備好：迎劫/推進後直接接上，不用等推演"
              : "☯ 下一集推演中：背景備劇情中，迎劫互動會遮住等待"}
          </p>
        )}
        {!props.tribMode && storyEventPreview(state, props.storyDeferred) && (
          <p className="notice-in mt-2 rounded-lg border border-[rgba(255,200,60,0.6)] bg-[rgba(255,190,40,0.12)] px-3 py-2 text-xs font-bold text-[#ffe9a8]"
            aria-label="本次推進機緣預告">
            {storyEventPreview(state, props.storyDeferred)}（先抽卡存錢再推進，別把靈石抽光）
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <button type="button" disabled={props.advancing} onClick={() => requestAdvance(true)}
            aria-label={props.tribMode ? "迎劫破境" : tribNext ? "跳過準備，迎劫推進" : "跳過準備，直接推進"}
            className="rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)] disabled:opacity-50">
            {props.tribMode ? "⚡ 迎劫破境" : "⏩ 跳過，直接推進"}
          </button>
          <button type="button" disabled={props.advancing} onClick={props.onBack}
            className="rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)] disabled:opacity-50">
            {props.tribMode ? "← 返回劇情（待渡）" : "← 返回改選"}
          </button>
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display font-black">🎴 ① 抽卡</p>
        {(() => { const pool = poolInfo(state.realmIdx); return (
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs" aria-label="獎池品級上限">
          <span className="rounded-md border px-2 py-0.5 font-bold"
            style={{ color: RARITY_STYLE[pool.cap]?.text, borderColor: RARITY_STYLE[pool.cap]?.border, background: RARITY_STYLE[pool.cap]?.bg }}>
            獎池上限 {pool.cap}（{pool.capPct}）
          </span>
          <span className="text-[var(--dim)]">品級隨境界解鎖，修為與章節俱進・下一階段：{pool.nextHint}</span>
        </p> ); })()}
        <p className="mt-1 text-xs text-[var(--dim)]">
          新抽到的卡效果會在結算兌現，劇情只點名一件關鍵道具。每十抽保底寶品以上・已累積 {state.pity}/50 抽（50 抽保底{poolInfo(state.realmIdx).cap === "神品" ? "仙品以上" : `${poolInfo(state.realmIdx).cap}，溢出轉成長精華`}）
          {discount ? "・抽獎系統八折中" : ""}{priceScale > 1 ? `・抽卡價隨境界 x${priceScale}` : ""}・抽卡券只由任務/劇情領取，獎池不產券
        </p>
        <div className="mt-2.5 grid grid-cols-2 gap-2.5">
          {state.spiritStones >= tenCost ? (
            <>
              <button type="button" disabled={props.drawing}
                onClick={() => props.onDraw(10, "stones")}
                aria-label={`靈石10抽，花費 ${tenCost} 靈石`}
                className="font-display rounded-xl bg-[var(--accent)] px-2 py-2.5 font-black leading-tight text-[var(--on-accent)] shadow-[0_0_20px_rgba(232,182,76,0.3)] disabled:opacity-40">
                靈石10抽
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">💎 {tenCost}</span>
              </button>
              <button type="button" disabled={props.drawing}
                onClick={() => props.onDraw("all", "stones")}
                aria-label={`靈石全部抽完，共 ${allStones.count} 抽，花費 ${allStones.cost} 靈石`}
                className="font-display rounded-xl border-2 border-[var(--jade)] bg-[rgba(63,216,199,0.1)] px-2 py-2.5 font-black leading-tight text-[var(--jade)] disabled:opacity-40">
                靈石全部抽完
                <span className="block text-xs font-bold opacity-90">{allStones.count} 抽・💎 {allStones.cost}</span>
              </button>
            </>
          ) : (
            <button type="button" disabled={props.drawing || state.spiritStones < singleCost}
              onClick={() => props.onDraw(1, "stones")}
              aria-label={`靈石單抽，花費 ${singleCost} 靈石`}
              className="col-span-2 rounded-xl border border-[rgba(232,182,76,0.6)] py-2.5 text-sm font-bold text-[var(--accent)] disabled:opacity-40">
              靈石單抽（💎 {singleCost}）{state.spiritStones < singleCost ? "・靈石不足" : `・再 ${tenCost - state.spiritStones} 靈石可十抽`}
            </button>
          )}
          {state.tickets >= 9 ? (
            <>
              <button type="button" disabled={props.drawing}
                onClick={() => props.onDraw(10, "tickets")}
                aria-label="抽卡券10抽，花費 9 張抽卡券"
                className="font-display rounded-xl border border-[rgba(232,182,76,0.6)] px-2 py-2.5 font-black leading-tight text-[var(--accent)] disabled:opacity-40">
                抽卡券10抽
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">🎟 9</span>
              </button>
              <button type="button" disabled={props.drawing}
                onClick={() => props.onDraw("all", "tickets")}
                aria-label={`抽卡券全部抽完，共 ${allTickets.count} 抽，花費 ${allTickets.cost} 張抽卡券`}
                className="font-display rounded-xl border-2 border-[var(--jade)] bg-[rgba(63,216,199,0.1)] px-2 py-2.5 font-black leading-tight text-[var(--jade)] disabled:opacity-40">
                抽卡券全部抽完
                <span className="block text-xs font-bold opacity-90">{allTickets.count} 抽・🎟 {allTickets.cost}</span>
              </button>
            </>
          ) : (
            <button type="button" disabled={props.drawing || state.tickets < 1}
              onClick={() => props.onDraw(1, "tickets")}
              aria-label="抽卡券單抽，花費 1 張抽卡券"
              className="col-span-2 rounded-xl border border-[var(--border)] py-2.5 text-sm disabled:opacity-40">
              抽卡券單抽（🎟 1）{state.tickets < 1 ? "・抽卡券不足" : `・再 ${9 - state.tickets} 張可十抽`}
            </button>
          )}
        </div>
        {state.spiritStones < singleCost && state.tickets < 1 && (
          <p className="mt-2.5 text-xs text-[var(--dim)]">靈石與抽卡券都不足——推進劇情、完成任務就能賺回來。</p>
        )}
        {props.drawing && <p className="mt-3 text-center text-sm text-[var(--dim)]">✨ 天機運轉中…</p>}
        {props.prepDrawLog.length > 0 && (
          <p className="mt-3 rounded-lg bg-[rgba(63,216,199,0.1)] px-3 py-2 text-center text-xs font-bold text-[var(--jade)]" aria-label="本集已抽摘要">
            🎴 本集已抽 {props.prepDrawLog.length} 發・最高{bestRarity(props.prepDrawLog)}
            {props.prepDrawnNames.length > 0 ? `・新卡登場：${props.prepDrawnNames.join("、")}` : "・效果已即時入帳"}
          </p>
        )}
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display font-black">🛒 ② 系統商城</p>
        <p className="mt-0.5 text-xs text-[var(--dim)]">商品隨境界刷新，買下後在下方選用。</p>
        <div className="mt-2.5">
          <ShopList state={state} shop={props.shop} onBuy={props.onBuy} buying={props.buying} />
        </div>
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display font-black">🌟 ③ 本命技能（獨立按鈕，不佔道具名額）</p>
        <p className="mt-0.5 text-xs text-[var(--dim)]">劇情選定後在這裡蓄勢（再點一次可取消，不扣 CD；決戰/演出自動觸發不可取消），推進時先播觸發動畫（與三階道具同時觸發只播一個，終極技優先），下一集演出兌現。</p>
        <SignatureSkillBar state={state} onArm={props.onArmSkill} arming={props.armingSkill}
          suppressChoice={state.breakthroughArc?.stage === "choice"
            && state.turn === state.breakthroughArc.choiceTurn
            && props.prepIndex === 2 && state.breakthroughArc.suppressCount < 3} />
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display font-black">🎒 ④ 使用道具（最多 3 件，已選 {props.prepItemIds.length}）</p>
        <p className="mt-0.5 text-xs text-[var(--dim)]">符籙消耗一張；法寶/功法/靈寵祭出扣 1 點耐久，歸零損壞待修、不會消失（背包花靈石修回滿）。丹藥已自動服用、靈根已自動融合常駐生效，都不用在這裡選。共 {state.inventory.length} 件，先顯示最有用的 {visiblePrepItems.length} 件。</p>
        {state.inventory.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">背包是空的，先抽卡或逛商城。</p>
        ) : (
          <div className="mt-2.5 grid gap-2">
            {visiblePrepItems.map((item) => {
              const selected = props.prepItemIds.includes(item.id);
              const consumable = item.type === "丹藥" || item.type === "符籙" || item.type === "消耗品";
              const broken = isBroken(item);
              return (
                <button key={item.id} type="button" aria-pressed={selected} disabled={broken}
                  aria-label={broken ? `${item.name}損壞待修，無法祭出，先去背包修復` : `${selected ? "取消使用" : "使用"}${item.name}`}
                  onClick={() => props.onToggleItem(item.id)}
                  className={`rounded-xl border p-3 text-left ${broken ? "border-[rgba(224,74,58,0.55)] bg-[rgba(224,74,58,0.08)] opacity-75" : selected ? "border-[var(--jade)] bg-[rgba(63,216,199,0.1)]" : "border-[var(--border)] bg-black/25"}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold">{selected ? "✅ " : ""}{displayName(item)}{!isDurableType(item.type) && item.type !== "體質" && item.count > 1 ? ` x${item.count}` : ""}</span>
                    <span className="shrink-0 text-[11px] text-[var(--dim)]">{item.rarity}・{item.type}{evoStageOf(item) >= 2 ? "・🏆三階" : ""}{isUniqueItem(item) ? "・唯一" : ""}・{broken ? "🔧 損壞待修・先去背包修復" : consumable ? "消耗" : `祭出扣耐久・戰力 ${effPower(item)}`}</span>
                  </span>
                  <span className="mt-1 block text-xs text-[var(--dim)]">{item.desc}</span>
                  <AffixChips item={item} compact />
                  <DurabilityBar item={item} />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {prepItems.length > 12 && (
        <button type="button" onClick={() => setShowAllItems((v) => !v)}
          className="mt-3 w-full rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)]">
          {showAllItems ? "收起道具清單" : `顯示全部 ${prepItems.length} 種道具`}
        </button>
      )}

      {(props.prepItemIds.length > 0 || props.prepDrawnNames.length > 0 || state.signatureSkill.armed) && (
        <div className="jade-frame mt-4 rounded-2xl bg-[rgba(63,216,199,0.06)] p-4" aria-label="附加條件清單">
          <p className="font-display font-black text-[var(--jade)]">📋 本集附加條件清單</p>
          <ul className="mt-1.5 grid gap-1 text-sm">
            {state.signatureSkill.armed && signatureDef(state.signatureSkill.id) && (
              <li>🌟 本命技能「{signatureDef(state.signatureSkill.id)?.name}」已蓄勢・下一集釋放（不佔道具名額）</li>
            )}
            {props.prepDrawnNames.map((n) => <li key={`drawn-${n}`}>🎴 新抽到的「{n}」（結算兌現）</li>)}
            {props.prepItemIds.map((id) => {
              const item = state.inventory.find((i) => i.id === id);
              return item ? <li key={id}>🧪 使用「{displayName(item)}」：{item.desc}{item.maxDurability > 0 ? `（祭出扣 1 耐久，剩 ${item.durability - 1}/${item.maxDurability}）` : ""}</li> : null;
            })}
          </ul>
          <p className="mt-1.5 text-xs text-[var(--dim)]">推進時作為附加提示詞注入，AI 劇情必須兌現。</p>
        </div>
      )}

      {/* 推進鈕改流內（2026-12-27 誤觸修復）：不再 fixed 浮在道具清單上方，
          翻道具永遠不會被推進鈕覆蓋、也不會誤觸；滑到清單底才按得到 */}
      <button type="button" disabled={props.advancing} onClick={() => requestAdvance(false)}
        aria-label={props.tribMode ? "迎劫破境" : tribNext ? "推進劇情，迎劫破境" : "推進劇情"}
        className="font-display mt-5 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)] disabled:opacity-50">
        {props.advancing ? "推演中…" : props.tribMode ? "⚡ 迎劫破境" : tribNext ? "⚡ 推進劇情・迎劫" : "⚡ 推進劇情"}
      </button>
      <p className="mt-2 text-center text-xs text-[var(--dim)]">
        {props.tribMode ? "雷劫待渡中，點上方按鈕回雷劫彈窗迎劫" : "推進鈕在清單最下方，翻道具不會誤觸"}
      </p>

      {confirmTribSkip !== null && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 px-4 pb-safe-offset-6 pt-10 sm:items-center"
          role="dialog" aria-modal="true" aria-label="迎劫確認">
          <div className="arc-frame w-full max-w-md rounded-2xl p-5">
            <p className="text-center text-5xl" aria-hidden>⚡</p>
            <p className="font-display mt-2 text-center text-2xl font-black text-[#ffb0a3]">
              迎劫破境？
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
              推進後即引動<span className="font-black text-[#ffd75e]">{state.breakthroughArc?.kind}</span>，
              通過考驗突破至<span className="font-black text-[#ffd75e]">{tribTarget}</span>。
              {confirmTribSkip ? "（跳過準備：不帶附加條件）" : "（帶目前選好的附加條件）"}
              <br />還沒準備好可以先回去抽卡、用道具、整理背包。
            </p>
            <div className="mt-5 grid gap-2.5">
              <button type="button" aria-label="迎劫破境"
                onClick={() => { const skip = confirmTribSkip; setConfirmTribSkip(null); props.onAdvance(skip); }}
                className="font-display w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)]">
                ⚡ 迎劫破境
              </button>
              <button type="button" aria-label="再準備一下"
                onClick={() => { setConfirmTribSkip(null); props.onConfirmCancel(); }}
                className="w-full rounded-xl border border-[var(--border)] py-3.5 text-base text-[var(--dim)]">
                再準備一下
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- 抽獎結果彈窗（與戰前準備狀態隔離，關閉即清除） ----------
const RARITY_RANK: Record<string, number> = { "神品": 0, "仙品": 1, "寶品": 2, "靈品": 3, "凡品": 4 };
function bestRarity(items: Item[]): string {
  return [...items].sort((a, b) => (RARITY_RANK[a.rarity] ?? 9) - (RARITY_RANK[b.rarity] ?? 9))[0]?.rarity ?? "凡品";
}
// 十連卡面一行結果：長說明（轉化成長/覺醒/自動服用細節）壓成一句，
// 卡面只留名稱＋品階＋一行結果，詳細去背包看（2026-12-25 用戶回報排版擠）
function compactDrawResult(item: Item): string {
  const eff = item.autoEffect || "";
  const awaken = eff.match(/覺醒詞綴【([^】]+)】/)?.[1];
  const awakenShort = awaken ? `✦${awaken.split("・")[1] ?? awaken}` : "";
  const level = eff.match(/現 \+(\d+)/)?.[1];
  const stones = eff.match(/靈石 \+(\d+)/)?.[1];
  const first = (eff.split(/[，；]/)[0] ?? "").trim().replace(" +", "+");
  if (item.autoKind === "convert") {
    if (awakenShort) return `🔁+1 ${awakenShort}`;
    return level ? `🔁+1・現+${level}` : stones ? `🔁靈石+${stones}` : "🔁已轉化";
  }
  if (item.autoKind === "overflow") {
    if (awakenShort) return `🌟溢出 ${awakenShort}`;
    return level ? `🌟溢出+1現+${level}` : "🌟溢出轉精華";
  }
  if (item.autoKind === "decompose") return `♻️${first || "已分解"}`;
  if (item.autoKind === "fuse") {
    const root = eff.match(/融合進階：(.+?)（/)?.[1];
    return root ? `🌱${root}` : `🌱${first || "已融合"}`;
  }
  if (item.autoUsed || item.autoKind === "use") return `💊${first || "已服用"}`;
  if (item.autoKind === "awaken") return awakenShort || "✦詞綴覺醒";
  if (item.affixes.length) {
    const last = item.affixes[item.affixes.length - 1];
    return `戰力${effPower(item)}✦${last?.label.split("・")[1] ?? ""}`;
  }
  return `戰力${effPower(item)}${item.maxDurability > 0 ? `・耐久${item.maxDurability}` : ""}`;
}

function DrawResultModal(props: { drawn: Item[]; copied: boolean; notices: string[]; summary: DrawSummary | null; onClose: () => void }) {
  const { drawn } = props;
  const single = drawn.length === 1;
  const bulk = drawn.length > 10;
  const summary = props.summary;
  // 全部抽完彙總：高品級（寶品以上）依名稱分組計數
  const highGroups = (() => {
    const map = new Map<string, { name: string; rarity: string; type: string; count: number }>();
    for (const d of drawn) {
      if ((RARITY_RANK[d.rarity] ?? 9) > 2) continue;
      const key = `${d.rarity}|${d.name}`;
      const g = map.get(key);
      if (g) g.count += 1;
      else map.set(key, { name: d.name, rarity: d.rarity, type: d.type, count: 1 });
    }
    return [...map.values()].sort((a, b) =>
      (RARITY_RANK[a.rarity] ?? 9) - (RARITY_RANK[b.rarity] ?? 9) || b.count - a.count);
  })();
  const used = drawn.filter((d) => d.autoKind === "use").length;
  const decomposed = drawn.filter((d) => d.autoKind === "decompose").length;
  const fused = drawn.filter((d) => d.autoKind === "fuse").length;
  const converted = drawn.filter((d) => d.autoKind === "convert").length;
  const kept = drawn.length - used - decomposed - fused - converted;
  const title = drawn.some((d) => d.rarity === "神品") ? `🌟 神品降世！天道震動！${bulk ? `（共 ${drawn.length} 抽）` : ""}`
    : drawn.some((d) => d.rarity === "仙品") ? `✨ 仙品出世！${bulk ? `（共 ${drawn.length} 抽）` : ""}`
    : single ? "抽卡結果"
    : bulk ? `全部抽完・共 ${drawn.length} 抽・最高${bestRarity(drawn)}`
    : `10抽結果・最高${bestRarity(drawn)}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center"
      role="dialog" aria-modal="true" aria-label="抽獎結果" onClick={props.onClose}>
      <div className="sys-frame notice-in max-h-[86vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-4 pb-safe-offset-24 sm:rounded-3xl sm:pb-4"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-lg font-black text-[var(--accent)]">{title}</p>
          <button type="button" onClick={props.onClose} aria-label="關閉抽獎結果"
            className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--dim)]">✕ 關閉</button>
        </div>
        <p className="mt-1 text-xs text-[var(--dim)]">
          共 {drawn.length} 件・最高{bestRarity(drawn)}
          {kept > 0 ? `・${kept} 件入背包` : ""}
          {used > 0 ? `・💊 ${used} 件自動服用` : ""}
          {fused > 0 ? `・🌱 ${fused} 件靈根自動融合` : ""}
          {converted > 0 ? `・🔁 ${converted} 件已擁有轉化成長` : ""}
          {decomposed > 0 ? `・♻️ ${decomposed} 件凡品自動分解` : ""}
        </p>
        {props.copied && !bulk && <p className="mt-1 text-xs text-[var(--jade)]">【複製系統】觸發！最強的一張已複製一份。</p>}
        {bulk ? (
          <div aria-label="全部抽完彙總">
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="品級統計">
              {["神品", "仙品", "寶品", "靈品", "凡品"].map((r) => {
                const n = summary?.rarityCounts[r] ?? drawn.filter((d) => d.rarity === r).length;
                const style = RARITY_STYLE[r] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
                return (
                  <span key={r} className="rounded-lg border px-2.5 py-1 text-sm font-black"
                    style={{ color: style.text, borderColor: style.border, background: style.bg, opacity: n > 0 ? 1 : 0.35 }}>
                    {r} x{n}
                  </span>
                );
              })}
            </div>
            {summary && (
              <p className="mt-2.5 rounded-lg bg-black/30 px-3 py-2 text-xs leading-relaxed" aria-label="總收益">
                花費 {summary.payWith === "stones" ? `💎 ${summary.cost} 靈石` : `🎟 ${summary.cost} 張抽卡券`}
                {summary.payWith === "stones"
                  ? `・回收 💎 ${summary.netStones + summary.cost}・淨消耗 💎 ${-summary.netStones}`
                  : `・回收 💎 ${summary.netStones} 靈石${summary.netTickets + summary.cost > 0 ? `・🎟 +${summary.netTickets + summary.cost}` : ""}`}
                {summary.poolGain > 0 ? `・修為蓄勢 +${summary.poolGain}` : ""}
                {summary.powerGain > 0 ? `・戰力 +${formatPower(summary.powerGain)}` : ""}
              </p>
            )}
            {highGroups.length > 0 ? (
              <div className="mt-3" aria-label="高品級列表">
                <p className="text-xs font-bold text-[var(--dim)]">寶品以上（{highGroups.reduce((a, g) => a + g.count, 0)} 件）</p>
                <ul className="mt-1.5 grid gap-1">
                  {highGroups.map((g) => {
                    const style = RARITY_STYLE[g.rarity] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
                    return (
                      <li key={`${g.rarity}-${g.name}`}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                        style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.35))` }}>
                        <span className="font-display text-sm font-black" style={{ color: style.text }}>{g.name}</span>
                        <span className="shrink-0 text-[11px]" style={{ color: style.text }}>{g.rarity}・{g.type}{g.count > 1 ? ` x${g.count}` : ""}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <p className="mt-3 text-xs text-[var(--dim)]">本批沒有寶品以上——保底精華與回收已入帳，推進劇情再戰。</p>
            )}
          </div>
        ) : single ? (
          <div className="mx-auto mt-3 max-w-[230px]">
            {drawn[0] && <ItemCard item={drawn[0]} index={0} big />}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-5 gap-1.5" aria-label="10抽結果">
            {drawn.map((item, i) => {
              const style = RARITY_STYLE[item.rarity] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
              return (
                <div key={`${item.id}-${i}`}
                  className={`${item.rarity === "神品" ? "god-glow" : "card-flip"} flex h-[92px] flex-col rounded-xl border-2 px-1 py-2 text-center`}
                  style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.45))`, animationDelay: `${i * 70}ms` }}>
                  <p className="truncate text-[9px] tracking-wide" style={{ color: style.text }}>{item.rarity}・{item.type.replace("消耗品", "消耗")}</p>
                  <p className="font-display mt-1 flex min-h-[30px] items-center justify-center text-[12px] font-black leading-tight" style={{ color: style.text }}>{item.name}</p>
                  <p className="mt-auto w-full truncate pt-1 text-[9px] leading-tight text-[var(--dim)]"
                    title={item.autoEffect || undefined}>
                    {compactDrawResult(item)}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {/* 底部只留任務完成等非重複提示；自動服用/轉化/分解清單卡面與彙總已交代，不再重複列 */}
        {props.notices.filter((n) => n.startsWith("🎯")).length > 0 && (
          <ul className="mt-3 grid gap-1 text-xs leading-relaxed text-[var(--jade)]">
            {props.notices.filter((n) => n.startsWith("🎯")).map((n, i) => <li key={`${n}-${i}`}>{n}</li>)}
          </ul>
        )}
        <button type="button" onClick={props.onClose}
          className="font-display mt-4 w-full rounded-xl bg-[var(--accent)] py-3.5 text-lg font-black tracking-widest text-[var(--on-accent)]">
          收下
        </button>
      </div>
    </div>
  );
}

// ---------- 抽卡 ----------
function ItemCard({ item, index, big }: { item: Item; index: number; big?: boolean }) {
  const style = RARITY_STYLE[item.rarity] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
  return (
    <div
      className={`${item.rarity === "神品" ? "god-glow" : "card-flip"} rounded-2xl border-2 p-3 text-center`}
      style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.45))`, animationDelay: `${index * 90}ms` }}
    >
      <p className="text-[11px] tracking-widest" style={{ color: style.text }}>{item.rarity}・{item.type}</p>
      <p className={`font-display mt-1 font-black leading-snug ${big ? "text-2xl" : "text-base"}`} style={{ color: style.text }}>
        {item.name}
      </p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--dim)]">{item.desc}</p>
      <span className="flex justify-center"><AffixChips item={item} compact /></span>
      {item.autoUsed || item.autoKind === "overflow" ? (
        <p className="mt-2 rounded-md bg-[rgba(63,216,199,0.14)] px-2 py-1 text-[11px] font-bold text-[var(--jade)]">
          {item.autoKind === "decompose" ? `♻️ 已自動分解：${item.autoEffect}`
            : item.autoKind === "fuse" ? `🌱 已自動融合：${item.autoEffect}`
            : item.autoKind === "convert" ? `🔁 ${item.autoEffect}`
            : item.autoKind === "overflow" ? `🌟 ${item.autoEffect}`
            : `💊 已自動服用：${item.autoEffect}`}
        </p>
      ) : (
        <>
          {item.autoKind === "awaken" && (
            <p className="mt-2 rounded-md bg-[rgba(255,200,60,0.16)] px-2 py-1 text-[11px] font-bold text-[#ffd75e]">
              {item.autoEffect}
            </p>
          )}
          <p className="mt-2 text-[11px] text-[var(--dim)]">
            戰力 {effPower(item)}
            {isUniqueItem(item) ? "・唯一道具" : ""}
            {!isDurableType(item.type) && item.type !== "體質" && item.count > 1 ? `・持有 x${item.count}` : ""}
          </p>
          <span className="flex justify-center"><DurabilityBar item={item} /></span>
        </>
      )}
    </div>
  );
}

// ---------- 背包 ----------
const BAG_FILTERS = ["全部", "功法", "法寶", "丹藥", "道具", "靈寵", "體質"] as const;
type BagFilter = (typeof BAG_FILTERS)[number];
type BagSort = "rarity" | "power" | "count" | "name";

function BagTab(props: {
  state: GameState;
  onUse: (id: string) => void; using: boolean;
  onDecomposeOne: (id: string) => void; decomposing: boolean;
  onUseAll: () => void; usingAll: boolean;
  onToggleAutoUse: (v: boolean) => void;
  onRepair: (id: string) => void; repairing: boolean;
  onRerollAffix: (itemId: string, affixIndex: number) => void; rerolling: boolean;
  onEvolve: (item: Item) => void; evolving: boolean;
}) {
  const { state } = props;
  const [filter, setFilter] = useState<BagFilter>("全部");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<BagSort>("rarity");
  const order = ["神品", "仙品", "寶品", "靈品", "凡品"];
  const rank = (r: string) => { const i = order.indexOf(r); return i < 0 ? 9 : i; };
  const matchFilter = (i: Item) =>
    filter === "全部" ? true :
    filter === "道具" ? (i.type === "符籙" || i.type === "消耗品") :
    i.type === filter;
  const items = state.inventory
    .filter(matchFilter)
    .filter((i) => !query.trim() || i.name.includes(query.trim()) || i.desc.includes(query.trim()))
    .sort((a, b) =>
      sort === "power" ? effPower(b) - effPower(a) :
      sort === "count" ? (b.level - a.level) || (b.count - a.count) :
      sort === "name" ? a.name.localeCompare(b.name, "zh-Hant") :
      rank(a.rarity) - rank(b.rarity) || effPower(b) - effPower(a));
  const power = state.inventory.reduce((s, i) =>
    s + ((isDurableType(i.type) && !isBroken(i)) || i.type === "體質" ? effPower(i) : 0), 0);
  const brokenCount = state.inventory.filter(isBroken).length;
  const scale = 1 + majorOf(state.realmIdx);
  const pillCount = state.inventory.filter((i) => i.type === "丹藥" || i.type === "消耗品").reduce((s, i) => s + i.count, 0);
  const softCap = 60;
  const overCap = state.inventory.length > softCap;

  return (
    <section className="mt-4" aria-label="背包">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">
          共 <span className="font-bold text-[var(--text)]">{state.inventory.length}</span> 件
          ・裝備加成 <span className="font-bold text-[var(--accent)]">{power}</span>
        </p>
        <button type="button" aria-pressed={state.autoUseConsumables}
          onClick={() => props.onToggleAutoUse(!state.autoUseConsumables)}
          className={`rounded-full border px-3 py-1.5 text-xs font-bold ${state.autoUseConsumables
            ? "border-[rgba(63,216,199,0.6)] bg-[rgba(63,216,199,0.12)] text-[var(--jade)]"
            : "border-[var(--border)] text-[var(--dim)]"}`}>
          💊 丹藥自動服用：{state.autoUseConsumables ? "開" : "關"}
        </button>
      </div>
      <div className="mt-2" aria-label={`背包容量 ${state.inventory.length}/${softCap} 種`}>
        <div className="h-2 overflow-hidden rounded-full bg-black/60">
          <div className={`h-full rounded-full ${overCap ? "bg-[var(--danger)]" : "bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"}`}
            style={{ width: `${Math.min(100, (state.inventory.length / softCap) * 100)}%` }} />
        </div>
        <p className={`mt-1 text-[11px] ${overCap ? "text-[#ff9a8a]" : "text-[var(--dim)]"}`}>
          {overCap
            ? `已超過建議上限 ${softCap} 種（不會卡死；凡品已自動分解不進背包）`
            : `建議上限 ${softCap} 件，超過不卡死；唯一道具不重複、重複寶物轉成長等級、靈根自動融合、凡品自動分解、丹藥自動服用`}
        </p>
      </div>

      {brokenCount > 0 && (
        <p className="notice-in mt-3 rounded-xl border border-[rgba(224,74,58,0.6)] bg-[rgba(224,74,58,0.1)] px-3.5 py-2.5 text-sm font-bold text-[#ffb3a3]" aria-label="損壞待修提醒">
          🔧 有 {brokenCount} 件裝備損壞待修（耐久歸零不會消失、等級保留）——在下方卡片花靈石修復回滿，戰力立刻恢復生效。
        </p>
      )}

      <div className="sys-frame mt-3 rounded-2xl p-3.5" aria-label="進化材料">
        <p className="font-display font-black text-[var(--accent)]">🧬 進化材料</p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
          寶品以上法寶/功法/靈寵各有進化鏈（如祖龍幼崽吃精血→真龍→祖龍），材料只由大事件決戰掉落；材料齊了在下方卡片點進化，形態、台詞與戰力一起變，下一集劇情點名新形態。
        </p>
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(Object.keys(EVO_MATERIALS) as EvoMaterialKind[]).map((k) => (
            <div key={k} className="rounded-lg bg-black/35 px-2 py-2 text-center"
              aria-label={`${EVO_MATERIALS[k].label} ${state.evoMaterials[k]} 件，${EVO_MATERIALS[k].desc}`}>
              <p className="text-lg leading-none" aria-hidden>{EVO_MATERIALS[k].icon}</p>
              <p className="mt-1 text-[11px] font-bold">{EVO_MATERIALS[k].label} x{state.evoMaterials[k]}</p>
              <p className="text-[10px] text-[var(--dim)]">{EVO_MATERIALS[k].desc}</p>
            </div>
          ))}
        </div>
        {readyEvolutions(state).length > 0 && (
          <p className="mt-2 rounded-lg bg-[rgba(255,200,60,0.14)] px-2.5 py-1.5 text-xs font-bold text-[#ffe9a8]">
            ✨ 材料已齊：{readyEvolutions(state).map((r) => `「${r.label}」→「${r.next}」`).join("、")}
          </p>
        )}
      </div>

      <div className="jade-frame mt-3 rounded-2xl bg-[rgba(63,216,199,0.06)] p-3.5" aria-label="靈根狀態">
        <p className="font-display font-black text-[var(--jade)]">
          🌱 靈根：{rootTierOf(state).name}・修煉 x{rootTierOf(state).mult}（常駐生效）
        </p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
          靈根是融合消耗道具：抽到自動融合，不進背包、不用祭出。
          {rootTierOf(state).need > 0
            ? `靈根精華 ${state.spiritRoot.essence}/${rootTierOf(state).need}，滿額進階${ROOT_TIERS[state.spiritRoot.tier + 1]?.name ?? ""}；階梯：雜靈根→真靈根→天靈根→變異靈根→混沌靈根→鴻蒙靈根。`
            : "已達鴻蒙靈根圓滿。"}
        </p>
        {rootTierOf(state).need > 0 && (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-black/60" aria-label={`靈根精華 ${state.spiritRoot.essence}/${rootTierOf(state).need}`}>
            <div className="h-full rounded-full bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"
              style={{ width: `${Math.min(100, (state.spiritRoot.essence / rootTierOf(state).need) * 100)}%` }} />
          </div>
        )}
      </div>

      <button type="button" disabled={props.usingAll || pillCount === 0}
        onClick={props.onUseAll}
        className="mt-3 w-full rounded-xl border border-[rgba(63,216,199,0.55)] py-3 text-sm font-bold text-[var(--jade)] disabled:opacity-40">
        💊 一鍵服用全部丹藥{pillCount > 0 ? `（${pillCount} 件）` : "（丹藥抽到已自動服用）"}
      </button>

      <div className="mt-3 flex gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜尋寶物名稱…" aria-label="搜尋背包物品"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-black/40 px-3 py-2.5 text-sm outline-none focus:border-[var(--accent)]" />
        <select value={sort} onChange={(e) => setSort(e.target.value as BagSort)} aria-label="背包排序"
          className="shrink-0 rounded-lg border border-[var(--border)] bg-black/60 px-2 py-2.5 text-sm">
          <option value="rarity">稀有度排序</option>
          <option value="power">戰力排序</option>
          <option value="count">等級排序</option>
          <option value="name">名稱排序</option>
        </select>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5" role="tablist" aria-label="背包分類篩選">
        {BAG_FILTERS.map((f) => {
          const n = f === "全部" ? state.inventory.length
            : state.inventory.filter((i) => f === "道具" ? (i.type === "符籙" || i.type === "消耗品") : i.type === f).length;
          return (
            <button key={f} type="button" role="tab" aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${filter === f
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] text-[var(--dim)]"}`}>
              {f} {n}
            </button>
          );
        })}
      </div>

      {items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--dim)]">
          {state.inventory.length === 0
            ? <>背包空空如也。<br />選劇情選項進戰前準備抽卡，或在劇情中尋找機緣吧。</>
            : <>這個分類沒有符合的物品，換個篩選或搜尋看看。</>}
        </div>
      ) : (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {items.map((item) => {
            const style = RARITY_STYLE[item.rarity] ?? RARITY_STYLE["凡品"] as { text: string; border: string; bg: string };
            const low = item.rarity === "靈品" && !isDurableType(item.type);
            const broken = isBroken(item);
            return (
              <div key={item.id} className="rounded-2xl border p-3.5"
                style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.35))` }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] tracking-widest" style={{ color: style.text }}>
                      {item.rarity}・{item.type}{isUniqueItem(item) ? "・唯一" : ""}
                    </p>
                    <p className="font-display mt-0.5 text-lg font-black leading-snug" style={{ color: style.text }}>
                      {displayName(item)}
                      {!isDurableType(item.type) && item.type !== "體質" && item.count > 1
                        ? <span className="ml-1.5 text-sm text-[var(--dim)]">x{item.count}</span> : null}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-md bg-black/40 px-2 py-1 text-[11px] ${broken ? "font-bold text-[#ff9a8a]" : "text-[var(--dim)]"}`}>
                    {broken ? `🔧 損壞待修・戰力 ${effPower(item)} 暫不生效` : `戰力 ${effPower(item)}${item.level > 0 ? `（基礎 ${item.power}）` : ""}`}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">{item.desc}</p>
                <AffixChips item={item} />
                {evoEligibleItem(item) && (() => {
                  const chain = evoChainFor(item.baseName || item.name) as EvoChainClient;
                  const stage = evoStageOf(item);
                  const cost = evoCost(chain, stage);
                  const afford = evoAffordable(state, chain, stage);
                  const missing = cost.filter((c) => state.evoMaterials[c.kind] < c.count);
                  return (
                    <div className="mt-2 rounded-xl border border-[rgba(255,200,60,0.45)] bg-[rgba(255,190,40,0.07)] px-2.5 py-2"
                      aria-label={`${item.name}進化路線，${stage}階`}>
                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-relaxed">
                        <span aria-hidden>{chain.icon}</span>
                        {chain.forms.map((f, fi) => (
                          <span key={f} className="flex items-center gap-1.5">
                            {fi > 0 && <span className="text-[var(--dim)]" aria-hidden>→</span>}
                            <span className={fi === stage
                              ? "rounded bg-[rgba(255,200,60,0.25)] px-1.5 py-0.5 font-black text-[#ffd75e]"
                              : fi < stage ? "font-bold text-[var(--jade)]" : "text-[var(--dim)]"}>
                              {f}{fi === stage ? "・當前" : ""}
                            </span>
                          </span>
                        ))}
                      </p>
                      <p className="mt-1 text-[11px] text-[var(--dim)]">
                        {stage >= 2
                          ? `🏆 終極形態・${evoBonusLabel(chain, stage)}・戰力倍率 x1.32（不破品級階梯）`
                          : <>下一階「{chain.forms[stage + 1]}」・需要 {evoCostLabel(cost)}・進化後 {evoBonusLabel(chain, stage + 1)}・戰力 x{stage === 0 ? "1.15" : "1.32"}・耐久補滿＋必覺醒詞綴</>}
                      </p>
                      {stage < 2 && (
                        <button type="button" disabled={props.evolving || !afford}
                          onClick={() => props.onEvolve(item)}
                          aria-label={afford
                            ? `進化${item.name}為${chain.forms[stage + 1]}，消耗${evoCostLabel(cost)}`
                            : `${item.name}進化材料不足，還差${missing.map((c) => `${EVO_MATERIALS[c.kind].label} ${c.count - state.evoMaterials[c.kind]} 件`).join("、")}，大事件決戰掉落`}
                          className="font-display mt-2 w-full rounded-lg bg-[var(--accent)] py-2.5 text-sm font-black leading-normal text-[var(--on-accent)] disabled:opacity-40">
                          {afford
                            ? `🧬 進化為「${chain.forms[stage + 1]}」（${evoCostLabel(cost)}）`
                            : `🧬 進化還差 ${missing.map((c) => `${EVO_MATERIALS[c.kind].icon}${EVO_MATERIALS[c.kind].label} x${c.count - state.evoMaterials[c.kind]}`).join("＋")}・決戰掉落`}
                        </button>
                      )}
                    </div>
                  );
                })()}
                {item.affixes.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {item.affixes.map((a, ai) => {
                      const price = rerollAffixPrice(state, item);
                      const afford = state.spiritStones >= price;
                      return (
                        <button key={a.id} type="button" disabled={props.rerolling || !afford}
                          onClick={() => props.onRerollAffix(item.id, ai)}
                          aria-label={`洗鍊${item.name}的詞綴${a.label}，需要${price}靈石，重擲隨機流派`}
                          className="rounded-md border border-[rgba(232,182,76,0.5)] px-2 py-1 text-[11px] font-bold text-[var(--accent)] disabled:opacity-40">
                          🔥 洗鍊【{a.label}】💎{price.toLocaleString("zh-TW")}{afford ? "" : `・還差 ${(price - state.spiritStones).toLocaleString("zh-TW")}`}
                        </button>
                      );
                    })}
                  </div>
                )}
                <DurabilityBar item={item} />
                {item.type === "靈寵" && (
                  <p className="mt-1 text-[11px] text-[var(--dim)]">
                    經驗 {item.exp}/{40 * (item.level + 1)}（服丹自動分食，滿額升等；重複抽到直接 +1 並補滿耐久）
                  </p>
                )}
                {item.type === "符籙" && (
                  <p className="mt-2.5 rounded-lg bg-black/30 px-3 py-2 text-center text-xs text-[var(--jade)]">
                    選劇情選項後，在戰前準備使用，效果兌現進劇情
                  </p>
                )}
                <div className="mt-2.5 flex gap-2">
                  {item.maxDurability > 0 && item.durability < item.maxDurability && (
                    <button type="button" disabled={props.repairing || state.spiritStones < repairCostOf(state, item)}
                      onClick={() => props.onRepair(item.id)}
                      aria-label={`修復${item.name}耐久，需要${repairCostOf(state, item)}靈石`}
                      className="flex-1 rounded-lg border border-[rgba(232,182,76,0.6)] py-2 text-sm font-bold text-[var(--accent)] disabled:opacity-40">
                      🔧 {broken ? "修復回滿" : "修復耐久"}（💎 {repairCostOf(state, item)}）{state.spiritStones < repairCostOf(state, item) ? `・還差 ${repairCostOf(state, item) - state.spiritStones}` : ""}
                    </button>
                  )}
                  {(item.type === "丹藥" || item.type === "消耗品") && (
                    <button type="button" disabled={props.using} onClick={() => props.onUse(item.id)}
                      aria-label={`服用${item.name}`}
                      className="flex-1 rounded-lg border border-[rgba(63,216,199,0.55)] py-2 text-sm font-medium text-[var(--jade)] disabled:opacity-50">
                      服用
                    </button>
                  )}
                  {low && (
                    <button type="button" disabled={props.decomposing} onClick={() => props.onDecomposeOne(item.id)}
                      aria-label={`分解${item.name}換靈石`}
                      className="flex-1 rounded-lg border border-[var(--border)] py-2 text-sm text-[var(--dim)] disabled:opacity-50">
                      ♻️ 分解（💎 +{25 * scale}）
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {state.achievements.length > 0 && (
        <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display font-bold">🏆 成就</p>
          <ul className="mt-2 grid gap-1 text-sm text-[var(--dim)]">
            {state.achievements.map((a) => <li key={a}>・{displayLabel(a)}</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}

// ---------- 任務 ----------
function TasksTab({ state }: { state: GameState }) {
  return (
    <section className="mt-4" aria-label="系統任務">
      <p className="font-display text-lg font-black">🎯 系統任務</p>
      <p className="mt-0.5 text-xs text-[var(--dim)]">任務達成當下自動結算領獎並刷新新任務，不用手動領取。</p>
      <div className="mt-3 grid gap-2.5">
        {state.tasks.map((task) => {
          const pct = Math.min(100, (task.progress / Math.max(1, task.target)) * 100);
          return (
            <div key={task.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display font-bold">{task.title}</p>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">{task.desc}</p>
                </div>
                <p className="shrink-0 text-right text-xs text-[var(--dim)]">
                  完成自動領<br /><span className="text-sm font-bold text-[var(--accent)]">{task.rewardTickets > 0 ? `🎟 x${task.rewardTickets}・` : ""}💎 {task.rewardStones}</span>
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-black/60">
                  <div className="h-full rounded-full bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)] transition-all duration-500" style={{ width: `${pct}%` }} />
                </div>
                <span className="text-xs text-[var(--dim)]">{task.progress}/{task.target}</span>
              </div>
            </div>
          );
        })}
      </div>
      {state.completedTasks.length > 0 && (
        <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display font-bold">✅ 已完成紀錄（獎勵已自動入帳）</p>
          <ul className="mt-2 grid gap-1.5 text-sm text-[var(--dim)]">
            {state.completedTasks.map((t) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-2">
                <span>{t.title}（第 {t.turn} 集）</span>
                <span className="text-[var(--accent)]">{t.rewardTickets > 0 ? `🎟 x${t.rewardTickets}・` : ""}💎 {t.rewardStones}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ---------- 紀錄 ----------

function LogTab({ log, state, onEvolvePassive, evolving, onRebirth, rebirthBusy }: {
  log: GameData["log"]; state: GameState;
  onEvolvePassive: (name: string, stage: number) => void; evolving: boolean;
  onRebirth: (mode: RebirthMode, origin: string | null, systemType: string | null, skillChoice: "retain" | "redraw") => void; rebirthBusy: boolean;
}) {
  const collected = new Map(state.protoCollection.map((e) => [e.name, e]));
  return (
    <section className="mt-4" aria-label="劇情紀錄">
      <p className="font-display text-lg font-black">🗂 劇情紀錄</p>
      <RebirthPanel state={state} busy={rebirthBusy} onRebirth={onRebirth} />
      <div className="sys-frame mt-3 rounded-2xl p-4" aria-label="專屬被動寶物牆">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-display text-lg font-black text-[var(--accent)]">✦ 專屬被動寶物牆</p>
          <p className="text-sm font-black text-[#ffd75e]">{collected.size}/{EXCLUSIVE_CATALOG.length}</p>
        </div>
        <p className="mt-0.5 text-xs text-[var(--dim)]">抽卡池抽不到、不佔背包、獲得即永久生效。拍賣會與賭石限定，未收集者優先出現；重複獲得轉該寶物進化進度 +1（一階需 2、二階需 3，集滿直接進化，滿階轉靈石＋抽卡券）。也可用大事件決戰掉落的材料進化，被動值每階 +25%。</p>
        <div className="mt-2.5 h-2.5 overflow-hidden rounded-full border border-[rgba(232,182,76,0.4)] bg-black/60" aria-label={`收集進度 ${collected.size}/${EXCLUSIVE_CATALOG.length}`}>
          <div className="h-full rounded-full bg-gradient-to-r from-[#b97f1e] via-[var(--accent)] to-[#ffe9a8] transition-all duration-700"
            style={{ width: `${(collected.size / EXCLUSIVE_CATALOG.length) * 100}%` }} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {EXCLUSIVE_CATALOG.map((c) => {
            const entry = collected.get(c.name);
            const strength = entry?.strength;
            const owned = entry !== undefined;
            const chain = evoChainFor(c.name);
            const stage = entry ? evoStageOf(entry) : 0;
            const cost = chain ? evoCost(chain, stage) : [];
            const afford = chain ? evoAffordable(state, chain, stage) : false;
            const style = RARITY_STYLE[c.rarity] ?? RARITY_STYLE["寶品"] as { text: string; border: string; bg: string };
            return (
              <div key={c.name}
                className={`rounded-xl border p-2.5 text-center ${owned ? "" : "opacity-45 saturate-0"}`}
                style={{ borderColor: owned ? style.border : "var(--border)", background: owned ? `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.45))` : "rgba(0,0,0,0.3)" }}
                aria-label={`${c.name}，${owned ? `已收集，當前形態${chain?.forms[stage] ?? c.name}進化${stage}階，被動${c.passiveLabel}${(strength ?? 1) < 1 ? "（搶奪半效）" : ""}` : "尚未收集"}`}>
                <p className="text-3xl" aria-hidden>{owned ? c.icon : "❓"}</p>
                <p className="font-display mt-1 break-words text-[13px] font-black leading-snug" style={{ color: owned ? style.text : "var(--dim)" }}>
                  {owned ? (chain?.forms[stage] ?? c.name) : "？？？"}
                </p>
                <p className="mt-0.5 text-[10px] tracking-widest" style={{ color: owned ? style.text : "var(--dim)" }}>{c.rarity}・{c.source}</p>
                <p className={`mt-1 text-[11px] font-bold leading-snug ${owned ? "text-[var(--jade)]" : "text-[var(--dim)]"}`}>
                  {owned ? `${c.passiveLabel}${(strength ?? 1) < 1 ? "（半效）" : ""}${stage > 0 ? `・進化${stage}階被動 +${stage * 25}%` : ""}` : "尚未收集"}
                </p>
                {owned && chain && (
                  <>
                    <p className="mt-1 break-words text-[10px] leading-snug text-[var(--dim)]">
                      {chain.forms.map((f, fi) => fi === stage ? `【${f}】` : f).join(" → ")}
                    </p>
                    {stage < 2 && (() => {
                      const need = stage === 0 ? 2 : 3;
                      const prog = Math.min(entry?.evoProgress ?? 0, need);
                      return (
                        <div className="mt-1.5" aria-label={`重複進化進度 ${prog}/${need}`}>
                          <div className="h-1.5 overflow-hidden rounded-full bg-black/60">
                            <div className="h-full rounded-full bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"
                              style={{ width: `${(prog / need) * 100}%` }} />
                          </div>
                          <p className="mt-0.5 text-[10px] font-bold text-[var(--jade)]">🧬 重複進度 {prog}/{need}</p>
                        </div>
                      );
                    })()}
                    {stage < 2 ? (
                      <button type="button" disabled={evolving || !afford}
                        onClick={() => onEvolvePassive(c.name, stage)}
                        aria-label={afford
                          ? `進化${chain.forms[stage]}為${chain.forms[stage + 1]}，消耗${evoCostLabel(cost)}`
                          : `${chain.forms[stage]}進化材料不足，需要${evoCostLabel(cost)}，大事件決戰掉落`}
                        className="mt-2 w-full rounded-lg bg-[var(--accent)] px-1 py-2 text-[11px] font-black leading-snug text-[var(--on-accent)] disabled:opacity-40">
                        {afford ? `🧬 進化「${chain.forms[stage + 1]}」` : `🧬 差 ${evoCostLabel(cost)}`}
                      </button>
                    ) : (
                      <p className="mt-2 text-[11px] font-black text-[#ffd75e]">🏆 終極形態</p>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <RivalCard state={state} />
      {state.arcHistory.length > 0 && (
        <div className="arc-frame mt-3 rounded-2xl p-4" aria-label="大事件連戰紀錄">
          <p className="font-display text-lg font-black text-[#ffb3a3]">⚔️ 大事件連戰紀錄</p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">跨 2-3 集的連戰大事件：連戰期間境界鎖定、每集只跨數日，修為蓄勢壓而不發，拍賣/賭石/機緣/渡劫順延至決戰後、宿敵融入敵方陣營不另佔集；對手逐集升級、獎勵梯度遞增，決戰大勝後造化灌體一次連破（天劫蓄勢待發、落幕後下一集才引動）、歲月閉關補跳，並有大獎、神器覺醒與進化材料（精血/龍珠/器靈碎片/道韻碎片）。</p>
          <ul className="mt-2 grid gap-1.5 text-sm text-[#d8d2c2]">
            {state.arcHistory.map((h) => <li key={h}>🏆 {h}</li>)}
          </ul>
        </div>
      )}
      {state.evoHistory.length > 0 && (
        <div className="sys-frame mt-3 rounded-2xl p-4" aria-label="進化紀錄">
          <p className="font-display text-lg font-black text-[var(--accent)]">🧬 進化紀錄</p>
          <ul className="mt-2 grid gap-1.5 text-sm text-[#d8d2c2]">
            {[...state.evoHistory].reverse().map((h) => <li key={h}>✨ {h}</li>)}
          </ul>
        </div>
      )}
      {!log.length && <p className="mt-6 text-center text-sm text-[var(--dim)]">尚無劇情紀錄。</p>}
      <div className="mt-3 grid gap-3">
        {log.map((entry) => (
          <article key={entry.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-xs text-[var(--accent)]">第 {entry.turn} 集・你選了「{entry.choice}」</p>
            {entry.notice && <p className="mt-1.5 text-xs text-[var(--jade)]">{entry.notice}</p>}
            <p className="mt-2 text-sm leading-[1.85] text-[#d8d2c2]">{entry.story}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

// 連戰窗口：本集或下一集在連戰內，機緣互動一律不觸發（伺服器排程已順延至
// 決戰後錯開，此為前端守衛，專心連戰）
function arcBlocksStoryEvent(state: GameState): boolean {
  const arc = state.eventArc;
  if (!arc) return false;
  const finale = arc.startTurn + arc.totalStages - 1;
  return (state.turn >= arc.startTurn && state.turn <= finale)
    || (state.turn + 1 >= arc.startTurn && state.turn + 1 <= finale);
}
// 劇情觸發判定：推進到拍賣排程集/坊市集自動進互動（拍賣優先），先離開延後一集
function dueStoryEvent(state: GameState, deferred: Record<StoryEventKind, number>): StoryEventKind | null {
  if (state.breakthroughArc) return null; // 突破四集弧鎖定：拍賣/賭石順延至立威集後
  if (arcBlocksStoryEvent(state)) return null;
  if (state.protoAuction && state.turn + 1 >= state.protoAuction.eventTurn && state.turn >= deferred.auction) return "auction";
  if (state.nextStoneTurn > 0 && state.turn + 1 >= state.nextStoneTurn && state.turn >= deferred.stone
    && state.spiritStones >= 200 * (1 + majorOf(state.realmIdx))) return "stone";
  return null;
}
function storyEventPreview(state: GameState, deferred: Record<StoryEventKind, number>): string | null {
  if (state.breakthroughArc) {
    return `⚡ 突破關卡中：拍賣/賭石不插入突破弧，錨定集在大事件前一集戰前補給，專心破境`;
  }
  if (arcBlocksStoryEvent(state) && state.eventArc) {
    const finale = state.eventArc.startTurn + state.eventArc.totalStages - 1;
    const dueSoon = (state.protoAuction && state.protoAuction.eventTurn <= finale + 4)
      || (state.nextStoneTurn > 0 && state.nextStoneTurn <= finale + 2);
    if (dueSoon) return `⚔️ 連戰中：錯過的拍賣/賭石決戰後補玩不消失，下一場錨定下次大事件前一集，專心連戰`;
    return null;
  }
  const kind = dueStoryEvent(state, deferred);
  if (kind === "auction" && state.protoAuction)
    return `🔨 本次推進將進拍賣會${state.eventArc && state.protoAuction.eventTurn === state.eventArc.startTurn - 1 ? "（大事件前一集・戰前補給）" : ""}：壓軸${state.protoAuction.rarity}「${state.protoAuction.itemName}」約需 💎 ${state.protoAuction.threshold.toLocaleString("zh-TW")}（你有 💎 ${state.spiritStones.toLocaleString("zh-TW")}）`;
  if (kind === "stone")
    return `🪨 本次推進將路過坊市賭石攤${state.eventArc && state.nextStoneTurn === state.eventArc.startTurn - 1 ? "（大事件前一集・戰前補給）" : ""}：原石 💎 ${(200 * (1 + majorOf(state.realmIdx))).toLocaleString("zh-TW")} 起（你有 💎 ${state.spiritStones.toLocaleString("zh-TW")}）`;
  return null;
}
const AUCTION_CROWD = [
  "全場倒吸一口涼氣！", "圍觀者議論紛紛，眼睛都直了。", "有人手裡的茶盞都掉地上了。",
  "「這手筆……」長老們面面相覷。", "全場寂靜，只剩呼吸聲。", "角落裡有人倒吸涼氣：「瘋了，都瘋了！」",
] as const;
const AUCTION_NPCS = ["郡城世家少主", "丹宗長老", "神秘黑袍人", "上界使者", "散修大能"] as const;

function AuctionOverlay(props: {
  state: GameState; settling: boolean; snap: PrefetchSnap | null;
  onSettle: (result: "win" | "rob" | "fold", finalPrice: number) => Promise<{ message: string; itemLabel: string; debut: Debut | null; evolution: EvolutionResult | null }>;
  onClose: (settled: boolean) => void;
}) {
  const { state } = props;
  const auction = state.protoAuction;
  // 宿敵上限不可見：以門檻與你的餘額共同定價，存夠門檻不保證必勝——
  // 有時她借了外援的錢上限高過你餘額，你得讀她的猶豫（tells）決定豪擲震懾還是放棄搶奪。
  const rivalCapRef = useRef(0);
  if (auction && rivalCapRef.current === 0) {
    // 存夠門檻多半能贏、但成交價會逼近你的餘額；少數場次她借到外援錢上限高過你，得靠豪擲震懾或搶奪
    const byThreshold = auction.threshold * (0.9 + Math.random() * 0.45);
    const byBalance = state.spiritStones * (0.65 + Math.random() * 0.4);
    rivalCapRef.current = Math.round(Math.max(byThreshold, Math.min(byBalance, auction.threshold * 1.6)) / 10) * 10;
  }
  const ambushUsedRef = useRef(false);
  const [phase, setPhase] = useState<"intro" | "bidding" | "hammer" | "choice" | "result">("intro");
  const [price, setPrice] = useState(auction ? Math.round(auction.threshold * 0.35 / 10) * 10 : 0);
  const [leader, setLeader] = useState<"none" | "you" | "rival" | "npc">("none");
  const [round, setRound] = useState(0);
  const [hammerCount, setHammerCount] = useState(3);
  const [crowd, setCrowd] = useState("");
  const [tell, setTell] = useState("");
  const [waitingRival, setWaitingRival] = useState(false);
  const [resultMsg, setResultMsg] = useState("");
  const [debut, setDebut] = useState<Debut | null>(null);
  const [evolution, setEvolution] = useState<EvolutionResult | null>(null);
  const recordedRef = useRef(false);
  const priceRef = useRef(price);
  const rivalName = state.rival?.name ?? "宿敵";
  // 截止時鐘：加速 7 倍，切換時未觸發 beat 依剩餘虛擬時間等比縮放重排
  const clock = useBeatClock(7);
  const { fast, later } = clock;
  const recordOnce = () => {
    if (!recordedRef.current) {
      recordedRef.current = true;
    }
  };
  const setPriceBoth = (v: number) => { priceRef.current = v; setPrice(v); };

  if (!auction) return null;
  const afford = state.spiritStones >= auction.threshold;
  const bidSteady = Math.round(price * 1.08 / 10) * 10;
  const bidPress = Math.round(price * 1.18 / 10) * 10;
  const bidBlast = Math.round(price * 1.35 / 10) * 10;

  // 猶豫 tells：剩餘上限越少，她停頓越久、加價越小、話越虛——讀牌的依據
  const tellFor = (headroom: number): { text: string; delay: number; inc: number } => {
    if (headroom > 0.4) return {
      text: `「${rivalName}」${state.rival?.signature ?? "冷笑一聲"}，出手毫不猶豫——她的錢袋還很鼓。`,
      delay: 1500, inc: 1.16,
    };
    if (headroom > 0.18) return {
      text: `「${rivalName}」頓了一下，瞥了眼身旁的外援，才咬牙舉牌——開始吃力了。`,
      delay: 2600, inc: 1.11,
    };
    return {
      text: `「${rivalName}」手指發顫，摸了摸錢袋又放下，聲音都虛了：「${state.rival?.catchphrase ?? "你也配？"}」——快到極限了！`,
      delay: 3800, inc: 1.06,
    };
  };

  const rivalRespond = (playerAmount: number, style: "steady" | "press" | "blast") => {
    setWaitingRival(true);
    const cap = rivalCapRef.current;
    const headroom = Math.max(0, (cap - playerAmount) / Math.max(1, cap));
    const tellInfo = tellFor(headroom);
    setTell(tellInfo.text);
    // 豪擲震懾：價格逼近她上限時，氣勢有機會讓她提前放棄（但小心落錘突襲）
    const intimidated = style === "blast" && playerAmount > cap * 0.78 && Math.random() < 0.45;
    later(() => {
      setWaitingRival(false);
      if (playerAmount < cap && !intimidated) {
        const next = Math.min(cap, Math.round(playerAmount * tellInfo.inc / 10) * 10);
        setPriceBoth(next);
        setLeader("rival");
        setRound((r) => r + 1);
        sfx.rivalBid();
        setCrowd(`「${rivalName}」出價 💎 ${next.toLocaleString("zh-TW")}！${pickRandom(AUCTION_CROWD)}`);
        later(() => sfx.crowd(), 350);
      } else {
        startHammer(playerAmount, intimidated);
      }
    }, tellInfo.delay + 900);
  };

  const startHammer = (amount: number, intimidated: boolean) => {
    setPhase("hammer");
    setHammerCount(3);
    setTell("");
    setCrowd(intimidated
      ? `豪擲震懾全場！「${rivalName}」被你的氣勢壓住，舉牌的手停在半空——`
      : `「${rivalName}」臉色鐵青，咬牙切齒——跟不起了！全場寂靜…`);
    sfx.hammer(); vibrate(40);
    later(() => { setHammerCount(2); sfx.hammer(); }, 1300);
    later(() => {
      // 落錘前突襲：她借外援的錢殺回來（只此一次），你還得再決策一輪
      const cap = rivalCapRef.current;
      const ambushPrice = Math.round(Math.min(cap * 1.22, amount * 1.13) / 10) * 10;
      if (!ambushUsedRef.current && ambushPrice > amount && Math.random() < 0.55) {
        ambushUsedRef.current = true;
        rivalCapRef.current = Math.round(cap * 1.22 / 10) * 10;
        setPhase("bidding");
        setPriceBoth(ambushPrice);
        setLeader("rival");
        setRound((r) => r + 1);
        sfx.ambush(); vibrate([60, 40, 90]);
        setCrowd(`⚡ 突襲加價！「${rivalName}」身旁外援甩出一袋靈石，她獰笑舉牌 💎 ${ambushPrice.toLocaleString("zh-TW")}——落錘前一刻被截胡！`);
        setTell("外援的錢袋已經見底——這是她最後一搏，再壓過去她就沒戲了。");
        later(() => sfx.crowd(), 400);
      } else {
        setHammerCount(1);
        sfx.hammer(); vibrate([50, 30, 80]);
        later(() => { void settle("win", amount); }, 1100);
      }
    }, 2600);
  };

  const startBidding = () => {
    sfx.click();
    setPhase("bidding");
    setCrowd(`拍賣師敲錘：「壓軸${auction.rarity}『${auction.itemName}』，起拍 💎 ${price.toLocaleString("zh-TW")}！」`);
    sfx.hammer();
    // NPC 暖場兩輪把氣氛炒熱，宿敵才壓軸進場——刺激點每 2-3 秒一個
    later(() => {
      const npc = pickRandom(AUCTION_NPCS);
      const next = Math.round(priceRef.current * 1.18 / 10) * 10;
      setPriceBoth(next); setLeader("npc"); setRound((r) => r + 1);
      sfx.bid();
      setCrowd(`${npc}率先舉牌 💎 ${next.toLocaleString("zh-TW")}！`);
    }, 2100);
    later(() => {
      const next = Math.round(priceRef.current * 1.15 / 10) * 10;
      setPriceBoth(next); setLeader("rival"); setRound((r) => r + 1);
      sfx.rivalBid(); vibrate(30);
      setCrowd(`「${rivalName}」${state.rival?.signature ?? "冷笑一聲"}：「${state.rival?.catchphrase ?? "你也配？"}」出價 💎 ${next.toLocaleString("zh-TW")}，目光挑釁地看著你！`);
      setTell("她的上限沒人知道——看她每次跟價的猶豫程度，判斷還剩多少底氣。");
      later(() => sfx.crowd(), 400);
    }, 4600);
  };

  const playerBid = (amount: number, style: "steady" | "press" | "blast") => {
    if (amount > state.spiritStones || leader === "you" || waitingRival) return;
    setPriceBoth(amount);
    setLeader("you");
    setRound((r) => r + 1);
    if (style === "blast") { sfx.coin(); vibrate([30, 30, 50]); setCrowd(`💥 你豪擲 💎 ${amount.toLocaleString("zh-TW")}！${pickRandom(AUCTION_CROWD)}`); }
    else { sfx.bid(); setCrowd(`你出價 💎 ${amount.toLocaleString("zh-TW")}。${pickRandom(AUCTION_CROWD)}`); }
    later(() => sfx.crowd(), 500);
    rivalRespond(amount, style);
  };

  const settle = async (result: "win" | "rob" | "fold", finalPrice: number) => {
    try {
      const r = await props.onSettle(result, finalPrice);
      setResultMsg(r.message);
      if (r.debut) setDebut(r.debut);
      if (r.evolution) setEvolution(r.evolution);
      if (result === "win") { sfx.coin(); vibrate([40, 40, 80]); }
    } catch (e) {
      setResultMsg(e instanceof Error ? e.message : "結算失敗，請再試一次");
    }
    setPhase("result");
    recordOnce();
  };

  return (
    <div data-sfx-zone="custom" className="fixed inset-0 z-[60] overflow-y-auto bg-[rgba(10,6,2,0.96)] backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label="拍賣會競拍">
      <div className="relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center [&>*]:shrink-0 px-5 pt-10 pb-safe-offset-28">
        <p className="text-6xl" aria-hidden>🔨</p>
        <p className="font-display mt-2 text-center text-3xl font-black text-[var(--accent)]">拍賣會</p>
        <p className="mt-1 text-center text-sm text-[var(--dim)]">
          壓軸{auction.rarity}「<span className="font-black text-[#ffd75e]">{auction.itemName}</span>」・{auction.desc}
        </p>
        <p className="mt-1 text-center text-xs text-[var(--dim)]">
          門檻約 💎 {auction.threshold.toLocaleString("zh-TW")}（約存兩集收入）・你有 💎 {state.spiritStones.toLocaleString("zh-TW")}
          {afford ? <span className="text-[var(--jade)]">（存夠門檻，但宿敵上限未知）</span> : <span className="text-[#ff9a8a]">（未達門檻：軟門檻，輸了可搶奪降級獎勵）</span>}
          ・宿敵「{rivalName}」同場競拍
        </p>
        <div className="mt-2 flex items-center gap-2">
          <p className="rounded-full bg-black/40 px-3 py-1 text-[11px] text-[var(--jade)]">☯ 下一集劇情背景推演中，競拍結束直接接上</p>
          <SfxToggle />
        </div>

        {phase === "intro" && (
          <div className="mt-6 grid w-full gap-2.5">
            <p className="text-center text-sm leading-relaxed text-[var(--dim)]">
              宿敵的出價上限沒人知道。看她跟價時<span className="font-bold text-[#ffe9a8]">猶豫多久、加價多小</span>讀她的底氣：
              穩加省錢、豪擲有機會震懾她提前放棄——但小心落錘前她借外援突襲加價。
            </p>
            <button type="button" onClick={startBidding} aria-label="開始競拍"
              className="font-display w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)]">
              🔨 開始競拍
            </button>
            <button type="button" onClick={() => { recordOnce(); props.onClose(false); }} aria-label="離開拍賣會"
              className="w-full rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)]">
              先離開存錢（之後推進再自動進場）
            </button>
          </div>
        )}

        {(phase === "bidding" || phase === "hammer") && (
          <>
            <div key={`${price}-${round}`} className="bid-flash mt-6 w-full rounded-2xl border border-[rgba(255,200,60,0.55)] bg-black/40 px-4 py-5 text-center">
              <p className="text-xs tracking-[0.35em] text-[var(--dim)]">當 前 價</p>
              <p className="font-display mt-1 whitespace-nowrap text-[clamp(2rem,11vw,3rem)] font-black text-[#ffd75e]">
                💎 <AnimatedNumber value={price} durationMs={700} />
              </p>
              <p className="mt-2 text-sm font-bold">
                {leader === "you" ? <span className="text-[var(--jade)]">你領先！</span>
                  : leader === "rival" ? <span className="text-[#ff9a8a]">「{rivalName}」領先</span>
                  : leader === "npc" ? <span className="text-[var(--dim)]">路人領先</span>
                  : <span className="text-[var(--dim)]">等待出價…</span>}
                <span className="ml-2 text-xs font-normal text-[var(--dim)]">第 {round} 輪・你有 💎 {state.spiritStones.toLocaleString("zh-TW")}</span>
              </p>
            </div>
            {crowd && <p key={crowd} className="crowd-in mt-3 min-h-10 text-center text-sm leading-relaxed text-[#ffe9a8]" role="status">{crowd}</p>}
            {tell && <p className="mt-1 min-h-9 text-center text-xs leading-relaxed text-[var(--jade)]">👀 {tell}</p>}
            {waitingRival && phase === "bidding" && (
              <p className="mt-1 animate-pulse text-center text-sm text-[var(--dim)]">「{rivalName}」盯著你，手指在牌子上敲…</p>
            )}
            {phase === "hammer" ? (
              <div className="mt-4 text-center" aria-label={`落錘倒數 ${hammerCount}`}>
                <p key={hammerCount} className="hammer-swing text-7xl" aria-hidden>🔨</p>
                <p className="font-display mt-1 text-2xl font-black text-[#ffd75e]">
                  {hammerCount === 3 ? "一次！" : hammerCount === 2 ? "兩次！" : "三次——成交！"}
                </p>
                <p className="mt-1 text-xs text-[var(--dim)]">全場屏息…小心最後一刻有人突襲</p>
                <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速演出"} aria-pressed={fast}
                  onClick={() => clock.toggleFast()}
                  className="mt-3 rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
                  {fast ? "⏩ 加速中（點恢復）" : "⏩ 加速演出"}
                </button>
              </div>
            ) : (
              <div className="mt-4 grid w-full gap-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" disabled={leader === "you" || waitingRival || bidSteady > state.spiritStones}
                    onClick={() => playerBid(bidSteady, "steady")} aria-label={`穩加價到 ${bidSteady} 靈石`}
                    className="rounded-xl border border-[rgba(63,216,199,0.7)] px-1 py-3.5 text-base font-black leading-snug text-[var(--jade)] disabled:opacity-40">
                    穩加
                    <span className="mt-0.5 block whitespace-nowrap text-xs font-bold leading-normal opacity-90">💎 {bidSteady.toLocaleString("zh-TW")}</span>
                  </button>
                  <button type="button" disabled={leader === "you" || waitingRival || bidPress > state.spiritStones}
                    onClick={() => playerBid(bidPress, "press")} aria-label={`壓價到 ${bidPress} 靈石`}
                    className="rounded-xl border border-[rgba(232,182,76,0.7)] px-1 py-3.5 text-base font-black leading-snug text-[var(--accent)] disabled:opacity-40">
                    壓價
                    <span className="mt-0.5 block whitespace-nowrap text-xs font-bold leading-normal opacity-90">💎 {bidPress.toLocaleString("zh-TW")}</span>
                  </button>
                  <button type="button" disabled={leader === "you" || waitingRival || bidBlast > state.spiritStones}
                    onClick={() => playerBid(bidBlast, "blast")} aria-label={`豪擲加價到 ${bidBlast} 靈石，有機會震懾宿敵`}
                    className="font-display rounded-xl bg-[var(--accent)] px-1 py-3.5 text-base font-black leading-snug text-[var(--on-accent)] disabled:opacity-40">
                    豪擲💥
                    <span className="mt-0.5 block whitespace-nowrap text-xs font-bold leading-normal opacity-90">💎 {bidBlast.toLocaleString("zh-TW")}</span>
                  </button>
                </div>
                <p className="text-center text-[11px] text-[var(--dim)]">豪擲逼近她上限時有機會震懾她提前放棄；穩加省錢但給她喘息跟價</p>
                {bidSteady > state.spiritStones && leader !== "you" && (
                  <p className="text-center text-xs text-[#ff9a8a]">靈石不夠再加價了——放棄，或動手搶（獎勵降級，不卡主線）。</p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速演出"} aria-pressed={fast}
                    onClick={() => clock.toggleFast()}
                    className="rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
                    {fast ? "⏩ 加速中（點恢復）" : "⏩ 加速演出"}
                  </button>
                  <button type="button" onClick={() => setPhase("choice")} aria-label="放棄競拍"
                    className="rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
                    放棄競拍
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {phase === "choice" && (
          <div className="mt-6 grid w-full gap-2.5">
            <p className="text-center text-sm leading-relaxed text-[var(--dim)]">
              「{rivalName}」得意洋洋：「{state.rival?.catchphrase ?? "你也配？"}」<br />就這麼算了？
            </p>
            <button type="button" disabled={props.settling} onClick={() => { sfx.ambush(); vibrate(70); void settle("rob", 0); }}
              aria-label="動手搶奪寶物"
              className="font-display w-full rounded-xl bg-[var(--danger)] py-4 text-lg font-black leading-normal tracking-widest text-white disabled:opacity-50">
              ⚔️ 動手搶！（降級獎勵）
            </button>
            <button type="button" disabled={props.settling} onClick={() => void settle("fold", 0)}
              aria-label="認輸離場領安慰獎"
              className="w-full rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)] disabled:opacity-50">
              認輸離場（安慰獎：抽卡券＋靈石）
            </button>
            <button type="button" onClick={() => setPhase("bidding")} aria-label="回到競拍"
              className="w-full rounded-xl border border-dashed border-[var(--border)] py-3 text-sm text-[var(--dim)]">
              ← 回到競拍
            </button>
          </div>
        )}

        {phase === "result" && (
          <>
            <p className="crowd-in mt-6 w-full rounded-2xl border border-[rgba(255,200,60,0.55)] bg-[rgba(255,190,40,0.1)] px-4 py-4 text-center text-sm leading-relaxed text-[#ffe9a8]">
              {resultMsg}
            </p>
            <button type="button" onClick={() => props.onClose(true)} aria-label="離開拍賣會接劇情"
              className="font-display mt-5 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)]">
              接劇情 →
            </button>
          </>
        )}
        {props.settling && <p className="mt-4 text-sm text-[var(--dim)]">🔨 結算中…</p>}
      </div>
      {debut && debut.kind !== "duplicate-evolved" && <DebutOverlay debut={debut} onClose={() => setDebut(null)} />}
      {evolution && <EvolutionOverlay evolution={evolution} onClose={() => setEvolution(null)} />}
    </div>
  );
}

type WindowSignal = "green" | "fog" | "white" | "crack";
type SecondSignal = "full-green" | "extend" | "broken";
interface StoneChoice { icon: string; clues: { text: string; score: number }[]; clueScore: number }

const STONE_CLUES_GOOD = [
  { text: "松花密布", score: 2 }, { text: "蟒帶纏腰", score: 2 },
  { text: "皮殼發霧", score: 1 }, { text: "重量壓手", score: 1 },
  { text: "砂粒細膩", score: 1 },
];
const STONE_CLUES_BAD = [
  { text: "表面有裂紋", score: -2 }, { text: "皮殼粗糙", score: -1 },
  { text: "輕飄飄的", score: -1 }, { text: "雜色斑駁", score: -1 },
];
function rollStones(): StoneChoice[] {
  const icons = ["🪨", "🌑", "🗿"];
  return icons.map((icon) => {
    const clues: { text: string; score: number }[] = [];
    const goodCount = Math.random() < 0.45 ? 2 : Math.random() < 0.7 ? 1 : 0;
    for (let i = 0; i < goodCount; i++) clues.push(pickRandom(STONE_CLUES_GOOD));
    if (clues.length < 2 && Math.random() < 0.65) clues.push(pickRandom(STONE_CLUES_BAD));
    if (!clues.length) clues.push({ text: "平平無奇", score: 0 });
    const clueScore = Math.max(-3, Math.min(4, clues.reduce((s, c) => s + c.score, 0)));
    return { icon, clues, clueScore };
  });
}
function rollWindowSignal(clueScore: number): WindowSignal {
  // 線索越好，開窗見綠機率越高——選石不是裝飾，是真資訊
  const green = 0.24 + clueScore * 0.055;
  const fog = 0.3;
  const white = Math.max(0.1, 0.29 - clueScore * 0.03);
  const r = Math.random();
  if (r < green) return "green";
  if (r < green + fog) return "fog";
  if (r < green + fog + white) return "white";
  return "crack";
}
function rollSecondSignal(first: WindowSignal, clueScore: number): SecondSignal {
  const full = (first === "green" ? 0.34 : first === "fog" ? 0.2 : first === "white" ? 0.07 : 0.1)
    + clueScore * 0.03;
  const extend = 0.4;
  const r = Math.random();
  if (r < full) return "full-green";
  if (r < full + extend) return "extend";
  return "broken";
}
const WINDOW_LABEL: Record<WindowSignal, { title: string; desc: string; color: string; offerMult: number }> = {
  green: { title: "開窗見綠！", desc: "窗口透出濃郁綠意，圍觀者倒吸一口涼氣——商人已經在喊價了。", color: "#4ade80", offerMult: 1.45 },
  fog: { title: "開窗見霧", desc: "霧層下隱約有色，說不準是寶是廢，商人出價保守。", color: "#a8b0bd", offerMult: 1.05 },
  white: { title: "開窗見白", desc: "窗口一片灰白，圍觀者搖頭——再切下去多半更慘，但萬一呢？", color: "#e5e7eb", offerMult: 0.5 },
  crack: { title: "開窗見裂！", desc: "裂紋貫穿石心，綠意沿裂縫滲出——要嘛碎成廢石，要嘛裂中藏寶。", color: "#ff9a8a", offerMult: 0.35 },
};
const SECOND_LABEL: Record<SecondSignal, { title: string; desc: string; color: string; offerMult: number }> = {
  "full-green": { title: "深切滿綠！", desc: "切面整片帝王綠，商人眼睛都紅了，喊價一路飆——全切可能出寶物，也可能切出裂。", color: "#4ade80", offerMult: 1.7 },
  extend: { title: "色帶延伸", desc: "綠色帶往石心延伸，有戲但不確定，商人願意加價接盤。", color: "#3fd8c7", offerMult: 1.1 },
  broken: { title: "色根斷裂", desc: "綠意到這裡斷了，石心恐怕是空的——停手止損，還是賭最後一刀？", color: "#ff9a8a", offerMult: 0.35 },
};

function StoneOverlay(props: {
  state: GameState; settling: boolean; snap: PrefetchSnap | null;
  onSettle: (args: {
    tier: number; clueScore: number; windowSignal: WindowSignal;
    depth: "stop1" | "stop2" | "full"; secondSignal: SecondSignal | null;
  }) => Promise<{ outcome: string; message: string; itemLabel: string; stonesDelta: number; debut: Debut | null; evolution: EvolutionResult | null }>;
  onClose: (settled: boolean) => void;
}) {
  const { state } = props;
  const major = majorOf(state.realmIdx);
  const tiers = [
    { name: "普通原石", cost: 200 * (1 + major), desc: "坊市邊角料，練手" },
    { name: "精品原石", cost: 600 * (1 + major), desc: "皮殼有松花，出寶率更高" },
    { name: "鎮攤原石", cost: 1500 * (1 + major), desc: "老坑種，有機會出仙品" },
  ];
  const [tier, setTier] = useState(0);
  const [stones, setStones] = useState<StoneChoice[]>(rollStones);
  const [picked, setPicked] = useState<number | null>(null);
  const [phase, setPhase] = useState<"pick" | "window-cut" | "window" | "deep-cut" | "deep" | "full-cut" | "result" | "blocked">("pick");
  const [settlingLocal, setSettlingLocal] = useState(false);
  const [windowSignal, setWindowSignal] = useState<WindowSignal>("fog");
  const [secondSignal, setSecondSignal] = useState<SecondSignal | null>(null);
  const [cutBeat, setCutBeat] = useState("");
  const [result, setResult] = useState<{ outcome: string; message: string; itemLabel: string; stonesDelta: number; debut: Debut | null; evolution: EvolutionResult | null } | null>(null);
  const [debut, setDebut] = useState<Debut | null>(null);
  const [evolution, setEvolution] = useState<EvolutionResult | null>(null);
  const [error, setError] = useState("");
  const recordedRef = useRef(false);
  // 結算鎖：連點全切/停手只准觸發一次結算。沒有這把鎖時，第二次結算會被
  // 伺服器守衛擋下（坊市集還沒到/本集已切過），錯誤處理又把畫面打回深切
  // 階段，形成「最後一刀無限重切」的死循環。
  const settleLockRef = useRef(false);
  const settledRef = useRef(false);
  const cutStartVirtualRef = useRef<number | null>(null);
  const cutBarRef = useRef<HTMLDivElement | null>(null);
  const cost = tiers[tier]?.cost ?? 0;
  const chosen = picked !== null ? stones[picked] : undefined;
  // 截止時鐘：加速 7 倍（4900→700），任一時點按加速/恢復，未觸發 beat
  // 與進度條依剩餘虛擬時間等比縮放重排，第一刀同第二刀行為
  const clock = useBeatClock(7);
  const { fast, later } = clock;
  const cutting = phase === "window-cut" || phase === "deep-cut" || phase === "full-cut";
  // 切石進度條以同一虛擬截止時鐘 rAF 驅動（與 beat 同步；功能性時機
  // 提示，reduced-motion 下保留）
  useEffect(() => {
    if (!cutting) return;
    let raf = 0;
    const tick = () => {
      const el = cutBarRef.current;
      const start = cutStartVirtualRef.current;
      if (el && start !== null) {
        const pct = Math.min(100, Math.max(0, (clock.virtualNow() - start) / 4900 * 100));
        el.style.width = `${pct}%`;
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutting, phase]);
  const recordOnce = () => {
    if (!recordedRef.current) {
      recordedRef.current = true;
    }
  };

  // 三段切演出：每段切石刀聲＋圍觀者反應＋訊號揭曉，決策點在段與段之間
  const playCut = (stage: "window" | "deep" | "full", done: () => void) => {
    cutStartVirtualRef.current = clock.virtualNow();
    setPhase(stage === "window" ? "window-cut" : stage === "deep" ? "deep-cut" : "full-cut");
    const beats = stage === "window"
      ? ["切石師傅在皮殼上開小窗，石粉簌簌落下…", "水沖掉石粉，圍觀者全湊了上來…", "窗口透出顏色了——"]
      : stage === "deep"
        ? ["你點頭深切，刀片沿色帶切入…", "圍觀者屏住呼吸，有人小聲喊「漲、漲、漲」…", "切面掀開——"]
        : ["全切到底！刀片貫穿整塊原石…", "石塊裂成兩半，靈光從裂縫裡溢出來…", "石心揭曉——"];
    setCutBeat(beats[0] ?? "");
    sfx.cut();
    later(() => { setCutBeat(beats[1] ?? ""); sfx.cut(); }, 1900);
    later(() => { setCutBeat(beats[2] ?? ""); sfx.heartbeat(); vibrate(30); }, 3800);
    later(done, 4900);
  };

  const buyAndWindow = () => {
    if (!chosen) return;
    sfx.coin();
    setError("");
    const signal = rollWindowSignal(chosen.clueScore);
    setWindowSignal(signal);
    playCut("window", () => {
      setPhase("window");
      if (signal === "green") { sfx.reveal(); vibrate([30, 40, 60]); }
      else if (signal === "crack") { sfx.crack(); vibrate(80); }
      else sfx.crowd();
    });
  };

  const deepCut = () => {
    if (!chosen) return;
    sfx.click();
    const second = rollSecondSignal(windowSignal, chosen.clueScore);
    setSecondSignal(second);
    playCut("deep", () => {
      setPhase("deep");
      if (second === "full-green") { sfx.reveal(); vibrate([30, 40, 80]); }
      else if (second === "broken") { sfx.crack(); vibrate(80); }
      else sfx.crowd();
    });
  };

  const settle = async (depth: "stop1" | "stop2" | "full") => {
    if (!chosen || settleLockRef.current || settledRef.current) return;
    settleLockRef.current = true;
    setSettlingLocal(true);
    setError("");
    const doSettle = async () => {
      try {
        const r = await props.onSettle({
          tier, clueScore: chosen.clueScore, windowSignal, depth, secondSignal,
        });
        settledRef.current = true;
        setResult(r);
        setPhase("result");
        if (r.debut) setDebut(r.debut);
        if (r.evolution) setEvolution(r.evolution);
        if (r.outcome === "treasure") { sfx.fanfare(); vibrate([50, 40, 100]); }
        else if (r.stonesDelta > 0) { sfx.coin(); vibrate(50); }
        else { sfx.bust(); vibrate(60); }
        recordOnce();
      } catch (e) {
        if (settledRef.current) return; // 已結算成功，遲到的錯誤不准把畫面打回去
        const msg = e instanceof Error ? e.message : "切石失敗";
        setError(msg);
        if (/坊市集還沒到|本集已切過|連戰中|本局已結束|劇情推進失敗/.test(msg)) {
          // 伺服器守衛擋下＝本集不可再切（已結算或未到坊市集），鎖死進終止畫面，
          // 不回深切階段，否則全切按鈕會無限重觸發同一錯誤。
          setPhase("blocked");
        } else {
          // 一般失敗（網路等）才解鎖，回到決策點讓玩家重試
          settleLockRef.current = false;
          setSettlingLocal(false);
          setPhase(depth === "stop1" ? "window" : "deep");
        }
      }
    };
    if (depth === "full") {
      sfx.click();
      playCut("full", () => { void doSettle(); });
    } else {
      sfx.coin();
      void doSettle();
    }
  };

  const win = WINDOW_LABEL[windowSignal];
  const sec = secondSignal ? SECOND_LABEL[secondSignal] : null;

  return (
    <div data-sfx-zone="custom" className="fixed inset-0 z-[60] overflow-y-auto bg-[rgba(4,10,8,0.96)] backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label="賭石切石">
      <div className="relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center [&>*]:shrink-0 px-5 pt-10 pb-safe-offset-28">
        <p className="text-6xl" aria-hidden>🪨</p>
        <p className="font-display mt-2 text-center text-3xl font-black text-[var(--jade)]">賭石攤</p>
        <p className="mt-1 text-center text-sm text-[var(--dim)]">你有 💎 {state.spiritStones.toLocaleString("zh-TW")}・三段切：開窗見色→停手或深切→全切賭寶物</p>
        <div className="mt-2 flex items-center gap-2">
          <p className="rounded-full bg-black/40 px-3 py-1 text-[11px] text-[var(--jade)]">☯ 下一集劇情背景推演中，切完直接接上</p>
          <SfxToggle />
        </div>
        {error && phase !== "blocked" && <p className="mt-3 text-center text-sm text-[#ff9a8a]">{error}</p>}

        {phase === "pick" && (
          <>
            <div className="mt-5 grid w-full gap-2">
              {tiers.map((t, i) => (
                <button key={t.name} type="button" aria-pressed={tier === i}
                  aria-label={`選${t.name}，${t.cost}靈石`}
                  onClick={() => { setTier(i); sfx.click(); }}
                  className={`rounded-xl border p-3 text-left ${tier === i ? "border-[var(--jade)] bg-[rgba(63,216,199,0.1)]" : "border-[var(--border)] bg-black/25"}`}>
                  <span className="flex justify-between gap-2">
                    <span className="font-display font-bold">{t.name}</span>
                    <span className="font-black text-[var(--accent)]">💎 {t.cost.toLocaleString("zh-TW")}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--dim)]">{t.desc}</span>
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm text-[var(--dim)]">看線索挑原石（松花/蟒帶是好兆頭，裂紋要小心）：</p>
            <div className="mt-2 grid w-full grid-cols-3 gap-2.5">
              {stones.map((stone, i) => (
                <button key={i} type="button" aria-pressed={picked === i}
                  aria-label={`選第 ${i + 1} 塊原石，線索：${stone.clues.map((c) => c.text).join("、")}`}
                  onClick={() => { setPicked(i); sfx.click(); }}
                  className={`rounded-2xl border px-1.5 py-4 ${picked === i ? "border-[var(--jade)] bg-[rgba(63,216,199,0.12)]" : "border-[var(--border)] bg-black/30"}`}>
                  <span className="block text-5xl" aria-hidden>{stone.icon}</span>
                  <span className="mt-2 grid gap-1">
                    {stone.clues.map((c) => (
                      <span key={c.text} className={`rounded-full px-1 py-0.5 text-[11px] font-bold ${c.score > 0 ? "bg-[rgba(74,222,128,0.16)] text-[#4ade80]" : c.score < 0 ? "bg-[rgba(224,74,58,0.16)] text-[#ff9a8a]" : "bg-black/40 text-[var(--dim)]"}`}>
                        {c.text}
                      </span>
                    ))}
                  </span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => { setStones(rollStones()); setPicked(null); sfx.click(); }}
              aria-label="換一批原石"
              className="mt-2.5 text-xs text-[var(--dim)] underline underline-offset-2">
              換一批原石看看
            </button>
            <button type="button" disabled={picked === null || props.settling || state.spiritStones < cost}
              onClick={buyAndWindow} aria-label="買下並開窗"
              className="font-display mt-3 w-full rounded-xl bg-[var(--jade)] py-4 text-xl font-black leading-normal tracking-widest text-black disabled:opacity-40">
              {state.spiritStones < cost ? "靈石不足" : picked === null ? "先挑一塊原石" : `💎 ${cost.toLocaleString("zh-TW")} 買下，開窗見色`}
            </button>
            <button type="button" onClick={() => { recordOnce(); props.onClose(false); }} aria-label="離開賭石攤"
              className="mt-2.5 w-full rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)]">
              先離開（之後推進再自動進攤）
            </button>
          </>
        )}

        {cutting && (
          <>
            <p className="stone-shake mt-6 text-8xl" aria-hidden>{chosen?.icon ?? "🪨"}</p>
            <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-black/60" aria-hidden>
              <div key={phase} ref={cutBarRef} className="h-full rounded-full bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"
                style={{ width: "0%" }} />
            </div>
            <p key={cutBeat} className="crowd-in mt-4 min-h-12 text-center text-base leading-relaxed text-[#c9f5ee]" role="status">
              {cutBeat}
            </p>
            <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速切石演出"} aria-pressed={fast}
              onClick={() => clock.toggleFast()}
              className="mt-2 rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
              {fast ? "⏩ 加速中（點恢復）" : "⏩ 加速演出"}
            </button>
          </>
        )}

        {phase === "window" && (
          <>
            <p className="stone-reveal mt-6 text-8xl" aria-hidden>
              {windowSignal === "green" ? "💚" : windowSignal === "fog" ? "🌫️" : windowSignal === "white" ? "⬜" : "💔"}
            </p>
            <p className="font-display mt-2 text-center text-4xl font-black" style={{ color: win.color }}>{win.title}</p>
            <p className="mt-2 max-w-sm text-center text-sm leading-relaxed text-[var(--dim)]">{win.desc}</p>
            <div className="mt-5 grid w-full gap-2.5">
              <button type="button" disabled={props.settling || settlingLocal} onClick={() => void settle("stop1")}
                aria-label={`停手賣給商人，穩拿 ${Math.round(cost * win.offerMult)} 靈石`}
                className="rounded-xl border border-[rgba(232,182,76,0.7)] px-3 py-4 text-base font-black leading-snug text-[var(--accent)] disabled:opacity-50">
                🤝 停手賣掉，穩拿 💎 {Math.round(cost * win.offerMult).toLocaleString("zh-TW")}
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">
                  {win.offerMult >= 1 ? `淨賺 💎 ${Math.round(cost * (win.offerMult - 1)).toLocaleString("zh-TW")}` : `止損，少虧 💎 ${Math.round(cost * (1 - win.offerMult)).toLocaleString("zh-TW")}`}
                </span>
              </button>
              <button type="button" disabled={props.settling || settlingLocal} onClick={deepCut}
                aria-label="深切一刀，賭色帶延伸"
                className="font-display rounded-xl bg-[var(--jade)] py-4 text-lg font-black leading-normal tracking-widest text-black disabled:opacity-50">
                🔪 深切一刀，賭更大
              </button>
              <p className="text-center text-[11px] text-[var(--dim)]">深切後還能停手；全切到底才有機會出賭石限定被動寶物</p>
            </div>
          </>
        )}

        {phase === "deep" && sec && (
          <>
            <p className="stone-reveal mt-6 text-8xl" aria-hidden>
              {secondSignal === "full-green" ? "✨" : secondSignal === "extend" ? "💚" : "💔"}
            </p>
            <p className="font-display mt-2 text-center text-4xl font-black" style={{ color: sec.color }}>{sec.title}</p>
            <p className="mt-2 max-w-sm text-center text-sm leading-relaxed text-[var(--dim)]">{sec.desc}</p>
            <div className="mt-5 grid w-full gap-2.5">
              <button type="button" disabled={props.settling || settlingLocal} onClick={() => void settle("stop2")}
                aria-label={`停手賣給商人，穩拿 ${Math.round(cost * sec.offerMult)} 靈石`}
                className="rounded-xl border border-[rgba(232,182,76,0.7)] px-3 py-4 text-base font-black leading-snug text-[var(--accent)] disabled:opacity-50">
                🤝 停手賣掉，穩拿 💎 {Math.round(cost * sec.offerMult).toLocaleString("zh-TW")}
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">
                  {sec.offerMult >= 1 ? `淨賺 💎 ${Math.round(cost * (sec.offerMult - 1)).toLocaleString("zh-TW")}` : `止損，少虧 💎 ${Math.round(cost * (1 - sec.offerMult)).toLocaleString("zh-TW")}`}
                </span>
              </button>
              <button type="button" disabled={props.settling || settlingLocal} onClick={() => void settle("full")}
                aria-label="全切到底，賭被動寶物"
                className="font-display rounded-xl bg-[var(--accent)] py-4 text-lg font-black leading-normal tracking-widest text-[var(--on-accent)] disabled:opacity-50">
                💥 全切到底，賭寶物！
              </button>
              <p className="text-center text-[11px] text-[var(--dim)]">全切：出寶物／靈石礦心／開垮碎靈石，三選一，貪不貪由你</p>
            </div>
          </>
        )}

        {phase === "blocked" && (
          <>
            <p className="mt-6 text-8xl" aria-hidden>🪨</p>
            <p className="font-display mt-2 text-center text-3xl font-black text-[var(--dim)]">本集切石已結束</p>
            <p className="mt-2 max-w-sm text-center text-sm leading-relaxed text-[var(--dim)]">
              {error || "這塊原石已經結算過了"}——推進劇情，下次路過坊市再來切。
            </p>
            <button type="button" onClick={() => props.onClose(false)} aria-label="離開賭石攤接劇情"
              className="font-display mt-5 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)]">
              接劇情 →
            </button>
          </>
        )}

        {phase === "result" && result && (
          <>
            <p className="stone-reveal mt-6 text-8xl" aria-hidden>
              {result.outcome === "treasure" ? "✨" : result.outcome === "stones" ? "💎" : "🪨"}
            </p>
            <p className={`font-display mt-2 text-center text-3xl font-black ${result.outcome === "bust" ? "text-[var(--dim)]" : "text-[#ffd75e]"}`}>
              {result.outcome === "treasure" ? "切漲了！" : result.stonesDelta > 0 ? "賺了！" : result.stonesDelta === 0 ? "不賺不虧" : "虧了"}
            </p>
            <p className={`font-display mt-1 text-2xl font-black ${result.stonesDelta >= 0 ? "text-[var(--jade)]" : "text-[#ff9a8a]"}`}>
              {result.stonesDelta >= 0 ? "+" : "−"}💎 <AnimatedNumber value={Math.abs(result.stonesDelta)} durationMs={900} />
            </p>
            <p className="crowd-in mt-3 w-full rounded-2xl border border-[rgba(63,216,199,0.5)] bg-[rgba(63,216,199,0.08)] px-4 py-4 text-center text-sm leading-relaxed text-[#c9f5ee]">
              {result.message}
            </p>
            <button type="button" onClick={() => props.onClose(true)} aria-label="離開賭石攤接劇情"
              className="font-display mt-5 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)]">
              接劇情 →
            </button>
          </>
        )}
        {props.settling && <p className="mt-4 text-sm text-[var(--dim)]">🪨 結算中…</p>}
      </div>
      {debut && debut.kind !== "duplicate-evolved" && <DebutOverlay debut={debut} onClose={() => setDebut(null)} />}
      {evolution && <EvolutionOverlay evolution={evolution} onClose={() => setEvolution(null)} />}
    </div>
  );
}


// ---------- 神器進化全屏演出 ----------
function EvolutionOverlay(props: { evolution: EvolutionResult; onClose: () => void }) {
  const evo = props.evolution;
  const [phase, setPhase] = useState(0); // 0 暗場心跳 1 材料光柱 2 新形態 3 台詞結算
  useEffect(() => {
    sfx.heartbeat(); vibrate([60, 80, 60]);
    const t1 = window.setTimeout(() => { setPhase(1); sfx.charge(1.1); }, 900);
    const t2 = window.setTimeout(() => { setPhase(2); sfx.fanfare(); vibrate([80, 50, 140]); }, 2100);
    const t3 = window.setTimeout(() => { setPhase(3); sfx.stamp(); }, 3400);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); window.clearTimeout(t3); };
  }, []);
  const style = RARITY_STYLE[evo.rarity] ?? RARITY_STYLE["寶品"] as { text: string; border: string; bg: string };
  return (
    <div data-sfx-zone="custom" role="dialog" aria-label={`${evo.fromName}進化為${evo.toName}`}
      className="fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-[rgba(3,4,8,0.97)] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] [&>*]:shrink-0">
      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center text-center">
        {phase >= 1 && (
          <div aria-hidden className="debut-pillar pointer-events-none absolute left-1/2 top-0 h-full w-40 -translate-x-1/2 bg-gradient-to-b from-transparent via-[rgba(255,210,80,0.28)] to-transparent blur-md" />
        )}
        {phase >= 2 && (
          <div aria-hidden className="debut-rays pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 opacity-25"
            style={{ background: "repeating-conic-gradient(from 0deg, rgba(255,210,80,0.5) 0deg 6deg, transparent 6deg 18deg)", borderRadius: "50%" }} />
        )}
        <p className="font-display text-sm font-black tracking-[0.5em] text-[var(--dim)]">🧬 進 化</p>
        {phase === 0 && (
          <>
            <p className="mt-8 text-7xl opacity-70" aria-hidden>{evo.icon}</p>
            <p className="font-display mt-4 text-2xl font-black">{evo.fromName}</p>
            <p className="mt-3 animate-pulse text-sm text-[var(--dim)]">血脈/器靈沸騰……形態正在蛻變</p>
          </>
        )}
        {phase === 1 && (
          <>
            <p className="evo-old mt-8 text-7xl" aria-hidden>{evo.icon}</p>
            <p className="font-display mt-4 text-2xl font-black text-[#ffd75e]">{evo.materialLabel}</p>
            <p className="mt-3 text-sm text-[var(--dim)]">造化融入「{evo.fromName}」，舊形態消散——</p>
          </>
        )}
        {phase >= 2 && (
          <>
            <p className="evo-icon relative mt-6 text-8xl" aria-hidden>{evo.icon}</p>
            <p className="font-display relative mt-4 flex flex-wrap justify-center text-4xl font-black leading-tight" style={{ color: style.text }}
              aria-label={`進化為${evo.toName}`}>
              {[...evo.toName].map((ch, i) => (
                <span key={i} className="debut-char" style={{ animationDelay: `${i * 0.14}s` }} aria-hidden>{ch}</span>
              ))}
            </p>
            <p className="relative mt-2 text-sm font-bold text-[var(--jade)]">
              {evo.rarity}・{evo.type}・進化{evo.stage}階{evo.stage >= 2 ? "・終極形態" : ""}
            </p>
          </>
        )}
        {phase >= 3 && (
          <div className="relative mt-5 w-full">
            <p className="font-display text-lg font-bold leading-relaxed text-[#ffe9a8]">{evo.line}</p>
            <p className="mt-3 text-sm leading-relaxed text-[#d8d2c2]">{evo.desc}</p>
            <div className="sys-frame mt-4 rounded-2xl p-3.5 text-left text-sm leading-relaxed">
              <p>⚔️ 戰力 <span className="font-black">{formatPower(evo.powerBefore)}</span> → <span className="font-black text-[#ffd75e]">{formatPower(evo.powerAfter)}</span>
                {evo.itemPowerAfter > 0 && <span className="text-[var(--dim)]">（本件 {evo.itemPowerBefore} → {evo.itemPowerAfter}）</span>}</p>
              <p className="mt-1">🧬 {evo.bonusLabel}</p>
              <p className="mt-1 text-[var(--dim)]">{evo.materialLabel.startsWith("重複獲得") ? evo.materialLabel : `消耗 ${evo.materialLabel}`}・下一集劇情將點名「{evo.toName}」登場</p>
            </div>
            <button type="button" onClick={props.onClose} autoFocus
              aria-label={`確認進化完成，${evo.toName}登場`}
              className="font-display mt-5 w-full rounded-xl bg-[var(--accent)] py-3.5 text-base font-black text-[var(--on-accent)]">
              ✨ {evo.toName}・登場
            </button>
          </div>
        )}
        {phase < 3 && (
          <button type="button" onClick={() => setPhase(3)}
            aria-label="跳過進化演出，直接看結果"
            className="mt-8 rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
            跳過演出
          </button>
        )}
      </div>
    </div>
  );
}

// 專屬被動寶物登場：3-4 秒分段演出——暗場寂靜→光柱降臨→圖案現形→名稱逐字→印章蓋下。
// 重複獲得變體（2026-12-27）：duplicate-progress 播「重複獲得→進化進度」進度條演出、
// duplicate-maxed 播滿階轉換（靈石+抽卡券）；集滿進化走 EvolutionOverlay 不在此播。
function DebutOverlay(props: { debut: Debut; onClose: () => void }) {
  const { debut } = props;
  const isDupeProgress = debut.kind === "duplicate-progress";
  const isDupeMaxed = debut.kind === "duplicate-maxed";
  const style = RARITY_STYLE[debut.rarity] ?? RARITY_STYLE["寶品"] as { text: string; border: string; bg: string };
  const icon = EXCLUSIVE_CATALOG.find((c) => c.name === debut.name)?.icon ?? "✨";
  // stage 0 暗場 / 1 光柱 / 2 圖案+射線 / 3 名稱逐字 / 4 印章+被動面板+按鈕
  const [stage, setStage] = useState(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    sfx.heartbeat();
    const schedule: [number, number, () => void][] = [
      [900, 1, () => { sfx.charge(0.8); }],
      [1700, 2, () => { sfx.fanfare(); vibrate([40, 40, 90]); }],
      [2400, 3, () => { sfx.reveal(); }],
      [3200, 4, () => { sfx.stamp(); vibrate(70); }],
    ];
    timersRef.current = schedule.map(([ms, next, sound]) =>
      window.setTimeout(() => { setStage(next); sound(); }, ms));
    return () => timersRef.current.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const skip = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    setStage(4);
  };

  return (
    <div data-sfx-zone="custom" className="fixed inset-0 z-[80] overflow-hidden bg-[rgba(4,3,0,0.97)] backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={isDupeProgress
        ? `重複獲得${debut.name}，進化進度加一，現在 ${debut.progress}/${debut.progressNeed}，集滿進化為${debut.nextFormName}`
        : isDupeMaxed
          ? `重複獲得${debut.name}，已是終極形態，自動轉換${debut.conversionLabel}`
          : `專屬被動寶物登場：${debut.name}`}>
      {stage >= 1 && (
        <div className="debut-pillar pointer-events-none absolute left-1/2 top-0 h-full w-40 -translate-x-1/2"
          style={{ background: `linear-gradient(to bottom, ${style.text}00, ${style.text}55 30%, ${style.text}88 55%, ${style.text}00)` }}
          aria-hidden />
      )}
      {stage >= 2 && (
        <>
          <div className="gold-flash pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,215,94,0.75),transparent_65%)]" aria-hidden />
          <div className="debut-rays pointer-events-none absolute left-1/2 top-1/2 h-[140vmax] w-[140vmax] -translate-x-1/2 -translate-y-1/2 opacity-25"
            style={{ background: `repeating-conic-gradient(from 0deg, ${style.text}55 0deg 6deg, transparent 6deg 18deg)` }} aria-hidden />
          {[0, 1, 2].map((i) => (
            <div key={i} aria-hidden
              className="aura-ring pointer-events-none absolute left-1/2 top-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
              style={{ borderColor: style.text, animationDelay: `${i * 0.3}s` }} />
          ))}
        </>
      )}
      <div className={`relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center [&>*]:shrink-0 px-6 pt-10 pb-safe-offset-28 ${stage === 2 ? "screen-shake" : ""}`}>
        {stage === 0 && (
          <p className="animate-pulse text-center text-sm tracking-[0.5em] text-[var(--dim)]" role="status">
            全 場 寂 靜 …
          </p>
        )}
        {stage >= 1 && (
          <p className="crowd-in rounded-full bg-[rgba(255,200,60,0.2)] px-3 py-1 text-xs font-black tracking-[0.3em] text-[#ffd75e]">
            ✦ {debut.source}・{isDupeProgress ? "重複獲得・轉進化進度" : isDupeMaxed ? "重複獲得・滿階轉換" : "專屬被動寶物"} ✦
          </p>
        )}
        {stage >= 2 && (
          <p className="debut-burst mt-5 text-[7rem] leading-none" style={{ filter: `drop-shadow(0 0 42px ${style.text})` }} aria-hidden>{icon}</p>
        )}
        {stage >= 3 && (
          <>
            <p className="mt-3 text-sm tracking-[0.4em]" style={{ color: style.text }}>{debut.rarity}・{debut.type}</p>
            <p className="font-display mt-1 whitespace-nowrap text-center text-[clamp(2rem,11vw,3rem)] font-black leading-tight" style={{ color: style.text, textShadow: `0 0 36px ${style.text}` }}
              aria-label={debut.name}>
              {[...debut.name].map((ch, i) => (
                <span key={i} className="debut-char inline-block" style={{ animationDelay: `${i * 0.13}s` }} aria-hidden>{ch}</span>
              ))}
            </p>
            <p className="crowd-in mt-3 max-w-sm text-center text-sm leading-relaxed text-[var(--dim)]">{debut.desc}</p>
          </>
        )}
        {stage >= 4 && (
          <>
            <div className="jade-frame crowd-in relative mt-5 w-full rounded-2xl bg-[rgba(63,216,199,0.08)] px-4 py-3.5 text-center">
              <span className="debut-stamp absolute -right-2 -top-4 rotate-12 rounded-md border-2 border-[#e04a3a] px-2 py-0.5 text-sm font-black tracking-widest text-[#ff9a8a]"
                aria-hidden>{isDupeProgress ? "進度+1" : isDupeMaxed ? "已滿階" : "永久生效"}</span>
              {isDupeProgress ? (
                <>
                  <p className="text-[11px] tracking-[0.35em] text-[var(--jade)]">重 複 獲 得 → 進 化 進 度</p>
                  <p className="font-display mt-1 text-2xl font-black text-[var(--jade)]">
                    🧬 進化進度 +1（{debut.progress}/{debut.progressNeed}）
                  </p>
                  <div className="mx-auto mt-2.5 h-3 w-full max-w-xs overflow-hidden rounded-full border border-[rgba(63,216,199,0.5)] bg-black/60"
                    role="progressbar" aria-valuenow={debut.progress} aria-valuemin={0} aria-valuemax={debut.progressNeed}
                    aria-label={`進化進度 ${debut.progress}/${debut.progressNeed}`}>
                    <div className="h-full rounded-full bg-gradient-to-r from-[#1f8a7d] via-[var(--jade)] to-[#ffe9a8] transition-all duration-1000"
                      style={{ width: `${debut.progressNeed > 0 ? (debut.progress / debut.progressNeed) * 100 : 0}%` }} />
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                    「{debut.formName}」吸收重複寶物的造化，集滿進化為「{debut.nextFormName}」
                    {debut.strengthUpgraded ? "・半效補滿為完整效果" : ""}
                  </p>
                </>
              ) : isDupeMaxed ? (
                <>
                  <p className="text-[11px] tracking-[0.35em] text-[var(--jade)]">終 極 形 態・自 動 轉 換</p>
                  <p className="font-display mt-1 text-2xl font-black text-[var(--jade)]">
                    {debut.conversionLabel}
                  </p>
                  <p className="mt-1 text-xs text-[var(--dim)]">「{debut.formName}」已滿階，重複獲得自動轉換，絕不落空</p>
                </>
              ) : (
                <>
                  <p className="text-[11px] tracking-[0.35em] text-[var(--jade)]">被 動 技 能・永 久 生 效</p>
                  <p className="font-display mt-1 text-2xl font-black text-[var(--jade)]">
                    {debut.passiveLabel}{debut.strength < 1 ? "（搶奪半效）" : ""}
                  </p>
                  <p className="mt-1 text-xs text-[var(--dim)]">不佔背包・不用使用・重複獲得轉進化進度</p>
                </>
              )}
            </div>
            <p className="mt-3 text-sm text-[#ffe9a8]">🏆 寶物收集 {debut.collected}/{debut.total}{debut.isNew ? "・新收集！" : ""}</p>
            <button type="button" onClick={() => { sfx.coin(); props.onClose(); }}
              aria-label={isDupeProgress ? "收下進化進度" : isDupeMaxed ? "收下轉換獎勵" : "收下被動寶物"}
              className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_32px_rgba(232,182,76,0.5)]">
              {isDupeProgress ? "收下進度" : isDupeMaxed ? "收下轉換獎勵" : "收下，永久生效"}
            </button>
          </>
        )}
        {stage < 4 && (
          <button type="button" onClick={skip} aria-label="跳過寶物登場演出"
            className="absolute bottom-safe-offset-24 right-5 rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
            跳過演出
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- 結局 ----------
function EndingScreen(props: {
  state: GameState;
  onInherit: (talent: string) => void;
  onFresh: () => void;
}) {
  const { state } = props;
  const ascended = state.status === "ascended";
  const talents = [
    ...(state.inventory.some((i) => i.rarity === "神品") ? ["鴻蒙遺澤"] : []),
    ...(state.faceSlaps >= 10 ? ["打臉本能"] : []),
    "前世記憶",
    "天命氣運",
    "道心通明",
  ].slice(0, 3);
  const [chosen, setChosen] = useState(talents[0] ?? "前世記憶");

  useEffect(() => { window.scrollTo({ top: 0 }); }, []);

  return (
    <section className="mt-4" aria-label="結局結算">
      <div className="sys-frame rounded-2xl p-5 text-center">
        <p className="text-5xl" aria-hidden>{ascended ? "🌈" : "🪦"}</p>
        <h2 className="font-display mt-2 text-3xl font-black text-[var(--accent)]">
          {ascended ? "白日飛升" : "道消身殞"}
        </h2>
        <p className="mx-auto mt-3 max-w-md text-left text-[15px] leading-[1.9]">{state.ending}</p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5 text-center sm:grid-cols-4">
        {[
          ["最高境界", realmName(state.realmIdx)],
          ["享年", `${state.age} 歲`],
          ["劇情集數", `${state.turn} 集`],
          ["打臉次數", `${state.faceSlaps} 次`],
          ["突破次數", `${state.breakthroughs} 次`],
          ["累計抽卡", `${state.totalDraws} 次`],
          ["最終聲望", `${state.reputation}`],
          ["寶物收藏", `${state.inventory.length} 種`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-3">
            <p className="text-[11px] text-[var(--dim)]">{label}</p>
            <p className="font-display mt-1 font-black">{value}</p>
          </div>
        ))}
      </div>

      {state.achievements.length > 0 && (
        <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display font-bold">🏆 本局成就</p>
          <ul className="mt-2 grid gap-1 text-sm text-[var(--dim)]">
            {state.achievements.map((a) => <li key={a}>・{displayLabel(a)}</li>)}
          </ul>
        </div>
      )}
      {state.summary && (
        <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display font-bold">📖 人生回顧</p>
          <p className="mt-2 text-sm leading-[1.85] text-[#d8d2c2]">{state.summary}</p>
        </div>
      )}

      <div className="sys-frame mt-5 rounded-2xl p-4">
        <p className="font-display text-lg font-black">♻️ 輪迴轉世，繼承一項天賦</p>
        <p className="mt-1 text-xs text-[var(--dim)]">繼承天賦讓下一世修煉速度 +20%。</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {talents.map((t) => (
            <button key={t} type="button" onClick={() => setChosen(t)} aria-pressed={chosen === t}
              className={`rounded-xl border py-3 text-sm font-bold ${chosen === t ? "border-[var(--accent)] bg-[rgba(232,182,76,0.14)] text-[#ffd75e]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              {t}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => props.onInherit(chosen)}
          className="font-display mt-3 w-full rounded-xl bg-[var(--accent)] py-4 text-lg font-black leading-normal tracking-widest text-[var(--on-accent)]">
          帶著「{chosen}」重開新局
        </button>
        <button type="button" onClick={props.onFresh}
          className="mt-2.5 w-full rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)]">
          不繼承，全新開局
        </button>
      </div>
    </section>
  );
}

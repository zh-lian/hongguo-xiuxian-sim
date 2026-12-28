// 修仙系統模擬器（收斂式單預生成）：存檔、AI 劇情推進、抽卡、任務、背包。
// 與原版玩法一致，唯一架構差異：本集顯示時背景只預生成下一集單一主線（1 倍 token），
// 莽/穩/騷不分叉劇情，只決定獎勵結算與前端模板插入的開頭風格句；
// 選項隱去風格標籤並由伺服器打亂順序，選擇累積隱藏離譜值調生成瘋狂度（因果系統休眠）。
// 數值結算全在伺服器夾限，AI 只負責劇情與提出變化量，避免失控。

import { defineAction, z, type ActionsModule, type Ctx} from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// ---------- 常數 ----------
export const REALMS = ["煉氣", "築基", "金丹", "元嬰", "化神", "煉虛", "合體", "大乘", "渡劫",
"真仙", "金仙", "太乙", "大羅", "準聖", "聖人", "天道"] as const;
// 每大境界九層；渡劫九層後飛升仙界篇（真仙→…→天道），天道之後以重天無限疊，永不完結
export const LAYERS = 9;
// 境界節奏（用戶定案 2026-12-25）：煉氣期小突破一集 1-3 層；築基後一階一階
// 穩步升，每集只升 1 層，唯機緣事件（拍賣奪寶/賭石大漲/渡劫完美/宿敵頓悟）
// 才放行連破跳階 2-3 層——跳三階太快，機緣才配跳階。
// 每小層門檻 240，每集修為增量 270~720（封頂 720 保證最多連破 3 小層）。
// 跨大境界不直接突破，先觸發雷劫考驗：描述越來越兇險，但一定會突破。
// 丹藥修為先入修為池（cultivationPool），戰前準備狂抽嗑丹不直接破境、
// 不跳過築基三關等考驗；只在推進劇情結算時依本集層數封頂釋放（築基後平常
// 只放 1 層的量、機緣集才放 2-3 層），溢出留池蓄勢，靈根倍率只放大入池量。
export const CULT_THRESHOLD = 240;
const MAX_CULT_PER_EPISODE = 720;
const MAX_CULT_PER_PILL = 220;
export const LAYER_NAMES = ["一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;
// 舞台與敵人隨大境界階梯膨脹：村→宗門→郡城→州府→上界→仙界→諸天→戰天道→戰虛空
export const STAGE_MAP = ["山村外門", "宗門", "郡城", "州府", "上界", "仙界", "諸天萬界", "天道戰場", "虛空之巔",
"仙界飛昇台", "仙域", "太乙仙域", "大羅天", "混沌海", "聖人道場", "天道源頭"] as const;
export const ENEMY_TIER = ["同門天驕", "宗門長老", "郡城世家", "州府霸主", "上界聖子", "仙界仙君", "諸天至尊", "天道化身", "法則與虛空本身",
"仙界天驕", "金仙世家", "太乙仙君", "大羅金仙", "準聖大能", "聖人門徒", "天道意志"] as const;
export const ORIGINS = [
"雜靈根外門弟子",
"退婚贅婿",
"種田凡人得神葫蘆",
"宗門團寵小師弟",
"聚寶盆小販",
"重生歸來的廢柴少主",
"被逐出師門的煉丹學徒",
"山村獵戶之子",
"村莊少年",
"魔修遺孤",
] as const;
export const ORTHODOX_SECTS = ["劍宗", "丹宗", "佛門", "青雲宗"] as const;
export const DEMON_SECTS = ["血魔宗", "合歡宗", "鬼修門"] as const;
export const SYSTEMS = ["抽獎系統", "任務系統", "簽到系統", "複製系統", "打臉系統", "躺平系統"] as const;
// 輪迴專屬池（用戶定案 2026-12-25）：重生「新人生」混池＝原 10 背景 6 系統＋
// 專屬各 3（標輪迴專屬徽章），首世開局抽不到、選不到（beginGame 只收原池）。
export const NGPLUS_ORIGINS = ["轉世仙尊", "天道棄子", "輪迴者"] as const;
export const NGPLUS_SYSTEMS = ["因果系統", "前世系統", "輪迴系統"] as const;
export const ALL_ORIGINS = [...ORIGINS, ...NGPLUS_ORIGINS] as const;
export const ALL_SYSTEMS = [...SYSTEMS, ...NGPLUS_SYSTEMS] as const;
export const RARITIES = ["凡品", "靈品", "寶品", "仙品", "神品"] as const;
export const ITEM_TYPES = ["功法", "法寶", "丹藥", "靈寵", "體質", "符籙", "消耗品"] as const;

type Rarity = (typeof RARITIES)[number];
type ItemType = (typeof ITEM_TYPES)[number];

// 戰力曲線：品級基礎戰力 x4 階梯拉開，成長倍率遞減且封頂（見 effPower），
// 保證高一品級 +0 > 低一品級滿成長（神品+0 1280 > 仙品滿級約 868 > 寶品滿級約 217），
// 前期寶品靈寵疊再多等級也壓不過金色神裝，數字不怪。
const RARITY_POWER: Record<Rarity, number> = { 凡品: 5, 靈品: 20, 寶品: 80, 仙品: 320, 神品: 1280};
const MAX_ITEM_LEVEL = 10;
// 獎池品級門檻（修為與章節俱進）：品級上限隨大境界解鎖，前期抽不到越級神裝。
// 煉氣封頂寶品；築基仙品低機率（權重 2，正常 6）；金丹仙品正常；
// 元嬰起神品入池（權重 2）；化神後神品權重逐境提升（4→8），仙品亦微升。
// 索引＝大境界（0 煉氣 … 8 渡劫），與 client POOL_WEIGHTS_BY_MAJOR 同步。
const POOL_WEIGHTS_BY_MAJOR: Record<Rarity, number>[] = [
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 0, 神品: 0 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 2, 神品: 0 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 6, 神品: 0 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 6, 神品: 2 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 6, 神品: 4 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 7, 神品: 5 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 7, 神品: 6 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 8, 神品: 7 },
{ 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 8, 神品: 8 },
];

// ---------- 道具設計分類 ----------
// 唯一道具：仙品/神品/體質全域唯一，已擁有再獲得轉化為成長（不堆疊 x2）
// 耐久道具：法寶/功法/靈寵祭出扣耐久，歸零「損壞待修」不消失（等級保留、戰力暫不生效，背包花靈石修回滿，費用隨品級）；重複獲得＝補滿耐久＋等級+1
// 靈根：消耗/融合道具，抽到自動融合升級主角靈根，常駐生效、不進背包
// 消耗品：丹藥自動服用（分經驗餵靈寵）、符籙一次性堆疊、凡品自動分解
const DURABLE_TYPES = ["法寶", "功法", "靈寵"];
const MAX_DURABILITY: Record<Rarity, number> = { 凡品: 0, 靈品: 3, 寶品: 5, 仙品: 10, 神品: 20};
// 修復費/點（隨品級，另乘境界倍率）：神品全修約兩集劇情靈石收入，不至於修不起 +10
const REPAIR_COST: Record<Rarity, number> = { 凡品: 5, 靈品: 10, 寶品: 30, 仙品: 80, 神品: 200};
const ROOT_TIERS = [
{ name: "雜靈根", mult: 1, need: 3},
{ name: "真靈根", mult: 1.3, need: 5},
{ name: "天靈根", mult: 1.8, need: 8},
{ name: "變異靈根", mult: 2.5, need: 12},
{ name: "混沌靈根", mult: 4, need: 20},
{ name: "鴻蒙靈根", mult: 6, need: 0},
] as const;
const ROOT_NAME_TIER: Record<string, number> = {
"雜靈根": 0, "火靈根": 1, "真靈根": 1, "天靈根": 2, "變異靈根": 3, "混沌靈根": 4, "鴻蒙靈根": 5,
};
const ROOT_ESSENCE: Record<Rarity, number> = { 凡品: 0, 靈品: 1, 寶品: 3, 仙品: 8, 神品: 20};
const isSpiritRoot = (name: string) => name.includes("靈根");
const isDurable = (type: string) => DURABLE_TYPES.includes(type);
// 損壞待修：耐久歸零不刪除，+10 滿級也一樣；修復前不能祭出、戰力不計
const isBroken = (i: { type: string; durability: number; maxDurability: number }) =>
isDurable(i.type) && i.maxDurability > 0 && i.durability <= 0;
const isUnique = (def: { type: string; rarity: string}) =>
def.rarity === "仙品" || def.rarity === "神品" || def.type === "體質";
// 成長屬性：遞減成長、等級封頂 +10。倍率 = 1 + 2.2×(1 − 0.86^level)，
// +1 約 x1.31、+5 約 x2.15、滿級 +10 約 x2.71（漸近上限 x3.2 < 品級階梯 x4），
// 低一品級滿成長永遠追不上高一品級 +0。與 client effPower 同步。
const growthFactor = (level: number) =>
1 + 2.2 * (1 - Math.pow(0.86, Math.min(Math.max(level, 0), MAX_ITEM_LEVEL)));
// 神器覺醒詞綴：同名神器隨機 roll 出不同流派詞綴（破軍/玄武/青囊/聚寶/威名/天機），
// 後期不再人手一把固定神器。戰力詞綴單件總和硬夾 +36%：低一品滿級+滿詞綴
// （仙 868x1.36=1181）仍 < 高一品 +0（神 1280），品級階梯不破（模擬驗證餘裕 8.4%）。
const AFFIX_POWER_CAP = 36;
const affixPowerPct = (i: { affixes?: { kind: string; value: number }[] }) =>
Math.min(AFFIX_POWER_CAP, (i.affixes ?? []).filter((a) => a.kind === "power").reduce((s, a) => s + a.value, 0));
// 進化戰力倍率：一階 x1.15、二階 x1.32；非神品硬夾在高一品級基礎戰力之下
// （寶319<仙320、仙1279<神1280），進化再強也不破品級階梯；神品為頂級不夾。
const EVO_POWER_MULT = [1, 1.15, 1.32] as const;
const evoPowerMult = (stage?: number) => EVO_POWER_MULT[Math.min(Math.max(stage ?? 0, 0), 2)] ?? 1;
const EVO_POWER_CAP: Record<string, number> = { 凡品: 19, 靈品: 79, 寶品: 319, 仙品: 1279 };
const effPower = (i: { power: number; level: number; affixes?: { kind: string; value: number }[]; rarity?: string; evoStage?: number }) => {
const raw = Math.round(i.power * growthFactor(i.level) * (1 + affixPowerPct(i) / 100) * evoPowerMult(i.evoStage));
const cap = i.rarity ? EVO_POWER_CAP[i.rarity] : undefined;
return cap === undefined ? raw : Math.min(raw, cap);
};
const petExpNeed = (level: number) => 40 * (level + 1);

interface CardDef { name: string; type: ItemType; rarity: Rarity; desc: string}
const CARD_POOL: CardDef[] = [
// 凡品：保底也有用——全是即時入帳的消耗品，不囤背包、不丟人
{ name: "靈石袋", type: "消耗品", rarity: "凡品", desc: "打開就是靈石，自動入帳。"},
{ name: "修為丹", type: "丹藥", rarity: "凡品", desc: "自動服用。"},
{ name: "靈果", type: "消耗品", rarity: "凡品", desc: "自動服用，修為精進、氣血回復。"},
{ name: "聚氣丹", type: "丹藥", rarity: "凡品", desc: "自動服用，修為精進。"},
{ name: "回氣丹", type: "丹藥", rarity: "凡品", desc: "自動服用，回復氣血、修為精進。"},
{ name: "爆裂符", type: "符籙", rarity: "凡品", desc: "戰前準備貼出去就炸，打臉加成。"},
// 靈品（靈寵不低於寶品，低階小獸不進池）
{ name: "青元劍訣", type: "功法", rarity: "靈品", desc: "劍氣青碧，同階難敵。"},
{ name: "玄鐵飛劍", type: "法寶", rarity: "靈品", desc: "可御劍飛行，帥氣拉滿。"},
{ name: "築基丹", type: "丹藥", rarity: "靈品", desc: "自動服用，修為大漲。"},
{ name: "培元丹", type: "丹藥", rarity: "靈品", desc: "自動服用，固本培元。"},
{ name: "火靈根", type: "體質", rarity: "靈品", desc: "火系術法威力大增。"},
{ name: "寒玉佩", type: "法寶", rarity: "靈品", desc: "清心寧神，防走火入魔。"},
{ name: "疾風步", type: "功法", rarity: "靈品", desc: "跑得快，活得久。"},
{ name: "大靈石袋", type: "消耗品", rarity: "靈品", desc: "沉甸甸一袋靈石，自動入帳。"},
// 寶品
{ name: "九轉玄功殘篇", type: "功法", rarity: "寶品", desc: "肉身成聖之路的開端。"},
{ name: "紫金葫蘆", type: "法寶", rarity: "寶品", desc: "叫你一聲，你敢答應嗎？"},
{ name: "結金丹", type: "丹藥", rarity: "寶品", desc: "自動服用，修為狂飆。"},
{ name: "雷紋豹", type: "靈寵", rarity: "寶品", desc: "快如閃電，吼聲帶雷，戰力加成。"},
{ name: "青鸞幼鳥", type: "靈寵", rarity: "寶品", desc: "祥瑞青鸞，御風而行，戰力加成。"},
{ name: "天靈根", type: "體質", rarity: "寶品", desc: "修煉速度是常人數倍。"},
{ name: "聚寶盆（仿）", type: "法寶", rarity: "寶品", desc: "每日複製少許靈石，細水長流。"},
{ name: "洗髓丹", type: "丹藥", rarity: "寶品", desc: "自動服用，洗經伐髓。"},
{ name: "大衍神訣", type: "功法", rarity: "寶品", desc: "神識強大，料敵先機。"},
// 仙品
{ name: "太上忘情錄", type: "功法", rarity: "仙品", desc: "太上忘情，近乎道。"},
{ name: "誅仙劍胚", type: "法寶", rarity: "仙品", desc: "殺伐之氣沖霄，未成形已令群仙膽寒。"},
{ name: "九轉還魂丹", type: "丹藥", rarity: "仙品", desc: "自動服用，修為與氣血大補。"},
{ name: "麒麟幼獸", type: "靈寵", rarity: "仙品", desc: "祥瑞之獸，氣運加身，戰力大增。"},
{ name: "混沌靈根", type: "體質", rarity: "仙品", desc: "五行俱全，萬法皆通——雜靈根的終極形態。"},
{ name: "山河社稷圖", type: "法寶", rarity: "仙品", desc: "圖中自成一界，種田修煉兩不誤。"},
// 神品
{ name: "盤古開天訣", type: "功法", rarity: "神品", desc: "一斧開天，力之極致。"},
{ name: "東皇鐘", type: "法寶", rarity: "神品", desc: "鎮壓鴻蒙，萬法不侵。"},
{ name: "造化玉碟碎片", type: "法寶", rarity: "神品", desc: "蘊含三千大道的一角。"},
{ name: "鴻蒙紫氣", type: "體質", rarity: "神品", desc: "成聖之基，天道親兒子。"},
{ name: "祖龍幼崽", type: "靈寵", rarity: "神品", desc: "龍族始祖的血脈，萬獸臣服。"},
];

// ---------- 型別 / schema ----------
// 覺醒詞綴：kind=power/cult/stones/rep/luck/dur，school=流派，label=顯示名（破軍・裂空）
const affixSchema = z.object({
id: z.string(), school: z.string(), kind: z.string(),
value: z.number(), label: z.string(),
});
const itemSchema = z.object({
id: z.string(), name: z.string(), type: z.string(), rarity: z.string(),
desc: z.string(), power: z.number(), count: z.number(),
level: z.number().default(0), // 成長等級 +1+2…（重複獲得/餵丹升等）
durability: z.number().default(0), maxDurability: z.number().default(0), // 法寶/功法/靈寵耐久
exp: z.number().default(0), // 靈寵經驗（自動服丹分食）
autoUsed: z.boolean().default(false), autoEffect: z.string().default(""),
autoKind: z.string().default(""), // use=自動服用 decompose=凡品分解 fuse=靈根融合 convert=已擁有轉化成長
source: z.string().default(""), // 來源標籤（拍賣會限定/賭石限定，抽卡池抽不到）
affixes: z.array(affixSchema).default([]), // 覺醒詞綴（寶品以上耐久道具，最多 3 條，只加不減、不懲罰）
baseName: z.string().default(""), // 進化前本名（穩定身分：真龍/祖龍仍認祖龍幼崽，重複抽到轉成長不另開一隻）
evoStage: z.number().default(0), // 進化階段 0/1/2（形態名寫在 name，鏈定義見 EVO_CHAINS）
});
const completedTaskSchema = z.object({
id: z.string(), title: z.string(), rewardTickets: z.number(), rewardStones: z.number(), turn: z.number(),
});
const optionSchema = z.object({
label: z.string(), style: z.string(), risk: z.string(), rewardHint: z.string(),
karmaHint: z.string().default(""), // 休眠欄位（因果系統退場保留存檔相容，恆為空、不顯示）
});
// AI 每集依劇情鉤子生成的具體選項（名稱/爽點/獎勵各異，風格標籤由伺服器依序賦予）
// 上限刻意放寬：驗證失敗會讓推演整段重跑（35 秒變 70 秒的元兇），
// 長度靠提示詞目標控制，schema 只擋離譜輸出，不擋正常發揮。
const aiOptionSchema = z.object({
label: z.string().min(3).max(48),
thrill: z.string().min(2).max(36),
rewardHint: z.string().min(2).max(48),
});
type AiOption = z.infer<typeof aiOptionSchema>;
// 舊存檔 pregen 選項是純字串，遷移成物件避免存檔失效。
// 注意：stateSchema 同時是回應驗證 schema，存檔分支必須寬鬆——
// 若沿用 aiOptionSchema 的 min(2)，遷移出的空 thrill/rewardHint 會讓
// getGame 回應驗證失敗（500 → 前端「系統連線失敗」），存檔永遠打不開。
const storedOptionSchema = z.union([
z.string().transform((label): AiOption => ({ label, thrill: "", rewardHint: "" })),
z.object({
label: z.string(),
thrill: z.string().default(""),
rewardHint: z.string().default(""),
}),
]);
const taskSchema = z.object({
id: z.string(), title: z.string(), desc: z.string(), kind: z.string(),
target: z.number(), progress: z.number(),
rewardTickets: z.number(), rewardStones: z.number(), claimed: z.boolean(),
});
const deltaSchema = z.object({
cultivation: z.number(), spiritStones: z.number(), luck: z.number(),
reputation: z.number(), hp: z.number(), years: z.number(),
itemName: z.string().nullable(), eventType: z.string(), breakthrough: z.string().nullable(),
powerGain: z.number().default(0),
rewards: z.array(z.string()).default([]),
breakthroughKind: z.string().default(""), // minor=小層突破 tribulation=渡劫成功
months: z.number().default(0), timeLabel: z.string().default(""), // 本集時間跨度
tribulationKind: z.string().default(""), // 本集觸發待渡的考驗種類（雷劫/心魔劫/天道注視/九霄天劫）
arcLabel: z.string().default(""), // 大事件弧本集標籤（標題・階段），非大事件集為空
arcStage: z.number().default(0), arcTotal: z.number().default(0),
arcChapter: z.string().default(""), // 大事件專屬章節名（決戰・場景），非大事件集為空
arcLocked: z.boolean().default(false), // 本集連戰鎖境中（境界不變、修為蓄勢，決戰集結算）
btLabel: z.string().default(""), // 突破四集弧本集標籤（契機已至/突破關卡/新境界立威），非突破弧集為空
btStage: z.number().default(0), btTotal: z.number().default(0),
});
const pendingTribulationSchema = z.object({
kind: z.string(), fromRealmIdx: z.number(), toRealmIdx: z.number(),
targetRealm: z.string(), overflow: z.number().default(0), triggeredTurn: z.number(),
bolts: z.number().default(3), boltName: z.string().default("青雷"),
boltColor: z.string().default("#3fd8c7"), dangerLabel: z.string().default("三道青雷，雷雲初聚"),
});
// 小丑宿敵：開局依出身生成一位固定對手，第一集羞辱主角被打臉，之後每 3-5 集
// 帶逐級升級的外援回歸再被打臉；她的境界下限隨主角大境界緩升（永遠只慢約一境、靠靠山叫囂），
// 台詞從輕蔑→不甘→不敢置信→悔恨→仰望。徹底跟不上後退場，換新舞台宿敵。
const rivalSchema = z.object({
name: z.string(), archetype: z.string(), relation: z.string(),
catchphrase: z.string(), signature: z.string(),
realmIdx: z.number(), faceSlaps: z.number().default(0),
aidTier: z.number().default(0), nextAid: z.string().default("獨自前來"),
mood: z.string().default("輕蔑"),
nextReturnTurn: z.number().default(4), lastReturnTurn: z.number().default(0),
generation: z.number().default(1),
lastInterval: z.number().default(0), // 上次回歸間隔，下次錯開不重複
status: z.enum(["active", "admirer"]).default("active"),
boostReason: z.string().default(""), // 靠山灌頂/嗑藥速成的升級理由，下次回歸劇情交代、根基虛浮
pastLifeMemory: z.boolean().default(false), // 原身重生同宿敵：帶模糊前世記憶（覺得主角眼熟、心悸，嘴硬掩飾）
});
type Rival = z.infer<typeof rivalSchema>;
const lastTribulationSchema = z.object({
kind: z.string(), method: z.string(), targetRealm: z.string(),
rewardText: z.string(), narrative: z.string(), turn: z.number(),
injected: z.boolean().default(false),
// 結算冪等快照（2026-12-27 雷劫跳過死局修復）：同 turn/method/分數重送
// 直接回傳同一份結算結果、不重複發獎。舊存檔無快照以 -1/空陣列標記，
// 不會誤認冪等。前端結算失敗重試、逾時重新確認都靠這份快照對帳。
timingScore: z.number().default(-1), perfectCount: z.number().default(0),
methodLabel: z.string().default(""), bolts: z.number().default(0),
boltName: z.string().default(""), dangerLabel: z.string().default(""),
timeLabel: z.string().default(""), age: z.number().default(0),
rewards: z.array(z.string()).default([]),
powerBefore: z.number().default(0), powerAfter: z.number().default(0),
powerGain: z.number().default(0),
});

// ---------- 本命技能系統（測試場，2026-12-27 用戶定案） ----------
// 築基成功三選一獲取，12 招三系（爆發/爆種/身法各 4，改名避版權：
// 大荒囚天指→荒天囚龍指、佛怒火蓮→焚天火蓮印、天火三玄變→九轉燃天變、
// 皆字秘→十倍燃血訣、行字秘→縮地成寸步、鯤鵬寶術→鯤鵬扶搖翼）。
// 獨立按鈕（戰前準備階段、商城後物品使用上方），不進物品欄、不佔道具名額；點按下一集釋放。
// 自動觸發收斂（2026-12-27 連發修復）：大事件只決戰集自動終極、突破只演出集
// 自動一次（CD 已好才放）、立威/壓制/契機不自動、宿敵只決戰集（最後登場）
// 自動終極；取消 CD 只剩 1 集提前逼出。決戰強制無視 CD，但同弧/同宿敵只
// 一次，且上一集剛觸發過就不連放（無連續兩集觸發不變式）。
// 進化雙門檻拉長：二階=金丹+使用滿 10 次，三階=元嬰+終極技觸發滿 3 次
// （終極計數只認決戰場合：大事件決戰/宿敵決戰；突破演出集可展現三階形態
// 但不計終極次數——模擬證明此定義才能同時命中二階築基後 15-25 集、
// 三階 40-60 集）。戰力 +15%/+35%/+70% 與裝備詞綴/被動分開結算（獨立乘區）。
// 防膩：CD 3 集、三階形態僅大事件決戰/突破演出/宿敵決戰展現、演出變體池
// 每招 5 模板依隱藏離譜值抽（避開近 2 次）。
// 生成整合：單一判定真相 signatureTriggerPlan（預測/結算/投影/前端鏡像共用
// 同一規則）；預生成下下集先投影下一集已觸發狀態（CD+3、armed 清除、弧旗標
// 落下）再規劃，armed 只注入下一集、手動點一次只放一次；結算複查 CD/armed/
// 弧旗標，種子 skill 標籤不無條件認帳，不成立不計數不插演出。prompt 注入
// 技能名+階位+變體編號 ≤30 字，單次預生成不變；緩衝集已生成才點按時模板
// 插入演出句，不清緩衝、零等待不變。
// 輪迴：保留（進化上限 +1 階，築基自動覺醒）或重抽（築基重新三選一）。
export const SIGNATURE_SKILLS = [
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
export type SignatureSkillDef = (typeof SIGNATURE_SKILLS)[number];
const signatureSkillDef = (id: string): SignatureSkillDef | null =>
SIGNATURE_SKILLS.find((sk) => sk.id === id) ?? null;
// 階位戰力加成（獨立乘區，與裝備詞綴/被動寶物分開結算）；四階起為輪迴保留上限 +1
const SIGNATURE_POWER_PCT = [0, 15, 35, 70, 100, 140] as const;
const SIGNATURE_VARIANTS = ["秒殺型", "對波型", "救場型", "裝逼型", "失控型"] as const;
const signatureSkillSchema = z.object({
id: z.string().default(""), // 已選本命技 id（""=未覺醒）
stage: z.number().default(0), // 0 未覺醒/前世沉睡，1/2/3 階，4+ 輪迴上限
uses: z.number().default(0), // 累計觸發次數（二階門檻：滿 10）
ultimateUses: z.number().default(0), // 累計終極觸發（決戰場合）
ultimateSinceStage2: z.number().default(0), // 二階後終極計數（三階門檻：滿 3）
cooldownReadyTurn: z.number().default(0), // CD 3 集：觸發集 +3 可再用
armed: z.boolean().default(false), // 已點按蓄勢，下一集觸發
awakening: z.boolean().default(false), // 下一集為覺醒演出
dormant: z.boolean().default(false), // 輪迴保留：前世本命沉睡，築基自動覺醒
capBonus: z.number().default(0), // 輪迴保留進化上限 +1 階（累計）
pendingChoices: z.array(z.string()).default([]), // 築基三選一待選 id
recentVariants: z.array(z.number()).default([]), // 近次演出變體（避重複）
lastTriggerTurn: z.number().default(0),
lastRivalUltimateKey: z.string().default(""), // 宿敵決戰終極已結算的宿敵身分（同宿敵只強制一次，防預生成/結算重複認帳）
history: z.array(z.string()).default([]), // 覺醒/進化紀錄
}).default({
id: "", stage: 0, uses: 0, ultimateUses: 0, ultimateSinceStage2: 0,
cooldownReadyTurn: 0, armed: false, awakening: false, dormant: false,
capBonus: 0, pendingChoices: [], recentVariants: [], lastTriggerTurn: 0,
lastRivalUltimateKey: "", history: [],
});
const emptySignatureSkill = () => ({
id: "", stage: 0, uses: 0, ultimateUses: 0, ultimateSinceStage2: 0,
cooldownReadyTurn: 0, armed: false, awakening: false, dormant: false,
capBonus: 0, pendingChoices: [] as string[], recentVariants: [] as number[],
lastTriggerTurn: 0, lastRivalUltimateKey: "", history: [] as string[],
});

const stateSchema = z.object({
name: z.string(), origin: z.string(), systemType: z.string(),
inheritedTalent: z.string().nullable(),
realmIdx: z.number(), cultivation: z.number(),
cultivationPool: z.number().default(0), // 修為池：丹藥修為先入池蓄勢，推進劇情結算時依本集層數封頂釋放（築基後平常 1 層、機緣集 2-3 層）
// 機緣跳階待兌現：拍賣奪寶/賭石大漲後蓄勢，下一集推進時放行連破 2-3 層（築基後才有意義，煉氣本就 1-3 層不發）
pendingLeap: z.object({
layers: z.number(), reason: z.string(), createdTurn: z.number(),
}).nullable().default(null),
layerVersion: z.number().default(1),
spiritStones: z.number(), luck: z.number(), reputation: z.number(),
hp: z.number(), maxHp: z.number(), age: z.number(), lifespanLeft: z.number(),
tickets: z.number(), turn: z.number(),
inventory: z.array(itemSchema), tasks: z.array(taskSchema),
pity: z.number(), totalDraws: z.number(), faceSlaps: z.number(), breakthroughs: z.number(),
route: z.string().default("正派"),
sect: z.string().nullable().default("青雲宗"),
demonMight: z.number().default(0),
pendingFortune: z.boolean().default(false),
ascensionChoicePending: z.boolean().default(false), // 里程碑大境界（真仙/大羅/聖人/天道）重生提醒彈窗待選：繼續或重生繼承，不強制結束
rebirthRemindMajor: z.number().default(0), // 已彈過重生提醒的最高里程碑大境界（每里程碑只提醒一次，關閉後不再彈）
rebirthCount: z.number().default(0), // 已重生次數（本世＝第 rebirthCount+1 世）
rebirthMode: z.string().default(""), // 本世重生方式：original=原身重生 newlife=轉世新人生，""=首世/舊存檔
nextFortuneTurn: z.number().default(4),
autoUseConsumables: z.boolean().default(true),
spiritRoot: z.object({ tier: z.number(), essence: z.number()}).default({ tier: 0, essence: 0}),
autoDecomposeNotice: z.string().default(""),
completedTasks: z.array(completedTaskSchema).default([]),
ageRemainderMonths: z.number().default(0), // 年齡的零頭月數，跨集累積滿 12 進一歲
episodeRealmCap: z.number().nullable().default(null), // 本集小層突破上限（起始境界+本集可升層數），集外為 null
pendingTribulation: pendingTribulationSchema.nullable().default(null),
// 突破四集弧（用戶定案 2026-12-25）：N-1 結算檢查九層滿標記契機→N 集劇情照播、
// 選項換突破方式（當場渡劫/閉關衝關/壓制蓄勢，只記方式不升境界）→N+1 突破
// 演出集（五段弧專屬 prompt，閱讀 N 集時預生成；全程舊境界顯示，讀完推進時
// 才引動考驗動畫結算升境界）→N+2 新境界立威打臉（不用情報落後）。四集鎖定
// 不插連戰/機緣（normalizeEventSchedule 順延）；壓制上限三次計數，每次 +1
// 連破層、三次劇情不同，壓滿強制突破只剩當場/閉關。
breakthroughArc: z.object({
stage: z.enum(["choice", "performance", "stand"]),
fromRealmIdx: z.number(), toRealmIdx: z.number(), kind: z.string(),
method: z.string().default(""), // instant=當場渡劫 seclusion=閉關衝關 suppress=壓制蓄勢
suppressCount: z.number().default(0),
choiceTurn: z.number(), performanceTurn: z.number(), standTurn: z.number(),
skillPerformanceFired: z.boolean().default(false), // 本命技突破演出集自動觸發已結算（同弧只一次，立威/壓制不自動）
}).nullable().default(null),
btMigrated: z.boolean().default(false), // 突破關卡改版提示只跳一次
lastTribulation: lastTribulationSchema.nullable().default(null),
powerBonusPct: z.number().default(0), // 硬扛雷劫等累積的永久戰力加成 %
rival: rivalSchema.nullable().default(null), // 小丑宿敵（固定同一人，不換人）
pastRivals: z.array(z.string()).default([]), // 已退場轉仰望的舊宿敵
lastGenMs: z.number().default(0), // 上一集 AI 推演毫秒
genHistoryMs: z.array(z.number()).default([]), // 近 12 集推演毫秒（算中位數）
// 收斂式單預生成快取：劇情顯示時背景只推演下一集單一主線（不分叉），
// 玩家選莽/穩/騷只改獎勵結算＋前端開頭風格句。turn 不符即失效。
pregen: z.object({
turn: z.number(),
story: z.string(), systemNotice: z.string(),
options: z.array(storedOptionSchema), plannedDays: z.number(),
genMs: z.number().default(0),
seed: z.string().default(""), // 本集抽籤種子 event|scene|opponent|thrill
}).nullable().default(null),
// 管線緩衝：下一集備好後趁閱讀再預生成下下集（仍每集只生成一次，1 倍 token），
// 推進後 turn 對上就晉升為 pregen；渡劫/機緣/宿敵排程變化時丟棄不用。
pregen2: z.object({
turn: z.number(),
story: z.string(), systemNotice: z.string(),
options: z.array(storedOptionSchema), plannedDays: z.number(),
genMs: z.number().default(0),
seed: z.string().default(""),
}).nullable().default(null),
// 突破演出集獨立緩衝槽（2026-12-25 定案）：契機標記當下（契機集顯示時）背景
// 預生成，只綁突破弧身份（from/to 境界）不綁集數——壓制順延幾集都不失效、
// 不重生；當場渡劫/閉關衝關共用同一文本，方式句與壓制蓄勢句消費時模板注入。
// 立威集不在此備，改在演出集閱讀時走 pregen 生成。
btBuffer: z.object({
story: z.string(), systemNotice: z.string(),
options: z.array(storedOptionSchema), plannedDays: z.number(),
genMs: z.number().default(0),
seed: z.string().default(""),
fromRealmIdx: z.number(), toRealmIdx: z.number(),
}).nullable().default(null),
// 預生成量測：命中/未命中、本集等待與等待歷史、背景生成耗時歷史
pregenHits: z.number().default(0),
pregenMisses: z.number().default(0),
lastWaitMs: z.number().default(0),
waitHistoryMs: z.array(z.number()).default([]),
pregenGenHistoryMs: z.array(z.number()).default([]),
lastPregenHit: z.boolean().nullable().default(null),
// 上一集選擇的爽法（前端據此模板插入開頭風格句，不重跑模型）
lastChoiceStyle: z.string().default(""),
lastChoiceLabel: z.string().default(""),
lastChoiceThrill: z.string().default(""),
lastChoiceReward: z.string().default(""),
// 多樣性抽籤記錄（只在伺服器端避開重複，不注入提示詞）：近 5 集種子、近 15 個選項名
recentSeeds: z.array(z.string()).default([]),
recentOptionLabels: z.array(z.string()).default([]),
// 開局序章：beginGame 立刻回傳背景故事（程式內建文本抽一篇），第一章在背景
// 生成（generateOpening），用戶讀序章時就備好。舊存檔預設已覺醒。
prologue: z.string().default(""),
prologueTitle: z.string().default(""),
// 重生序章三幕分段演出（前世落幕→輪迴→新身睜眼）：重生時依原身/新人生模板
// 生成並注入前世稱號/宿敵名/最強寶物，前端逐段點擊、可跳過；首世為空陣列。
prologueActs: z.array(z.object({
kicker: z.string(), title: z.string(), body: z.string(),
})).default([]),
openingReady: z.boolean().default(true),
openingGenMs: z.number().default(0),
// 機緣互動（測試場嫁接）：拍賣會排程＋專屬被動收集＋原型統計
protoAuction: z.object({
eventTurn: z.number(), threshold: z.number(),
itemName: z.string(), itemType: z.string(), rarity: z.string(), desc: z.string(),
}).nullable().default(null),
protoCollection: z.array(z.object({ name: z.string(), strength: z.number().default(1), evoStage: z.number().default(0), evoProgress: z.number().default(0) })).default([]), // 已收集被動寶物（strength: 1=完整，0.5=搶奪半效；evoStage 進化階段，被動值每階 +25%；evoProgress 重複獲得累積的進化進度，一階需 2、二階需 3）
protoStats: z.object({
auctions: z.number().default(0), auctionWins: z.number().default(0),
stonesPlayed: z.number().default(0), stoneWins: z.number().default(0),
}).default({ auctions: 0, auctionWins: 0, stonesPlayed: 0, stoneWins: 0 }),
lastStoneTurn: z.number().default(-1), // 賭石攤每集換新石：同一集只能切一塊，推進劇情才刷新
nextStoneTurn: z.number().default(0), // 坊市集排程：推進到該集時劇情觸發進賭石攤（0=舊存檔待遷移）
// 機緣結算承接：拍賣/賭石結果注入下一集劇情（生成時進提示詞；緩衝集已備好則顯示時模板插入，不清緩衝）
protoEcho: z.object({
kind: z.string(), text: z.string(), createdTurn: z.number(),
injected: z.boolean().default(false),
}).nullable().default(null),
// 上次機緣前後對照（靈石/戰力/被動），機緣頁與劇情頁顯示效果，不再玩完無感
protoLastResult: z.object({
kind: z.string(), title: z.string(), detail: z.string(),
beforeStones: z.number(), afterStones: z.number(),
beforePower: z.number(), afterPower: z.number(),
passiveLabel: z.string().default(""), turn: z.number(),
}).nullable().default(null),
// 被動寶物累計貢獻（每集結算時把被動多給的修為/靈石/聲望記帳）
protoContribution: z.object({
cult: z.number().default(0), stones: z.number().default(0),
rep: z.number().default(0), episodes: z.number().default(0),
}).default({ cult: 0, stones: 0, rep: 0, episodes: 0 }),
// 現身份稱號＋身份未傳開：稱號隨路線/宗門/大境界更新；變更後 2 集內對手可誤稱舊身份
// （反應走 identityLagReaction 情境池），之後強制新身份、消毒攔截舊稱號，不清預生成緩衝
identityTitle: z.string().default(""),
identityPrevTitle: z.string().default(""),
identityChangedTurn: z.number().default(0),
// 因果標籤系統（休眠保留）：傾向值五軸＋具體事件標籤欄位不刪，
// 2026-12-25 起不記帳不觸發，長期累積角色由離譜值取代（見下）。
karma: z.object({
benevolence: z.number().default(0), enmity: z.number().default(0),
fame: z.number().default(0), fortune: z.number().default(0), ruthless: z.number().default(0),
}).default({ benevolence: 0, enmity: 0, fame: 0, fortune: 0, ruthless: 0 }),
karmaTags: z.array(z.object({
id: z.string(), kind: z.string(), text: z.string(),
createdTurn: z.number(), dueTurn: z.number(),
status: z.enum(["pending", "triggered", "expired"]).default("pending"),
resolvedTurn: z.number().default(0),
})).default([]),
// 離譜值（2026-12-25 用戶定案，取代因果）：隱藏累積值 0-95、初始 30，
// 選項結算時先衰減 15% 再加（莽+8/騷+22/穩-12），生成時依檔位塞一句
// 瘋狂度指令（克制<20/常態20-39/微瘋40-64/離譜65-84/癲狂85+，癲狂加
// 因果承接約束防失控）。不顯示在畫面；日常維持常態到微瘋，連選騷才衝癲狂。
absurdity: z.number().default(30),
absurdityMigrated: z.boolean().default(false), // 舊存檔遷移（清因果緩衝/打亂選項/錨定排程）只跑一次
// 機緣錨定排程：每大事件週期保證 2 集機緣——一集週期中段、一集大事件
// 前一集（戰前補給），拍賣/賭石嚴格輪流不靠隨機。cycleId 綁大事件弧 id，
// 當前輪次不回滾（連戰已開打不補錨定），下週期生效；突破弧期間不插入。
opportunityCycleId: z.string().default(""),
opportunityNextKind: z.string().default("stone"), // 下一個待指派機緣種類（stone/auction 輪流）
opportunityMidKind: z.string().default(""), opportunityAnchorKind: z.string().default(""),
opportunityMidTurn: z.number().default(0), opportunityAnchorTurn: z.number().default(0),
opportunityMidPlayed: z.boolean().default(false), opportunityAnchorPlayed: z.boolean().default(false),
// 大事件弧（跨 2-3 集連戰）：伺服器狀態機排程，startTurn 起連續 totalStages 集
// 為同一大事件（場景固定、對手逐集升級、獎勵梯度遞增、決戰大獎＋跳階蓄勢）。
// 排程在開局/決戰結算/舊存檔遷移時定案，預生成依集數純函數判定階段，不分叉、命中率不降。
eventArc: z.object({
id: z.string().default(""), // 弧身分（機緣錨定週期綁定用，舊存檔載入補上）
kind: z.string(), title: z.string(), scene: z.string(),
foes: z.array(z.string()), favoredSchool: z.string(),
startTurn: z.number(), totalStages: z.number(),
lockedRealmIdx: z.number().default(-1), // 連戰鎖定境界（第一集結算定案，決戰前不突破；-1=未開打）
deferredDays: z.number().default(0), // 連戰壓縮掉的歲月差額，決戰後閉關一次補跳
prevHook: z.string().default(""), // 上一集結尾鉤子一句，下一集前情承接
skillUltimateFired: z.boolean().default(false), // 本命技決戰終極已結算（同弧只強制一次，非決戰集不自動）
}).nullable().default(null),
arcHistory: z.array(z.string()).default([]), // 已落幕大事件（紀錄頁回顧）
arcLockMigrated: z.boolean().default(false), // 連戰鎖境改版提示只跳一次
densityMigrated: z.boolean().default(false), // 事件密度預算改版提示只跳一次（連戰互斥順延＋宿敵融入陣營）
affixMigrated: z.boolean().default(false), // 舊存檔神器補覺醒詞綴只跑一次
// 神器/靈寵進化：材料只由大事件決戰掉落（精血/龍珠/器靈碎片/道韻碎片），
// 背包/寶物牆手動進化，形態名與專屬台詞注入下一集劇情；舊存檔遷移送一件對應材料試玩
evoMaterials: z.object({
blood: z.number().default(0), dragonPearl: z.number().default(0),
spiritShard: z.number().default(0), daoShard: z.number().default(0),
}).default({ blood: 0, dragonPearl: 0, spiritShard: 0, daoShard: 0 }),
evoHistory: z.array(z.string()).default([]), // 進化紀錄（紀錄頁回顧）
evoEcho: z.object({
text: z.string(), formName: z.string(), createdTurn: z.number(),
injected: z.boolean().default(false),
}).nullable().default(null), // 進化承接：下一集劇情點名新形態＋專屬台詞（緩衝集模板插入，不清緩衝）
evoMigrated: z.boolean().default(false), // 舊存檔進化遷移（補 baseName＋送一件材料）只跑一次
signatureSkill: signatureSkillSchema, // 本命技能（築基三選一，獨立按鈕，見 SIGNATURE_SKILLS）
status: z.enum(["playing", "dead", "ascended"]),
ending: z.string().nullable(),
achievements: z.array(z.string()),
story: z.string(), systemNotice: z.string(),
options: z.array(optionSchema),
lastDelta: deltaSchema.nullable(),
summary: z.string(),
});
type GameState = z.infer<typeof stateSchema>;
type Item = z.infer<typeof itemSchema>;
type GameTask = z.infer<typeof taskSchema>;

const logSchema = z.object({
id: z.number(), turn: z.number(), choice: z.string(), story: z.string(), notice: z.string(),
});

// ---------- 工具 ----------
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const rand = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]?? arr[0] as T;
let uidCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(uidCounter++).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
// 選項顯示順序伺服器打亂（隱標籤配套）：風格映射留在選項物件內部結算，
// 玩家憑內容選，不再固定莽/穩/騷排位。突破方式選項不打亂（index 即方式）。
function shuffled<T>(arr: T[]): T[] {
const out = [...arr];
for (let i = out.length - 1; i > 0; i--) {
const j = Math.floor(Math.random() * (i + 1));
const tmp = out[i] as T; out[i] = out[j] as T; out[j] = tmp;
}
return out;
}

// 大境界名（無上限）：天道之後天道二重天、三重天…無限疊
function realmMajorName(major: number): string {
if (major < REALMS.length) return REALMS[major] ?? "煉氣";
return `天道${major - REALMS.length + 2}重天`;
}
function realmName(idx: number): string {
const s = LAYER_NAMES[idx % LAYERS]?? "一";
return `${realmMajorName(Math.floor(idx / LAYERS))}${s}層`;
}
const majorOf = (idx: number) => Math.floor(idx / LAYERS);
// 重生繼承（A+B 定案）：成仙（真仙，major>=9）後隨時可重生，紀錄頁常駐入口＋
// 繼承預覽；里程碑大境界（飛升真仙/大羅/聖人/天道起每重天）彈窗提醒一次可關閉，
// 關閉不是錯過——入口常駐。收益遞增：真仙重生抽卡券 +10 起，每多撐一個
// 大境界 +5，越晚重生繼承越多，預覽即時算「再撐一境多多少」。與 client 同步。
const REBIRTH_MIN_MAJOR = 9;
const REBIRTH_MILESTONE_MAJORS: readonly number[] = [9, 12, 14]; // 真仙/大羅/聖人
const isRebirthMilestoneMajor = (major: number) => major >= 15 || REBIRTH_MILESTONE_MAJORS.includes(major);
const rebirthTicketBonus = (major: number) => 10 + Math.max(0, major - REBIRTH_MIN_MAJOR) * 5;
// 劇情提示詞只給大境界不給小層數（B 打底）：預生成緩衝集在突破前生成，
// 精確層數顯示時必舊成破綻；大境界一集內不變，模糊修為描述對時差免疫。
// 精確境界只出現在程式結算/章節標題，不經模型。
function majorRealmName(idx: number): string {
const name = realmMajorName(majorOf(idx));
return name.includes("重天") ? name : `${name}期`;
}
// 程式端消毒（零生成成本、百分百生效）：模型若仍寫出精確層數，規則替換成
// 大境界/模糊說法。反派明知主角大境界、反應走情境池輪換，不寫低估境界。
const REALM_WORDS = "煉氣|練氣|築基|金丹|元嬰|化神|煉虛|合體|大乘|渡劫|真仙|金仙|太乙|大羅|準聖|聖人|天道";
function sanitizeRealmText(text: string): string {
return text
.replace(new RegExp(`(${REALM_WORDS})[一二三四五六七八九十\\d]+層`, "g"),
(_m, r: string) => `${r === "練氣" ? "煉氣" : r}期`)
.replace(/[一二三四五六七八九十\d]+層修為/g, "深厚修為")
.replace(/第[一二三四五六七八九十\d]+層/g, "更高境界");
}
const stageOf = (idx: number) => STAGE_MAP[majorOf(idx)] ?? `${realmMajorName(majorOf(idx))}源頭`;
const enemyOf = (idx: number) => ENEMY_TIER[majorOf(idx)] ?? "天道意志";
function stageFor(state: GameState): string {
if (state.route === "未定" && !state.sect) return majorOf(state.realmIdx) === 0 ? "村莊" : stageOf(state.realmIdx);
if (state.sect) return `${state.sect}・${stageOf(state.realmIdx)}`;
return stageOf(state.realmIdx);
}
function enemyFor(state: GameState): string {
if (state.route === "未定" && !state.sect && majorOf(state.realmIdx) === 0) return "村霸、地主與退婚家";
if (state.route === "魔修") return "正派追殺者與魔道同門";
return enemyOf(state.realmIdx);
}

// ---------- 現身份稱號＋身份未傳開機制 ----------
// 出身只在前 3 集進提示詞；之後對手認的是現身份（宗門職位/魔道位階/散修名號，
// 隨大境界升格）。身份變更不清除預生成緩衝：變更後 2 集內允許對手誤稱舊身份
// 開場（反應走 identityLagReaction 情境池輪換，禁用「情報有誤」原句）；
// 第 3 集起強制新身份，消毒層把殘留舊稱號直接換成現身份，零等待、零重生。
const ORTHODOX_RANKS = ["外門弟子", "內門弟子", "核心弟子", "長老", "太上長老", "老祖", "鎮宗老祖", "傳說老祖", "近仙老祖",
"飛昇仙人", "金仙老祖", "太乙仙尊", "大羅仙尊", "準聖", "聖人", "天道主宰"] as const;
const DEMON_RANKS = ["魔修弟子", "魔修執事", "魔修護法", "長老", "太上長老", "魔尊", "鎮宗魔尊", "傳說魔尊", "近仙魔尊",
"飛昇魔仙", "金仙魔尊", "太乙魔尊", "大羅魔尊", "準聖魔尊", "魔道聖人", "天道魔主"] as const;
const WANDER_RANKS = ["散修", "散修高手", "一方散修大能", "散修老怪", "散修巨擘", "上界散修大能", "仙界散修大能", "諸天散修至尊", "近仙散修",
"飛昇散仙", "金仙散修", "太乙散仙", "大羅散仙", "準聖散修", "散修聖人", "天道散人"] as const;
function deriveIdentityTitle(state: GameState): string {
const major = majorOf(state.realmIdx);
if (state.route === "未定") return major === 0 ? state.origin : `${stageOf(state.realmIdx)}散修`;
if (major >= REALMS.length) return `${realmMajorName(major)}主宰`;
if (state.route === "魔修") return major >= 9 ? (DEMON_RANKS[major] ?? "魔尊") : `${state.sect ?? "魔道"}${DEMON_RANKS[major] ?? "長老"}`;
if (state.route === "散修") return WANDER_RANKS[major] ?? "散修大能";
return major >= 9 ? (ORTHODOX_RANKS[major] ?? "仙尊") : `${state.sect ?? "宗門"}${ORTHODOX_RANKS[major] ?? "長老"}`;
}
function syncIdentity(state: GameState): void {
const next = deriveIdentityTitle(state);
if (!state.identityTitle) {
// 舊存檔首次補稱號：已過前 3 集者，舊身份＝開局出身，情報落後窗口從現在起算 2 集
state.identityTitle = next;
if (state.turn > 3 && next !== state.origin) {
state.identityPrevTitle = state.origin;
state.identityChangedTurn = state.turn;
}
return;
}
if (next !== state.identityTitle) {
state.identityPrevTitle = state.identityTitle;
state.identityChangedTurn = state.turn;
state.identityTitle = next;
}
}
const identityLagActive = (state: GameState, targetTurn: number): boolean =>
Boolean(state.identityPrevTitle && state.identityPrevTitle !== state.identityTitle
&& targetTurn - state.identityChangedTurn <= 2);
// 嘲諷素材輪替（依集數決定，預生成與緩衝集不撞）：路線/戰績/宿敵/舞台/鎮包之寶，
// 不再只會拿開局出身羞辱——稱號會升格，嘲諷也要換梗。
function mockeryMaterial(state: GameState, targetTurn: number): string {
const best = [...state.inventory].sort((a, b) => effPower(b) - effPower(a))[0];
const pool = [
state.route === "魔修" ? "魔修路線招來的正派仇視"
: state.route === "散修" ? "散修無靠山的處境"
: state.sect ? `${state.sect}內部的派系排擠` : "尚未拜入宗門的尷尬",
state.faceSlaps >= 10 ? "屢屢當眾打臉、仇家排隊上門的戰績"
: state.faceSlaps >= 3 ? "近期幾次當眾打臉立威的戰績" : "初露鋒芒的戰績",
state.rival ? `與宿敵「${state.rival.name}」的舊怨` : "江湖上樹立的仇家",
`在「${stageFor(state)}」的勢力地位`,
best ? `鎮包之寶「${best.name}」引來的覬覦` : "身懷機緣引來的覬覦",
];
return pool[targetTurn % pool.length] ?? pool[0] as string;
}
// 反派反應情境池（2026-12-25 用戶定案）：突破弧後新境界公開、主角大境界人盡皆知，
// 不再有「看不到大境界」——禁用「情報有誤」原句與低估境界套路。情報落後只剩身份
// 升格未傳開的 2 集窗口；其餘情境分組輪換（一般對手/突破後挑戰者/宿敵破防），
// 索引綁單調計數（集數/打臉次數），相鄰集不重複同一反應，預生成與緩衝集不撞。
const pickBy = (pool: readonly string[], n: number): string =>
pool[((n % pool.length) + pool.length) % pool.length] ?? pool[0] as string;
// 身份未傳開（僅升格後 2 集）：認錯人/舊稱號嘴硬/低估底牌/靠山未到/傳聞質疑/勢利改口
function identityLagReaction(state: GameState, targetTurn: number): string {
const prev = state.identityPrevTitle;
const title = state.identityTitle;
return pickBy([
`對手開場誤稱舊身份「${prev}」，交鋒後才認出是同一人，台詞往「等等，你是……？」震驚身份躍升`,
`對手明知升格還故意用舊稱號「${prev}」貶低主角，被鎮壓後當眾改口尊稱「${title}」`,
`對手認得新身份卻以為只是名頭大、底蘊淺，試探出手才發現主角底牌深不可測`,
`對手以為主角靠山不在場想佔便宜，結果主角一人碾壓全場，靠山根本不用到`,
`對手只聽過升格傳聞、當眾質疑真偽，主角威壓一放，傳聞當場被證實還說輕了`,
`對手開場用舊身份冷嘲，交鋒後立刻勢利改口巴結、與同夥撇清關係倒戈`,
], targetTurn);
}
// 一般對手（明知主角身份與大境界）：嘴硬/搬靠山/試探底線/倒戈/酸話/強撐
const FOE_REACTIONS = [
"對手明知主角境界仍嘴硬逞強，交鋒吃癟後還硬撐場面放狠話",
"對手搬出背後靠山壯膽叫陣，靠山名頭被主角一句話壓回去",
"對手先派小弟試探主角底線，試探的人被一招鎮壓才慌了手腳",
"對手陣營有人見勢不妙當場倒戈獻寶，與領頭者撇清關係",
"對手酸主角靠機緣堆境界、根基不穩，交鋒後被實力打臉閉嘴",
"對手強撐體面維持排場，台詞越說越抖、底牌一張張被逼出來",
] as const;
// 突破後挑戰者（明知已突破）：根基未穩/搬同境靠山/假意道賀探虛實/趁虛/倒戈/嫉妒
const POST_BREAKTHROUGH_REACTIONS = [
"挑戰者明知主角已突破，嘴硬說剛突破根基未穩、正是下手時機",
"挑戰者搬出自家同境老祖壯膽，說同境之間主角未必佔便宜",
"挑戰者假意道賀探主角虛實，話裡藏刀試探底線，被一眼看穿",
"挑戰者以為主角渡劫後虛弱想趁虛而入，結果威壓比渡劫前更盛",
"挑戰者陣營有人當場倒戈改口稱頌，領頭者被晾在原地社死",
"挑戰者嫉妒酸話說主角靠丹藥機緣堆境界，被新境界實力當場打臉",
] as const;
// 宿敵破防（依打臉次數輪換，每次回歸換一種崩法）：嫉妒/強撐/搬老祖/求饒未遂/酸葡萄/自欺/失態
const RIVAL_BREAKDOWN_REACTIONS = [
"她/他嫉妒破防，台詞往「憑什麼又是你」失態質問，體面全失",
"她/他強撐場面維持排場，躲在外援身後台詞越說越抖",
"她/他撂話回去搬更強的靠山老祖，下次要讓主角跪著求饒",
"她/他一度想認慫求饒，又被外援瞪回去，硬著頭皮繼續叫囂",
"她/他酸葡萄說主角靠機緣不算真本事，被實力打臉後啞口無言",
"她/他自欺欺人說這次是自己沒出全力、是讓著主角，圍觀者嗤笑",
"她/他當眾失態社死，口頭禪說到一半卡住，狼狽得說不出完整狠話",
] as const;
const rivalBreakdownReaction = (faceSlaps: number): string =>
pickBy(RIVAL_BREAKDOWN_REACTIONS, faceSlaps);
// 禁用原句消毒：模型/舊緩衝殘留「情報有誤」一律換成輪換的震驚台詞，零生成成本
const BANNED_LINE_REPLACEMENTS = ["這威壓……遠超傳聞", "傳聞根本沒說你強到這地步", "你藏得好深", "這底牌……聞所未聞"] as const;
function sanitizeBannedLines(text: string, turn: number): string {
return text.replaceAll("情報有誤", pickBy(BANNED_LINE_REPLACEMENTS, turn));
}
// 內部數值消毒（2026-12-25 用戶定案）：劇情台詞不洩漏打臉次數、聲望/魔威、
// 戰力、氣運、集數、離譜值、因果傾向等內部數值——提示詞 brief 只給定性
// 描述（見 mockeryMaterial/rivalInstruction），顯示前再攔截一層規則替換，
// 涵蓋模型自創數字與舊緩衝集。靈石成交價等敘事金額不在攔截範圍。
function sanitizeInternalNumbers(text: string): string {
return text
.replace(/被打臉\s*\d+\s*次/g, "屢被打臉")
.replace(/打臉\s*\d+\s*次/g, "屢屢打臉")
.replace(/(聲望|名望)\s*[:：]?\s*\d+/g, "聲名遠播")
.replace(/魔威\s*[:：]?\s*\d+/g, "魔威滔天")
.replace(/戰力\s*[:：]?\s*[\d,]+/g, "戰力驚人")
.replace(/氣運\s*[:：]?\s*\d+/g, "氣運加身")
.replace(/離譜值\s*[:：]?\s*\d*/g, "氣勢")
.replace(/因果(傾向|標籤|值)\s*[:：]?\s*\d*/g, "因果")
.replace(/第\s*\d+\s*集/g, "這一集");
}
function identityBrief(state: GameState, targetTurn: number): string {
syncIdentity(state);
const title = state.identityTitle;
if (targetTurn <= 3) return `出身「${state.origin}」，現身份「${title}」`;
if (identityLagActive(state, targetTurn)) {
return `現身份「${title}」（身份未傳開：${identityLagReaction(state, targetTurn)}；嘲諷素材用${mockeryMaterial(state, targetTurn)}，勿再提更早的出身，禁用「情報有誤」台詞）`;
}
const stale = state.identityPrevTitle || state.origin;
return `現身份「${title}」（身份與大境界人盡皆知：禁止稱主角為「${stale}」、禁止提開局出身、禁止情報落後/低估境界台詞；${pickBy(FOE_REACTIONS, targetTurn)}；嘲諷素材本集用${mockeryMaterial(state, targetTurn)}）`;
}
// 消毒攔截：情報落後期滿後，緩衝集/模型殘留的舊稱號直接換成現身份
function sanitizeIdentityText(text: string, state: GameState, targetTurn: number): string {
if (targetTurn <= 3 || identityLagActive(state, targetTurn)) return text;
const title = state.identityTitle || deriveIdentityTitle(state);
let out = text;
for (const old of [state.identityPrevTitle, state.origin]) {
if (old && old !== title) out = out.split(old).join(title);
}
return out;
}

// ---------- 小丑宿敵 ----------
// 網文套路：退婚女配（嫌貧愛富甩退婚書）/冒牌貨假少爺（鳩佔鵲巢）/宗門小師妹
// （團寵跋扈）。固定名字＋口頭禪＋標誌動作讓讀者一眼認出；每次回歸外援升級一級
// （師兄→長老→宗主→老祖），本人永遠慢主角約一個大境界，差距與悔恨同步放大。
const RIVAL_DEFS: Record<string, {
names: string[]; relation: string; catchphrases: string[]; signatures: string[]; aids: string[];
}> = {
"退婚女配": {
names: ["沈清鸞", "蘇晚晴", "柳如煙", "葉傾城", "林婉兒", "楚靈兒"],
relation: "自幼定親、嫌你廢柴當眾退婚的未婚妻",
catchphrases: ["你也配？", "癩蛤蟆想吃天鵝肉", "廢物就該有廢物的自知之明"],
signatures: ["把退婚書甩到你面前", "居高臨下甩袖轉身", "下巴抬得比天高"],
aids: ["獨自前來", "新攀上的天驕未婚夫", "未婚夫家族長老", "宗門宗主", "太上老祖", "上界使者"],
},
"冒牌貨假少爺": {
names: ["顧承澤", "沈天賜", "陸子昂", "蕭景行", "葉天明"],
relation: "取代你在家中長大、享盡資源的冒牌貨",
catchphrases: ["這家的一切本來就是我的", "你算什麼東西", "真少爺？笑死人了"],
signatures: ["慢條斯理整理錦袍", "摩挲著家傳玉佩", "搖著摺扇斜眼看人"],
aids: ["獨自前來", "家中護衛統領", "家主父親", "宗門長老", "家族老祖", "上界使者"],
},
"宗門小師妹": {
names: ["唐小蠻", "白靈兒", "慕容雪", "上官瑤", "南宮月"],
relation: "宗門團寵、仗著師兄師尊撐腰的小師妹",
catchphrases: ["哼，廢物就是廢物", "師兄師姐都寵我，你算哪根蔥", "你敢惹我試試"],
signatures: ["叉腰跺腳", "晃著腕上銀鈴鐺", "躲到師兄身後探頭叫囂"],
aids: ["獨自前來", "大師兄", "師尊長老", "宗主", "太上老祖", "上界使者"],
},
"上界聖女": {
names: ["姬無雙", "瑤池聖女", "月清寒", "洛神音"],
relation: "新舞台的聖地聖女，看不起下界出身的你",
catchphrases: ["下界螻蟻，也敢仰望本聖女", "你連給本聖女提鞋都不配"],
signatures: ["踏蓮而來，衣袂不沾塵", "指尖輕點，居高臨下"],
aids: ["獨自前來", "聖地聖子", "聖地長老", "聖主", "沉睡的老祖", "仙界使者"],
},
"仙界仙子": {
names: ["嫦娥仙子", "玄女", "青鳥仙子", "玉衡仙子"],
relation: "仙界世家仙子，視飛昇者如鄉巴佬",
catchphrases: ["區區飛昇者，也敢與本仙子同席", "下界來的，就是沒見識"],
signatures: ["拂袖灑落星輝", "乘鸞而至，睥睨眾生"],
aids: ["獨自前來", "仙界天驕", "仙君長老", "仙帝座下使者", "遠古仙尊", "天道代言人"],
},
};
function rivalArchetypeFor(origin: string): string {
if (origin === "重生歸來的廢柴少主" || origin === "村莊少年" || origin === "輪迴者") return "冒牌貨假少爺";
if (origin === "宗門團寵小師弟" || origin === "雜靈根外門弟子" ||
origin === "被逐出師門的煉丹學徒" || origin === "魔修遺孤" || origin === "天道棄子") return "宗門小師妹";
return "退婚女配"; // 含轉世仙尊：仙尊轉世被未婚妻退婚
}
function makeRival(state: GameState, generation: number): Rival {
const major = majorOf(state.realmIdx);
const archetype = generation > 1 && major >= 4 ? "仙界仙子"
: generation > 1 && major >= 2 ? "上界聖女"
: rivalArchetypeFor(state.origin);
const def = RIVAL_DEFS[archetype] ?? RIVAL_DEFS["退婚女配"] as typeof RIVAL_DEFS[string];
let name = pick(def.names);
if (name === state.name) name = pick(def.names);
return {
name, archetype, relation: def.relation,
catchphrase: pick(def.catchphrases), signature: pick(def.signatures),
// 開局略高於主角（羞辱的底氣）；換代宿敵只落後主角三層，之後被越甩越遠
realmIdx: generation > 1 ? Math.max(0, state.realmIdx - 3)
: state.turn === 0 ? 2 : Math.max(0, state.realmIdx - 4),
faceSlaps: 0, aidTier: 0, nextAid: def.aids[0] ?? "獨自前來",
mood: "輕蔑",
// 換代新宿敵下集立刻登場（舊版等 3-5 集，玩家只聞其名不見其人）；
// 開局宿敵第一集登場，nextReturnTurn 是之後的回歸排程
nextReturnTurn: generation > 1 ? state.turn + 1 : state.turn + rand(2, 3), lastReturnTurn: 0,
generation, lastInterval: 0, status: "active", boostReason: "", pastLifeMemory: false,
};
}
const rivalGap = (state: GameState) => state.rival ? state.realmIdx - state.rival.realmIdx : 0;
// 宿敵境界下限：隨主角大境界緩升，永遠只慢約一個大境界（上一境中段），
// 靠外援靠山撐場叫囂——不再出現主角金丹、煉氣宿敵還在叫囂的破綻。
function rivalFloorIdx(state: GameState): number {
const m = majorOf(state.realmIdx);
return m >= 1 ? (m - 1) * LAYERS + 4 : 0;
}
function syncRivalRealm(state: GameState): number {
const r = state.rival;
if (!r) return 0;
const floor = rivalFloorIdx(state);
if (r.realmIdx >= floor) return 0;
const raised = floor - r.realmIdx;
r.realmIdx = floor;
return raised;
}
const RIVAL_BOOST_REASONS = ["靠山灌頂傳功", "嗑下禁藥速成", "宗門秘境灌體", "老祖以精血餵養", "靠山砸下天材地寶硬堆"] as const;
const rivalBoostReason = (state: GameState) =>
RIVAL_BOOST_REASONS[(state.turn + (state.rival?.faceSlaps ?? 0)) % RIVAL_BOOST_REASONS.length] ?? RIVAL_BOOST_REASONS[0];
// 舞台升級退場：舊舞台宿敵跟不上新舞台（宗門→郡城/州府→上界→仙界），
// 主角大境界越過她舞台上限就在下次結算退場換代，新宿敵下集登場。
function rivalStageMaxMajor(archetype: string): number {
if (archetype === "上界聖女") return 4; // 化神為止，煉虛入上界換仙界仙子
if (archetype === "仙界仙子") return 15; // 仙界篇全程（真仙→天道），靠打臉次數換代新仙子
return 2; // 宗門/家族舞台：金丹為止，元嬰起換上界聖女
}
// 混合弧線：接近（初登場）→落後追趕（同舞台速成虛浮）→絕望（舞台升級前
// 最後登場，境界停滯、悔恨望塵莫及）→退場換代（新宿敵接近主角登場）。
function isRivalFinalAppearance(state: GameState): boolean {
const r = state.rival;
if (!r || r.faceSlaps === 0) return false;
const heroMajor = majorOf(state.realmIdx);
const maxMajor = rivalStageMaxMajor(r.archetype);
return heroMajor > maxMajor
|| (heroMajor === maxMajor && state.realmIdx % LAYERS >= 6)
|| r.faceSlaps >= 5;
}
function rivalMoodFor(rival: Rival, gap: number): string {
if (gap >= 18 || rival.faceSlaps >= 6) return "仰望";
if (rival.faceSlaps >= 5) return "悔恨";
if (rival.faceSlaps >= 3) return "不敢置信";
if (rival.faceSlaps >= 1) return "不甘";
return "輕蔑";
}
// 宿敵本集出場的提示詞注入（固定同一人）：羞辱→外援加碼→被打臉→望背影收束
function rivalInstruction(state: GameState, first: boolean, targetTurn: number = state.turn + 1): string {
const r = state.rival;
if (!r) return "";
const memoryLine = r.pastLifeMemory
? "她/他帶模糊前世記憶：見主角莫名眼熟、心悸不安，嘴上更兇掩飾心虛，主角先知先覺看穿她/他每一步。"
: "";
const moodLine = r.faceSlaps === 0 ? "輕蔑羞辱主角"
: r.faceSlaps <= 2 ? "不甘放狠話"
: r.faceSlaps <= 4 ? "不敢置信聲音發抖"
: "悔恨交加";
// 明知主角大境界（突破公開、無看不到境界問題）：宿敵反應改破防池輪換，
// 依打臉次數索引，每次回歸換一種崩法，不再低估境界/情報落後。
const breakdown = rivalBreakdownReaction(r.faceSlaps);
// 宿敵融入大事件：回歸排程撞連戰時不另開一集，改當敵方陣營一員放話助陣被打臉
const arcPlanForRival = arcPlanRaw(state, targetTurn);
if (!first && arcPlanForRival) {
const campFinal = isRivalFinalAppearance(state);
return campFinal
? `宿敵融入敵方陣營（勿換人、不另開戰場）：「${r.name}」${majorRealmName(r.realmIdx)}混在「${arcPlanForRival.arc.title}」敵方陣營中，口頭禪「${r.catchphrase}」，${r.signature}。她/他境界停滯、與主角差距如天塹，陣營眾人見勢不妙撇清關係，她/他悔恨交加被主角氣勢壓得跪伏，望背影黯然退場——此後不再回歸。篇幅一段即可，不搶連戰主線。${memoryLine}`
: `宿敵融入敵方陣營（勿換人、不另開戰場）：${r.archetype}「${r.name}」${majorRealmName(r.realmIdx)}混在「${arcPlanForRival.arc.title}」敵方陣營中，躲在外援「${r.nextAid}」身後放狠話助陣，口頭禪「${r.catchphrase}」，${r.signature}，屢被打臉仍不死心。她/他明知主角境界、靠陣營撐場；交鋒波及之下她/他與外援一起被當眾打臉，${breakdown}，望主角背影咬牙。篇幅一段即可，不搶連戰主線、勿寫成獨立宿敵集。${memoryLine}`;
}
if (first) return `宿敵登場（勿換人）：${r.archetype}「${r.name}」${r.relation}，${majorRealmName(r.realmIdx)}，口頭禪「${r.catchphrase}」，${r.signature}。她/他${moodLine}，主角覺醒當場打臉，她/他狼狽退場「你給我等著」，望主角背影咬牙。${memoryLine}`;
if (r.faceSlaps === 0) return `新宿敵登場（勿換人）：${r.archetype}「${r.name}」${r.relation}，${majorRealmName(r.realmIdx)}，口頭禪「${r.catchphrase}」，${r.signature}。初登場明知主角境界、自恃身份底蘊輕蔑羞辱主角；交鋒被一招鎮壓打臉，${breakdown}，她/他狼狽退場「你給我等著」，望主角背影咬牙。${memoryLine}`;
if (isRivalFinalAppearance(state)) return `宿敵最後登場（勿換人）：「${r.name}」${majorRealmName(r.realmIdx)}，口頭禪「${r.catchphrase}」，${r.signature}。她/他境界停滯在${majorRealmName(r.realmIdx)}再無寸進${r.boostReason ? `（靠「${r.boostReason}」速成的根基已崩壞）` : ""}，與主角差距如天塹，心知肚明不再嘴硬逞強。外援「${r.nextAid}」見勢不妙撇清關係，她/他悔恨交加、狠話說一半吞回去，不敢再叫囂，被主角氣勢壓得跪伏，望著主角背影黯然退場——此後不再回歸。寫出從不甘到絕望望塵莫及的心態崩塌。`;
// 叫囂合理化：本人永遠慢主角約一個大境界，自知不敵不敢親自出手，
// 敢放狠話全靠身後外援靠山（修為約與主角同境）撐場。
const aidRealm = majorRealmName(Math.max(r.realmIdx, state.realmIdx - 3));
const identityLine = targetTurn > 3 && identityLagActive(state, targetTurn)
? `她/他還沒聽說主角升格，開場誤稱舊身份「${state.identityPrevTitle}」，交鋒後改口現身份「${state.identityTitle}」。`
: targetTurn > 3
? `她/他認主角現身份「${state.identityTitle}」，禁止再拿開局出身羞辱，嘲諷改用${mockeryMaterial(state, targetTurn)}。`
: "";
const boostText = r.boostReason
? `她/他靠「${r.boostReason}」速成至${majorRealmName(r.realmIdx)}，根基虛浮、戰力打折，主角一眼看穿，台詞點破這點。`
: "";
return `宿敵回歸（勿換人）：「${r.name}」${majorRealmName(r.realmIdx)}，永遠慢主角約一個大境界、屢被打臉仍不死心，口頭禪「${r.catchphrase}」，${r.signature}。${identityLine}${boostText}她/他明知主角已是${majorRealmName(state.realmIdx)}、自知不敵不敢親自出手，只躲在外援「${r.nextAid}」（約${aidRealm}修為，是她/他敢叫囂的底氣）身後放狠話，${moodLine}；外援囂張出手被一招鎮壓，她/他再被打臉，${breakdown}，結尾一句望著主角背影望塵莫及。寫出她/他心態變化。${memoryLine}`;
}
// ---------- 開局序章（背景故事預設文本） ----------
// 每種出身 5 篇內建文本隨機抽，只帶入主角名，宿敵用身分稱謂。序章是系統未覺醒的
// 低谷段：beginGame 立刻回傳顯示（<2 秒），第一章同時在背景生成，等待變閱讀。
const PROLOGUES: Record<string, string[]> = {
"雜靈根外門弟子": [
"青雲宗外門的雜役院，天還沒亮，{name}就提著水桶往山下走。五行雜靈根，修煉三年還在煉氣一層打轉，管事把最髒最累的活全推給他，連月例靈石都剋扣一半。\n「掃地的也配修仙？」{rival}抱著劍從石階上走下來，銀鈴鐺晃得清脆，「師兄說了，你這輩子就是個掃地的命。」周圍弟子哄笑出聲，{name}攥緊水桶提手，指節發白，卻一句話也說不出來。\n夜裡他躺在柴房的草堆上，望著漏風的屋頂。丹田裡那團雜亂的靈氣今晚格外躁動，像有什麼東西，正從沉睡中緩緩睜開眼睛。",
"入門測靈根那天，測靈石亮起五種雜色，全場先是一靜，隨即爆發出鬨笑。長老搖搖頭：「雜靈根，留外門掃地吧。」{name}站在大殿中央，臉燒得通紅，袖子裡的手抖個不停。\n三年過去，同批入門的人早已築基，{rival}更是被師尊收為親傳，每次路過雜役院都要停下來：「喲，還沒放棄呢？廢物就該有廢物的自知之明。」\n{name}把掃帚靠在牆邊，望向雲霧繚繞的主峰。他不知道的是，今夜子時，一道不屬於這個世界的聲音，將在他腦海中響起。",
"外門大比的名單貼出來了，{name}的名字被劃掉，旁邊批了四個字：不堪造就。他站在公告欄前看了很久，雨水順著髮梢往下滴。\n「看什麼看？」{rival}撐著傘走過，傘面故意往他這邊一歪，雨水澆了他滿身，「大比是給天才準備的，你這種雜靈根，連觀戰都不配。」\n{name}抹了把臉上的雨水，一步步走回柴房。胸口有什麼東西燒得發燙——不是怒火，是一種從未有過的、奇異的預感：他的命運，今晚就要拐彎了。",
"藏經閣的守閣長老把{name}攔在門外：「外門雜役，不得入內。」他懷裡抱著攢了半年的靈石，本想換一本最基礎的功法，結果連門檻都沒摸到。\n轉身時正撞上{rival}，她晃著腕上銀鈴鐺，笑得眉眼彎彎：「省省吧，你那點靈石，買糖吃都嫌少。」幾個內門弟子跟著笑，笑聲在石階上滾了很遠。\n{name}低頭走下山門。夕陽把影子拉得老長，他忽然聽見耳邊有極輕的一聲「叮」，像銅鈴，又像天外來音。他猛地回頭——身後空無一人。",
"宗門發放丹藥，輪到{name}時，管事把藥瓶往桌上一推：「你的那份，拿去餵靈獸了。反正你吃了也浪費。」隊伍裡有人竊笑，有人別過臉去。\n{rival}在旁邊嗑著瓜子，慢悠悠道：「師兄師姐都寵我，你算哪根蔥？認命吧，雜靈根這輩子就這樣了。」\n{name}攥著空藥瓶回到柴房，把門閂上。他盤膝坐下，照著殘缺的心法運轉靈氣——就在這時，丹田深處，一道金光驟然亮起，照亮了他十六年來最黑暗的夜。",
],
"退婚贅婿": [
"入贅沈家三年，{name}睡的是柴房，吃的是剩飯，連下人都敢對他呼來喝去。岳母當著滿堂賓客把休書甩在他臉上：「我女兒是天之驕女，你一個廢物贅婿，早就該滾了！」\n{rival}站在屏風後，居高臨下甩袖轉身，聲音冷得像冰：「你也配？癩蛤蟆想吃天鵝肉。」滿堂哄笑，{name}撿起地上的休書，一個字一個字看完，忽然笑了。\n他走出沈家大門時，天邊正滾過一道悶雷。誰也沒注意到，他眼底有什麼東西，正在甦醒。",
"三年前，{name}以贅婿身份進門，拜堂時連紅蓋頭都沒資格掀。三年裡他洗衣做飯、端茶送水，換來的只有白眼和嘲諷，修為更是被沈家的藥膳一點點拖垮。\n今日沈家攀上了郡城世家，{rival}親自把退婚書拍在他面前，下巴抬得比天高：「廢物就該有廢物的自知之明，簽了它，滾出沈家。」\n{name}提筆，簽得乾脆利落。走出大門的那一刻，他耳邊響起一聲清脆的「叮」，腳步一頓，心跳漏了一拍——有什麼東西，正要醒來。",
"沈家祠堂，族老們坐了一排，{name}跪在青石板上，膝蓋早已麻木。「贅婿無後，又是個不能修煉的廢物，留著何用？」岳父把茶盞重重一放。\n{rival}在一旁把玩著玉佩，連正眼都不給他：「當初若不是爺爺糊塗，你連沈家的門都進不了。如今我已是宗門弟子，你我雲泥之別。」\n{name}緩緩站起身，拍了拍膝蓋上的灰。三年屈辱，今日結清。他轉身離去的背影挺得筆直——而腦海中，那道等待已久的聲音，終於響起。",
"雨夜，{name}被趕出沈家，懷裡只有一身換洗衣物。門房把傘收回去，啐了一口：「姑爺？呸，喪家之犬。」\n二樓窗邊，{rival}憑欄而立，望著雨幕裡那個狼狽的身影，輕笑出聲：「你也配站在我身邊？下輩子投個好胎吧。」窗戶「砰」地關上，燈火熄滅。\n{name}站在雨裡，忽然不覺得冷了。胸口有什麼東西燙得驚人，一道金色的光幕，正要在他眼前展開。",
"退婚那日，沈家大擺宴席，慶祝女兒恢復自由身，還請了郡城的貴公子來相看。{name}被安排在最末席，連筷子都沒給他備。\n{rival}挽著貴公子的手臂走過，裙裾掃過他的鞋面，頭也不回：「廢物就該有廢物的自知之明，別擋路。」貴公子瞥了他一眼，像看一隻螻蟻。\n{name}站起身，理了理衣袍，在滿堂目光中一步步走向大門。沒有人知道，今夜過後，這個被所有人踩在腳下的贅婿，將讓整個郡城都記住他的名字。",
],
"種田凡人得神葫蘆": [
"{name}是村裡最不起眼的農夫，爹娘走得早，三畝薄田，交完租子連粥都喝不飽。村霸趙老爺的狗腿子又來催租，一腳踹翻了他的米缸：「交不出租，就拿田抵債！」\n那天他在後山砍柴，草叢裡躺著一隻灰撲撲的葫蘆，撿起來時，葫蘆裡竟傳出一個奶聲奶氣的聲音：「小子，把本座供起來，保你種啥長啥！」\n{name}嚇得差點把葫蘆扔了。夜裡他把葫蘆放在灶台上，倒了半碗清水進去——第二天清晨，碗裡的水泛著淡淡的金光，院子裡的菜苗，一夜之間竄高了三寸。",
"旱災第三年，村裡的井都見了底，{name}的地裂得像龜背。他蹲在田埂上，望著枯死的莊稼，第一次覺得活不下去了。\n後山溪邊，他撿到一隻奇怪的葫蘆，藤蔓纏著，葫蘆嘴裡冒著絲絲白氣。剛碰到它，腦海裡就炸開一個聲音：「凡人！本座乃上古神葫，沉睡千年，今日與你有緣！」\n{name}半信半疑地把葫蘆帶回家，埋在菜園角落。半個月後，滿園靈蔬翠得發亮，連村霸家的管事都跑來打聽：「你家菜，賣不賣？」",
"種了十六年地，{name}連村口的石橋都沒走出去過。鎮上來收糧的管事壓價壓得狠，一斗米只給三文錢，還嫌他的米成色差。\n那日他在老槐樹下乘涼，樹洞裡掉出一隻小葫蘆，砸在他頭上。葫蘆滾到腳邊，忽然自己立了起來，葫蘆嘴一張一合：「疼死本座了！小子，你賠本座一頓靈氣！」\n{name}瞪大眼睛，左右看看沒人，壓低聲音：「我、我就是個種地的……」葫蘆哼了一聲：「種地的怎麼了？本座種過蟠桃，養過仙草，跟著本座，你這三畝地，能種出一個仙界來！」",
"村裡分水，{name}家排在最後，輪到他時水渠早幹了。村霸的兒子扛著鋤頭笑他：「沒爹沒娘的野種，也配跟我們搶水？」\n{name}沒吭聲，轉身去了後山。山澗邊，一隻葫蘆卡在石縫裡，通體碧綠，泛著玉光。他伸手去夠，指尖剛碰到葫蘆，一股清涼的氣息順著手臂竄進丹田，渾身的疲憊一掃而空。\n「喲，資質不錯嘛。」葫蘆裡傳出老氣橫秋的聲音，「小子，想不想讓欺負你的人，跪著求你賣菜？」",
"{name}的田在村尾，挨著亂葬崗，沒人願意跟他換。他每天天不亮就下地，曬得黢黑，村裡姑娘見了他都繞道走。\n這天鋤地，鋤頭「當」地磕到硬物，挖出來一看，是隻埋了不知多少年的葫蘆，藤紋如龍，沉甸甸的。他擦掉泥土，葫蘆忽然一熱，耳邊響起蒼老的聲音：「千年了……終於有人把本座挖出來了。」\n{name}一屁股坐在田埂上，心跳得像擂鼓。他有種預感：從今天起，他這三畝薄田，要翻天了。",
],
"宗門團寵小師弟": [
"{name}是青雲宗最小的弟子，也是全宗門的團寵。大師姐把靈果塞進他懷裡，二師兄替他擋下長老的責罰，連最嚴厲的師尊，看見他都忍不住放軟聲音。\n可團寵也有團寵的煩惱——{rival}叉腰站在練功場中央，銀鈴鐺晃得叮噹響：「哼，廢物就是廢物，仗著師兄師姐疼你，修為還不是墊底？」\n{name}抱著靈果眨眨眼，不生氣，反而笑得眉眼彎彎。只是夜裡打坐時他總想：要是有一天，他能反過來保護師兄師姐，該多好。今晚，丹田裡有什麼東西，輕輕動了一下。",
"入門三年，{name}的修為在同輩裡墊底，偏偏運氣好得離譜：摔一跤撿到靈石，走錯路撞見靈泉，連睡覺都有靈鳥往他窗台送果子。\n{rival}最看不慣他這副模樣，躲在師兄身後探頭叫囂：「你敢惹我試試！師兄師姐都寵我——不對，都寵你，你算哪根蔥！」\n{name}撓撓頭，把剛撿到的靈石分她一半。她愣住，跺腳跑開。夜裡，{name}望著月亮發呆，耳邊忽然響起一聲「叮」，像是有什麼，終於找到了他。",
"宗門小比，{name}抽到了最弱的對手，還是輸了。台下師姐們心疼得直跺腳，長老們睜一隻眼閉一隻眼，唯獨{rival}笑得最大聲：「哼，廢物就是廢物，團寵又怎樣，上了擂台還不是丟人！」\n{name}揉著被打疼的肩膀，認真道：「下次，我會贏的。」{rival}愣了一下，哼了一聲扭過頭。\n回房的路上，{name}攥緊拳頭。就在這時，腦海中一道金光閃過，他猛地停下腳步，眼睛亮得驚人——有什麼東西，正在甦醒。",
"師尊閉關前，把護身玉佩掛在{name}脖子上：「你這孩子，福緣深厚，就是修為跟不上，為師不放心。」大師姐在旁邊點頭：「小師弟，你就安心當團寵，天塌下來師姐頂著。」\n{rival}在門外聽得直撇嘴，等人走了才探頭進來：「仗著大家寵你，了不起啊？有本事自己變強給我看！」\n{name}摸著玉佩，認真點頭：「好。」{rival}被噎住，跺腳跑了。當夜，玉佩忽然發燙，耳邊像有人輕笑了一聲。他屏住呼吸——有什麼東西，正要開口。",
"青雲宗上下都知道，惹誰都別惹{name}——不是因為他強，是因為他身後站著半個宗門。上次外宗弟子推了他一把，大師姐提著劍追了人家三座山。\n{rival}偏不信邪，叉腰堵在山門口：「師兄師姐都寵我，你算哪根蔥？今天我就欺負你，看誰敢管！」話音未落，身後傳來整齊的咳嗽聲——師兄師姐們不知何時站了一排。\n{rival}臉一白，躲到柱子後面探頭。{name}笑著擺手：「沒事沒事。」只是他心裡清楚，總靠別人護著，不是長久之計。今夜，他丹田裡那團溫吞的靈氣，第一次自己轉了起來。",
],
"聚寶盆小販": [
"坊市東頭，{name}的攤子最小，賣的是自家曬的藥草和撿來的破爛法器。隔壁攤主嗑著瓜子笑他：「就你這破攤子，一天賺的靈石還不夠交攤位費。」\n他懷裡揣著個缺口的破盆，是爹臨終前留下的，說是祖傳的寶貝。{name}一直當它是要飯的家什，直到那天，他把一塊靈石放進盆裡，轉頭招呼客人，再回頭——盆裡，變成了兩塊。\n{name}的心臟狂跳起來，他左右看看，飛快把盆塞回懷裡。坊市的喧鬧聲裡，他聽見自己血液奔流的聲音：要發財了。",
"聚寶盆小販{name}在坊市混了五年，練就一雙毒眼：什麼是真貨，什麼是贗品，他掃一眼就知道。可眼力再好，沒有本錢，也只能看著寶貝從眼前溜走。\n那日一個落魄散修拿個破盆來抵債，盆底刻著看不懂的古紋。{name}鬼使神差地收了，夜裡把盆洗乾淨，隨手丟了枚銅錢進去。\n第二天清晨，盆裡躺著兩枚銅錢，一模一樣，連缺口都複製得嚴絲合縫。{name}蹲在地上，盯著那個盆，呼吸都忘了——這哪是破盆，這是聚寶盆啊！",
"攤位費又漲了，坊市管事把{name}的攤子挪到最角落，挨著茅廁，臭氣熏天。「交不起就滾，坊市不養閒人。」管事把賬本甩得啪啪響。\n{name}沒爭辯，默默收拾攤子。收拾到那個祖傳破盆時，他忽然想起爹的話：「這盆，聚財的，別讓人看見。」他半信半疑，夜裡把一天賺的十塊靈石全放進盆裡，蓋上布，整夜沒睡好。\n天亮掀開布——盆裡靈石堆得冒尖，少說也有二十塊。{name}捂住嘴，笑聲從指縫裡漏出來，笑得眼淚都出來了。",
"坊市拍賣會，{name}只能站在最外圍看熱鬧。台上寶光閃爍，世家子弟一擲千金，他摸摸懷裡僅有的五十塊靈石，嘆了口氣。\n懷裡的破盆忽然一熱。他低頭，盆裡不知何時多了塊靈石——他明明記得，早上放進去的只有一塊，現在是兩塊。他試著又放一塊進去，盯著它看，盆底古紋微微亮起，靈石，真的在慢慢「長」出第二塊。\n{name}抬起頭，望向拍賣台上那件壓軸寶物，眼睛亮得嚇人。從今天起，坊市的規矩，要改一改了。",
"{name}擺攤賣的都是別人不要的邊角料，丹藥渣、斷劍、裂了的玉佩，一天到晚被人挑挑揀揀，還要賠笑臉。\n這天收攤，一個老乞丐在他攤前坐下，指著那個缺口破盆：「小子，這盆賣嗎？」{name}搖頭：「祖傳的，不賣。」老乞丐咧嘴一笑，露出一口黃牙：「不賣就對了。記住，盆裡放什麼，就長什麼，別貪心，細水長流。」\n說完老乞丐就不見了。{name}抱著盆站在暮色裡，半晌，把一塊靈石輕輕放了進去。盆底，古紋如水波般亮了起來。",
],
"重生歸來的廢柴少主": [
"前世，{name}死在一個雨夜。家族被奪，修為被廢，{rival}踩著他的手，慢條斯理整理著錦袍：「真少爺？笑死人了。這家的一切，本來就是我的。」\n再睜眼，他回到了十六歲。窗外蟬鳴，桌上擺著母親留下的玉佩，一切都還來得及。他攥緊玉佩，指節發白，前世的屈辱與不甘在胸口翻湧。\n「這一世，」他對著銅鏡裡年輕的自己，一字一頓，「欠我的，我要連本帶利，全部拿回來。」話音未落，腦海中「叮」的一聲——有什麼東西，跟著他一起回來了。",
"毒酒入喉的那一刻，{name}才知道自己輸得有多徹底。{rival}搖著摺扇站在床邊，斜眼看人：「你算什麼東西，也配跟我爭家主之位？安心去吧，族譜上不會有你的名字。」\n黑暗吞沒意識前，他死死盯著那張臉，把恨意刻進骨髓。\n再醒來，是十六歲的清晨，陽光灑在臉上，丫鬟在門外喚他用早膳。{name}坐起身，摸了摸完好無損的丹田，忽然低低笑出聲來。老天給了他第二次機會——這一次，他要讓所有人，跪著看他登頂。",
"前世的{name}，是全城笑話：廢柴少主，靈根堵塞，連下人都敢當面議論。那個冒牌貨卻享盡資源，天賦出眾，被族老們捧在手心。\n直到死前他才知道，自己的靈根是被下了毒，而下毒的人，正是他最信任的「弟弟」。\n重生回到十六歲那年，{name}站在演武場邊，看著{rival}被眾人簇擁，摩挲著家傳玉佩，一副主人姿態。他垂下眼，掩去眸中寒光：急什麼，好戲，才剛開場。",
"「少主，族會要開始了。」下人的聲音把{name}拉回現實。他看著鏡中十六歲的臉，恍如隔世——前世這個時候，他會在族會上被{rival}當眾羞辱，奪走繼承人資格，從此一蹶不振。\n這一世，他提前知道了所有事：誰是叛徒，哪裡有機緣，哪一天家族會遭難。\n{name}理了理衣袍，推門而出，步伐沉穩得不像少年。路過花園時，{rival}迎面走來，摺扇一搖：「喲，廢物哥哥，族會你也配去？」{name}微微一笑，擦肩而過——今晚，就讓你先嘗嘗，什麼叫打臉。",
"重生第三天，{name}把自己關在房裡，寫下前世記得的所有機緣：後山靈泉、拍賣行的蒙塵古劍、三年後開啟的秘境……每一條，都是他翻盤的本錢。\n門外傳來{rival}的聲音，帶著慣常的輕蔑：「這家的一切本來就是我的，你一個廢柴，趁早認清現實。」\n{name}把紙條燒成灰燼，望著跳動的火苗。前世他輸在太善良、太遲鈍。這一世，他要步步為營，扮豬吃虎——等所有人反應過來時，他已經站在了他們仰望不及的高度。",
],
"被逐出師門的煉丹學徒": [
"丹爐炸了的那天，火光沖天，半個丹房都塌了。師父指著{name}的鼻子罵：「廢物！三年了連一爐聚氣丹都煉不好，滾出師門，永遠別說是我徒弟！」\n{name}跪在廢墟里，手裡還攥著半張燒焦的丹方。他想說丹爐是被人動了手腳，可{rival}站在師父身後，叉腰跺腳：「哼，廢物就是廢物，炸了丹爐還想狡辯！」\n他被掃地出門，行囊只有一個包袱。走下山門時，他回頭望了一眼——總有一天，他要煉出讓全宗門跪著求的丹藥，堂堂正正走回來。",
"被逐出師門的第三個月，{name}在山腳村莊支了個小攤，賣自製的跌打藥膏。村民們起初不信，直到他治好了村長的老寒腿，攤子前才排起長隊。\n這天，{rival}帶著幾個同門路過，晃著銀鈴鐺停在攤前：「喲，這不是被逐出師門的廢物嗎？賣起假藥來了？師兄師姐都寵我，你算哪根蔥。」\n{name}低頭碾藥，不急不躁。夜裡，他取出那半張丹方，在油燈下細看——丹方上的字跡，今晚看起來格外清晰，像有什麼力量，在幫他補全缺失的部分。",
"師父的丹房裡，{name}掃了三年地，燒了三年火，連丹爐都沒資格碰。師兄們煉丹時，他只能在門外聞藥香，把每一味藥材的配比默默記在心裡。\n炸爐那天，他明明按師兄給的方子下的料。事後他才想明白：那方子，根本就是錯的。{rival}躲在師兄身後探頭叫囂：「你敢惹我試試！廢物就是廢物！」\n{name}背著包袱走下山，懷裡揣著自己默寫的丹方。他不知道的是，腦海中一道聲音正在甦醒，像是隔著千山萬水，正要說出第一句話。",
"流落村莊的日子，{name}住在破廟裡，白天採藥，夜裡對著月亮背丹方。村霸家的少爺來買藥，嫌他價高，一腳踢翻藥攤：「被逐出師門的野郎中，也敢要這個價？」\n藥材撒了一地，{name}蹲下身一根根撿，手指被碎瓷片劃破，血滴在那半張丹方上。\n奇異的事情發生了——丹方上的字跡像活過來一樣，缺失的部分一點點浮現，完整的丹方在他眼前展開。{name}屏住呼吸，心跳如鼓：這哪是丹方，這是他的翻身之路。",
"逐出師門時，師父當著全宗門的面，把{name}的名字從弟子名冊上劃掉。「從今往後，你與本門再無瓜葛。」{rival}在旁邊笑得眉眼彎彎，銀鈴鐺晃個不停。\n{name}磕了三個頭，起身離去，沒有一句辯解。只有他自己知道，炸爐前夜，他親眼看見有人往丹爐裡加了不該加的東西。\n山道漫長，他走了一天一夜，在溪邊洗臉時，望著水中的倒影，忽然聽見耳邊「叮」的一聲。倒影裡，他的眼睛亮得驚人——屬於他的時代，要開始了。",
],
"山村獵戶之子": [
"{name}從小跟著父親在山裡打獵，十二歲就能徒手搏狼，筋骨強健得不像話。可山村太小，小到鎮上來收皮貨的管事，都敢把價格壓到三成，還嫌他的皮子有腥味。\n「山裡野小子，也配跟我討價還價？」管事把銅錢往地上一撒，「撿吧，撿完滾。」\n{name}蹲下身，一枚一枚撿起銅錢，攥得掌心發疼。回村的路上，他望著連綿的群山，第一次想：山外面的世界，到底是什麼樣的？夜裡，他夢見一條金龍盤在屋頂，睜開了眼睛。",
"父親被野豬拱傷了腿，家裡斷了生計。{name}背著弓進了深山，三天沒出來，村裡人都以為他餵了狼。\n第四天清晨，他拖著一頭三百斤的野豬王走出山林，渾身是血，眼神卻亮得嚇人。村霸家的兒子堵在村口：「野小子，這豬我買了，十文錢。」\n{name}把野豬往地上一放，淡淡道：「不賣。」圍觀的人倒吸一口涼氣。沒人知道，他在深山裡誤食了一枚異果，丹田裡正有一股熱流，緩緩甦醒。",
"山村獵戶之子{name}，沒見過世面，連鎮上的酒樓都不敢進。村裡人說他天生神力，是打獵的好手，這輩子也就這樣了。\n那日他在懸崖邊追一隻白鹿，白鹿躍下懸崖，他跟著跳下去，落在藤蔓上，發現了一個隱蔽的山洞。洞裡石壁上刻滿古字，中央一具骸骨，懷裡抱著一塊玉簡。\n{name}鬼使神差地拿起玉簡，玉簡化作流光鑽進眉心。無數文字在腦海中炸開，他抱著頭蹲在地上，半晌，緩緩抬起頭——原來山外面，有一個叫修仙界的地方。",
"收皮貨的管事又來了，這次帶了打手，揚言要低價包下全村的皮貨。{name}的父親拄著拐杖上前理論，被一把推倒在地。\n{name}扶起父親，站在管事面前，一字一頓：「皮子，按市價。少一文，你們一張都帶不走。」管事冷笑，打手圍了上來。\n那一架，{name}一個人打趴了五個，拳拳到肉，圍觀的村民看得目瞪口呆。管事連滾帶爬地跑了。{name}站在村口，望著自己的拳頭——他感覺得到，體內有什麼東西，正在覺醒。",
"獵戶家的孩子，命都硬。{name}十五歲那年，獨自獵殺了傷人的黑熊，熊皮鋪在村口曬了三天，全村都來看。\n鎮上武師聞訊而來，看了看他的筋骨，搖頭：「好苗子，可惜沒靈根，修不了仙，頂多當個護院。」村裡人跟著嘆氣，{name}卻把這話記在了心裡。\n夜裡他躺在屋頂上看星星，攥緊拳頭：沒靈根怎麼了？總有一天，他要走出這座山，讓那些瞧不起他的人，仰著頭看他。話音未落，天邊一道流星劃過，正落在他家後院。",
],
"村莊少年": [
"{name}是村裡最普通的少年，爹娘是佃戶，租著村霸趙老爺的地，一年到頭吃不飽。趙老爺的兒子{rival}騎著高頭大馬從田埂上過，馬蹄濺了他一身泥，還笑他：「真少爺？笑死人了，你算什麼東西。」\n村裡人都說，{rival}是趙老爺從外面抱回來的「貴人」，享盡資源；{name}卻連私塾都上不起，只能在窗外偷聽。\n那天夜裡，{name}坐在門檻上望月亮，忽然聽見腦海中「叮」的一聲，像是有人隔著千山萬水，正要喊出他的名字。",
"村霸地主家又來收租了，糧食被一袋袋扛走，{name}的娘抱著最後半袋米哭求，管事一腳踹開：「交不起租，就拿你兒子抵債，去礦上幹活！」\n{name}擋在娘身前，瘦小的身板抖個不停，卻一步不退。{rival}搖著摺扇站在旁邊，慢條斯理整理著錦袍：「這村的一切本來就是我家的，你們這些佃戶，活著都是恩賜。」\n{name}死死盯著他，把這張臉刻進心裡。就在這時，胸口一熱，一道金光，正要在他眼前展開。",
"村裡測靈根，鎮上來了仙師，全村孩子排隊摸測靈石。輪到{rival}，石頭亮起青光，仙師連連點頭：「不錯，可入外門。」輪到{name}，石頭毫無反應，仙師擺擺手：「凡人一個，下一個。」\n{rival}摩挲著家傳玉佩，斜眼看人：「你算什麼東西，也配跟我一起測靈根？」圍觀的人鬨笑，{name}低著頭走出人群，耳朵燒得通紅。\n回家的路上，他走得很慢。夕陽把影子拉長，他忽然聽見耳邊有極輕的笑聲，像是有人在雲端俯瞰他。他猛地回頭，身後空無一人，只有晚風。",
"{name}在村裡被欺負慣了：挑水被推搡，砍柴被搶走，連去河邊摸魚，{rival}都要帶人把他趕走。「這河是我家的，你摸的魚，也得交稅！」\n那天他被推進河裡，嗆了好幾口水，爬上岸時渾身濕透，圍觀的人笑得前仰後合。{name}抹了把臉，望著{rival}遠去的背影，一言不發。\n夜裡他發起高燒，迷迷糊糊間，腦海中響起一聲「叮」。燒退之後，耳邊多了一個若有似無的聲音，像是有人隔著霧在喊他的名字。他攥緊拳頭望向窗外——天，快亮了。",
"佃戶家的孩子，命比紙薄。{name}十四歲就下地幹活，曬得黢黑，村裡姑娘見他都繞道。唯獨村口老槐樹下的瞎眼老頭，總愛拉著他說話：「小子，你骨相不凡，是要做大事的人。」\n{rival}路過聽見，笑得摺扇都掉了：「就他？真少爺？笑死人了。瞎子，你是真瞎。」\n{name}扶著老頭回家，老頭在他掌心塞了塊冰涼的玉佩：「今晚子時，握著它打坐。」子時，玉佩在他掌心發燙，耳邊「叮」的一聲，世界在這一刻靜止了。",
],
"魔修遺孤": [
"{name}的父親是魔道大能，母親是正派聖女，兩人相愛相殺，最後雙雙隕落，只留下他一個遺孤，在正派的追殺令上掛了十六年。\n他躲在山村裡當藥童，隱姓埋名，直到那天，一隊正派弟子踹開藥鋪的門，為首的正是{rival}，叉腰跺腳：「哼，魔修孽種就是孽種，今天就替天行道！」\n{name}退到牆角，袖中的手攥緊了父親留下的血玉。玉佩燙得驚人，耳邊響起父親生前的聲音，又像是什麼更古老的東西，正在甦醒。",
"魔修遺孤{name}，從小就知道自己和別人不一樣：他能看見別人身上的「煞氣」，越是惡人，煞氣越濃，聞起來……還有點香。\n養父臨終前告訴他真相：「你爹是血魔宗少主，你娘為他叛出師門。正派容不下你，魔道也未必。孩子，活下去。」\n養父下葬那天，{rival}帶著同門找上門，銀鈴鐺晃得清脆：「師兄師姐都寵我，你算哪根蔥？魔修孽種，束手就擒吧！」{name}站在墳前，緩緩抬起頭，眼底泛起一絲血色。",
"追殺令上的賞金漲到了十萬靈石，{name}的畫像貼遍了郡城。他喬裝成乞丐，躲在破廟裡，啃著發霉的饅頭，聽廟外的人議論：「魔修遺孤，抓到就是大功一件！」\n夜裡，{rival}帶人搜到破廟，劍尖挑開草堆：「哼，廢物就是廢物，躲在這裡裝乞丐？」{name}抱著頭蜷在角落，心跳如鼓。\n就在劍尖要落下的瞬間，懷裡的血玉「咔」地裂開，一道血光沖天而起，耳邊「叮」的一聲——有什麼古老的東西，睜開了眼睛。",
"{name}的父親臨死前，把一身魔功封進血玉，留給未出世的孩子。母親抱著他逃了三年，最後倒在雪地裡，把他藏進獵戶的柴堆。\n十六年後，他長成了沉默寡言的少年，在山村裡打獵為生。直到{rival}帶著正派弟子進村，挨家挨戶搜查，銀鈴鐺的聲音越來越近。\n{name}握緊獵弓，退到後山懸崖邊。退無可退時，血玉在他胸口劇烈跳動，像一顆第二心臟。父親的聲音在耳邊響起：「孩子，別躲了。該讓他們知道，魔修的兒子，不是好欺負的。」",
"正派的追殺從未停止，{name}換了七個名字，搬了九次家。他學會了易容，學會了隱忍，唯獨學不會忘記母親倒在雪地裡的樣子。\n這一次，{rival}堵住了他，躲在師兄身後探頭叫囂：「你敢惹我試試！魔修孽種，今天就是你的死期！」師兄的劍已經出鞘，寒光逼人。\n{name}緩緩摘下易容面具，露出一張和畫像一模一樣的臉。他笑了，笑得所有人心裡發毛：「追了我十六年，累了吧？」話音未落，血玉炸開，滔天魔氣沖天而起——就在這一刻，耳邊「叮」的一聲。",
],
// 輪迴專屬出身序章：每種 3 篇，靈魂帶前世記憶轉世、名字未改，結尾停在系統覺醒前一刻
"轉世仙尊": [
"前世的{name}，是登臨絕巔的仙尊，諸天萬界俯首，天道都要退讓三分。圍殺他的那一夜，九位大能聯手布下絕陣，他燃盡仙魂撕開輪迴，留下一句「等我回來」便墜入凡塵。\n轉世十六年，他成了村裡人人可欺的廢柴少年，靈根沉睡，修為墊底。今日{rival}當眾把退婚書甩在他面前，下巴抬得比天高：「你也配？癩蛤蟆想吃天鵝肉。」圍觀的人哄笑出聲，沒人注意到{name}眼底一閃而過的滄桑——封印了十六年的仙尊記憶，正在甦醒。\n他撿起退婚書，慢慢疊好，嘴角勾起一抹讓人心悸的笑。九位大能他都殺過，一紙退婚書算什麼。就在這時，腦海中「叮」的一聲，有什麼東西，跟著他的仙魂一起轉世而來。",
"仙尊隕落那年，天降血雨，諸天同悲。{name}的殘魂在輪迴河裡漂了不知多久，再睜眼，已是十六歲的農家少年，記憶被封，靈根未醒，連村霸的兒子都敢踹他的米缸。\n自幼定親的{rival}今日帶著郡城貴公子登門退婚，居高臨下甩袖轉身：「廢物就該有廢物的自知之明，簽了它，滾出我的視線。」貴公子瞥了他一眼，像看一隻螻蟻。\n{name}提筆簽字，手穩得不像少年。筆尖落下的瞬間，腦海深處轟然炸開——仙宮、絕陣、九位大能的臉，一幕幕湧回來。他抬起頭，目光平靜得可怕：這一世，他要從退婚書開始，一筆一筆，把天都掀了。而耳邊那聲「叮」，來得正是時候。",
"測靈根那天，測靈石毫無反應，仙師擺擺手：「凡人一個，下一個。」{rival}摩挲著玉佩斜眼看人，笑得花枝亂顫：「真少爺？笑死人了，你算什麼東西，也配跟我定親？」\n沒人知道，{name}丹田裡沉睡的不是廢靈根，是一縷仙尊本源——太強了，強到凡胎十六年都喚不醒它。夜裡他躺在柴房草堆上，夢見自己站在諸天之巔，俯瞰萬界沉浮，醒來時枕邊全是冷汗，心口卻燙得驚人。\n他坐起身，望著漏風的屋頂，忽然低低笑出聲。前世他輸在太孤傲，這一世他有的是耐心。話音未落，腦海中金光驟亮，一道不屬於這個世界的聲音，正要開口。",
],
"天道棄子": [
"{name}出生那夜，天降異象，命盤當場碎裂。算命的瞎子摸著碎片渾身發抖：「天道棄子……這孩子被天道標記了，活不過弱冠，誰沾誰倒霉。」從此他成了村裡人人躲著走的災星，連親爹娘都把他送去宗門當雜役，眼不見為淨。\n宗門裡，{rival}晃著腕上銀鈴鐺，叉腰堵在雜役院門口：「哼，廢物就是廢物，天道都不要你，你還修什麼仙？」同門哄笑，他攥緊掃帚，一句話也說不出來。\n夜裡他躺在柴房，望著屋頂的破洞數星星。天道不要他，他偏要修給天道看。就在這時，丹田深處有什麼逆著經脈緩緩轉動起來，耳邊「叮」的一聲——被天道拋棄的人，命運自己找上門了。",
"被逐出宗門那天，長老把{name}的名字從弟子名冊上劃掉，批了四個字：天道棄子。{rival}躲在師兄身後探頭叫囂：「師兄師姐都寵我，你算哪根蔥？滾下山去，別把霉運帶給宗門！」\n他背著包袱走下山，流落村莊支了個小攤賣跌打藥膏，村民起初躲著他，直到他治好了村長的老寒腿，攤子前才排起長隊。可夜裡他總夢見一片灰濛濛的天，一隻巨眼冷冷盯著他，像在等他死。\n這天夜裡，巨眼又來了。{name}在夢裡抬起頭，對著那隻眼睛一字一頓：「你棄我，我便逆你。」話音未落，夢境崩碎，腦海中「叮」的一聲，金光照亮了他十六年來最黑暗的夜。",
"測命大典上，九丈命盤映出{name}的命格——一片漆黑，唯有一道裂痕貫穿中央。主持長老臉色大變，連退三步：「天道棄子，命格有缺，修煉必遭天譴！」滿殿弟子譁然，{rival}笑得銀鈴鐺亂響：「哼，廢物就是廢物，連天道都嫌你晦氣。」\n他被趕出大殿，站在雨裡，雨水順著髮梢往下滴。十六年來他聽慣了「棄子」二字，可今天他忽然想通了：天道棄他，說明天道怕他。怕他這種命格有缺的人，修出天道算不到的路。\n他抹了把臉上的雨水，一步步走回柴房。胸口那道命格裂痕今晚格外發燙，像有什麼東西正從裂縫裡往外鑽。耳邊極輕的一聲「叮」，像銅鈴，又像天外來音。",
],
"輪迴者": [
"{name}記得自己的九世人生。第一世死於戰場，第三世死於背叛，第七世登臨大乘，卻在渡劫前夜被人暗算。每一世他都叫{name}，每一世都活不過十六歲那道坎——像有一隻手，在輪迴裡反覆把他按回去。\n這一世，他投胎成沒落家族的少主，身分卻被{rival}那個冒牌貨頂替，享盡資源，摩挲著家傳玉佩一副主人姿態：「這家的一切本來就是我的，你算什麼東西。」族老們捧著冒牌貨，把他晾在一邊。\n{name}垂下眼，掩去眸中寒光。九世的記憶、九世的功法、九世的仇，他全記得。這一世他提前醒了——醒得比命運早了一步。就在這時，腦海中「叮」的一聲，第十世的變數，到了。",
"夢裡，{name}看見九個自己站成一排：將軍、書生、丹師、魔修……最後一個白髮蒼蒼，望著他說：「這一世，別再輸了。」醒來時天還沒亮，他坐在床邊，心跳如鼓，腕上不知何時多了一道輪迴印記，燙得驚人。\n白天族會上，{rival}搖著摺扇斜眼看人，當眾羞辱他奪走繼承人資格：「真少爺？笑死人了。族譜上不會有你的名字。」族老們默不作聲，沒人替他說一句話。\n{name}理了理衣袍，推門而出，步伐沉穩得不像少年。九世輪迴他學會一件事：命運按得住九次，按不住第十次。路過花園時耳邊「叮」的一聲，他微微一笑——好戲，才剛開場。",
"輪迴者{name}，這一世的開局比前九世都慘：靈根堵塞，家業被奪，{rival}踩著他的手慢條斯理整理錦袍：「安心去吧，這家的一切本來就是我的。」圍觀的下人竊竊私語，沒人敢扶他一把。\n他趴在地上，忽然笑了。前九世他都是這樣輸的：太善良、太遲鈍、太相信命運會放過他。這一世記憶提前甦醒，他知道誰是叛徒、哪裡有機緣、哪一天家族會遭難——每一條，都是他翻盤的本錢。\n他撐著地面慢慢站起來，拍了拍衣袍上的灰，目光平靜得讓{rival}心裡發毛。就在這時，腦海深處輪迴印記轟然亮起，一道聲音隔著九世光陰傳來：「叮——第十世，開始了。」",
],
};
const PROLOGUE_EXPANSIONS: Record<string, string[]> = {
"雜靈根外門弟子": [
"這樣的日子，{name}已經過了三年。外門弟子每月能領十塊靈石，他到手只有五塊，管事說雜靈根用多了也是浪費，剩下的「替他保管」。他去討過一次，管事把賬本往桌上一摔，問他是不是想被逐出山門，從此他再沒開過口。\n同院的雜役師弟偷偷分他半個饅頭，小聲說：「師兄，我聽說內門要招人了，你……」話沒說完就被自己咽了回去——誰都知道，內門招的是天才，不是掃地的。{name}把饅頭掰成兩半，推回去一半，笑得比哭還難看。柴房的草堆扎人，他卻睡了三年，夢裡全是主峰的雲，和雲上那些他永遠夠不著的人。",
"測靈根那天的笑聲，{name}記了三年。入門時他滿心歡喜，以為進了仙門就能光宗耀祖，爹娘在山門外揮手的樣子，他到現在都記得清清楚楚。後來他才懂，仙門也分三六九等，雜靈根就是最底下那一等，連呼吸都比別人廉價。\n他不是沒努力過。別人打坐一個時辰，他打坐三個時辰；別人吃丹藥輔助，他只能靠最笨的辦法一點點磨。可丹田裡那團雜亂的靈氣像一盤散沙，聚了又散，散了又聚，三年下來，修為紋絲不動。有好幾次深夜，他對著月亮想：是不是自己這輩子，真的就這樣了。",
"公告欄前的人散了，雨還在下。{name}想起去年大比，他偷偷爬上看台最角落，看那些天才弟子劍光如虹，心裡羨慕得發酸。今年他連名字都上不了榜，連羨慕的資格都被劃掉了。\n回柴房的路上，管事喊住他，說柴房漏雨的屋頂沒人修，讓他自己想辦法，順便把明天要用的柴劈了。{name}應了一聲，掄起斧頭，雨水混著汗水往下淌。劈到第一百根時，他的手心磨出了血泡，他卻越劈越快，像是要把所有的不甘，都劈進這堆柴裡。",
"半年的靈石，是{name}從牙縫裡省出來的：月例剋扣一半，他就少吃一頓飯，替人跑腿、替人守夜，一塊一塊攢。藏經閣門口那句「不得入內」，把半年的盼頭一腳踩碎。\n回山路上他遇見同批入門的師弟，如今已是內門弟子，錦袍玉帶，見了他先是一愣，隨即別過臉去，裝作不認識。{name}站在原地，看著那道背影走遠，忽然覺得手裡的靈石沉得像石頭。他把靈石一塊塊數了一遍，又收回懷裡——功法買不到，日子還得過，至少這點靈石，是他自己掙的。",
"空藥瓶在{name}手裡攥了一路。宗門丹藥每月一發，別人的聚氣丹能抵半月苦修，他的份額餵了靈獸——管事說得理直氣壯，好像他連靈獸都不如。\n柴房裡，他把空瓶子擺在窗台上，和前幾個月的空瓶排成一排，像一排沉默的證據。他盤膝坐下，運轉那套殘缺心法，這是他唯一會的東西，還是偷聽內門弟子晨課學來的。靈氣在經脈裡走得磕磕絆絆，他咬著牙，一遍，又一遍。窗外月色如水，沒人知道這個掃地的少年，已經這樣堅持了上千個夜晚。",
],
"退婚贅婿": [
"三年贅婿，{name}學會了所有下人的活：劈柴、挑水、刷馬桶，沈家的老媽子都敢指著他鼻子罵。他不是沒想過走，可入贅契書上寫得明明白白，擅自離府，要賠沈家三千兩銀子——他一個身無分文的人，拿什麼賠。\n岳母把休書甩過來的時候，他心裡反而鬆了一口氣。三年了，這場鬧劇終於散場。只是那口氣松完，屈辱才後知後覺地湧上來：他把最好的三年，耗在了一個從沒把他當人看的地方。滿堂的笑聲裡，他把休書疊好，塞進懷裡，像塞進一塊燒紅的炭。",
"拜堂那天，{name}連新娘的臉都沒見著。沈家說贅婿不用講究，他就對著一張空椅子磕了頭，賓客們笑得前仰後合。後來他才知道，{rival}那天根本不在府裡，去了郡城遊玩。\n三年裡，他把沈家上下伺候得妥妥帖帖，換來的是一句「廢物」。他的修為本就不高，沈家的藥膳又日日往裡摻散功的東西，等他察覺，丹田已經空了大半。他站在沈家大門外，回頭看那塊金字匾額，忽然想通了：這三年不是他的命，是他的劫。劫，總有渡完的一天。",
"祠堂的青石板涼得刺骨，{name}跪了整整一個時辰。族老們你一言我一語，把他貶得一文不值，好像他不是個人，是件用舊了該扔的東西。\n他想起三年前進門時，老太爺還拉著他的手說「委屈你了」。老太爺一走，沈家翻臉比翻書還快。{rival}把玩玉佩的樣子，和當年那個連蓋頭都不屑讓他掀的新娘一模一樣。{name}站起身時，膝蓋咔咔作響，他卻挺直了腰——跪了三年，今天這一跪，是最後一次。",
"雨下了一整夜，{name}在沈家門外的屋簷下站了半宿。不是捨不得，是無處可去：他的老家早沒了，爹娘的墳還在沈家買的那塊地裡，連祭拜都要看人臉色。\n二樓的窗戶關上後，整條街都暗了。他摸了摸懷裡僅有的幾枚銅錢，苦笑出聲：三年贅婿，落得個身無分文。可奇怪的是，站在雨裡，他心裡那團憋了三年的火，反而越燒越旺。沈家欠他的，他一筆一筆都記著。總有一天，他要讓這家人，跪著把欠的都還回來。",
"宴席上觥籌交錯，{name}坐在末席，面前連副碗筷都沒有。有人認出他，低聲議論：「那不是沈家的贅婿嗎？聽說今天被休了，還有臉來吃席？」笑聲壓得很低，卻字字鑽心。\n他想起這三年，他替沈家擋過債主，替沈家熬過夜，岳父病重時是他衣不解帶地伺候。如今沈家攀了高枝，他就成了礙眼的垃圾。{name}站起身的那一刻，心裡異常平靜。他走出大門，夜風撲面，忽然覺得這三年受的氣，全都變成了腳下的路——路還長，他倒要看看，誰能笑到最後。",
],
"種田凡人得神葫蘆": [
"爹娘走的那年，{name}才十二歲。村裡人說這孩子命苦，他卻硬是靠著三畝薄田活了下來，學會了看天吃飯，學會了把一粒米掰成兩半花。村霸趙老爺的地租年年漲，他的腰一年比一年彎。\n米缸被踹翻那天，他蹲在地上，一粒一粒把米撿回來，撿到最後，眼淚掉進米里。他不是哭米，是哭這一眼望到頭的日子：種地、交租、餓肚子，循環往復，死的那天連塊像樣的墓碑都買不起。後山那隻灰撲撲的葫蘆，就是在這樣的心情裡，被他撿回家的。",
"旱災把村子熬得沒了人氣。井底見了泥，河床裂了口，老人們坐在村口曬太陽，說這是老天爺要收人。{name}把最後半袋種子埋進地裡，埋的時候手都在抖——這是明年的命，種下去若不發芽，他就真沒活路了。\n夜裡他夢見爹娘，娘摸著他的頭說「再撐撐」。醒來時天還沒亮，他扛起鋤頭去了後山，想找點野菜充飢。溪邊那隻冒白氣的葫蘆，就躺在他必經的路上，像是等了他很久很久。",
"鎮上收糧的管事，每年都要來壓一次價。{name}的米明明粒粒飽滿，管事卻捏起一把，嫌這嫌那，最後給的價錢只夠買半袋鹽。他爭辯過一次，管事把算盤一推：「不賣？那你自己挑去郡城，來回三天，看你餓不餓死在路上。」\n他認了。種地的人，命捏在別人手裡，這是他十六年學到的全部道理。老槐樹下那隻砸中他頭的葫蘆，起初他只當是倒楣，後來才明白——那是老天爺看他可憐，往他頭上砸了一條活路。",
"分水那天，{name}排在隊尾，眼睜睜看著水渠一點點幹掉。他家的田在下游，每年都這樣，村霸的兒子還要陰陽怪氣：「沒爹沒娘的，活該。」他攥著鋤頭，指甲掐進掌心，硬是把火氣壓了下去——打架他不怕，怕的是打完之後，地被收走，人被趕出村子。\n後山石縫裡那隻碧玉葫蘆，他本是去找水時偶然看見的。指尖碰到葫蘆的那一刻，清涼的氣息竄進身體，他多年的疲憊、委屈、不甘，像被一隻手輕輕撫平。他站在山澗邊，第一次覺得，這日子或許還有別的過法。",
"亂葬崗邊的田，夜裡總有怪聲，村裡人繞著走，{name}卻在這裡種了十六年。不是他膽大，是他沒得選：好田都在村霸手裡，剩下的邊角料，才輪得到他。\n他常對著墳頭自言自語，說今年的收成，說村裡的新鮮事，說到最後總是同一句：「爹，娘，我啥時候能出息一回，讓你們在地下也風光風光？」鋤頭磕到那隻葫蘆的時候，他正說完這句話。葫蘆上的藤紋如龍，在夕陽下泛著光，像是誰，聽見了他的話。",
],
"宗門團寵小師弟": [
"團寵的日子，{name}過得心虛。師兄師姐對他越好，他越覺得自己沒用：大師姐的靈果是她自己省下來的，二師兄替他擋的責罰，挨的是實打實的戒尺。他修為墊底，幫不上任何忙，只能抱著靈果傻笑，心裡卻像壓了塊石頭。\n夜裡打坐，他比誰都認真。別人打坐是修煉，他打坐是贖罪——他想快點變強，強到能站在師兄師姐前面，而不是永遠躲在他們身後。只是丹田裡的靈氣溫吞如水，怎麼催都不動。他望著窗外的月亮，小聲許願：老天爺，給我一點點天賦就好，一點點就行。",
"運氣好，是{name}在宗門立足的全部本錢。可他自己知道，運氣這東西最靠不住，今天撿靈石，明天說不定就踩陷阱。師兄師姐越寵他，他越怕：怕哪天運氣用完了，大家發現他其實一無是處。\n分靈石給{rival}，是他下意識的舉動——他總覺得，好東西要分著用，才不會遭天妒。{rival}跺腳跑開後，他站在原地撓頭，心想這小師妹怎麼總跟他過不去。夜裡的月亮圓得像餅，他望著望著，忽然有種奇怪的預感：有什麼好事，要發生了。",
"擂台上輸掉的那一刻，台下師姐們的心疼，比對手的拳頭還讓{name}難受。他寧願被打趴下，也不想看見師姐們紅著眼眶，好像他是什麼易碎的瓷器。\n「下次，我會贏的。」這句話他說得認真，{rival}愣住的那一瞬，他自己也愣住了——原來他心裡，一直憋著這口氣。回房路上，他把今天的招式在腦子裡過了一遍又一遍，哪裡慢了，哪裡錯了，記得清清楚楚。天賦不夠，就用記性湊；修為墊底，就用命去練。他就不信，團寵只能當團寵。",
"護身玉佩掛上脖子的時候，{name}鼻子一酸。師尊閉關前最不放心的就是他，這份惦記沉甸甸的，壓得他喘不過氣。他在心裡發誓：等師尊出關，一定要讓師尊看見一個不一樣的自己。\n{rival}那句「有本事自己變強給我看」，他答了聲「好」，答得毫不猶豫。不是逞強，是他早就想好了：團寵的身份是師兄師姐給的，強者的身份，要自己掙。玉佩發燙的那一夜，他把這句話在心裡默念了三遍，越念，眼睛越亮。",
"被半個宗門護著，是什麼感覺？{name}說不清，只知道每次師兄師姐替他出頭，他心裡都又暖又愧。暖的是有人疼，愧的是自己只能站著看，像個沒長大的孩子。\n山門口那場鬧劇散了，師兄師姐們笑著揉他的頭，他也跟著笑。可回房關上門，他臉上的笑就收了起來。他對著銅鏡裡那張娃娃臉，一字一頓地說：「總有一天，換我護著你們。」話音剛落，丹田裡那團溫吞的靈氣，第一次自己轉了起來，像是聽懂了他的話。",
],
"聚寶盆小販": [
"坊市的規矩，{name}摸得門清：攤位費按月交，交不起就滾；好位置靠搶，搶不到就挨著茅廁。他爹擺了一輩子攤，死的時候只留下那個缺口破盆和一句話：「盆在，家就在。」\n他一直不懂這句話。破盆不能吃不能穿，抱著它擺攤，還被隔壁攤主笑話。可他就是捨不得扔，走到哪帶到哪，夜裡睡覺都枕在頭邊。直到靈石在盆裡變成兩塊的那一刻，他才明白，爹留給他的不是破盆，是一座金山，只是這座金山，要捂緊了，不能讓任何人看見。",
"毒眼是{name}在坊市活下去的本事。五年前他剛擺攤，被人用假丹藥騙光了積蓄，餓了三天肚子，從那以後，他看貨先看人，看人先看眼睛。落魄散修拿破盆抵債時，他本想拒絕，可盆底那圈古紋，讓他鬼使神差地點了頭。\n夜裡洗盆，他把盆裡外擦得鋥亮，古紋在燈下若隱若現，像活的一樣。他隨手丟了枚銅錢進去，本是圖個吉利。誰能想到，第二天清晨，盆裡會躺著兩枚一模一樣的銅錢，連缺口都分毫不差。他蹲在地上，盯著那個盆，腦子裡只有一個念頭：這事，誰都不能說。",
"攤子被挪到茅廁邊那天，{name}一句話沒說，默默搬了整整一個下午。隔壁攤主嗑著瓜子看熱鬧，說他這輩子也就這樣了。他把賬本翻出來，一筆一筆算：攤位費、進貨錢、吃飯錢，算到最後，剩下的靈石只夠活十天。\n爹的話在這時浮上心頭：「這盆，聚財的，別讓人看見。」他抱著盆，坐在茅廁邊的臭氣裡，忽然笑了——最窮的時候，才是驗證傳說的時候。十塊靈石放進盆裡，蓋上布，他整夜沒睡好，翻來覆去，想的都是天亮掀開布的那一刻。",
"拍賣會的熱鬧，{name}看了五年，年年站在最外圍。台上的寶物一件比一件貴，世家子弟舉牌子像舉筷子，他摸著懷裡五十塊靈石，連舉牌的資格都沒有。\n他不是沒想過認命。擺攤、賺小錢、娶個媳婦、老死在坊市，這是大多數小販的一生。可懷裡的破盆偏偏在這時發熱，盆裡的靈石一塊變兩塊，像是在提醒他：你的命，不該是這樣的。他盯著拍賣台上那件壓軸寶物，心跳得厲害——有聚寶盆在手，五十塊靈石，只是個開始。",
"邊角料的生意最磨人：丹藥渣要一顆顆挑，斷劍要磨，裂玉佩要粘，賺的都是辛苦錢，還要看客人臉色。{name}賠笑賠了五年，臉都笑僵了，心裡卻一直憋著一股勁：總有一天，他要賣真正的寶貝，讓客人排著隊求他。\n老乞丐出現的那天，暮色正濃。老乞丐指著破盆，眼睛亮得不像乞丐，說的那句「細水長流」，{name}記在了心裡。老乞丐轉眼不見，他抱著盆站在原地，半晌，把一塊靈石輕輕放進去。盆底古紋亮起來的那一刻，他知道，自己的命運，從今天起不一樣了。",
],
"重生歸來的廢柴少主": [
"前世的最後三年，{name}活得像條狗。繼承人資格被奪，母親的嫁妝被吞，他被趕到偏院，連下人都敢克扣他的飯食。他去找族老評理，族老捋著鬍子說：「少主，你要顧全大局。」大局，就是讓他去死。\n雨夜裡，{rival}踩著他的手，說那句「這家的一切本來就是我的」時，他才徹底明白：從一開始，這就是一場精心設計的奪產局，他輸的不是天賦，是人心。再睜眼回到十六歲，他攥著母親的玉佩，在心裡把前世害他的人，一個一個列了出來。名單很長，他有的是時間，慢慢算。",
"毒酒是{rival}親自端來的，說是「兄弟一場，送你上路」。{name}喝下去的時候，喉嚨像著了火，他死死盯著那張臉，想把這張臉刻進來世。黑暗吞沒他之前，他聽見{rival}輕笑：「族譜上不會有你的名字。」\n再醒來，十六歲的清晨，丫鬟在門外喚他用早膳，聲音清脆。他坐起身，摸了摸完好無損的丹田，又摸了摸自己的臉——年輕、溫熱、活著。他低低笑出聲，笑著笑著眼淚就下來了。老天給了他第二次機會，這一次，他要親手把自己的名字，刻進族譜最前面。",
"前世，{name}到死都沒想通：為什麼自己的靈根會堵塞，為什麼修煉越努力，修為反而越倒退。直到死前，{rival}酒後失言，他才知道真相——毒，是從小下在飯菜裡的，下毒的人，是他叫了十六年「弟弟」的那個冒牌貨。\n重生回來，他站在演武場邊，看著{rival}被眾人簇擁，摩挲家傳玉佩，一副主人姿態。他垂下眼，掩去寒光，心裡卻在冷笑：玉佩是我的，家業是我的，連你這條命，都是我暫時寄放在你那裡的。急什麼，好戲才剛開場，他有的是耐心，陪這群人慢慢玩。",
"族會前三天，{name}把自己關在書房裡，把家族的賬目翻了一遍。前世他從不看賬，任由{rival}在賬目上動手腳，把母親的嫁妝一點點吞掉。這一世，他把每一筆糊塗賬都記下來，記在心裡的小本子上。\n管家來送茶，看見他看賬，臉色微變，退了出去。{name}端起茶，慢慢喝了一口，嘴角勾起一絲冷笑：急什麼，族會那天，有的是好戲看。他要讓所有人知道，廢柴少主，已經不是從前那個廢柴了。",
"重生回來，{name}做的第一件事，是把房裡的下人換了一遍。前世他身邊的人，全是{rival}安插的眼線，他的一舉一動，都被人盯著。這一世，他只留下母親當年的陪嫁丫鬟，其餘全部打發走。\n丫鬟不解，問他為什麼。他笑笑不答話，心裡卻清楚：從今天起，他要步步為營，扮豬吃虎。等所有人反應過來時，他已經站在了他們仰望不及的高度——而那個冒牌貨，連他的背影都看不見。",
],
"被逐出師門的煉丹學徒": [
"炸爐那天，{name}其實聞到了不對勁的味道：丹爐裡多了一味不該有的藥，火勢猛得不正常。他剛要開口喊人，爐子就炸了，熱浪把他掀翻在地，半邊眉毛都燒沒了。\n師父趕來時，{rival}已經哭得梨花帶雨，說他私自開爐、目無尊長。他跪在廢墟里，攥著半張燒焦的丹方，想辯解，師父卻一腳踢翻他的藥簍：「廢物就是廢物，滾！」三年學徒，掃地燒火，他連一句完整的辯解都沒機會說完。走下山門時，他回頭望了一眼，心裡只有一個念頭：這口氣，他遲早要掙回來。",
"山腳村莊的日子清苦，{name}卻過得踏實。跌打藥膏是他用師門最基礎的方子改的，藥材自己上山採，價錢收得公道。村民們從不信到排隊，他用了整整三個月。\n{rival}帶人路過那天，他低頭碾藥，手很穩，心卻在抖。不是怕，是恨——恨自己明明有手藝，卻只能在村口擺攤；恨那場炸爐，把他的人生劈成了兩半。夜裡他取出半張丹方，在油燈下細看，缺失的部分像一塊心病。他總覺得，只要補全這張丹方，他就能堂堂正正地走回去。",
"三年學徒，{name}連丹爐都沒資格碰，卻把師兄們的煉丹步驟記得滾瓜爛熟：哪味藥先下，火候幾分，什麼時候凝丹，他在門外聞著藥香，默默在心裡演練了上千遍。\n炸爐的方子是師兄給的，他照單全收，事後才想明白：那方子根本就是錯的，錯得恰到好處，剛好能炸爐，剛好能把他趕出師門。{rival}躲在師兄身後叫囂的樣子，他記得清清楚楚。背著包袱下山時，他懷裡揣著自己默寫的丹方——這是他三年學徒，唯一帶走的東西，也是他翻身的全部指望。",
"破廟的夜裡，{name}就著月光整理藥材，把每一味藥的性味都默念一遍。村裡人起初不信他，直到他治好了村長的老寒腿，藥攤前才排起長隊。\n可夜深人靜時，他總會取出那半張丹方，在油燈下細看。缺失的部分像一塊心病，夜夜折磨他。他總覺得，只要補全這張丹方，他就能堂堂正正地走回師門，把失去的一切都拿回來。",
"逐出師門前，{name}在丹房掃了三年地，燒了三年火，連丹爐都沒資格碰。師兄們煉丹時，他只能在門外聞藥香，把每一味藥材的配比默默記在心裡。\n炸爐那天，他明明按師兄給的方子下的料。事後他才想明白：那方子根本就是錯的，錯得恰到好處，剛好能炸爐，剛好能把他趕出師門。{rival}躲在師兄身後探頭叫囂的樣子，他記得清清楚楚。背著包袱下山時，他懷裡揣著自己默寫的丹方。",
],
"山村獵戶之子": [
"父親常說，獵戶的命是山給的，山讓你活，你就活；山要收你，你就得認。{name}從小聽這話長大，十二歲徒手搏狼，村裡人都說他天生神力，是打獵的好手，這輩子吃喝不愁。\n可他心裡不服。鎮上管事把銅錢撒在地上讓他撿的那一幕，像根刺扎在他心裡：憑什麼他拼了命打來的皮子，要被人這樣糟蹋？回村路上，他望著連綿群山，第一次認真想：山外面的世界，到底是什麼樣的？那裡的人，是不是不用低頭撿銅錢？夜裡，他夢見金龍盤在屋頂，睜開了眼睛。",
"進深山前夜，{name}把弓弦換了新的，又把獵刀磨得鋥亮。娘在灶房烙餅，烙了整整一摞，塞進他包袱：「路上吃，別餓著。」他接過包袱，沉甸甸的，全是娘的心意。\n父親躺在床上，腿傷還沒好，拉著他的手說：「山裡危險，見著野豬王就躲，別逞強。爹這條腿，不值得你拿命換。」{name}點點頭，心裡卻想：這次進山，他一定要帶回獵物，讓家裡揭得開鍋。",
"村裡的老獵戶常說，後山懸崖邊有白鹿出沒，看見白鹿的人，會有大機緣。{name}聽了十幾年，只當是老人家編的故事哄孩子。\n直到那天，他在林子裡追一隻野兔，野兔鑽進草叢不見了，他抬頭一看，懸崖邊站著一隻通體雪白的鹿，正回頭看他，眼睛像兩顆黑寶石。他屏住呼吸，心跳得厲害——老獵戶的話，難道是真的？",
"收皮貨的管事，每年都要來壓一次價，村裡人敢怒不敢言。去年鄰居大叔爭辯了兩句，管事當場把皮子扔在地上，揚言以後不收他家的貨，大叔一家餓了半個月肚子。\n從那以後，村裡人見了管事，都低頭賠笑。{name}看在眼裡，心裡憋著一股火：憑什麼他們拼了命打來的皮子，要被人這樣糟蹋？這股火憋了很久，憋到管事推倒父親的那一刻，終於燒了出來。",
"黑熊傷人那年，村裡請了鎮上的武師來除害，武師看了看地上的熊掌印，搖頭說這熊成了精，他對付不了，連夜跑了。村民們人心惶惶，夜裡不敢出門。\n{name}卻背著弓進了山，三天後拖著黑熊的屍體回來，熊皮鋪在村口曬了三天，全村都來看。老人們說，這孩子天生神力，是打獵的好手。可他心裡想的，卻是山外面的世界——那裡的人，是不是不用低頭撿銅錢？",
],
"村莊少年": [
"佃戶的日子，{name}從小就懂：租子交完，剩下的糧食只夠喝稀粥，娘總把稠的留給他，自己喝米湯。他上不起私塾，就趴在窗外偷聽，先生講的「王侯將相寧有種乎」，他聽一遍就記住了，夜裡翻來覆去地想。\n{rival}騎著高頭大馬從田埂上過，馬蹄濺他一身泥，還笑他「真少爺？笑死人了」。村裡人都說{rival}是抱回來的貴人，享盡資源；{name}卻連私塾都上不起。他抹掉臉上的泥，望著那道背影，心裡那句話越燒越旺：王侯將相，寧有種乎？",
"佃戶的日子，{name}從小就懂：租子交完，剩下的糧食只夠喝稀粥，娘總把稠的留給他，自己喝米湯。他上不起私塾，就趴在窗外偷聽，先生講的「王侯將相寧有種乎」，他聽一遍就記住了。\n爹常說，佃戶的命就是這樣，認命吧。他嘴上應著，心裡卻不服：憑什麼{rival}生來享福，他生來受苦？這口氣憋了十幾年，憋到收租那天管事踹開娘的那一刻，終於憋不住了。",
"測靈根前夜，{name}一夜沒睡好。他想，要是自己有靈根，就能進仙門，爹娘就不用再交租，娘就不用再喝米湯了。他把手洗了又洗，生怕手髒影響了測靈石。\n娘看他緊張，摸著他的頭說：「孩子，有沒有靈根，都是娘的好孩子，別給自己壓力。」他點點頭，心裡卻暗暗祈禱：老天爺，給我一點靈根吧，一點點就好，讓我能護住這個家。",
"被欺負慣了，{name}學會了忍：挑水被推搡，他忍；砍柴被搶，他忍；河邊摸魚被趕，他也忍。不是他懦弱，是他知道，佃戶的孩子跟村霸的兒子硬碰，吃虧的永遠是自己，連帶爹娘都要遭殃。\n被推進河裡那天，他嗆了好幾口水，爬上岸渾身濕透，圍觀的人笑得前仰後合。他抹了把臉，望著{rival}遠去的背影，一言不發。夜裡他發起高燒，迷迷糊糊間夢見自己站在雲端，俯瞰整個村子。燒退之後，他渾身是汗，心裡卻前所未有地清明。",
"瞎眼老頭年輕時走南闖北，見過郡城的繁華，見過仙門的氣派。眼睛瞎了以後，他回到村裡，坐在老槐樹下曬太陽，給孩子們講外面的故事。\n別的孩子聽完就跑了，只有{name}天天來聽，聽得入迷。老頭摸著他的頭說：「小子，你骨相不凡，是要做大事的人。老頭我活了八十歲，看人從沒看錯過。」{name}半信半疑，卻把這句話記在了心裡，記了很多年。",
],
"魔修遺孤": [
"追殺令上，{name}的賞金年年漲，畫像貼遍郡城。他躲在山村當藥童，隱姓埋名，學會了低頭走路，學會了不跟人深交——跟他走得近的人，都會被連累，這是他用血換來的教訓。\n父親是魔道大能，母親是正派聖女，這樣的身世，注定他一出生就是罪人。正派要殺他，魔道要利用他，天下之大，竟沒有他一處容身之地。{rival}帶人踹開藥鋪那天，他退到牆角，袖中的手攥緊父親留下的血玉。玉佩燙得驚人，像一顆不甘心的心臟，在他掌心跳動。",
"能看見煞氣，是{name}從小就有的本事：惡人身上的煞氣濃得發黑，聞起來還有點香，他一度以為自己是怪物。養父臨終前告訴他真相，他才知道，這是父親血脈留給他的禮物，也是詛咒。\n養父下葬那天，{rival}帶著同門找上門，銀鈴鐺晃得清脆，說他是魔修孽種，束手就擒。{name}站在墳前，緩緩抬起頭，眼底泛起一絲血色。養父說「活下去」，他記住了。可活下去的方式，從今天起，要換一換了——不再躲，不再逃，誰來殺他，誰就先死。",
"賞金漲到十萬靈石那天，{name}在茶館裡聽人議論自己的畫像，說抓到魔修遺孤，賞金夠買一座宅子。他低頭喝茶，帽子壓得低低的，心裡苦笑：自己的命，原來這麼值錢。\n茶館老闆多看了他兩眼，他立刻起身離開，繞了三條巷子才敢回破廟。十六年的逃亡，教會他一件事：永遠不要在一個地方停留太久，永遠不要相信任何人。可這一次，他累了，不想再跑了。",
"獵戶養大了{name}，教他打獵，教他認藥，卻從不問他的身世。村裡人當他是獵戶的親兒子，他學會了笑，學會了跟人打招呼，差點以為自己能這樣平靜地過一輩子。\n可每到夜裡，他還是會摸著胸口的血玉，聽它一下一下地跳，像在提醒他：你不是普通人，你的命，遲早要還給那場追殺。他把獵弓擦了又擦，心裡清楚，平靜的日子，已經不多了。",
"換了七個名字，搬了九次家，{name}學會了易容，學會了隱忍，唯獨學不會忘記母親倒在雪地裡的樣子。那年他三歲，記憶卻清晰得可怕：雪是紅的，母親的手是涼的，她說的最後一句話是「活下去」。\n他最後一次搬家，是在一個雨夜：房東半夜敲門，說有人拿著畫像在鎮上打聽，他連夜收拾包袱翻牆離開，連押金都沒要。站在鎮外高坡上，他望著身後星星點點的燈火，握緊懷裡的血玉，在心裡說：再逃最後一次。下一次他們找上門，他不逃了。",
],
};

const PROLOGUE_EXPANSIONS_B: Record<string, string[]> = {
"雜靈根外門弟子": [
"其實{name}也不是全無念想。三年前離家時，娘把一雙新布鞋塞進他包袱，說仙門裡要穿得體面些。那雙鞋他一直捨不得穿，壓在草堆底下，夜裡摸一摸，就想起娘站在村口揮手的樣子。他在心裡對娘說：再等等，等我出息了，接您上山看雲。這句話，他說了三年，越說越沒底氣。",
"有時候{name}會想，如果當年測靈根時，石頭亮的是單一顏色，人生會不會完全不同。他會被長老收為親傳，住進有窗的屋子，吃熱騰騰的飯，{rival}見了他還要恭恭敬敬喊師兄。想完他就苦笑，搖搖頭，把掃帚握得更緊——夢做完了，柴房的漏雨還等著他修。",
"雨聲裡，{name}想起入門第一天，他站在山門下，仰頭看「青雲宗」三個大字，心裡全是憧憬。那時他以為進了仙門，命運就會不一樣。三年過去，山門還是那座山門，他卻從憧憬的少年，變成了掃地的雜役。只是心底某個角落，那團火從沒真正熄過，只是被灰蓋住了，風一吹，還會冒煙。",
"靈石在懷裡硌著胸口，{name}走得很慢。他想起爹說過的話：人這輩子，總有一扇門是為你開的，找不到，就一扇一扇敲。藏經閣的門他敲不開，可他不信天下所有的門都對雜靈根關著。他把靈石攥緊，暗暗發誓：這輩子，他偏要敲開一扇門，讓那些笑他的人看看，掃地的也能走進去。",
"空瓶子排成一排，{name}看著看著，忽然笑了。笑自己傻，留著這些空瓶做什麼？可他就是捨不得扔——每一隻空瓶，都是一個月的不甘。他把瓶子一個個擦乾淨，擺回窗台，像擺一排小小的墓碑，埋葬的是他三年來的委屈。今夜打坐，他比往常更專注，彷彿有什麼東西，正隔著丹田的黑暗，朝他走來。",
],
"退婚贅婿": [
"走出沈家大門前，{name}回頭看了一眼那塊匾額。三年前他進門時，也看過這塊匾額，那時他想的是好好過日子，把沈家當自己家。如今他才懂，有些門進去了是客人，有些門進去了是奴才。他把休書在懷裡按了按，轉身走進夜色，腳步越走越穩——從今天起，他只為自己活。",
"簽退婚書的時候，{name}的手很穩，穩得{rival}都愣了一下。她大概以為他會哭、會求、會賴著不走。可他偏不。三年屈辱教會他一件事：求來的東西最不值錢。他把筆一放，站起身，理了理衣袍，那一刻他覺得，自己終於把丟了三年的尊嚴，一點一點撿了回來。",
"站起身時，{name}的膝蓋還在發麻，他卻挺直了腰。族老們面面相覷，大概沒想到這個跪了三年的贅婿，站起來時眼神會這麼亮。他想起老太爺臨終前拉著他的手說「委屈你了」，那是沈家唯一一句人話。如今老太爺不在了，他也沒什麼可留戀的。三年恩怨，今日結清，往後山水有相逢，他倒要看看，沈家能風光到幾時。",
"屋簷下躲雨的還有個賣炭的老翁，見{name}渾身濕透，分了半塊乾糧給他：「後生，沈家那門親，斷了是福氣。那家人，眼睛長在頭頂上，遲早要摔跟頭。」{name}接過乾糧，咬了一口，粗糲得剌嗓子，卻是他三年來吃過最香的一頓。他把老翁的話記在心裡，望著雨幕，忽然覺得前路沒那麼黑了。",
"街角的餛飩攤還亮著燈，攤主認得{name}，招呼他坐下，盛了碗熱湯：「沈家的事，街坊都聽說了。喝碗湯，暖暖身子，往後的日子還長。」{name}捧著碗，熱氣熏得眼睛發酸。三年贅婿，他在沈家沒喝過一碗熱湯，如今在街邊攤上，反倒喝到了。他把湯喝得一滴不剩，在心裡發誓：這份人情，他記下了；沈家的債，他也記下了。",
],
"種田凡人得神葫蘆": [
"村裡人笑{name}傻，撿個破葫蘆當寶貝。他不解釋，把葫蘆洗乾淨，供在灶台上，每天先給葫蘆倒水，自己再喝。鄰居大嬸隔牆喊：「你那葫蘆能當飯吃啊？」他笑笑不答話。夜裡他躺在床上，聽著葫蘆裡若有似無的水聲，心裡莫名踏實——這輩子第一次，他覺得自己不是一個人在熬日子。",
"菜園裡的靈蔬長勢驚人，{name}卻不敢聲張，摘了菜先藏進地窖，只拿一小部分去鎮上賣。賣菜的錢，他先買了鹽，又扯了塊布，想給自己做件新衣裳——上次穿新衣，還是爹娘在世的時候。他摸著布料，站在鎮口發呆，忽然覺得日子有了盼頭，原來是這種滋味。",
"葫蘆裡那個老氣橫秋的聲音，起初嚇得{name}三天沒睡好。後來他習慣了，每天幹完活，就蹲在葫蘆邊說話，說今天的收成，說村霸又來催租。葫蘆偶爾哼一聲，嫌他沒出息，說跟著本座，目光要放長遠。他撓撓頭，嘿嘿直笑——被一個葫蘆嫌棄，總比被村霸欺負強。",
"村霸的兒子見他菜園長得好，帶人來想強買，價錢壓到市價三成。{name}這次沒退，站在菜園門口，鋤頭往地上一杵：「不賣。」對方愣住，沒想到這個軟柿子敢說不。僵持半晌，人散了。{name}的手心全是汗，心裡卻痛快得想喊出聲——原來挺直腰桿，是這種感覺。",
"夜裡，{name}把葫蘆抱在懷裡，坐在田埂上看星星。葫蘆在他懷裡微微發熱，像揣著一顆小太陽。他想起爹娘，想起這些年的苦，忽然覺得那些苦都成了墊腳石。他對著星空小聲說：「爹，娘，你們看著，我要出息了。」葫蘆在他懷裡輕輕晃了晃，像是在點頭。",
],
"宗門團寵小師弟": [
"大師姐的靈果，{name}分了一半給山下的小乞丐。師姐知道後不但不怪他，還揉著他的頭笑：「我們小師弟心善。」他心裡卻想：心善有什麼用，修為墊底，連自己都護不住，拿什麼護別人？夜裡他加倍打坐，丹田裡的靈氣依舊溫吞，他卻不肯停——總有一天，他要讓師兄師姐為他驕傲，而不是替他操心。",
"運氣好這件事，{name}其實很心虛。撿到的靈石他不敢全花，總分一半出去，怕運氣透支。他常想，要是有一天運氣用完了，師兄師姐還會不會寵他？這個念頭一冒出來，他就拚命搖頭，把它甩掉，然後更努力地練功。團寵的身份是別人給的，他想靠自己，掙一個站得住的身份。",
"輸掉小比那晚，{name}把自己關在房裡，把對手的招式畫在紙上，一招一招拆解。師姐在門外喊他吃飯，他應了一聲，卻沒起身。紙上密密麻麻全是字，他看著看著，忽然笑了：天賦不夠，記性來湊；修為墊底，命來練。他就不信，勤能補拙是句空話。",
"師尊閉關前夜，{name}偷偷去廚房煮了碗長壽麵，端到師尊門前。師尊吃完，摸著他的頭說：「你這孩子，心善是福，修為慢些也無妨，慢慢來。」他嘴上應著，心裡卻想：不能慢慢來了，師兄師姐都在往前跑，他不能永遠落在最後，讓大家回頭等他。玉佩貼著胸口，他把這句話在心裡默念了三遍。",
"回房路上，{name}遇見掃地的雜役師兄，對方修為比他還低，卻每天笑呵呵的。他忍不住問：「師兄，你不怕這輩子就這樣了嗎？」雜役師兄撓撓頭：「怕啊，可怕有什麼用？日子還得過，功還得練，說不定哪天就開竅了呢。」{name}站在原地，望著師兄遠去的背影，忽然覺得心裡那塊石頭，輕了一點。",
],
"聚寶盆小販": [
"懷裡揣著聚寶盆，{name}走路都輕了幾分。隔壁攤主還在笑他攤子小，他笑笑不答話，心裡卻在盤算：一天變一塊，十天就是十塊，一個月就是三十塊——這還只是開始。他把盆捂得更緊，第一次覺得，坊市的天，要變了，而他，就是那個攪動風雲的人。",
"銅錢變兩枚的秘密，{name}誰都沒說，連最親近的攤友都瞞著。夜裡他把盆擦得鋥亮，對著盆底古紋發呆，想起爹守了一輩子秘密，臨終才留下一句話。他在心裡對爹說：爹，您放心，這盆在我手裡，只會越聚越多。總有一天，我要讓咱家的攤子，開成坊市最大的鋪子。",
"二十塊靈石在手，{name}先去把欠的攤位費補齊，又買了些像樣的貨。管事收錢時多看了他兩眼，大概沒想到這個窮小販還能翻身。他挺直腰走出管事房，心裡痛快極了。茅廁邊的攤子他也不嫌了——位置不重要，重要的是懷裡的盆，和盆裡源源不斷的財源。",
"拍賣會散場，{name}站在原地沒動，望著空蕩蕩的拍賣台出神。世家子弟的背影漸漸遠去，他摸著懷裡的盆，眼睛越來越亮。五十塊靈石只是個開始，有聚寶盆在手，他的本錢只會越滾越大。總有一天，拍賣台上的寶貝，他想要哪件，就買哪件，連眼睛都不眨。",
"老乞丐的話，{name}記在心裡：細水長流，別貪心。他把靈石放進盆裡，蓋上布，坐在攤子後面，第一次不急著招呼客人。坊市人來人往，沒人注意這個角落裡的小販，更沒人知道，他懷裡揣著的，是能讓整個坊市瘋狂的聚寶盆。他微微一笑，深藏功與名。",
],
"重生歸來的廢柴少主": [
"窗外蟬鳴陣陣，{name}推開窗，十六歲的陽光灑在臉上，暖得不真實。他想起前世死前那場雨，想起{rival}踩著他的手說的那些話，手指不自覺地攥緊了窗框。這一次，他不會再心軟，不會再遲鈍。母親留下的玉佩在桌上泛著溫潤的光，他拿起來，貼在胸口——娘，這一世，我護得住這個家了。",
"丫鬟端來早膳，{name}看著熱氣騰騰的粥，忽然想起前世被趕到偏院後，連一碗熱粥都喝不上。他慢慢喝完，連一粒米都沒剩。丫鬟好奇地看他：「少主今天胃口真好。」他笑笑不答話，心裡卻在盤算：毒是從飯菜裡下的，從今天起，他吃的每一口，都要親自盯著。仇人還在暗處，他要先把命保住，再慢慢算賬。",
"演武場上弟子們呼喝練功，{name}站在廊下，看著{rival}被眾人簇擁，心裡一片冰冷。前世他就是在這裡，一次次被當眾羞辱，一次次忍氣吞聲。這一世他不會再忍了——只是現在還不是時候。他轉身回房，把門閂上，開始按照前世記得的法子，悄悄調理被毒傷的靈根。好戲要慢慢演，急不得。",
"族會前夜，{name}去了母親的牌位前，點了三炷香。前世母親早逝，他連母親的模樣都記不清了，只記得那雙溫暖的手。他在牌位前站了很久，低聲說：「娘，明天族會，我不會再讓人把我踩在腳下。您看著，我要把屬於我們的，一點一點拿回來。」香煙裊裊，像是母親在回應他。",
"夜深了，{name}還沒睡。他在紙上寫下前世的每一個關鍵節點：哪一天誰會背叛，哪一天哪裡有機緣，寫完又一一燒掉，記在心裡。火苗映著他的臉，忽明忽暗。前世他輸得太慘，慘到把每一個轉折都刻進了骨頭裡。這一世，他要步步為營，讓那些害他的人，一個一個付出代價。",
],
"被逐出師門的煉丹學徒": [
"下山路上，{name}在溪邊洗了把臉，水裡的倒影眉毛燒沒了半邊，狼狽得像個叫花子。他對著倒影看了很久，忽然笑了：笑自己三年學徒，連一爐丹都沒煉過，就被趕出了師門。可笑著笑著，眼神就冷了下來。手藝在自己身上，誰也奪不走。總有一天，他要煉出讓全宗門跪著求的丹藥，堂堂正正走回去。",
"藥攤收攤時，村長拄著拐杖來道謝，說他的藥膏治好了多年的老寒腿，硬塞給他一籃雞蛋。{name}推辭不過，收下了。夜裡他煮了兩個雞蛋，就著稀粥吃，忽然覺得山腳村莊的日子，雖然清苦，卻比師門有人情味。只是半張丹方的事，他一直放不下——那是他被奪走的人生，他遲早要拿回來。",
"背著包袱下山那天，山門口的守衛師兄偷偷塞給{name}兩個饅頭，小聲說：「師弟，我知道炸爐不怪你，可我人微言輕……保重。」{name}接過饅頭，鼻子一酸。三年學徒，師門裡唯一一句公道話，竟是守門師兄說的。他把饅頭揣進懷裡，一步一步走下山道，心裡發誓：這份情，他記下了；這口氣，他也要掙回來。",
"破廟的夜裡，{name}就著月光背丹方，背到一半卡住了，急得抓耳撓腮。半張丹方缺失的部分，像一塊心病，夜夜折磨他。他想起在師門門外聞藥香的日子，想起師兄們煉丹時他默默演練的步驟，心裡反而平靜下來：手藝在自己身上，誰也奪不走。總有一天，他要靠這雙手，掙回屬於自己的一切。",
"溪邊洗臉時，{name}望著水中的倒影，那雙眼睛亮得驚人。他想起被逐出師門那天，名字從名冊上被劃掉的聲音，想起{rival}的笑聲。三年學徒，一場冤屈，他把這一切都記在心裡，記得清清楚楚。從今天起，他要親手改寫自己的命運，一步一步，走回屬於他的位置。",
],
"山村獵戶之子": [
"回村路上，{name}在溪邊洗了把臉，水裡的倒影曬得黢黑，眼神卻亮。他想起父親說獵戶的命是山給的，心裡偏不服：命是自己的，憑什麼要低頭撿銅錢？他攥緊拳頭，望著連綿群山，第一次認真想走出這座山，去看看外面的世界，到底是什麼樣的。",
"野豬王賣了個好價錢，{name}先給父親抓了藥，又買了米麵。娘摸著他的臉，心疼得直掉淚：「你這孩子，進深山三天，娘眼睛都哭腫了。」他嘿嘿直笑，心裡卻清楚：自己在深山裡誤食異果後，力氣大了何止一倍，傷口也好得快。這事他誰都沒說，只覺得體內有股熱流，在慢慢甦醒。",
"白鹿躍下懸崖的那一刻，{name}腦子一熱，跟著跳了下去。風聲在耳邊呼嘯，他抓住藤蔓，蕩進了隱蔽的山洞。洞裡陰涼，石壁上刻滿古字，中央一具骸骨，懷裡抱著一塊玉簡。\n他鬼使神差地拿起玉簡，玉簡化作流光鑽進眉心。無數文字在腦海中炸開，他抱著頭蹲在地上，半晌緩緩抬頭——原來山外面，有一個叫修仙界的地方。",
"打完那一架，{name}扶著父親回家，父親拄著拐杖，眼神複雜，既驕傲又擔憂：「兒啊，你這力氣，來得蹊蹺，往後怕是藏不住了。」{name}沉默片刻，說：「爹，藏不住就不藏。咱家被欺負了這麼多年，也該挺直腰桿了。」父親看著他，忽然覺得兒子長大了，大得讓他有些陌生。",
"屋頂上看星星，{name}想起鎮上武師的話：沒靈根，修不了仙，頂多當個護院。他攥緊拳頭，心裡不服：沒靈根怎麼了？他有力氣，有膽子，有一股不服輸的勁。村裡人說獵戶的孩子命都硬，他偏要看看，這條硬命能硬到什麼程度。總有一天，他要走出這座山，讓瞧不起他的人仰著頭看他。",
],
"村莊少年": [
"私塾窗外，{name}趴著偷聽了三年，先生講的道理他都記在心裡。先生有次發現他，不但沒趕他走，還把舊課本送給了他：「孩子，讀書不分貴賤，你要爭氣。」他抱著課本，夜裡就著月光看，越看心裡越亮。佃戶的孩子怎麼了？他偏不信命，總有一天，他要讓爹娘過上好日子。",
"擋在娘身前時，{name}的腿在抖，心卻異常堅定。他知道，退了這一步，家就散了。{rival}搖著摺扇，說佃戶活著都是恩賜，他死死盯著那張臉，把恨意刻進骨髓。他把恨意壓進心底最深處，告訴自己：記住今天，記住這張臉。總有一天，他要連本帶利，全部討回來。",
"測靈根那天回來，娘看{name}臉色不對，什麼都沒問，只把碗裡的稠粥推給他，自己喝米湯。他看著娘鬢角的白髮，鼻子一酸，暗暗發誓：就算沒有靈根，他也要想辦法讓爹娘過上好日子。夜裡他躺在床上，翻來覆去睡不著，心裡那團火，越燒越旺。",
"被推進河裡那天，{name}爬上岸，渾身濕透，圍觀的人笑得前仰後合。他抹了把臉，一言不發地走回家。娘問他怎麼了，他搖搖頭說沒事，轉身去灶房燒水。忍了這麼多年，他心裡那團火越燒越旺，總有一天要燒出來——他決定，從今天起，不再忍氣吞聲。",
"瞎眼老頭說他骨相不凡，{name}半信半疑，卻把玉佩握得緊緊的。老頭年輕時走南闖北，見過大世面，他的話，{name}願意信。子時將近，他坐在門檻上，望著滿天星斗，心裡只有一個念頭：從今天起，他要讓所有人知道，佃戶的孩子，也能出人頭地。",
],
"魔修遺孤": [
"藥鋪的後院種著一棵老槐樹，{name}常坐在樹下曬藥，聽風吹樹葉的聲音。老闆說他手腳勤快，問他願不願意留下來當長工，娶個媳婦安家。他笑笑沒答話，心裡卻酸得厲害——安家，對他來說是奢望。追殺令還掛在郡城牆上，他哪天被認出來，連累的就是這一家人。",
"養父生前常說，人活一世，總要有一處是自己的家。{name}把這句話記在心裡，卻不知道自己的家在哪裡。正派容不下他，魔道也未必，天下之大，竟沒有他一處容身之地。他站在養父墳前，望著遠山，忽然下定決心：既然天下不容他，他就自己打出一個容身之地。",
"劍尖逼近的那一刻，{name}抱著頭蜷在角落，心跳如鼓。十六年的躲藏，十六年的隱忍，在這一刻全部湧上心頭。他摸著懷裡的血玉，忽然不想再躲了——再躲下去，他這輩子就真的只剩逃亡。血玉在他掌心劇烈發燙，像在回應他的決心。",
"他把獵弓背好，又檢查了一遍箭囊。十六年的平靜生活教會他打獵、認藥、做人，卻沒教他怎麼面對追殺。他深吸一口氣，望向村口的方向，眼神一點點冷了下來——既然躲不掉，那就讓他們看看，魔修的兒子，到底有多難殺。",
"易容面具戴了三年，{name}差點忘了自己本來的模樣。夜裡對著銅鏡，他緩緩摘下面具，看著鏡中那張和畫像一模一樣的臉，忽然笑了。躲了十六年，換了七個名字，搬了九次家，他累了。從今天起，他不躲了——追殺他的人，最好做好被反殺的準備。血玉在他胸口劇烈跳動，像一顆即將甦醒的心臟。",
],
};

// 文本只留主角名空格直接帶入；其他人物用身分稱謂（未婚妻/冒牌貨/小師妹），
// 不寫名字——宿敵的名字留第一章 AI 生成時揭曉，序章結尾停在系統覺醒前一刻。
const RIVAL_TITLE: Record<string, string> = {
"雜靈根外門弟子": "小師妹", "宗門團寵小師弟": "小師妹",
"被逐出師門的煉丹學徒": "小師妹", "魔修遺孤": "那位正派小師妹",
"退婚贅婿": "未婚妻",
"重生歸來的廢柴少主": "那個冒牌貨", "村莊少年": "冒牌貨少爺",
"轉世仙尊": "未婚妻", "天道棄子": "那位正派小師妹", "輪迴者": "那個冒牌貨",
};
function pickPrologue(origin: string, name: string): { title: string; text: string } {
const pool = PROLOGUES[origin] ?? PROLOGUES["村莊少年"] as string[];
const idx = Math.floor(Math.random() * pool.length);
const base = pool[idx] ?? pool[0] ?? "";
const expansion = (PROLOGUE_EXPANSIONS[origin] ?? [])[idx] ?? "";
const expansionB = (PROLOGUE_EXPANSIONS_B[origin] ?? [])[idx] ?? "";
const paras = base.split("\n").filter(Boolean);
const raw = paras.length > 1
? [...paras.slice(0, -1), ...expansion.split("\n").filter(Boolean), ...expansionB.split("\n").filter(Boolean), paras[paras.length - 1]].join("\n")
: base;
return {
title: `序章・${origin}`,
text: raw.replaceAll("{name}", name).replaceAll("{rival}", RIVAL_TITLE[origin] ?? "那個人"),
};
}

// 重生序章三幕分段演出（用戶定案 2026-12-25，B+C：分段點擊＋個人化注入）：
// 第一幕前世落幕→第二幕輪迴→第三幕新身睜眼，逐段點擊、可跳過。原身重生與
// 新人生各一套模板，注入前世稱號/宿敵名/最強寶物（繼承的專屬被動寶物中
// 品級×進化階最高者），每人的序章都不同。prologue 全文＝三幕拼接，供第一章
// 生成承接與舊版顯示。
interface PrologueAct { kicker: string; title: string; body: string }
interface RebirthPrologueInput {
name: string; origin: string; systemType: string;
prevTitle: string; prevRivalName: string; treasureName: string | null;
lifeNo: number;
}
function strongestInheritedTreasure(state: GameState): string | null {
let best: { label: string; score: number } | null = null;
for (const entry of state.protoCollection) {
const def = EXCLUSIVE_ALL.find((d) => d.name === entry.name);
const stage = Math.min(Math.max(Math.round(entry.evoStage ?? 0), 0), 2);
const score = (def ? RARITY_POWER[def.rarity] : 80) * entry.strength * (1 + 0.25 * stage);
if (!best || score > best.score) {
best = { label: `${def ? `${def.rarity}・` : ""}${entry.name}${stage > 0 ? `（進化${stage}階）` : ""}`, score };
}
}
return best?.label ?? null;
}
function rebirthPrologueActs(mode: "original" | "newlife", input: RebirthPrologueInput, originPrologue: string): PrologueAct[] {
const { name, origin, systemType, prevTitle, prevRivalName, treasureName, lifeNo } = input;
const rival = prevRivalName || "那位宿敵";
const treasureLine = treasureName
? `魂裡最沉的那件，是「${treasureName}」——前世最強的寶物沒有留在舊世界，它跟著${name}的靈魂一起墜入輪迴，成了這一世還沒睜眼就先握住的底牌。`
: `前世攢下的底蘊沒有散盡，稱號、靈根、記憶，全被${name}一把攥進魂裡，帶著墜入輪迴——這一世還沒睜眼，底牌就已經在手。`;
const act1 = pick(mode === "original" ? [
`前世的最後一幕，是${prevTitle}的輝煌。${name}站在諸天之巔回望來路：從十六歲的低谷一路打臉登天，${rival}從當眾羞辱他的人，變成只能仰望他背影的人。該贏的都贏了，該碾壓的都碾壓了。\n可登臨絕巔之後，日子反倒無聊起來。${treasureLine}\n於是他親手推開了輪迴之門——不是輸了才重來，是贏膩了，想把這一局再玩一遍，玩得更快、更狠、更爽。`,
`「${prevTitle}」——這是前世天道親自為${name}刻下的稱號。那一世他從「${origin}」的屈辱裡爬起來，一路碾過${rival}和她/他搬來的所有靠山，站到了再也沒有對手的位置。\n絕巔之上，風景很好，就是太安靜。${treasureLine}\n${name}最後看了一眼那片被他打服的天地，轉身踏進輪迴：同一局棋，他要下出不一樣的殺法。`,
] : [
`前世的最後一幕，是${prevTitle}的輝煌。${name}站在諸天之巔回望來路：${rival}的羞辱、一次次搬來的靠山、最後望塵莫及的背影，全成了登天路上的墊腳石。該贏的都贏了，該碾壓的都碾壓了。\n可同一條路走到盡頭，剩下的只有無聊。${treasureLine}\n於是他親手推開了輪迴之門——這一次不重走舊路，他要換一個人生，換一副劇本，再登一次絕巔。`,
`「${prevTitle}」——這是前世天道親自為${name}刻下的稱號。那一世他碾過${rival}，碾過所有看不起他的人，站到了再也沒有對手的位置。\n絕巔之上，風景很好，就是太安靜。${treasureLine}\n${name}轉身踏進輪迴，連頭都沒回：舊人生已經通關，新的人生，才剛要開局。`,
]);
const act2 = pick(mode === "original" ? [
`輪迴之門在身後合攏，時光開始倒流。諸天的星辰一顆顆熄滅又重燃，${name}的修為如退潮般散去，境界一層層剝落——可記憶一點沒少：誰會背叛、哪裡有機緣、哪一天大難臨頭，他全記得清清楚楚。\n倒流的盡頭，是十六歲那年的清晨。同樣的出身「${origin}」，同樣的「${systemType}」即將覺醒，連宿敵都是同一個人：${rival}。只是這一次，劇本他背過了。`,
`天旋地轉間，${name}墜回十六歲。修為散盡，境界歸零，唯獨魂裡的東西一樣不少：前世「${prevTitle}」的全部記憶，還有那件跟著他回來的底牌。\n「${origin}」的人生在等他重走一遍，「${systemType}」的覺醒如前世一般準時，${rival}也還是那個${rival}——口頭禪、標誌動作、靠山底牌，他閉著眼都數得出來。好戲重演，結局改寫。`,
] : [
`孟婆湯端到面前，${name}看都沒看就推開了。記憶是他這一世最大的本錢，誰也別想洗掉。輪迴的洪流捲著他的靈魂墜向凡塵，修為散盡、境界歸零，唯獨前世「${prevTitle}」的輝煌還在魂裡發燙。\n投胎的方向逐漸清晰——「${origin}」。名字未改，天道都懶得改，也改不了：還是${name}，還是那個靈魂，只是命運換了劇本，「${systemType}」的氣息已在丹田深處蠢蠢欲動。`,
`輪迴的洪流裡，${name}把前世的記憶抱得死緊。${rival}的臉、登天的路、絕巔的風——一樣都不許忘。修為如退潮般散去，靈魂墜向一個全新的出身：「${origin}」。\n名字沿用不改，人生卻從零開始。十六歲這年，前世記憶將逐漸甦醒，「${systemType}」也會如約綁定。第${lifeNo}世，新的人生，舊的靈魂——這一世的爽法，由他重新選。`,
]);
const act3 = mode === "original" ? pick([
`${name}睜開眼。十六歲的房間，十六歲的低谷，「${origin}」的屈辱原封不動——換作旁人早已崩潰，他卻只覺得親切。\n門外傳來${rival}的聲音，還是前世那副輕蔑模樣。可這一次她/他腳步頓了頓，莫名覺得眼前的人眼熟得心悸，像在哪一世被他碾壓過，嘴上更兇掩飾心虛：「你、你看什麼看！」\n${name}微微一笑，擦肩而過。第${lifeNo}世，原身重生——這一世，他不會再輸。腦海中「叮」的一聲，「${systemType}」如約而至。`,
`清晨的光落在臉上，${name}坐起身，十六歲的身體輕得不像話，丹田裡卻金光驟亮——「${systemType}」覺醒在即，一分不差。\n他推門而出，正撞上${rival}迎面走來。前世的羞辱、靠山、底牌，他全算得清清楚楚；${rival}被他看得心裡發毛，那點模糊的前世記憶讓她/他本能地怕他，又說不上為什麼。\n${name}理了理衣袍。第${lifeNo}世，好戲重演——這一次，他要贏得比前世更快、更狠、更爽。耳邊「叮」的一聲，命運的齒輪再次轉動。`,
]) : `${originPrologue}\n第${lifeNo}世，${name}以「${origin}」的身分睜開眼，前世「${prevTitle}」的記憶在魂裡甦醒。腦海中「叮」的一聲——「${systemType}」，綁定在即。`;
return [
{ kicker: "第一幕", title: "前世落幕", body: act1 },
{ kicker: "第二幕", title: "輪迴", body: act2 },
{ kicker: "第三幕", title: mode === "original" ? "原身睜眼" : "新身睜眼", body: act3 },
];
}

// 宿敵出場結算：被打臉+1、外援升級、境界下限緩升、排下次回歸；跟不上就退場換代，新宿敵下集登場
function settleRivalAppearance(state: GameState, inArc = false): string | null {
const r = state.rival;
if (!r) return null;
// 最後登場判定須在打臉次數+1 前算，與生成時提示詞一致
const finalAppearance = isRivalFinalAppearance(state);
r.faceSlaps += 1;
r.lastReturnTurn = state.turn;
const def = RIVAL_DEFS[r.archetype];
r.aidTier = Math.min(r.faceSlaps + (r.faceSlaps >= 3 ? 1 : 0), (def?.aids.length ?? 6) - 1); // 靠山升級加速
r.nextAid = def?.aids[r.aidTier] ?? "更強的外援";
// 宿敵也在苦修：每次回歸進一層，下限隨主角大境界緩升；目標差距浮動
// （落後 4-13 層隨機，差幾層到一境多），境界只升不降、上限落後主角至少兩層。
// 跳升 3 層以上必有速成理由（靠山灌頂/嗑藥），下次回歸劇情交代根基虛浮。
const realmBefore = r.realmIdx;
if (!finalAppearance) r.realmIdx += 1; // 最後登場境界停滯，不再追趕
syncRivalRealm(state);
const targetIdx = state.realmIdx - rand(4, 13);
if (!finalAppearance && targetIdx > r.realmIdx) r.realmIdx = targetIdx;
if (state.realmIdx >= 3) r.realmIdx = Math.min(r.realmIdx, state.realmIdx - 2);
r.realmIdx = Math.max(r.realmIdx, realmBefore);
r.boostReason = r.realmIdx - realmBefore >= 3 ? rivalBoostReason(state) : "";
r.realmIdx = Math.max(0, r.realmIdx);
r.mood = finalAppearance ? "仰望" : rivalMoodFor(r, rivalGap(state));
// 事件密度預算：宿敵獨立出場約每 3-4 集（舊版每 2 集太密、擠掉日常集）；
 // 撞上大事件連戰時融入敵方陣營出場、不另佔集（見 rivalInstruction 陣營版），
 // 結算後下次回歸排在決戰後至少 2 集，不連環刷臉。
const intervals = [3, 3, 4].filter((n) => n !== r.lastInterval);
const interval = pick(intervals.length ? intervals : [3, 4]);
r.lastInterval = interval;
r.nextReturnTurn = state.turn + interval;
const arcWin = arcWindow(state);
// 已在連戰中融入出場者：下次回歸排決戰後；尚未出場而排程落入未來連戰者不推——
// 到時融入敵方陣營出場（不另佔集），不是順延消失
if (inArc && arcWin && r.nextReturnTurn <= arcWin.finale + 1) r.nextReturnTurn = arcWin.finale + 3;
const gap = rivalGap(state);
let note = inArc
? `🤡 宿敵「${r.name}」混在敵方陣營放話助陣，被你連陣營一起當眾打臉，望著你的背影咬牙退場——不另佔一集，連戰照打`
: `🤡 宿敵「${r.name}」又被當眾打臉${r.boostReason ? "，速成的根基被你一眼看穿" : ""}，望著你的背影咬牙退場——她/他還會帶著更強的靠山回來送臉`;
const stageOutgrown = majorOf(state.realmIdx) > rivalStageMaxMajor(r.archetype);
if (gap >= 18 || r.faceSlaps >= 6 || stageOutgrown || finalAppearance) {
// 徹底跟不上：轉為仰望者退場，換新舞台宿敵接棒刷臉
state.pastRivals = [`${r.name}（${r.archetype}・被打臉 ${r.faceSlaps} 次・望塵莫及退場）`, ...state.pastRivals].slice(0, 6);
const next = makeRival(state, r.generation + 1);
state.rival = next;
note = `🤡 宿敵「${r.name}」境界停滯、望塵莫及，悔恨交加黯然退場，此後只剩仰望；新宿敵「${next.name}」已盯上你`;
}
return note;
}

// ---------- 機緣互動原型：拍賣會排程 ----------
// 提前兩集預告門檻讓玩家存錢；軟門檻：錢不夠也能進場，輸了走搶奪/安慰獎勵不卡主線。
// 專屬寶物＝被動技能形態：抽卡池抽不到、不佔背包、不用使用，獲得即永久生效，
// 唯一不可重複（已收集者不再出現在拍賣/賭石獎池）。搶奪到手效果減半。
type PassiveKind = "power" | "cult" | "stones" | "rep" | "pity";
interface ExclusiveDef {
name: string; type: ItemType; rarity: Rarity; desc: string; source: string;
passiveKind: PassiveKind; passiveValue: number; passiveLabel: string;
}
const AUCTION_EXCLUSIVE: ExclusiveDef[] = [
{ name: "萬寶樓玲瓏塔", type: "法寶", rarity: "寶品", desc: "萬寶樓鎮樓之寶，塔影所至眾人仰望。", source: "拍賣會限定", passiveKind: "rep", passiveValue: 15, passiveLabel: "聲望收益 +15%" },
{ name: "天機競拍令", type: "法寶", rarity: "寶品", desc: "持令者天機眷顧，機緣更易砸臉。", source: "拍賣會限定", passiveKind: "pity", passiveValue: 5, passiveLabel: "抽卡保底縮短 5 抽" },
{ name: "落錘定音鼓", type: "法寶", rarity: "仙品", desc: "一錘定音，鼓聲震懾群雄。", source: "拍賣會限定", passiveKind: "power", passiveValue: 10, passiveLabel: "戰力 +10%" },
{ name: "聚寶金蟾", type: "靈寵", rarity: "仙品", desc: "口銜銅錢，只進不出，財源滾滾。", source: "拍賣會限定", passiveKind: "stones", passiveValue: 15, passiveLabel: "靈石收益 +15%" },
{ name: "乾坤拍賣槌", type: "法寶", rarity: "神品", desc: "一槌落下，乾坤定價，威壓全場。", source: "拍賣會限定", passiveKind: "power", passiveValue: 15, passiveLabel: "戰力 +15%" },
];
const STONE_EXCLUSIVE: ExclusiveDef[] = [
{ name: "帝王綠靈髓", type: "法寶", rarity: "寶品", desc: "賭石切出的帝王綠，靈髓滋養經脈。", source: "賭石限定", passiveKind: "cult", passiveValue: 10, passiveLabel: "修為收益 +10%" },
{ name: "血玉髓心", type: "法寶", rarity: "寶品", desc: "石心藏血玉，溫潤如心跳，氣血奔湧。", source: "賭石限定", passiveKind: "power", passiveValue: 5, passiveLabel: "戰力 +5%" },
{ name: "紫羅蘭玉魄", type: "功法", rarity: "仙品", desc: "玉魄化訣，紫氣東來，悟性大增。", source: "賭石限定", passiveKind: "cult", passiveValue: 15, passiveLabel: "修為收益 +15%" },
{ name: "龍石種翡翠心", type: "法寶", rarity: "仙品", desc: "傳說中的龍石種，切漲者財運加身。", source: "賭石限定", passiveKind: "stones", passiveValue: 10, passiveLabel: "靈石收益 +10%" },
];
const EXCLUSIVE_ALL = [...AUCTION_EXCLUSIVE, ...STONE_EXCLUSIVE];
// ---------- 神器/靈寵進化路線 ----------
// 寶品以上法寶/功法/靈寵（含專屬被動寶物）各有三段進化鏈：形態名、描述、
// 專屬台詞、進化材料、每階加成全寫死在鏈表。材料只由大事件決戰掉落
// （見 applyTurn 決戰結算），抽卡/商店/分解都拿不到，杜絕刷取；
// 一階耗 1 件主材料，二階耗主材料＋核心（靈寵龍珠、法寶/功法主材料 x2）。
// 進化只加不減：等級/詞綴保留、耐久上限提升並補滿、必覺醒一條詞綴；
// 戰力倍率 x1.15/x1.32 且硬夾不破品級階梯（見 effPower）。
type EvoMaterialKind = "blood" | "dragonPearl" | "spiritShard" | "daoShard";
const EVO_MATERIALS: Record<EvoMaterialKind, { label: string; icon: string; desc: string }> = {
blood: { label: "神獸精血", icon: "🩸", desc: "大事件決戰斬落的獸王精血，靈寵吞服進化" },
dragonPearl: { label: "龍珠", icon: "🔮", desc: "神獸二段進化的核心，決戰戰利品中最珍貴的一件" },
spiritShard: { label: "器靈碎片", icon: "✦", desc: "法寶器靈甦醒的碎片，決戰後從戰場殘器中凝出" },
daoShard: { label: "道韻碎片", icon: "☯", desc: "傳承核心崩出的大道碎片，功法進化的引子" },
};
type EvoBonusKind = "cult" | "stones" | "rep" | "luck";
interface EvoForm { name: string; desc: string; line: string }
interface EvoChain {
baseName: string; type: string; rarity: string; icon: string;
material: EvoMaterialKind; bonusKind: EvoBonusKind; bonusPerStage: number;
forms: [EvoForm, EvoForm, EvoForm];
}
const EVO_CHAINS: EvoChain[] = [
// 靈寵：吃神獸精血進化，二段要龍珠
{ baseName: "雷紋豹", type: "靈寵", rarity: "寶品", icon: "🐆", material: "blood", bonusKind: "rep", bonusPerStage: 4, forms: [
{ name: "雷紋豹", desc: "快如閃電，吼聲帶雷，戰力加成。", line: "雷紋豹低吼一聲，爪下電弧竄動，只等你一聲令下。" },
{ name: "紫電豹王", desc: "吞服精血後雷紋轉紫，速度快到留下殘影，群獸退避。", line: "紫電豹王仰天長嘯，紫雷纏身——圍觀者只看見一道紫光掠過。" },
{ name: "九霄雷豹皇", desc: "引九霄神雷淬體的豹皇，一吼震碎雲層，雷法親兒子。", line: "九霄雷豹皇踏空而立，九道紫雷垂落如簾，對手腿先軟了三分。" } ] },
{ baseName: "青鸞幼鳥", type: "靈寵", rarity: "寶品", icon: "🦚", material: "blood", bonusKind: "luck", bonusPerStage: 1, forms: [
{ name: "青鸞幼鳥", desc: "祥瑞青鸞，御風而行，戰力加成。", line: "青鸞幼鳥落在你肩頭，啾鳴清越，祥瑞之氣繞身不散。" },
{ name: "青鸞", desc: "羽翼豐滿的成年青鸞，青羽流光，所過之處百鳥朝鳳。", line: "青鸞展翅，青羽如雨灑落，全場靈鳥齊齊低頭——祥瑞認主，誰敢不服？" },
{ name: "上古青鸞", desc: "返祖的上古神鳥，一翅扇出九天罡風，祥瑞化作天威。", line: "上古青鸞一聲長鳴，天邊霞光萬丈，對手的手抖得握不住法器。" } ] },
{ baseName: "麒麟幼獸", type: "靈寵", rarity: "仙品", icon: "🦄", material: "blood", bonusKind: "luck", bonusPerStage: 1, forms: [
{ name: "麒麟幼獸", desc: "祥瑞之獸，氣運加身，戰力大增。", line: "麒麟幼獸蹭了蹭你的手心，祥雲自生，氣運肉眼可見地往你身上匯。" },
{ name: "瑞麒麟", desc: "成年瑞獸，踏雲而行，邪祟退散，福澤綿延。", line: "瑞麒麟踏雲而至，祥光普照——剛才還叫囂的對手，氣運先被壓沒了。" },
{ name: "始麒麟", desc: "麒麟一族的始祖血脈覺醒，萬獸之王，鎮壓一切邪祟。", line: "始麒麟睜開雙眼，萬獸齊跪。對手喃喃道：「這……這是始祖血脈？」" } ] },
{ baseName: "祖龍幼崽", type: "靈寵", rarity: "神品", icon: "🐉", material: "blood", bonusKind: "rep", bonusPerStage: 5, forms: [
{ name: "祖龍幼崽", desc: "龍族始祖的血脈，萬獸臣服。", line: "祖龍幼崽盤在你腕上打了個哈欠，龍威一閃，滿場靈獸齊齊趴下。" },
{ name: "真龍", desc: "吞服精血化形成真龍，騰雲駕霧，龍吟震九霄。", line: "真龍騰空而起，龍吟震得山門牌匾嗡嗡作響——對手仰著頭，話都說不利索了。" },
{ name: "祖龍", desc: "龍族始祖完全體，一爪裂天，萬龍朝拜，天道都要給三分面子。", line: "祖龍睜眼，天地變色。圍觀者跪了一地：「祖……祖龍現世了！」" } ] },
// 法寶：器靈碎片喚醒器靈
{ baseName: "紫金葫蘆", type: "法寶", rarity: "寶品", icon: "🏺", material: "spiritShard", bonusKind: "luck", bonusPerStage: 1, forms: [
{ name: "紫金葫蘆", desc: "叫你一聲，你敢答應嗎？", line: "你晃了晃紫金葫蘆，笑問：「叫你一聲，你敢答應嗎？」對手臉色驟變。" },
{ name: "紫金仙葫", desc: "器靈甦醒的仙葫，收人煉丹兩不誤，葫口自成小天地。", line: "紫金仙葫的器靈探出頭來，奶聲奶氣道：「主人，這個也收嗎？」" },
{ name: "斬仙葫蘆", desc: "傳說中的斬仙飛刀本體，葫口一開，仙人也要低頭。", line: "斬仙葫蘆口吐白光，一句「請寶貝轉身」，全場倒吸一口涼氣。" } ] },
{ baseName: "聚寶盆（仿）", type: "法寶", rarity: "寶品", icon: "🪙", material: "spiritShard", bonusKind: "stones", bonusPerStage: 4, forms: [
{ name: "聚寶盆（仿）", desc: "每日複製少許靈石，細水長流。", line: "聚寶盆（仿）叮噹作響，又複製出一把靈石，圍觀者眼睛都直了。" },
{ name: "小聚寶盆", desc: "仿品生出器靈，複製效率翻倍，錢生錢的速度肉眼可見。", line: "小聚寶盆的器靈抱著靈石打滾：「主人主人，今天又賺啦！」" },
{ name: "萬寶聚寶盆", desc: "仿品逆襲成真品，盆中自生萬寶，財運滔天。", line: "萬寶聚寶盆寶光沖霄，靈石如雨落下——對手看得道心都動搖了。" } ] },
{ baseName: "聚寶盆", type: "法寶", rarity: "寶品", icon: "🪙", material: "spiritShard", bonusKind: "stones", bonusPerStage: 5, forms: [
{ name: "聚寶盆", desc: "祭出複製資源，錢生錢。", line: "你祭出聚寶盆，靈石嘩啦啦複製出來，對手的眼睛紅得滴血。" },
{ name: "聚寶金盆", desc: "器靈甦醒，金盆生財，複製的靈石帶著淡淡寶光。", line: "聚寶金盆的器靈坐在盆沿晃腳：「主人，錢這種東西，越花越多哦。」" },
{ name: "聚寶神盆", desc: "盆中自成財運大道，靈石生生不息，富可敵宗門。", line: "聚寶神盆一出，整條坊市的財運都往你身上匯，商人們齊齊行禮。" } ] },
{ baseName: "誅仙劍胚", type: "法寶", rarity: "仙品", icon: "🗡️", material: "spiritShard", bonusKind: "rep", bonusPerStage: 5, forms: [
{ name: "誅仙劍胚", desc: "殺伐之氣沖霄，未成形已令群仙膽寒。", line: "誅仙劍胚嗡鳴震顫，殺伐之氣溢出，對手的法器先裂了道紋。" },
{ name: "誅仙劍", desc: "劍胚開鋒成劍，器靈化作冷面劍靈，一劍出，群仙退避。", line: "劍靈立於劍尖，冷冷道：「此劍一出，必見血。」全場噤聲。" },
{ name: "誅仙劍陣", desc: "一劍化四劍成陣，誅仙劍陣再現，非四聖不可破。", line: "四劍懸空成陣，殺氣凝成實質——對手撲通跪下：「我認輸！」" } ] },
{ baseName: "山河社稷圖", type: "法寶", rarity: "仙品", icon: "🗺️", material: "spiritShard", bonusKind: "cult", bonusPerStage: 5, forms: [
{ name: "山河社稷圖", desc: "圖中自成一界，種田修煉兩不誤。", line: "山河社稷圖展開，山川河流躍然紙上，對手看得目瞪口呆。" },
{ name: "山河社稷界", desc: "圖中世界化虛為實，靈田千畝，修煉一日抵外界十日。", line: "圖中世界的器靈捧著靈果迎出來：「主人，界內靈氣又濃了三分。」" },
{ name: "洪荒山河圖", desc: "圖中重演洪荒山河，鎮壓氣運，收人困敵無往不利。", line: "洪荒山河圖一卷，對手的攻勢如泥牛入海，連人帶法器被收進圖中。" } ] },
{ baseName: "東皇鐘", type: "法寶", rarity: "神品", icon: "🔔", material: "spiritShard", bonusKind: "rep", bonusPerStage: 5, forms: [
{ name: "東皇鐘", desc: "鎮壓鴻蒙，萬法不侵。", line: "東皇鐘懸於你頭頂，鐘聲一響，萬法退散，對手攻勢盡數化作虛無。" },
{ name: "東皇古鐘", desc: "器靈甦醒的古鐘，鐘身浮現上古銘文，鎮壓時空。", line: "古鐘器靈的聲音如洪鐘大呂：「吾主在此，誰敢放肆？」" },
{ name: "混沌東皇鐘", desc: "混沌至寶完全體，一鐘鎮混沌，諸天萬界都要給面子。", line: "混沌東皇鐘輕輕一震，整片虛空凝固——對手連逃跑都做不到。" } ] },
{ baseName: "造化玉碟碎片", type: "法寶", rarity: "神品", icon: "💠", material: "spiritShard", bonusKind: "cult", bonusPerStage: 5, forms: [
{ name: "造化玉碟碎片", desc: "蘊含三千大道的一角。", line: "造化玉碟碎片在你掌心流轉，大道之音隱隱，對手聽得頭皮發麻。" },
{ name: "造化玉碟（殘）", desc: "碎片補全大半，三千大道顯化大半，悟性暴漲。", line: "殘碟之上大道符文流轉，你隨手一指，便是對手苦修百年的招式。" },
{ name: "造化玉碟", desc: "完整的造化玉碟，三千大道盡在掌中，鴻鈞見了都要行禮。", line: "造化玉碟圓滿，三千大道齊鳴——天道都為你讓開了一條路。" } ] },
{ baseName: "無主秘境寶圖", type: "法寶", rarity: "寶品", icon: "🧭", material: "spiritShard", bonusKind: "luck", bonusPerStage: 1, forms: [
{ name: "無主秘境寶圖", desc: "散修前輩遺留，秘境機緣指路。", line: "秘境寶圖在你懷中微微發燙，機緣的方向清晰無比。" },
{ name: "上古秘境圖", desc: "寶圖器靈甦醒，自動標記秘境寶藏與機關，探寶如逛自家後院。", line: "寶圖器靈跳出來指路：「主人左邊，左邊有寶貝！」" },
{ name: "混沌秘境圖", desc: "圖上標記著混沌海深處的無主秘境，機緣砸臉躲都躲不掉。", line: "混沌秘境圖寶光大盛，新的機緣坐標浮現——圍觀者羨慕得眼睛發紅。" } ] },
// 功法：道韻碎片補全傳承
{ baseName: "九轉玄功殘篇", type: "功法", rarity: "寶品", icon: "☯", material: "daoShard", bonusKind: "cult", bonusPerStage: 4, forms: [
{ name: "九轉玄功殘篇", desc: "肉身成聖之路的開端。", line: "你運轉九轉玄功殘篇，肉身泛起寶光，硬接對手一擊紋絲不動。" },
{ name: "九轉玄功", desc: "殘篇補全，九轉功成，肉身堪比法寶。", line: "九轉玄功運轉到極致，你徒手捏碎對手的法器：「就這？」" },
{ name: "盤古真身訣", desc: "玄功圓滿返祖盤古真身，力之極致，一拳開山。", line: "盤古真身虛影浮現，你一拳轟出，山門石階寸寸龜裂。" } ] },
{ baseName: "大衍神訣", type: "功法", rarity: "寶品", icon: "🔮", material: "daoShard", bonusKind: "cult", bonusPerStage: 4, forms: [
{ name: "大衍神訣", desc: "神識強大，料敵先機。", line: "大衍神訣運轉，對手的每一步都在你神識中無所遁形。" },
{ name: "大衍神訣・大成", desc: "神識化形，推演天機，料敵先機於千里之外。", line: "你閉著眼側身，恰好避開偷襲：「你的招式，我三天前就推演到了。」" },
{ name: "大衍天機訣", desc: "窺探天機的無上法門，吉凶禍福盡在掌握。", line: "大衍天機訣一轉，你淡淡道：「你今日，諸事不宜。」對手臉色慘白。" } ] },
{ baseName: "太上忘情錄", type: "功法", rarity: "仙品", icon: "📜", material: "daoShard", bonusKind: "cult", bonusPerStage: 5, forms: [
{ name: "太上忘情錄", desc: "太上忘情，近乎道。", line: "你眼神淡漠如天道，對手的挑釁如清風拂山崗。" },
{ name: "太上忘情錄・真解", desc: "真解補全，忘情而不絕情，道心圓融無缺。", line: "你抬手之間道韻天成，對手的心魔先被你的道心壓垮了。" },
{ name: "太上道祖真經", desc: "道祖親傳真經，一言一行皆是大道法則。", line: "你開口吐出一個「鎮」字，天地法則應聲而動，全場跪伏。" } ] },
{ baseName: "盤古開天訣", type: "功法", rarity: "神品", icon: "🪓", material: "daoShard", bonusKind: "cult", bonusPerStage: 5, forms: [
{ name: "盤古開天訣", desc: "一斧開天，力之極致。", line: "你虛握開天斧，斧意沖霄，對手連退十步才穩住身形。" },
{ name: "盤古開天訣・真解", desc: "真解補全，開天斧意凝成實質，一斧分清濁。", line: "一斧劈下，清濁分明——對手的護山大陣如紙糊一般裂開。" },
{ name: "開天闢地訣", desc: "盤古開天闢地的完整傳承，一訣出，天地重開。", line: "開天闢地訣運轉，虛空被劈開一道縫，混沌之氣倒灌，全場失聲。" } ] },
{ baseName: "血魔噬天訣", type: "功法", rarity: "寶品", icon: "🩸", material: "daoShard", bonusKind: "rep", bonusPerStage: 4, forms: [
{ name: "血魔噬天訣", desc: "魔功，煉魂奪寶，越戰越強。", line: "血魔噬天訣運轉，血氣如龍，對手的氣血先被你吸走三分。" },
{ name: "血魔噬天訣・大成", desc: "魔功大成，血海滔天，煉魂奪寶無往不利。", line: "血海翻湧，你立於血浪之巔：「你的魂魄，我收下了。」" },
{ name: "噬天魔功", desc: "噬天噬地噬萬物，魔道至高傳承，正派聞之色變。", line: "噬天魔功一出，連天光都被吞沒——追殺你的正派長老轉身就逃。" } ] },
// 專屬被動寶物：進化後被動值每階 +25%（形態名顯示在寶物牆）
{ baseName: "萬寶樓玲瓏塔", type: "法寶", rarity: "寶品", icon: "🗼", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: [
{ name: "萬寶樓玲瓏塔", desc: "萬寶樓鎮樓之寶，塔影所至眾人仰望。", line: "玲瓏塔影投下，坊間議論紛紛，你的名聲又漲了一截。" },
{ name: "玲瓏寶塔", desc: "器靈甦醒的寶塔，塔光所至，名聲傳得更遠。", line: "玲瓏寶塔的器靈在塔頂招手：「主人主人，今天又有好多人誇你！」" },
{ name: "萬寶玲瓏仙塔", desc: "仙塔鎮壓氣運，名聲如日中天，諸天皆知你的名號。", line: "仙塔光芒萬丈，連上界使者都駐足仰望：「此子名聲，竟已傳到上界。」" } ] },
{ baseName: "天機競拍令", type: "法寶", rarity: "寶品", icon: "🪙", material: "spiritShard", bonusKind: "luck", bonusPerStage: 0, forms: [
{ name: "天機競拍令", desc: "持令者天機眷顧，機緣更易砸臉。", line: "天機競拍令微微發燙，機緣的氣息又濃了三分。" },
{ name: "天機令", desc: "器靈甦醒的天機令，機緣砸臉的頻率明顯變高。", line: "天機令的器靈掐指一算：「主人，三步之內必有機緣。」" },
{ name: "天機神令", desc: "天機盡在令中，機緣排著隊往你身上砸。", line: "天機神令一出，天邊霞光萬道——又一場機緣主動找上門來。" } ] },
{ baseName: "落錘定音鼓", type: "法寶", rarity: "仙品", icon: "🥁", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: [
{ name: "落錘定音鼓", desc: "一錘定音，鼓聲震懾群雄。", line: "落錘定音鼓無風自鳴，鼓聲震得對手心神搖曳。" },
{ name: "定音戰鼓", desc: "器靈甦醒的戰鼓，鼓聲化作戰意加持，越戰越勇。", line: "戰鼓器靈擂鼓助威：「主人，敲死他！」鼓聲如雷，全場沸騰。" },
{ name: "落錘定音神鼓", desc: "神鼓一響，天地定音，群雄俯首。", line: "神鼓三響，對手的法器應聲而碎，跪地求饒。" } ] },
{ baseName: "聚寶金蟾", type: "靈寵", rarity: "仙品", icon: "🐸", material: "blood", bonusKind: "stones", bonusPerStage: 0, forms: [
{ name: "聚寶金蟾", desc: "口銜銅錢，只進不出，財源滾滾。", line: "聚寶金蟾呱呱叫了兩聲，懷裡的靈石又多了幾塊。" },
{ name: "聚寶金蟾王", desc: "吞服精血的蟾王，口銜金錢如流水，財運更旺。", line: "金蟾王張口一吐，靈石嘩啦啦堆成小山，圍觀者眼睛都直了。" },
{ name: "招財神蟾", desc: "神蟾鎮宅招財，靈石生生不息，富可敵國。", line: "招財神蟾蹲在你肩頭，整條坊市的財運都往你身上匯。" } ] },
{ baseName: "乾坤拍賣槌", type: "法寶", rarity: "神品", icon: "🔨", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: [
{ name: "乾坤拍賣槌", desc: "一槌落下，乾坤定價，威壓全場。", line: "乾坤拍賣槌虛影浮現，一槌落下，對手的氣勢被當場定住。" },
{ name: "乾坤定價槌", desc: "器靈甦醒的神槌，一槌定乾坤，威壓更盛。", line: "神槌器靈敲了敲掌心：「主人，這個對手，定價一文不值。」" },
{ name: "乾坤神槌", desc: "神槌落處，乾坤改寫，諸天拍賣行都要供著你。", line: "乾坤神槌一落，天地法則都被敲得改了價——對手當場跪伏。" } ] },
{ baseName: "帝王綠靈髓", type: "法寶", rarity: "寶品", icon: "💚", material: "spiritShard", bonusKind: "cult", bonusPerStage: 0, forms: [
{ name: "帝王綠靈髓", desc: "賭石切出的帝王綠，靈髓滋養經脈。", line: "帝王綠靈髓貼身溫潤，經脈中的靈氣運轉快了三分。" },
{ name: "帝王綠玉髓", desc: "器靈甦醒的玉髓，靈氣滋養更盛，修煉事半功倍。", line: "玉髓器靈化作綠光繞你一圈：「主人，經脈又拓寬啦！」" },
{ name: "帝王綠神髓", desc: "神髓滋養，靈氣如泉湧，修煉速度再上層樓。", line: "神髓光芒大盛，你盤膝之處靈氣成漩，圍觀者羨慕得眼睛發紅。" } ] },
{ baseName: "血玉髓心", type: "法寶", rarity: "寶品", icon: "❤️", material: "spiritShard", bonusKind: "rep", bonusPerStage: 0, forms: [
{ name: "血玉髓心", desc: "石心藏血玉，溫潤如心跳，氣血奔湧。", line: "血玉髓心與你的心跳同頻，氣血奔湧如潮。" },
{ name: "血玉靈心", desc: "器靈甦醒的靈心，氣血加持更盛，戰意滔天。", line: "血玉靈心怦怦跳動，你的戰意被點燃到極致。" },
{ name: "血玉神心", desc: "神心鎮體，氣血如龍，戰力再漲一截。", line: "血玉神心光芒大盛，你身後浮現血氣長龍，對手連退十步。" } ] },
{ baseName: "紫羅蘭玉魄", type: "功法", rarity: "仙品", icon: "💜", material: "daoShard", bonusKind: "cult", bonusPerStage: 0, forms: [
{ name: "紫羅蘭玉魄", desc: "玉魄化訣，紫氣東來，悟性大增。", line: "紫羅蘭玉魄紫氣繚繞，你的悟性肉眼可見地提升。" },
{ name: "紫羅蘭玉魂", desc: "玉魄凝魂，紫氣更盛，悟道如喝水。", line: "玉魂在你識海中誦經，你隨手一招便是頓悟級的理解。" },
{ name: "紫氣玉魄神訣", desc: "紫氣東來三萬里，悟性通神，功法一看就會。", line: "紫氣東來，你看一眼對手的功法便學會了——還改得更強。" } ] },
{ baseName: "龍石種翡翠心", type: "法寶", rarity: "仙品", icon: "🐉", material: "spiritShard", bonusKind: "stones", bonusPerStage: 0, forms: [
{ name: "龍石種翡翠心", desc: "傳說中的龍石種，切漲者財運加身。", line: "龍石種翡翠心寶光流轉，財運悄悄往你身上匯。" },
{ name: "龍石翡翠心", desc: "器靈甦醒的翡翠心，財運更旺，靈石越花越多。", line: "翡翠心器靈抱著靈石打滾：「主人主人，錢又自己跑來啦！」" },
{ name: "龍石神翡翠心", desc: "神翡翠鎮壓財運，靈石生生不息。", line: "神翡翠心光芒萬丈，坊市商人們齊齊向你行禮——財神爺本尊。" } ] },
];
const EVO_CHAIN_MAP = new Map(EVO_CHAINS.map((c) => [c.baseName, c]));
// 宗門鎮派功法是動態名（劍宗鎮派功法…），鏈表即時生成
function evoChainFor(baseName: string): EvoChain | null {
const hit = EVO_CHAIN_MAP.get(baseName);
if (hit) return hit;
if (baseName.endsWith("鎮派功法")) {
const sect = baseName.slice(0, -4);
return {
baseName, type: "功法", rarity: "寶品", icon: "🏯", material: "daoShard",
bonusKind: "cult", bonusPerStage: 4,
forms: [
{ name: baseName, desc: `${sect}拜師禮包，長老親傳。`, line: `你運轉${baseName}，${sect}的招式行雲流水，長老們頻頻點頭。` },
{ name: `${sect}鎮派真訣`, desc: `道韻補全的${sect}真訣，招式威力大增。`, line: `${sect}鎮派真訣一出，滿場弟子齊齊起身行禮。` },
{ name: `${sect}開派祖師真傳`, desc: `${sect}開派祖師的完整傳承，宗門上下奉你為傳人。`, line: `祖師真傳顯化，${sect}護山大陣都為你嗡鳴——宗主親自迎出山門。` },
],
};
}
return null;
}
// 形態名反查本名（舊存檔/重複獲得時認身分）
const EVO_FORM_TO_BASE = new Map<string, { baseName: string; stage: number }>();
for (const c of EVO_CHAINS) c.forms.forEach((f, stage) => {
if (stage > 0) EVO_FORM_TO_BASE.set(f.name, { baseName: c.baseName, stage });
});
const evoEligible = (i: { type: string; rarity: string }) =>
isDurable(i.type) && (i.rarity === "寶品" || i.rarity === "仙品" || i.rarity === "神品");
const evoStageOf = (i: { evoStage?: number }) => Math.min(Math.max(Math.round(i.evoStage ?? 0), 0), 2);
// 進化成本：一階 1 件主材料；二階主材料＋核心（靈寵龍珠、其餘主材料再 1 件）
function evoCost(chain: EvoChain, stage: number): { kind: EvoMaterialKind; count: number }[] {
if (stage >= 2) return [];
if (stage === 0) return [{ kind: chain.material, count: 1 }];
return chain.material === "blood"
? [{ kind: "blood", count: 1 }, { kind: "dragonPearl", count: 1 }]
: [{ kind: chain.material, count: 2 }];
}
const evoCostLabel = (cost: { kind: EvoMaterialKind; count: number }[]) =>
cost.map((c) => `${EVO_MATERIALS[c.kind].icon}${EVO_MATERIALS[c.kind].label} x${c.count}`).join("＋");
function evoBonusLabel(chain: EvoChain, stage: number): string {
if (stage <= 0) return "";
const v = chain.bonusPerStage * stage;
if (v <= 0) return `被動值 +${stage * 25}%`;
if (chain.bonusKind === "luck") return `每集氣運 +${v}`;
const label = chain.bonusKind === "cult" ? "修為收益" : chain.bonusKind === "stones" ? "靈石收益" : "聲望收益";
return `${label} +${v}%`;
}
// 進化加成全域夾限（損壞待修不生效，與詞綴一致）：防多件進化疊加雪崩經濟
function evoTotals(state: GameState): { cult: number; stones: number; rep: number; luck: number } {
const totals = { cult: 0, stones: 0, rep: 0, luck: 0 };
for (const item of state.inventory) {
const stage = evoStageOf(item);
if (stage <= 0 || isBroken(item)) continue;
const chain = evoChainFor(item.baseName || item.name);
if (!chain) continue;
totals[chain.bonusKind] += chain.bonusPerStage * stage;
}
totals.cult = Math.min(10, totals.cult);
totals.stones = Math.min(10, totals.stones);
totals.rep = Math.min(8, totals.rep);
totals.luck = Math.min(3, totals.luck);
return totals;
}
interface EvoCandidate {
kind: "item" | "passive"; id: string; baseName: string; formName: string;
stage: number; rarity: string; type: string; chain: EvoChain; power: number;
}
function evoCandidates(state: GameState): EvoCandidate[] {
const out: EvoCandidate[] = [];
for (const item of state.inventory) {
if (!evoEligible(item)) continue;
const chain = evoChainFor(item.baseName || item.name);
const stage = evoStageOf(item);
if (!chain || stage >= 2) continue;
out.push({ kind: "item", id: item.id, baseName: chain.baseName, formName: item.name,
stage, rarity: item.rarity, type: item.type, chain, power: effPower(item) });
}
for (const entry of state.protoCollection) {
const chain = evoChainFor(entry.name);
const stage = evoStageOf(entry);
if (!chain || stage >= 2) continue;
const def = EXCLUSIVE_ALL.find((d) => d.name === entry.name);
out.push({ kind: "passive", id: entry.name, baseName: chain.baseName,
formName: chain.forms[stage]?.name ?? entry.name,
stage, rarity: def?.rarity ?? chain.rarity, type: def?.type ?? chain.type,
chain, power: (def?.passiveValue ?? 0) * 10 });
}
const rank = (r: string) => RARITIES.indexOf(r as Rarity);
return out.sort((a, b) => rank(b.rarity) - rank(a.rarity) || a.stage - b.stage || b.power - a.power);
}
const evoAffordable = (state: GameState, chain: EvoChain, stage: number) =>
evoCost(chain, stage).every((c) => state.evoMaterials[c.kind] >= c.count);
// 決戰掉落材料挑選：優先補最強可進化者下一階缺的材料（缺核心先給核心），
// 全部已齊/無可進化者則隨機主材料入庫存著——掉落永遠有用、不浪費
function nextEvoMaterialKind(state: GameState): EvoMaterialKind {
const cand = evoCandidates(state).find((c) => !evoAffordable(state, c.chain, c.stage))
?? evoCandidates(state)[0];
if (!cand) return pick(["blood", "spiritShard", "daoShard"] as const);
const missing = evoCost(cand.chain, cand.stage)
.filter((c) => state.evoMaterials[c.kind] < c.count);
if (!missing.length) return cand.chain.material;
const core = missing.find((c) => c.kind === "dragonPearl");
if (core && (missing.length === 1 || Math.random() < 0.6)) return "dragonPearl";
return missing[0]?.kind ?? cand.chain.material;
}
function grantEvoMaterial(state: GameState, kind: EvoMaterialKind): string {
state.evoMaterials[kind] = Math.min(99, state.evoMaterials[kind] + 1);
const m = EVO_MATERIALS[kind];
return `${m.icon} 進化材料「${m.label}」入手（持有 ${state.evoMaterials[kind]}）——${m.desc}`;
}
function evoReadyLine(state: GameState): string | null {
const ready = evoCandidates(state).find((c) => evoAffordable(state, c.chain, c.stage));
if (!ready) return null;
const next = ready.chain.forms[ready.stage + 1];
return `🧬 進化材料已齊：「${ready.formName}」可進化為「${next?.name ?? ""}」——${ready.kind === "passive" ? "去紀錄頁寶物牆" : "去背包"}點進化，形態與台詞都會變`;
}

function passiveTotals(state: GameState): Record<PassiveKind, number> {
const totals: Record<PassiveKind, number> = { power: 0, cult: 0, stones: 0, rep: 0, pity: 0 };
for (const entry of state.protoCollection) {
const def = EXCLUSIVE_ALL.find((d) => d.name === entry.name);
if (def) totals[def.passiveKind] += def.passiveValue * entry.strength * (1 + 0.25 * evoStageOf(entry)); // 進化每階被動值 +25%
}
return totals;
}
// 重複獲得回饋（2026-12-27 用戶定案，二周目九宮格已集滿不再零回饋無動畫）：
// 九宮格道具池共 9 件（拍賣 5＋賭石 4），未收集者優先出現（收集目標不被重複稀釋）；
// 同來源全收集後才出重複——重複獲得轉該道具進化進度 +1（一階需 2、二階需 3，
// 模擬二周目 100 集：重複中位 12 次、進化中位 4 次、首進化約第 26 集），
// 進度集滿直接進化播進化演出；已滿階（終極形態）轉靈石＋抽卡券。
// 重複池加權：低階/已有進度者權重高（機緣砸向將進化者），滿階權重最低但仍有轉換回饋。
const DUPE_EVO_NEED = [2, 3] as const; // stage0→1 需 2 次重複、stage1→2 需 3 次
const DUPE_MAXED_TICKETS: Record<string, number> = { "寶品": 2, "仙品": 3, "神品": 5 };
function pickDuplicateDef(state: GameState, pool: ExclusiveDef[]): ExclusiveDef {
const weights = pool.map((def) => {
const entry = state.protoCollection.find((e) => e.name === def.name);
const stage = entry ? evoStageOf(entry) : 0;
let w = stage === 0 ? 3 : stage === 1 ? 2 : 0.5;
if (entry && (entry.evoProgress ?? 0) > 0) w *= 2;
return w;
});
let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
for (let i = 0; i < pool.length; i++) {
roll -= weights[i] ?? 1;
if (roll < 0) return pool[i] as ExclusiveDef;
}
return pool[pool.length - 1] as ExclusiveDef;
}
const evolutionSchema = z.object({
baseName: z.string(), fromName: z.string(), toName: z.string(),
stage: z.number(), rarity: z.string(), type: z.string(), icon: z.string(),
desc: z.string(), line: z.string(), bonusLabel: z.string(),
materialLabel: z.string(), powerBefore: z.number(), powerAfter: z.number(),
itemPowerBefore: z.number(), itemPowerAfter: z.number(),
});
type EvolutionResult = z.infer<typeof evolutionSchema>;
interface GrantResult {
debut: NonNullable<z.infer<typeof debutSchema>>;
evolution: EvolutionResult | null;
messageSuffix: string; // 接在結算訊息後的一句（重複/進化/轉換說明）
stonesGranted: number; ticketsGranted: number;
}
// 獲得被動寶物：新收集播登場；重複獲得必有回饋＋動畫（進度/進化/轉換三選一，絕不落空）。
// maxedStones＝滿階轉換的靈石額（拍賣退成交價四成、賭石回本兩倍，由呼叫端定價）。
function grantPassiveOrDuplicate(
state: GameState, def: ExclusiveDef, strength: number, maxedStones: number,
): GrantResult {
const chain = evoChainFor(def.name);
const entry = state.protoCollection.find((e) => e.name === def.name);
if (!entry) {
state.protoCollection = [...state.protoCollection, { name: def.name, strength, evoStage: 0, evoProgress: 0 }];
return {
debut: {
name: def.name, rarity: def.rarity as string, type: def.type as string, desc: def.desc,
source: def.source, passiveLabel: def.passiveLabel, strength,
isNew: true, collected: state.protoCollection.length, total: EXCLUSIVE_ALL.length,
kind: "new", formName: def.name, evoStage: 0,
progress: 0, progressNeed: DUPE_EVO_NEED[0],
nextFormName: chain?.forms[1]?.name ?? "", conversionLabel: "", strengthUpgraded: false,
},
evolution: null, messageSuffix: "", stonesGranted: 0, ticketsGranted: 0,
};
}
// 重複獲得：搶奪半效者本次完整入手先補滿效果（半效→完整），進度照樣 +1
const strengthUpgraded = entry.strength < strength;
if (strengthUpgraded) entry.strength = strength;
const stage = evoStageOf(entry);
const formName = chain?.forms[stage]?.name ?? def.name;
const base = {
name: def.name, rarity: def.rarity as string, type: def.type as string, desc: def.desc,
source: def.source, passiveLabel: def.passiveLabel, strength: entry.strength,
isNew: false, collected: state.protoCollection.length, total: EXCLUSIVE_ALL.length,
formName, evoStage: stage, strengthUpgraded,
};
if (stage >= 2) {
// 已滿階：轉靈石＋抽卡券，提示動畫照播
const tickets = DUPE_MAXED_TICKETS[def.rarity] ?? 2;
const stones = Math.max(0, Math.round(maxedStones));
state.tickets += tickets;
state.spiritStones += stones;
const conversionLabel = `💎 靈石 +${stones.toLocaleString("zh-TW")}・🎫 抽卡券 +${tickets}`;
return {
debut: { ...base, kind: "duplicate-maxed", progress: 0, progressNeed: 0, nextFormName: "", conversionLabel },
evolution: null,
messageSuffix: `「${formName}」已是終極形態，重複獲得自動轉換：${conversionLabel}（絕不落空）`,
stonesGranted: stones, ticketsGranted: tickets,
};
}
const need = DUPE_EVO_NEED[stage] ?? 3;
entry.evoProgress = Math.min(need, (entry.evoProgress ?? 0) + 1);
const nextForm = chain?.forms[stage + 1];
if (entry.evoProgress >= need && chain && nextForm) {
// 進度集滿：直接進化（不耗材料），播進化演出，下一集劇情點名新形態
const powerBefore = powerOf(state);
entry.evoStage = stage + 1;
entry.evoProgress = 0;
state.evoHistory = [`第 ${state.turn} 集・「${formName}」進化為「${nextForm.name}」（${stage + 1} 階・重複獲得進度集滿）`,
...state.evoHistory].slice(0, 12);
state.evoEcho = {
text: `「${formName}」重複獲得的造化灌體，當眾進化為「${nextForm.name}」——${nextForm.line}`,
formName: nextForm.name, createdTurn: state.turn, injected: false,
};
return {
debut: { ...base, kind: "duplicate-evolved", evoStage: stage + 1, formName: nextForm.name, progress: need, progressNeed: need, nextFormName: chain.forms[stage + 2]?.name ?? "", conversionLabel: "" },
evolution: {
baseName: def.name, fromName: formName, toName: nextForm.name,
stage: stage + 1, rarity: def.rarity as string, type: def.type as string, icon: chain.icon,
desc: nextForm.desc, line: nextForm.line, bonusLabel: evoBonusLabel(chain, stage + 1),
materialLabel: `重複獲得「${def.name}」x${need}・進化進度集滿`,
powerBefore, powerAfter: powerOf(state), itemPowerBefore: 0, itemPowerAfter: 0,
},
messageSuffix: `重複獲得「${def.name}」，進化進度集滿——「${formName}」當眾進化為「${nextForm.name}」（${stage + 1} 階，被動值 +${(stage + 1) * 25}%）${strengthUpgraded ? "，半效補滿為完整效果" : ""}`,
stonesGranted: 0, ticketsGranted: 0,
};
}
return {
debut: { ...base, kind: "duplicate-progress", progress: entry.evoProgress, progressNeed: need, nextFormName: nextForm?.name ?? "", conversionLabel: "" },
evolution: null,
messageSuffix: `重複獲得「${def.name}」→ 進化進度 +1（${entry.evoProgress}/${need}，集滿進化為「${nextForm?.name ?? ""}」）${strengthUpgraded ? "，半效補滿為完整效果" : ""}`,
stonesGranted: 0, ticketsGranted: 0,
};
}
const debutSchema = z.object({
name: z.string(), rarity: z.string(), type: z.string(), desc: z.string(), source: z.string(),
passiveLabel: z.string(), strength: z.number(),
isNew: z.boolean(), collected: z.number(), total: z.number(),
// 重複獲得回饋：new 新收集 / duplicate-progress 進度+1 / duplicate-evolved 集滿進化 / duplicate-maxed 滿階轉換
kind: z.enum(["new", "duplicate-progress", "duplicate-evolved", "duplicate-maxed"]).default("new"),
formName: z.string().default(""), evoStage: z.number().default(0),
progress: z.number().default(0), progressNeed: z.number().default(0),
nextFormName: z.string().default(""), conversionLabel: z.string().default(""),
strengthUpgraded: z.boolean().default(false),
}).nullable();

function makeAuction(state: GameState, fromTurn: number, eventTurn?: number) {
const major = majorOf(state.realmIdx);
const owned = new Set(state.protoCollection.map((e) => e.name));
const unowned = AUCTION_EXCLUSIVE.filter((i) => !owned.has(i.name));
// 未收集優先（品級偏好：高境界先出仙/神、低境界先出寶/仙；偏好池空但仍有未收集者照出，收集可完成）；
// 拍賣五件全收集後才出重複（加權砸向將進化者），重複轉進化進度不落空
const preferred = unowned.filter((i) => (major >= 4 ? i.rarity !== "寶品" : i.rarity !== "神品"));
const item = unowned.length
? pick(preferred.length ? preferred : unowned)
: pickDuplicateDef(state, AUCTION_EXCLUSIVE);
// 門檻依收入定價：劇情靈石主水源每集約 rand(900,2700)x境界（均值 1800），
// 壓軸約需存 1.8-2.6 集的收入——全抽光就買不起，存兩集剛好夠，當眾壓宿敵。
const incomePerEpisode = 1800 * (1 + major);
const threshold = Math.round(incomePerEpisode * (1.8 + Math.random() * 0.8) / 10) * 10;
return {
// 錨定排程定案集數（機緣中段/大事件前一集）；未指定時舊間隔僅作遷移兜底
eventTurn: eventTurn ?? fromTurn + rand(6, 8),
threshold,
itemName: item.name, itemType: item.type as string, rarity: item.rarity as string, desc: item.desc,
};
}

// ---------- 時間尺度 ----------
// 每集跨度依事件與境界拉長：打臉數日、閉關/秘境數週至數月、大境界前後數年；
// 境界越高單集越長，化神時年齡數十至百歲級。壽元隨境界大幅延長，不構成壓力。
const MIN_AGE_BY_MAJOR = [16, 19, 24, 32, 45, 60, 80, 110, 160, 220, 320, 480, 720, 1100, 1700, 2600];
function formatSpan(days: number): string {
if (days < 30) return `${Math.max(1, Math.round(days))}天`;
if (days < 365) return `${Math.max(1, Math.round(days / 30))}個月`;
const years = days / 365;
return years < 10 ? `${years.toFixed(1).replace(/\.0$/, "")}年` : `${Math.round(years)}年`;
}
// 劇情生成前先規劃本集跨度注入提示詞，結算再依事件類型微調
function planSpanDays(state: GameState, style?: string): number {
const base = style === "穩" ? rand(30, 180) : style === "騷" ? rand(14, 90) : rand(3, 21);
let days = base * (1 + majorOf(state.realmIdx) * 0.6);
if (isMajorGate(state.realmIdx + 1)) days *= 2; // 大境界突破前閉關蓄勢
return Math.min(1825, Math.round(days));
}
function advanceTime(state: GameState, days: number): string {
const totalMonths = state.ageRemainderMonths + days / 30;
state.age += Math.floor(totalMonths / 12);
state.ageRemainderMonths = Math.round((totalMonths % 12) * 10) / 10;
state.lifespanLeft = Math.round((state.lifespanLeft - days / 365) * 10) / 10;
return formatSpan(days);
}

// 戰力指數膨脹：煉氣百級、築基千級、金丹十萬級…渡劫京級。
// 公式與 client 同步；顯示端用萬/億/兆/京單位換算，不溢位。
function powerOf(state: GameState): number {
const major = majorOf(state.realmIdx);
const layer = state.realmIdx % LAYERS;
const pow50 = Math.pow(50, Math.min(major, 60)); // 指數封頂防溢位，顯示單位同步擴充
const base = 100 * pow50;
return Math.floor((base * (1 + layer * 0.4 + state.cultivation / (CULT_THRESHOLD * 2.5)) + totalPower(state) * pow50) * (1 + state.powerBonusPct / 100) * (1 + passiveTotals(state).power / 100) * (1 + signaturePowerPct(state) / 100)); // 本命技獨立乘區，與裝備詞綴/被動分開結算
}

async function loadState(ctx: Ctx): Promise<GameState | null> {
const db = ctx.db<typeof schema>();
const rows = await db.select().from(schema.saves).where(eq(schema.saves.id, 1)).limit(1);
const row = rows[0];
if (!row) return null;
try {
// 舊測試場存檔的 pregen 是三變體形狀（variants），與正式版收斂形狀不符：丟棄緩衝、保留進度遷移
const rawSave = JSON.parse(row.stateJson) as Record<string, unknown>;
if (rawSave.pregen && typeof rawSave.pregen === "object" && !("story" in (rawSave.pregen as object))) rawSave.pregen = null;
const parsed = stateSchema.safeParse(rawSave);
if (!parsed.success) return null;
const state = parsed.data;
// 因果休眠：選項不再帶因果預告小字，舊存檔殘留一律清掉（隱標籤配套）
for (const opt of state.options) opt.karmaHint = "";
// 舊存檔遷移：四階（初期/中期/後期/圓滿）→ 九層，境界不倒退
if (state.layerVersion < 2) {
const major = Math.floor(state.realmIdx / 4);
const stage = state.realmIdx % 4;
state.realmIdx = major * LAYERS + ([0, 2, 5, 8][stage]?? 0);
state.layerVersion = 2;
}
// 修為門檻 100 → 240（境界節奏降速）：舊進度等比換算，百分比不變、不倒退
if (state.layerVersion < 3) {
state.cultivation = Math.round(state.cultivation * CULT_THRESHOLD / 100);
state.layerVersion = 3;
}
// 年齡校正：舊節奏下化神還 16 歲不合理，依大境界補到合理年齡（只升不降）
const minAge = MIN_AGE_BY_MAJOR[majorOf(state.realmIdx)] ?? 2600 + (majorOf(state.realmIdx) - 15) * 1000;
let ageCorrected = 0;
if (state.age < minAge) { ageCorrected = minAge; state.age = minAge; }
// 進化身分正規化：補 baseName（形態名反查本名）、階段夾 0..2、
// 形態名/描述依鏈表校正（雷紋等淬煉後綴保留）；材料數量夾限防異常存檔
for (const it of state.inventory) {
const formHit = EVO_FORM_TO_BASE.get(it.name);
if (!it.baseName) it.baseName = formHit?.baseName ?? it.name;
it.evoStage = evoStageOf(it);
if (formHit && it.evoStage < formHit.stage) it.evoStage = formHit.stage;
const chain = evoChainFor(it.baseName);
if (chain && it.evoStage > 0) {
const form = chain.forms[it.evoStage];
if (form) {
it.name = form.name;
it.desc = it.desc.includes("雷紋") && !form.desc.includes("雷紋")
? `${form.desc}（經雷劫淬煉，浮現雷紋）` : form.desc;
}
}
}
for (const entry of state.protoCollection) {
entry.evoStage = evoStageOf(entry);
// 重複進度夾限：舊存檔補 0、滿階清零、超額夾到需求-1（集滿當下即進化，不留懸空滿格）
entry.evoProgress = entry.evoStage >= 2 ? 0
: Math.min(Math.max(0, Math.floor(entry.evoProgress ?? 0)), (DUPE_EVO_NEED[entry.evoStage] ?? 3) - 1);
}
for (const kind of Object.keys(state.evoMaterials) as EvoMaterialKind[]) {
state.evoMaterials[kind] = Math.min(99, Math.max(0, Math.floor(state.evoMaterials[kind] || 0)));
}
const merged = new Map<string, Item>();
for (const it of state.inventory) {
const key = `${it.baseName || it.name}|${it.type}|${it.rarity}`;
const prev = merged.get(key);
if (prev) { prev.count += it.count; prev.evoStage = Math.max(prev.evoStage, it.evoStage); }
else merged.set(key, { ...it });
}
state.inventory = [...merged.values()];
const notes: string[] = [];
// 靈根不進背包：舊存檔靈根逐件自動融合（混沌靈根 x2 → 融合進階＋精華）
const roots = state.inventory.filter((i) => isSpiritRoot(i.name));
if (roots.length) {
state.inventory = state.inventory.filter((i) => !isSpiritRoot(i.name));
for (const r of roots) for (let n = 0; n < r.count; n++) fuseSpiritRoot(state, r.name, r.rarity);
notes.push(`🌱 背包靈根已自動融合：當前${rootName(state)}（修煉 x${rootMult(state)}），常駐生效`);
}
// 唯一/耐久道具不堆疊：舊堆疊數量轉成長等級，耐久補滿
let leveled = 0;
for (const it of state.inventory) {
if (isDurable(it.type) || it.type === "體質") {
if (it.count > 1) { it.level += it.count - 1; it.count = 1; leveled += 1; }
if (isDurable(it.type) && it.maxDurability === 0) {
it.maxDurability = MAX_DURABILITY[it.rarity as Rarity] ?? 3;
it.durability = it.maxDurability;
}
// 耐久夾在 0..上限：歸零＝損壞待修保留在背包（舊存檔若有 0 耐久裝備，修復即可，不刪除）
if (isDurable(it.type)) it.durability = Math.min(it.maxDurability, Math.max(0, it.durability));
}
}
if (leveled) notes.push(`🔁 ${leveled} 種重複寶物已轉為成長等級（不再堆疊），耐久補滿`);
// 戰力曲線重算：舊存檔基礎戰力依新品級階梯（x4）重算、等級夾到封頂 +10，
// 低品級疊等級不再壓過高品級（寶品滿級 217 < 仙品+0 320 < 神品+0 1280）
let powerRecalculated = 0;
for (const it of state.inventory) {
const base = RARITY_POWER[it.rarity as Rarity] ?? it.power;
const cappedLevel = Math.min(it.level, MAX_ITEM_LEVEL);
if (it.power !== base || it.level !== cappedLevel) powerRecalculated += 1;
it.power = base;
it.level = cappedLevel;
}
if (powerRecalculated) notes.push(`⚔️ 戰力曲線已重算：品級階梯拉開、成長封頂 +${MAX_ITEM_LEVEL}，高一品級必勝低一品級滿成長`);
// 凡品非消耗品（符籙除外）自動分解換靈石，背包只留靈品以上
const fanItems = state.inventory.filter((i) => i.rarity === "凡品" && !isConsumable(i.type) && i.type !== "符籙");
if (fanItems.length) {
const scale = 1 + majorOf(state.realmIdx);
const stones = fanItems.reduce((sum, i) => sum + 5 * scale * i.count, 0);
const count = fanItems.reduce((sum, i) => sum + i.count, 0);
state.spiritStones += stones;
state.inventory = state.inventory.filter((i) => !(i.rarity === "凡品" && !isConsumable(i.type) && i.type !== "符籙"));
notes.push(`♻️ 背包 ${count} 件凡品已自動分解，靈石 +${stones}`);
}
if (ageCorrected) {
notes.push(`⏳ 歲月校正：${realmName(state.realmIdx)}修士現年 ${ageCorrected} 歲，之後每集時間跨度依事件拉長（打臉數日、閉關數月、渡劫數年）`);
if (state.lastDelta) {
state.lastDelta = { ...state.lastDelta, rewards: state.lastDelta.rewards.map((r) =>
r.startsWith("歲月 +") ? r.replace(/現年 \d+ 歲/, `現年 ${ageCorrected} 歲`) : r) };
}
}
// 舊存檔宿敵境界校正：拉到下限（只慢主角約一個大境界），
// 不再出現金丹主角對煉氣宿敵叫囂；她也在進步，靠靠山撐場
if (state.rival && state.status === "playing" && syncRivalRealm(state) > 0) {
state.rival.boostReason = rivalBoostReason(state);
notes.push(`🤡 宿敵「${state.rival.name}」靠「${state.rival.boostReason}」速成，根基虛浮——叫囂全靠身後外援撐場`);
}
// 舊存檔新宿敵神隱校正：換代宿敵還沒登場卻被排到數集後，提前到下集，
// 並失效不含她/他的預生成緩衝（背景會重新預生成含登場的下一集）
if (state.rival && state.status === "playing" && state.rival.generation > 1
&& state.rival.faceSlaps === 0 && state.rival.lastReturnTurn === 0
&& state.rival.nextReturnTurn > state.turn + 1) {
state.rival.nextReturnTurn = state.turn + 1;
if (state.pregen && !state.pregen.story.includes(state.rival.name)) state.pregen = null;
if (state.pregen2 && !state.pregen2.story.includes(state.rival.name)) state.pregen2 = null;
notes.push(`👀 新宿敵「${state.rival.name}」已盯上你`);
}
// 舊存檔補宿敵：依出身生成，境界已落後主角，幾集內帶外援回歸刷臉
if (!state.rival && state.status === "playing") {
state.rival = makeRival(state, 1);
notes.push(`🤡 宿敵「${state.rival.name}」已盯上你`);
}
if (state.protoAuction && !AUCTION_EXCLUSIVE.some((i) => i.name === state.protoAuction?.itemName)) {
state.protoAuction = null; // 舊原型壓軸非專屬寶物，重新排程
}
// 拍賣/賭石排程由機緣錨定排程器統一指派（normalizeEventSchedule）：
// protoAuction=null / nextStoneTurn=0 表示該種類下一場待指派，不在此隨機補排。
// 無盡仙界篇遷移：舊版飛升完結的存檔直接接續（不重置），境界/資源全保留
if (state.status === "ascended") {
state.status = "playing";
state.ending = null;
if (state.realmIdx < 81) state.realmIdx = 81;
state.ascensionChoicePending = true;
state.pregen = null; state.pregen2 = null; state.btBuffer = null; // 舊緩衝寫的是飛升前劇情，失效重生
notes.push("🌈 仙門洞開不是終點——仙界篇開啟：真仙→金仙→太乙→大羅→準聖→聖人→天道，修仙之路無盡延續");
}
if (majorOf(state.realmIdx) >= 9) state.lifespanLeft = Math.max(state.lifespanLeft, 10000); // 仙人壽元無盡
// 里程碑重生提醒補彈：舊版只有飛升/天道彈窗，停在大羅/聖人的存檔錯過了入口——
// 現停在里程碑大境界（大羅起）且未提醒過就補彈一次，關閉後記 rebirthRemindMajor
// 不再彈；已過里程碑（如準聖）不補彈，紀錄頁常駐入口隨時可重生。
if (state.status === "playing" && !state.ascensionChoicePending
&& majorOf(state.realmIdx) >= 12 && isRebirthMilestoneMajor(majorOf(state.realmIdx))
&& state.rebirthRemindMajor < majorOf(state.realmIdx)) {
state.ascensionChoicePending = true;
}
if (state.realmIdx >= 81 && state.pregen && /飛升考驗|飛升成仙/.test(state.pregen.story)) state.pregen = null;
// 舊結算清理：內部機制行（因果數值/排程/池子/附加條件/累計明細）不再給玩家看
if (state.lastDelta) {
state.lastDelta = { ...state.lastDelta,
breakthrough: state.lastDelta.breakthrough?.replace("飛升成仙", "真仙一層") ?? null,
itemName: (state.lastDelta.itemName ?? "").replace(/ 入修為池（池中 \d+，推進劇情時釋放突破）/g, ""),
rewards: state.lastDelta.rewards
.map((r) => r.replace("飛升成仙", "真仙一層").replace(/ 入修為池（池中 \d+，推進劇情時釋放突破）/g, ""))
.filter((r) => !/因果傾向|埋下因果|因果消散|因果兌現|修為池釋放|附加條件|被動寶物本集加成|機緣承接兌現/.test(r)
&& !/下次約第 \d+ 集/.test(r)) };
}
state.systemNotice = state.systemNotice.replace("突破至飛升成仙", "突破至真仙一層・仙界篇開啟");
// 神器覺醒詞綴遷移（只跑一次）：既有寶品以上耐久道具各覺醒一條流派詞綴，
// 後期固定神器立刻各有個性；之後新獲得走 gainItem 覺醒規則
if (!state.affixMigrated) {
state.affixMigrated = true;
let awakened = 0;
for (const item of state.inventory) {
if (affixEligible(item) && item.affixes.length === 0 && tryAwaken(item)) awakened += 1;
}
if (awakened) notes.push(`✦ 神器覺醒：${awakened} 件寶物覺醒流派詞綴（破軍/玄武/青囊/聚寶/威名/天機），同名神器從此各有個性，背包可花靈石洗鍊重擲`);
}
// 進化遷移（只跑一次）：舊存檔送一件最強可進化者缺的材料，立刻能試玩進化；
// 之後材料只由大事件決戰掉落。尚無可進化者先不標記，等入手寶品以上再送。
if (!state.evoMigrated && state.status === "playing") {
const cand = evoCandidates(state)[0];
if (cand) {
state.evoMigrated = true;
// 有祖龍幼崽先送神獸精血：旗艦進化鏈立刻能走（幼崽→真龍），其餘依最強可進化者缺料
const dragonCub = state.inventory.find((i) => (i.baseName || i.name) === "祖龍幼崽" && evoStageOf(i) === 0);
const kind = dragonCub ? "blood" as EvoMaterialKind : nextEvoMaterialKind(state);
const line = grantEvoMaterial(state, kind);
notes.push(`🧬 神器進化開啟：寶品以上法寶/功法/靈寵（含被動寶物）各有進化鏈，如祖龍幼崽吃精血→真龍→祖龍；材料由大事件決戰掉落。系統先送一件試玩：${line}；${evoReadyLine(state) ?? `「${cand.formName}」進化還差材料，決戰再補`}`);
}
}
// 大事件弧遷移：舊存檔兩集後開第一場連戰（避開已預生成的下一集，命中率不降）；
// 排程已過期/種類失效則重新排程
if (state.eventArc && (!ARC_DEFS[state.eventArc.kind]
|| state.eventArc.startTurn + state.eventArc.totalStages <= state.turn)) {
state.eventArc = null;
}
if (!state.eventArc && state.status === "playing") {
state.eventArc = makeArc(state, state.turn + 2);
notes.push(`⚔️ 大事件將至：「${state.eventArc.title}」連戰 ${state.eventArc.totalStages} 集即將開打，對手逐集升級、獎勵梯度遞增，決戰有大獎`);
}
if (!state.arcLockMigrated) {
state.arcLockMigrated = true;
// 連戰中途改版：鎖定境界以當前境界為準（已升層數不回滾），壓縮歲月從下一集起算；
// 舊緩衝大事件集標籤版本不同會被丟棄重生，不播還在升級/跳月的連戰集
if (state.eventArc && state.eventArc.lockedRealmIdx < 0
&& state.eventArc.startTurn <= state.turn
&& state.turn < state.eventArc.startTurn + state.eventArc.totalStages) {
state.eventArc.lockedRealmIdx = state.realmIdx;
}
if (state.status === "playing") {
notes.push("🔒 連戰鎖境開啟：大事件連戰期間境界鎖定、每集只跨數日，修為蓄勢壓而不發，決戰大勝後造化灌體一次連破結算、歲月閉關補跳；大事件文本升級戰場群像＋敵方陣營對話，決戰集專屬章節加長");
}
}
// 突破四集弧遷移：改版提示一次；正站在九層的舊存檔立刻標記契機（本集劇情
// 不動、選項換突破方式，舊緩衝標籤不符會被丟棄重生演出/立威集，零等待）
if (!state.btMigrated) {
state.btMigrated = true;
if (state.status === "playing") {
notes.push("⚡ 突破關卡開啟：九層圓滿不再結算突然渡劫——契機集先選突破方式（當場渡劫/閉關衝關/壓制蓄勢連破），下一集突破演出（接招→契機→打臉→突破→新境界）、再下一集新境界立威，四集鎖定不插連戰機緣");
}
}
// 突破時點修正：舊版選方式當下就引動考驗，演出集開頭被渡劫彈窗擋住、境界
// 先跳劇情後追（用戶 2026-12-25 回報）。正停在演出集且尚未突破的存檔解除
// 待渡，先讀完演出集（舊境界），推進時才重新引動考驗（chooseOption 出口）。
if (state.breakthroughArc?.stage === "performance"
&& state.turn === state.breakthroughArc.performanceTurn
&& state.realmIdx === state.breakthroughArc.fromRealmIdx
&& state.pendingTribulation) {
state.pendingTribulation = null;
}
// 壓制上限三次（2026-12-25）：正停在契機集的舊存檔選項即時換新文案，
// 已壓滿三次的只剩當場/閉關強制突破，不再無限壓制
if (state.breakthroughArc?.stage === "choice"
&& state.turn === state.breakthroughArc.choiceTurn) {
state.options = btOptions(state);
}
if (state.status === "playing" && !state.breakthroughArc && !state.pendingTribulation
&& !state.pendingFortune && state.options.length === 3) {
const loadArcPlan = arcPlanRaw(state, state.turn);
if (!(loadArcPlan && !loadArcPlan.isFinale)) markBreakthroughArc(state);
}
// 離譜值取代因果遷移（只跑一次）：離譜值從常態起步、因果待觸發標籤
// 靜默失效（欄位休眠保留不刪）、舊緩衝集（因果提示詞生成）丟棄重生、
// 當前選項隱標籤打亂（突破方式選項 index 即方式不打亂）。當前連戰輪次
// 不回滾，機緣錨定下週期生效（normalizeEventSchedule 指派）。
if (!state.absurdityMigrated) {
state.absurdityMigrated = true;
state.absurdity = 30;
for (const tag of state.karmaTags) {
if (tag.status === "pending") { tag.status = "expired"; tag.resolvedTurn = state.turn; }
}
state.pregen = null; state.pregen2 = null; state.btBuffer = null;
const btChoiceNow = state.breakthroughArc?.stage === "choice"
&& state.turn === state.breakthroughArc.choiceTurn;
if (!btChoiceNow && state.options.length === 3) state.options = shuffled(state.options);
// 輪流起點依現行排程先後定：先到者先指派，不打亂玩家已存錢的預期
if (state.protoAuction && (state.nextStoneTurn === 0
|| state.protoAuction.eventTurn < state.nextStoneTurn)) {
state.opportunityNextKind = "auction";
} else {
state.opportunityNextKind = "stone";
}
if (state.status === "playing") {
notes.push("🌀 天機改版：選項不再標莽/穩/騷、順序打亂，憑內容選——你的選擇會悄悄改變之後劇情的瘋狂程度（常選騷操作，世界會越來越離譜；選穩則降溫）；拍賣/賭石改錨定大事件前一集輪流戰前補給、每週期各一場（當前連戰不回滾，下週期生效）");
}
}
if (state.eventArc && !state.eventArc.id) state.eventArc.id = uid();
// 事件密度預算遷移：連戰期間機緣互斥順延、特殊事件錯開、宿敵融入陣營
const scheduleNotes = normalizeEventSchedule(state);
if (!state.densityMigrated) {
state.densityMigrated = true;
if (state.status === "playing") {
notes.push(`⚔️ 事件密度調整：連戰期間專心連戰——拍賣/賭石錨定大事件前一集與週期中段輪流、機緣集/渡劫撞連戰順延錯開，宿敵撞連戰改混入敵方陣營出場不另佔集${scheduleNotes.length ? `（${scheduleNotes.join("、")}）` : ""}`);
}
}
// 本命技能遷移：已築基（或更高）但尚無本命技的舊存檔，補三選一待選
// （確定性抽籤，重複載入不換牌）；前世保留沉睡者等築基自動覺醒不補選。
if (state.status === "playing" && majorOf(state.realmIdx) >= 1
&& !state.signatureSkill.id && !state.signatureSkill.pendingChoices.length) {
state.signatureSkill.pendingChoices = signatureChoicesFor(state);
notes.push("🌟 本命技能覺醒：系統開啟本命技、境界不變，補備三招（三系隨機）待你三選一——戰前準備獨立按鈕、CD 3 集、進化雙門檻，選定下一集覺醒演出");
}
syncSignatureEvolution(state);
syncIdentity(state);
if (notes.length) state.autoDecomposeNotice = notes.join("；");
return state;
} catch { return null;}
}

async function saveState(ctx: Ctx, state: GameState): Promise<void> {
const db = ctx.db<typeof schema>();
const json = JSON.stringify(state);
const existing = await db.select().from(schema.saves).where(eq(schema.saves.id, 1)).limit(1);
// 防競態覆寫：背景預生成拿著舊存檔寫回時，若正式進度已推進到更後面集數，丟棄舊寫入
if (existing.length) {
try {
const current = JSON.parse(existing[0]?.stateJson ?? "{}") as { turn?: number; name?: string };
if (typeof current.turn === "number" && current.turn > state.turn && current.name === state.name) return;
} catch { /* 解析失敗照常寫入 */ }
}
if (existing.length) {
await db.update(schema.saves).set({ stateJson: json, updatedAt: new Date()}).where(eq(schema.saves.id, 1));
} else {
await db.insert(schema.saves).values({ id: 1, stateJson: json, updatedAt: new Date()});
}
ctx.invalidateQueries();
}

async function appendLog(ctx: Ctx, turn: number, choice: string, story: string, notice: string): Promise<void> {
const db = ctx.db<typeof schema>();
await db.insert(schema.storyLog).values({ turn, choice, story, notice});
}

// ---------- 靈根融合（消耗道具，常駐生效） ----------
function rootName(state: GameState): string {
return ROOT_TIERS[Math.min(state.spiritRoot.tier, ROOT_TIERS.length - 1)]?.name ?? "雜靈根";
}
function rootMult(state: GameState): number {
return ROOT_TIERS[Math.min(state.spiritRoot.tier, ROOT_TIERS.length - 1)]?.mult ?? 1;
}
// 修為結算用的靈根倍率取平方根並設上限 x2.2：放大入池蓄勢，機緣集釋放連破，但不雪崩
const effRootMult = (state: GameState) => Math.min(Math.sqrt(rootMult(state)), 2.2);
// 融合一件靈根：高階靈根直接跳階，同階/低階轉靈根精華，精華滿額進階
function fuseSpiritRoot(state: GameState, name: string, rarity: string): string {
const namedTier = ROOT_NAME_TIER[name];
if (namedTier !== undefined && namedTier > state.spiritRoot.tier) {
state.spiritRoot.tier = namedTier;
return `融合進階：${rootName(state)}（修煉 x${rootMult(state)}）`;
}
const essence = ROOT_ESSENCE[rarity as Rarity] ?? 1;
state.spiritRoot.essence += essence;
let advanced = "";
while (state.spiritRoot.tier < ROOT_TIERS.length - 1) {
const need = ROOT_TIERS[state.spiritRoot.tier]?.need ?? 0;
if (need <= 0 || state.spiritRoot.essence < need) break;
state.spiritRoot.essence -= need;
state.spiritRoot.tier += 1;
advanced = `，進階${rootName(state)}（修煉 x${rootMult(state)}）`;
}
const need = ROOT_TIERS[state.spiritRoot.tier]?.need ?? 0;
return need > 0
? `靈根精華 +${essence}（${state.spiritRoot.essence}/${need}）${advanced}`
: `靈根精華 +${essence}，${rootName(state)}已圓滿${advanced}`;
}

type ItemDef = { name: string; type: string; rarity: string; desc: string; convertedFrom?: string; source?: string; affixes?: Affix[]; baseName?: string; evoStage?: number };
function displayItem(def: ItemDef, autoKind: string, autoEffect: string): Item {
return {
id: uid(), name: def.name, type: def.type, rarity: def.rarity, desc: def.desc,
power: RARITY_POWER[def.rarity as Rarity] ?? 5, count: 1, level: 0,
durability: 0, maxDurability: 0, exp: 0,
autoUsed: true, autoEffect, autoKind, source: def.source ?? "",
affixes: def.affixes ?? [], baseName: def.baseName ?? def.name, evoStage: def.evoStage ?? 0,
};
}

// 成長精華換靈石（無可灌注道具/已滿級時的出口，依品級與境界計價）
function essenceToStones(state: GameState, rarity: string): string {
const stones = ({ 凡品: 20, 靈品: 40, 寶品: 100, 仙品: 200, 神品: 400 } as Record<string, number>)[rarity] ?? 40;
const gain = stones * (1 + majorOf(state.realmIdx));
state.spiritStones += gain;
return `靈石 +${gain}`;
}
// 成長精華灌注：最強未滿級耐久道具等級+1、耐久補滿；全滿級/無道具則換靈石
function applyGrowthEssence(state: GameState, rarity: string): string {
const target = [...state.inventory]
.filter((i) => isDurable(i.type) && i.level < MAX_ITEM_LEVEL)
.sort((a, b) => effPower(b) - effPower(a))[0];
if (!target) return essenceToStones(state, rarity);
target.level += 1;
target.durability = target.maxDurability;
// 里程碑（+5/+10）必覺醒詞綴，平常灌注 35% 覺醒——成長不再只是數字 +1
const awaken = target.level === 5 || target.level === MAX_ITEM_LEVEL || Math.random() < 0.35
? tryAwaken(target) : null;
return `灌注「${target.name}」等級 +1（現 +${target.level}${target.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}，戰力 ${effPower(target)}），耐久補滿${awaken ? `；${awaken}` : ""}`;
}

function addItem(state: GameState, def: ItemDef): Item {
const power = RARITY_POWER[def.rarity as Rarity] ?? 5;
const maxDurability = isDurable(def.type) ? (MAX_DURABILITY[def.rarity as Rarity] ?? 3) : 0;
const item: Item = {
id: uid(), name: def.name, type: def.type, rarity: def.rarity, desc: def.desc,
power, count: 1, level: 0, durability: maxDurability, maxDurability, exp: 0,
autoUsed: false, autoEffect: "", autoKind: "", source: def.source ?? "", affixes: [],
baseName: def.name, evoStage: 0,
};
state.inventory.push(item);
return item;
}

const isConsumable = (type: string) => type === "丹藥" || type === "消耗品";
const PILL_CULT: Record<string, number> = { 凡品: 40, 靈品: 60, 寶品: 90, 仙品: 140, 神品: 200 };

// 跨大境界考驗種類（通用九境修仙過程）：
// 煉氣→築基不扛雷，築基丹/三關試煉（天道築基獎勵更高）；金丹起才有雷劫；
// 元嬰起雷劫＋心魔雙考；高境界偶爾天道注視；最後飛升九霄天劫。描述兇險，必定突破。
function tribulationKindFor(toRealmIdx: number): string {
const toMajor = Math.floor(toRealmIdx / LAYERS);
if (toMajor === 1) return "築基試煉";
if (toMajor === 9) return "九霄天劫"; // 渡劫→真仙：飛升仙界篇
if (toMajor >= 15) return "天道劫";
if (toMajor >= 13) return "聖劫";
if (toMajor >= 10) return "仙劫心魔雙考";
if (toMajor >= 6 && Math.random() < 0.3) return "天道注視";
if (toMajor >= 3) return "雷劫心魔雙考";
return "雷劫";
}
const isMajorGate = (nextIdx: number) => nextIdx % LAYERS === 0;

// 雷劫兇險隨大境界升級：三道青雷 → 六道紫雷 → 九道金雷 → 滅世黑雷，
// 化神以上夾心魔幻境、高境界天道意志親臨。只是描述兇險，結果一定突破，獎勵隨兇險放大。
function tribulationProfile(toRealmIdx: number, kind: string): { bolts: number; boltName: string; boltColor: string; dangerLabel: string } {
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
// 金丹起雷劫，元嬰起夾心魔雙考；道數與顏色隨境界升級：青→藍→紫→赤→金→黑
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
const [bolts, boltName, boltColor, dangerLabel] = table[Math.min(toMajor, table.length - 1)] ?? table[2] as [number, string, string, string];
return { bolts, boltName, boltColor, dangerLabel };
}

// ---------- 突破四集弧 ----------
// N-1 結算檢查九層滿標記契機；N 集劇情照播（預生成日常集不動）、選項換突破
// 方式；N+1 突破演出集在閱讀 N 集時預生成（五段弧：接招→契機→打臉→突破→
// 新境界，方式差異以模板句插入，不分叉生成）；N+2 新境界立威（明知突破還敢
// 來被碾壓，不用情報落後），在閱讀 N 集時以緩衝集預生成。四集鎖定排程。
type BreakthroughArc = NonNullable<GameState["breakthroughArc"]>;
const BT_SUPPRESS_CAP = 3; // 壓制蓄勢連破封頂 +3 層
const btSuppressBonus = (arc: BreakthroughArc) => Math.min(arc.suppressCount, BT_SUPPRESS_CAP);
// 本集（targetTurn）是否突破演出/立威集：預生成計畫與種子標籤驗證共用
function btTagFor(state: GameState, targetTurn: number): string {
const arc = state.breakthroughArc;
if (!arc) return "";
// 選方式當下 stage 已切 performance，演出集標籤在 choice/performance 兩階段都成立
if (arc.stage !== "stand" && targetTurn === arc.performanceTurn) return "bt:performance";
if (arc.stage !== "stand" && targetTurn === arc.standTurn) return "bt:stand";
return "";
}
// 演出集緩衝槽有效性：只認突破弧身份（from/to 境界＋種子標籤），不認集數——
// 壓制順延、集數位移都不失效；弧結束/重生後身份對不上自動作廢不誤播。
function btBufferValid(state: GameState): boolean {
const arc = state.breakthroughArc;
const buf = state.btBuffer;
// stage 不限 choice：選當場/閉關當下 stage 已先切 performance 才消費緩衝，
// 只排除 stand（演出集已播完、緩衝不該再被消費）
return Boolean(arc && buf && arc.stage !== "stand"
&& buf.fromRealmIdx === arc.fromRealmIdx && buf.toRealmIdx === arc.toRealmIdx
&& (buf.seed.split("|")[5] ?? "") === "bt:performance" && buf.options.length === 3);
}
// 舊版演出集備在 pregen（綁集數、壓制即丟棄重生）：遷移收進獨立緩衝槽，
// 已生成的演出集不浪費、壓制後照樣零等待消費。回傳是否搬移。
function adoptLegacyBtBuffer(state: GameState): boolean {
if (btBufferValid(state)) return false;
const arc = state.breakthroughArc;
const pre = state.pregen;
if (!arc || arc.stage === "stand" || !pre) return false;
if ((pre.seed.split("|")[5] ?? "") !== "bt:performance" || pre.options.length !== 3) return false;
state.btBuffer = {
story: pre.story, systemNotice: pre.systemNotice, options: pre.options,
plannedDays: pre.plannedDays, genMs: pre.genMs, seed: pre.seed,
fromRealmIdx: arc.fromRealmIdx, toRealmIdx: arc.toRealmIdx,
};
state.pregen = null;
return true;
}
// 演出集緩衝生成（契機標記當下、契機集顯示時由 prefetchNext 觸發）：
// 生成期間玩家連壓三層也不重生——並發 prefetch 共用同一個 in-flight，
// 寫回只認弧身份不認集數，壓制順延後照樣入槽。立威集不在此備，
// 改在演出集閱讀時走 pregen 生成（閱讀＋雷劫互動遮等待）。
let btBufferGenInFlight: Promise<{ ready: boolean; genMs: number }> | null = null;
async function ensureBtBuffer(ctx: Ctx, state: GameState): Promise<{ ready: boolean; genMs: number }> {
if (adoptLegacyBtBuffer(state)) await saveState(ctx, state);
if (btBufferValid(state)) return { ready: true, genMs: state.btBuffer?.genMs ?? 0 };
if (btBufferGenInFlight) {
await btBufferGenInFlight.catch(() => null);
const fresh = await loadState(ctx);
if (fresh && btBufferValid(fresh)) return { ready: true, genMs: fresh.btBuffer?.genMs ?? 0 };
if (!fresh || fresh.breakthroughArc?.stage !== "choice") return { ready: false, genMs: 0 };
return ensureBtBuffer(ctx, fresh);
}
const arc = state.breakthroughArc;
if (!arc || arc.stage !== "choice") return { ready: false, genMs: 0 };
const { fromRealmIdx, toRealmIdx, performanceTurn } = arc;
btBufferGenInFlight = (async () => {
const plannedDays = planSpanDays(state);
const plan = planEpisode(state, performanceTurn, [], [], state.story);
const ai = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${state.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${plan.promptLine}${arcTimeText(state, performanceTurn, plannedDays) ?? `本集跨度約${formatSpan(plannedDays)}，點明歲月流逝勿寫成一天。`}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`,
{ brief: briefForTarget(state, performanceTurn), systemPrompt: plan.systemPrompt });
// 寫回只認弧身份：生成期間壓制順延（集數位移）照樣入槽；
// 已選當場/閉關進演出集或弧已結束就丟棄，不覆蓋新進度。
const fresh = await loadState(ctx);
if (!fresh || fresh.status !== "playing" || fresh.breakthroughArc?.stage !== "choice"
|| fresh.breakthroughArc.fromRealmIdx !== fromRealmIdx
|| fresh.breakthroughArc.toRealmIdx !== toRealmIdx) {
return { ready: false, genMs: ai.elapsedMs };
}
if (!btBufferValid(fresh)) {
// 生成期間玩家取消蓄勢：寫回時以最新狀態複查，觸發計畫已不成立就剝除
// 種子 skill 欄位失效（演出集自動觸發仍成立則保留），不讓過期種子入槽
const btSeed = seedHasSkill(plan.label)
&& !predictSignatureTrigger(fresh, fresh.breakthroughArc.performanceTurn)
? stripSkillSeed(plan.label) : plan.label;
fresh.btBuffer = {
story: ai.turn.story, systemNotice: ai.turn.systemNotice, options: ai.turn.options,
plannedDays, genMs: ai.elapsedMs, seed: btSeed, fromRealmIdx, toRealmIdx,
};
fresh.pregenGenHistoryMs = [...fresh.pregenGenHistoryMs, ai.elapsedMs].slice(-30);
await saveState(ctx, fresh);
}
return { ready: true, genMs: ai.elapsedMs };
})().finally(() => { btBufferGenInFlight = null; });
return btBufferGenInFlight;
}
const btMethodLabel = (method: string, kind: string): string =>
method === "instant" ? (kind === "築基試煉" ? "當場闖三關" : "當場渡劫")
: method === "seclusion" ? "閉關衝關" : method === "suppress" ? "壓制蓄勢" : "";
// 契機集選項：方式即契機，各有演出差異（離譜值影響：當場莽/閉關穩/壓制騷）。壓制上限三次計數
// （用戶 2026-12-25 定案，防無限壓制）：選項明示第幾次/共三次與連破預覽，
// 三次壓滿後選項只剩當場/閉關，強制突破。
const BT_SUPPRESS_RISK = [
"氣息內斂・對手看不透",
"修為躁動・險些壓不住，異象頻出",
"壓無可壓・天劫感應，壓完強制突破",
];
function btOptions(state: GameState): GameState["options"] {
const arc = state.breakthroughArc;
if (!arc) return state.options;
const target = realmName(arc.toRealmIdx + btSuppressBonus(arc));
const gate = arc.kind === "築基試煉";
const forced = arc.suppressCount >= BT_SUPPRESS_CAP;
const base: GameState["options"] = [
{ label: gate ? "當場闖三關，戰中築基" : "當場渡劫，戰中破境", style: "莽",
risk: forced ? "壓無可壓・當眾破境" : "接招頓悟・當眾破境",
rewardHint: `踏入${target}，威名大漲${forced ? "・蓄勢三層一次爆發" : ""}`,
karmaHint: "" },
{ label: "先接招，後閉關衝關", style: "穩",
risk: forced ? "壓無可壓・閉關衝關" : "閉關蓄勢・根基最穩",
rewardHint: `踏入${target}，壽元氣運雙收${forced ? "・蓄勢三層一次爆發" : ""}`,
karmaHint: "" },
];
if (forced) return base; // 壓制三次已滿：只剩當場/閉關，強制突破
const nth = arc.suppressCount + 1;
const nextSuppress = realmName(arc.toRealmIdx + Math.min(nth, BT_SUPPRESS_CAP));
return [...base,
{ label: `壓制蓄勢，扮豬吃虎（${nth}/${BT_SUPPRESS_CAP}）`, style: "騷",
risk: BT_SUPPRESS_RISK[arc.suppressCount] ?? BT_SUPPRESS_RISK[0] as string,
rewardHint: `蓄勢 +1 層（共 ${nth} 層），突破連破至${nextSuppress}`,
karmaHint: "" },
];
}
// 標記契機（結算/遷移共用）：本集劇情不動，選項換突破方式，集尾鉤子點明。
// 回傳是否新標記。呼叫端負責避開選宗門集/連戰非決戰集（順延到下一集再標）。
function markBreakthroughArc(state: GameState): boolean {
if (state.breakthroughArc || state.pendingTribulation || state.status !== "playing") return false;
if (state.realmIdx % LAYERS !== LAYERS - 1) return false;
const toRealmIdx = state.realmIdx + 1;
state.breakthroughArc = {
stage: "choice", fromRealmIdx: state.realmIdx, toRealmIdx,
kind: tribulationKindFor(toRealmIdx), method: "", suppressCount: 0,
choiceTurn: state.turn, performanceTurn: state.turn + 1, standTurn: state.turn + 2,
skillPerformanceFired: false,
};
state.cultivation = Math.max(state.cultivation, CULT_THRESHOLD);
state.options = btOptions(state);
if (!state.story.includes("契機已至")) {
state.story = `${state.story}\n——丹田深處轟然一震，${realmMajorName(majorOf(state.realmIdx))}九層圓滿，契機已至。下一集，是突破的關卡——怎麼破，由你選。`;
}
return true;
}
// 壓制蓄勢集模板劇情（零生成、零等待）：上限三次，每次劇情不同（用戶
// 2026-12-25 定案）——第一次氣息內斂對手看不透；第二次修為躁動險些壓不
// 住、異象頻出；第三次壓無可壓、天劫感應雷雲懸頂，強制下集突破。每階段
// 三版文案依集數輪換，不用日常集固定句式；段落敘述與純對話段混合排版
// （對話段以「開頭才走金色引用），同一般劇情。契機仍在、選項再換突破
// 方式；突破演出集在契機標記當下已預生成進獨立緩衝槽，壓制不失效、不重生。
function suppressTurn(state: GameState): AiTurn {
const arc = state.breakthroughArc;
const stage = stageFor(state);
const enemy = enemyFor(state);
const rival = state.rival;
const n = Math.min(arc?.suppressCount ?? 1, BT_SUPPRESS_CAP);
const foe = rival ? `${rival.archetype}「${rival.name}」` : enemy;
const open = rival
? `${stage}人聲鼎沸，${foe}${rival.signature}，躲在外援身後探頭叫囂：「${rival.catchphrase}」`
: `${stage}風起雲湧，${foe}當眾叫陣，台詞一句比一句難聽。`;
const pools: Record<number, string[]> = {
1: [
`${open}圍觀者竊竊私語——誰都沒看出，你丹田裡那股圓滿的氣息正被你一寸寸壓回經脈深處，蓄勢待發。\n「就這點修為，也配站在這裡？」\n對手搶攻而至，你側身避開，反手一掌震退，力道收得恰到好處，只露三分。對手臉色驟變，祭出底牌再撲，你指尖輕點，底牌應聲而碎——偏偏你的氣息始終深不可測，誰也摸不透深淺。\n「不可能……只露三分就震碎我的底牌？你藏得好深！」\n${foe}聲音發抖，狼狽退開。有老修士眯起眼睛，低聲道：「氣息內斂至此……此子在壓制修為，蓄勢一層，所圖甚大。」你垂眸斂息，轉身離去——契機還在掌心攥著，爆發之日，必連破數層。`,
`${stage}風聲獵獵，${foe}帶人圍了上來，話裡話外都在試探你的底。你只是笑著退了半步，把丹田裡翻湧的圓滿氣息又往深處壓了壓，面上半點不露。\n「怎麼，怕了？怕了就跪下磕頭！」\n話音未落，對方已欺身而上。你抬手格開，掌風掃過，對方連退七步才站穩，虎口震得發麻。你卻收手站在原地，氣息平穩得像一潭死水，誰也看不出深淺。\n「你……你剛才那一掌，到底用了幾分力？」\n你沒有回答，轉身穿過人群。身後議論聲漸起——扮豬吃虎的第一層蓄勢，已經壓穩了。`,
`消息傳得比風快，${stage}早已站滿看熱鬧的人，${foe}站在高處，居高臨下地打量你。你仰頭看向對方，丹田深處那股圓滿之力被你死死按住，連一絲威壓都不曾外洩。\n「九層圓滿而已，也敢來我面前晃？」\n對方縱身撲下，招式狠辣。你不退反進，肩膀一沉撞開攻勢，反手扣住對方手腕輕輕一送，對方便踉蹌著跌進人群，狼狽不堪。\n「九層圓滿……怎麼會有這種威壓？」\n你拍了拍衣袖上的灰，神色如常。九層圓滿不假——只是這圓滿，正在被你壓成一柄待出鞘的劍。`,
],
2: [
`${open}話音未落，你經脈深處轟然一震——壓了多日的圓滿修為躁動起來，靈氣不受控地外溢，頭頂憑空捲起靈氣漩渦，衣袍無風自動。\n「這氣息……要突破了？」\n圍觀者齊齊後退。你咬牙強壓，額角青筋暴起，那股即將衝破境界的威壓外洩一瞬，震得對手膝蓋一軟、底牌脫手——下一瞬又被你硬生生按回丹田，異象驟然收斂，只剩滿地狼藉證明剛才發生過什麼。\n「剛才那一下……是錯覺嗎？」\n${foe}臉色慘白，聲音都在抖。老修士臉色凝重：「第二次了。修為躁動成這樣還壓得住，此子的根基深不可測——再壓一次，怕是天都要看不下去。」你吐出一口濁氣，轉身離去，丹田裡那股力量像困獸撞籠，蓄勢兩層，隨時可能壓不住。`,
`${stage}上空靈氣忽然倒卷，落葉無風自旋，圍成一道肉眼可見的漩渦。${foe}正要開口叫陣，先被這異象噎得退了兩步——漩渦的中心，正是你。\n「你做了什麼？這是什麼妖法！」\n你閉目立在原地，雙手緩緩下壓。經脈裡暴漲的修為一寸寸退回丹田，漩渦隨之收斂，落葉簌簌墜地。等你睜眼時，氣息又恢復了深不可測的平靜，彷彿什麼都沒發生。\n「異象頻出還壓得住……這人到底在等什麼？」\n你邁步離開，腳下青石無聲裂開一道細紋。蓄勢兩層，壓得越狠，爆發時越驚人——只是這籠子，已經快關不住困獸了。`,
`夜色壓下來時，${foe}帶人堵在${stage}的出口，擺明了要趁你「狀態不穩」討個便宜。你看著來人，丹田裡的修為卻先一步躁動起來，靈光透體而出，在夜色裡亮得刺眼。\n「就是現在，壓不住了——一起上！」\n眾人撲上的瞬間，那股外洩的威壓轟然炸開，又被你咬牙收回。衝在最前面的三人被氣浪掀翻，剩下的人僵在原地，進也不是退也不是。\n「這哪是壓不住……這是故意露給我們看的！」\n你收斂氣息，緩步從他們中間走過，無人敢攔。第二次壓制，異象已經藏不住了——下一次，天劫怕是要親自來敲門。`,
],
3: [
`${open}可這一次，天先變了——你丹田裡的修為轟然暴漲再也按不回去，天地靈氣倒灌而下，頭頂雷雲以肉眼可見的速度匯聚，電光在雲層裡遊走，天劫感應鎖定了你。\n「天劫！要在這裡渡劫？」\n圍觀者驚呼四散，${foe}嚇得連滾帶爬退開老遠，叫囂全卡在喉嚨裡。你仰頭看著那團懸在頭頂的雷雲，雙手結印把暴漲的氣息一寸寸再壓回去——雷雲翻滾著不肯散，彷彿在等你鬆手的那一刻。\n「壓無可壓了……蓄勢三層，天劫都感應到了。」\n老修士喃喃自語。你轉身離去，步步生風，雷雲懸頂不散——契機攥到極限，下一次，必須突破，天劫已經在等你了。`,
`${stage}上空烏雲壓頂，悶雷一聲接一聲，像有什麼龐然大物在雲層後翻身。${foe}仰頭看了看天，又看了看你，臉色一點點白下去——雷雲的中心，始終罩在你頭頂。\n「你別過來！你身上帶著天劫，別過來！」\n你每往前一步，雲層裡的電光就亮一分。你停下腳步，雙手結印，硬生生把暴漲的修為第三次壓回丹田。雷聲漸漸悶下去，可那團雲就是不散，懸在半空，像一句沒說完的警告。\n「三層蓄勢……這一爆發，怕是要連破數層啊。」\n你轉身離去，衣袍被雷雲帶起的風吹得獵獵作響。壓無可壓——下一集，當場或閉關，必須給天劫一個交代。`,
`靈氣倒灌成柱，直衝雲霄，${stage}所有人都抬起了頭。${foe}站在人群邊緣，張著嘴，半天沒擠出一句叫囂——你丹田裡壓了三層的修為，已經把天劫都引來了。\n「不是突破不了……是一直在等！」\n電光在雲層裡遊走，鎖定你的氣機。你深吸一口氣，把最後一絲外洩的氣息也壓回經脈，雷雲翻滾著緩緩收攏，卻始終懸在你頭頂不肯離去。\n「壓到天劫提前來敲門，這種人……惹不起，惹不起。」\n人群自發讓開一條路。你從中間走過，步步生風——蓄勢三層已滿，爆發之日，就是連破之時。`,
],
};
const notices: Record<number, string> = {
1: "【系統】壓制蓄勢 1/3 層，氣息內斂對手看不透——契機仍在，突破時連破更多層！",
2: "【系統】壓制蓄勢 2/3 層，修為躁動險些壓不住、異象頻出——再壓一次便到極限！",
3: "【系統】壓制蓄勢 3/3 層，壓無可壓、天劫感應雷雲懸頂——下集強制突破，當場或閉關二選一！",
};
const pool = pools[n] ?? pools[1] as string[];
return {
story: pool[(state.turn + n) % pool.length] ?? pool[0] as string,
systemNotice: notices[n] ?? notices[1] as string,
options: FALLBACK_OPTIONS[state.turn % FALLBACK_OPTIONS.length] ?? FALLBACK_OPTIONS[0] as AiOption[],
};
}
interface SettleResult { breakthrough: string | null; ticketsGain: number; tribulationTriggered: string | null; tribulationDeferred: string | null; poolBefore: number; poolAfter: number }
// 機緣跳階發放（拍賣奪寶/賭石大漲）：築基後才需要——煉氣本就一集 1-3 層。
// 蓄勢待兌現，下一集推進結算時放行連破 2-3 層；多場機緣不疊加，取最強的一次。
// 回傳劇情化提示句（不露機制數字），未發放回 null。
function grantLeap(state: GameState, reason: string): string | null {
if (majorOf(state.realmIdx) < 1) return null;
const layers = rand(2, 3);
if (!state.pendingLeap || layers >= state.pendingLeap.layers) {
state.pendingLeap = { layers, reason, createdTurn: state.turn };
}
return `🌟 ${reason}，靈氣灌體、經脈轟鳴，修為隱隱鬆動——造化已至，連破在即！`;
}
// 修為結算（只在推進劇情 applyTurn 呼叫）：修為池在此釋放，小層突破依本集封頂
// （episodeRealmCap＝起始境界+可升層數：煉氣 3、築基後平常 1、機緣集 2-3；
// 跨大境界考驗觸發也計入封頂，渡劫跨境後不再釋放池中修為連破）；
// 跨大境界修為滿只觸發考驗（pendingTribulation），渡劫成功（resolveTribulation）
// 才真正跨境，丹藥無法跳過。封頂/考驗外的溢出全數回存修為池蓄勢，不浪費。
function settleCultivation(state: GameState, opts: { deferTribulation?: boolean } = {}): SettleResult {
let breakthrough: string | null = null;
let ticketsGain = 0;
let tribulationTriggered: string | null = null;
let tribulationDeferred: string | null = null;
const poolBefore = state.cultivationPool;
// 突破入口統一守衛（全路徑）：連戰決戰前不論劇情結算/丹藥池/機緣跳階，
// 一律封頂 0 層入蓄勢池。判定只看排程（state.turn 已是本集），不看種子標籤——
// 緩衝集標籤不符、選宗門撞期等漏路徑也擋得住（舊版只在 applyTurn 依標籤鎖，
// 標籤不符就整集解鎖破境）。決戰集才釋放結算；天劫觸發順延到落幕後下一集，
// 不在決戰集當場破大境界打斷連戰收尾。
const lockPlan = arcPlanRaw(state, state.turn);
const arcLockedNow = Boolean(lockPlan && !lockPlan.isFinale);
if (arcLockedNow && lockPlan) {
if (lockPlan.arc.lockedRealmIdx < 0) lockPlan.arc.lockedRealmIdx = state.realmIdx;
state.episodeRealmCap = Math.min(state.episodeRealmCap ?? state.realmIdx, state.realmIdx);
}
if (state.pendingTribulation) {
// 待渡期間不結算突破：超出滿格的部分回存修為池，渡後下集釋放
const over = Math.max(0, state.cultivation - CULT_THRESHOLD);
state.cultivationPool += over;
state.cultivation = Math.min(state.cultivation, CULT_THRESHOLD);
return { breakthrough, ticketsGain, tribulationTriggered, tribulationDeferred, poolBefore, poolAfter: state.cultivationPool };
}
// 保底封頂：就算呼叫端忘了設本集上限，也依節奏夾限（煉氣 3 層、築基後 1 層）
if (state.episodeRealmCap === null) {
state.episodeRealmCap = state.realmIdx + (majorOf(state.realmIdx) === 0 ? 3 : 1);
}
// 釋放修為池：與本集劇情修為合併結算，封頂外的部分再回存池中蓄勢
state.cultivation += state.cultivationPool;
state.cultivationPool = 0;
while (state.cultivation >= CULT_THRESHOLD) {
const nextIdx = state.realmIdx + 1;
// 本集連破到頂（含丹藥池釋放與考驗觸發）後，溢出回存修為池等機緣集釋放
if (state.episodeRealmCap !== null && nextIdx > state.episodeRealmCap) {
const excess = state.cultivation - (CULT_THRESHOLD - 1);
state.cultivationPool += excess;
state.cultivation = CULT_THRESHOLD - 1;
break;
}
if (isMajorGate(nextIdx)) {
const kind = tribulationKindFor(nextIdx);
if (opts.deferTribulation) {
// 決戰集天劫順延：修為蓄滿停在九層、溢出回池，連戰落幕後下一集才引動天劫
state.cultivationPool += Math.max(0, state.cultivation - (CULT_THRESHOLD - 1));
state.cultivation = CULT_THRESHOLD - 1;
tribulationDeferred = kind;
break;
}
// 突破四集弧：修為滿格停在九層、溢出回存修為池，只回傳契機訊號——
// 不再結算當下突然彈渡劫；applyTurn 標記契機，本集選項換突破方式，
// 玩家選當場/閉關時才真正引動 pendingTribulation（chooseOption）。
state.cultivationPool += Math.max(0, state.cultivation - (CULT_THRESHOLD - 1));
state.cultivation = CULT_THRESHOLD - 1;
tribulationTriggered = kind;
break;
}
state.cultivation -= CULT_THRESHOLD;
state.realmIdx += 1;
state.breakthroughs += 1;
bumpTasks(state, "breakthrough", 1);
state.maxHp += 10;
state.hp = Math.min(state.maxHp, state.hp + 30);
ticketsGain += 1;
breakthrough = realmName(state.realmIdx);
}
if (state.cultivation < 0) state.cultivation = 0;
return { breakthrough, ticketsGain, tribulationTriggered, tribulationDeferred, poolBefore, poolAfter: state.cultivationPool };
}

// 丹藥修為入池（服丹/自動服用共用）：只累積、不突破，
// 突破只在推進劇情結算（settleCultivation）發生，戰前準備嗑丹不跳境。
function bankCultivation(state: GameState, gain: number): number {
state.cultivationPool += gain;
return state.cultivationPool;
}

// 消耗品/丹藥即時結算，不進背包囤積；丹藥修為乘靈根倍率後入修為池
// （不直接突破，推進劇情結算時才依封頂釋放），並分經驗餵靈寵
function consumeEffect(state: GameState, def: { name: string; type: string; rarity: string }): string {
const scale = 1 + majorOf(state.realmIdx);
if (def.name.includes("靈石袋")) {
const gain = (def.rarity === "靈品" ? 200 : 80) * scale;
state.spiritStones += gain;
return `靈石 +${gain}`;
}
// 抽卡券已退出獎池（只由任務/劇情/突破/渡劫領取）；此分支只結算舊存檔背包裡的存量券包
if (def.name.includes("抽卡券")) {
state.tickets += 1;
return "抽卡券 +1";
}
const cult = Math.min(MAX_CULT_PER_PILL, Math.round((PILL_CULT[def.rarity] ?? 20) * effRootMult(state)));
const power = RARITY_POWER[(def.rarity as Rarity)] ?? 5;
state.hp = clamp(state.hp + power * 2, 0, state.maxHp);
bumpTasks(state, "cultivation", cult);
bankCultivation(state, cult);
let petNote = "";
const pet = [...state.inventory].filter((i) => i.type === "靈寵")
.sort((a, b) => effPower(b) - effPower(a))[0];
if (pet) {
const expGain = Math.ceil(cult / 2);
pet.exp += expGain;
let leveled = false;
while (pet.level < MAX_ITEM_LEVEL && pet.exp >= petExpNeed(pet.level)) { pet.exp -= petExpNeed(pet.level); pet.level += 1; leveled = true; }
if (pet.level >= MAX_ITEM_LEVEL) pet.exp = 0;
const petAwaken = leveled && (pet.level === 5 || pet.level === MAX_ITEM_LEVEL) ? tryAwaken(pet) : null;
petNote = leveled ? `，${pet.name}升至 +${pet.level}${pet.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}（戰力 ${effPower(pet)}）${petAwaken ? `；${petAwaken}` : ""}`
: pet.level >= MAX_ITEM_LEVEL ? `，${pet.name}已滿級` : `，${pet.name}經驗 +${expGain}`;
}
return `修為 +${cult}，氣血回復` + petNote;
}

// ---------- 神器覺醒詞綴（流派多樣、只加不減） ----------
// 後期神器固定化解法：同名神器每次獲得/升級/里程碑隨機覺醒不同流派詞綴，
// 兩把東皇鐘可以一把破軍主攻、一把聚寶生財；背包可花靈石洗鍊單條詞綴重擲。
// 不懲罰：詞綴只新增/升級，洗鍊是玩家自選的賭局；戰力詞綴單件夾 +36% 不破品級階梯，
// 修為/靈石/聲望詞綴全域夾 25/25/20%（與被動寶物疊加仍由抽卡淨消耗回收，模擬驗證）。
type Affix = z.infer<typeof affixSchema>;
const AFFIX_SCHOOL_WORDS: Record<string, string[]> = {
"破軍": ["裂空", "鋒芒", "斬仙", "貫日", "破陣"],
"玄武": ["鎮嶽", "不動", "玄甲", "鎮海", "磐石"],
"青囊": ["回春", "靈泉", "悟道", "培元", "天心"],
"聚寶": ["生財", "納福", "金蟾", "寶光", "聚靈"],
"威名": ["震天", "揚名", "懾眾", "天威", "立威"],
"天機": ["窺天", "鴻運", "天眷", "機緣", "星引"],
};
const AFFIX_KIND_SCHOOL: Record<string, string[]> = {
power: ["破軍", "破軍", "破軍", "玄武"], cult: ["青囊"], stones: ["聚寶"],
rep: ["威名"], luck: ["天機"], dur: ["玄武"],
};
const affixEligible = (i: { type: string; rarity: string }) =>
isDurable(i.type) && (i.rarity === "寶品" || i.rarity === "仙品" || i.rarity === "神品");
function affixEffectText(a: Affix): string {
if (a.kind === "power") return `戰力 +${a.value}%`;
if (a.kind === "cult") return `修為收益 +${a.value}%`;
if (a.kind === "stones") return `靈石收益 +${a.value}%`;
if (a.kind === "rep") return `聲望收益 +${a.value}%`;
if (a.kind === "luck") return `每集氣運 +${a.value}`;
return `耐久上限 +${a.value}`;
}
function rollAffix(item: Item): Affix {
const kind = pick(["power", "power", "power", "power", "power", "power", "power", "power", "power", "power",
"power", "power", "power", "power", "power", "power", "power",
"cult", "cult", "cult", "cult", "cult", "cult", "cult", "cult", "cult",
"stones", "stones", "stones", "stones", "stones", "stones", "stones", "stones",
"rep", "rep", "rep", "rep", "rep", "rep",
"luck", "luck", "luck", "luck", "luck",
"dur", "dur", "dur", "dur", "dur"] as const); // 權重 power34/cult18/stones16/rep12/luck10/dur10
const school = pick(AFFIX_KIND_SCHOOL[kind] ?? ["破軍"]);
const words = AFFIX_SCHOOL_WORDS[school] ?? ["覺醒"];
const used = new Set(item.affixes.map((a) => a.label));
let word = pick(words);
for (let n = 0; n < 6 && used.has(`${school}・${word}`); n++) word = pick(words);
const rarityBonus = item.rarity === "神品" ? 4 : item.rarity === "仙品" ? 2 : 0;
const value = kind === "power" ? rand(6, 12) + rarityBonus
: kind === "luck" ? rand(1, 3)
: kind === "dur" ? rand(2, 5) + (item.rarity === "神品" ? 1 : 0)
: rand(4, 6) + (item.rarity === "神品" ? 2 : item.rarity === "仙品" ? 1 : 0);
return { id: uid(), school, kind, value, label: `${school}・${word}` };
}
// 覺醒一條詞綴或升級既有詞綴（滿 3 條時），回傳劇情化文字；無可覺醒回 null
function tryAwaken(item: Item): string | null {
if (!affixEligible(item)) return null;
if (item.affixes.length < 3) {
const affix = rollAffix(item);
item.affixes = [...item.affixes, affix];
if (affix.kind === "dur") { item.maxDurability += affix.value; item.durability += affix.value; }
return `✦ 神器覺醒：「${item.name}」覺醒詞綴【${affix.label}】${affixEffectText(affix)}`;
}
const upgradable = item.affixes.filter((a) =>
a.kind === "power" ? a.value < 14 && affixPowerPct(item) < AFFIX_POWER_CAP
: a.kind === "luck" ? a.value < 4
: a.kind === "dur" ? a.value < 6
: a.value < 10);
const target = upgradable.length ? pick(upgradable) : null;
if (!target) return null;
const gain = target.kind === "luck" || target.kind === "dur" ? 1
: target.kind === "power" ? Math.min(2, AFFIX_POWER_CAP - affixPowerPct(item), 14 - target.value)
: Math.min(2, 10 - target.value);
if (gain <= 0) return null;
target.value += gain;
if (target.kind === "dur") { item.maxDurability += gain; item.durability += gain; }
return `✦ 詞綴進階：「${item.name}」【${target.label}】升至${affixEffectText(target)}`;
}
// 詞綴全域加成（損壞待修不生效，與戰力一致）；全域夾限防堆疊雪崩
function affixTotals(state: GameState): { cult: number; stones: number; rep: number; luck: number } {
const totals = { cult: 0, stones: 0, rep: 0, luck: 0 };
for (const item of state.inventory) {
if (!isDurable(item.type) || isBroken(item)) continue;
for (const a of item.affixes) {
if (a.kind === "cult") totals.cult += a.value;
else if (a.kind === "stones") totals.stones += a.value;
else if (a.kind === "rep") totals.rep += a.value;
else if (a.kind === "luck") totals.luck += a.value;
}
}
totals.cult = Math.min(25, totals.cult);
totals.stones = Math.min(25, totals.stones);
totals.rep = Math.min(20, totals.rep);
totals.luck = Math.min(6, totals.luck);
return totals;
}
const rerollAffixCost = (_state: GameState, item: Item) =>
({ "寶品": 300, "仙品": 800, "神品": 2000 } as Record<string, number>)[item.rarity] ?? 300;
const rerollAffixPrice = (state: GameState, item: Item) =>
rerollAffixCost(state, item) * (1 + majorOf(state.realmIdx));

// 取得物品總入口，依道具分類結算：
// 靈根→自動融合；唯一/耐久重複→轉化成長（等級+1補耐久）不堆疊；
// 凡品非消耗品（符籙除外）→自動分解；丹藥消耗品→自動服用；符籙→堆疊入包
function gainItem(state: GameState, def: ItemDef): Item {
if (def.convertedFrom) {
const effect = applyGrowthEssence(state, def.rarity);
return displayItem(def, "convert", `已擁有唯一道具「${def.convertedFrom}」，轉化為成長精華：${effect}`);
}
if (isSpiritRoot(def.name)) {
return displayItem(def, "fuse", fuseSpiritRoot(state, def.name, def.rarity));
}
if (def.rarity === "凡品" && !isConsumable(def.type) && def.type !== "符籙") {
const stones = 5 * (1 + majorOf(state.realmIdx));
state.spiritStones += stones;
return displayItem(def, "decompose", `靈石 +${stones}`);
}
if (state.autoUseConsumables && isConsumable(def.type)) {
return displayItem(def, "use", consumeEffect(state, def));
}
const existing = state.inventory.find((i) => (i.baseName || i.name) === def.name || i.name === def.name);
if (existing && (isDurable(def.type) || def.type === "體質")) {
if (existing.maxDurability > 0) existing.durability = existing.maxDurability;
if (existing.level >= MAX_ITEM_LEVEL) {
// 滿級重複獲得不再只是換靈石：必覺醒/進階一條詞綴，神器越抽越有個性
const awaken = tryAwaken(existing);
return displayItem({ ...def, name: existing.name, baseName: def.name, evoStage: existing.evoStage, affixes: existing.affixes }, "convert",
`已擁有且「${existing.name}」已滿級 +${MAX_ITEM_LEVEL}，轉化為成長精華：${essenceToStones(state, def.rarity)}${existing.maxDurability > 0 ? "，耐久補滿" : ""}${awaken ? `；${awaken}` : ""}`);
}
existing.level += 1;
const awaken = existing.level === 5 || existing.level === MAX_ITEM_LEVEL || Math.random() < 0.35
? tryAwaken(existing) : null;
return displayItem({ ...def, name: existing.name, baseName: def.name, evoStage: existing.evoStage, affixes: existing.affixes }, "convert",
`已擁有，轉化為成長精華：等級 +1（現 +${existing.level}${existing.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}，戰力 ${effPower(existing)}）${existing.maxDurability > 0 ? "，耐久補滿" : ""}${awaken ? `；${awaken}` : ""}`);
}
if (existing) { existing.count += 1; return { ...existing }; }
const item = addItem(state, def);
// 首次獲得覺醒：仙品/神品必覺醒一條流派詞綴，寶品 35%——同名神器從入手就不一樣
if (affixEligible(item) && (item.rarity !== "寶品" || Math.random() < 0.35)) {
const awaken = tryAwaken(item);
if (awaken) { item.autoKind = "awaken"; item.autoEffect = awaken; }
}
return item;
}

// 任務達成當下自動結算領獎＋刷新新任務，回傳提示
function settleTasks(state: GameState): string[] {
const notices: string[] = [];
for (let i = 0; i < state.tasks.length; i++) {
const task = state.tasks[i];
if (!task || task.claimed || task.progress < task.target) continue;
task.claimed = true;
state.tickets += task.rewardTickets;
state.spiritStones += task.rewardStones;
state.completedTasks = [
{ id: task.id, title: task.title, rewardTickets: task.rewardTickets, rewardStones: task.rewardStones, turn: state.turn },
...state.completedTasks,
].slice(0, 20);
notices.push(`🎯 任務「${task.title}」完成，自動領取：${task.rewardTickets > 0 ? `抽卡券 x${task.rewardTickets}、` : ""}靈石 ${task.rewardStones}`);
const others = state.tasks.filter((t, j) => j !== i && !t.claimed).map((t) => t.kind);
state.tasks[i] = makeTask(state, others);
}
return notices;
}

function totalPower(state: GameState): number {
return state.inventory.reduce((sum, i) =>
sum + ((isDurable(i.type) && !isBroken(i)) || i.type === "體質" ? effPower(i) : 0), 0);
}

// ---------- 任務 ----------
const TASK_TEMPLATES: { kind: string; title: string; desc: string; base: number}[] = [
{ kind: "faceSlap", title: "打臉任務", desc: "讓瞧不起你的人當眾下不來台", base: 1},
{ kind: "turns", title: "歷練任務", desc: "推進劇情，闖蕩修仙界", base: 5},
{ kind: "cultivation", title: "修煉任務", desc: "累積獲得修為", base: 800},
{ kind: "draws", title: "抽卡任務", desc: "在系統卡池抽卡", base: 10},
{ kind: "breakthrough", title: "突破任務", desc: "突破境界（小境界亦可）", base: 2},
{ kind: "reputation", title: "揚名任務", desc: "累積提升聲望", base: 30},
];

function makeTask(state: GameState, excludeKinds: string[]): GameTask {
const pool = TASK_TEMPLATES.filter((t) =>!excludeKinds.includes(t.kind));
const t = pick(pool.length? pool: TASK_TEMPLATES);
const scale = 1 + Math.floor(state.realmIdx / LAYERS);
const target = t.kind === "cultivation" || t.kind === "reputation"? t.base * scale: t.base + Math.floor(scale / 2);
const mult = state.systemType === "任務系統"? 1.5: 1;
return {
id: uid(), title: t.title, desc: `${t.desc}（${target}）`, kind: t.kind,
target, progress: 0,
rewardTickets: t.kind === "draws" ? 0 : Math.max(1, Math.round(mult)),
rewardStones: Math.round((t.kind === "draws" ? rand(15, 35) : rand(80, 180)) * scale * mult),
claimed: false,
};
}

function bumpTasks(state: GameState, kind: string, amount: number): void {
for (const t of state.tasks) {
if (t.kind === kind &&!t.claimed) t.progress = Math.min(t.target, t.progress + amount);
}
}

function checkAchievements(state: GameState): void {
const add = (a: string) => { if (!state.achievements.includes(a)) state.achievements.push(a);};
if (state.breakthroughs >= 1) add("初窺門徑：首次突破");
if (state.realmIdx >= 18) add("金丹真人：踏入金丹期");
if (state.realmIdx >= 27) add("元嬰老祖：踏入元嬰期");
if (state.realmIdx >= 45) add("化神大能：踏入化神期");
if (state.faceSlaps >= 5) add("打臉專業戶：打臉 5 次");
if (state.faceSlaps >= 15) add("莫欺少年窮：打臉 15 次");
if (state.inventory.some((i) => i.rarity === "神品") || state.spiritRoot.tier >= 4) add("天命之子：擁有神品或混沌靈根");
if (state.totalDraws >= 50) add("抽卡狂魔：累計抽卡 50 次");
if (state.reputation >= 500) add("名震一方：聲望 500");
if (state.rival && state.rival.faceSlaps >= 3) add(`宿敵克星：打臉「${state.rival.name}」3 次`);
if (state.pastRivals.length) add("望塵莫及：宿敵徹底跟不上，仰望退場");
if (state.lastTribulation) add(`渡劫者：成功渡過${state.lastTribulation.kind}`);
if (state.arcHistory.length >= 1) add("連戰成名：打完一場大事件連戰");
if (state.arcHistory.length >= 3) add("大事件主角：打完三場大事件連戰");
if (state.inventory.some((i) => i.affixes.length >= 3)) add("神器覺醒：單件寶物覺醒三條流派詞綴");
if (state.evoHistory.length >= 1) add("進化初現：完成第一次神器/靈寵進化");
if (state.inventory.some((i) => evoStageOf(i) >= 2)
|| state.protoCollection.some((e) => evoStageOf(e) >= 2)) add("終極形態：任一寶物進化至二階");
if (state.inventory.some((i) => (i.baseName || i.name) === "祖龍幼崽" && evoStageOf(i) >= 2)) add("祖龍現世：祖龍幼崽進化為祖龍");
if (state.signatureSkill.stage >= 1) add(`本命覺醒：${signatureSkillDef(state.signatureSkill.id)?.name ?? "本命技"}`);
if (state.signatureSkill.stage >= 2) add("本命二階：本命技進化真解");
if (state.signatureSkill.stage >= 3) add("本命終極：本命技三階終極形態");
if (state.realmIdx >= 81) add("白日飛升：踏入仙界篇");
if (state.realmIdx >= 117) add("準聖大能：混沌海稱尊");
if (state.realmIdx >= 135) add("天道主宰：與天道平起平坐");
}

// ---------- 離譜值系統（取代因果，零額外生成） ----------
// 用戶定案 2026-12-25（AB 實測＋數值模擬後）：隱藏離譜值初始 30，每集選項
// 結算先衰減 15% 再加（莽+8/騷+22/穩-12，夾 0-95），生成時依檔位塞一句
// 瘋狂度指令。日常選擇（莽多騷中穩少）維持常態到微瘋，連選騷才衝離譜/
// 癲狂，選穩降溫；癲狂檔加因果承接約束防連貫崩壞（AB 實測高檔連貫下降）。
// 預生成管線下本集選擇影響下下集生成（緩衝集已備好），跨檔衝上離譜/癲狂
// 時顯示集模板補一句異象即時回饋（applyTurn），不重跑生成、零等待不破。
const ABSURD_DELTA: Record<string, number> = { "莽": 8, "騷": 22, "穩": -12 };
const ABSURD_TIERS = [
{ max: 20, name: "克制", line: "本集克制寫實：交鋒乾脆俐落、對手反應合理，爽點靠實力碾壓，不堆異象。" },
{ max: 40, name: "常態", line: "本集常態爽文節奏：打臉乾脆、圍觀震驚、對手心態變化，場面熱鬧但不失控。" },
{ max: 65, name: "微瘋", line: "本集微瘋：加入一個出人意料的反轉或騷操作，對手反應誇張一級，圍觀集體失態。" },
{ max: 85, name: "離譜", line: "本集高度離譜：連環反轉、對手心態崩塌當眾社死、異象或寶物認主等誇張場面至少兩個，台詞更癲；但因果承接清楚，上集鉤子與本集事件接得上，主角必贏邏輯不崩。" },
{ max: 96, name: "癲狂", line: "本集癲狂離譜：天道、圍觀、對手全員失態，多重反轉疊加，場面越大越好；但守因果承接——上集鉤子、本集對手與勝負邏輯必須連貫，境界不亂寫，主角必贏。" },
] as const;
function absurdTier(value: number): { name: string; line: string; rank: number } {
const v = Math.max(0, Math.min(95, value));
const idx = ABSURD_TIERS.findIndex((t) => v < t.max);
const tier = ABSURD_TIERS[idx < 0 ? ABSURD_TIERS.length - 1 : idx] as typeof ABSURD_TIERS[number];
return { name: tier.name, line: tier.line, rank: idx < 0 ? ABSURD_TIERS.length - 1 : idx };
}
const absurdityLine = (state: GameState): string => absurdTier(state.absurdity).line;
// 選項結算更新：先衰減 15%（向常態回落）再加風格增量，封頂 95 不無限癲狂
function updateAbsurdity(state: GameState, style: string): void {
const delta = ABSURD_DELTA[style] ?? 0;
state.absurdity = Math.max(0, Math.min(95, Math.round(state.absurdity * 0.85) + delta));
}
// 跨檔即時回饋句（模板插入，不生成）：衝上離譜/癲狂當集補異象，輪換不重複
const ABSURD_ESCALATION = [
"話音未落，天邊異象陡生，雲層翻湧如潮，在場眾人齊齊變色——這一幕，已經超出所有人的預料。",
"就在此時，異象沖天而起，圍觀者集體失態，有人腿軟跪倒，有人喃喃自語不敢相信眼前所見。",
"天地靈氣忽然暴走匯聚，異象連連，連遠處閉關的老怪都被驚動，神識齊刷刷探了過來。",
"場面徹底失控——異象、驚呼、倒吸涼氣聲浪一波高過一波，所有人都意識到：事情鬧大了。",
] as const;

// ---------- 因果標籤系統（休眠保留，2026-12-25 退場） ----------
// 欄位與分類函數保留供存檔相容與日後恢復；KARMA_DORMANT 開啟期間不記帳、
// 不觸發、不影響抽籤與跳階，選項不帶因果預告。離譜值取代其長期累積角色。
const KARMA_DORMANT = true;
type KarmaAxis = "benevolence" | "enmity" | "fame" | "fortune" | "ruthless";
interface KarmaClass {
kind: string; strong: boolean;
axes: Partial<Record<KarmaAxis, number>>;
hint: string; tagVerb: string;
}
function classifyKarma(label: string, thrill: string, style: string): KarmaClass {
// 標籤文字權重高於爽點：爽點裡的殺陣/鎮壓是場面詞，不該蓋過行動本身的性質
const text = `${label}${label}${thrill}`;
const score = (re: RegExp) => (text.match(new RegExp(re.source, "g")) ?? []).length;
const scores = {
ruthless: score(/血洗|煉魂|滅門|屠|魔功|斬草除根/),
gratitude: score(/放過|饒|救下|救人|收留|施捨|護送|幫忙|結交|報恩/),
enmity: score(/殺|滅|清算|奪|搶|廢掉|羞辱|打臉|鎮壓|碾壓/),
fame: score(/當眾|立威|大比|擂台|揚名|宣告|連勝|社死/),
fortune: score(/秘境|寶圖|撿漏|拍賣|傳承|夜探|探寶|奇遇|認主|探|布陣|線索/),
debt: score(/拜入|投身|結盟|承諾|約定|拜師|靠山/),
};
const best = (Object.entries(scores) as [string, number][]).sort((a, b) => b[1] - a[1])[0];
const kind = best && best[1] > 0 ? best[0] : "";
if (kind === "ruthless") return {
kind: "ruthless", strong: true, axes: { ruthless: 6, enmity: 4 },
hint: "🧶 狠辣↑仇家↑・仇家遲早尋仇", tagVerb: "下手狠辣、仇家記恨在心",
};
if (kind === "gratitude") return {
kind: "gratitude", strong: true, axes: { benevolence: 6 },
hint: "🧶 善緣↑・埋下報恩因果", tagVerb: "出手相助、結下善緣",
};
if (kind === "enmity") return {
kind: "enmity", strong: true, axes: { enmity: 5, fame: 2 },
hint: "🧶 仇家↑威名↑・對方背後有人", tagVerb: "當眾清算對手、結下仇怨",
};
if (kind === "fame") return {
kind: "fame", strong: true, axes: { fame: 6 },
hint: "🧶 威名↑・挑戰者聞名而來", tagVerb: "當眾立威、名聲傳開",
};
if (kind === "fortune") return {
kind: "fortune", strong: true, axes: { fortune: 6 },
hint: "🧶 機緣↑・線索指向下一場造化", tagVerb: "摸到機緣線索",
};
if (kind === "debt") return {
kind: "debt", strong: true, axes: { benevolence: 3, fame: 3 },
hint: "🧶 人情↑威名↑・靠山人情要還", tagVerb: "結下人情與靠山",
};
if (style === "莽") return {
kind: "enmity", strong: false, axes: { enmity: 2, fame: 2 },
hint: "🧶 威名↑・仇家暗中記帳", tagVerb: "正面硬剛、樹敵立威",
};
if (style === "穩") return {
kind: "fortune", strong: false, axes: { benevolence: 1, fortune: 2 },
hint: "🧶 機緣↑・悶聲佈局留後手", tagVerb: "暗中佈局、留了後手",
};
return {
kind: "fortune", strong: false, axes: { fortune: 3, fame: 1 },
hint: "🧶 機緣↑・騷操作引來關注", tagVerb: "反套路出圈、引來各方關注",
};
}
export const karmaHintFor = (label: string, thrill: string, style: string) => // 休眠保留（選項不再顯示因果預告）
classifyKarma(label, thrill, style).hint;

// 選項結算記因果：傾向累積＋（強關鍵詞或待觸發不多時）埋具體標籤，2-3 集後到期觸發
function recordKarma(state: GameState, option: { label: string; risk: string; style: string }): string[] {
if (KARMA_DORMANT) return []; // 休眠：不記因果帳（離譜值在 chooseOption 結算）
const cls = classifyKarma(option.label, option.risk, option.style);
for (const [axis, delta] of Object.entries(cls.axes) as [KarmaAxis, number][]) {
state.karma[axis] = Math.max(0, Math.min(100, state.karma[axis] + delta));
}
const lines: string[] = []; // 傾向數值是內部機制，不給玩家看
const pending = state.karmaTags.filter((t) => t.status === "pending");
if (cls.strong || pending.length < 2) {
if (pending.length >= 4) {
// 待觸發滿了：最舊的因果合併壓縮進傾向值，交代失效不堆積
const oldest = pending[0];
if (oldest) {
oldest.status = "expired";
oldest.resolvedTurn = state.turn;
// 舊因果沉澱，靜默處理
}
}
const tag = {
id: uid(), kind: cls.kind,
text: `第${state.turn}集你「${option.label}」，${cls.tagVerb}`,
createdTurn: state.turn, dueTurn: state.turn + rand(2, 3),
status: "pending" as const, resolvedTurn: 0,
};
state.karmaTags = [...state.karmaTags, tag].slice(-12);
// 因果已埋下，兌現時才以劇情呈現，不預告集數
}
return lines;
}

const KARMA_TRIGGER: Record<string, { event: string; desc: string }> = {
gratitude: { event: "故人重逢", desc: "受過恩惠的人找上門報恩，送上靈石寶物並當眾替主角撐腰" },
enmity: { event: "夜襲反殺", desc: "仇家帶外援夜襲尋仇，被主角反殺清算、戰利品全收" },
ruthless: { event: "清算舊帳", desc: "仇家集結尋仇，主角狠辣清算到底、全場膽寒" },
fame: { event: "宗門大比", desc: "聞名而來的挑戰者當眾叫陣，被主角一招鎮壓、威名再漲" },
fortune: { event: "天降機緣", desc: "先前線索兌現，秘境傳承找上門，主角大賺" },
debt: { event: "故人重逢", desc: "靠山人情兌現，長老使者親臨撐腰、好處送上門" },
};
// 到期標籤強制觸發：提示詞只帶原事件一句話＋兌現方向，零額外生成
function karmaInstruction(state: GameState, targetTurn: number, excludeTagIds: string[] = []):
{ text: string; tagId: string; forcedEvent: string } | null {
if (KARMA_DORMANT) return null; // 休眠：不強制觸發因果事件
const due = state.karmaTags
.filter((t) => t.status === "pending" && t.dueTurn <= targetTurn && !excludeTagIds.includes(t.id))
.sort((a, b) => a.dueTurn - b.dueTurn)[0];
if (!due) return null;
const trigger = KARMA_TRIGGER[due.kind] ?? KARMA_TRIGGER.fortune as { event: string; desc: string };
return {
tagId: due.id,
forcedEvent: trigger.event,
text: `因果觸發：${due.text}，本集兌現這段因果——${trigger.desc}。`,
};
}
// 本集結算兌現/失效因果標籤＋傾向值長期效應（善緣報恩、威名漲聲望、機緣添氣運）
function settleKarma(state: GameState, seed: string): string[] {
if (KARMA_DORMANT) return []; // 休眠：不兌現因果標籤/傾向效應
const lines: string[] = [];
const tagId = seed.split("|")[4] ?? "";
if (tagId) {
const tag = state.karmaTags.find((t) => t.id === tagId && t.status === "pending");
if (tag) {
tag.status = "triggered";
tag.resolvedTurn = state.turn;
const scale = 1 + majorOf(state.realmIdx);
if (tag.kind === "gratitude" || tag.kind === "debt") {
const gain = 300 * scale;
state.spiritStones += gain;
lines.push(`🧶 故人上門報恩，當眾替你撐腰，靈石 +${gain}`);
} else if (tag.kind === "fame") {
state.reputation += 30;
lines.push("🧶 聞名而來的挑戰者當眾叫陣，被你一招鎮壓，聲望 +30");
} else if (tag.kind === "fortune") {
state.tickets += 1;
lines.push("🧶 先前的機緣線索兌現，造化找上門，抽卡券 +1");
} else {
state.reputation += 20;
lines.push("🧶 仇家帶人尋仇，反被你清算到底，聲望 +20");
}
}
}
// 錯過觸發窗口的標籤交代失效（5 集內必觸發或交代，不無限拖）；
// 大事件弧期間因果順延到弧後兌現，不因連戰佔集而失效
const inArc = Boolean((state.eventArc && state.turn >= state.eventArc.startTurn
&& state.turn < state.eventArc.startTurn + state.eventArc.totalStages)
|| state.breakthroughArc); // 突破弧期間因果同樣順延，不因佔集失效
for (const tag of state.karmaTags) {
if (!inArc && tag.status === "pending" && tag.dueTurn + 1 < state.turn) {
tag.status = "expired";
tag.resolvedTurn = state.turn;
// 錯過的因果靜默了結
}
}
// 傾向值長期效應：累積夠高就持續回饋，選擇的長期後果看得見
if (state.karma.benevolence >= 40 && Math.random() < 0.3) {
const gain = 200 * (1 + majorOf(state.realmIdx));
state.spiritStones += gain;
lines.push(`💚 故人暗中送來靈石 +${gain}`);
}
if (state.karma.fame >= 40) {
state.reputation += 10;
lines.push("📣 威名遠播，聲望 +10");
}
if (state.karma.fortune >= 40) {
state.luck = Math.min(200, state.luck + 2);
lines.push("🍀 機緣接連砸臉，氣運 +2");
}
if (state.karma.enmity >= 50 && Math.random() < 0.3) {
state.reputation += 15;
lines.push("⚔️ 又有仇家來送人頭，聲望 +15");
}
// 軟上限衰減：傾向長期保留，但衝太高會慢慢沉澱，避免單軸無限膨脹
for (const axis of Object.keys(state.karma) as KarmaAxis[]) {
if (state.karma[axis] > 70) state.karma[axis] -= 2;
}
return lines;
}

// ---------- 大事件弧（跨 2-3 集連戰） ----------
// 後期節奏化解法：每約 9-12 集一場大事件，連續 2-3 集同一戰場、對手逐集升級
// （車輪戰群雄→壓軸天驕→幕後大佬），獎勵梯度遞增（靈石 x1.3→x1.6→決戰 x2.2、
// 決戰必掉寶品以上＋抽卡券＋跳階蓄勢＋神器覺醒）。伺服器狀態機排程定案，
// 預生成依集數純函數判定階段、提示詞只注入一行連續性標籤，不分叉、命中率不降。
// 詞綴共鳴：大事件有偏好流派，持有該流派詞綴額外 +15% 靈石（只有加成、不剋制懲罰）。
interface ArcDef {
titles: string[]; scene: string; stageLabels: string[]; foes: string[]; favored: string[];
}
const ARC_DEFS: Record<string, ArcDef> = {
gauntlet: {
titles: ["群雄連戰擂台", "生死連戰擂台", "諸雄車輪戰"], scene: "連戰擂台",
stageLabels: ["車輪戰開場", "壓軸對決", "幕後大佬決戰"],
foes: ["車輪戰群雄與各路天驕", "壓軸天驕帶著外援壓陣", "幕後大佬親臨擂台"],
favored: ["破軍", "威名"],
},
secret: {
titles: ["上古秘境開啟", "無主秘境現世", "秘境傳承出世"], scene: "秘境深處",
stageLabels: ["入口爭奪", "深處探寶", "核心傳承"],
foes: ["秘境入口爭奪的各路強者", "秘境深處守護獸與機關殺陣", "核心傳承守護者"],
favored: ["天機", "青囊"],
},
sectwar: {
titles: ["宗門大戰", "山門保衛戰", "正魔大戰"], scene: "山門石階",
stageLabels: ["山門夜襲", "大陣攻防", "宗主決戰"],
foes: ["夜襲先鋒聯軍", "護山大陣外攻城聯軍", "敵方宗主與太上長老"],
favored: ["玄武", "破軍"],
},
cataclysm: {
titles: ["天災異變・獸潮圍城", "魔潮入侵", "天象異變・群獸暴走"], scene: "城外荒原",
stageLabels: ["異變降臨", "獸潮圍城", "源頭決戰"],
foes: ["獸潮先鋒與異變妖獸", "異變獸王率群獸圍城", "異變源頭化身"],
favored: ["青囊", "玄武"],
},
};
type EventArc = NonNullable<GameState["eventArc"]>;
function makeArc(state: GameState, startTurn: number, excludeKind = ""): EventArc {
const kinds = Object.keys(ARC_DEFS).filter((k) => k !== excludeKind);
const kind = pick(kinds.length ? kinds : Object.keys(ARC_DEFS));
const def = ARC_DEFS[kind] as ArcDef;
const totalStages = pick([2, 3, 3] as const);
const stageIdx = totalStages === 2 ? [0, 2] : [0, 1, 2];
const title = kind === "sectwar" && state.sect ? `${state.sect}保衛戰` : pick(def.titles);
return {
id: uid(),
kind, title, scene: def.scene,
foes: stageIdx.map((i) => def.foes[i] ?? "強敵"),
favoredSchool: pick(def.favored),
startTurn, totalStages,
lockedRealmIdx: -1, deferredDays: 0, prevHook: "", skillUltimateFired: false,
};
}
interface ArcPlan { arc: EventArc; stage: number; total: number; label: string; foe: string; isFinale: boolean }
// 連戰窗口（排程事實）：鎖境守衛/事件互斥/密度排程都以此為準，不受種子標籤、
// 選宗門待選等生成層狀態影響——漏路徑就是從生成層判定與結算層判定不一致來的。
function arcWindow(state: GameState): { start: number; finale: number; total: number } | null {
const arc = state.eventArc;
if (!arc) return null;
return { start: arc.startTurn, finale: arc.startTurn + arc.totalStages - 1, total: arc.totalStages };
}
export function inArcWindow(state: GameState, turn: number): boolean { // 排程守衛共用（錨定改版後保留）
const win = arcWindow(state);
return Boolean(win && turn >= win.start && turn <= win.finale);
}
// 原始排程判定（不看 pendingFortune）：結算鎖境/互斥守衛用
function arcPlanRaw(state: GameState, targetTurn: number): ArcPlan | null {
const arc = state.eventArc;
if (!arc) return null;
const stage = targetTurn - arc.startTurn + 1;
if (stage < 1 || stage > arc.totalStages) return null;
const def = ARC_DEFS[arc.kind];
const labelIdx = arc.totalStages === 2 ? (stage === 1 ? 0 : 2) : stage - 1;
return {
arc, stage, total: arc.totalStages,
label: def?.stageLabels[labelIdx] ?? "連戰",
foe: arc.foes[stage - 1] ?? "強敵",
isFinale: stage === arc.totalStages,
};
}
// 純函數判定某集是否大事件階段（預生成/劇情用；選宗門待選集不播連戰集，
// 但排程守衛走 arcPlanRaw，鎖境不因此解鎖）
function arcForTurn(state: GameState, targetTurn: number): ArcPlan | null {
if (state.pendingFortune) return null;
return arcPlanRaw(state, targetTurn);
}
// ---------- 機緣錨定排程（排程器） ----------
// 用戶定案 2026-12-25：每大事件週期保證 2 集機緣——一集週期中段、一集
// 大事件前一集（戰前補給：被動寶物/跳階蓄勢在連戰前到手），拍賣/賭石
// 嚴格輪流不靠隨機，不被連戰順延過大事件（錨定集永遠在開打前一集，
// 排程器永不把錨定推過大事件；玩家主動先離開才走錯過補玩）。突破弧
// 期間不插入（中段撞突破弧順延到立威後、無空間則本週期只留錨定集；
// 大事件開打被突破弧順延時錨定集跟著移）。當前輪次不回滾：連戰已開打
// 不補指派，下週期（決戰後新弧定案）才錨定。機緣集（選宗門）維持互斥
// 順延與間隔。回傳排程說明（無變更回空）。
type OpportunityKind = "auction" | "stone";
const otherOpportunityKind = (k: OpportunityKind): OpportunityKind =>
k === "auction" ? "stone" : "auction";
const opportunityKindLabel = (k: string): string => k === "auction" ? "拍賣會" : "坊市賭石";
// 週期槽位計算（純函數）：錨定＝大事件前一集，中段取
// 指派點與錨定的中點（至少指派後 2 集、與錨定至少隔 2 集）；空間不足
// （弧太近）只留錨定集，輪流順序由 nextKindAfter 接續不跳號。
function computeCycleSlots(assignTurn: number, arcStart: number, nextKind: OpportunityKind):
{ midKind: string; anchorKind: OpportunityKind; midTurn: number; anchorTurn: number; nextKindAfter: OpportunityKind } {
const anchorTurn = arcStart - 1;
const midTurn = assignTurn + Math.max(2, Math.floor((anchorTurn - assignTurn) / 2));
if (midTurn <= anchorTurn - 2) {
return { midKind: nextKind, anchorKind: otherOpportunityKind(nextKind),
midTurn, anchorTurn, nextKindAfter: nextKind };
}
return { midKind: "", anchorKind: nextKind, midTurn: 0, anchorTurn,
nextKindAfter: otherOpportunityKind(nextKind) };
}
// 把槽位落實到既有 due 欄位（protoAuction.eventTurn / nextStoneTurn）：
// 未來排程直接改集數；已到期未玩（錯過補玩）不覆寫，等結算後再指派。
function materializeOpportunity(state: GameState, kind: string, turn: number): void {
const effective = turn > state.turn ? turn : state.turn + 1;
if (kind === "auction") {
if (!state.protoAuction) state.protoAuction = makeAuction(state, state.turn, effective);
else if (state.protoAuction.eventTurn > state.turn) state.protoAuction.eventTurn = effective;
} else if (kind === "stone") {
if (state.nextStoneTurn === 0 || state.nextStoneTurn > state.turn) {
state.nextStoneTurn = effective;
}
}
}
// 結算標記本週期槽位已玩（以種類＋集數對位，上一週期錯過補玩不誤標）
function markOpportunityPlayed(state: GameState, kind: OpportunityKind, eventTurn: number): void {
if (kind === state.opportunityMidKind && eventTurn === state.opportunityMidTurn) {
state.opportunityMidPlayed = true;
} else if (kind === state.opportunityAnchorKind && eventTurn === state.opportunityAnchorTurn) {
state.opportunityAnchorPlayed = true;
}
}
function syncOpportunitySchedule(state: GameState, notes: string[]): void {
const arc = state.eventArc;
if (!arc) return;
if (!arc.id) arc.id = uid();
if (arc.startTurn <= state.turn) return; // 當前輪次不回滾：連戰已開打不補錨定
if (state.opportunityCycleId !== arc.id) {
const nextKind: OpportunityKind = state.opportunityNextKind === "auction" ? "auction" : "stone";
const slots = computeCycleSlots(state.turn, arc.startTurn, nextKind);
state.opportunityCycleId = arc.id;
state.opportunityMidKind = slots.midKind;
state.opportunityAnchorKind = slots.anchorKind;
state.opportunityMidTurn = slots.midTurn;
state.opportunityAnchorTurn = slots.anchorTurn;
state.opportunityMidPlayed = !slots.midKind;
state.opportunityAnchorPlayed = false;
state.opportunityNextKind = slots.nextKindAfter;
notes.push(slots.midKind
? `機緣錨定：${opportunityKindLabel(slots.midKind)}第 ${slots.midTurn} 集（週期中段）、${opportunityKindLabel(slots.anchorKind)}第 ${slots.anchorTurn} 集（大事件「${arc.title}」前一集戰前補給）`
: `機緣錨定：${opportunityKindLabel(slots.anchorKind)}第 ${slots.anchorTurn} 集（大事件「${arc.title}」前一集戰前補給）`);
} else if (!state.opportunityAnchorPlayed) {
// 大事件開打被突破弧/選宗門順延：錨定集跟著移到開打前一集，不被順延過大事件
const anchorTurn = arc.startTurn - 1;
if (anchorTurn !== state.opportunityAnchorTurn && anchorTurn > state.turn) {
state.opportunityAnchorTurn = anchorTurn;
}
}
// 突破弧期間不插入：中段集撞突破弧順延到立威集後，無空間本週期只留錨定
const btArc = state.breakthroughArc;
if (btArc && !state.opportunityMidPlayed && state.opportunityMidTurn > state.turn
&& state.opportunityMidTurn <= btArc.standTurn) {
const candidate = btArc.standTurn + 1;
if (candidate <= state.opportunityAnchorTurn - 2) {
state.opportunityMidTurn = candidate;
} else {
state.opportunityMidPlayed = true; // 本週期中段取消，錨定集保留、輪流不跳號
notes.push("機緣中段撞突破關卡，本週期只留大事件前一集戰前補給");
}
}
if (!state.opportunityMidPlayed && state.opportunityMidKind) {
materializeOpportunity(state, state.opportunityMidKind, state.opportunityMidTurn);
}
if (!state.opportunityAnchorPlayed && state.opportunityAnchorKind) {
materializeOpportunity(state, state.opportunityAnchorKind, state.opportunityAnchorTurn);
}
}
function normalizeEventSchedule(state: GameState): string[] {
if (state.status !== "playing") return [];
const notes: string[] = [];
const win = arcWindow(state);
const btArc = state.breakthroughArc;
// 突破四集弧鎖定：大事件開打順延到立威後，宿敵改到立威集出場（不另佔集）
if (btArc) {
if (state.eventArc && state.eventArc.startTurn > state.turn
&& state.eventArc.startTurn <= btArc.standTurn + 1) {
state.eventArc.startTurn = btArc.standTurn + 2;
}
if (state.rival && btArc.stage !== "stand" && state.rival.nextReturnTurn < btArc.standTurn) {
state.rival.nextReturnTurn = btArc.standTurn;
}
}
syncOpportunitySchedule(state, notes);
// 機緣集（選宗門）：連戰/突破弧互斥順延，且與機緣錨定集至少間隔 2 集
if (state.nextFortuneTurn > state.turn) {
let fortune = state.nextFortuneTurn;
for (let pass = 0; pass < 4; pass++) {
let next = fortune;
if (btArc && next <= btArc.standTurn + 1) next = btArc.standTurn + 4;
if (win && win.finale >= state.turn && next >= win.start && next <= win.finale + 1) {
next = win.finale + 3;
}
for (const oppTurn of [state.opportunityMidTurn, state.opportunityAnchorTurn]) {
if (oppTurn > state.turn && Math.abs(next - oppTurn) < 2) next = oppTurn + 2;
}
if (next === fortune) break;
fortune = next;
}
if (fortune !== state.nextFortuneTurn) {
state.nextFortuneTurn = fortune;
notes.push(`機緣集順延至第 ${fortune} 集（與連戰/機緣錨定錯開）`);
}
}
return [...new Set(notes)];
}
// 標籤版本 arc2：鎖境改版前生成的連戰緩衝集（還在升級/跳月）一律丟棄重生
const arcTagFor = (state: GameState, targetTurn: number): string => {
const plan = arcForTurn(state, targetTurn);
return plan? `arc2:${plan.arc.kind}:${plan.stage}/${plan.total}`: "";
};
// 緩衝集標籤與現行排程不符（大事件順延/突破弧階段變化）就丟棄重生，不播錯集；
// 突破演出/立威集標籤 bt:performance/bt:stand 與大事件標籤共用種子第 6 欄
const expectedSeedTag = (state: GameState, targetTurn: number): string =>
btTagFor(state, targetTurn) || arcTagFor(state, targetTurn);
const seedTagValid = (state: GameState, seed: string, targetTurn: number): boolean =>
(seed.split("|")[5] ?? "") === expectedSeedTag(state, targetTurn);
// ---------- 預生成 in-flight 去重（緩存空窗修復 2026-12-28） ----------
// prefetchNext 生成登記 in-flight promise（鍵＝fromTurn->targetTurn:種子標籤，
// 索引＝槽位+fromTurn）：並發 prefetch 共用同一份、不重複生成；chooseOption
// 未命中但有在途生成時等待共用同一份，不即時重生、不丟棄在途緩存（提早迎劫
// 只生成一份）。promise 永不 reject：生成/寫回失敗回 null，呼叫端走重試或
// 即時生成。btBuffer 沿用既有 btBufferGenInFlight（同理去重），choose 同樣等待。
type PregenEpisode = NonNullable<GameState["pregen"]>;
type PregenSlot = "pregen" | "pregen2";
interface PregenInFlight {
key: string; slot: PregenSlot; fromTurn: number; targetTurn: number;
seedLabel: string; promise: Promise<PregenEpisode | null>;
}
// 登記表以 turn+種子標籤為鍵（slot:fromTurn->targetTurn:seedLabel）；
// 槽位+fromTurn 索引供 choose/prefetch 在規劃前查在途——查到就共用已登記
// 的那一份（不重新抽籤規劃第二份），消費時再驗種子標籤與現行排程相符，
// 標籤不符不誤用舊 promise（回 ready:false 重觸發或即時生成）。
const pregenInFlight = new Map<string, PregenInFlight>();
const pregenInFlightIndex = new Map<string, string>();
const inFlightIndex = (slot: PregenSlot, fromTurn: number): string => `${slot}:${fromTurn}`;
function lookupPregenInFlight(slot: PregenSlot, fromTurn: number): PregenInFlight | null {
const key = pregenInFlightIndex.get(inFlightIndex(slot, fromTurn));
return key ? pregenInFlight.get(key) ?? null : null;
}
function sharePregenInFlight(
slot: PregenSlot, fromTurn: number, targetTurn: number, seedLabel: string,
start: () => Promise<PregenEpisode | null>,
): { entry: PregenInFlight; shared: boolean } {
const existing = lookupPregenInFlight(slot, fromTurn);
// 共用前比對完整鍵：targetTurn 與種子標籤都相符才共用同一份；標籤不符
// （蓄勢/取消改變排程）不得共用舊種子在途份，另起一份新生成登記（舊份
// 寫回守衛與消費端 seedTagValid 會擋下誤用，不覆寫新緩存）
if (existing && existing.targetTurn === targetTurn && existing.seedLabel === seedLabel) {
return { entry: existing, shared: true };
}
let settle: (ep: PregenEpisode | null) => void = () => undefined;
const promise = new Promise<PregenEpisode | null>((resolve) => { settle = resolve; });
const entry: PregenInFlight = {
key: `${slot}:${fromTurn}->${targetTurn}:${seedLabel}`,
slot, fromTurn, targetTurn, seedLabel, promise,
};
pregenInFlight.set(entry.key, entry);
pregenInFlightIndex.set(inFlightIndex(slot, fromTurn), entry.key);
void (async () => {
try { settle(await start()); } catch { settle(null); }
finally {
if (pregenInFlight.get(entry.key) === entry) pregenInFlight.delete(entry.key);
if (pregenInFlightIndex.get(inFlightIndex(slot, fromTurn)) === entry.key) {
pregenInFlightIndex.delete(inFlightIndex(slot, fromTurn));
}
}
})();
return { entry, shared: false };
}
// 續備接棒：下一集備好後背景續備下下集（pregen2）。演出集（立威集已備）與
// 待渡狀態都不再擋續備——推進進雷劫時下一集緩存已接棒、待渡補備完成自動
// 續備；只擋機緣選宗門（選邊未定）與緩衝已備好。
function shouldContinuePregen2(state: GameState): boolean {
return Boolean(state.pregen?.turn === state.turn
&& seedTagValid(state, state.pregen.seed, state.turn + 1)
&& !(state.pregen2?.turn === state.turn + 1
&& seedTagValid(state, state.pregen2.seed, state.turn + 2))
&& !state.pendingFortune);
}
// pregen2 寫回落點：同集寫緩衝槽；生成期間已推進一集且下一集未備，直接接棒
// 成 pregen。待渡狀態日常種子放行（生成以渡劫必過為前提，brief 已投影新境界）；
// 機緣選宗門未定不接棒。
function pregen2WriteBackTarget(
fresh: GameState | null, fromTurn: number,
): "pregen2" | "pregen" | null {
if (!fresh || fresh.status !== "playing") return null;
if (fresh.turn === fromTurn) return "pregen2";
if (fresh.turn === fromTurn + 1 && !fresh.pregen && !fresh.pendingFortune) return "pregen";
return null;
}
// 管線緩衝晉升守衛：排程標籤/近集種子/機緣選宗門/宿敵出場照舊把關；待渡
// 狀態日常種子放行晉升（推進進雷劫有下一集緩存接棒，不因待渡丟棄緩衝）。
function bufferPromotionOk(
state: GameState, buffer: PregenEpisode | null, rivalDue: boolean,
): boolean {
return Boolean(buffer && buffer.turn === state.turn
&& !(buffer.seed && state.recentSeeds.includes(buffer.seed))
&& seedTagValid(state, buffer.seed, state.turn + 1)
&& !state.pendingFortune
&& (!rivalDue || (buffer.seed.split("|")[5] ?? "") === "bt:stand")
&& state.status === "playing");
}
const arcStonesMult = (plan: ArcPlan): number => plan.isFinale? 2.2: plan.stage === 1? 1.3: 1.6;
// 連戰鎖境：第一集結算定案 lockedRealmIdx，決戰前封頂 0 層（修為全入蓄勢池）、
// 每集時間壓到數日、原跨度差額記 deferredDays；決戰集一次釋放連破＋歲月補跳。
const arcBattleDays = (plan: ArcPlan): number => plan.stage === 1? rand(2, 4): rand(1, 3);
const arcChapterName = (plan: ArcPlan): string => plan.isFinale
? `決戰・${plan.arc.scene}`: `連戰・${plan.label}`;
// 前情一句：取上一集結尾鉤子段（去「——」、截 70 字、消毒舊層數/舊身份）
function prevHookLine(state: GameState, prevStory: string, targetTurn: number): string {
const src = prevStory || state.eventArc?.prevHook || "";
if (!src) return "";
const paras = src.split(/\n+/).map((t) => t.trim()).filter(Boolean);
const last = (paras[paras.length - 1] ?? src).replace(/^——/, "").trim();
const clean = sanitizeIdentityText(sanitizeRealmText(last), state, targetTurn);
return clean.length > 70? `${clean.slice(0, 70)}…`: clean;
}
// 大事件集時間指令（取代一般集歲月流逝句）：連戰數日、決戰後閉關補跳
function arcTimeText(state: GameState, targetTurn: number, plannedDays: number): string | null {
const plan = arcForTurn(state, targetTurn);
if (!plan) return null;
if (!plan.isFinale) return "本集只跨數日（連戰當下），緊接上一集同一戰場，勿寫閉關、勿寫歲月流逝、勿寫季節變換。";
const catchUp = (plan.arc.deferredDays ?? 0) + plannedDays;
return `本集決戰只在數日內打完，落幕後閉關消化戰意造化約${formatSpan(Math.max(7, catchUp))}，結尾點明歲月補跳、故人與江湖變化，轉入新篇章。`;
}

// ---------- 本命技能邏輯（確定性計算，零額外生成） ----------
function signaturePowerPct(state: GameState): number {
const sk = state.signatureSkill;
if (!sk?.id || sk.stage < 1) return 0;
return SIGNATURE_POWER_PCT[Math.min(sk.stage, SIGNATURE_POWER_PCT.length - 1)] ?? 0;
}
const signatureStageName = (stage: number): string =>
["未覺醒", "一階", "二階", "三階", "四階", "五階"][Math.min(Math.max(stage, 0), 5)] ?? `${stage}階`;
function signatureFormName(state: GameState): string {
const def = signatureSkillDef(state.signatureSkill.id);
if (!def) return "";
const stage = state.signatureSkill.stage;
return stage >= 4 ? `輪迴・${def.name}` : stage === 3 ? `終極・${def.name}`
: stage === 2 ? `${def.name}・真解` : def.name;
}
const signatureMaxStage = (state: GameState) => 3 + Math.max(0, state.signatureSkill.capBonus);
// 三選一抽籤：確定性種子（名字+世數+出身），loadState 重複載入不換牌
function signatureChoicesFor(state: GameState): string[] {
const seedText = `${state.name}|${state.rebirthCount}|${state.origin}|${state.systemType}`;
let h = 2166136261;
for (const ch of seedText) { h ^= ch.codePointAt(0) ?? 0; h = Math.imul(h, 16777619); }
const pool = SIGNATURE_SKILLS.map((sk) => sk.id);
const out: string[] = [];
let x = h >>> 0;
while (out.length < 3 && pool.length) {
x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
out.push(pool.splice(x % pool.length, 1)[0] as string);
}
return out;
}
// 進化雙門檻檢查（觸發後/渡劫後/載入時共用）：回傳進化文案
function syncSignatureEvolution(state: GameState): string[] {
const sk = state.signatureSkill;
const def = signatureSkillDef(sk.id);
if (!def || sk.stage < 1) return [];
const lines: string[] = [];
const major = majorOf(state.realmIdx);
while (sk.stage < signatureMaxStage(state)) {
const next = sk.stage + 1;
const ok = next === 2 ? major >= 2 && sk.uses >= 10
: next === 3 ? major >= 3 && sk.ultimateSinceStage2 >= 3
: next === 4 ? major >= 4 && sk.ultimateSinceStage2 >= 6
: major >= 5 && sk.ultimateSinceStage2 >= 10;
if (!ok) break;
sk.stage = next;
if (next === 2) sk.ultimateSinceStage2 = 0; // 三階終極計數自二階起算
const line = `🌟 本命技進化：${signatureFormName(state)}（${signatureStageName(next)}・戰力 +${signaturePowerPct(state)}%，與裝備詞綴分開結算）`;
sk.history = [`第 ${state.turn} 集・${line}`, ...sk.history].slice(0, 12);
lines.push(line);
}
return lines;
}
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
// 演出變體抽選：依隱藏離譜值檔位偏好（克制→秒殺…癲狂→失控），避開近 2 次，
// 連續重複率 0%（模擬驗證 <20%）。確定性：同狀態同結果，預生成與結算一致。
function pickSignatureVariant(state: GameState): number {
const tier = absurdTier(state.absurdity).rank; // 0 克制 … 4 癲狂
const cand = [tier, (tier + 1) % 5, (tier + 4) % 5, (tier + 2) % 5, (tier + 3) % 5];
const recent = state.signatureSkill.recentVariants.slice(-2);
return cand.find((c) => !recent.includes(c)) ?? tier;
}
// ---------- 本命技觸發單一判定真相（連發修復） ----------
// 預測（生成注入）、結算複查、預生成投影、前端動畫鏡像共用同一規則：
// 1. 手動蓄勢/覺醒：下一集釋放（CD 已好才成立；點一次只放一次，結算清 armed）。
// 2. 大事件只決戰集自動終極、宿敵只決戰集（最後登場）自動終極：強制無視
//    CD，但同弧/同宿敵只一次（弧旗標），且上一集剛觸發過不連放。
// 3. 突破只演出集自動一次：CD 已好且同弧未放過才放；立威/壓制/契機不自動。
// 4. 其餘場合（連戰非決戰、宿敵一般回歸、日常集）不自動；取消 CD-1 提前逼出。
// 種子 skill 標籤只是生成時演出紀錄，結算不無條件認帳：一律以本函數複查
// CD/armed/弧旗標，不成立不計數、不插演出句。
type SignatureTriggerReason = "armed" | "awakening" | "arc-finale" | "rival-finale" | "bt-performance";
interface SignatureTriggerPlan {
variant: number; ultimate: boolean; formUltimate: boolean; formStage: number;
reason: SignatureTriggerReason; arcFinale: boolean; rivalFinale: boolean;
btPerformance: boolean; rivalKey: string;
}
const rivalUltimateKey = (state: GameState): string => state.rival
? `${state.rebirthCount}:${state.rival.generation}:${state.rival.name}` : "";
function signatureTriggerPlan(state: GameState, targetTurn: number,
opts: { rivalAppeared?: boolean; seedTag?: string } = {}): SignatureTriggerPlan | null {
const sk = state.signatureSkill;
if (!sk.id || sk.stage < 1 || sk.pendingChoices.length) return null;
// 無連續兩集觸發不變式：上一集剛放過，本集任何理由都不再放
// （armed 若因此被擋下會保留，CD 好了的那一集才釋放，不遺失也不連發）。
if (sk.lastTriggerTurn === targetTurn - 1) return null;
const arc = arcPlanRaw(state, targetTurn);
const arcFinale = Boolean(arc?.isFinale);
const btTag = opts.seedTag ?? btTagFor(state, targetTurn);
const btPerformance = btTag === "bt:performance" && Boolean(state.breakthroughArc)
&& targetTurn === state.breakthroughArc?.performanceTurn;
const rivalDue = opts.rivalAppeared ?? Boolean(state.rival && targetTurn >= state.rival.nextReturnTurn);
const rivalFinale = Boolean(rivalDue && isRivalFinalAppearance(state));
const ultimate = arcFinale || rivalFinale;
const cdReady = targetTurn >= sk.cooldownReadyTurn;
const autoArcFinale = arcFinale && !state.eventArc?.skillUltimateFired;
const autoRivalFinale = rivalFinale && sk.lastRivalUltimateKey !== rivalUltimateKey(state);
let reason: SignatureTriggerReason | null = null;
if (sk.armed && (sk.awakening || cdReady)) reason = sk.awakening ? "awakening" : "armed";
else if (autoArcFinale) reason = "arc-finale";
else if (autoRivalFinale) reason = "rival-finale";
else if (btPerformance && cdReady && !state.breakthroughArc?.skillPerformanceFired) reason = "bt-performance";
if (!reason) return null;
// 三階終極形態顯示場合：決戰/突破演出；進化終極計數只認決戰（ultimate）
return {
variant: pickSignatureVariant(state), ultimate,
formUltimate: ultimate || btPerformance, formStage: sk.stage,
reason, arcFinale, rivalFinale, btPerformance, rivalKey: rivalUltimateKey(state),
};
}
// 觸發落帳（結算與投影共用）：計數、CD+3、清 armed/覺醒、落弧旗標。
// 進化同步由呼叫端決定時機（結算要先組觸發文案、投影直接同步階位）。
function applySignatureTrigger(state: GameState, targetTurn: number, plan: SignatureTriggerPlan): void {
const sk = state.signatureSkill;
sk.uses += 1;
if (plan.ultimate) {
sk.ultimateUses += 1;
if (sk.stage >= 2) sk.ultimateSinceStage2 += 1;
}
sk.cooldownReadyTurn = targetTurn + 3; // CD 3 集
sk.armed = false;
sk.awakening = false;
sk.lastTriggerTurn = targetTurn;
sk.recentVariants = [...sk.recentVariants, plan.variant].slice(-10);
if (plan.arcFinale && state.eventArc) state.eventArc.skillUltimateFired = true;
if (plan.btPerformance && state.breakthroughArc) state.breakthroughArc.skillPerformanceFired = true;
if (plan.rivalFinale) sk.lastRivalUltimateKey = plan.rivalKey;
}
// 目標集觸發預測（生成時注入 prompt 用）：與結算同一判定函數。
function predictSignatureTrigger(state: GameState, targetTurn: number): SignatureTriggerPlan | null {
return signatureTriggerPlan(state, targetTurn);
}
// 預生成投影：規劃下下集（targetTurn > 下一集）時，先在副本上模擬中間集
// 已結算的觸發（假設下一集已觸發：CD+3、armed 清除、弧旗標落下、變體入
// 近次、進化階位同步），再以投影狀態規劃目標集。armed 只注入下一集，
// 不會同時被規劃進下下集；手動點一次只放一次。宿敵中間集出場也投影
// （決戰退場、一般回歸順延約 4 集），避免同一宿敵決戰被規劃兩集。
function projectedStateForSignature(state: GameState, targetTurn: number): GameState {
if (targetTurn <= state.turn + 1) return state;
const clone: GameState = {
...state,
signatureSkill: {
...state.signatureSkill,
pendingChoices: [...state.signatureSkill.pendingChoices],
recentVariants: [...state.signatureSkill.recentVariants],
history: [...state.signatureSkill.history],
},
eventArc: state.eventArc ? { ...state.eventArc, foes: [...state.eventArc.foes] } : null,
breakthroughArc: state.breakthroughArc ? { ...state.breakthroughArc } : null,
rival: state.rival ? { ...state.rival } : null,
};
for (let t = state.turn + 1; t < targetTurn; t++) {
const plan = signatureTriggerPlan(clone, t);
if (plan) {
applySignatureTrigger(clone, t, plan);
syncSignatureEvolution(clone);
}
if (clone.rival && t >= clone.rival.nextReturnTurn) {
if (isRivalFinalAppearance(clone)) clone.rival = null; // 決戰退場，不再回歸
else { clone.rival.faceSlaps += 1; clone.rival.nextReturnTurn = t + 4; }
}
}
return clone;
}
// prompt 注入（≤30 字）：技能名+階位+變體編號，單次預生成不變
function signaturePromptLine(state: GameState, plan: { variant: number; ultimate: boolean; formUltimate?: boolean } | null): string {
if (!plan) return "";
const def = signatureSkillDef(state.signatureSkill.id);
if (!def) return "";
const line = state.signatureSkill.stage >= 3 && (plan.formUltimate ?? plan.ultimate)
? `本命終極技「${def.name}」${signatureStageName(state.signatureSkill.stage)}・變體${plan.variant + 1}演出。`
: `本命技「${def.name}」${signatureStageName(state.signatureSkill.stage)}・變體${plan.variant + 1}演出。`;
return line.length <= 30 ? line : line.slice(0, 30);
}
// 演出模板句（緩衝集已生成才觸發時插入，不清緩衝、零等待）：每招 5 變體
const SIGNATURE_VARIANT_LINES: Record<string, string[]> = {
"爆發系": [
"你抬手便是「{form}」，{imagery}轟然壓下，對手底牌還沒亮完就被鎮在原地，全場死寂。",
"對手全力一擊撞上「{form}」，兩股力量僵持一瞬便分出高下——{imagery}碾過去，對手倒飛吐血。",
"千鈞一髮之際「{form}」破空而至，{imagery}擋下致命一擊，險些遭殃的人看你的眼神都變了。",
"你甚至沒正眼看對手，只淡淡道：「這一招，叫{form}。」{imagery}應聲而落，圍觀者集體倒吸涼氣。",
"「{form}」威力超出預期，{imagery}失控暴走，半個場地被掀翻，你站在風暴中心衣袂獵獵，反而更顯高深莫測。",
],
"爆種系": [
"你體內血氣轟然燃起，「{form}」瞬間爆發，{imagery}，對手還沒反應過來已被一擊鎮壓。",
"對手底牌盡出，你卻越戰越狂——「{form}」催到極致，{imagery}，硬生生把對波壓了回去。",
"絕境之中「{form}」被逼出極限，{imagery}，你以燃燒自身為代價，硬把死局翻成活局。",
"你擦掉嘴角血跡，咧嘴一笑：「{form}，才剛開始。」{imagery}，全場被你的瘋勁鎮住。",
"「{form}」燃過了頭，{imagery}失控沖霄，連你自己都壓不住這股力量，圍觀者連連後退。",
],
"身法系": [
"你身影一晃，「{form}」已至對手身後，{imagery}，對手回頭時勝負已分。",
"對手攻勢如潮，你以「{form}」在攻勢縫隙中穿行，{imagery}，最後一擊精準落在破綻上。",
"致命一擊落下的瞬間「{form}」救場，{imagery}，你帶著人穩穩落在安全處，全場驚呼。",
"你負手而立，只留一句「{form}」，{imagery}，對手追了半天連衣角都沒碰到，當眾社死。",
"「{form}」快到失控，{imagery}，場中只剩殘影與驚呼，連你自己都差點停不下來。",
],
};
function signatureVariantLine(state: GameState, variant: number, ultimate: boolean, formContext = ultimate): string {
const def = signatureSkillDef(state.signatureSkill.id);
if (!def) return "";
const pool = SIGNATURE_VARIANT_LINES[def.school] ?? SIGNATURE_VARIANT_LINES["爆發系"] as string[];
const tpl = pool[variant % pool.length] ?? pool[0] as string;
const form = state.signatureSkill.stage >= 3 && formContext ? signatureFormName(state) : def.name;
const line = tpl.replaceAll("{form}", form).replaceAll("{imagery}", def.imagery);
return ultimate && state.signatureSkill.stage >= 3 ? `本命終極技爆發——${line}` : line;
}
// 本集結算觸發（applyTurn 呼叫）：結算複查——以 signatureTriggerPlan 依
// 當下 CD/armed/弧旗標重新判定，種子 skill 標籤不無條件認帳（舊緩衝/
// 排程位移/手動蓄勢跨緩衝造成的過期標籤不成立時不計數、不插演出句，
// 劇情文本若已點名技能名則保留原文不刪改）。成立才計數；生成時已演出
// （劇情已點名）不重複插入，緩衝集已生成才點按則模板插入演出句。
function settleSignatureTrigger(state: GameState, ctx: {
targetTurn: number; rivalAppeared: boolean; seedTag: string;
seedSkill: { variant: number; ultimate: boolean } | null; story: string;
}): { lines: string[]; story: string; triggered: boolean; ultimate: boolean; reason: string } {
const sk = state.signatureSkill;
const def = signatureSkillDef(sk.id);
if (!def || sk.stage < 1 || sk.pendingChoices.length) {
return { lines: [], story: ctx.story, triggered: false, ultimate: false, reason: "" };
}
const plan = signatureTriggerPlan(state, ctx.targetTurn,
{ rivalAppeared: ctx.rivalAppeared, seedTag: ctx.seedTag });
if (!plan) return { lines: [], story: ctx.story, triggered: false, ultimate: false, reason: "" };
const variant = ctx.seedSkill?.variant ?? plan.variant;
const wasAwakening = sk.awakening;
applySignatureTrigger(state, ctx.targetTurn, { ...plan, variant });
let story = ctx.story;
if (!story.includes(def.name)) {
const sentence = wasAwakening
? `丹田深處轟然一震，本命技「${def.name}」覺醒——${signatureVariantLine(state, variant, plan.ultimate, plan.formUltimate)}`
: signatureVariantLine(state, variant, plan.ultimate, plan.formUltimate);
const paras = story.split("\n");
paras.splice(Math.max(0, paras.length - 1), 0, sentence);
story = paras.join("\n");
}
const lines = [
wasAwakening
? `🌟 本命技覺醒「${def.name}」${signatureStageName(sk.stage)}（${def.school}・戰力 +${signaturePowerPct(state)}%）・${signatureProgressText(state)}`
: `🌟 本命技「${def.name}」${signatureStageName(sk.stage)}${plan.ultimate ? "終極" : ""}觸發（變體${variant + 1}・${SIGNATURE_VARIANTS[variant]}）・${signatureProgressText(state)}・CD 3 集`,
...syncSignatureEvolution(state),
];
return { lines, story, triggered: true, ultimate: plan.ultimate, reason: plan.reason };
}
// ---------- 技能 toggle 取消（計時/狀態修復） ----------
// 蓄勢後再點一次取消：只清 armed，不扣 CD、不計使用次數；預生成緩衝
// （pregen/pregen2/btBuffer）種子的 skill: 欄位一併剝除失效，推進時結算
// 複查無 armed 即不觸發、不插演出句，前端動畫判定同步不播。緩衝劇情文本
// 若生成時已點名技能名保留原文不刪改（零等待不清緩衝的既有取捨），但
// 不計數、不進 CD。取消後可再蓄勢，結算以當下 plan 變體模板插入。
const stripSkillSeed = (seed: string): string =>
seed.split("|").filter((f) => !f.startsWith("skill:")).join("|");
const seedHasSkill = (seed: string): boolean =>
seed.split("|").some((f) => f.startsWith("skill:"));
function invalidateBufferSkillSeeds(state: GameState): number {
let stripped = 0;
for (const buf of [state.pregen, state.pregen2, state.btBuffer]) {
if (buf && seedHasSkill(buf.seed)) { buf.seed = stripSkillSeed(buf.seed); stripped += 1; }
}
return stripped;
}
// 下一集不靠手動蓄勢也會自動觸發的計畫（決戰/宿敵決戰/突破演出）：
// 以 armed/awakening 強制清除的副本判定，與結算同一真相。壓制選項時
// 下一集是壓制集、演出順延，bt 自動不成立（決戰/宿敵照常判定）。
function signatureAutoPlan(state: GameState, suppressChoice = false): SignatureTriggerPlan | null {
const clone: GameState = {
...state,
signatureSkill: { ...state.signatureSkill, armed: false, awakening: false },
};
return signatureTriggerPlan(clone, state.turn + 1,
suppressChoice ? { seedTag: "bt:suppress" } : {});
}
// 取消守衛：覺醒演出與決戰/演出自動觸發不可取消（取消了照樣釋放進 CD），
// 回傳擋下文案；一般手動蓄勢回 null 可取消。前端按鈕鏡像同一判定禁用＋文案。
function signatureDisarmBlock(state: GameState, suppressChoice = false): string | null {
const sk = state.signatureSkill;
const def = signatureSkillDef(sk.id);
if (!def) return null;
if (sk.awakening) return `🌟 本命技「${def.name}」覺醒演出已定——下一集自動釋放、不可取消`;
const auto = signatureAutoPlan(state, suppressChoice);
if (!auto) return null;
const label = auto.reason === "arc-finale" ? "大事件決戰自動終極"
: auto.reason === "rival-finale" ? "宿敵決戰自動終極"
: "突破演出集自動觸發";
return `🌟 下一集${label}、不可取消——取消蓄勢也照樣釋放並進 CD 3 集`;
}
// 取消落帳（action 共用）：清 armed＋緩衝技能種子失效，CD/次數不動。
function applySignatureDisarm(state: GameState): { strippedSeeds: number } {
state.signatureSkill.armed = false;
return { strippedSeeds: invalidateBufferSkillSeeds(state) };
}

// 每集生成計畫：大事件集走狀態機（場景固定、對手升級），一般集走抽籤；
// 每集提示詞尾端塞一句離譜檔位指令，種子尾欄記生成檔位（跨檔即時回饋
// 與量測用，不進提示詞）。回傳種子與一行提示詞標籤，三個生成點共用。
function planEpisode(state: GameState, targetTurn: number, extraExclude: string[] = [], excludeKarmaIds: string[] = [], prevStory = ""):
{ seed: EpisodeSeed; label: string; promptLine: string; systemPrompt?: string} {
const absTier = absurdTier(state.absurdity);
// 本命技觸發預測（確定性）：生成時注入 ≤30 字（技能名+階位+變體編號），
// 種子尾欄記 skill:變體:終極（只是演出紀錄，結算複查不無條件認帳）；
// 規劃下下集先投影下一集已觸發狀態（CD+3、armed 清除、弧旗標落下），
// armed 只注入下一集、不重複規劃進下下集。緩衝集已生成才點按則模板插入。
const skillState = projectedStateForSignature(state, targetTurn);
const skillPlan = predictSignatureTrigger(skillState, targetTurn);
const skillLine = signaturePromptLine(skillState, skillPlan);
const skillSuffix = skillPlan ? `|skill:${skillPlan.variant}:${skillPlan.ultimate ? 1 : 0}` : "";
// 突破四集弧：演出集五段弧、立威集新境界碾壓，專屬 prompt 不走日常抽籤
const btTag = btTagFor(state, targetTurn);
const btArc = state.breakthroughArc;
if (btTag && btArc) {
const usedThrills = new Set([...state.recentSeeds.slice(-5), ...extraExclude]
.filter(Boolean).map((x) => x.split("|")[3] ?? ""));
const freshThrills = SEED_THRILLS.filter((t) => !usedThrills.has(t));
const thrill = pick(freshThrills.length ? freshThrills : SEED_THRILLS);
const toMajorName = realmMajorName(majorOf(btArc.toRealmIdx));
if (btTag === "bt:performance") {
const seed: EpisodeSeed = { event: "突破關卡", scene: stageFor(state), opponent: enemyFor(state), thrill };
return {
seed, label: `${seedLabel(seed)}||bt:performance|abs:${absTier.name}${skillSuffix}`,
systemPrompt: BT_PERFORMANCE_SYSTEM_PROMPT,
promptLine: `突破關卡集（${btArc.kind}）：五段弧依序寫——①接招：${enemyFor(state)}來襲叫陣（${pickBy(["對手想趁突破前扼殺主角", "對手嫉妒契機、想搶奪這份機緣", "對手嘴硬說圓滿不算什麼、要當眾打碎契機", "對手搬出靠山壯膽來打斷突破"], btArc.performanceTurn)}），主角以圓滿修為接招、交鋒至少三回合；②契機：交鋒中氣息鬆動、頓悟契機已至（勿寫死當場或閉關，用「你早有準備」帶過突破方式）；③打臉：突破前先以舊境界越級鎮壓對手，圍觀震驚、對手心態崩塌；④突破：${btArc.kind}降臨考驗（勿寫精確層數、勿寫壓制蓄勢層數——演出集在契機標記當下就預生成、壓制幾層未定，蓄勢爆發由系統句補），主角必勝踏入${toMajorName}期，威壓席捲全場；⑤新境界：威壓之下眾人改口稱頌，結尾鉤子——有人明知主角已突破還敢來挑釁，或${enemyOf(btArc.toRealmIdx)}盯上了主角。${skillLine}${absTier.line}`,
};
}
const seed: EpisodeSeed = { event: "新境界立威", scene: stageFor({ ...state, realmIdx: btArc.toRealmIdx }), opponent: enemyOf(btArc.toRealmIdx), thrill };
const rivalLine = state.rival
? `宿敵「${state.rival.name}」混在挑戰者陣營中放狠話助陣，口頭禪「${state.rival.catchphrase}」，被新境界威壓當眾打臉，${rivalBreakdownReaction(state.rival.faceSlaps)}，望背影咬牙，篇幅一段不搶立威主線。`
: "";
return {
seed, label: `${seedLabel(seed)}||bt:stand|abs:${absTier.name}${skillSuffix}`,
systemPrompt: BT_STAND_SYSTEM_PROMPT,
promptLine: `新境界立威集：主角剛突破至${toMajorName}期，消息早已傳開——${enemyOf(btArc.toRealmIdx)}明知主角已突破還敢來挑釁立威（禁止寫情報落後、禁止寫低估境界、禁止寫情報有誤，對手是明知山有虎偏向虎山行），帶外援陣營當眾叫陣。${pickBy(POST_BREAKTHROUGH_REACTIONS, btArc.standTurn)}。主角以新境界威壓碾壓全場，交鋒至少三回合（試探→震驚加碼→底牌盡出→一招鎮壓），圍觀勢力紛紛改口稱頌、威名傳開。${rivalLine}結尾鉤子轉向新篇章新舞台。${skillLine}${absTier.line}`,
};
}
const arcPlan = arcForTurn(state, targetTurn);
if (arcPlan) {
const usedThrills = new Set([...state.recentSeeds.slice(-5), ...extraExclude]
.filter(Boolean).map((x) => x.split("|")[3] ?? ""));
const freshThrills = SEED_THRILLS.filter((t) => !usedThrills.has(t));
const seed: EpisodeSeed = {
event: `${arcPlan.arc.title}・${arcPlan.label}`,
scene: arcPlan.arc.scene,
opponent: arcPlan.foe,
thrill: pick(freshThrills.length ? freshThrills : SEED_THRILLS),
};
// 決戰進化材料生成時定案寫進種子第 7 欄：劇情點名的材料與結算掉落一致，不破綻
const finaleMat = arcPlan.isFinale? nextEvoMaterialKind(state): null;
// 前情一句承接：上一集結尾鉤子直接接續（緩衝集用緩衝結尾，已結算集用存檔鉤子）
const hook = prevHookLine(state, prevStory, targetTurn);
const hookLine = hook
? arcPlan.stage === 1
? `開場承接上集鉤子「${hook}」，由此引爆大事件，勿另起爐灶。`
: `前情承接上一集結尾「${hook}」，開場直接接續同一戰場同一時刻，勿跳時間、勿換場景、勿重述前情。`
: "";
return {
seed,
label: `${seedLabel(seed)}||${arcTagFor(state, targetTurn)}${finaleMat? `|mat:${finaleMat}`: ""}|abs:${absTier.name}${skillSuffix}`,
systemPrompt: arcPlan.isFinale? ARC_FINALE_SYSTEM_PROMPT: ARC_SYSTEM_PROMPT,
promptLine: `大事件弧「${arcPlan.arc.title}」（${arcPlan.label}）章節「${arcChapterName(arcPlan)}」：${hookLine}戰場「${arcPlan.arc.scene}」全景開場，對手「${arcPlan.foe}」比上一集更強，敵方陣營有人隔空放話或陣前議論、群像各方勢力立場隨戰局變化。${arcPlan.isFinale
? `本集大決戰收尾、大事件落幕：決戰勝利後戰意與造化灌體、氣息節節攀升連破在即（勿寫精確層數、勿寫跨大境界突破完成），戰利品含進化材料「${finaleMat? EVO_MATERIALS[finaleMat].label: "神獸精血"}」落入主角手中點名一句，名聲大漲，結尾閉關消化後鉤子轉向新篇章`
: "連戰鎖境：主角境界全程不變，修為戰意蓄勢壓而不發（一句帶過即可），禁止寫突破、禁止寫閉關修煉、禁止完結大事件；本集得勝但結尾更大敵人壓境、留連戰鉤子"}。${skillLine}${absTier.line}`,
};
}
const karma = karmaInstruction(state, targetTurn, excludeKarmaIds);
const seed = drawSeed(state, extraExclude, karma?.forcedEvent ?? "");
return {
seed,
label: `${seedLabel(seed)}|${karma?.tagId ?? ""}||abs:${absTier.name}${skillSuffix}`, // 欄位：事件|場景|對手|爽點|因果(休眠)|弧標籤|abs檔位|skill變體
promptLine: `${seedText(seed)}${karma ? karma.text : ""}${skillLine}${absTier.line}`,
};
}

// ---------- 每集多樣性抽籤 ----------
// 事件/場景/對手/爽點由伺服器依集數+隨機種子抽定，抽籤時避開近 5 集用過的
// （記錄只留在伺服器，不進提示詞）；提示詞只注入抽中的一組四個詞。
const SEED_EVENTS = ["當眾打臉", "秘境探寶", "拍賣撿漏", "宗門大比", "夜襲反殺", "坊市奇遇", "閉關頓悟", "賭鬥立威", "傳承試煉", "故人重逢", "天降機緣", "清算舊帳", "護送任務", "靈獸認主", "丹道比試", "擂台連勝"] as const;
const SEED_SCENES = ["演武場高台", "坊市長街", "後山靈泉邊", "藏經閣門前", "拍賣行大廳", "秘境入口石門", "洞府外竹林", "山門石階", "靈田阡陌", "酒樓雅間", "渡口畫舫", "古戰場遺跡", "議事大殿", "夜市燈火下", "雪山絕壁", "地下黑市"] as const;
const SEED_THRILLS = ["一招鎮壓", "身份反轉", "寶物認主", "當眾社死", "扮豬吃虎", "以彼之道還施彼身", "絕境頓悟", "圍觀倒吸涼氣", "仇家跪地求饒", "機緣砸臉", "境界碾壓", "智商碾壓"] as const;
function seedOpponents(state: GameState): readonly string[] {
if (state.route === "未定" && !state.sect && majorOf(state.realmIdx) === 0)
return ["村霸", "地主少爺", "退婚家管事", "鎮上武師", "縣衙差役", "流寇頭子", "惡霸打手", "勢利親戚"];
if (state.route === "魔修")
return ["正派追殺者", "魔道同門", "仇家長老", "正派天驕", "賞金獵人", "叛徒師弟"];
return ["同門天驕", "執事長老", "世家子弟", "散修惡霸", "拍賣行管事", "秘境守護獸", "仇家使者", "外門管事", "丹房師兄", "賭場莊家", "護衛統領", "聖地使者"];
}
interface EpisodeSeed { event: string; scene: string; opponent: string; thrill: string }
const seedLabel = (seed: EpisodeSeed) => `${seed.event}|${seed.scene}|${seed.opponent}|${seed.thrill}`;
// 因果傾向抽籤權重表（休眠保留，KARMA_DORMANT 期間不生效）
const EVENT_KARMA_WEIGHTS: Record<string, [KarmaAxis, number]> = {
"故人重逢": ["benevolence", 0.06], "護送任務": ["benevolence", 0.04], "坊市奇遇": ["benevolence", 0.02],
"夜襲反殺": ["enmity", 0.06], "清算舊帳": ["enmity", 0.05], "賭鬥立威": ["enmity", 0.03],
"宗門大比": ["fame", 0.05], "擂台連勝": ["fame", 0.05], "當眾打臉": ["fame", 0.03],
"天降機緣": ["fortune", 0.06], "秘境探寶": ["fortune", 0.05], "拍賣撿漏": ["fortune", 0.04], "傳承試煉": ["fortune", 0.04],
};
function drawSeed(state: GameState, extraExclude: string[] = [], forcedEvent = ""): EpisodeSeed {
// 近 5 集用過的各欄位值（+ 緩衝集種子）在抽籤時避開，保證組合不重複
const used = [...state.recentSeeds.slice(-5), ...extraExclude].filter(Boolean)
.map((x) => x.split("|"));
const avoid = (idx: number) => new Set(used.map((u) => u[idx] ?? ""));
const drawFrom = (pool: readonly string[], idx: number): string => {
const banned = avoid(idx);
const fresh = pool.filter((x) => !banned.has(x));
return pick(fresh.length ? fresh : pool);
};
const drawEvent = (): string => {
if (forcedEvent) return forcedEvent; // 強制事件定案不抽（因果休眠期間恆空）
const banned = avoid(0);
const fresh = SEED_EVENTS.filter((x) => !banned.has(x));
const pool = fresh.length ? fresh : [...SEED_EVENTS];
const weights = pool.map((event) => {
if (KARMA_DORMANT) return 1; // 因果休眠：事件抽籤不再受傾向值影響
const w = EVENT_KARMA_WEIGHTS[event];
const ruthlessBoost = event === "清算舊帳" || event === "夜襲反殺" ? state.karma.ruthless * 0.03 : 0;
return 1 + (w ? state.karma[w[0]] * w[1] : 0) + ruthlessBoost;
});
let roll = Math.random() * weights.reduce((sum, w) => sum + w, 0);
for (let i = 0; i < pool.length; i++) {
roll -= weights[i] ?? 1;
if (roll <= 0) return pool[i] ?? pool[0] as string;
}
return pool[pool.length - 1] as string;
};
return {
event: drawEvent(),
scene: drawFrom(SEED_SCENES, 1),
opponent: drawFrom(seedOpponents(state), 2),
thrill: drawFrom(SEED_THRILLS, 3),
};
}
// 提示詞只注入抽中的一組（四個詞），不注入黑名單
const seedText = (seed: EpisodeSeed) =>
`本集定案：${seed.event}・${seed.scene}・對手${seed.opponent}・爽點${seed.thrill}。`;
// 選項不重複由伺服器把關：與近 15 個選項名重複或同集撞名時，換成依種子生成的具體選項
function dedupeOptions(options: AiOption[], state: GameState, seed: EpisodeSeed): AiOption[] {
const seen = new Set(state.recentOptionLabels);
const templates: AiOption[] = [
{ label: `在${seed.scene}當眾立威`, thrill: seed.thrill, rewardHint: "聲望修為大漲" },
{ label: `暗中佈局反將${seed.opponent}一軍`, thrill: "悶聲佈局", rewardHint: "靈石機緣雙收" },
{ label: `反手借勢把${seed.event}鬧大`, thrill: "反套路出圈", rewardHint: "必掉寶物" },
{ label: `追著${seed.opponent}清算到底`, thrill: "斬草除根", rewardHint: "戰利品全收" },
{ label: `借${seed.scene}地勢設局`, thrill: "智商碾壓", rewardHint: "氣運修為提升" },
];
let ti = 0;
return options.map((o) => {
if (!seen.has(o.label)) { seen.add(o.label); return o; }
let replacement = templates[ti % templates.length] as AiOption;
while (seen.has(replacement.label) && ti < templates.length * 2) {
ti += 1;
replacement = templates[ti % templates.length] as AiOption;
}
ti += 1;
seen.add(replacement.label);
return replacement;
});
}

// ---------- AI 劇情 ----------
const aiTurnSchema = z.object({
story: z.string().min(80).max(1200),
systemNotice: z.string().max(120),
options: z.array(aiOptionSchema).length(3),
});
type AiTurn = z.infer<typeof aiTurnSchema>;

// 系統提示刻意壓短：實測長約束讓推演延遲大增（最小 prompt 1.7 秒 vs 完整約束 19-40 秒）
const SYSTEM_PROMPT = `繁中修仙爽文，主角必贏反派吃癟。劇情200-280字小說筆法換行分段（對話獨立段）：場景細節→對手台詞「」嘲諷出招→主角應對→交鋒至少三回合（震驚加碼→再加碼→反殺）→圍觀反應與對手心態變化→「——」鉤子結尾。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列新得到的道具、禁止寫「新抽到的某物登場立功」，篇幅給對手來回；體現時間跨度，境界只寫大境界（築基期）或模糊修為（這等修為、氣息深不可測），禁止寫任何精確層數，跨大境界勿直接突破。對手明知主角大境界，禁止「情報有誤/情報落後/低估境界」台詞，反應改嘴硬、搬靠山、試探、倒戈、嫉妒破防。禁止寫內部數值（打臉次數、聲望/戰力數值、集數、排程）。
systemNotice【】20字內。options依結尾鉤子生成下集三個具體選項：label是具體行動（例：當眾打臉奪傳承、夜探秘境搶先機），勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;

// 大事件專屬提示詞：規格高於日常集（戰場全景/敵方陣營對話/群像立場/四回合交鋒），
// 連戰集 280-340 字、決戰集 340-420 字（約 350 字高潮集），生成時間由預生成遮住。
const ARC_SYSTEM_PROMPT = `繁中修仙爽文大事件連戰集，主角必贏反派吃癟。劇情280-340字小說筆法換行分段（對話獨立段），規格高於日常集：戰場全景開場（同一戰場上一集的痕跡、旗幟傷痕、圍觀勢力）→敵方陣營對話「」（壓軸者隔空放話或陣營議論內訌）→群像反應（各方勢力立場變化、有人倒戈有人押注）→交鋒至少四回合（試探→震驚加碼→底牌盡出→反殺）→對手心態崩塌與陣營潰散→「——」鉤子結尾（更大敵人壓境）。連戰鎖境：主角境界全程不變，禁止寫突破、閉關、歲月流逝，本集只跨數日緊接上一集；修為戰意蓄勢壓而不發一句帶過。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列；境界只寫大境界或模糊修為，禁止精確層數，禁止寫內部數值（打臉次數、聲望/戰力數值、集數、排程）。敵方明知主角境界，禁止「情報有誤/低估境界」台詞，反應改嘴硬、搬靠山、試探、倒戈、陣營內訌。
systemNotice【】20字內。options依結尾鉤子生成下集三個具體選項：label是具體行動，勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;
const ARC_FINALE_SYSTEM_PROMPT = `繁中修仙爽文大事件決戰集，主角必贏反派吃癟，這是整場連戰的高潮。劇情340-420字小說筆法換行分段（對話獨立段），規格明顯高於日常集：戰場全景開場（決戰氛圍、上一集痕跡、各方勢力齊聚）→敵方陣營對話「」（幕後大佬親自放話、陣營眾人附和或動搖）→群像反應（各方立場表態、圍觀者從看衰到震撼）→決戰交鋒至少四回合（試探→震驚加碼→底牌盡出→絕境反殺）→大佬心態崩塌、陣營潰散、戰利品與名聲大漲→戰意造化灌體氣息節節攀升（勿寫精確層數、勿寫跨大境界突破完成）→「——」鉤子結尾轉向新篇章。決戰只在數日內打完，落幕後閉關消化造化歲月流逝結尾一句帶過。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列；境界只寫大境界或模糊修為，禁止精確層數，禁止寫內部數值（打臉次數、聲望/戰力數值、集數、排程）。
systemNotice【】20字內。options依結尾鉤子生成下集三個具體選項：label是具體行動，勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;

// 突破演出集專屬提示詞：五段弧（接招→契機→打臉→突破→新境界）280-340 字，
// 打臉在突破前（舊境界越級更爽），突破是收尾獎勵，新境界留鉤子給立威集。
const BT_PERFORMANCE_SYSTEM_PROMPT = `繁中修仙爽文突破關卡集，主角必贏反派吃癟，這是跨大境界的高潮集。劇情280-340字小說筆法換行分段（對話獨立段），五段弧依序：①接招（對手來襲叫陣台詞「」嘲諷出招，主角接招交鋒至少三回合）→②契機（交鋒中氣息鬆動頓悟，契機已至，勿寫死當場或閉關）→③打臉（突破前以舊境界越級鎮壓對手，圍觀倒吸涼氣、對手心態崩塌）→④突破（考驗降臨，主角必勝踏入新大境界，威壓席捲全場）→⑤新境界（眾人改口稱頌，「——」鉤子結尾：有人明知突破還敢來挑釁）。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列；境界只寫大境界或模糊修為，禁止精確層數，禁止寫內部數值（打臉次數、聲望/戰力數值、集數、排程）。
systemNotice【】20字內，只寫契機已至/考驗將至，勿寫已突破或踏入新境界（境界結算在演出集讀完後）。options依結尾鉤子生成下集三個具體選項：label是具體行動，勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;
// 新境界立威集專屬提示詞：明知突破還敢來被碾壓，禁用情報落後套路。
const BT_STAND_SYSTEM_PROMPT = `繁中修仙爽文新境界立威集，主角必贏反派吃癟。劇情240-320字小說筆法換行分段（對話獨立段）：挑戰者明知主角已突破新大境界還敢帶外援來挑釁（禁止情報落後、禁止低估境界、禁止情報有誤）→陣營放話台詞「」→主角新境界威壓碾壓，交鋒至少三回合（試探→震驚加碼→底牌盡出→一招鎮壓）→圍觀勢力改口稱頌、威名傳開→「——」鉤子結尾轉向新篇章。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列；境界只寫大境界或模糊修為，禁止精確層數，禁止寫內部數值（打臉次數、聲望/戰力數值、集數、排程）。
systemNotice【】20字內。options依結尾鉤子生成下集三個具體選項：label是具體行動，勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;

// 注入量固定上限且刻意極簡（測速：注入越長推演越慢）：
// 只留寫劇情必需的——身分/境界/舞台/對手/宿敵名/鎮包之寶；
// 摘要、靈石、聲望、完整背包都不進 prompt，上一段只截尾 50 字接鉤子。
function stateBrief(state: GameState, targetTurn: number = state.turn + 1): string {
// 鎮包之寶輪換登場：最強三件依集數輪替點名（含覺醒詞綴名），
// 後期劇情不再每集固定同一件神器立功
const topArtifacts = [...state.inventory]
.filter((i) => isDurable(i.type) && !isBroken(i))
.sort((a, b) => effPower(b) - effPower(a)).slice(0, 3);
const best = topArtifacts.length ? topArtifacts[targetTurn % topArtifacts.length] : undefined;
const bestLabel = best
? `${best.name}${evoStageOf(best) > 0 ? "・進化形態" : ""}${best.affixes.length ? `（${best.affixes.map((a) => a.label).join("・")}）` : ""}`
: "";
// 進化形態一行注入：最強已進化者點名形態＋專屬台詞，劇情跟著形態走不寫回幼崽
const evolvedTop = [...state.inventory]
.filter((i) => evoStageOf(i) > 0 && !isBroken(i))
.sort((a, b) => effPower(b) - effPower(a))[0];
const evolvedChain = evolvedTop ? evoChainFor(evolvedTop.baseName || evolvedTop.name) : null;
const evolvedLine = evolvedTop && evolvedChain
? `進化形態「${evolvedTop.name}」已認主（${evolvedChain.forms[evoStageOf(evolvedTop)]?.line ?? ""}）交鋒點名此形態、勿寫回進化前名字。`
: "";
const routeText = state.route === "未定" ? "未拜宗門" : `${state.route}${state.sect ? `・${state.sect}` : ""}`;
const gateText = isMajorGate(state.realmIdx + 1) && !state.pendingTribulation
&& btTagFor(state, targetTurn) !== "bt:performance"
? "，即將跨大境界先過考驗勿直接突破" : "";
const rebirthLine = state.rebirthCount > 0
? state.rebirthMode === "newlife"
? `第${state.rebirthCount + 1}世轉世新人生：靈魂帶前世記憶、新出身新系統，名字沿用未改。`
: `第${state.rebirthCount + 1}世原身重生：主角帶前世記憶先知先覺、步步搶先，宿敵同一人。`
: "";
// 出身只在前 3 集進提示詞（identityBrief 把關），之後只餵現身份稱號＋嘲諷素材
return `${state.name}，${identityBrief(state, targetTurn)}，${rootName(state)}綁「${state.systemType}」，${routeText}，${majorRealmName(state.realmIdx)}${gateText}，舞台「${stageFor(state)}」對手「${enemyFor(state)}」，${state.age}歲。${state.rival ? `宿敵「${state.rival.name}」勿換人，未指示出場時最多一句傳聞提及動向勿搶戲。` : ""}${best ? `本集鎮包之寶輪換「${bestLabel}」，交鋒點名它、勿每集只寫同一件。` : ""}${evolvedLine}${rebirthLine}`;
}
// 目標集簡報：立威集以新境界寫（突破已成定局），演出集以舊境界九層圓滿寫；
// 立威集之後的緩衝集（演出集閱讀時預生成，境界尚未結算）同樣以新境界寫，
// 否則緩衝集會寫回舊大境界穿幫。其餘集照常。三處生成共用，避免境界寫錯。
function briefForTarget(state: GameState, targetTurn: number): string {
const arc = state.breakthroughArc;
if (arc && (btTagFor(state, targetTurn) === "bt:stand" || targetTurn > arc.standTurn)) {
return stateBrief({ ...state, realmIdx: Math.max(state.realmIdx, arc.toRealmIdx + btSuppressBonus(arc)), pendingTribulation: null }, targetTurn);
}
return stateBrief(state, targetTurn);
}
// 機緣承接句（拍賣/賭石結算注入下一集）：生成時進提示詞，緩衝集已備好則顯示時模板插入
const evoEchoText = (state: GameState): string =>
state.evoEcho && !state.evoEcho.injected
? `開頭承接進化：${state.evoEcho.text}，在場眾人被新形態震懾、對手還拿進化前的形態估量主角，承接一句後再接交鋒。`
: "";
const protoEchoText = (state: GameState): string =>
state.protoEcho && !state.protoEcho.injected
? `開頭承接機緣：${state.protoEcho.text}，在場眾人議論此事、對手因此更眼紅，承接一句後再接交鋒。`
: "";

async function aiAdvance(ctx: Ctx, state: GameState, instruction: string,
override?: { brief?: string; prevStory?: string; targetTurn?: number; systemPrompt?: string}): Promise<{ turn: AiTurn; elapsedMs: number; usedFallback: boolean }> {
const t0 = Date.now();
const targetTurn = override?.targetTurn ?? state.turn + 1;
// 上集結尾先消毒再餵：舊集殘留的精確層數/舊身份不進新集提示詞，避免模型沿用
const prompt = `${override?.brief ?? stateBrief(state, targetTurn)}\n上集結尾：${sanitizeIdentityText(sanitizeRealmText((override?.prevStory ?? state.story ?? "尚未開始").slice(-50)), state, targetTurn)}\n${instruction}`;
const cleanText = (t: string): string =>
sanitizeInternalNumbers(sanitizeBannedLines(sanitizeIdentityText(sanitizeRealmText(t), state, targetTurn), targetTurn));
const clean = (turn: AiTurn): AiTurn => ({
...turn,
story: cleanText(turn.story),
systemNotice: cleanText(turn.systemNotice),
options: turn.options.map((o) => ({ ...o, label: cleanText(o.label) })),
});
try {
const turn = await ctx.inference.complete(prompt,
{ schema: aiTurnSchema, system: override?.systemPrompt?? SYSTEM_PROMPT, timeout_secs: 35});
return { turn: clean(turn), elapsedMs: Date.now() - t0, usedFallback: false };
} catch {
// 推演秒失敗（非逾時）多半是瞬時錯誤：快速重試一次，仍失敗才用備用劇情
if (Date.now() - t0 < 3000) {
try {
const turn = await ctx.inference.complete(prompt,
{ schema: aiTurnSchema, system: override?.systemPrompt?? SYSTEM_PROMPT, timeout_secs: 35});
return { turn: clean(turn), elapsedMs: Date.now() - t0, usedFallback: false };
} catch { /* fall through */ }
}
return { turn: fallbackTurn(state, targetTurn), elapsedMs: Date.now() - t0, usedFallback: true};
}
}

// AI 異常時的兜底劇情，保證遊戲不崩
const FALLBACK: { story: string; notice: string}[] = [
{ story: "山門外靈霧翻湧，石階上結著薄霜，你盤膝而坐，體內靈氣如溪流匯聚。\n「還在這裝模作樣？」同門抱臂嗤笑，「廢物坐再久，也坐不出花來。」\n你睜開眼，眸中精光一閃，掌心靈氣轟然炸開，震得他連退三步，笑容僵在臉上。圍觀者倒吸一口涼氣，有人低聲道：「這氣息……不對勁！」\n他咬牙祭出法器再撲上來，你側身一掌拍落，法器脫手飛出，他跌坐在霜地上，臉色慘白。\n——後山忽然傳來一聲獸吼，驚起滿山飛鳥，所有人的目光都望了過去。", notice: "【系統】靈氣潮汐將至，請宿主做好準備。"},
{ story: "坊市人聲鼎沸，烤靈薯的香氣混著藥草味，你在攤位間穿行，目光掃過一件件法器。\n攤主是個精瘦老頭，見你衣著寒酸，連眼皮都懶得抬：「窮鬼別亂摸，摸壞了賠不起。」\n你指尖停在一塊蒙塵的銅片上，【系統提示：寶光閃爍，撿漏機會！】你淡淡道：「這個，多少？」老頭隨口報了個賤價，你付錢轉身，身後卻傳來急促腳步聲——識貨的人追上來了。\n「小友留步！我出十倍！」你腳步不停，嘴角微勾。\n——銅片在懷中微微發燙，彷彿有什麼東西正在甦醒。", notice: "【系統】檢測到蒙塵寶物，撿漏機會！"},
{ story: "夜深人靜，洞府外竹影搖曳，你運轉功法，經脈隱隱發燙。窗外月色如水，一道黑影悄無聲息落在屋簷上，殺氣如針。\n「拿命來！」黑影破窗而入，短刃直取咽喉。\n你早有準備，側身避開，反手扣住他手腕：「等你很久了。」他瞳孔驟縮，另一手甩出毒針，你袖袍一卷盡數打落，順勢一掌將他震出窗外。\n他爬起來還想逃，卻發現四周早已布下禁制，臉色瞬間慘白。\n——你緩步走出洞府，月光下笑意森然：「說吧，誰派你來的？」", notice: "【系統警告】仇家夜襲，已反殺！"},
{ story: "宗門大比的鐘聲響徹雲霄，演武場上人山人海，旌旗獵獵。你的名字被念到時，台下響起一片噓聲。\n對手抱臂而立，滿臉不屑：「就你？也配站上這擂台？趁早認輸，免得丟人。」\n你一步步走上擂台，衣袂無風自動：「廢話真多。」他怒喝一聲搶攻而至，你只出一掌，他便倒飛出去，砸在擂台邊緣。\n全場死寂，隨即爆發出山呼海嘯的驚呼。他掙扎著爬起，祭出壓箱底的法寶再撲來，你指尖輕點，法寶應聲而碎。\n——高台上，長老猛地站起身，目光灼灼地盯著你。", notice: "【系統】打臉任務觸發，獎勵翻倍！"},
];
// 備用選項依集數輪換具體化，避免推演失敗時選項千篇一律
const FALLBACK_OPTIONS: AiOption[][] = [
[{ label: "當眾立威，奪下傳承", thrill: "打臉爆爽", rewardHint: "聲望修為大漲" },
{ label: "夜探後山，搶先撿漏", thrill: "悶聲發大財", rewardHint: "靈石機緣雙收" },
{ label: "反將一軍，借勢出圈", thrill: "反套路裝逼", rewardHint: "必掉寶物" }],
[{ label: "擂台連勝，打穿全場", thrill: "境界碾壓", rewardHint: "聲望靈石暴漲" },
{ label: "閉關苦修，悶聲破境", thrill: "絕境頓悟", rewardHint: "修為氣運提升" },
{ label: "設局釣魚，引仇家上鉤", thrill: "智商碾壓", rewardHint: "戰利品全收" }],
[{ label: "清算舊帳，血洗仇家", thrill: "斬草除根", rewardHint: "魔威聲望大漲" },
{ label: "坊市掃貨，低買高賣", thrill: "撿漏暴富", rewardHint: "靈石翻倍" },
{ label: "扮豬吃虎，扮弱釣大魚", thrill: "身份反轉", rewardHint: "機緣名利雙收" }],
[{ label: "秘境開荒，獨吞寶藏", thrill: "機緣砸臉", rewardHint: "寶品以上掉落" },
{ label: "拜訪故人，借勢布局", thrill: "故人重逢", rewardHint: "靠山與情報" },
{ label: "拍賣會上，截胡至寶", thrill: "當眾社死對手", rewardHint: "至寶入手" }],
];

function fallbackTurn(state: GameState, targetTurn: number = state.turn + 1): AiTurn {
// 突破演出/立威備用劇情：推演失敗也照五段弧/立威規格走，不播日常集
const btFbTag = btTagFor(state, targetTurn);
const btFbArc = state.breakthroughArc;
if (btFbTag && btFbArc) {
const toMajorName = realmMajorName(majorOf(btFbArc.toRealmIdx));
const story = btFbTag === "bt:performance"
? `${stageFor(state)}風起雲湧，${enemyFor(state)}當眾叫陣：「九層圓滿又如何，今天就打碎你的契機！」圍觀者屏息退開，你抬眼接招，掌風相撞震得地面龜裂。\n交鋒至酣處，你丹田深處轟然一震——契機已至。你早有準備，氣息節節攀升，卻先以舊境界一掌鎮壓對手：「就憑你，也配攔我的路？」對手底牌盡出仍被震退，臉色慘白，圍觀者倒吸一口涼氣。\n${btFbArc.kind}轟然降臨，威壓席捲全場。你迎劫而上，考驗再兇險也擋不住圓滿的根基——氣息轟然暴漲，踏入${toMajorName}期！眾人紛紛改口稱頌，剛才叫陣的陣營跪伏一片。\n——遠處卻有人冷笑出聲，明知你已突破，還敢來挑釁。`
: `${stageFor({ ...state, realmIdx: btFbArc.toRealmIdx })}人聲鼎沸，${enemyOf(btFbArc.toRealmIdx)}帶著外援陣營當眾叫陣：「剛突破${toMajorName}期又如何，今天就教你做人！」他們明知你已突破，還敢來立威——圍觀者屏息退開。\n你抬眼，新境界威壓轟然釋放，地面龜裂。對手搶攻而至，你側身避開反手震退；他祭出底牌再撲，你指尖輕點，底牌應聲而碎；外援齊上，你一掌按下，全場跪伏。\n「不可能……新境界竟強到這等地步？」挑戰者心態崩塌，陣營潰散。各方勢力紛紛改口稱頌，威名傳遍${stageOf(btFbArc.toRealmIdx)}。\n——新篇章的舞台，已經為你敞開。`;
return {
story,
systemNotice: btFbTag === "bt:performance"
? `【系統】突破關卡：契機已至，${btFbArc.kind}將至！`
: `【系統】新境界立威：${toMajorName}期威壓全場，威名傳開！`,
options: FALLBACK_OPTIONS[state.turn % FALLBACK_OPTIONS.length] ?? FALLBACK_OPTIONS[0] as AiOption[],
};
}
// 大事件備用劇情：推演失敗也不播日常集，戰場/鎖境/決戰灌體照規格走
const arcFb = arcForTurn(state, targetTurn);
if (arcFb) {
const story = arcFb.isFinale
? `${arcFb.arc.scene}戰火沖天，各方勢力齊聚場邊，上一場交鋒的裂痕還刻在地面上。\n「${arcFb.foe}」親臨陣前，聲音壓過全場：「連戰至此，你的蓄勢也該到頭了！」陣營眾人齊聲附和，圍觀者屏息退開。\n你抬眼，連戰多日壓而不發的戰意轟然釋放，氣息節節攀升。對手搶攻而至，你側身避開反手震退；他祭出底牌再撲，你指尖輕點，底牌應聲而碎；他燃燒精血做最後一搏，你一掌按下，勝負已分。\n「不可能……這等蓄勢，竟是連戰中攢下的？」大佬踉蹌後退，陣營潰散，各方勢力紛紛改口稱頌。戰意與造化灌入經脈，境界氣息節節攀升，連破在即。\n——大戰落幕，你閉關消化造化，歲月悄然流逝，江湖已換了新局。`
: `${arcFb.arc.scene}戰火未熄，上一場交鋒的裂痕還刻在地面上，各方勢力退到場邊，目光全釘在你身上。\n「${arcFb.foe}」陣中有人冷笑：「連戰至此，他早已是強弩之末！」壓軸者的聲音隔空傳來：「拿下他，戰利品人人有份。」\n你抬眼，境界氣息穩如山岳，戰意卻在經脈中層層蓄勢，壓而不發。對手搶攻而至，你側身避開，反手一掌震退；他祭出底牌再撲，你指尖輕點，底牌應聲而碎。圍觀勢力中有人悄悄收起押注的靈石，改押你勝。\n「不可能……連戰這麼久，他怎麼還沒倒？」對手踉蹌後退，陣營開始潰散。你一步步逼近，氣勢節節攀升，卻始終壓著那股蓄勢不放——還不是時候。\n——遠處忽然傳來更沉重的威壓，更大的敵人正在壓境，連戰未完。`;
return {
story,
systemNotice: `【系統】大事件「${arcFb.arc.title}」${arcFb.isFinale? "決戰落幕，大獲全勝": `第${arcFb.stage}/${arcFb.total}集得勝，連戰未完`}！`,
options: FALLBACK_OPTIONS[state.turn % FALLBACK_OPTIONS.length] ?? FALLBACK_OPTIONS[0] as AiOption[],
};
}
const r = state.rival;
const rivalDue = r && !state.pendingFortune && (state.turn === 0 || state.turn + 1 >= r.nextReturnTurn);
const f = rivalDue && r ? {
story: r.faceSlaps === 0
? `${r.archetype}「${r.name}」${r.signature}，居高臨下攔住你：「${r.catchphrase}」圍觀者竊竊私語，有人已經開始看好戲。\n你抬眼，氣息轟然暴漲，她/他臉色驟變，搶先出手卻被你一招鎮壓，踉蹌後退。\n「${pickBy(["不可能……憑什麼又是你！", "不可能……你藏得好深！", "不可能……這底牌聞所未聞！", "不可能……傳聞根本沒說你強到這地步！"], state.turn)}」${r.name}聲音發抖，狼狽退開：「你給我等著！」圍觀者倒吸一口涼氣，議論聲浪一波高過一波。\n——她/他望著你遠去的背影，咬牙切齒。`
: isRivalFinalAppearance(state)
? `${r.name}${r.signature}，話說一半卻停住——她/他境界停滯在${majorRealmName(r.realmIdx)}再無寸進，與你差距如天塹。\n外援「${r.nextAid}」見勢不妙，撇清關係退開。她/他悔恨交加，狠話吞回肚裡，被你的氣勢壓得跪伏在地。\n「原來……我早就追不上了。」${r.name}望著你遠去的背影，黯然退場，此後不再回歸。`
: `${r.name}${r.signature}，躲在外援「${r.nextAid}」身後探頭叫囂：「${r.catchphrase}」圍觀者竊竊私語，有人已經開始看好戲。\n你抬眼，氣息轟然暴漲，外援臉色驟變，搶先出手卻被你一招鎮壓，跪倒在地動彈不得。\n「不可能……」${r.name}踉蹌後退，聲音發抖，還想放狠話，卻被你的目光逼得把話吞了回去。圍觀者倒吸一口涼氣，議論聲浪一波高過一波。\n——她/他望著你遠去的背影，望塵莫及。`,
notice: `【系統】宿敵「${r.name}」${r.faceSlaps === 0 ? "登場送臉" : "又來送臉"}，打臉成功！`,
} : FALLBACK[state.turn % FALLBACK.length]?? FALLBACK[0] as { story: string; notice: string};
return {
story: f.story,
systemNotice: f.notice,
options: FALLBACK_OPTIONS[state.turn % FALLBACK_OPTIONS.length] ?? FALLBACK_OPTIONS[0] as AiOption[],
};
}

// 把 AI 結果套用到狀態。爽文鐵律：選什麼都正收益，差別只在爽法。
// 所有下限夾正——AI 就算給負數，結算也翻成獎勵；氣血不扣，扣了立刻補滿還送補償機緣。
function applyTurn(state: GameState, turn: AiTurn, style?: string, prep?: PrepBonus, plannedDays?: number, rivalAppeared = false, genMs = 0, eventHint = "", seed = ""): string[] {
// 禁用原句消毒：舊緩衝集/模型殘留「情報有誤」顯示前換成輪換震驚台詞；
// 立威集突破全場都看見，另攔「情報落後」套路。
turn = { ...turn, story: sanitizeInternalNumbers(sanitizeBannedLines(turn.story, state.turn + 1)), systemNotice: sanitizeInternalNumbers(sanitizeBannedLines(turn.systemNotice, state.turn + 1)) };
// 離譜跨檔即時回饋：本集選擇把離譜值衝上離譜/癲狂、但顯示集是舊檔位
// 預生成的（零等待管線），模板補一句異象讓瘋狂立刻可感，不重跑生成。
// 連戰/突破集劇情結構固定不插，避免打斷專屬演出。
const seedAbsTier = (seed.split("|").find((f) => f.startsWith("abs:")) ?? "").slice(4);
const seedTag = seed.split("|")[5] ?? "";
if (seedAbsTier && !seedTag.startsWith("arc2:") && !seedTag.startsWith("bt:")) {
const genRank = ABSURD_TIERS.findIndex((t) => t.name === seedAbsTier);
const nowTier = absurdTier(state.absurdity);
if (genRank >= 0 && nowTier.rank > genRank && nowTier.rank >= 3
&& !turn.story.includes("異象")) {
const paras = turn.story.split("\n").filter(Boolean);
paras.splice(Math.max(0, paras.length - 1), 0,
ABSURD_ESCALATION[(state.turn + 1) % ABSURD_ESCALATION.length] as string);
turn = { ...turn, story: paras.join("\n") };
}
}
if ((seed.split("|")[5] ?? "") === "bt:stand") {
turn = { ...turn, story: turn.story.replaceAll("情報落後", "明知突破還敢來") };
}
// 數值由伺服器擲骰（原 AI delta 本就被夾限重算），模型只寫劇情，推演更快
const d = { cultivation: rand(20, 50), spiritStones: rand(900, 2700), luck: rand(1, 15), reputation: rand(10, 60), hp: rand(0, 30) };
const powerBefore = powerOf(state);
// 本集事件由抽籤種子定案（章節標題直接用種子事件，每集不同）
// 大事件弧：種子標籤與排程一致才結算梯度獎勵（緩衝集/排程順延不誤發）
const seedEvent = seed.split("|")[0] ?? "";
const arcSchedulePlan = arcPlanRaw(state, state.turn + 1);
// 劇情/獎勵標籤仍驗種子（不誤發梯度獎勵），但鎖境/壓時間/決戰結算看排程事實：
// 種子標籤不符（緩衝失效、選宗門撞期）也不解鎖、不跳月，專心連戰
const arcPlan = arcSchedulePlan && !state.pendingFortune
&& (seed.split("|")[5] ?? "") === arcTagFor(state, state.turn + 1)
? arcSchedulePlan : null;
const eventType = arcPlan ? `${arcPlan.arc.title}・${arcPlan.label}`
: eventHint || seedEvent || (rivalAppeared || style === "莽" ? "當眾打臉"
: style === "騷" ? pick(["天降機緣", "秘境探寶", "拍賣撿漏"] as const)
: pick(["坊市奇遇", "天降機緣", "宗門大比"] as const));
const faceSlap = Boolean(arcPlan) || style === "莽" || rivalAppeared || /打臉|立威|清算|大比|擂台|賭鬥/.test(eventType);
// 系統被動＋爽法加成：莽=打臉聲望、穩=撿漏靈石修為、騷=氣運機緣
let bonusCult = 0, bonusStones = 0, bonusLuck = 0, bonusRep = 0, bonusHp = 0;
if (state.systemType === "簽到系統") { bonusStones += 60; bonusLuck += 1;}
if (state.systemType === "躺平系統") { bonusCult += 30; bonusHp += 10;}
if (state.systemType === "打臉系統" && faceSlap) { bonusRep += 20; bonusStones += 120;}
// 輪迴專屬系統被動：因果結算/前世記憶撿漏/輪迴之力滋養
if (state.systemType === "因果系統") { bonusLuck += 2; bonusRep += 10; if (faceSlap) { bonusRep += 30; bonusStones += 80; } }
if (state.systemType === "前世系統") { bonusCult += 40; bonusStones += 60; }
if (state.systemType === "輪迴系統") { bonusHp += 20; bonusLuck += 2; bonusCult += 15;}
if (style === "莽") bonusRep += 25;
if (style === "穩") { bonusStones += 150; bonusCult += 30;}
if (style === "騷") { bonusLuck += 6; bonusStones += 80; bonusCult += 40;}

const powerBonus = Math.min(0.15, totalPower(state) / 400);
const talentBonus = state.inheritedTalent? 0.2: 0;
const pendingTribBefore = state.pendingTribulation;
const realmStart = state.realmIdx;
// 修為節奏（用戶定案 2026-12-25）：煉氣期一集 1-3 層；築基後每集只升 1 層，
// 機緣才跳階——拍賣奪寶/賭石大漲蓄勢的 pendingLeap 兌現
// （機緣線索/故人報恩/靠山人情），才放行連破 2-3 層。門檻 240/層，基礎增量
// 240~300 保證至少破 1 小層；封頂外的修為全數入池蓄勢，機緣集一次釋放。
// 待渡劫或正站在大境界門口（九層）時不消耗跳階蓄勢，渡後再兌現。
let capLayers = majorOf(realmStart) === 0 ? 3 : 1;
let leapReason = "";
if (arcSchedulePlan && !arcSchedulePlan.isFinale) {
// 連戰鎖境：決戰前境界鎖定第一集的境界，封頂 0 層——修為全入蓄勢池
// （settle 溢出回存池中），跳階蓄勢不消耗，留到決戰一次結算
capLayers = 0;
if (arcSchedulePlan.arc.lockedRealmIdx < 0) arcSchedulePlan.arc.lockedRealmIdx = realmStart;
} else if (arcSchedulePlan?.isFinale) {
// 決戰結算：蓄勢一次釋放——連破封頂＝連戰集數（每集壓下的那一層）＋跳階加碼 1-2 層；
// 戰前已有的跳階蓄勢併入取較強者。修為池存量是實際上限，封頂外溢出回存池中。
if (arcSchedulePlan.arc.lockedRealmIdx < 0) arcSchedulePlan.arc.lockedRealmIdx = realmStart;
capLayers = arcSchedulePlan.total + rand(1, 2);
leapReason = `大事件「${arcSchedulePlan.arc.title}」決戰大勝，連戰蓄勢的戰意與造化一次灌體`;
if (state.pendingLeap) {
capLayers = Math.max(capLayers, arcSchedulePlan.total - 1 + state.pendingLeap.layers);
if (state.pendingLeap.reason) leapReason = `${state.pendingLeap.reason}，又逢決戰大勝蓄勢灌體`;
state.pendingLeap = null;
}
} else if (majorOf(realmStart) >= 1 && !pendingTribBefore && (realmStart + 1) % LAYERS !== 0) {
// 因果造化跳階已隨因果休眠退場；跳階只剩機緣蓄勢（pendingLeap）與宿敵頓悟
if (rivalAppeared && Math.random() < 0.12) {
// 宿敵大打臉偶爾頓悟跳階（約每八次打臉一次，與其他機緣合計約每 4-5 集一次跳階）
capLayers = rand(2, 3);
leapReason = "宿敵當眾被打臉，你道心通明、當場頓悟";
}
if (state.pendingLeap) {
if (state.pendingLeap.layers > capLayers) {
capLayers = state.pendingLeap.layers;
leapReason = state.pendingLeap.reason;
}
state.pendingLeap = null; // 蓄勢本集兌現（與宿敵頓悟同集取較強者，不疊加）
}
}
state.episodeRealmCap = realmStart + capLayers;
const eventMult = arcPlan ? 1.25 + arcPlan.stage * 0.15
: /機緣|秘境|傳承|奇遇|撿漏|認主/.test(eventType) ? 1.5
: /突破|渡劫|頓悟/.test(eventType) ? 1.4
: faceSlap ? 1.15 : 1;
const passives = passiveTotals(state);
const affixes = affixTotals(state);
const evos = evoTotals(state);
// 詞綴共鳴：持有大事件偏好流派詞綴，靈石額外 +15%（只有加成、無剋制懲罰）
const resonanceItem = arcPlan
? state.inventory.find((i) => isDurable(i.type) && !isBroken(i)
&& i.affixes.some((a) => a.school === arcPlan.arc.favoredSchool))
: undefined;
const arcMult = arcPlan ? arcStonesMult(arcPlan) * (resonanceItem ? 1.15 : 1) : 1;
// 被動貢獻記帳：先算無被動的基礎值，被動多給的部分累計進 protoContribution 並顯示；
// 詞綴加成另計一行「詞綴共鳴」，兩者疊加但各自全域夾限
const cultBaseRaw = (200 + clamp(d.cultivation, 20, 50) * 2 + bonusCult)
* (1 + powerBonus + talentBonus) * eventMult
* Math.min(prep?.cultMult?? 1, 1.6) * effRootMult(state);
let cultDelta = Math.min(MAX_CULT_PER_EPISODE,
Math.round(cultBaseRaw * (1 + (passives.cult + affixes.cult + evos.cult) / 100)));
const cultPassiveGain = Math.max(0,
Math.min(MAX_CULT_PER_EPISODE, Math.round(cultBaseRaw * (1 + passives.cult / 100)))
- Math.min(MAX_CULT_PER_EPISODE, Math.round(cultBaseRaw)));
const cultAffixGain = Math.max(0,
Math.min(MAX_CULT_PER_EPISODE, Math.round(cultBaseRaw * (1 + (passives.cult + affixes.cult) / 100)))
- Math.min(MAX_CULT_PER_EPISODE, Math.round(cultBaseRaw * (1 + passives.cult / 100))));
const cultEvoGain = Math.max(0, cultDelta
- Math.min(MAX_CULT_PER_EPISODE, Math.round(cultBaseRaw * (1 + (passives.cult + affixes.cult) / 100))));
const stonesBaseRaw = (clamp(d.spiritStones, 400, 3000) * (1 + majorOf(state.realmIdx)) + bonusStones)
* (prep?.stonesMult?? 1) * arcMult;
let stonesDelta = Math.round(stonesBaseRaw * (1 + (passives.stones + affixes.stones + evos.stones) / 100));
const stonesPassiveGain = Math.max(0,
Math.round(stonesBaseRaw * (1 + passives.stones / 100)) - Math.round(stonesBaseRaw));
const stonesAffixGain = Math.max(0,
Math.round(stonesBaseRaw * (1 + (passives.stones + affixes.stones) / 100))
- Math.round(stonesBaseRaw * (1 + passives.stones / 100)));
const stonesEvoGain = Math.max(0, stonesDelta
- Math.round(stonesBaseRaw * (1 + (passives.stones + affixes.stones) / 100)));
const luckDelta = clamp(d.luck, 1, 15) + bonusLuck + (prep?.luckBonus?? 0) + affixes.luck + evos.luck;
const repBaseRaw = (clamp(d.reputation, 8, 80) + bonusRep + (arcPlan ? arcPlan.stage * 15 + (arcPlan.isFinale ? 45 : 0) : 0))
* (prep?.repMult?? 1);
const repDelta = Math.round(repBaseRaw * (1 + (passives.rep + affixes.rep + evos.rep) / 100));
const repPassiveGain = Math.max(0,
Math.round(repBaseRaw * (1 + passives.rep / 100)) - Math.round(repBaseRaw));
const repAffixGain = Math.max(0,
Math.round(repBaseRaw * (1 + (passives.rep + affixes.rep) / 100))
- Math.round(repBaseRaw * (1 + passives.rep / 100)));
const repEvoGain = Math.max(0, repDelta
- Math.round(repBaseRaw * (1 + (passives.rep + affixes.rep) / 100)));
if (state.protoCollection.length) {
state.protoContribution.cult += cultPassiveGain;
state.protoContribution.stones += stonesPassiveGain;
state.protoContribution.rep += repPassiveGain;
state.protoContribution.episodes += 1;
}
// 氣血：AI 想扣血＝觸發補償機緣，補滿＋靈石修為；平時至少回血到七成
let hpDelta: number;
if (prep?.fullHeal) {
hpDelta = state.maxHp - state.hp;
} else if (d.hp < 0) {
hpDelta = state.maxHp - state.hp;
stonesDelta += 250;
cultDelta += 10;
} else {
hpDelta = clamp(d.hp, 0, 35) + bonusHp;
const floor70 = Math.ceil(state.maxHp * 0.7) - state.hp;
if (hpDelta < floor70) hpDelta = floor70;
}
// 時間跨度：規劃值依事件微調（秘境/機緣更久、打臉更快），大境界前後數年
const eventTimeFactor = /秘境|機緣|傳承|護送/.test(eventType) ? 1.6
: /突破|渡劫|頓悟|閉關/.test(eventType) ? 2
: /心魔/.test(eventType) ? 1.8
: /打臉|清算|夜襲/.test(eventType) ? 0.7
: /拍賣|坊市/.test(eventType) ? 0.8
: /大比|擂台|比試/.test(eventType) ? 1.1 : 1;
const plannedSpan = Math.max(2, Math.min(3650,
Math.round((plannedDays ?? planSpanDays(state, style)) * eventTimeFactor)));
// 連戰壓時間：決戰前每集只跨數日，原跨度差額記入 deferredDays；決戰集大戰數日
// ＋落幕閉關，歲月一次補跳（總跨度與未壓縮時一致，年齡節奏不變）
let spanDays = plannedSpan;
let arcDeferredTotal = 0;
if (arcSchedulePlan && !arcSchedulePlan.isFinale) {
spanDays = arcBattleDays(arcSchedulePlan);
arcSchedulePlan.arc.deferredDays = (arcSchedulePlan.arc.deferredDays ?? 0) + Math.max(0, plannedSpan - spanDays);
} else if (arcSchedulePlan?.isFinale) {
arcDeferredTotal = arcSchedulePlan.arc.deferredDays ?? 0;
spanDays = Math.min(3650, plannedSpan + arcDeferredTotal);
}
const timeLabel = formatSpan(spanDays);
const years = Math.floor(spanDays / 365);
cultDelta = Math.min(MAX_CULT_PER_EPISODE, cultDelta);

state.cultivation += cultDelta;
state.spiritStones = Math.max(0, state.spiritStones + stonesDelta);
state.luck = clamp(state.luck + luckDelta, -50, 200);
state.reputation = Math.max(-100, state.reputation + repDelta);
if (state.route === "魔修") state.demonMight += repDelta;
state.hp = clamp(state.hp + hpDelta, 1, state.maxHp);
advanceTime(state, spanDays);
state.turn += 1;
if (faceSlap) state.faceSlaps += 1;
// 本命技結算觸發：結算複查 CD/armed/弧旗標（大事件只決戰自動終極、
// 突破只演出集一次、立威/壓制不自動、宿敵只決戰集），種子 skill 標籤
// 不無條件認帳、不成立不計數不插演出；成立且劇情未點名才模板插入。
const seedSkillField = seed.split("|").find((f) => f.startsWith("skill:"));
const seedSkillParts = seedSkillField?.split(":") ?? [];
const skillSettled = settleSignatureTrigger(state, {
targetTurn: state.turn, rivalAppeared, seedTag,
seedSkill: seedSkillField
? { variant: Math.min(4, Math.max(0, Number(seedSkillParts[1] ?? 0) || 0)), ultimate: seedSkillParts[2] === "1" }
: null,
story: turn.story,
});
const skillLines = skillSettled.lines;
if (skillSettled.story !== turn.story) turn = { ...turn, story: skillSettled.story };
if (genMs > 0) { state.lastGenMs = genMs; state.genHistoryMs = [...state.genHistoryMs, genMs].slice(-12); }

let itemName: string | null = null;
const labelOf = (it: Item) => it.autoKind === "decompose"
? `${it.name}（凡品自動分解：${it.autoEffect}）`
: it.autoKind === "fuse" ? `${it.name}（自動融合：${it.autoEffect}）`
: it.autoKind === "convert" || it.autoKind === "awaken" ? `${it.name}（${it.autoEffect}）`
: it.autoUsed ? `${it.name}（自動服用：${it.autoEffect}）` : it.name;
// 掉寶由伺服器擲骰：騷操作/氣運符必掉，其他爽法五成五掉，爽感不靠 AI 自覺。
// 大事件第 2 集起必掉、決戰必掉寶品以上（獎勵梯度遞增）。
// 品級同受獎池門檻夾限（煉氣最高寶品、築基仙品低機率、元嬰起神品、化神後神品加碼），修為與章節俱進。
if (style === "騷" || prep?.guaranteeTreasure || (arcPlan && arcPlan.stage >= 2) || Math.random() < 0.55) {
const major = majorOf(state.realmIdx);
const godChance = major >= 4 ? 0.02 : major >= 3 ? 0.01 : 0;
const immortalChance = major >= 2 ? 0.05 : major >= 1 ? 0.02 : 0;
const rarityRoll = Math.random();
const rolledRarity = rarityRoll < godChance ? "神品"
: rarityRoll < godChance + immortalChance ? "仙品"
: rarityRoll < godChance + immortalChance + 0.3 ? "寶品" : "靈品";
const wantRarity = clampToPoolCap(state, prep?.guaranteeTreasure ? "寶品"
: arcPlan?.isFinale && RARITIES.indexOf(rolledRarity) < RARITIES.indexOf("寶品") ? "寶品"
: rolledRarity);
const pool = CARD_POOL.filter((c) => c.rarity === wantRarity);
const def = pick(pool.length? pool: CARD_POOL);
itemName = labelOf(gainItem(state, def));
if (state.systemType === "複製系統" && Math.random() < 0.3) {
const copy = gainItem(state, def);
itemName = `${def.name}（複製觸發：${copy.autoUsed ? copy.autoEffect : "再得一件"}）`;
}
}
// 突破結算（全遊戲唯一突破點）：釋放修為池與本集修為合併結算，依本集封頂
// （煉氣 3 層、築基後平常 1 層、機緣集 2-3 層）；小層突破送抽卡券＋全屏動畫；
// 跨大境界修為滿只觸發考驗，渡劫成功才跨境，封頂/考驗外溢出回存修為池蓄勢。
const settled = settleCultivation(state, { deferTribulation: Boolean(arcSchedulePlan?.isFinale) });
state.episodeRealmCap = null;
skillLines.push(...syncSignatureEvolution(state)); // 本集跨入金丹/元嬰且次數已滿，進化即時兌現
const breakthrough = settled.breakthrough
?? (state.realmIdx > realmStart ? realmName(state.realmIdx) : null);
const layersGained = state.realmIdx - realmStart;
// 機緣跳階結算文案劇情化：只寫造化與連破，不露封頂/蓄勢等內部機制
const leapLine = leapReason && layersGained >= 2
? `🌟 ${leapReason}，連破 ${layersGained} 層至${realmName(state.realmIdx)}！`
: null;
let ticketsGain = settled.ticketsGain;
const tribulationTriggered = settled.tribulationTriggered
?? (!pendingTribBefore && state.pendingTribulation ? state.pendingTribulation.kind : null);
// 每集實質回饋保底：沒掉物品就送抽卡券，靈石修為本就必漲
if (!itemName) ticketsGain += 1;
// 大事件弧結算：進度/共鳴劇情化一行；決戰落幕大獎——抽卡券、跳階蓄勢、
// 最強神器覺醒詞綴，並立刻排下一場（6-9 集後、換一種大事件）
const arcLines: string[] = [];
if (arcPlan) {
// 本集結尾鉤子存檔，下一集前情一句承接（預生成緩衝集優先用緩衝結尾）
if (!arcPlan.isFinale) arcPlan.arc.prevHook = prevHookLine(state, turn.story, state.turn + 1);
if (resonanceItem) {
arcLines.push(`✦ 詞綴共鳴：「${resonanceItem.name}」的${arcPlan.arc.favoredSchool}詞綴與大事件共鳴，靈石收益再漲`);
}
if (arcPlan.isFinale) {
ticketsGain += 2;
const leapLine2 = grantLeap(state, `大事件「${arcPlan.arc.title}」決戰大勝，戰意灌體`);
const strongest = [...state.inventory]
.filter((i) => affixEligible(i) && !isBroken(i))
.sort((a, b) => effPower(b) - effPower(a))[0];
const awaken = strongest ? tryAwaken(strongest) : null;
arcLines.push(`🏆 大事件「${arcPlan.arc.title}」落幕！連戰 ${arcPlan.total} 集大獲全勝，名聲傳遍${stageOf(state.realmIdx)}`);
if (settled.tribulationDeferred) {
arcLines.push(`⚡ 造化灌體修為蓄滿、停在${realmName(state.realmIdx)}，${settled.tribulationDeferred}蓄勢待發——連戰剛落幕，先閉關消化，下一集天劫將至再渡劫破境，不打斷決戰收尾`);
}
if (arcDeferredTotal > 0) {
arcLines.push(`⏳ 大戰之後閉關消化造化，連戰壓縮的歲月一次補跳，本集歲月 +${timeLabel}（現年 ${state.age} 歲）`);
}
// 本集已一次結算連破時，下一集的跳階蓄勢改寫餘威未散，避免與已結算連破文案打架
if (leapLine2) arcLines.push(layersGained >= 2
? "🌟 決戰餘威未散，造化還在經脈中奔湧——下一集還能再連破一程"
: leapLine2);
if (awaken) arcLines.push(awaken);
// 進化材料只在決戰掉落：必掉 1 件（種子定案與劇情點名一致）＋45% 再掉 1 件；
// 決戰只結算一次（弧立刻重排＋種子標籤驗證），刷不到第二份
const seedMat = (seed.split("|")[6] ?? "").replace("mat:", "") as EvoMaterialKind;
const matKind = seedMat in EVO_MATERIALS ? seedMat : nextEvoMaterialKind(state);
arcLines.push(grantEvoMaterial(state, matKind));
if (Math.random() < 0.45) arcLines.push(grantEvoMaterial(state, nextEvoMaterialKind(state)));
const readyLine = evoReadyLine(state);
if (readyLine) arcLines.push(readyLine);
state.arcHistory = [`第 ${state.turn} 集・${arcPlan.arc.title}（連戰 ${arcPlan.total} 集落幕）`,
...state.arcHistory].slice(0, 12);
state.eventArc = makeArc(state, state.turn + rand(6, 9), arcPlan.arc.kind);
} else {
arcLines.push(`⚔️ 大事件「${arcPlan.arc.title}」第 ${arcPlan.stage}/${arcPlan.total} 集・${arcPlan.label}得勝——更大的敵人正在壓境，連戰未完`);
arcLines.push(`🔒 連戰鎖境：境界鎖定${realmName(arcPlan.arc.lockedRealmIdx >= 0 ? arcPlan.arc.lockedRealmIdx : realmStart)}，本集只跨${timeLabel}，修為戰意蓄勢壓而不發——決戰大勝後一次灌體連破`);
}
}
if (!arcPlan && arcSchedulePlan && !arcSchedulePlan.isFinale) {
arcLines.push(`🔒 連戰鎖境：大事件「${arcSchedulePlan.arc.title}」第 ${arcSchedulePlan.stage}/${arcSchedulePlan.total} 集，境界鎖定${realmName(arcSchedulePlan.arc.lockedRealmIdx >= 0 ? arcSchedulePlan.arc.lockedRealmIdx : realmStart)}，修為蓄勢壓而不發——決戰大勝後一次灌體連破`);
}
if (!arcPlan && arcSchedulePlan?.isFinale) {
// 種子標籤不符的決戰集（劇情未播連戰版）：蓄勢照結算、弧照落幕重排，不卡在過期窗口
state.arcHistory = [`第 ${state.turn} 集・${arcSchedulePlan.arc.title}（連戰 ${arcSchedulePlan.total} 集落幕）`,
...state.arcHistory].slice(0, 12);
state.eventArc = makeArc(state, state.turn + rand(6, 9), arcSchedulePlan.arc.kind);
arcLines.push(`🏆 大事件「${arcSchedulePlan.arc.title}」落幕！連戰 ${arcSchedulePlan.total} 集大獲全勝`);
if (settled.tribulationDeferred) {
arcLines.push(`⚡ 修為蓄滿停在${realmName(state.realmIdx)}，${settled.tribulationDeferred}下一集將至——落幕後再渡劫破境`);
}
}
state.tickets += ticketsGain;

const rivalNote = rivalAppeared ? settleRivalAppearance(state, Boolean(arcSchedulePlan)) : null;
bumpTasks(state, "turns", 1);
bumpTasks(state, "cultivation", cultDelta);
if (faceSlap) bumpTasks(state, "faceSlap", 1);
bumpTasks(state, "reputation", repDelta);
const taskNotices = settleTasks(state);

// 緩衝集可能是舊版生成（含精確層數/舊身份），顯示前再消毒一次；新集已消毒、冪等。
// 情報落後期內舊稱號保留（劇情合理），期滿後換現身份——不清緩衝、零等待。
state.story = sanitizeInternalNumbers(sanitizeIdentityText(sanitizeRealmText(turn.story), state, state.turn));
state.systemNotice = breakthrough
? leapLine
? `【系統】${leapLine}${turn.systemNotice}`
: `【系統】恭喜宿主突破至${breakthrough}！${turn.systemNotice}`
: turn.systemNotice;
if (arcPlan && !tribulationTriggered) {
state.systemNotice = arcPlan.isFinale
? `【大事件落幕】「${arcPlan.arc.title}」連戰 ${arcPlan.total} 集大獲全勝，蓄勢一次結算！${state.systemNotice}`
: `【大事件】「${arcPlan.arc.title}」第 ${arcPlan.stage}/${arcPlan.total} 集・${arcPlan.label}——連戰鎖境蓄勢中，更大的敵人壓境！${state.systemNotice}`;
}
// 選項由 AI 依本集鉤子具體生成（名稱/爽點/獎勵各異），風格依生成順序
// 賦予做結算（正面硬剛/悶聲佈局/反套路），顯示順序伺服器打亂、隱去
// 風格標籤，玩家憑內容選。存檔欄位沿用 risk 存爽點。
const OPTION_STYLES = ["莽", "穩", "騷"] as const;
const seedParts = seed.split("|");
const seedObj: EpisodeSeed = {
event: seedParts[0] ?? eventType, scene: seedParts[1] ?? "演武場高台",
opponent: seedParts[2] ?? "對手", thrill: seedParts[3] ?? "一招鎮壓",
};
const uniqueOptions = dedupeOptions(turn.options, state, seedObj);
state.options = shuffled(uniqueOptions.map((o, i) => {
const label = o.label.replace(/^[莽穩騷][：:]\s*/, "");
const style = OPTION_STYLES[i] ?? "莽";
const risk = o.thrill || "爽點拉滿";
return {
label: sanitizeInternalNumbers(label), style, risk,
rewardHint: o.rewardHint || "好處到手",
karmaHint: "",
};
}));
state.recentOptionLabels = [...state.recentOptionLabels, ...uniqueOptions.map((o) => o.label)].slice(-15);
// 突破四集弧檢查點：結算後站在九層＝契機已至（N 集劇情照播、選項換突破
// 方式）；選宗門集/連戰非決戰集順延標記，不搶選項。演出集到站轉立威階段。
const fortuneWillTrigger = state.status === "playing" && state.route === "未定"
&& !state.pendingFortune && state.turn >= state.nextFortuneTurn && !arcSchedulePlan;
let btMarked = false;
if (!state.breakthroughArc && !fortuneWillTrigger && state.lifespanLeft > 0
&& !(arcSchedulePlan && !arcSchedulePlan.isFinale)) {
btMarked = markBreakthroughArc(state);
}
const btArcNow = state.breakthroughArc;
if (btArcNow && btArcNow.stage === "performance" && state.turn === btArcNow.standTurn) {
btArcNow.stage = "stand";
if (state.lastTribulation) state.lastTribulation.injected = true; // 立威集已承接餘威，不再注入下一集
}
const btLabel = btArcNow && state.turn === btArcNow.choiceTurn && btArcNow.stage === "choice"
? `契機已至・${btArcNow.kind}`
: btArcNow && state.turn === btArcNow.performanceTurn ? `突破關卡・${btArcNow.kind}`
: btArcNow && state.turn === btArcNow.standTurn ? "新境界立威" : "";
const btStage = btLabel.startsWith("契機") ? 1 : btLabel.startsWith("突破") ? 2 : btLabel ? 3 : 0;
if (btMarked && btArcNow) {
state.systemNotice = `【契機已至】${realmName(state.realmIdx)}圓滿，${btArcNow.kind}蓄勢待發——怎麼破，由你選。${state.systemNotice}`;
}
if (seed) state.recentSeeds = [...state.recentSeeds, seed].slice(-5);
state.summary = turn.story.replace(/\n/g, " ").slice(-32);
const karmaLines = settleKarma(state, seed);
const powerGain = Math.max(1, powerOf(state) - powerBefore);
const passiveGainParts = [
...(cultPassiveGain > 0 ? [`修為 +${cultPassiveGain}`] : []),
...(stonesPassiveGain > 0 ? [`靈石 +${stonesPassiveGain}`] : []),
...(repPassiveGain > 0 ? [`${state.route === "魔修" ? "魔威" : "聲望"} +${repPassiveGain}`] : []),
];
const evoGainParts = [
...(cultEvoGain > 0 ? [`修為 +${cultEvoGain}`] : []),
...(stonesEvoGain > 0 ? [`靈石 +${stonesEvoGain}`] : []),
...(repEvoGain > 0 ? [`${state.route === "魔修" ? "魔威" : "聲望"} +${repEvoGain}`] : []),
];
const affixGainParts = [
...(cultAffixGain > 0 ? [`修為 +${cultAffixGain}`] : []),
...(stonesAffixGain > 0 ? [`靈石 +${stonesAffixGain}`] : []),
...(repAffixGain > 0 ? [`${state.route === "魔修" ? "魔威" : "聲望"} +${repAffixGain}`] : []),
];
const rewards = [
// 附加條件/修為池/被動累計皆內部機制，效果已在劇情與收穫數字中呈現，不另列明細
...arcLines,
...skillLines,
...(passiveGainParts.length ? [`✦ 寶物加持：${passiveGainParts.join("・")}`] : []),
...(affixGainParts.length ? [`✦ 詞綴加持：${affixGainParts.join("・")}`] : []),
...(evoGainParts.length ? [`🧬 進化加持：${evoGainParts.join("・")}`] : []),
`修為 +${cultDelta}`,
`靈石 +${stonesDelta}`,
state.route === "魔修" ? `魔威 +${repDelta}` : `聲望 +${repDelta}`,
`氣運 +${luckDelta}`,
`歲月 +${timeLabel}（現年 ${state.age} 歲）`,
...(rivalNote? [rivalNote]: []),
...karmaLines,
...(itemName? [`獲得 ${itemName}`]: []),
...(ticketsGain > 0? [`抽卡券 +${ticketsGain}`]: []),
...(leapLine? [leapLine]: breakthrough? [`突破 ${breakthrough}`]: []),
...(btMarked && btArcNow
? [`⚡ 契機已至：${realmName(state.realmIdx)}圓滿，${btArcNow.kind}蓄勢待發`]
: btLabel === "新境界立威" ? ["🏆 新境界立威：明知突破還敢來挑釁者，被當眾碾壓，威名傳開"]
: btLabel.startsWith("突破關卡") && btArcNow
? [`⚡ 突破關卡：契機已至，${btArcNow.kind}考驗將至`]
: []),
...taskNotices,
];
state.lastDelta = {
cultivation: cultDelta, spiritStones: stonesDelta, luck: luckDelta,
reputation: repDelta, hp: hpDelta, years, itemName,
eventType, breakthrough, powerGain, rewards,
breakthroughKind: breakthrough ? "minor" : "",
tribulationKind: "",
months: Math.round(spanDays / 30), timeLabel,
arcLabel: arcPlan ? `${arcPlan.arc.title}・${arcPlan.label}` : "",
arcStage: arcPlan?.stage ?? 0, arcTotal: arcPlan?.total ?? 0,
arcChapter: arcPlan ? arcChapterName(arcPlan) : "", arcLocked: Boolean(arcSchedulePlan && !arcSchedulePlan.isFinale),
btLabel, btStage, btTotal: btLabel ? 3 : 0,
};

// 無盡模式：飛升只是仙界篇開端，永不完結；仙人壽元無盡，死亡結局只可能在凡人期
if (majorOf(state.realmIdx) >= 9) state.lifespanLeft = Math.max(state.lifespanLeft, 10000);
if (state.lifespanLeft <= 0) {
state.status = "dead";
state.ending = `壽元耗盡，你在洞府中含笑坐化，肉身化作點點靈光。【系統】宿主壽終正寢，解綁中。${state.name}止步於${realmName(state.realmIdx)}，享年 ${state.age} 歲。未能飛升，終是遺憾——但這一生，值了。`;
}
// 機緣事件：未拜宗門者觸發宗門收徒/魔宗招攬，選宗門本身即機緣；
// 連戰期間不觸發（互斥順延，normalizeEventSchedule 排到決戰後），專心連戰
if (state.status === "playing" && state.route === "未定" && !state.pendingFortune && state.turn >= state.nextFortuneTurn
&& !arcSchedulePlan && !state.breakthroughArc) {
state.pendingFortune = true;
// 選宗門集不撞大事件：排程順延（緩衝標籤驗證會丟棄舊緩衝重生）
if (state.eventArc && state.eventArc.startTurn <= state.turn + 1) {
state.eventArc.startTurn = state.turn + 3;
}
const orthodox = pick(ORTHODOX_SECTS);
const demon = pick(DEMON_SECTS);
state.systemNotice = `${state.systemNotice}【機緣降臨】${orthodox}長老與${demon}使者同時找上門，散修前輩也留下秘境寶圖——拜入正派、投身魔修血洗仇家、還是散修獨行，由你選！`;
state.options = shuffled([
{ label: `投身${demon}，血洗仇家`, style: "莽", risk: "魔道滅仇家", rewardHint: "拜師禮包＋魔威", karmaHint: "" },
{ label: `拜入${orthodox}（正派）`, style: "穩", risk: "正派靠山", rewardHint: "拜師禮包＋功法", karmaHint: "" },
{ label: "散修獨行，闖蕩江湖", style: "騷", risk: "自由撿漏", rewardHint: "秘境寶圖＋靈石", karmaHint: "" },
]);
}
normalizeEventSchedule(state); // 密度預算：新排程（下一場大事件等）與機緣互斥順延
syncIdentity(state); // 本集突破/換路線可能升格稱號，情報落後窗口從本集起算
checkAchievements(state);
return taskNotices;
}

// ---------- 系統商城 ----------
// 商品隨境界刷新（高境界解鎖更強道具、價格與靈石收入同步膨脹），
// 買到的是一次性道具，戰前準備使用後注入劇情兌現效果。
interface ShopDef { id: string; name: string; type: ItemType; rarity: Rarity; desc: string; effect: string; basePrice: number; minMajor: number}
const SHOP_CATALOG: ShopDef[] = [
{ id: "boom", name: "爆裂符", type: "符籙", rarity: "靈品", desc: "貼出去就炸，場面越大越爽。", effect: "劇情中引爆打臉全場，本集聲望收益翻倍", basePrice: 300, minMajor: 0},
{ id: "loud", name: "打臉擴音符", type: "符籙", rarity: "靈品", desc: "把打臉聲傳遍十里，仇家社死。", effect: "打臉聲傳十里，本集聲望收益翻倍", basePrice: 250, minMajor: 0},
{ id: "epiphany", name: "頓悟丹", type: "丹藥", rarity: "寶品", desc: "服下原地頓悟，修為狂飆。", effect: "當場頓悟突破感拉滿，本集修為收益翻倍", basePrice: 500, minMajor: 0},
{ id: "luck", name: "氣運符", type: "符籙", rarity: "寶品", desc: "機緣砸臉，躲都躲不掉。", effect: "氣運爆棚機緣砸臉，必掉寶品以上寶物", basePrice: 450, minMajor: 0},
{ id: "treasure", name: "聚寶盆", type: "法寶", rarity: "寶品", desc: "祭出複製資源，錢生錢。", effect: "祭出聚寶盆複製資源，本集靈石收益翻倍", basePrice: 800, minMajor: 1},
{ id: "shield", name: "金鐘罩符", type: "符籙", rarity: "靈品", desc: "金光護體，站著讓人打都沒事。", effect: "金光護體硬扛全場，氣血補滿並震懾眾人", basePrice: 200, minMajor: 0},
{ id: "thunder", name: "天雷符", type: "符籙", rarity: "仙品", desc: "引天雷劈人，天道都得給面子。", effect: "引天雷當眾劈翻對手，本集聲望與修為收益翻倍", basePrice: 1500, minMajor: 3},
{ id: "void", name: "虛空裂空符", type: "符籙", rarity: "仙品", desc: "撕開虛空，戰天戰地戰空氣。", effect: "撕裂虛空鎮壓全場，本集全部收益翻倍", basePrice: 2500, minMajor: 5},
{ id: "tribpill", name: "渡劫丹", type: "丹藥", rarity: "寶品", desc: "天劫之下保命底牌，貴得有道理。", effect: "服下渡劫丹硬扛天劫，氣血補滿、本集修為收益翻倍", basePrice: 1800, minMajor: 2},
{ id: "rootessence", name: "靈根精華", type: "體質", rarity: "寶品", desc: "買下即自動融合，靈根精華 +3，攢滿進階。", effect: "靈根精華融合入體，修煉倍率向上一階邁進", basePrice: 1200, minMajor: 1},
];
const shopItemSchema = z.object({
id: z.string(), name: z.string(), type: z.string(), rarity: z.string(),
desc: z.string(), effect: z.string(), price: z.number(),
});
function shopFor(state: GameState | null): z.infer<typeof shopItemSchema>[] {
if (!state) return [];
const major = majorOf(state.realmIdx);
const eligible = SHOP_CATALOG.filter((s) => s.minMajor <= major);
const start = eligible.length? state.turn % eligible.length: 0;
const rotated = [...eligible.slice(start), ...eligible.slice(0, start)].slice(0, 4);
return rotated.map((s) => ({
id: s.id, name: s.name, type: s.type, rarity: s.rarity,
desc: s.desc, effect: s.effect, price: s.basePrice * (1 + major),
}));
}

// 戰前準備附加條件 → 結算加成
interface PrepBonus {
labels: string[]; cultMult: number; stonesMult: number; repMult: number;
luckBonus: number; guaranteeTreasure: boolean; fullHeal: boolean;
}
function prepBonusFrom(names: string[]): PrepBonus {
const b: PrepBonus = { labels: names, cultMult: 1, stonesMult: 1, repMult: 1, luckBonus: 0, guaranteeTreasure: false, fullHeal: false};
for (const n of names) {
if (n.includes("爆裂") || n.includes("擴音")) b.repMult *= 2;
if (n.includes("頓悟")) b.cultMult *= 2;
if (n.includes("聚寶")) b.stonesMult *= 2;
if (n.includes("氣運")) { b.luckBonus += 20; b.guaranteeTreasure = true;}
if (n.includes("金鐘") || n.includes("護體")) b.fullHeal = true;
if (n.includes("天雷")) { b.repMult *= 2; b.cultMult *= 2;}
if (n.includes("虛空")) { b.repMult *= 2; b.cultMult *= 2; b.stonesMult *= 2;}
if (n.includes("渡劫")) { b.fullHeal = true; b.cultMult *= 2;}
}
return b;
}

// ---------- 抽卡 ----------
// 當前大境界的獎池權重與品級上限（權重 > 0 的最高品級）
function poolWeights(state: GameState): Record<Rarity, number> {
return POOL_WEIGHTS_BY_MAJOR[majorOf(state.realmIdx)]
?? POOL_WEIGHTS_BY_MAJOR[POOL_WEIGHTS_BY_MAJOR.length - 1] as Record<Rarity, number>;
}
function poolCap(state: GameState): Rarity {
const weights = poolWeights(state);
let cap: Rarity = "凡品";
for (const r of RARITIES) if (weights[r] > 0) cap = r;
return cap;
}
// 把品級夾到獎池上限內（劇情掉寶等非抽卡來源共用，修為與章節俱進）
function clampToPoolCap(state: GameState, rarity: Rarity): Rarity {
const cap = poolCap(state);
return RARITIES.indexOf(rarity) > RARITIES.indexOf(cap) ? cap : rarity;
}

// 保底配合門檻：50 抽保底照擲仙品（85%）/神品（15%），但品級不超過當前上限；
// 超出上限的溢出部分轉成長精華（overflowFrom 記原擲品級，drawOne 結算）。
function rollRarity(state: GameState, forceMin?: Rarity): { rarity: Rarity; overflowFrom: Rarity | null } {
const cap = poolCap(state);
if (state.pity >= Math.max(29, 49 - passiveTotals(state).pity)) {
const rolled: Rarity = Math.random() < 0.15 ? "神品" : "仙品";
const rarity = clampToPoolCap(state, rolled);
return { rarity, overflowFrom: rarity === rolled ? null : rolled };
}
const weights = poolWeights(state);
const total = RARITIES.reduce((s, r) => s + weights[r], 0);
let roll = Math.random() * total;
let result: Rarity = "凡品";
for (const r of RARITIES) {
roll -= weights[r];
if (roll <= 0) { result = r; break;}
}
if (forceMin && RARITIES.indexOf(result) < RARITIES.indexOf(forceMin)) {
result = RARITIES.indexOf(forceMin) > RARITIES.indexOf(cap) ? cap : forceMin;
}
return { rarity: result, overflowFrom: null };
}

function drawOne(state: GameState, forceMin?: Rarity): Item {
const { rarity, overflowFrom } = rollRarity(state, forceMin);
const pool = CARD_POOL.filter((c) => c.rarity === rarity);
const picked = pick(pool.length? pool: CARD_POOL);
const ownedUnique = isUnique(picked) && state.inventory.some((i) => (i.baseName || i.name) === picked.name || i.name === picked.name);
const rootMaxed = isSpiritRoot(picked.name) && state.spiritRoot.tier >= ROOT_TIERS.length - 1;
const def: ItemDef = ownedUnique || rootMaxed
? { name: "成長精華", type: "消耗品", rarity: picked.rarity,
desc: `「${picked.name}」已擁有唯一道具，轉化而來的成長材料。`, convertedFrom: picked.name }
: picked;
// 保底觸發（溢出或擲中仙/神）歸零；上限為寶品時自然抽中寶品不歸零，保底照常累積
state.pity = overflowFrom || rarity === "仙品" || rarity === "神品" ? 0 : state.pity + 1;
state.totalDraws += 1;
const item = gainItem(state, def);
if (!overflowFrom) return item;
// 保底溢出轉成長精華：精華依原擲品級結算，灌注最強耐久道具（無道具換靈石）
const essence = applyGrowthEssence(state, overflowFrom);
const note = `保底${overflowFrom}超出當前獎池上限${rarity}，溢出轉成長精華：${essence}`;
return { ...item, autoKind: item.autoKind || "overflow",
autoEffect: [item.autoEffect, note].filter(Boolean).join("；") };
}

// ---------- 開局（序章先行、第一章背景生成） ----------
// 生成策略檢查結論：開局本來就只有一次模型呼叫（背景/宿敵/數值全程式定），
// 70 秒來自 schema 字數上限太緊→驗證失敗整段重跑（已放寬，見 aiTurnSchema）。
// 再拆兩段：beginGame 只做程式結算＋抽序章文本，立刻回傳（<2 秒顯示）；
// generateOpening 在用戶讀序章時背景生成第一章，讀完點繼續多半已備好。
interface StartArgs { name: string; origin: string; systemType: string; inheritedTalent: string | null }
function createInitialState(args: StartArgs): GameState {
const originBonus: Record<string, Partial<GameState>> = {
"雜靈根外門弟子": { luck: 5},
"退婚贅婿": { spiritStones: 300},
"種田凡人得神葫蘆": { lifespanLeft: 30},
"宗門團寵小師弟": { reputation: 30, luck: 10},
"聚寶盆小販": { spiritStones: 800},
"重生歸來的廢柴少主": { luck: 15},
"被逐出師門的煉丹學徒": { spiritStones: 200},
"山村獵戶之子": { maxHp: 130, hp: 130},
"村莊少年": { luck: 5, spiritStones: 100},
"魔修遺孤": { luck: 10, spiritStones: 200},
"轉世仙尊": { luck: 20, reputation: 10},
"天道棄子": { luck: 5, spiritStones: 300},
"輪迴者": { luck: 15, spiritStones: 200},
};
const state: GameState = {
name: args.name, origin: args.origin, systemType: args.systemType,
inheritedTalent: args.inheritedTalent,
realmIdx: 0, cultivation: 0, cultivationPool: 0, pendingLeap: null, layerVersion: 3,
spiritStones: 500, luck: 10, reputation: 0,
hp: 100, maxHp: 100, age: 16, lifespanLeft: 70,
route: args.origin === "宗門團寵小師弟" ? "正派"
: args.origin === "魔修遺孤" ? "魔修"
: args.origin === "被逐出師門的煉丹學徒" || args.origin === "天道棄子" ? "散修" : "未定",
sect: args.origin === "宗門團寵小師弟" ? "青雲宗" : null,
demonMight: args.origin === "魔修遺孤" ? 30 : 0,
pendingFortune: false, ascensionChoicePending: false, rebirthRemindMajor: 0, rebirthCount: 0, rebirthMode: "",
nextFortuneTurn: rand(3, 5),
autoUseConsumables: true, autoDecomposeNotice: "", completedTasks: [],
ageRemainderMonths: 0, episodeRealmCap: null,
pendingTribulation: null, breakthroughArc: null, btMigrated: true,
lastTribulation: null, powerBonusPct: 0,
rival: null, pastRivals: [], lastGenMs: 0, genHistoryMs: [], pregen: null,
pregen2: null, btBuffer: null, pregenHits: 0, pregenMisses: 0, lastWaitMs: 0, waitHistoryMs: [], pregenGenHistoryMs: [],
lastPregenHit: null, lastChoiceStyle: "", lastChoiceLabel: "",
lastChoiceThrill: "", lastChoiceReward: "", recentSeeds: [], recentOptionLabels: [],
spiritRoot: { tier: 0, essence: 0},
tickets: args.systemType === "抽獎系統"? 5: 2,
turn: 0, inventory: [], tasks: [],
pity: 0, totalDraws: 0, faceSlaps: 0, breakthroughs: 0,
prologue: "", prologueTitle: "", prologueActs: [], openingReady: false, openingGenMs: 0,
protoAuction: null, protoCollection: [], protoStats: { auctions: 0, auctionWins: 0, stonesPlayed: 0, stoneWins: 0 },
lastStoneTurn: -1, nextStoneTurn: 0, protoEcho: null, protoLastResult: null,
protoContribution: { cult: 0, stones: 0, rep: 0, episodes: 0 },
identityTitle: "", identityPrevTitle: "", identityChangedTurn: 0,
karma: { benevolence: 0, enmity: 0, fame: 0, fortune: 0, ruthless: 0 }, karmaTags: [],
absurdity: 30, absurdityMigrated: true,
opportunityCycleId: "", opportunityNextKind: "stone",
opportunityMidKind: "", opportunityAnchorKind: "",
opportunityMidTurn: 0, opportunityAnchorTurn: 0,
opportunityMidPlayed: false, opportunityAnchorPlayed: false,
eventArc: null, arcHistory: [], arcLockMigrated: true, densityMigrated: true, affixMigrated: true,
evoMaterials: { blood: 0, dragonPearl: 0, spiritShard: 0, daoShard: 0 },
evoHistory: [], evoEcho: null, evoMigrated: true,
signatureSkill: emptySignatureSkill(),
status: "playing", ending: null, achievements: [],
story: "", systemNotice: "", options: [], lastDelta: null, summary: "",
};
const bonus = originBonus[args.origin];
if (bonus) {
if (bonus.luck) state.luck += bonus.luck;
if (bonus.reputation) state.reputation += bonus.reputation;
if (bonus.spiritStones) state.spiritStones += bonus.spiritStones;
if (bonus.lifespanLeft) state.lifespanLeft += bonus.lifespanLeft;
if (bonus.maxHp) { state.maxHp = bonus.maxHp; state.hp = bonus.maxHp;}
}
state.tasks = [makeTask(state, []), makeTask(state, []), makeTask(state, [])];
const seen = new Set<string>();
state.tasks = state.tasks.map((t) => {
if (seen.has(t.kind)) { const nt = makeTask(state, [...seen]); seen.add(nt.kind); return nt;}
seen.add(t.kind); return t;
});
state.rival = makeRival(state, 1);
syncIdentity(state);
state.eventArc = makeArc(state, rand(7, 10)); // 第一場大事件連戰排程
// 機緣錨定首週期：中段賭石（約第 3-4 集）、大事件前一集拍賣戰前補給
// （壓軸與門檻開局定案，存錢目標從開局就存在）；選宗門集與錨定錯開
normalizeEventSchedule(state);
const prologue = pickPrologue(args.origin, args.name);
state.prologue = prologue.text;
state.prologueTitle = prologue.title;
return state;
}

// 第一章生成（系統覺醒）：承接序章低谷，宿敵登場羞辱被當場打臉。
// 指令刻意壓短（序章已交代背景，第一章直接從覺醒寫起，不重述出身）。
async function generateOpeningEpisode(ctx: Ctx, state: GameState): Promise<{ notices: string[]; elapsedMs: number; usedFallback: boolean }> {
const openingScene = state.route === "未定"
? "村莊眾人面前系統覺醒，當場打臉村霸地主，不進宗門，結尾留機緣鉤子"
: state.route === "魔修"
? "正派仇家追殺上門，系統覺醒反殺立威，魔威初顯"
: state.route === "散修"
? "流落村莊被嘲諷，系統覺醒打臉，散修獨行，結尾留機緣鉤子"
: "宗門眾人面前系統覺醒，當場小打臉立威";
const seed = drawSeed(state);
const ai = await aiAdvance(ctx, state,
`第一集緊接序章低谷：${openingScene}。「${state.systemType}」覺醒發新手禮包（一句帶過，勿羅列道具）。${state.rebirthCount > 0 ? (state.rebirthMode === "newlife" ? `主角第${state.rebirthCount + 1}世轉世新人生，帶前世記憶，名字沿用未改。` : `主角第${state.rebirthCount + 1}世原身重生，先知先覺，宿敵同一人。`) : ""}${rivalInstruction(state, true)}${seedText(seed)}${absurdityLine(state)}`,
{ brief: stateBrief(state), prevStory: state.prologue });
const notices = applyTurn(state, ai.turn, undefined, undefined, rand(3, 14), true, ai.elapsedMs, "", `${seedLabel(seed)}|||abs:${absurdTier(state.absurdity).name}`);
state.openingReady = true;
state.openingGenMs = ai.elapsedMs;
await saveState(ctx, state);
await appendLog(ctx, state.turn, "【開局】系統覺醒", state.story, state.systemNotice);
return { notices, elapsedMs: ai.elapsedMs, usedFallback: ai.usedFallback };
}

// ---------- Actions ----------
export const Actions = {
getGame: defineAction({
description: "讀取目前的修仙存檔與最近劇情紀錄，沒有存檔時回傳 null。",
request: z.object({}),
response: z.object({ state: stateSchema.nullable(), log: z.array(logSchema), shop: z.array(shopItemSchema)}),
async handler(ctx) {
const state = await loadState(ctx);
let returnState = state;
if (state) {
const settled = settleTasks(state).length > 0;
if (state.autoDecomposeNotice) {
// 凡品遷移提示只跳一次：存檔清掉，本次回傳仍帶著讓前端 toast
const notice = state.autoDecomposeNotice;
state.autoDecomposeNotice = "";
await saveState(ctx, state);
returnState = { ...state, autoDecomposeNotice: notice };
} else if (settled) {
await saveState(ctx, state);
}
}
const db = ctx.db<typeof schema>();
const rows = await db.select().from(schema.storyLog).orderBy(desc(schema.storyLog.id)).limit(60);
return {
state: returnState,
log: rows.map((r) => ({ id: r.id, turn: r.turn, choice: r.choice, story: r.story, notice: r.notice})),
shop: shopFor(state),
};
},
}),

beginGame: defineAction({
description: "開新局第一段：程式結算出身/宿敵並抽一篇背景故事序章立刻回傳顯示，不等 AI 生成。",
request: z.object({
name: z.string().trim().min(1).max(12),
origin: z.enum(ORIGINS),
systemType: z.enum(SYSTEMS),
inheritedTalent: z.string().max(40).nullable().default(null),
}),
response: z.object({ state: stateSchema, elapsedMs: z.number() }),
async handler(ctx, args) {
const t0 = Date.now();
const db = ctx.db<typeof schema>();
await db.delete(schema.storyLog);
await db.delete(schema.saves);
const state = createInitialState(args);
await saveState(ctx, state);
return { state, elapsedMs: Date.now() - t0 };
},
}),

generateOpening: defineAction({
description: "開新局第二段：背景生成第一章（系統覺醒），用戶讀序章時呼叫；已生成則直接回傳存檔（冪等）。",
request: z.object({}),
response: z.object({ state: stateSchema, elapsedMs: z.number(), usedFallback: z.boolean(), notices: z.array(z.string()), alreadyReady: z.boolean() }),
async handler(ctx) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.openingReady || state.turn >= 1) {
return { state, elapsedMs: state.openingGenMs, usedFallback: false, notices: [], alreadyReady: true };
}
const r = await generateOpeningEpisode(ctx, state);
return { state, elapsedMs: r.elapsedMs, usedFallback: r.usedFallback, notices: r.notices, alreadyReady: false };
},
}),

startGame: defineAction({
description: "以選定的出身與系統類型開新局並一次生成第一章（相容舊呼叫；前端改走 beginGame＋generateOpening）。",
request: z.object({
name: z.string().trim().min(1).max(12),
origin: z.enum(ORIGINS),
systemType: z.enum(SYSTEMS),
inheritedTalent: z.string().max(40).nullable().default(null),
}),
response: z.object({ state: stateSchema, elapsedMs: z.number(), usedFallback: z.boolean(), notices: z.array(z.string()) }),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.delete(schema.storyLog);
await db.delete(schema.saves);
const state = createInitialState(args);
await saveState(ctx, state);
const r = await generateOpeningEpisode(ctx, state);
return { state, elapsedMs: r.elapsedMs, usedFallback: r.usedFallback, notices: r.notices };
},
}),

chooseOption: defineAction({
description: "選擇本集具體選項推進下一集（收斂式單預生成：命中背景預生成主線，三選項殊途同歸、隱標籤打亂，選擇改獎勵結算、開頭句與隱藏離譜值）；契機集選項為突破方式（當場渡劫/閉關衝關只記方式進突破演出集、全程舊境界，演出集讀完推進時才引動考驗升境界，壓制蓄勢連破順延一集），可帶戰前準備道具附加條件。",
request: z.object({
index: z.number().int().min(0).max(2),
prepItemIds: z.array(z.string()).max(3).default([]),
prepDrawnNames: z.array(z.string().max(30)).max(3).default([]),
// 點推進後等背景預生成完成的毫秒（前端量測），併入本集等待統計，不假裝零等待
waitedMs: z.number().int().min(0).max(120000).default(0),
expectedTurn: z.number().int().min(0).default(0),
}),
response: z.object({ state: stateSchema, elapsedMs: z.number(), usedFallback: z.boolean(), notices: z.array(z.string()), pregenHit: z.boolean() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束，請重開新局");
// 待渡天劫撞連戰決戰前：先打完連戰、天劫順延（鎖境守衛擋突破），決戰落幕後再渡；
// 其餘情況照舊先渡劫再推進，避免破境打斷連戰或卡死
const tribDeferredForArc = Boolean(state.pendingTribulation
&& arcPlanRaw(state, state.turn + 1) && !arcPlanRaw(state, state.turn + 1)?.isFinale);
if (state.pendingTribulation && !tribDeferredForArc) throw new Error(`${state.pendingTribulation.kind}已至，先選渡劫方式突破至${state.pendingTribulation.targetRealm}，再推進劇情`);
if (state.signatureSkill.pendingChoices.length) throw new Error("🌟 本命技能三選一待選：先選定本命技，下一集覺醒演出，再推進劇情");
if (args.expectedTurn > 0 && args.expectedTurn !== state.turn) throw new Error("劇情已推進，請看最新一集再選");
const fromTurn = state.turn;
const option = state.options[args.index];
if (!option) throw new Error("選項不存在");
// 戰前準備：丹藥/符籙消耗一張；法寶/功法/靈寵祭出扣 1 耐久，歸零損壞待修不消失
const prepLabels: string[] = [];
const extraNotices: string[] = [];
const usedDurableIds = new Set<string>();
const useDurable = (item: Item) => {
if (usedDurableIds.has(item.id)) return;
usedDurableIds.add(item.id);
item.durability = Math.max(0, item.durability - 1);
if (item.durability <= 0) {
extraNotices.push(`🔧「${item.name}」${item.level > 0 ? ` +${item.level}` : ""}耐久耗盡，本集立功後損壞待修——不會消失、等級保留，去背包花靈石修復回滿就能再戰`);
} else if (item.durability === 1) {
extraNotices.push(`⚠️「${item.name}」耐久只剩 1，可在背包花靈石修復（歸零也只是損壞待修，不會消失）`);
}
};
for (const id of args.prepItemIds) {
const item = state.inventory.find((i) => i.id === id);
if (!item) continue;
if (isBroken(item)) {
extraNotices.push(`🔧「${item.name}」損壞待修，無法祭出——先去背包花靈石修復回滿`);
continue;
}
prepLabels.push(`${item.name}${item.level > 0 ? `+${item.level}` : ""}`);
if (item.type === "丹藥" || item.type === "符籙" || item.type === "消耗品") {
item.count -= 1;
if (item.count <= 0) state.inventory = state.inventory.filter((i) => i.id!== item.id);
} else if (isDurable(item.type)) {
useDurable(item);
}
}
for (const name of args.prepDrawnNames) {
const item = state.inventory.find((i) => i.name === name);
if (!item) continue;
if (isBroken(item)) {
extraNotices.push(`🔧「${item.name}」損壞待修，無法祭出——先去背包花靈石修復回滿`);
continue;
}
prepLabels.push(`${name}${item.level > 0 ? `+${item.level}` : ""}`);
if (isDurable(item.type) && item.durability > 0) useDurable(item);
}
const prep = prepBonusFrom(prepLabels);
let routeInstruction = "";
const fortuneDue = !state.pendingFortune && state.route !== "未定" && state.turn + 1 >= state.nextFortuneTurn
&& !arcPlanRaw(state, state.turn + 1) && !state.breakthroughArc; // 連戰/突破弧期間機緣集順延
// 突破四集弧：契機集選項即突破方式；立威集推進後弧落幕
const btArcChoice = state.breakthroughArc?.stage === "choice"
&& state.turn === state.breakthroughArc.choiceTurn ? state.breakthroughArc : null;
// 壓制三次已滿時選項只剩當場/閉關；舊畫面殘留第三選項一律改走當場突破
const btMethod = btArcChoice
? (args.index === 0 ? "instant" : args.index === 1 ? "seclusion"
: btArcChoice.suppressCount >= BT_SUPPRESS_CAP ? "instant" : "suppress") : "";
const btWasStand = state.breakthroughArc?.stage === "stand"
&& state.turn === state.breakthroughArc.standTurn;
// 演出集出口：讀完演出集推進時才引動考驗（境界結算延後到演出集結尾，
// 動畫在演出集與立威集之間播，立威集以新境界開局）
const btWasPerformance = state.breakthroughArc?.stage === "performance"
&& state.turn === state.breakthroughArc.performanceTurn
? state.breakthroughArc : null;
if (state.pendingFortune) {
// 機緣選宗門：選宗門本身即機緣，拜師禮包即時入帳
state.pendingFortune = false;
state.nextFortuneTurn = state.turn + rand(4, 6); // 密度預算：機緣集約每 4-6 集
if (state.eventArc && state.eventArc.startTurn <= state.turn + 1) {
state.eventArc.startTurn = state.turn + 3; // 大事件不撞選宗門集，順延開打
}
const orthodoxMatch = option.label.match(/拜入(.+?)（正派）/);
const demonMatch = option.label.match(/投身(.+?)，/);
if (orthodoxMatch?.[1]) {
state.route = "正派";
state.sect = orthodoxMatch[1];
const gift = gainItem(state, { name: `${state.sect}鎮派功法`, type: "功法", rarity: "寶品", desc: `${state.sect}拜師禮包，長老親傳。` });
state.spiritStones += 800; state.tickets += 2; state.reputation += 50;
extraNotices.push(`🏯 拜入${state.sect}！拜師禮包：${gift.name}、靈石 +800、抽卡券 +2、聲望 +50，從此有靠山`);
routeInstruction = "機緣抉擇兌現（勿寫死拜入哪一派）：主角做出抉擇、靠山立起來，欺負過主角的人當場嚇跪。";
} else if (demonMatch?.[1]) {
state.route = "魔修";
state.sect = demonMatch[1];
const gift = gainItem(state, { name: "血魔噬天訣", type: "功法", rarity: "寶品", desc: `${state.sect}魔功，煉魂奪寶，越戰越強。` });
state.spiritStones += 800; state.tickets += 2; state.demonMight += 80; state.faceSlaps += 1;
extraNotices.push(`😈 投身${state.sect}！魔功「${gift.name}」入手，靈石 +800、抽卡券 +2、魔威 +80——先血洗欺負過你的人`);
routeInstruction = "機緣抉擇兌現（勿寫死投身哪一派）：主角做出抉擇後當場清算欺負過主角的仇家，威勢大盛，全場震懾。主角不愧疚，這是爽點。";
} else {
state.route = "散修";
state.sect = null;
const gift = gainItem(state, { name: "無主秘境寶圖", type: "法寶", rarity: "寶品", desc: "散修前輩遺留，秘境機緣指路。" });
state.spiritStones += 1200; state.tickets += 2; state.luck += 20;
extraNotices.push(`🧭 散修獨行！得「${gift.name}」、靈石 +1200、抽卡券 +2、氣運 +20，自由闖蕩`);
routeInstruction = "機緣抉擇兌現（勿寫死拒絕誰）：主角做出抉擇後憑機緣撿大漏，各方使者反而高看一眼。";
}
} else if (fortuneDue) {
prep.guaranteeTreasure = true;
routeInstruction = state.route === "魔修"
? "本集是機緣事件：魔道秘境/仇家寶庫開啟，主角煉魂奪寶大賺，必掉寶品以上。"
: "本集是機緣事件：秘境/前輩傳承/宗門大比獎勵找上門，主角大賺，必掉寶品以上。";
} else if (state.route === "未定" && majorOf(state.realmIdx) === 0) {
routeInstruction = "舞台在村莊打村霸地主退婚家，不進宗門。";
} else if (state.route === "魔修") {
routeInstruction = "魔修爽點：殘害仇家煉魂奪寶，不愧疚不受罰。";
}
// 宿敵回歸排程：每 3-5 集刷臉；選宗門那集不搶戲，順延一集
let rivalDue = Boolean(state.rival && state.turn + 1 >= state.rival.nextReturnTurn);
// 突破演出/壓制集宿敵不另佔集（排程已改到立威集出場）；立威集照常結算打臉
if (btArcChoice) rivalDue = false;
if (rivalDue && state.pendingFortune && state.rival) {
state.rival.nextReturnTurn = state.turn + 2;
rivalDue = false;
}
let plannedDays = planSpanDays(state, option.style);
const timeText = `本集跨度約${formatSpan(plannedDays)}，敘事點明歲月流逝（季節/閉關/故人變化），勿寫成一天發生。`;
// 渡劫結果注入下一集：開頭承接渡劫餘威，注入一次即標記
let tribulationText = "";
if (state.lastTribulation && !state.lastTribulation.injected) {
tribulationText = `開頭承接渡劫餘威（${majorRealmName(state.realmIdx)}威壓全場，仇家明知突破不敢低估、只敢嘴硬試探），再接選擇。`;
state.lastTribulation.injected = true;
}
const btTargetTag = btTagFor(state, state.turn + 1);
const rivalText = rivalDue && !btTargetTag ? rivalInstruction(state, false) : "";
if (btTargetTag) tribulationText = ""; // 演出/立威集專屬 prompt 已承接，不疊通用餘威句
const echoText = btTargetTag ? "" : protoEchoText(state) + evoEchoText(state);
// 突破方式定案：當場/閉關只記方式、待突破不升境界（演出集全程舊境界讀完，
// 推進出口才引動考驗動畫）；壓制蓄勢 +1 層、弧順延一集（演出集緩衝槽保留不重生）
if (btArcChoice && btMethod === "suppress") {
btArcChoice.method = "suppress";
btArcChoice.suppressCount += 1;
btArcChoice.choiceTurn = state.turn + 1;
btArcChoice.performanceTurn += 1;
btArcChoice.standTurn += 1;
state.cultivationPool += 120; // 蓄勢修為入池，突破後釋放
extraNotices.push(btArcChoice.suppressCount >= BT_SUPPRESS_CAP
? `🐷 壓制蓄勢 ${btArcChoice.suppressCount}/${BT_SUPPRESS_CAP} 層：壓無可壓、天劫感應——下集強制突破，連破至${realmName(btArcChoice.toRealmIdx + btSuppressBonus(btArcChoice))}`
: btArcChoice.suppressCount === 2
? `🐷 壓制蓄勢 2/${BT_SUPPRESS_CAP} 層：修為躁動險些壓不住、異象頻出——之後突破連破至${realmName(btArcChoice.toRealmIdx + btSuppressBonus(btArcChoice))}`
: `🐷 壓制蓄勢 1/${BT_SUPPRESS_CAP} 層：氣息內斂、對手看不透，契機仍在——之後突破連破至${realmName(btArcChoice.toRealmIdx + btSuppressBonus(btArcChoice))}`);
} else if (btArcChoice) {
btArcChoice.method = btMethod;
btArcChoice.stage = "performance";
// 不在此引動 pendingTribulation：演出集先以舊境界讀完，出口才引動考驗
extraNotices.push(btMethod === "instant"
? `⚡ ${btMethodLabel(btMethod, btArcChoice.kind)}：先接招、戰中破境`
: `🧘 先接招後閉關衝關：歲月跳躍，根基最穩`);
}
// 離譜值結算：本集選擇先衰減再加（莽+8/騷+22/穩-12），影響之後生成
// 檔位；顯示集跨檔衝上離譜/癲狂時 applyTurn 模板補異象即時回饋。
updateAbsurdity(state, option.style);
// 收斂式命中：背景已推演好下一集單一主線，直接結算（等待≈0）；
// 莽/穩/騷不進劇情生成，只改獎勵結算，開頭風格句由前端模板插入。
// 附加道具在預生成時未知，效果一句模板插入鉤子段之前（道具本就一句帶過）。
const chooseT0 = Date.now();
// 突破方式定案：演出集吃獨立緩衝槽（契機標記當下預生成、壓制不失效，
// 當場/閉關共用同一文本）；舊版備在 pregen 的演出集先收進緩衝槽再消費。
if (btArcChoice) adoptLegacyBtBuffer(state);
let cached = btMethod === "suppress" ? undefined
: btArcChoice && btBufferValid(state) ? state.btBuffer ?? undefined
: state.pregen?.turn === state.turn && state.pregen.options.length === 3
&& !(state.pregen.seed && state.recentSeeds.includes(state.pregen.seed))
&& seedTagValid(state, state.pregen.seed, state.turn + 1)
? state.pregen : undefined;
// in-flight 去重（緩存空窗修復）：未命中但背景預生成在途時等待共用同一份，
// 不即時重生第二份、不丟棄在途緩存——提早迎劫/提早推進只生成一份，等待
// 時間照實計入本集 elapsed（chooseT0 起算）。壓制集模板即時出集不等。
if (!cached && btMethod !== "suppress") {
if (btArcChoice && btBufferGenInFlight) {
// 演出集緩衝在途：等它入槽再消費（寫回只認弧身份，存檔仍在契機集）
await btBufferGenInFlight.catch(() => null);
const freshBt = await loadState(ctx);
if (freshBt?.btBuffer
&& btBufferValid({ ...state, btBuffer: freshBt.btBuffer })) {
state.btBuffer = freshBt.btBuffer;
cached = state.btBuffer;
}
}
if (!cached) {
const inFlight = lookupPregenInFlight("pregen", fromTurn);
if (inFlight) {
const ep = await inFlight.promise;
if (ep && ep.options.length === 3
&& !(ep.seed && state.recentSeeds.includes(ep.seed))
&& seedTagValid(state, ep.seed, fromTurn + 1)) {
if (btArcChoice && (ep.seed.split("|")[5] ?? "") === "bt:performance") {
// 舊路徑演出集備在日常槽：在途份收進獨立緩衝槽再消費，不重生
state.btBuffer = {
story: ep.story, systemNotice: ep.systemNotice, options: ep.options,
plannedDays: ep.plannedDays, genMs: ep.genMs, seed: ep.seed,
fromRealmIdx: btArcChoice.fromRealmIdx, toRealmIdx: btArcChoice.toRealmIdx,
};
cached = state.btBuffer;
} else if (!btArcChoice && ep.turn === fromTurn) {
cached = ep;
}
}
}
}
}
// 壓制集模板即時出集（零生成零等待）視同命中；當場/閉關命中預生成演出集
const pregenHit = Boolean(cached) || btMethod === "suppress";
let ai: { turn: AiTurn; elapsedMs: number; usedFallback: boolean };
let episodeSeed = "";
// 道具只在交鋒中自然點名一件關鍵道具，其餘效果在結算區顯示，不寫清單句
const keyItem = (prepLabels[0] ?? "").replace(/\+\d+$/, ""); // 道具等級是內部數值，劇情只點名不寫 +N
if (btMethod === "suppress" && btArcChoice) {
// 壓制集模板即時出集，不吃演出集——但演出集獨立緩衝槽保留不丟棄
// （舊版在此清掉 pregen/pregen2，每壓制一次演出集就重生一次，連壓三層
// 後選破境還要等生成，用戶 2026-12-25 回報）。立威集改演出集閱讀時
// 生成，舊 pregen2 立威緩衝在此作廢不誤播。
state.pregen = null; state.pregen2 = null;
plannedDays = rand(14, 60) * (1 + majorOf(state.realmIdx));
episodeSeed = `壓制蓄勢|${stageFor(state)}|${enemyFor(state)}|扮豬吃虎||bt:suppress`;
ai = { turn: suppressTurn(state), elapsedMs: Math.max(1, Date.now() - chooseT0), usedFallback: false };
} else if (cached) {
plannedDays = cached.plannedDays;
episodeSeed = cached.seed;
let story = cached.story;
// 突破方式模板插入（預生成不分叉）：當場=戰中破境、閉關=時間跳躍
// 插在「契機」段之後（接招→契機→方式轉折→打臉→突破），找不到才插第二段後
const btInsertAt = (paras: string[]) => {
const i = paras.findIndex((p) => p.includes("契機"));
return i >= 0 ? i + 1 : Math.min(2, paras.length);
};
if (btArcChoice && btMethod === "instant") {
const paras = story.split("\n");
paras.splice(btInsertAt(paras), 0,
`交鋒至酣處，你不再壓制——契機就在這一招之間，${btArcChoice.kind}轟然降臨，你在戰中破境，威壓席捲全場，對手攻勢當場崩潰。`);
story = paras.join("\n");
plannedDays = Math.min(plannedDays, rand(3, 14));
} else if (btArcChoice && btMethod === "seclusion") {
const paras = story.split("\n");
paras.splice(btInsertAt(paras), 0,
`接下這一招，你抽身閉關，洞府石門轟然落下。歲月在閉關中流逝，${btArcChoice.kind}在洞府上空匯聚——出關之日，便是破境之時。`);
story = paras.join("\n");
plannedDays = Math.max(plannedDays, rand(180, 540) * (1 + majorOf(state.realmIdx)));
}
// 壓制蓄勢句模板注入：演出集契機標記當下就預生成（壓制層數未定、prompt
// 不寫層數），消費時依實際蓄勢層數補爆發句——壓幾層都共用同一緩衝文本。
if (btArcChoice && btArcChoice.suppressCount > 0 && !story.includes("蓄勢")) {
const paras = story.split("\n");
// 方式句已插在契機段後，蓄勢句接在其後（契機→方式→蓄勢爆發→打臉）
paras.splice(Math.min(btInsertAt(paras) + 1, paras.length), 0,
`壓制蓄勢 ${btArcChoice.suppressCount} 層一次爆發，連破氣勢更盛，威壓節節攀升——扮豬吃虎攢下的底蘊，此刻全數兌現。`);
story = paras.join("\n");
}
if (keyItem && !story.includes(keyItem.replace(/\+\d+$/, ""))) {
const sentence = `交鋒至酣處，你祭出「${keyItem}」，靈光一閃，對手攻勢當場一滯，臉色驟變。`;
const paras = story.split("\n");
paras.splice(Math.max(0, paras.length - 1), 0, sentence);
story = paras.join("\n");
}
// 機緣承接：緩衝集生成時還沒玩拍賣/賭石，顯示時模板插入承接句（不清緩衝、零等待）
if (state.protoEcho && !state.protoEcho.injected && !story.includes(state.protoEcho.text.slice(0, 12))) {
const paras = story.split("\n");
paras.splice(Math.min(1, paras.length), 0, `坊間還在議論：${state.protoEcho.text}。消息傳到在場眾人耳裡，看你的眼神都變了，對手更是眼紅咬牙。`);
story = paras.join("\n");
}
ai = {
turn: { story, systemNotice: cached.systemNotice, options: cached.options },
elapsedMs: Math.max(1, Date.now() - chooseT0), usedFallback: false,
};
} else {
// 未命中也走收斂主線即時生成（勿寫死應對方式），與命中時同一條劇情邏輯
const plan = planEpisode(state, state.turn + 1, [], [], state.story);
episodeSeed = plan.label;
const btMethodLine = (btArcChoice && btMethod === "instant"
? "突破方式：當場渡劫、戰中破境，契機就在接招這一招之間。"
: btArcChoice && btMethod === "seclusion"
? "突破方式：先接招後閉關衝關，閉關歲月跳躍、出關破境。"
: "")
+ (btArcChoice && btArcChoice.suppressCount > 0
? `壓制蓄勢 ${btArcChoice.suppressCount} 層一次爆發、連破氣勢更盛，扮豬吃虎底蘊全數兌現。` : "");
if (btArcChoice && btMethod === "seclusion") plannedDays = Math.max(plannedDays, rand(180, 540) * (1 + majorOf(state.realmIdx)));
if (btArcChoice && btMethod === "instant") plannedDays = Math.min(plannedDays, rand(3, 14));
ai = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${state.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${plan.promptLine}${btMethodLine}${keyItem ? `交鋒中自然點名一件關鍵道具「${keyItem}」一句帶過，勿羅列其他道具。` : ""}${arcTimeText(state, state.turn + 1, plannedDays) ?? timeText}${tribulationText}${echoText}${routeInstruction}${rivalText}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`, { brief: briefForTarget(state, state.turn + 1), systemPrompt: plan.systemPrompt });
}
// 進化承接：緩衝集生成時還沒進化（或備用劇情），顯示時模板插入新形態一句，不清緩衝
if (state.evoEcho && !state.evoEcho.injected && !ai.turn.story.includes(state.evoEcho.formName)) {
const paras = ai.turn.story.split("\n");
paras.splice(Math.min(1, paras.length), 0,
`眾人還在議論：${state.evoEcho.text.replace(/。$/, "")}。對手還拿進化前的形態估量你，開場便吃了大虧，臉色驟變。`);
ai.turn = { ...ai.turn, story: paras.join("\n") };
}
state.pregen = null;
// 演出集緩衝槽消費完畢（當場/閉關進演出集）即清空；壓制集保留跨集待消費
if (btArcChoice && btMethod !== "suppress") state.btBuffer = null;
const buffer = state.pregen2;
state.pregen2 = null;
const notices = [...extraNotices, ...applyTurn(state, ai.turn, option.style, prep, plannedDays, rivalDue, ai.elapsedMs, fortuneDue ? "天降機緣" : "", episodeSeed)];
// 選項細節在結算兌現：選了什麼、獎勵是什麼，結算區明示
const karmaRecordLines = recordKarma(state, option);
if (state.protoEcho) state.protoEcho.injected = true;
if (state.evoEcho) state.evoEcho.injected = true;
if (state.lastDelta) {
state.lastDelta.rewards = [`✨ 抉擇兌現：${option.rewardHint}`, ...state.lastDelta.rewards, ...karmaRecordLines];
}
if (fortuneDue) state.nextFortuneTurn = state.turn + rand(4, 6);
// 壓制集到站：契機仍在，選項再換突破方式（蓄勢層數已更新進選項文案）
if (btMethod === "suppress" && state.breakthroughArc) {
state.options = btOptions(state);
const sc = state.breakthroughArc.suppressCount;
state.systemNotice = sc >= BT_SUPPRESS_CAP
? `【壓無可壓】蓄勢 ${sc}/${BT_SUPPRESS_CAP} 層，天劫感應雷雲懸頂——這一集必須突破，當場或閉關二選一。${state.systemNotice}`
: sc === 2
? `【契機仍在】壓制蓄勢 2/${BT_SUPPRESS_CAP} 層，修為躁動險些壓不住——再選突破方式，或壓到極限連破更多層。${state.systemNotice}`
: `【契機仍在】壓制蓄勢 1/${BT_SUPPRESS_CAP} 層，氣息內斂對手看不透——再選突破方式，或繼續蓄勢連破更多層。${state.systemNotice}`;
if (state.lastDelta) {
state.lastDelta.btLabel = `契機已至・${state.breakthroughArc.kind}`;
state.lastDelta.btStage = 1; state.lastDelta.btTotal = 3;
state.lastDelta.rewards = [...state.lastDelta.rewards,
`🐷 壓制蓄勢 ${sc}/${BT_SUPPRESS_CAP} 層：之後突破連破至${realmName(state.breakthroughArc.toRealmIdx + btSuppressBonus(state.breakthroughArc))}`];
}
}
// 立威集推進後突破弧落幕，排程解鎖
if (btWasStand) state.breakthroughArc = null;
normalizeEventSchedule(state);
// 預生成量測入存檔：命中率與等待歷史供畫面顯示
if (pregenHit) state.pregenHits += 1; else state.pregenMisses += 1;
state.lastPregenHit = pregenHit;
// 本集等待＝等預生成完成＋結算（命中但等了 18 秒就老實記 18 秒）
const totalWaitMs = args.waitedMs + ai.elapsedMs;
state.lastWaitMs = totalWaitMs;
state.waitHistoryMs = [...state.waitHistoryMs, totalWaitMs].slice(-30);
// 管線緩衝晉升：下下集已備好且排程未變（機緣選宗門/宿敵剛出場/大事件標籤
// 一致）就接棒；待渡狀態日常種子放行——推進進雷劫下一集緩存照樣接棒
if (bufferPromotionOk(state, buffer, rivalDue)) {
state.pregen = buffer;
}
// 演出集結尾引動考驗：境界結算延後至此——玩家讀完演出集（全程舊境界）
// 推進後，先播突破考驗動畫升境界，再進新境界立威集。舊存檔若已在演出集
// 開頭提前突破（realmIdx 已越過 fromRealmIdx），不重複引動。
if (btWasPerformance && state.breakthroughArc
&& state.realmIdx === btWasPerformance.fromRealmIdx
&& !state.pendingTribulation) {
state.pendingTribulation = {
kind: btWasPerformance.kind, fromRealmIdx: btWasPerformance.fromRealmIdx,
// 目標境界含壓制蓄勢連破，與契機選項預覽及渡劫結算一致，彈窗文字不跳
toRealmIdx: btWasPerformance.toRealmIdx,
targetRealm: realmName(btWasPerformance.toRealmIdx + btSuppressBonus(btWasPerformance)),
overflow: Math.min(state.cultivation, CULT_THRESHOLD - 1), triggeredTurn: state.turn,
...tribulationProfile(btWasPerformance.toRealmIdx, btWasPerformance.kind),
};
notices.push(`⚡ ${btWasPerformance.kind}已至——迎劫破境！`);
}
state.lastChoiceStyle = option.style;
state.lastChoiceLabel = option.label;
state.lastChoiceThrill = option.risk;
state.lastChoiceReward = option.rewardHint;
// 連點/重送防覆寫：生成期間若另一請求已推進，丟棄本次結算
{
const db = ctx.db<typeof schema>();
const cur = await db.select().from(schema.saves).where(eq(schema.saves.id, 1)).limit(1);
const curTurn = cur.length ? (JSON.parse(cur[0]?.stateJson ?? "{}") as { turn?: number }).turn ?? fromTurn : fromTurn;
if (curTurn !== fromTurn) throw new Error("劇情已推進，請看最新一集再選");
}
await saveState(ctx, state);
await appendLog(ctx, state.turn, option.label, state.story, state.systemNotice);
return { state, elapsedMs: ai.elapsedMs, usedFallback: ai.usedFallback, notices, pregenHit };
},
}),

prefetchNext: defineAction({
description: "背景收斂式單預生成下一集主線並快取（1 倍 token、不分叉），玩家選任一具體選項直接命中、零等待推進；契機集只預生成突破演出集進獨立緩衝槽（壓制不失效、當場/閉關共用），立威集在演出集閱讀時生成、備好後背景續備下下集，待渡期間補備完成自動續備，推進進雷劫有下一集緩存接棒；生成登記 in-flight 去重，提早推進等待共用同一份不重複生成。",
request: z.object({}),
response: z.object({ ready: z.boolean(), turn: z.number(), genMs: z.number() }),
async handler(ctx) {
const state = await loadState(ctx);
// 壓制三次壓滿的契機集只剩當場/閉關兩選項，照樣要預生成演出集
if (!state || state.status !== "playing" || state.options.length < 2) {
return { ready: false, turn: state?.turn ?? 0, genMs: 0 };
}
// 契機集（含壓制集）：只備演出集獨立緩衝槽，不走日常 pregen/pregen2 管線——
// 壓制順延不失效、不重生；立威集等演出集閱讀時再生成。
const btChoiceArc = state.breakthroughArc;
if (btChoiceArc?.stage === "choice" && state.turn === btChoiceArc.choiceTurn) {
const r = await ensureBtBuffer(ctx, state);
return { ready: r.ready, turn: state.turn, genMs: r.genMs };
}
if (state.pregen?.turn === state.turn && seedTagValid(state, state.pregen.seed, state.turn + 1)) {
// 下一集已備好：趁玩家閱讀再往前備一集當緩衝（機緣選宗門集不備，選邊未定）。
// 續備接棒（緩存空窗修復）：演出集立威備好後照樣續備下下集、待渡補備完成
// 自動續備——推進進雷劫/渡劫結束都有下一集緩存接棒，不再因演出/待渡停備
// 造成推進後空等補生成。推進不等待 pregen2 在途（choose 只等 pregen 槽），
// 在途緩衝寫回時接棒成 pregen，不卡雷劫前等待頁。
if (!shouldContinuePregen2(state)) {
return { ready: true, turn: state.turn, genMs: state.pregen.genMs };
}
const next = state.pregen;
const fromTurn = state.turn;
// 在途續備先查登記表共用同一份，不重新抽籤規劃第二份
const inFlight2 = lookupPregenInFlight("pregen2", fromTurn);
if (inFlight2) {
const ep2 = await inFlight2.promise;
return {
ready: Boolean(ep2 && seedTagValid(state, ep2.seed, fromTurn + 2)),
turn: state.turn, genMs: next.genMs,
};
}
const btTag2 = btTagFor(state, state.turn + 2);
// 宿敵下下集出場以投影判定：下一集（立威/日常）已出場者順延，不重複規劃
const projected2 = projectedStateForSignature(state, state.turn + 2);
const rivalDue2 = Boolean(projected2.rival
&& state.turn + 2 >= projected2.rival.nextReturnTurn) && !btTag2;
const fortuneDue2 = state.route !== "未定" && state.turn + 2 >= state.nextFortuneTurn
&& !arcPlanRaw(state, state.turn + 2) && !btTag2 && !state.breakthroughArc;
const plannedDays2 = planSpanDays(state);
const brief2 = briefForTarget(state, state.turn + 2);
// 緩衝集種子避開近 5 集與下一集種子，連續兩集不撞事件/場景；大事件集走狀態機階段
const plan2 = planEpisode(state, state.turn + 2, [next.seed], [next.seed.split("|")[4] ?? ""], next.story);
// in-flight 去重：並發 prefetch 共用同一份生成（鍵 turn+種子標籤），只生成一份
const { entry } = sharePregenInFlight("pregen2", fromTurn, fromTurn + 2, plan2.label, async () => {
const ai2 = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${next.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${plan2.promptLine}${arcTimeText(state, state.turn + 2, plannedDays2) ?? `本集跨度約${formatSpan(plannedDays2)}，點明歲月流逝勿寫成一天。`}${fortuneDue2 ? "機緣事件：秘境/傳承/大比獎勵找上門，大賺。" : ""}${rivalDue2 ? rivalInstruction(state, false, state.turn + 2) : ""}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`,
{ brief: brief2, prevStory: next.story, targetTurn: state.turn + 2, systemPrompt: plan2.systemPrompt });
const fresh2 = await loadState(ctx);
// 寫回/接棒守衛放行待渡日常種子：同集入緩衝槽，生成期間推進進雷劫則
// 直接接棒成下一集預生成，不丟棄在途緩存
const target = pregen2WriteBackTarget(fresh2, fromTurn);
if (!fresh2 || !target) {
// 已推進且下一集已有緩存接棒（或本局結束）：在途份不重複入槽，管線已接續
return fresh2 && fresh2.turn > fromTurn
? { turn: fromTurn + 1, story: ai2.turn.story, systemNotice: ai2.turn.systemNotice,
options: ai2.turn.options, plannedDays: plannedDays2, genMs: ai2.elapsedMs, seed: plan2.label }
: null;
}
// 生成期間取消蓄勢：以最新狀態投影複查下下集計畫，不成立剝除技能種子
const bufferSeed = seedHasSkill(plan2.label)
&& !predictSignatureTrigger(projectedStateForSignature(fresh2, state.turn + 2), state.turn + 2)
? stripSkillSeed(plan2.label) : plan2.label;
const bufferEp = {
turn: state.turn + 1, story: ai2.turn.story, systemNotice: ai2.turn.systemNotice,
options: ai2.turn.options, plannedDays: plannedDays2, genMs: ai2.elapsedMs,
seed: bufferSeed,
};
fresh2[target] = bufferEp;
fresh2.pregenGenHistoryMs = [...fresh2.pregenGenHistoryMs, ai2.elapsedMs].slice(-30);
await saveState(ctx, fresh2);
return bufferEp;
});
const bufferEp = await entry.promise;
if (bufferEp) return { ready: true, turn: state.turn, genMs: next.genMs };
// 續備未入槽且還停在同一集：回 ready:false 讓前端自動重觸發補備
const freshAfter = await loadState(ctx);
return {
ready: Boolean(freshAfter && freshAfter.turn !== state.turn),
turn: state.turn, genMs: next.genMs,
};
}
const turnAtStart = state.turn;
const btTagNext = btTagFor(state, state.turn + 1);
const fortuneDue = !state.pendingFortune && state.route !== "未定" && state.turn + 1 >= state.nextFortuneTurn
&& !arcPlanRaw(state, state.turn + 1) && !state.breakthroughArc;
const rivalDue = Boolean(state.rival && state.turn + 1 >= state.rival.nextReturnTurn) && !state.pendingFortune && !btTagNext;
const rivalText = rivalDue ? rivalInstruction(state, false) : "";
const echoText = btTagNext ? "" : protoEchoText(state) + evoEchoText(state);
// 渡劫劇情觸發：待渡期間就預生成下一集（必過，以突破至目標境界為前提寫），
// 渡劫互動（選法＋時機抵擋）遮住生成，結束接劇情零等待
const pendingTrib = state.pendingTribulation;
// 突破演出/立威集專屬 prompt 已承接（立威禁用情報落後），不疊通用餘威句
const tribulationText = btTagNext ? ""
: pendingTrib
? `開頭承接渡劫餘威：主角剛以必勝之姿通過${pendingTrib.kind}、突破至${majorRealmName(pendingTrib.toRealmIdx)}，消息早已傳開、威壓全場；${pickBy(POST_BREAKTHROUGH_REACTIONS, state.turn + 1)}。再接選擇。`
: state.lastTribulation && !state.lastTribulation.injected
? `開頭承接渡劫餘威（${majorRealmName(state.realmIdx)}威壓全場，仇家明知突破不敢低估、只敢嘴硬試探），再接選擇。` : "";
let routeInstruction = "";
if (state.pendingFortune) {
// 選宗門也不分叉：單一主線寫「做出抉擇、靠山立起來」，選哪邊由結算＋前端風格句交代
routeInstruction = "機緣抉擇集：正派長老、魔宗使者與散修寶圖同時找上門，主角將做出抉擇（勿寫死選哪邊），抉擇後威勢大盛、欺負過主角的人嚇跪，靠山或機緣到手。";
} else if (fortuneDue) {
routeInstruction = state.route === "魔修"
? "機緣事件：魔道秘境/仇家寶庫開啟，煉魂奪寶大賺。"
: "機緣事件：秘境/傳承/大比獎勵找上門，大賺。";
} else if (state.route === "未定" && majorOf(state.realmIdx) === 0) {
routeInstruction = "舞台在村莊打村霸地主退婚家，不進宗門。";
} else if (state.route === "魔修") {
routeInstruction = "魔修爽點：殘害仇家煉魂奪寶，不愧疚不受罰。";
}
// 在途生成先查登記表共用同一份（鍵 turn+種子標籤），不重新抽籤規劃
const inFlightNext = lookupPregenInFlight("pregen", turnAtStart);
if (inFlightNext) {
const epShared = await inFlightNext.promise;
return epShared && seedTagValid(state, epShared.seed, turnAtStart + 1)
? { ready: true, turn: turnAtStart, genMs: epShared.genMs }
: { ready: false, turn: turnAtStart, genMs: 0 };
}
const plannedDays = planSpanDays(state);
const plan = planEpisode(state, state.turn + 1, [], [], state.story);
// in-flight 去重：登記生成 promise（鍵 turn+種子標籤），並發 prefetch 與
// 提早推進的 chooseOption 共用同一份，不重複即時生成、不丟棄在途緩存
const { entry } = sharePregenInFlight("pregen", turnAtStart, turnAtStart + 1, plan.label, async () => {
const ai = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${state.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${plan.promptLine}${arcTimeText(state, state.turn + 1, plannedDays) ?? `本集跨度約${formatSpan(plannedDays)}，點明歲月流逝勿寫成一天。`}${tribulationText}${echoText}${routeInstruction}${rivalText}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`,
pendingTrib && !btTagNext ? { brief: stateBrief({ ...state, realmIdx: pendingTrib.toRealmIdx, pendingTribulation: null }, state.turn + 1), prevStory: state.story, systemPrompt: plan.systemPrompt } : { brief: briefForTarget(state, state.turn + 1), systemPrompt: plan.systemPrompt });
// 生成期間玩家可能抽卡/推進/渡劫：重讀最新存檔，集數未變才寫快取，絕不覆蓋新進度。
// 已推進（choose 等待共用本份消費）不算丟棄：回傳本份讓等待者接棒。
const fresh = await loadState(ctx);
const ep = {
turn: turnAtStart, story: ai.turn.story, systemNotice: ai.turn.systemNotice,
options: ai.turn.options, plannedDays, genMs: ai.elapsedMs, seed: plan.label,
};
if (!fresh || fresh.status !== "playing") return null;
if (fresh.turn !== turnAtStart) return fresh.turn > turnAtStart ? ep : null;
if (!seedTagValid(fresh, plan.label, turnAtStart + 1)
|| (pendingTrib && fresh.pendingTribulation
&& fresh.pendingTribulation.toRealmIdx !== pendingTrib.toRealmIdx)) {
return null; // 排程已變：本份作廢，回 ready:false 讓前端自動重觸發補備
}
// 生成期間取消蓄勢：以最新狀態複查下一集計畫，不成立剝除技能種子失效
const pregenSeed = seedHasSkill(plan.label)
&& !predictSignatureTrigger(fresh, turnAtStart + 1)
? stripSkillSeed(plan.label) : plan.label;
ep.seed = pregenSeed;
fresh.pregen = ep;
fresh.pregenGenHistoryMs = [...fresh.pregenGenHistoryMs, ai.elapsedMs].slice(-30);
await saveState(ctx, fresh);
return ep;
});
const ep = await entry.promise;
if (ep) return { ready: true, turn: turnAtStart, genMs: ep.genMs };
const freshAfter = await loadState(ctx);
return { ready: false, turn: freshAfter?.turn ?? turnAtStart, genMs: 0 };
},
}),

benchEpisodes: defineAction({
description: "預生成量測：連推多集，模擬每集閱讀 readMs 毫秒後才點推進，量背景預生成耗時與實際等待（含命中率與中位數）。",
request: z.object({
episodes: z.number().int().min(1).max(12),
readMs: z.number().int().min(0).max(60000).default(0),
}),
response: z.object({
backgroundMs: z.array(z.number()), perceivedMs: z.array(z.number()),
turns: z.array(z.number()), hits: z.array(z.boolean()),
medianBackgroundMs: z.number(), medianPerceivedMs: z.number(), hitRate: z.number(),
}),
async handler(ctx, args) {
const backgroundMs: number[] = [];
const perceivedMs: number[] = [];
const turns: number[] = [];
const hits: boolean[] = [];
const median = (arr: number[]) => {
if (!arr.length) return 0;
const sorted = [...arr].sort((a, b) => a - b);
const mid = Math.floor(sorted.length / 2);
return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};
for (let i = 0; i < args.episodes; i++) {
const state = await loadState(ctx);
if (!state || state.status !== "playing") break;
if (state.pendingTribulation) break;
// 預生成與「閱讀」並行：readMs 內生成完＝命中零等待，沒完＝等剩下的
const t0 = Date.now();
const prefetchPromise = Actions.prefetchNext.handler(ctx, {});
// 模擬前端：下一集備好立刻往前備一集緩衝（不擋推進）
void prefetchPromise.then(() => Actions.prefetchNext.handler(ctx, {})).catch(() => null);
if (args.readMs > 0) await new Promise((resolve) => setTimeout(resolve, args.readMs));
const t1 = Date.now();
await prefetchPromise;
backgroundMs.push(Date.now() - t0);
const waitedMs = Math.max(0, Date.now() - t1);
const r = await Actions.chooseOption.handler(ctx, { index: i % 3, prepItemIds: [], prepDrawnNames: [], waitedMs, expectedTurn: 0 });
perceivedMs.push(Date.now() - t1);
hits.push(r.pregenHit);
turns.push(r.state.turn);
}
return {
backgroundMs, perceivedMs, turns, hits,
medianBackgroundMs: Math.round(median(backgroundMs)),
medianPerceivedMs: Math.round(median(perceivedMs)),
hitRate: hits.length ? hits.filter(Boolean).length / hits.length : 0,
};
},
}),


resolveTribulation: defineAction({
description: "渡劫：跨大境界雷劫考驗（突破演出集讀完推進後才引動，動畫播完進新境界立威集；連戰決戰前順延不打斷連戰），先選硬扛/祭法寶/嗑丹再逐道時機抵擋，全部成功（必過）但獎勵不同，抵擋時機越準獎勵檔位越高，成功才真正突破大境界（含壓制蓄勢連破）。",
request: z.object({
method: z.enum(["hard", "artifact", "pill"]),
// 時機抵擋分數 0-100（完美 100/穩健 70/勉強 40/硬吃 15 的平均）；舊呼叫不帶＝穩健檔
timingScore: z.number().int().min(0).max(100).default(70),
perfectCount: z.number().int().min(0).max(12).default(0),
}),
response: z.object({
state: stateSchema,
result: z.object({
kind: z.string(), method: z.string(), methodLabel: z.string(), targetRealm: z.string(),
bolts: z.number(), boltName: z.string(), dangerLabel: z.string(),
timeLabel: z.string(), age: z.number(),
rewardText: z.string(), rewards: z.array(z.string()),
powerBefore: z.number(), powerAfter: z.number(), powerGain: z.number(),
timingScore: z.number(), timingLabel: z.string(), perfectCount: z.number(),
}),
notices: z.array(z.string()),
}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束，請重開新局");
const pending = state.pendingTribulation;
if (!pending) {
// 結算冪等：同一集同渡法同分數重送（結算失敗重試/逾時重新確認/回應遺失）
// 回傳上次同一份結算快照，不重複發獎、不重複記 log
const last = state.lastTribulation;
if (last && last.turn === state.turn && last.method === args.method
&& last.timingScore === args.timingScore && last.perfectCount === args.perfectCount
&& last.rewards.length > 0) {
return {
state,
result: {
kind: last.kind, method: last.method, methodLabel: last.methodLabel,
targetRealm: last.targetRealm, bolts: last.bolts, boltName: last.boltName,
dangerLabel: last.dangerLabel, timeLabel: last.timeLabel, age: last.age,
rewardText: last.rewardText, rewards: last.rewards,
powerBefore: last.powerBefore, powerAfter: last.powerAfter, powerGain: last.powerGain,
timingScore: last.timingScore,
timingLabel: last.timingScore >= 85 ? "完美渡劫" : last.timingScore >= 60 ? "穩健渡劫" : "驚險渡劫",
perfectCount: last.perfectCount,
},
notices: [] as string[],
};
}
throw new Error("目前沒有待渡的雷劫，修為滿格跨大境界時才會觸發");
}
// 連戰決戰前不渡劫破境：天劫順延，先推進打完連戰（推進已放行），決戰落幕後再渡
const tribArcPlan = arcPlanRaw(state, state.turn);
if (tribArcPlan && !tribArcPlan.isFinale) {
throw new Error(`⚔️ 連戰未完（「${tribArcPlan.arc.title}」第 ${tribArcPlan.stage}/${tribArcPlan.total} 集）：${pending.kind}順延，境界鎖定蓄勢中——先推進打完決戰，落幕後再渡劫破境`);
}
const powerBefore = powerOf(state);
const toMajor = Math.floor(pending.toRealmIdx / LAYERS);
const labels: Record<string, Record<string, string>> = {
"築基試煉": { hard: "天道築基（硬闖三關）", artifact: "祭法寶護關", pill: "服築基丹（丹藥築基）" },
"心魔劫": { hard: "堅守本心硬扛", artifact: "祭法寶鎮心魔", pill: "嗑清心丹" },
"天道注視": { hard: "直視天道硬扛", artifact: "祭法寶遮天機", pill: "嗑丹穩道心" },
};
const successWord = pending.kind === "築基試煉" ? "築基成功" : "渡劫成功";
const methodLabel = (labels[pending.kind] ?? { hard: "硬扛天雷", artifact: "祭法寶擋劫", pill: "嗑丹渡劫" })[args.method] ?? "硬扛天雷";
const rewards: string[] = [];
let narrative = "";
// 三種渡法全部成功（爽文原則，失敗不存在），差別只在獎勵
if (args.method === "hard") {
const pct = 6 + toMajor * 2; // 獎勵隨兇險放大：築基 +8% → 渡劫 +22%
const hpGain = 10 + toMajor * 5;
state.powerBonusPct += pct;
state.maxHp += hpGain;
rewards.push(`⚔️ 永久戰力 +${pct}%（${pending.boltName}淬體）`, `❤️ 氣血上限 +${hpGain}`);
narrative = `${state.name}以「${methodLabel}」之姿迎上${pending.kind}——${pending.dangerLabel}，${pending.bolts} 道${pending.boltName}劈得皮開肉綻又瞬間癒合，肉身被雷劫淬煉得更強，戰力暴漲，圍觀者看得目瞪口呆。`;
} else if (args.method === "artifact") {
const target = [...state.inventory].filter((i) => isDurable(i.type) && i.durability > 0)
.sort((a, b) => effPower(b) - effPower(a))[0];
const artPct = 2 + toMajor;
state.powerBonusPct += artPct;
if (target) {
const before = target.durability;
target.durability = Math.max(1, target.durability - 2);
const levelGain = Math.min(toMajor >= 6 ? 2 : 1, MAX_ITEM_LEVEL - target.level); // 高境界雷劫更兇，雷紋強化也更強（封頂 +10）
target.level += levelGain;
if (!target.desc.includes("雷紋")) target.desc = `${target.desc}（經雷劫淬煉，浮現雷紋）`;
const tribAwaken = tryAwaken(target); // 天雷淬煉必覺醒/進階一條詞綴
rewards.push(`🔮「${target.name}」擋劫耗耐久 ${before - target.durability}（剩 ${target.durability}/${target.maxDurability}，不損毀）`,
levelGain > 0
? `⬆️「${target.name}」雷紋強化等級 +${levelGain}（現 +${target.level}${target.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}，戰力 ${effPower(target)}）`
: `⬆️「${target.name}」已滿級 +${MAX_ITEM_LEVEL}，雷紋淬煉戰力 ${effPower(target)}`,
...(tribAwaken ? [tribAwaken] : []),
`⚔️ 永久戰力 +${artPct}%`);
narrative = `${state.name}祭出「${target.name}」迎上${pending.kind}——${pending.dangerLabel}，法寶被 ${pending.bolts} 道${pending.boltName}劈得雷紋浮現、靈光大盛，不但擋下天劫還反過來被淬煉強化，圍觀者驚呼連連。`;
} else {
state.spiritStones += 800 * (1 + toMajor);
rewards.push("🛡️ 無法寶可用，系統借護體虛影擋劫", `💎 靈石 +${800 * (1 + toMajor)}`, `⚔️ 永久戰力 +${artPct}%`);
narrative = `${state.name}手中無法寶，系統借出護體虛影硬擋${pending.kind}，天雷散去後靈石如雨落下，圍觀者看得目瞪口呆。`;
}
} else {
const pill = state.inventory.find((i) => i.type === "丹藥");
let pillName = pending.kind === "築基試煉" ? "系統贈的築基丹" : "系統贈的渡劫丹";
if (pill) {
pillName = pill.name;
pill.count -= 1;
if (pill.count <= 0) state.inventory = state.inventory.filter((i) => i.id !== pill.id);
}
const extraLife = 30 + toMajor * 20;
const luckGain = 5 + toMajor * 2;
state.lifespanLeft += extraLife;
state.luck += luckGain;
state.tickets += 1;
rewards.push(`💊 服下「${pillName}」渡劫`, `⏳ 壽元 +${extraLife} 年`, `🍀 氣運 +${luckGain}`, "🎟 抽卡券 +1");
narrative = `${state.name}嗑下「${pillName}」迎上${pending.kind}——${pending.dangerLabel}，藥力化作護體靈光，${pending.bolts} 道${pending.boltName}劈在光罩上如雨打芭蕉，渡劫後神清氣爽、壽元大漲，圍觀者羨慕得眼睛發紅。`;
}
// 時機抵擋獎勵檔位：必過不變，操作決定加碼——完美檔多戰力與靈石，穩健檔小加碼，驚險檔只有基礎獎勵
const timingLabel = args.timingScore >= 85 ? "完美渡劫" : args.timingScore >= 60 ? "穩健渡劫" : "驚險渡劫";
if (args.timingScore >= 85) {
state.powerBonusPct += 2;
const bonusStones = 600 * (1 + toMajor);
state.spiritStones += bonusStones;
state.tickets += 1;
rewards.push(`🎯 ${timingLabel}（抵擋 ${args.timingScore} 分・完美 ${args.perfectCount} 道）：永久戰力 +2%・靈石 +${bonusStones}・抽卡券 +1`);
narrative += "每道天雷落下的瞬間都被精準擋下，圍觀者直呼這不是渡劫，是在戲耍天道。";
} else if (args.timingScore >= 60) {
const bonusStones = 250 * (1 + toMajor);
state.spiritStones += bonusStones;
rewards.push(`🎯 ${timingLabel}（抵擋 ${args.timingScore} 分・完美 ${args.perfectCount} 道）：靈石 +${bonusStones}`);
} else {
rewards.push(`🎯 ${timingLabel}（抵擋 ${args.timingScore} 分）：有驚無險，基礎獎勵照領——下次抓準天雷落下的瞬間再抵擋，獎勵更高`);
}
// 跨大境界共同結算：渡劫成功才真正跨境
state.realmIdx = pending.toRealmIdx;
// 壓制蓄勢連破：契機集每壓制一集，突破時額外連破一層（封頂 +3），扮豬吃虎一次爆發
const btArcResolve = state.breakthroughArc;
const suppressBonus = btArcResolve ? btSuppressBonus(btArcResolve) : 0;
if (suppressBonus > 0) {
state.realmIdx += suppressBonus;
state.breakthroughs += suppressBonus;
bumpTasks(state, "breakthrough", suppressBonus);
state.maxHp += 10 * suppressBonus;
rewards.push(`🐷 壓制蓄勢 ${btArcResolve?.suppressCount ?? suppressBonus} 層一次爆發，連破 ${suppressBonus} 層至${realmName(state.realmIdx)}！`);
narrative += `壓制多時的修為轟然爆發，境界連破 ${suppressBonus} 層，氣息節節攀升直達${realmName(state.realmIdx)}，圍觀者這才明白——原來他一直在扮豬吃虎。`;
}
if (btArcResolve?.method === "instant") {
narrative = `戰中破境！${narrative}`;
rewards.push(`⚡ ${btMethodLabel("instant", pending.kind)}：接招頓悟、當眾破境，威名大漲`);
state.reputation += 30;
} else if (btArcResolve?.method === "seclusion") {
narrative = `先接招，後閉關——${narrative}`;
rewards.push("🧘 閉關衝關：根基最穩，出關即立威");
state.luck += 5;
}
// 機緣跳階：抵擋 90 分以上天雷淬體入髓，跨境後額外再破一層（築基後一階一階升，唯機緣跳階）
const tribLeap = args.timingScore >= 90 ? 1 : 0;
if (tribLeap > 0) {
state.realmIdx += tribLeap;
state.breakthroughs += tribLeap;
bumpTasks(state, "breakthrough", tribLeap);
state.maxHp += 10 * tribLeap;
rewards.push(`🌟 抵擋 ${args.timingScore} 分，天雷淬體入髓，修為連破至${realmName(state.realmIdx)}！`);
narrative += `天雷餘威化作精純靈氣灌入經脈，境界竟再上一層，直達${realmName(state.realmIdx)}，圍觀者倒吸一口涼氣。`;
}
// 本命技能：築基成功三選一（前世保留者自動覺醒、進化上限已 +1）；
// 金丹/元嬰跨境時進化雙門檻的境界側兌現（次數側在觸發結算）。
if (toMajor === 1 && state.signatureSkill.dormant && state.signatureSkill.id) {
const sk = state.signatureSkill;
sk.dormant = false; sk.stage = 1; sk.armed = true; sk.awakening = true;
sk.cooldownReadyTurn = 0;
const def = signatureSkillDef(sk.id);
rewards.push(`🌟 前世本命「${def?.name ?? ""}」築基自動覺醒（進化上限 ${signatureMaxStage(state)} 階）——下一集覺醒演出，戰前準備階段可點按蓄勢`);
narrative += `丹田深處，前世本命技「${def?.name ?? ""}」轟然甦醒，${def?.imagery ?? ""}，這一世的上限比前世更高。`;
} else if (toMajor === 1 && !state.signatureSkill.id && !state.signatureSkill.pendingChoices.length) {
state.signatureSkill.pendingChoices = signatureChoicesFor(state);
rewards.push("🌟 本命技能覺醒：系統備好三招本命技（三系隨機）待三選一——選定下一集覺醒演出，戰前準備獨立按鈕不進物品欄");
narrative += "築基成功的瞬間，丹田深處三道光華亮起——本命技能，正在等你選定。";
}
rewards.push(...syncSignatureEvolution(state));
const finalRealm = realmName(state.realmIdx);
state.cultivation = Math.min(pending.overflow, CULT_THRESHOLD - 1);
const overflowExcess = Math.max(0, pending.overflow - (CULT_THRESHOLD - 1));
if (overflowExcess > 0) {
const overflowStones = overflowExcess * 5 * (1 + toMajor);
state.spiritStones += overflowStones;
rewards.push(`💎 溢出修為轉化靈石 +${overflowStones}`);
}
// 渡劫前後歲月：閉關蓄勢＋雷劫淬煉，境界越高耗年越久
const tribYears = 1 + toMajor + rand(0, toMajor);
const tribTimeLabel = advanceTime(state, tribYears * 365);
rewards.push(`⏳ 歲月 +${tribTimeLabel}（閉關渡劫，現年 ${state.age} 歲）`);
state.pendingTribulation = null;
state.breakthroughs += 1;
syncIdentity(state); // 跨大境界稱號升格，情報落後 2 集窗口起算
bumpTasks(state, "breakthrough", 1);
const lifeGain = 40 + toMajor * 60;
const stonesGain = 500 * (1 + toMajor);
state.lifespanLeft += lifeGain;
state.maxHp += 40 + toMajor * 10;
state.hp = state.maxHp;
const ticketGain = 2 + Math.ceil(toMajor / 2);
state.tickets += ticketGain;
state.spiritStones += stonesGain;
rewards.unshift(`🎉 ${successWord}・突破至${finalRealm}（${pending.dangerLabel}）`,
`⏳ 壽元 +${lifeGain} 年`, `💎 靈石 +${stonesGain}`, `🎟 抽卡券 +${ticketGain}`, "❤️ 氣血補滿");
const rewardText = rewards.join("；");
narrative = `閉關${tribTimeLabel}蓄勢後，${narrative}`;
state.lastTribulation = {
kind: pending.kind, method: args.method, targetRealm: finalRealm,
rewardText, narrative, turn: state.turn,
// 立威集已承接突破餘威，不再把渡劫餘威句注入立威集之後的日常集
injected: state.breakthroughArc?.stage === "stand",
// 冪等快照欄位先佔位，獎勵定案後（saveState 前）填入真值
timingScore: -1, perfectCount: 0, methodLabel: "", bolts: 0, boltName: "",
dangerLabel: "", timeLabel: "", age: 0, rewards: [],
powerBefore: 0, powerAfter: 0, powerGain: 0,
};
state.systemNotice = `【系統】${successWord}！${state.name}以「${methodLabel}」通過${pending.kind}，突破至${finalRealm}！`;
const powerAfter = powerOf(state);
const powerGain = Math.max(1, powerAfter - powerBefore);
if (state.lastDelta) {
state.lastDelta = {
...state.lastDelta,
breakthrough: finalRealm, breakthroughKind: "tribulation", tribulationKind: "",
powerGain,
// 立威集結算在渡劫前，歲月行的現年同步到渡劫後，避免頁首年齡對不上
rewards: [...state.lastDelta.rewards.filter((r) => !r.startsWith("⚡"))
.map((r) => r.replace(/（現年 \d+ 歲）/, `（現年 ${state.age} 歲）`)),
`${pending.kind === "築基試煉" ? "🏯" : "⚡"} ${successWord}・${finalRealm}（${methodLabel}）`],
};
}
if (isRebirthMilestoneMajor(toMajor)) state.ascensionChoicePending = true; // 里程碑（真仙/大羅/聖人/天道）重生提醒彈一次，可關閉不強制
if (pending.toRealmIdx === 81) {
// 飛升仙界篇：不是結局，是新舞台開端（真仙→金仙→太乙→大羅→準聖→聖人→天道，無盡延續）
state.lifespanLeft = Math.max(state.lifespanLeft, 10000);
rewards.push("🌈 白日飛升・仙界篇開啟：仙門之後，真仙只是起點");
state.systemNotice = `【系統】白日飛升！${state.name}踏入仙界篇——真仙、金仙、太乙、大羅、準聖、聖人、天道，修仙之路無盡延續！`;
if (state.lastDelta) state.lastDelta = { ...state.lastDelta,
rewards: [...state.lastDelta.rewards, "🌈 白日飛升・仙界篇開啟"] };
}
// 渡劫破境不緊接連戰開打：大事件若排在下一集，順延一集先喘口氣（緩衝標籤驗證會重生）
if (state.eventArc && state.eventArc.startTurn <= state.turn + 1
&& state.eventArc.startTurn > state.turn) {
state.eventArc.startTurn = state.turn + 2;
}
normalizeEventSchedule(state);
const notices = settleTasks(state);
checkAchievements(state);
// 結算冪等快照：獎勵清單定案後寫入，同 turn/method/分數重送回同一份
if (state.lastTribulation) {
state.lastTribulation = {
...state.lastTribulation,
timingScore: args.timingScore, perfectCount: args.perfectCount,
methodLabel, bolts: pending.bolts, boltName: pending.boltName,
dangerLabel: pending.dangerLabel, timeLabel: tribTimeLabel, age: state.age,
rewards: [...rewards], rewardText: rewards.join("；"),
powerBefore, powerAfter, powerGain,
};
}
await saveState(ctx, state);
await appendLog(ctx, state.turn, `【渡劫】${methodLabel}`, narrative, state.systemNotice);
return {
state,
result: {
kind: pending.kind, method: args.method, methodLabel, targetRealm: finalRealm,
bolts: pending.bolts, boltName: pending.boltName, dangerLabel: pending.dangerLabel,
timeLabel: tribTimeLabel, age: state.age,
rewardText, rewards, powerBefore, powerAfter, powerGain,
timingScore: args.timingScore, timingLabel, perfectCount: args.perfectCount,
},
notices,
};
},
}),

drawCards: defineAction({
description: "抽卡：10 抽或全部抽完（一次抽完當前資源可負擔的全部次數，十連價計、餘數單抽價），資源不夠 10 抽時可單抽；用靈石或抽卡券支付，靈石價隨大境界上漲，獎池不產抽卡券（券只由任務與劇情獎勵領取）；獎池品級上限隨大境界解鎖（煉氣封頂寶品、築基仙品低機率、金丹仙品正常、元嬰起神品、化神後神品機率提升），每滿十抽保底寶品、50 抽保底不超過當前上限、溢出轉成長精華。回傳彙總 summary（品級統計、淨消耗、修為池增量）。",
request: z.object({
count: z.union([z.literal(1), z.literal(10), z.literal("all")]),
payWith: z.enum(["stones", "tickets"]),
}),
response: z.object({
state: stateSchema, drawn: z.array(itemSchema), copied: z.boolean(), notices: z.array(z.string()),
summary: z.object({
count: z.number(), cost: z.number(), payWith: z.enum(["stones", "tickets"]),
rarityCounts: z.record(z.string(), z.number()),
netStones: z.number(), netTickets: z.number(), poolGain: z.number(), powerGain: z.number(),
copiedCount: z.number(),
}),
}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
const discount = state.systemType === "抽獎系統" ? 0.8 : 1;
const scale = 1 + majorOf(state.realmIdx);
const singleStone = Math.round(100 * scale * discount);
const tenStone = Math.round(900 * scale * discount);
// 全部抽完：以點擊當下餘額計可負擔次數（十連價優先、餘數單抽），抽卡途中回收的靈石/券不追加次數，保證淨消耗
let count: number;
let cost: number;
if (args.count === "all") {
const balance = args.payWith === "stones" ? state.spiritStones : state.tickets;
const tenPrice = args.payWith === "stones" ? tenStone : 9;
const singlePrice = args.payWith === "stones" ? singleStone : 1;
const tens = Math.floor(balance / tenPrice);
const singles = Math.floor((balance - tens * tenPrice) / singlePrice);
count = tens * 10 + singles;
cost = tens * tenPrice + singles * singlePrice;
if (count < 1) throw new Error(args.payWith === "stones" ? `靈石不足，單抽需要 ${singleStone} 靈石` : "抽卡券不足，單抽需要 1 張");
} else {
count = args.count;
cost = args.payWith === "stones" ? (count === 10 ? tenStone : singleStone) : (count === 10 ? 9 : 1);
const balance = args.payWith === "stones" ? state.spiritStones : state.tickets;
if (balance < cost) throw new Error(args.payWith === "stones" ? `靈石不足，需要 ${cost} 靈石` : `抽卡券不足，需要 ${cost} 張`);
}
const before = { stones: state.spiritStones, tickets: state.tickets, pool: state.cultivationPool, power: powerOf(state) };
if (args.payWith === "stones") state.spiritStones -= cost;
else state.tickets -= cost;
const drawn: Item[] = [];
for (let i = 0; i < count; i++) {
// 每滿十抽的最後一抽保底寶品以上（該十抽前九抽皆低於寶品時），與逐次十連一致
const blockStart = i - (i % 10);
const force = i % 10 === 9 && !drawn.slice(blockStart).some((d) => RARITIES.indexOf(d.rarity as Rarity) >= 2)
? "寶品" as Rarity : undefined;
drawn.push({ ...drawOne(state, force) });
}
const notices: string[] = [];
let copiedCount = 0;
if (state.systemType === "複製系統") {
// 每十抽（不足十抽的尾段亦算一段）各擲一次 25% 複製，與逐次抽一致
const copiedNames: string[] = [];
for (let seg = 0; seg < drawn.length; seg += 10) {
if (Math.random() >= 0.25) continue;
const best = [...drawn.slice(seg, seg + 10)].sort((a, b) => effPower(b) - effPower(a))[0];
if (!best) continue;
const copy = gainItem(state, { name: best.name, type: best.type, rarity: best.rarity, desc: best.desc });
copiedCount += 1;
copiedNames.push(count > 10 ? `「${best.name}」` : `「${best.name}」${copy.autoUsed ? `：${copy.autoEffect}` : "，再得一件"}`);
}
if (copiedNames.length) notices.push(`【複製系統】觸發 ${copiedCount} 次，複製${copiedNames.join("、")}`);
}
const bulk = count > 10;
const autoUsed = drawn.filter((d) => d.autoKind === "use");
if (autoUsed.length) {
notices.push(bulk
? `💊 自動服用 ${autoUsed.length} 件`
: `💊 自動服用 ${autoUsed.length} 件：${autoUsed.map((d) => `${d.name}（${d.autoEffect}）`).join("、")}`);
}
const decomposed = drawn.filter((d) => d.autoKind === "decompose");
if (decomposed.length) {
notices.push(bulk
? `♻️ 凡品自動分解 ${decomposed.length} 件`
: `♻️ 凡品自動分解 ${decomposed.length} 件：${decomposed.map((d) => `${d.name}（${d.autoEffect}）`).join("、")}`);
}
const fused = drawn.filter((x) => x.autoKind === "fuse");
if (bulk) {
if (fused.length) notices.push(`🌱 靈根自動融合 ${fused.length} 件（常駐生效，不進背包）`);
const converted = drawn.filter((x) => x.autoKind === "convert");
if (converted.length) notices.push(`🔁 已擁有轉化成長 ${converted.length} 件`);
const overflow = drawn.filter((x) => x.autoEffect.includes("保底") && x.autoEffect.includes("溢出轉成長精華"));
if (overflow.length) notices.push(`🌟 保底溢出轉成長精華 ${overflow.length} 次`);
} else {
for (const d of fused) notices.push(`🌱 ${d.name}自動融合：${d.autoEffect}（常駐生效，不進背包）`);
for (const d of drawn.filter((x) => x.autoKind === "convert")) notices.push(`🔁 ${d.name}：${d.autoEffect}`);
for (const d of drawn.filter((x) => x.autoEffect.includes("保底") && x.autoEffect.includes("溢出轉成長精華"))) {
notices.push(`🌟 ${d.name}（${d.rarity}）：${d.autoEffect.split("；").find((x) => x.includes("溢出轉成長精華")) ?? d.autoEffect}`);
}
}
// 抽卡任務分段結算：全部抽完的任務獎勵與逐次十連一致，不被一次吞掉
for (let done = 0; done < count; done += 10) {
bumpTasks(state, "draws", Math.min(10, count - done));
notices.push(...settleTasks(state));
}
checkAchievements(state);
await saveState(ctx, state);
const rarityCounts: Record<string, number> = {};
for (const d of drawn) rarityCounts[d.rarity] = (rarityCounts[d.rarity] ?? 0) + 1;
return {
state, drawn, copied: copiedCount > 0, notices,
summary: {
count, cost, payWith: args.payWith, rarityCounts,
netStones: state.spiritStones - before.stones,
netTickets: state.tickets - before.tickets,
poolGain: state.cultivationPool - before.pool,
powerGain: powerOf(state) - before.power,
copiedCount,
},
};
},
}),

useItem: defineAction({
description: "手動服用一顆背包中的丹藥或消耗品，修為入修為池、推進劇情結算時才釋放突破（自動服用開啟時新獲得的會即時入池，這是給舊庫存與關閉自動時用）。",
request: z.object({ itemId: z.string().min(1)}),
response: z.object({ state: stateSchema, message: z.string()}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const item = state.inventory.find((i) => i.id === args.itemId);
if (!item) throw new Error("背包裡沒有這件物品");
if (!isConsumable(item.type)) throw new Error("只有丹藥與消耗品可以直接服用，符籙請在戰前準備使用");
const name = item.name;
const effect = consumeEffect(state, item);
item.count -= 1;
if (item.count <= 0) state.inventory = state.inventory.filter((i) => i.id!== item.id);
const notices = settleTasks(state);
checkAchievements(state);
await saveState(ctx, state);
return { state, message: [`服下${name}：${effect}`, ...notices].join("；") };
},
}),

claimTask: defineAction({
description: "任務完成時已自動結算領獎；此動作保留相容，會結算任何已達成但未領的任務。",
request: z.object({ taskId: z.string().min(1)}),
response: z.object({ state: stateSchema, message: z.string()}),
async handler(ctx) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const notices = settleTasks(state);
if (!notices.length) throw new Error("任務尚未完成（完成時會自動領獎，不用手動領）");
await saveState(ctx, state);
return { state, message: notices.join("；") };
},
}),

buyShopItem: defineAction({
description: "在系統商城用靈石購買一次性道具，商品隨境界刷新，戰前準備使用可兌現效果。",
request: z.object({ shopId: z.string().min(1)}),
response: z.object({ state: stateSchema, shop: z.array(shopItemSchema), message: z.string()}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束");
const item = shopFor(state).find((s) => s.id === args.shopId);
if (!item) throw new Error("這件商品不在本集商城貨架上");
if (state.spiritStones < item.price) throw new Error(`靈石不足，需要 ${item.price} 靈石`);
state.spiritStones -= item.price;
const gained = gainItem(state, { name: item.name, type: item.type, rarity: item.rarity, desc: item.effect});
const notices = settleTasks(state);
await saveState(ctx, state);
const base = gained.autoKind === "convert" || gained.autoKind === "fuse"
? `買下「${item.name}」：${gained.autoEffect}`
: gained.autoUsed
? `買下「${item.name}」並自動服用：${gained.autoEffect}`
: `買下「${item.name}」，戰前準備使用就能兌現：${item.effect}`;
return { state, shop: shopFor(state), message: [base, ...notices].join("；") };
},
}),

repairItem: defineAction({
description: "花靈石修復法寶/功法/靈寵的耐久（含耐久歸零損壞待修、+10 滿級裝備），補滿為止，費用隨品級與境界計算，裝備永不因耐久消失。",
request: z.object({ itemId: z.string().min(1)}),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const item = state.inventory.find((i) => i.id === args.itemId);
if (!item) throw new Error("背包裡沒有這件物品");
if (!isDurable(item.type) || item.maxDurability <= 0) throw new Error("這件物品沒有耐久，不用修復");
const missing = item.maxDurability - item.durability;
if (missing <= 0) throw new Error(`「${item.name}」耐久已滿，不用修復`);
const cost = missing * (REPAIR_COST[item.rarity as Rarity] ?? 30) * (1 + majorOf(state.realmIdx));
if (state.spiritStones < cost) throw new Error(`靈石不足，修復「${item.name}」需要 ${cost} 靈石`);
state.spiritStones -= cost;
item.durability = item.maxDurability;
await saveState(ctx, state);
return { state, message: `🔧 修復「${item.name}」${item.level > 0 ? ` +${item.level}` : ""}耐久補滿（${item.maxDurability}/${item.maxDurability}），靈石 -${cost}，戰力恢復生效` };
},
}),

decomposeItems: defineAction({
description: "分解背包物品換靈石：可指定單件或批量分解凡品與靈品；法寶/功法/靈寵等耐久裝備不可分解，只能修復。",
request: z.object({ itemId: z.string().min(1).nullable().default(null), lowRarityBulk: z.boolean().default(false) }),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const scale = 1 + majorOf(state.realmIdx);
const valueOf = (i: Item) => (i.rarity === "凡品" ? 5 : i.rarity === "靈品" ? 10 : i.rarity === "寶品" ? 30 : 100) * scale;
let stones = 0;
let count = 0;
if (args.lowRarityBulk) {
// 耐久裝備（法寶/功法/靈寵）永不批量分解，+10 滿級不會被誤刪
const targets = state.inventory.filter((i) => (i.rarity === "凡品" || i.rarity === "靈品") && !isDurable(i.type));
if (!targets.length) throw new Error("背包裡沒有凡品或靈品可分解（裝備不參與批量分解）");
for (const t of targets) { stones += valueOf(t) * t.count; count += t.count; }
state.inventory = state.inventory.filter((i) => !((i.rarity === "凡品" || i.rarity === "靈品") && !isDurable(i.type)));
} else if (args.itemId) {
const item = state.inventory.find((i) => i.id === args.itemId);
if (!item) throw new Error("背包裡沒有這件物品");
if (isDurable(item.type)) throw new Error(`「${item.name}」是裝備，不可分解——耐久歸零只是損壞待修，去背包花靈石修復即可`);
stones = valueOf(item);
count = 1;
item.count -= 1;
if (item.count <= 0) state.inventory = state.inventory.filter((i) => i.id !== item.id);
} else {
throw new Error("請指定要分解的物品");
}
state.spiritStones += stones;
await saveState(ctx, state);
return { state, message: `♻️ 分解 ${count} 件物品，靈石 +${stones}` };
},
}),

useAllConsumables: defineAction({
description: "一鍵服用背包中全部丹藥與消耗品，修為入修為池蓄勢、推進劇情結算時依本集層數封頂釋放（煉氣 1-3 層、築基後每集 1 層、機緣集連破 2-3 層），不直接破境。",
request: z.object({}),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const targets = state.inventory.filter((i) => isConsumable(i.type));
if (!targets.length) throw new Error("背包裡沒有丹藥或消耗品");
const effects: string[] = [];
let count = 0;
for (const t of targets) {
for (let n = 0; n < t.count; n++) { effects.push(`${t.name}（${consumeEffect(state, t)}）`); count += 1; }
}
state.inventory = state.inventory.filter((i) => !isConsumable(i.type));
const notices = settleTasks(state);
checkAchievements(state);
await saveState(ctx, state);
return { state, message: [`💊 一鍵服用 ${count} 件：${effects.join("、")}`, ...notices].join("；") };
},
}),

setAutoUse: defineAction({
description: "開關丹藥與消耗品的自動服用（預設開啟；符籙永遠保留手動使用）。",
request: z.object({ enabled: z.boolean() }),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
state.autoUseConsumables = args.enabled;
await saveState(ctx, state);
return { state, message: args.enabled ? "💊 自動服用已開啟：抽到或買到的丹藥消耗品即時服用" : "自動服用已關閉：丹藥會進背包，手動服用" };
},
}),

settleAuction: defineAction({
description: "拍賣會競拍結算：劇情觸發——錨定排程（週期中段或大事件前一集戰前補給，與賭石輪流）推進到該集先進競拍、背後同時生成劇情，競拍結束接劇情（未到集數不可結算，錯過補拍不消失），得標扣靈石得壓軸被動寶物，搶奪半效，放棄得安慰獎；九宮格道具重複獲得轉進化進度+1（一階需2、二階需3，集滿直接進化播演出，滿階轉靈石+抽卡券，絕不零回饋）；結算注入下一集劇情，下一場依錨定排程指派。",
request: z.object({
result: z.enum(["win", "rob", "fold"]),
finalPrice: z.number().int().min(0).max(100000000).default(0),
}),
response: z.object({ state: stateSchema, message: z.string(), itemLabel: z.string(), debut: debutSchema, evolution: evolutionSchema.nullable() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
// 連戰互斥：連戰期間不進拍賣會，順延到決戰後（排程器已錯開，此為舊存檔/直呼守衛）
const auctionArcWin = arcWindow(state);
if (auctionArcWin && state.turn >= auctionArcWin.start && state.turn <= auctionArcWin.finale) {
throw new Error(`⚔️ 連戰中（「${state.eventArc?.title}」至第 ${auctionArcWin.finale} 集決戰）：拍賣會錯過補拍不消失，決戰後推進再進場，專心連戰`);
}
if (!state.protoAuction) throw new Error("拍賣會尚未排程——機緣錨定指派後，推進到該集會自動進場競拍");
const auction = state.protoAuction;
// 依集數開拍：未到排程集數不可提前進場（先推進劇情存錢）；錯過排程不消失，補拍場照常競拍
if (state.turn < auction.eventTurn) {
throw new Error(`拍賣會第 ${auction.eventTurn} 集開拍，還差 ${auction.eventTurn - state.turn} 集——推進到該集會自動進場競拍，先存錢，壓軸「${auction.itemName}」約需 💎 ${auction.threshold}`);
}
const makeup = state.turn > auction.eventTurn;
const beforeStones = state.spiritStones;
const beforePower = powerOf(state);
state.protoStats.auctions += 1;
let message = "";
let itemLabel = "";
let debut: z.infer<typeof debutSchema> = null;
let evolution: EvolutionResult | null = null;
let grantSuffix = "";
const rivalName = state.rival?.name ?? "宿敵";
const auctionDef = AUCTION_EXCLUSIVE.find((i) => i.name === auction.itemName);
if (args.result === "win") {
if (args.finalPrice < Math.round(auction.threshold * 0.4)) throw new Error("成交價低於起拍底價，競拍未成立");
if (args.finalPrice > state.spiritStones) throw new Error(`靈石不足：成交價 💎 ${args.finalPrice}，你只有 💎 ${state.spiritStones}`);
state.spiritStones -= args.finalPrice;
// 重複獲得必有回饋：進度+1/集滿進化/滿階退成交價四成+抽卡券，登場或進化演出照播
const grant = auctionDef ? grantPassiveOrDuplicate(state, auctionDef, 1, Math.round(args.finalPrice * 0.4)) : null;
debut = grant?.debut ?? null;
evolution = grant?.evolution ?? null;
grantSuffix = grant?.messageSuffix ?? "";
itemLabel = debut && debut.kind !== "new"
? `${auction.rarity}被動寶物「${auction.itemName}」（重複獲得）`
: `${auction.rarity}被動寶物「${auction.itemName}」（${auctionDef?.passiveLabel ?? ""}，永久生效）`;
state.protoStats.auctionWins += 1;
state.faceSlaps += 1;
state.reputation += 40;
message = `🔨 落錘！你以 💎 ${args.finalPrice} 拍下${itemLabel}，當眾壓「${rivalName}」一頭，聲望 +40`;
} else if (args.result === "rob") {
// 軟門檻搶奪路線：錢不夠不卡關，被動效果減半到手＋聲望；重複搶下同樣轉進化進度，滿階轉小額靈石+抽卡券
const grant = auctionDef ? grantPassiveOrDuplicate(state, auctionDef, 0.5, 300 * (1 + majorOf(state.realmIdx))) : null;
debut = grant?.debut ?? null;
evolution = grant?.evolution ?? null;
grantSuffix = grant?.messageSuffix ?? "";
itemLabel = debut && debut.kind !== "new"
? `${auction.rarity}被動寶物「${auction.itemName}」（重複獲得）`
: `${auction.rarity}被動寶物「${auction.itemName}」（${auctionDef?.passiveLabel ?? ""}，搶奪半效）`;
state.reputation += 15;
state.faceSlaps += 1;
message = `⚔️ 競拍輸了又如何——你當場動手搶下${itemLabel}，「${rivalName}」氣得跳腳，聲望 +15（軟門檻：不卡主線，被動效果減半）`;
} else {
state.tickets += 1;
const consolation = 150 * (1 + majorOf(state.realmIdx));
state.spiritStones += consolation;
message = `🤷 你放棄競拍，「${rivalName}」拍下「${auction.itemName}」得意洋洋——系統安慰獎：抽卡券 +1、靈石 +${consolation}，存夠錢下次壓回來`;
}
if (grantSuffix) message += `。🧬 ${grantSuffix}`;
if (makeup) message = `🗓 補拍場（原定第 ${auction.eventTurn} 集，錯過不消失）：${message}`;
// 機緣跳階：拍賣得寶（得標/搶奪）靈氣灌體，下一集額外連破 1-2 層（築基後才發）
const auctionLeap = args.result !== "fold"
? grantLeap(state, `${args.result === "win" ? "拍下" : "搶下"}「${auction.itemName}」`)
: null;
if (auctionLeap) message += `。${auctionLeap}`;
markOpportunityPlayed(state, "auction", auction.eventTurn);
state.protoAuction = null; // 下一場拍賣待錨定排程指派（下週期同槽位）
normalizeEventSchedule(state);
const nextAuction = state.protoAuction as GameState["protoAuction"];
message += nextAuction
? `。拍賣會散場，眾人議論紛紛——下一場拍賣第 ${nextAuction.eventTurn} 集，壓軸「${nextAuction.itemName}」約需 💎 ${nextAuction.threshold}，先存錢`
: "。拍賣會散場，眾人議論紛紛——下一場機緣依大事件週期錨定，戰前補給不會缺席";
// 結算注入下一集劇情＋前後對照存檔（機緣頁/劇情頁可見效果）
state.protoEcho = {
kind: "拍賣會",
text: (evolution
? `你在拍賣會拍下重複的「${auction.itemName}」，造化灌體——「${evolution.fromName}」當眾進化為「${evolution.toName}」，壓「${rivalName}」一頭`
: debut?.kind === "duplicate-progress"
? `你在拍賣會拍下重複的「${auction.itemName}」，寶物造化融入「${debut.formName}」，進化進度漲至 ${debut.progress}/${debut.progressNeed}，壓「${rivalName}」一頭`
: args.result === "win"
? `你在拍賣會豪擲千金當眾拍下「${auction.itemName}」，壓「${rivalName}」一頭`
: args.result === "rob"
? `你在拍賣會當場搶下「${auction.itemName}」，「${rivalName}」氣得跳腳放話報復`
: `「${rivalName}」在拍賣會拍下「${auction.itemName}」得意洋洋，你放話下次壓回來`)
+ (auctionLeap ? "，寶物靈氣灌體，修為隱隱鬆動" : ""),
createdTurn: state.turn, injected: false,
};
state.protoLastResult = {
kind: "拍賣會",
title: args.result === "win" ? `得標「${auction.itemName}」` : args.result === "rob" ? `搶下「${auction.itemName}」（半效）` : `放棄「${auction.itemName}」`,
detail: message,
beforeStones, afterStones: state.spiritStones,
beforePower, afterPower: powerOf(state),
passiveLabel: evolution ? `🧬 進化為「${evolution.toName}」・被動值提升`
: debut?.kind === "duplicate-progress" ? `🧬 進化進度 ${debut.progress}/${debut.progressNeed}（集滿進化「${debut.nextFormName}」）`
: debut?.kind === "duplicate-maxed" ? `🏆 滿階轉換：${debut.conversionLabel}`
: debut ? `${debut.passiveLabel}${debut.strength < 1 ? "（半效）" : ""}・永久生效` : "",
turn: state.turn,
};
const notices = settleTasks(state);
checkAchievements(state);
await saveState(ctx, state);
await appendLog(ctx, state.turn, "【拍賣會】競拍", message, `【系統】拍賣會結算完成。`);
return { state, message: [message, ...notices].join("；"), itemLabel, debut, evolution };
},
}),

settleStone: defineAction({
description: "賭石三段切結算：劇情觸發——錨定排程（週期中段或大事件前一集戰前補給，與拍賣輪流）推進到坊市集先進賭石攤、背後同時生成劇情，切完接劇情；選石線索與開窗見色影響機率，停手穩拿出價、全切才出被動寶物；九宮格道具重複切出轉進化進度+1（一階需2、二階需3，集滿直接進化播演出，滿階轉靈石回本兩倍+抽卡券，絕不零回饋）；結算注入下一集劇情，下一場依錨定排程指派。",
request: z.object({
tier: z.number().int().min(0).max(2),
// 選石線索淨分（松花/蟒帶/霧層為正，裂紋/粗糙為負），伺服器夾限防灌水
clueScore: z.number().int().min(-3).max(4).default(0),
// 開窗見色訊號：green 見綠 / fog 見霧 / white 見白 / crack 見裂
windowSignal: z.enum(["green", "fog", "white", "crack"]).default("fog"),
// 停手深度：stop1 開窗停手 / stop2 深切停手 / full 全切到底
depth: z.enum(["stop1", "stop2", "full"]).default("full"),
// 深切訊號：full-green 滿綠 / extend 色帶延伸 / broken 色根斷裂
secondSignal: z.enum(["full-green", "extend", "broken"]).nullable().default(null),
}),
response: z.object({
state: stateSchema, outcome: z.enum(["bust", "stones", "treasure"]),
cost: z.number(), stonesDelta: z.number(), message: z.string(), itemLabel: z.string(), debut: debutSchema, evolution: evolutionSchema.nullable(),
}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
// 連戰互斥：連戰期間不進賭石攤，順延到決戰後
const stoneArcWin = arcWindow(state);
if (stoneArcWin && state.turn >= stoneArcWin.start && state.turn <= stoneArcWin.finale) {
throw new Error(`⚔️ 連戰中（「${state.eventArc?.title}」至第 ${stoneArcWin.finale} 集決戰）：坊市賭石錯過補切不消失，決戰後推進再進攤，專心連戰`);
}
const scale = 1 + majorOf(state.realmIdx);
const cost = ([200, 600, 1500][args.tier] ?? 200) * scale;
if (state.spiritStones < cost) throw new Error(`靈石不足，買這塊原石需要 💎 ${cost}`);
// 坊市集排程守衛：未排程/未到坊市集不可提前切石（錯過不消失，之後推進補切）
if (state.nextStoneTurn === 0) {
throw new Error(`坊市賭石尚未排程——機緣錨定指派後，推進到該集會自動進賭石攤`);
}
if (state.turn < state.nextStoneTurn) {
throw new Error(`坊市集還沒到——推進劇情，路過坊市時會自動進賭石攤`);
}
if (state.lastStoneTurn === state.turn) {
throw new Error(`本集已切過一塊原石——下次坊市第 ${Math.max(state.nextStoneTurn, state.turn + 1)} 集，推進到該集自動進攤`);
}
const beforeStones = state.spiritStones;
const beforePower = powerOf(state);
state.lastStoneTurn = state.turn;
state.spiritStones -= cost;
state.protoStats.stonesPlayed += 1;
let outcome: "bust" | "stones" | "treasure";
let stonesDelta = -cost;
let message = "";
let itemLabel = "";
let debut: z.infer<typeof debutSchema> = null;
let evolution: EvolutionResult | null = null;
const signalLabel = { green: "開窗見綠", fog: "開窗見霧", white: "開窗見白", crack: "開窗見裂" }[args.windowSignal];
if (args.depth === "stop1") {
// 開窗停手：圍觀者當場出價買走，穩拿不賭——見綠賺、見白認賠出場
const mult = { green: 1.45, fog: 1.05, white: 0.5, crack: 0.35 }[args.windowSignal];
const back = Math.round(cost * mult);
state.spiritStones += back;
stonesDelta = back - cost;
outcome = stonesDelta >= 0 ? "stones" : "bust";
if (outcome === "stones") state.protoStats.stoneWins += 1;
message = stonesDelta >= 0
? `🤝 ${signalLabel}，你見好就收，圍觀商人當場出價 💎 ${back} 買走原石，淨賺 💎 ${stonesDelta}——穩穩落袋，不賭那一刀`
: `🤝 ${signalLabel}，你果斷停手止損，商人只出 💎 ${back}，淨虧 💎 ${-stonesDelta}——再切下去只會更慘，止損也是本事`;
} else if (args.depth === "stop2") {
// 深切停手：色帶訊號決定出價，滿綠大賺、斷裂認賠
const second = args.secondSignal ?? "extend";
const mult = { "full-green": 1.7, extend: 1.1, broken: 0.35 }[second];
const back = Math.round(cost * mult);
state.spiritStones += back;
stonesDelta = back - cost;
outcome = stonesDelta >= 0 ? "stones" : "bust";
if (outcome === "stones") state.protoStats.stoneWins += 1;
const secondLabel = { "full-green": "深切滿綠", extend: "色帶延伸", broken: "色根斷裂" }[second];
message = stonesDelta >= 0
? `🤝 ${secondLabel}！你停手讓商人接盤，成交 💎 ${back}，淨賺 💎 ${stonesDelta}——貪心有度，落袋為安`
: `🤝 ${secondLabel}，你停手止損，商人出價 💎 ${back}，淨虧 💎 ${-stonesDelta}——幸好沒全切，碎靈石都撈不回來`;
} else {
// 全切到底：線索＋見色＋深切訊號一起影響切漲機率，被動寶物只有全切才出
const luckBoost = Math.min(0.12, Math.max(0, state.luck) / 800);
const clueBoost = args.clueScore * 0.035;
const signalBoost = { green: 0.12, fog: 0.04, white: -0.06, crack: -0.1 }[args.windowSignal];
const secondBoost = args.secondSignal === "full-green" ? 0.14
: args.secondSignal === "extend" ? 0.05
: args.secondSignal === "broken" ? -0.12 : 0;
const treasureChance = Math.max(0.03, 0.16 + args.tier * 0.05 + luckBoost + clueBoost + signalBoost + secondBoost);
const stonesChance = Math.max(0.1, 0.34 + clueBoost + signalBoost * 0.5);
const roll = Math.random();
if (roll < treasureChance) {
outcome = "treasure";
const rarity = args.tier === 2 && Math.random() < 0.35 ? "仙品" : "寶品";
const owned = new Set(state.protoCollection.map((e) => e.name));
const pool = STONE_EXCLUSIVE.filter((c) => c.rarity === rarity && !owned.has(c.name));
const fallbackPool = STONE_EXCLUSIVE.filter((c) => !owned.has(c.name));
// 未收集優先；賭石四件全收集後切出重複（同品級加權砸向將進化者）轉進化進度，
// 集滿進化、滿階回本兩倍+抽卡券——切漲永遠有登場/進化演出，絕不只剩一句靈石
const def = fallbackPool.length
? pick(pool.length ? pool : fallbackPool)
: pickDuplicateDef(state, STONE_EXCLUSIVE.filter((c) => c.rarity === rarity));
const grant = grantPassiveOrDuplicate(state, def, 1, Math.round(cost * 2));
debut = grant.debut;
evolution = grant.evolution;
stonesDelta = -cost + grant.stonesGranted;
itemLabel = debut.kind !== "new"
? `${def.rarity}被動寶物「${def.name}」（重複獲得）`
: `${def.rarity}被動寶物「${def.name}」（${def.passiveLabel}，永久生效）`;
message = `✨ 全切到底，切漲了！原石裡封著賭石限定${itemLabel}，全場倒吸一口涼氣${grant.messageSuffix ? `。🧬 ${grant.messageSuffix}` : ""}`;
state.protoStats.stoneWins += 1;
} else if (roll < treasureChance + stonesChance) {
outcome = "stones";
const back = Math.round(cost * (1.2 + Math.random() * 0.8));
state.spiritStones += back;
stonesDelta = back - cost;
message = `💎 全切到底，切出靈石礦心！回本 💎 ${back}，淨賺 💎 ${stonesDelta}`;
state.protoStats.stoneWins += 1;
} else {
outcome = "bust";
const back = Math.round(cost * (0.2 + Math.random() * 0.3));
state.spiritStones += back;
stonesDelta = back - cost;
message = `🪨 全切到底，開垮了，石心只有碎靈石 💎 ${back}（淨虧 💎 ${-stonesDelta}）——賭石有風險，下塊見真章`;
}
}
// 機緣跳階：賭石切出寶物或大漲（淨賺達成本七成以上）靈髓灌體，下一集連破跳階
const stoneLeap = outcome === "treasure"
? grantLeap(state, `切出「${debut?.name ?? "賭石限定寶物"}」`)
: stonesDelta >= Math.round(cost * 0.7)
? grantLeap(state, "賭石大漲，靈髓灌體")
: null;
if (stoneLeap) message += `。${stoneLeap}`;
// 結算注入下一集劇情＋前後對照存檔
state.protoEcho = {
kind: "賭石",
text: (evolution
? `你在賭石攤全切到底，切出重複的「${debut?.name ?? "賭石限定寶物"}」，造化灌體——「${evolution.fromName}」當眾進化為「${evolution.toName}」，全場倒吸一口涼氣`
: debut?.kind === "duplicate-progress"
? `你在賭石攤全切到底，切出重複的「${debut.name}」，寶物造化融入「${debut.formName}」，進化進度漲至 ${debut.progress}/${debut.progressNeed}`
: outcome === "treasure"
? `你在賭石攤全切到底，切出「${debut?.name ?? "賭石限定寶物"}」，全場倒吸一口涼氣`
: outcome === "stones"
? `你在賭石攤切石大漲，圍觀商人搶著跟你攀關係`
: `你在賭石攤切石開垮，攤主笑得合不攏嘴，你放話下塊見真章`)
+ (stoneLeap ? "，靈髓灌體，修為隱隱鬆動" : ""),
createdTurn: state.turn, injected: false,
};
state.protoLastResult = {
kind: "賭石",
title: outcome === "treasure" ? `切出「${debut?.name ?? "被動寶物"}」` : outcome === "stones" ? `切漲淨賺 💎 ${stonesDelta}` : `切垮淨虧 💎 ${-stonesDelta}`,
detail: message,
beforeStones, afterStones: state.spiritStones,
beforePower, afterPower: powerOf(state),
passiveLabel: evolution ? `🧬 進化為「${evolution.toName}」・被動值提升`
: debut?.kind === "duplicate-progress" ? `🧬 進化進度 ${debut.progress}/${debut.progressNeed}（集滿進化「${debut.nextFormName}」）`
: debut?.kind === "duplicate-maxed" ? `🏆 滿階轉換：${debut.conversionLabel}`
: debut ? `${debut.passiveLabel}・永久生效` : "",
turn: state.turn,
};
markOpportunityPlayed(state, "stone", state.nextStoneTurn);
state.nextStoneTurn = 0; // 下一場賭石待錨定排程指派（下週期同槽位）
normalizeEventSchedule(state);
message += state.nextStoneTurn > 0
? `。賭石攤收攤，圍觀者還在議論——下次坊市第 ${state.nextStoneTurn} 集`
: "。賭石攤收攤，圍觀者還在議論——下一場機緣依大事件週期錨定，戰前補給不會缺席";
const notices = settleTasks(state);
checkAchievements(state);
await saveState(ctx, state);
return { state, outcome, cost, stonesDelta, message: [message, ...notices].join("；"), itemLabel, debut, evolution };
},
}),

evolveItem: defineAction({
description: "神器/靈寵進化：消耗大事件決戰掉落的進化材料（神獸精血/龍珠/器靈碎片/道韻碎片），把寶品以上法寶/功法/靈寵或專屬被動寶物進化一階（形態名與專屬台詞改變、戰力倍率提升且不破品級階梯、耐久補滿、必覺醒詞綴），下一集劇情點名新形態。expectedStage 防連點重複扣材料。",
request: z.object({
targetKind: z.enum(["item", "passive"]),
itemId: z.string().min(1).max(80).nullable().default(null),
passiveName: z.string().min(1).max(30).nullable().default(null),
expectedStage: z.number().int().min(0).max(2),
}),
response: z.object({
state: stateSchema, message: z.string(),
evolution: evolutionSchema,
}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
const powerBefore = powerOf(state);
let chain: EvoChain | null = null;
let stage = 0;
let fromName = "";
let rarity = "";
let type = "";
let item: Item | null = null;
let entry: GameState["protoCollection"][number] | null = null;
if (args.targetKind === "item") {
if (!args.itemId) throw new Error("請指定要進化的寶物");
item = state.inventory.find((i) => i.id === args.itemId) ?? null;
if (!item) throw new Error("背包裡找不到這件寶物");
if (!evoEligible(item)) throw new Error("只有寶品以上的法寶/功法/靈寵能進化");
chain = evoChainFor(item.baseName || item.name);
stage = evoStageOf(item);
fromName = item.name; rarity = item.rarity; type = item.type;
} else {
if (!args.passiveName) throw new Error("請指定要進化的被動寶物");
entry = state.protoCollection.find((e) => e.name === args.passiveName) ?? null;
if (!entry) throw new Error("尚未收集這件被動寶物，先去拍賣會/賭石取得");
chain = evoChainFor(entry.name);
stage = evoStageOf(entry);
const def = EXCLUSIVE_ALL.find((d) => d.name === entry?.name);
fromName = chain?.forms[stage]?.name ?? entry.name;
rarity = def?.rarity ?? chain?.rarity ?? "寶品";
type = def?.type ?? chain?.type ?? "法寶";
}
if (!chain) throw new Error("這件寶物沒有進化路線");
if (stage !== args.expectedStage) throw new Error(`「${fromName}」進化狀態已更新，請看最新畫面再操作`);
if (stage >= 2) throw new Error(`「${fromName}」已是終極形態，不能再進化`);
const cost = evoCost(chain, stage);
const missing = cost.filter((c) => state.evoMaterials[c.kind] < c.count);
if (missing.length) {
throw new Error(`進化材料不足：「${fromName}」進化需要 ${evoCostLabel(cost)}，還差 ${missing.map((c) => `${EVO_MATERIALS[c.kind].label} x${c.count - state.evoMaterials[c.kind]}`).join("、")}——材料由大事件決戰掉落，推進連戰決戰取得`);
}
const itemPowerBefore = item ? effPower(item) : 0;
// 全部驗證通過才扣材料（連點第二發會被 expectedStage 擋下，不重複扣）
for (const c of cost) state.evoMaterials[c.kind] -= c.count;
const nextStage = stage + 1;
const form = chain.forms[nextStage] as EvoForm;
let awaken: string | null = null;
if (item) {
item.evoStage = nextStage;
item.baseName = chain.baseName;
item.name = form.name;
item.desc = item.desc.includes("雷紋") && !form.desc.includes("雷紋")
? `${form.desc}（經雷劫淬煉，浮現雷紋）` : form.desc;
item.maxDurability += nextStage === 1 ? 2 : 3;
item.durability = item.maxDurability; // 進化即修復回滿，損壞待修也能靠進化重生
awaken = tryAwaken(item);
} else if (entry) {
entry.evoStage = nextStage;
entry.evoProgress = 0; // 材料進化後重複進度歸零，下一階重新累積
}
const bonusLabel = evoBonusLabel(chain, nextStage);
const materialLabel = evoCostLabel(cost);
state.evoHistory = [`第 ${state.turn} 集・「${fromName}」進化為「${form.name}」（${nextStage} 階）`,
...state.evoHistory].slice(0, 12);
state.evoEcho = {
text: `「${fromName}」吞下${materialLabel}，當眾進化為「${form.name}」——${form.line}`,
formName: form.name, createdTurn: state.turn, injected: false,
};
checkAchievements(state);
const powerAfter = powerOf(state);
const message = `🧬 進化成功：「${fromName}」→「${form.name}」（${nextStage} 階${nextStage >= 2 ? "・終極形態" : ""}，消耗 ${materialLabel}）${bonusLabel ? `，${bonusLabel}` : ""}${item ? `，耐久上限提升並補滿（${item.maxDurability}/${item.maxDurability}），戰力 ${itemPowerBefore}→${effPower(item)}` : "，被動值提升"}${awaken ? `；${awaken}` : ""}。${form.line}下一集劇情將點名新形態。`;
await saveState(ctx, state);
await appendLog(ctx, state.turn, `【進化】${fromName}→${form.name}`, message, `【系統】進化成功，「${form.name}」認主！`);
return {
state, message,
evolution: {
baseName: chain.baseName, fromName, toName: form.name,
stage: nextStage, rarity, type, icon: chain.icon,
desc: form.desc, line: form.line, bonusLabel,
materialLabel, powerBefore, powerAfter,
itemPowerBefore, itemPowerAfter: item ? effPower(item) : 0,
},
};
},
}),

rerollAffix: defineAction({
description: "洗鍊神器詞綴：花靈石（寶品 300/仙品 800/神品 2000，隨大境界上漲）把指定一條覺醒詞綴重擲成隨機流派，打造自己的神器流派；玩家自選、舊詞綴消失。",
request: z.object({
itemId: z.string().min(1).max(80),
affixIndex: z.number().int().min(0).max(2),
}),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
const item = state.inventory.find((i) => i.id === args.itemId);
if (!item) throw new Error("背包裡找不到這件寶物");
if (!affixEligible(item)) throw new Error("只有寶品以上的法寶/功法/靈寵能洗鍊詞綴");
const old = item.affixes[args.affixIndex];
if (!old) throw new Error("這件寶物沒有這條詞綴，先讓它覺醒詞綴再洗鍊");
const price = rerollAffixPrice(state, item);
if (state.spiritStones < price) {
throw new Error(`靈石不足：洗鍊「${item.name}」需 💎 ${price}，你有 💎 ${state.spiritStones}，還差 ${price - state.spiritStones}`);
}
state.spiritStones -= price;
if (old.kind === "dur") {
item.maxDurability = Math.max(1, item.maxDurability - old.value);
item.durability = Math.min(item.durability, item.maxDurability);
}
const fresh = rollAffix(item);
item.affixes = item.affixes.map((a, i) => i === args.affixIndex ? fresh : a);
if (fresh.kind === "dur") { item.maxDurability += fresh.value; item.durability += fresh.value; }
await saveState(ctx, state);
return {
state,
message: `🔥 洗鍊完成：「${item.name}」【${old.label}】${affixEffectText(old)} → 【${fresh.label}】${affixEffectText(fresh)}（花費 💎 ${price}，戰力 ${effPower(item)}）`,
};
},
}),

ascensionChoice: defineAction({
description: "成仙後的重生選擇（里程碑彈窗或紀錄頁常駐入口，飛升後隨時可用）：continue 關閉提醒繼續仙界篇（該里程碑不再彈）；rebirth 重生回煉氣一層，兩條路——original 原身重生（同背景同系統同宿敵，宿敵帶模糊前世記憶）或 newlife 新人生（開局頁自選/抽，混池含輪迴專屬背景與系統各 3，origin/systemType 必填且須在混池內）。名字沿用不重取。重生後序章為三幕分段演出（前世落幕→輪迴→新身睜眼，逐段點擊可跳過，注入前世稱號/宿敵名/最強寶物，原身與新人生各一套模板）。共同繼承專屬被動寶物含進化形態、進化材料、前世稱號天賦、靈根階級與成就，抽卡券獎勵真仙 +10 起每多撐一個大境界 +5。永不強制結束。",
request: z.object({
choice: z.enum(["continue", "rebirth"]),
mode: z.enum(["original", "newlife"]).default("original"),
origin: z.string().max(20).nullable().default(null),
systemType: z.string().max(20).nullable().default(null),
skillChoice: z.enum(["retain", "redraw"]).default("retain"), // 本命技：保留（上限+1階）或重抽
}),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束");
if (!state.ascensionChoicePending && majorOf(state.realmIdx) < REBIRTH_MIN_MAJOR) {
throw new Error("尚未飛升成仙，重生繼承在真仙後解鎖（紀錄頁可看預覽）");
}
if (args.choice === "continue") {
state.ascensionChoicePending = false;
state.rebirthRemindMajor = Math.max(state.rebirthRemindMajor, majorOf(state.realmIdx));
await saveState(ctx, state);
return { state, message: `🌈 繼續${majorOf(state.realmIdx) >= 15 ? "天道之上" : "仙界篇"}，爽下去——想重生時紀錄頁隨時有入口，不會錯過` };
}
// 重生兩選項（用戶定案 2026-12-25）：名字沿用不重取（伺服器永遠用存檔名，
// 請求不收名字）；共同繼承被動寶物（含進化形態/半效）/進化材料/稱號/靈根
// 階級/成就，境界/背包/靈石/現有券/任務重置，券獎勵隨撐到的境界遞增。
const mode = args.mode;
let nextOrigin: string;
let nextSystem: string;
if (mode === "newlife") {
if (!args.origin || !(ALL_ORIGINS as readonly string[]).includes(args.origin)) {
throw new Error("新人生請先選出身（原 10 背景＋輪迴專屬 3 背景混池）");
}
if (!args.systemType || !(ALL_SYSTEMS as readonly string[]).includes(args.systemType)) {
throw new Error("新人生請先選系統（原 6 系統＋輪迴專屬 3 系統混池）");
}
nextOrigin = args.origin;
nextSystem = args.systemType;
} else {
// 原身重生：同背景同系統（含上一世選的輪迴專屬，不被洗掉）
nextOrigin = (ALL_ORIGINS as readonly string[]).includes(state.origin) ? state.origin : "村莊少年";
nextSystem = (ALL_SYSTEMS as readonly string[]).includes(state.systemType) ? state.systemType : "抽獎系統";
}
const title = state.identityTitle || realmName(state.realmIdx);
const ticketBonus = rebirthTicketBonus(majorOf(state.realmIdx));
const lifeNo = state.rebirthCount + 2; // 進入第幾世（rebirthCount 為已重生次數）
const fresh = createInitialState({
name: state.name,
origin: nextOrigin,
systemType: nextSystem,
inheritedTalent: `前世・${title}`.slice(0, 40),
});
fresh.protoCollection = state.protoCollection;
fresh.protoStats = state.protoStats;
fresh.evoMaterials = state.evoMaterials;
fresh.evoHistory = state.evoHistory;
fresh.achievements = state.achievements;
for (const ach of [
"輪迴轉世：飛升後重生繼承，重新打臉",
mode === "original" ? "原身重生：同一人生，先知先覺" : "轉世新人生：新出身新系統",
...((NGPLUS_ORIGINS as readonly string[]).includes(nextOrigin) ? [`輪迴專屬出身：${nextOrigin}`] : []),
...((NGPLUS_SYSTEMS as readonly string[]).includes(nextSystem) ? [`輪迴專屬系統：${nextSystem}`] : []),
]) {
if (!fresh.achievements.includes(ach)) fresh.achievements.push(ach);
}
fresh.spiritRoot = { tier: state.spiritRoot.tier, essence: 0 };
fresh.tickets += ticketBonus;
fresh.rebirthCount = state.rebirthCount + 1;
fresh.rebirthMode = mode;
// 本命技輪迴：保留＝前世本命沉睡、進化上限 +1 階、築基自動覺醒；
// 重抽＝清空，築基重新三選一。尚無本命技（未築基）兩者皆空。
if (state.signatureSkill.id && args.skillChoice === "retain") {
fresh.signatureSkill = {
...emptySignatureSkill(),
id: state.signatureSkill.id, dormant: true,
capBonus: state.signatureSkill.capBonus + 1,
history: state.signatureSkill.history,
};
}
if (mode === "original" && state.rival) {
// 同宿敵：身分/口頭禪/標誌動作原封不動，數值重置，帶模糊前世記憶
const old = state.rival;
fresh.rival = {
name: old.name, archetype: old.archetype, relation: old.relation,
catchphrase: old.catchphrase, signature: old.signature,
realmIdx: 2, faceSlaps: 0, aidTier: 0, nextAid: "獨自前來",
mood: "輕蔑", nextReturnTurn: rand(2, 3), lastReturnTurn: 0,
generation: 1, lastInterval: 0, status: "active", boostReason: "",
pastLifeMemory: true,
};
}
// 三幕分段演出：前世落幕→輪迴→新身睜眼，注入前世稱號/宿敵名（新人生用
// 前世宿敵名）/最強寶物；新人生第三幕接新出身背景故事。全文拼接存 prologue。
fresh.prologueTitle = mode === "original"
? `序章・第${lifeNo}世原身重生`
: `序章・第${lifeNo}世轉世新人生・${nextOrigin}`;
fresh.prologueActs = rebirthPrologueActs(mode, {
name: state.name, origin: nextOrigin, systemType: nextSystem,
prevTitle: title,
prevRivalName: state.rival?.name ?? fresh.rival?.name ?? "",
treasureName: strongestInheritedTreasure(state),
lifeNo,
}, fresh.prologue);
fresh.prologue = fresh.prologueActs.map((a) => a.body).join("\n");
const db = ctx.db<typeof schema>();
await db.delete(schema.storyLog);
await db.delete(schema.saves);
await saveState(ctx, fresh);
ctx.invalidateQueries();
const modeText = mode === "original"
? `原身重生：同背景「${nextOrigin}」同系統「${nextSystem}」同宿敵「${fresh.rival?.name ?? ""}」（帶模糊前世記憶），先知先覺`
: `轉世新人生：新背景「${nextOrigin}」${(NGPLUS_ORIGINS as readonly string[]).includes(nextOrigin) ? "（輪迴專屬）" : ""}新系統「${nextSystem}」${(NGPLUS_SYSTEMS as readonly string[]).includes(nextSystem) ? "（輪迴專屬）" : ""}`;
const skillText = fresh.signatureSkill.id
? `本命技「${signatureSkillDef(fresh.signatureSkill.id)?.name ?? ""}」保留沉睡（進化上限 ${signatureMaxStage(fresh)} 階，築基自動覺醒）`
: state.signatureSkill.id ? "本命技重抽（築基重新三選一）" : "本命技築基三選一";
return { state: fresh, message: `♻️ 第 ${lifeNo} 世${modeText}；名字「${state.name}」沿用不改。保留被動寶物 ${fresh.protoCollection.length} 件（含進化形態）、進化材料、稱號「前世・${title}」、${rootName(fresh)}與成就，${skillText}，抽卡券 +${ticketBonus}（撐到${realmMajorName(majorOf(state.realmIdx))}的獎勵）——這一世，從煉氣一層重新打臉` };
},
}),


chooseSignatureSkill: defineAction({
description: "本命技能三選一：築基成功後從系統備好的三招（三系隨機）選定一招，點選即時、下一集覺醒演出；戰前準備獨立按鈕，不進物品欄、不佔道具名額。",
request: z.object({ skillId: z.string().min(1).max(30) }),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束，請重開新局");
const sk = state.signatureSkill;
if (!sk.pendingChoices.length) throw new Error("目前沒有待選的本命技能（築基成功後三選一）");
if (!sk.pendingChoices.includes(args.skillId)) throw new Error("這招不在本次三選一之內，請從面板三張卡選一張");
const def = signatureSkillDef(args.skillId);
if (!def) throw new Error("本命技能不存在");
sk.id = def.id;
sk.stage = 1;
sk.pendingChoices = [];
sk.armed = true; // 下一集覺醒演出
sk.awakening = true;
sk.cooldownReadyTurn = 0;
sk.history = [`第 ${state.turn} 集・🌟 本命技覺醒「${def.name}」一階（${def.school}）`, ...sk.history].slice(0, 12);
checkAchievements(state);
await saveState(ctx, state);
return { state, message: `🌟 本命技選定「${def.name}」${def.icon}（${def.school}・一階戰力 +15%）——下一集覺醒演出；覺醒演出不可取消；之後戰前準備階段（商城後、物品使用上方）點按蓄勢、下一集釋放，再點一次可取消（不扣 CD），CD 3 集，大事件只決戰自動終極、突破只演出集自動一次、宿敵只決戰集自動（自動觸發不可取消）` };
},
}),

armSignatureSkill: defineAction({
description: "本命技能獨立按鈕 toggle（戰前準備階段、商城後物品使用上方）：未蓄勢時點按蓄勢、下一集釋放演出；已蓄勢再點一次取消，不扣 CD、不計使用次數、預生成緩衝技能種子失效、取消後推進不播動畫不結算、取消後可再蓄勢。決戰/突破演出/覺醒自動觸發不可取消（也不需蓄勢），文案講明。suppressChoice 表示玩家已選壓制蓄勢（下一集壓制集、演出順延）。",
request: z.object({ suppressChoice: z.boolean().default(false) }),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status !== "playing") throw new Error("本局已結束，請重開新局");
const sk = state.signatureSkill;
const def = signatureSkillDef(sk.id);
if (sk.pendingChoices.length) throw new Error("🌟 本命技能三選一待選：先選定一招，下一集覺醒演出");
if (!def || sk.stage < 1) throw new Error(sk.dormant
? `前世本命「${def?.name ?? ""}」沉睡中，築基成功自動覺醒`
: "本命技能未覺醒：築基成功後三選一獲取");
if (sk.armed) {
// toggle 取消：覺醒/決戰/演出自動觸發不可取消，其餘清 armed＋種子失效
const block = signatureDisarmBlock(state, args.suppressChoice);
if (block) throw new Error(block);
const { strippedSeeds } = applySignatureDisarm(state);
await saveState(ctx, state);
const btNote = state.breakthroughArc?.stage === "choice"
? "；之後突破演出集 CD 好仍會自動觸發（自動觸發不可取消）" : "";
return { state, message: `🌟 本命技「${def.name}」已取消蓄勢——不扣 CD、不計使用次數${strippedSeeds ? `，預生成緩衝技能種子已失效（${strippedSeeds} 處）` : ""}；下一集不觸發、不播動畫，再點一次可重新蓄勢${btNote}` };
}
const auto = signatureAutoPlan(state, args.suppressChoice);
if (auto) {
const label = auto.reason === "arc-finale" ? "大事件決戰自動終極"
: auto.reason === "rival-finale" ? "宿敵決戰自動終極" : "突破演出集自動觸發";
throw new Error(`🌟 下一集${label}、不可取消——不需蓄勢，推進即自動釋放並進 CD 3 集`);
}
const readyIn = sk.cooldownReadyTurn - (state.turn + 1);
if (readyIn > 0) throw new Error(`🌟 本命技「${def.name}」蓄力中，還差 ${readyIn} 集（CD 3 集）；決戰集會自動終極觸發、突破演出集 CD 好會自動觸發，不用硬逼`);
sk.armed = true;
await saveState(ctx, state);
const plan = predictSignatureTrigger(state, state.turn + 1);
return { state, message: plan?.ultimate && !args.suppressChoice
? `🌟 本命終極技「${def.name}」蓄勢完成——下一集終極演出（變體${plan.variant + 1}・${SIGNATURE_VARIANTS[plan.variant]}），再點一次可取消（不扣 CD）`
: `🌟 本命技「${def.name}」蓄勢完成——下一集觸發演出（變體${(plan?.variant ?? 0) + 1}・${SIGNATURE_VARIANTS[plan?.variant ?? 0]}），CD 3 集，再點一次可取消（不扣 CD、不計次數）` };
},
}),


abandonGame: defineAction({
description: "放棄目前存檔，回到開局畫面。",
request: z.object({}),
response: z.object({ ok: z.boolean()}),
async handler(ctx) {
const db = ctx.db<typeof schema>();
await db.delete(schema.saves);
await db.delete(schema.storyLog);
ctx.invalidateQueries();
return { ok: true};
},
}),
} satisfies ActionsModule;


// 修仙系統模擬器 B版（收斂式單預生成）：存檔、AI 劇情推進、抽卡、任務、背包。
// 與原版玩法一致，唯一架構差異：本集顯示時背景只預生成下一集單一主線（1 倍 token），
// 莽/穩/騷不分叉劇情，只決定獎勵結算與前端模板插入的開頭風格句。
// 數值結算全在伺服器夾限，AI 只負責劇情與提出變化量，避免失控。

import { defineAction, z, type ActionsModule, type Ctx} from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// ---------- 常數 ----------
export const REALMS = ["煉氣", "築基", "金丹", "元嬰", "化神", "煉虛", "合體", "大乘", "渡劫"] as const;
// 每大境界九層，81 層長線：約每 2-3 集突破一層，數百集才飛升
export const LAYERS = 9;
// 境界節奏（用戶定案）：小突破一集 1-3 層看機緣（劇情事件/丹藥/靈根倍率），不降速；
// 每小層門檻 240，每集修為增量 270~720（封頂 720 保證最多連破 3 小層）。
// 跨大境界不直接突破，先觸發雷劫考驗：描述越來越兇險，但一定會突破。
export const CULT_THRESHOLD = 240;
const MAX_CULT_PER_EPISODE = 720;
const MAX_CULT_PER_PILL = 220;
export const LAYER_NAMES = ["一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;
// 舞台與敵人隨大境界階梯膨脹：村→宗門→郡城→州府→上界→仙界→諸天→戰天道→戰虛空
export const STAGE_MAP = ["山村外門", "宗門", "郡城", "州府", "上界", "仙界", "諸天萬界", "天道戰場", "虛空之巔"] as const;
export const ENEMY_TIER = ["同門天驕", "宗門長老", "郡城世家", "州府霸主", "上界聖子", "仙界仙君", "諸天至尊", "天道化身", "法則與虛空本身"] as const;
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
export const RARITIES = ["凡品", "靈品", "寶品", "仙品", "神品"] as const;
export const ITEM_TYPES = ["功法", "法寶", "丹藥", "靈寵", "體質", "符籙", "消耗品"] as const;

type Rarity = (typeof RARITIES)[number];
type ItemType = (typeof ITEM_TYPES)[number];

const RARITY_POWER: Record<Rarity, number> = { 凡品: 5, 靈品: 12, 寶品: 25, 仙品: 55, 神品: 120};
const RARITY_WEIGHT: Record<Rarity, number> = { 凡品: 40, 靈品: 35, 寶品: 17, 仙品: 6, 神品: 2};

// ---------- 道具設計分類 ----------
// 唯一道具：仙品/神品/體質全域唯一，已擁有再獲得轉化為成長（不堆疊 x2）
// 耐久道具：法寶/功法/靈寵祭出扣耐久，歸零損毀（可修復）；重複獲得＝補滿耐久＋等級+1
// 靈根：消耗/融合道具，抽到自動融合升級主角靈根，常駐生效、不進背包
// 消耗品：丹藥自動服用（分經驗餵靈寵）、符籙一次性堆疊、凡品自動分解
const DURABLE_TYPES = ["法寶", "功法", "靈寵"];
const MAX_DURABILITY: Record<Rarity, number> = { 凡品: 0, 靈品: 3, 寶品: 5, 仙品: 10, 神品: 20};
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
const isUnique = (def: { type: string; rarity: string}) =>
def.rarity === "仙品" || def.rarity === "神品" || def.type === "體質";
// 成長屬性：等級每 +1，戰力加成 x1.6 指數成長
const effPower = (i: { power: number; level: number}) => Math.round(i.power * Math.pow(1.6, i.level));
const petExpNeed = (level: number) => 40 * (level + 1);

interface CardDef { name: string; type: ItemType; rarity: Rarity; desc: string}
const CARD_POOL: CardDef[] = [
// 凡品：保底也有用——全是即時入帳的消耗品，不囤背包、不丟人
{ name: "靈石袋", type: "消耗品", rarity: "凡品", desc: "打開就是靈石，自動入帳。"},
{ name: "修為丹", type: "丹藥", rarity: "凡品", desc: "自動服用，修為直接漲一截。"},
{ name: "抽卡券包", type: "消耗品", rarity: "凡品", desc: "拆開得抽卡券，自動入帳。"},
{ name: "聚氣丹", type: "丹藥", rarity: "凡品", desc: "自動服用，修為精進。"},
{ name: "回氣丹", type: "丹藥", rarity: "凡品", desc: "自動服用，回復氣血與修為。"},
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
const itemSchema = z.object({
id: z.string(), name: z.string(), type: z.string(), rarity: z.string(),
desc: z.string(), power: z.number(), count: z.number(),
level: z.number().default(0), // 成長等級 +1+2…（重複獲得/餵丹升等）
durability: z.number().default(0), maxDurability: z.number().default(0), // 法寶/功法/靈寵耐久
exp: z.number().default(0), // 靈寵經驗（自動服丹分食）
autoUsed: z.boolean().default(false), autoEffect: z.string().default(""),
autoKind: z.string().default(""), // use=自動服用 decompose=凡品分解 fuse=靈根融合 convert=已擁有轉化成長
});
const completedTaskSchema = z.object({
id: z.string(), title: z.string(), rewardTickets: z.number(), rewardStones: z.number(), turn: z.number(),
});
const optionSchema = z.object({
label: z.string(), style: z.string(), risk: z.string(), rewardHint: z.string(),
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
});
const pendingTribulationSchema = z.object({
kind: z.string(), fromRealmIdx: z.number(), toRealmIdx: z.number(),
targetRealm: z.string(), overflow: z.number().default(0), triggeredTurn: z.number(),
bolts: z.number().default(3), boltName: z.string().default("青雷"),
boltColor: z.string().default("#3fd8c7"), dangerLabel: z.string().default("三道青雷，雷雲初聚"),
});
// 小丑宿敵：開局依出身生成一位固定對手，第一集羞辱主角被打臉，之後每 3-5 集
// 帶逐級升級的外援回歸再被打臉；她的境界停滯緩漲，與主角差距越拉越大，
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
});
type Rival = z.infer<typeof rivalSchema>;
const lastTribulationSchema = z.object({
kind: z.string(), method: z.string(), targetRealm: z.string(),
rewardText: z.string(), narrative: z.string(), turn: z.number(),
injected: z.boolean().default(false),
});
const stateSchema = z.object({
name: z.string(), origin: z.string(), systemType: z.string(),
inheritedTalent: z.string().nullable(),
realmIdx: z.number(), cultivation: z.number(),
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
nextFortuneTurn: z.number().default(4),
autoUseConsumables: z.boolean().default(true),
spiritRoot: z.object({ tier: z.number(), essence: z.number()}).default({ tier: 0, essence: 0}),
autoDecomposeNotice: z.string().default(""),
completedTasks: z.array(completedTaskSchema).default([]),
ageRemainderMonths: z.number().default(0), // 年齡的零頭月數，跨集累積滿 12 進一歲
episodeRealmCap: z.number().nullable().default(null), // 本集小層突破上限（起始境界+3），集外為 null
pendingTribulation: pendingTribulationSchema.nullable().default(null),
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
// A/B 量測：預生成命中/未命中、本集等待與等待歷史、背景生成耗時歷史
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
openingReady: z.boolean().default(true),
openingGenMs: z.number().default(0),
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

function realmName(idx: number): string {
if (idx >= REALMS.length * LAYERS) return "飛升成仙";
const r = REALMS[Math.floor(idx / LAYERS)]?? "煉氣";
const s = LAYER_NAMES[idx % LAYERS]?? "一";
return `${r}${s}層`;
}
const majorOf = (idx: number) => Math.min(REALMS.length - 1, Math.floor(idx / LAYERS));
const stageOf = (idx: number) => STAGE_MAP[majorOf(idx)]?? "山村外門";
const enemyOf = (idx: number) => ENEMY_TIER[majorOf(idx)]?? "同門天驕";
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

// ---------- 小丑宿敵 ----------
// 網文套路：退婚女配（嫌貧愛富甩退婚書）/冒牌貨假少爺（鳩佔鵲巢）/宗門小師妹
// （團寵跋扈）。固定名字＋口頭禪＋標誌動作讓讀者一眼認出；每次回歸外援升級一級
// （師兄→長老→宗主→老祖），本人境界卻停滯，差距與悔恨同步放大。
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
if (origin === "重生歸來的廢柴少主" || origin === "村莊少年") return "冒牌貨假少爺";
if (origin === "宗門團寵小師弟" || origin === "雜靈根外門弟子" ||
origin === "被逐出師門的煉丹學徒" || origin === "魔修遺孤") return "宗門小師妹";
return "退婚女配";
}
function makeRival(state: GameState, generation: number): Rival {
const major = majorOf(state.realmIdx);
const archetype = generation > 1 && major >= 5 ? "仙界仙子"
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
mood: "輕蔑", nextReturnTurn: state.turn + rand(3, 5), lastReturnTurn: 0,
generation, lastInterval: 0, status: "active",
};
}
const rivalGap = (state: GameState) => state.rival ? state.realmIdx - state.rival.realmIdx : 0;
function rivalMoodFor(rival: Rival, gap: number): string {
if (gap >= 27 || rival.faceSlaps >= 7) return "仰望";
if (rival.faceSlaps >= 5) return "悔恨";
if (rival.faceSlaps >= 3) return "不敢置信";
if (rival.faceSlaps >= 1) return "不甘";
return "輕蔑";
}
// 宿敵本集出場的提示詞注入（固定同一人）：羞辱→外援加碼→被打臉→望背影收束
function rivalInstruction(state: GameState, first: boolean): string {
const r = state.rival;
if (!r) return "";
const moodLine = r.faceSlaps === 0 ? "輕蔑羞辱主角"
: r.faceSlaps <= 2 ? "不甘放狠話"
: r.faceSlaps <= 4 ? "不敢置信聲音發抖"
: "悔恨交加";
return first
? `宿敵登場（勿換人）：${r.archetype}「${r.name}」${r.relation}，${realmName(r.realmIdx)}，口頭禪「${r.catchphrase}」，${r.signature}。她/他${moodLine}，主角覺醒當場打臉，她/他狼狽退場「你給我等著」，望主角背影咬牙。`
: `宿敵回歸（勿換人）：「${r.name}」${realmName(r.realmIdx)}落後主角${Math.max(0, rivalGap(state))}層被打臉${r.faceSlaps}次，口頭禪「${r.catchphrase}」，${r.signature}。帶外援「${r.nextAid}」找回場子，${moodLine}；外援囂張出手被一招鎮壓，她/他再被打臉，結尾一句望著主角背影望塵莫及。寫出她/他心態變化。`;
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
};
// 文本只留主角名空格直接帶入；其他人物用身分稱謂（未婚妻/冒牌貨/小師妹），
// 不寫名字——宿敵的名字留第一章 AI 生成時揭曉，序章結尾停在系統覺醒前一刻。
const RIVAL_TITLE: Record<string, string> = {
"雜靈根外門弟子": "小師妹", "宗門團寵小師弟": "小師妹",
"被逐出師門的煉丹學徒": "小師妹", "魔修遺孤": "那位正派小師妹",
"退婚贅婿": "未婚妻",
"重生歸來的廢柴少主": "那個冒牌貨", "村莊少年": "冒牌貨少爺",
};
function pickPrologue(origin: string, name: string): { title: string; text: string } {
const pool = PROLOGUES[origin] ?? PROLOGUES["村莊少年"] as string[];
const raw = pick(pool);
return {
title: `序章・${origin}`,
text: raw.replaceAll("{name}", name).replaceAll("{rival}", RIVAL_TITLE[origin] ?? "那個人"),
};
}

// 宿敵出場結算：被打臉+1、外援升級、境界停滯緩漲、排下次回歸；跟不上就退場換代
function settleRivalAppearance(state: GameState): string | null {
const r = state.rival;
if (!r) return null;
r.faceSlaps += 1;
r.lastReturnTurn = state.turn;
const def = RIVAL_DEFS[r.archetype];
r.aidTier = Math.min(r.faceSlaps, (def?.aids.length ?? 6) - 1);
r.nextAid = def?.aids[r.aidTier] ?? "更強的外援";
// 境界停滯：每兩次回歸才漲一層，且永遠落後主角至少兩層——差距只會拉大
if (r.faceSlaps % 2 === 0) r.realmIdx += 1;
if (state.realmIdx >= 3) r.realmIdx = Math.min(r.realmIdx, state.realmIdx - 2);
r.realmIdx = Math.max(0, r.realmIdx);
r.mood = rivalMoodFor(r, rivalGap(state));
// 回歸節奏錯開：間隔 3-5 集隨機，但不與上次相同，避免固定週期刷臉
const intervals = [3, 4, 5].filter((n) => n !== r.lastInterval);
const interval = pick(intervals.length ? intervals : [3, 4, 5]);
r.lastInterval = interval;
r.nextReturnTurn = state.turn + interval;
const gap = rivalGap(state);
const gapWord = gap > 0 ? `落後你 ${gap} 層` : gap < 0 ? `暫領先你 ${-gap} 層` : "與你同層";
let note = `🤡 宿敵「${r.name}」（${r.archetype}）第 ${r.faceSlaps} 次被打臉，${realmName(r.realmIdx)}，${gapWord}，心態：${r.mood}；下次約第 ${r.nextReturnTurn} 集帶「${r.nextAid}」回來`;
if (gap >= 27 || r.faceSlaps >= 8) {
// 徹底跟不上：轉為仰望者退場，換新舞台宿敵接棒刷臉
state.pastRivals = [`${r.name}（${r.archetype}・被打臉 ${r.faceSlaps} 次・望塵莫及退場）`, ...state.pastRivals].slice(0, 6);
const next = makeRival(state, r.generation + 1);
state.rival = next;
note += `。她/他徹底跟不上，望著你的背影退場；新舞台宿敵「${next.name}」（${next.archetype}）已盯上你，約第 ${next.nextReturnTurn} 集登場`;
}
return note;
}

// ---------- 時間尺度 ----------
// 每集跨度依事件與境界拉長：打臉數日、閉關/秘境數週至數月、大境界前後數年；
// 境界越高單集越長，化神時年齡數十至百歲級。壽元隨境界大幅延長，不構成壓力。
const MIN_AGE_BY_MAJOR = [16, 19, 24, 32, 45, 60, 80, 110, 160];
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
const base = 100 * Math.pow(50, major);
return Math.floor((base * (1 + layer * 0.4 + state.cultivation / (CULT_THRESHOLD * 2.5)) + totalPower(state) * Math.pow(50, major)) * (1 + state.powerBonusPct / 100));
}

async function loadState(ctx: Ctx): Promise<GameState | null> {
const db = ctx.db<typeof schema>();
const rows = await db.select().from(schema.saves).where(eq(schema.saves.id, 1)).limit(1);
const row = rows[0];
if (!row) return null;
try {
const parsed = stateSchema.safeParse(JSON.parse(row.stateJson));
if (!parsed.success) return null;
const state = parsed.data;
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
const minAge = MIN_AGE_BY_MAJOR[majorOf(state.realmIdx)] ?? 16;
let ageCorrected = 0;
if (state.age < minAge) { ageCorrected = minAge; state.age = minAge; }
const merged = new Map<string, Item>();
for (const it of state.inventory) {
const key = `${it.name}|${it.type}|${it.rarity}`;
const prev = merged.get(key);
if (prev) prev.count += it.count; else merged.set(key, { ...it });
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
}
}
if (leveled) notes.push(`🔁 ${leveled} 種重複寶物已轉為成長等級（不再堆疊），耐久補滿`);
// 凡品非消耗品（符籙除外）自動分解換靈石，背包只留靈品以上
const fanItems = state.inventory.filter((i) => i.rarity === "凡品" && !isConsumable(i.type) && i.type !== "符籙");
if (fanItems.length) {
const scale = 1 + majorOf(state.realmIdx);
const stones = fanItems.reduce((sum, i) => sum + 30 * scale * i.count, 0);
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
// 舊存檔補宿敵：依出身生成，境界已落後主角，幾集內帶外援回歸刷臉
if (!state.rival && state.status === "playing") {
state.rival = makeRival(state, 1);
notes.push(`🤡 宿敵登場：「${state.rival.name}」（${state.rival.archetype}・${state.rival.relation}）${realmName(state.rival.realmIdx)}，約第 ${state.rival.nextReturnTurn} 集帶外援來找回場子`);
}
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
// 修為結算用的靈根倍率取平方根並設上限 x2.2：混沌/鴻蒙一集可連破 2-3 層，但不雪崩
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

type ItemDef = { name: string; type: string; rarity: string; desc: string; convertedFrom?: string };
function displayItem(def: ItemDef, autoKind: string, autoEffect: string): Item {
return {
id: uid(), name: def.name, type: def.type, rarity: def.rarity, desc: def.desc,
power: RARITY_POWER[def.rarity as Rarity] ?? 5, count: 1, level: 0,
durability: 0, maxDurability: 0, exp: 0,
autoUsed: true, autoEffect, autoKind,
};
}

// 成長精華灌注：最強耐久道具等級+1、耐久補滿；無道具則換靈石
function applyGrowthEssence(state: GameState, rarity: string): string {
const target = [...state.inventory].filter((i) => isDurable(i.type))
.sort((a, b) => effPower(b) - effPower(a))[0];
if (!target) {
const stones = ({ 凡品: 100, 靈品: 200, 寶品: 500, 仙品: 1500, 神品: 4000 } as Record<string, number>)[rarity] ?? 200;
const gain = stones * (1 + majorOf(state.realmIdx));
state.spiritStones += gain;
return `靈石 +${gain}`;
}
target.level += 1;
target.durability = target.maxDurability;
return `灌注「${target.name}」等級 +1（現 +${target.level}，戰力 ${effPower(target)}），耐久補滿`;
}

function addItem(state: GameState, def: ItemDef): Item {
const power = RARITY_POWER[def.rarity as Rarity] ?? 5;
const maxDurability = isDurable(def.type) ? (MAX_DURABILITY[def.rarity as Rarity] ?? 3) : 0;
const item: Item = {
id: uid(), name: def.name, type: def.type, rarity: def.rarity, desc: def.desc,
power, count: 1, level: 0, durability: maxDurability, maxDurability, exp: 0,
autoUsed: false, autoEffect: "", autoKind: "",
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
if (toRealmIdx >= REALMS.length * LAYERS) return "九霄天劫";
const toMajor = Math.floor(toRealmIdx / LAYERS);
if (toMajor === 1) return "築基試煉";
if (toMajor >= 6 && Math.random() < 0.3) return "天道注視";
if (toMajor >= 3) return "雷劫心魔雙考";
return "雷劫";
}
const isMajorGate = (nextIdx: number) => nextIdx % LAYERS === 0 || nextIdx >= REALMS.length * LAYERS;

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
[9, "滅世黑雷", "#8b5cf6", "九霄滅世黑雷，天門之前最後一劫"],
];
const [bolts, boltName, boltColor, dangerLabel] = table[Math.min(toMajor, table.length - 1)] ?? table[2] as [number, string, string, string];
return { bolts, boltName, boltColor, dangerLabel };
}
interface SettleResult { breakthrough: string | null; ticketsGain: number; tribulationTriggered: string | null }
// 修為結算：小層直接突破；跨大境界修為滿只觸發雷劫考驗（pendingTribulation），
// 渡劫成功（resolveTribulation）才真正跨境。待渡期間溢出修為存 overflow，渡後入帳不浪費。
function settleCultivation(state: GameState): SettleResult {
let breakthrough: string | null = null;
let ticketsGain = 0;
let tribulationTriggered: string | null = null;
if (state.pendingTribulation) {
const over = Math.max(0, state.cultivation - CULT_THRESHOLD);
state.pendingTribulation.overflow = Math.min(480, state.pendingTribulation.overflow + over);
state.cultivation = Math.min(state.cultivation, CULT_THRESHOLD);
return { breakthrough, ticketsGain, tribulationTriggered };
}
while (state.cultivation >= CULT_THRESHOLD && state.realmIdx < REALMS.length * LAYERS) {
const nextIdx = state.realmIdx + 1;
// 每集最多連破 3 小層（含丹藥機緣）：到頂後溢出修為轉靈石，不浪費也不超速
if (state.episodeRealmCap !== null && nextIdx > state.episodeRealmCap && !isMajorGate(nextIdx)) {
const excess = state.cultivation - (CULT_THRESHOLD - 1);
state.spiritStones += excess * 10 * (1 + majorOf(state.realmIdx));
state.cultivation = CULT_THRESHOLD - 1;
break;
}
if (isMajorGate(nextIdx)) {
const kind = tribulationKindFor(nextIdx);
state.pendingTribulation = {
kind, fromRealmIdx: state.realmIdx, toRealmIdx: nextIdx,
targetRealm: realmName(nextIdx),
overflow: Math.min(480, state.cultivation - CULT_THRESHOLD),
triggeredTurn: state.turn,
...tribulationProfile(nextIdx, kind),
};
state.cultivation = CULT_THRESHOLD;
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
return { breakthrough, ticketsGain, tribulationTriggered };
}

// 修為入帳＋突破結算（服丹/自動服用共用）
function applyCultivationGain(state: GameState, gain: number): SettleResult {
state.cultivation += gain;
const result = settleCultivation(state);
state.tickets += result.ticketsGain;
return result;
}

// 消耗品/丹藥即時結算，不進背包囤積；丹藥修為乘靈根倍率並分經驗餵靈寵
function consumeEffect(state: GameState, def: { name: string; type: string; rarity: string }): string {
const scale = 1 + majorOf(state.realmIdx);
if (def.name.includes("靈石袋")) {
const gain = (def.rarity === "靈品" ? 600 : 250) * scale;
state.spiritStones += gain;
return `靈石 +${gain}`;
}
if (def.name.includes("抽卡券")) {
state.tickets += 1;
return "抽卡券 +1";
}
const cult = Math.min(MAX_CULT_PER_PILL, Math.round((PILL_CULT[def.rarity] ?? 20) * effRootMult(state)));
const power = RARITY_POWER[(def.rarity as Rarity)] ?? 5;
state.hp = clamp(state.hp + power * 2, 0, state.maxHp);
bumpTasks(state, "cultivation", cult);
const { breakthrough, tribulationTriggered } = applyCultivationGain(state, cult);
let petNote = "";
const pet = [...state.inventory].filter((i) => i.type === "靈寵")
.sort((a, b) => effPower(b) - effPower(a))[0];
if (pet) {
const expGain = Math.ceil(cult / 2);
pet.exp += expGain;
let leveled = false;
while (pet.exp >= petExpNeed(pet.level)) { pet.exp -= petExpNeed(pet.level); pet.level += 1; leveled = true; }
petNote = leveled ? `，${pet.name}升至 +${pet.level}（戰力 ${effPower(pet)}）` : `，${pet.name}經驗 +${expGain}`;
}
return (tribulationTriggered && state.pendingTribulation
? `修為 +${cult}，${tribulationTriggered}將至！${tribulationTriggered === "築基試煉" ? "過三關即築基" : "渡劫成功即突破"}至${state.pendingTribulation.targetRealm}`
: breakthrough ? `修為 +${cult}，突破至${breakthrough}！` : `修為 +${cult}，氣血回復`) + petNote;
}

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
const stones = 30 * (1 + majorOf(state.realmIdx));
state.spiritStones += stones;
return displayItem(def, "decompose", `靈石 +${stones}`);
}
if (state.autoUseConsumables && isConsumable(def.type)) {
return displayItem(def, "use", consumeEffect(state, def));
}
const existing = state.inventory.find((i) => i.name === def.name);
if (existing && (isDurable(def.type) || def.type === "體質")) {
existing.level += 1;
if (existing.maxDurability > 0) existing.durability = existing.maxDurability;
return displayItem(def, "convert",
`已擁有，轉化為成長精華：等級 +1（現 +${existing.level}，戰力 ${effPower(existing)}）${existing.maxDurability > 0 ? "，耐久補滿" : ""}`);
}
if (existing) { existing.count += 1; return { ...existing }; }
return addItem(state, def);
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
notices.push(`🎯 任務「${task.title}」完成，自動領取：抽卡券 x${task.rewardTickets}、靈石 ${task.rewardStones}`);
const others = state.tasks.filter((t, j) => j !== i && !t.claimed).map((t) => t.kind);
state.tasks[i] = makeTask(state, others);
}
return notices;
}

function totalPower(state: GameState): number {
return state.inventory.reduce((sum, i) =>
sum + (isDurable(i.type) || i.type === "體質" ? effPower(i) : 0), 0);
}

// ---------- 任務 ----------
const TASK_TEMPLATES: { kind: string; title: string; desc: string; base: number}[] = [
{ kind: "faceSlap", title: "打臉任務", desc: "讓瞧不起你的人當眾下不來台", base: 1},
{ kind: "turns", title: "歷練任務", desc: "推進劇情，闖蕩修仙界", base: 5},
{ kind: "cultivation", title: "修煉任務", desc: "累積獲得修為", base: 500},
{ kind: "draws", title: "抽卡任務", desc: "在系統卡池抽卡", base: 3},
{ kind: "breakthrough", title: "突破任務", desc: "突破境界（小境界亦可）", base: 1},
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
rewardTickets: Math.max(1, Math.round(rand(1, 2) * mult)),
rewardStones: Math.round(rand(150, 400) * scale * mult),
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
if (state.status === "ascended") add("白日飛升：渡劫成仙");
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
function drawSeed(state: GameState, extraExclude: string[] = []): EpisodeSeed {
// 近 5 集用過的各欄位值（+ 緩衝集種子）在抽籤時避開，保證組合不重複
const used = [...state.recentSeeds.slice(-5), ...extraExclude].filter(Boolean)
.map((x) => x.split("|"));
const avoid = (idx: number) => new Set(used.map((u) => u[idx] ?? ""));
const drawFrom = (pool: readonly string[], idx: number): string => {
const banned = avoid(idx);
const fresh = pool.filter((x) => !banned.has(x));
return pick(fresh.length ? fresh : pool);
};
return {
event: drawFrom(SEED_EVENTS, 0),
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
const SYSTEM_PROMPT = `繁中修仙爽文，主角必贏反派吃癟。劇情200-280字小說筆法換行分段（對話獨立段）：場景細節→對手台詞「」嘲諷出招→主角應對→交鋒至少三回合（震驚加碼→再加碼→反殺）→圍觀反應與對手心態變化→「——」鉤子結尾。道具只在交鋒中自然點名一件關鍵道具，禁止清單式羅列新得到的道具、禁止寫「新抽到的某物登場立功」，篇幅給對手來回；體現時間跨度，連破勿寫第幾層，跨大境界勿直接突破。
systemNotice【】20字內。options依結尾鉤子生成下集三個具體選項：label是具體行動（例：當眾打臉奪傳承、夜探秘境搶先機），勿用莽/穩/騷字眼、勿寫泛稱；三者依序偏正面硬剛/悶聲佈局/反套路，殊途同歸回同一主線；每項附thrill爽點與rewardHint獎勵，各異。`;

// 注入量固定上限且刻意極簡（測速：注入越長推演越慢）：
// 只留寫劇情必需的——身分/境界/舞台/對手/宿敵名/鎮包之寶；
// 摘要、靈石、聲望、完整背包都不進 prompt，上一段只截尾 50 字接鉤子。
function stateBrief(state: GameState): string {
const best = [...state.inventory].sort((a, b) => effPower(b) - effPower(a))[0];
const routeText = state.route === "未定" ? "未拜宗門" : `${state.route}${state.sect ? `・${state.sect}` : ""}`;
const gateText = isMajorGate(state.realmIdx + 1) && !state.pendingTribulation
? "，下一層跨大境界先過考驗勿直接突破" : "";
return `${state.name}「${state.origin}」${rootName(state)}綁「${state.systemType}」，${routeText}，${realmName(state.realmIdx)}${gateText}，舞台「${stageFor(state)}」對手「${enemyFor(state)}」，${state.age}歲第${state.turn}集。${state.rival ? `宿敵「${state.rival.name}」勿換人未指示別寫。` : ""}${best ? `鎮包之寶「${best.name}」。` : ""}`;
}

async function aiAdvance(ctx: Ctx, state: GameState, instruction: string,
override?: { brief: string; prevStory: string }): Promise<{ turn: AiTurn; elapsedMs: number; usedFallback: boolean }> {
const t0 = Date.now();
const prompt = `${override?.brief ?? stateBrief(state)}\n上集結尾：${(override?.prevStory ?? state.story ?? "尚未開始").slice(-50)}\n${instruction}`;
try {
const turn = await ctx.inference.complete(prompt,
{ schema: aiTurnSchema, system: SYSTEM_PROMPT, timeout_secs: 35 });
return { turn, elapsedMs: Date.now() - t0, usedFallback: false };
} catch {
// 推演秒失敗（非逾時）多半是瞬時錯誤：快速重試一次，仍失敗才用備用劇情
if (Date.now() - t0 < 3000) {
try {
const turn = await ctx.inference.complete(prompt,
{ schema: aiTurnSchema, system: SYSTEM_PROMPT, timeout_secs: 35 });
return { turn, elapsedMs: Date.now() - t0, usedFallback: false };
} catch { /* fall through */ }
}
return { turn: fallbackTurn(state), elapsedMs: Date.now() - t0, usedFallback: true };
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

function fallbackTurn(state: GameState): AiTurn {
const r = state.rival;
const rivalDue = r && !state.pendingFortune && (state.turn === 0 || state.turn + 1 >= r.nextReturnTurn);
const f = rivalDue && r ? {
story: `${r.name}${r.signature}，帶著「${r.nextAid}」堵上門來，下巴抬得比天高：「${r.catchphrase}」圍觀者竊竊私語，有人已經開始看好戲。\n你抬眼，氣息轟然暴漲，外援臉色驟變，搶先出手卻被你一招鎮壓，跪倒在地動彈不得。\n「不可能……」${r.name}踉蹌後退，聲音發抖，還想放狠話，卻被你的目光逼得把話吞了回去。圍觀者倒吸一口涼氣，議論聲浪一波高過一波。\n——她/他望著你遠去的背影，望塵莫及。`,
notice: `【系統】宿敵「${r.name}」又來送臉，打臉成功！`,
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
// 數值由伺服器擲骰（原 AI delta 本就被夾限重算），模型只寫劇情，推演更快
const d = { cultivation: rand(20, 50), spiritStones: rand(100, 1500), luck: rand(1, 15), reputation: rand(10, 60), hp: rand(0, 30) };
const powerBefore = powerOf(state);
// 本集事件由抽籤種子定案（章節標題直接用種子事件，每集不同）
const seedEvent = seed.split("|")[0] ?? "";
const eventType = eventHint || seedEvent || (rivalAppeared || style === "莽" ? "當眾打臉"
: style === "騷" ? pick(["天降機緣", "秘境探寶", "拍賣撿漏"] as const)
: pick(["坊市奇遇", "天降機緣", "宗門大比"] as const));
const faceSlap = style === "莽" || rivalAppeared || /打臉|立威|清算|大比|擂台|賭鬥/.test(eventType);
// 系統被動＋爽法加成：莽=打臉聲望、穩=撿漏靈石修為、騷=氣運機緣
let bonusCult = 0, bonusStones = 0, bonusLuck = 0, bonusRep = 0, bonusHp = 0;
if (state.systemType === "簽到系統") { bonusStones += 80; bonusLuck += 1;}
if (state.systemType === "躺平系統") { bonusCult += 30; bonusHp += 10;}
if (state.systemType === "打臉系統" && faceSlap) { bonusRep += 20; bonusStones += 200;}
if (style === "莽") bonusRep += 25;
if (style === "穩") { bonusStones += 250; bonusCult += 30;}
if (style === "騷") { bonusLuck += 6; bonusStones += 120; bonusCult += 40;}

const powerBonus = Math.min(0.15, totalPower(state) / 400);
const talentBonus = state.inheritedTalent? 0.2: 0;
const pendingTribBefore = state.pendingTribulation;
const realmStart = state.realmIdx;
state.episodeRealmCap = realmStart + 3;
// 修為節奏（用戶定案）：小突破一集 1-3 層看機緣。門檻 240/層，
// 基礎增量 240~300（保證至少破 1 小層），機緣事件 x1.5、丹藥/準備道具、靈根倍率
// 把增量推向 480~720 連破 2-3 層；封頂 720 保證最多 3 小層，跨大境界在雷劫關停住。
const eventMult = /機緣|秘境|傳承|奇遇|撿漏|認主/.test(eventType) ? 1.5
: /突破|渡劫|頓悟/.test(eventType) ? 1.4
: faceSlap ? 1.15 : 1;
let cultDelta = Math.min(MAX_CULT_PER_EPISODE, Math.round(
(200 + clamp(d.cultivation, 20, 50) * 2 + bonusCult)
* (1 + powerBonus + talentBonus) * eventMult
* Math.min(prep?.cultMult?? 1, 1.6) * effRootMult(state)));
let stonesDelta = (clamp(d.spiritStones, 80, 2000) * (1 + majorOf(state.realmIdx)) + bonusStones) * (prep?.stonesMult?? 1);
const luckDelta = clamp(d.luck, 1, 15) + bonusLuck + (prep?.luckBonus?? 0);
const repDelta = (clamp(d.reputation, 8, 80) + bonusRep) * (prep?.repMult?? 1);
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
const spanDays = Math.max(2, Math.min(3650,
Math.round((plannedDays ?? planSpanDays(state, style)) * eventTimeFactor)));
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
if (genMs > 0) { state.lastGenMs = genMs; state.genHistoryMs = [...state.genHistoryMs, genMs].slice(-12); }

let itemName: string | null = null;
const labelOf = (it: Item) => it.autoKind === "decompose"
? `${it.name}（凡品自動分解：${it.autoEffect}）`
: it.autoKind === "fuse" ? `${it.name}（自動融合：${it.autoEffect}）`
: it.autoKind === "convert" ? `${it.name}（${it.autoEffect}）`
: it.autoUsed ? `${it.name}（自動服用：${it.autoEffect}）` : it.name;
// 掉寶由伺服器擲骰：騷操作/氣運符必掉，其他爽法五成五掉，爽感不靠 AI 自覺
if (style === "騷" || prep?.guaranteeTreasure || Math.random() < 0.55) {
const rarityRoll = Math.random();
const wantRarity = prep?.guaranteeTreasure ? "寶品"
: rarityRoll < 0.05 ? "仙品" : rarityRoll < 0.35 ? "寶品" : "靈品";
const pool = CARD_POOL.filter((c) => c.rarity === wantRarity);
const def = pick(pool.length? pool: CARD_POOL);
itemName = labelOf(gainItem(state, def));
if (state.systemType === "複製系統" && Math.random() < 0.3) {
const copy = gainItem(state, def);
itemName = `${def.name}（複製觸發：${copy.autoUsed ? copy.autoEffect : "再得一件"}）`;
}
}
// 突破結算：小層突破送抽卡券＋全屏動畫；跨大境界修為滿只觸發雷劫，渡劫成功才跨境
const settled = settleCultivation(state);
state.episodeRealmCap = null;
// 丹藥機緣先突破時主結算可能無突破，仍要報出本集最終境界給動畫/橫幅
const breakthrough = settled.breakthrough
?? (state.realmIdx > realmStart ? realmName(state.realmIdx) : null);
let ticketsGain = settled.ticketsGain;
const tribulationTriggered = settled.tribulationTriggered
?? (!pendingTribBefore && state.pendingTribulation ? state.pendingTribulation.kind : null);
// 每集實質回饋保底：沒掉物品就送抽卡券，靈石修為本就必漲
if (!itemName) ticketsGain += 1;
state.tickets += ticketsGain;

const rivalNote = rivalAppeared ? settleRivalAppearance(state) : null;
bumpTasks(state, "turns", 1);
bumpTasks(state, "cultivation", cultDelta);
if (faceSlap) bumpTasks(state, "faceSlap", 1);
bumpTasks(state, "reputation", repDelta);
const taskNotices = settleTasks(state);

state.story = turn.story;
state.systemNotice = tribulationTriggered && state.pendingTribulation
? tribulationTriggered === "築基試煉"
? `【築基試煉將至】${state.pendingTribulation.dangerLabel}——過三關即築基至${state.pendingTribulation.targetRealm}！天道築基獎勵更高，怎麼築都成功。${turn.systemNotice}`
: `【${tribulationTriggered}將至】${state.pendingTribulation.dangerLabel}，天劫鎖定宿主——渡劫成功即突破至${state.pendingTribulation.targetRealm}！描述再兇險也一定突破，選渡劫方式，怎麼渡都贏。${turn.systemNotice}`
: breakthrough
? `【系統】恭喜宿主突破至${breakthrough}！${turn.systemNotice}`
: turn.systemNotice;
// 選項由 AI 依本集鉤子具體生成（名稱/爽點/獎勵各異），風格標籤依序賦予做結算；
// 存檔欄位沿用 risk 存爽點。重複把關在伺服器端，不靠提示詞黑名單。
const OPTION_STYLES = ["莽", "穩", "騷"] as const;
const seedParts = seed.split("|");
const seedObj: EpisodeSeed = {
event: seedParts[0] ?? eventType, scene: seedParts[1] ?? "演武場高台",
opponent: seedParts[2] ?? "對手", thrill: seedParts[3] ?? "一招鎮壓",
};
const uniqueOptions = dedupeOptions(turn.options, state, seedObj);
state.options = uniqueOptions.map((o, i) => ({
label: o.label.replace(/^[莽穩騷][：:]\s*/, ""),
style: OPTION_STYLES[i] ?? "莽",
risk: o.thrill || "爽點拉滿",
rewardHint: o.rewardHint || "好處到手",
}));
state.recentOptionLabels = [...state.recentOptionLabels, ...uniqueOptions.map((o) => o.label)].slice(-15);
if (seed) state.recentSeeds = [...state.recentSeeds, seed].slice(-5);
state.summary = turn.story.replace(/\n/g, " ").slice(-32);
const powerGain = Math.max(1, powerOf(state) - powerBefore);
const rewards = [
...(prep && prep.labels.length? [`附加條件：${prep.labels.join("、")}`]: []),
`修為 +${cultDelta}`,
`靈石 +${stonesDelta}`,
state.route === "魔修" ? `魔威 +${repDelta}` : `聲望 +${repDelta}`,
`氣運 +${luckDelta}`,
`歲月 +${timeLabel}（現年 ${state.age} 歲）`,
...(rivalNote? [rivalNote]: []),
...(itemName? [`獲得 ${itemName}`]: []),
...(ticketsGain > 0? [`抽卡券 +${ticketsGain}`]: []),
...(breakthrough? [`突破 ${breakthrough}`]: []),
...(tribulationTriggered && state.pendingTribulation
? [`${tribulationTriggered === "築基試煉" ? "🏯" : "⚡"} ${tribulationTriggered}將至：${tribulationTriggered === "築基試煉" ? "過三關築基" : "渡劫成功突破"}至${state.pendingTribulation.targetRealm}`]: []),
...taskNotices,
];
state.lastDelta = {
cultivation: cultDelta, spiritStones: stonesDelta, luck: luckDelta,
reputation: repDelta, hp: hpDelta, years, itemName,
eventType: tribulationTriggered ? "渡劫" : eventType, breakthrough, powerGain, rewards,
breakthroughKind: breakthrough ? "minor" : "",
tribulationKind: tribulationTriggered ?? "",
months: Math.round(spanDays / 30), timeLabel,
};

// 結局判定：不因選項暴斃，死亡只在壽元自然耗盡時結算
if (state.realmIdx >= REALMS.length * LAYERS) {
state.status = "ascended";
state.ending = `天雷滾滾，九道紫霄神雷劈落，你衣袂翻飛，硬生生扛下最後一道天劫。霞光萬道，仙門洞開——${state.name}，白日飛升！回首來路，從${state.origin}到今日仙人，這一路的嘲諷、追殺與機緣，都成了登仙的階梯。`;
} else if (state.lifespanLeft <= 0) {
state.status = "dead";
state.ending = `壽元耗盡，你在洞府中含笑坐化，肉身化作點點靈光。【系統】宿主壽終正寢，解綁中。${state.name}止步於${realmName(state.realmIdx)}，享年 ${state.age} 歲。未能飛升，終是遺憾——但這一生，值了。`;
}
// 機緣事件：未拜宗門者每 3-5 集觸發宗門收徒/魔宗招攬，選宗門本身即機緣
if (state.status === "playing" && state.route === "未定" && !state.pendingFortune && state.turn >= state.nextFortuneTurn) {
state.pendingFortune = true;
const orthodox = pick(ORTHODOX_SECTS);
const demon = pick(DEMON_SECTS);
state.systemNotice = `${state.systemNotice}【機緣降臨】${orthodox}長老與${demon}使者同時找上門，散修前輩也留下秘境寶圖——拜入正派、投身魔修血洗仇家、還是散修獨行，由你選！`;
state.options = [
{ label: `投身${demon}，血洗仇家`, style: "莽", risk: "魔道滅仇家", rewardHint: "拜師禮包＋魔威" },
{ label: `拜入${orthodox}（正派）`, style: "穩", risk: "正派靠山", rewardHint: "拜師禮包＋功法" },
{ label: "散修獨行，闖蕩江湖", style: "騷", risk: "自由撿漏", rewardHint: "秘境寶圖＋靈石" },
];
}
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
}
return b;
}

// ---------- 抽卡 ----------
function rollRarity(state: GameState, forceMin?: Rarity): Rarity {
if (state.pity >= 49) return Math.random() < 0.15? "神品": "仙品";
const total = RARITIES.reduce((s, r) => s + RARITY_WEIGHT[r], 0);
let roll = Math.random() * total;
let result: Rarity = "凡品";
for (const r of RARITIES) {
roll -= RARITY_WEIGHT[r];
if (roll <= 0) { result = r; break;}
}
if (forceMin && RARITIES.indexOf(result) < RARITIES.indexOf(forceMin)) result = forceMin;
return result;
}

function drawOne(state: GameState, forceMin?: Rarity): Item {
const rarity = rollRarity(state, forceMin);
const pool = CARD_POOL.filter((c) => c.rarity === rarity);
const picked = pick(pool.length? pool: CARD_POOL);
const ownedUnique = isUnique(picked) && state.inventory.some((i) => i.name === picked.name);
const rootMaxed = isSpiritRoot(picked.name) && state.spiritRoot.tier >= ROOT_TIERS.length - 1;
const def: ItemDef = ownedUnique || rootMaxed
? { name: "成長精華", type: "消耗品", rarity: picked.rarity,
desc: `「${picked.name}」已擁有唯一道具，轉化而來的成長材料。`, convertedFrom: picked.name }
: picked;
state.pity = rarity === "仙品" || rarity === "神品"? 0: state.pity + 1;
state.totalDraws += 1;
return gainItem(state, def);
}

// ---------- 開局（序章先行、第一章背景生成） ----------
// 生成策略檢查結論：開局本來就只有一次模型呼叫（背景/宿敵/數值全程式定），
// 70 秒來自 schema 字數上限太緊→驗證失敗整段重跑（已放寬，見 aiTurnSchema）。
// 再拆兩段：beginGame 只做程式結算＋抽序章文本，立刻回傳（<2 秒顯示）；
// generateOpening 在用戶讀序章時背景生成第一章，讀完點繼續多半已備好。
interface StartArgs { name: string; origin: (typeof ORIGINS)[number]; systemType: (typeof SYSTEMS)[number]; inheritedTalent: string | null }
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
};
const state: GameState = {
name: args.name, origin: args.origin, systemType: args.systemType,
inheritedTalent: args.inheritedTalent,
realmIdx: 0, cultivation: 0, layerVersion: 3,
spiritStones: 500, luck: 10, reputation: 0,
hp: 100, maxHp: 100, age: 16, lifespanLeft: 70,
route: args.origin === "宗門團寵小師弟" ? "正派"
: args.origin === "魔修遺孤" ? "魔修"
: args.origin === "被逐出師門的煉丹學徒" ? "散修" : "未定",
sect: args.origin === "宗門團寵小師弟" ? "青雲宗" : null,
demonMight: args.origin === "魔修遺孤" ? 30 : 0,
pendingFortune: false, nextFortuneTurn: rand(3, 5),
autoUseConsumables: true, autoDecomposeNotice: "", completedTasks: [],
ageRemainderMonths: 0, episodeRealmCap: null,
pendingTribulation: null, lastTribulation: null, powerBonusPct: 0,
rival: null, pastRivals: [], lastGenMs: 0, genHistoryMs: [], pregen: null,
pregen2: null, pregenHits: 0, pregenMisses: 0, lastWaitMs: 0, waitHistoryMs: [], pregenGenHistoryMs: [],
lastPregenHit: null, lastChoiceStyle: "", lastChoiceLabel: "",
lastChoiceThrill: "", lastChoiceReward: "", recentSeeds: [], recentOptionLabels: [],
spiritRoot: { tier: 0, essence: 0},
tickets: args.systemType === "抽獎系統"? 5: 2,
turn: 0, inventory: [], tasks: [],
pity: 0, totalDraws: 0, faceSlaps: 0, breakthroughs: 0,
prologue: "", prologueTitle: "", openingReady: false, openingGenMs: 0,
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
`第一集緊接序章低谷：${openingScene}。「${state.systemType}」覺醒發新手禮包（一句帶過，勿羅列道具）。${rivalInstruction(state, true)}${seedText(seed)}`,
{ brief: stateBrief(state), prevStory: state.prologue });
const notices = applyTurn(state, ai.turn, undefined, undefined, rand(3, 14), true, ai.elapsedMs, "", seedLabel(seed));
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
description: "選擇本集具體選項推進下一集（B版收斂：命中背景單預生成主線，三選項殊途同歸，選擇改獎勵結算與開頭句），可帶戰前準備道具附加條件。",
request: z.object({
index: z.number().int().min(0).max(2),
prepItemIds: z.array(z.string()).max(3).default([]),
prepDrawnNames: z.array(z.string().max(30)).max(3).default([]),
// 點推進後等背景預生成完成的毫秒（前端量測），併入本集等待統計，不假裝零等待
waitedMs: z.number().int().min(0).max(120000).default(0),
}),
response: z.object({ state: stateSchema, elapsedMs: z.number(), usedFallback: z.boolean(), notices: z.array(z.string()), pregenHit: z.boolean() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束，請重開新局");
if (state.pendingTribulation) throw new Error(`${state.pendingTribulation.kind}已至，先選渡劫方式突破至${state.pendingTribulation.targetRealm}，再推進劇情`);
const option = state.options[args.index];
if (!option) throw new Error("選項不存在");
// 戰前準備：丹藥/符籙消耗一張；法寶/功法/靈寵祭出扣 1 耐久，歸零損毀消失
const prepLabels: string[] = [];
const extraNotices: string[] = [];
const usedDurableIds = new Set<string>();
const useDurable = (item: Item) => {
if (usedDurableIds.has(item.id)) return;
usedDurableIds.add(item.id);
item.durability -= 1;
if (item.durability <= 0) {
state.inventory = state.inventory.filter((i) => i.id !== item.id);
extraNotices.push(`💥「${item.name}」耐久耗盡，本集立功後損毀消失（重抽同名可再得）`);
} else if (item.durability === 1) {
extraNotices.push(`⚠️「${item.name}」耐久只剩 1，可在背包花靈石修復`);
}
};
for (const id of args.prepItemIds) {
const item = state.inventory.find((i) => i.id === id);
if (!item) continue;
if (isDurable(item.type) && item.durability <= 0) {
state.inventory = state.inventory.filter((i) => i.id !== item.id);
extraNotices.push(`💥「${item.name}」耐久已耗盡，損毀消失`);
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
prepLabels.push(`${name}${item.level > 0 ? `+${item.level}` : ""}`);
if (isDurable(item.type) && item.durability > 0) useDurable(item);
}
const prep = prepBonusFrom(prepLabels);
let routeInstruction = "";
const fortuneDue = !state.pendingFortune && state.route !== "未定" && state.turn + 1 >= state.nextFortuneTurn;
if (state.pendingFortune) {
// 機緣選宗門：選宗門本身即機緣，拜師禮包即時入帳
state.pendingFortune = false;
state.nextFortuneTurn = state.turn + rand(3, 5);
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
if (rivalDue && state.pendingFortune && state.rival) {
state.rival.nextReturnTurn = state.turn + 2;
rivalDue = false;
}
let plannedDays = planSpanDays(state, option.style);
const timeText = `本集跨度約${formatSpan(plannedDays)}，敘事點明歲月流逝（季節/閉關/故人變化），勿寫成一天發生。`;
// 渡劫結果注入下一集：開頭承接渡劫餘威，注入一次即標記
let tribulationText = "";
if (state.lastTribulation && !state.lastTribulation.injected) {
tribulationText = `開頭承接渡劫餘威（${state.lastTribulation.targetRealm}威壓全場、仇家膽寒），再接選擇。`;
state.lastTribulation.injected = true;
}
const rivalText = rivalDue ? rivalInstruction(state, false) : "";
// 收斂式命中：背景已推演好下一集單一主線，直接結算（等待≈0）；
// 莽/穩/騷不進劇情生成，只改獎勵結算，開頭風格句由前端模板插入。
// 附加道具在預生成時未知，效果一句模板插入鉤子段之前（道具本就一句帶過）。
const chooseT0 = Date.now();
const cached = state.pregen?.turn === state.turn && state.pregen.options.length === 3
&& !(state.pregen.seed && state.recentSeeds.includes(state.pregen.seed))
? state.pregen : undefined;
const pregenHit = Boolean(cached);
let ai: { turn: AiTurn; elapsedMs: number; usedFallback: boolean };
let episodeSeed = "";
// 道具只在交鋒中自然點名一件關鍵道具，其餘效果在結算區顯示，不寫清單句
const keyItem = prepLabels[0] ?? "";
if (cached) {
plannedDays = cached.plannedDays;
episodeSeed = cached.seed;
let story = cached.story;
if (keyItem && !story.includes(keyItem.replace(/\+\d+$/, ""))) {
const sentence = `交鋒至酣處，你祭出「${keyItem}」，靈光一閃，對手攻勢當場一滯，臉色驟變。`;
const paras = story.split("\n");
paras.splice(Math.max(0, paras.length - 1), 0, sentence);
story = paras.join("\n");
}
ai = {
turn: { story, systemNotice: cached.systemNotice, options: cached.options },
elapsedMs: Math.max(1, Date.now() - chooseT0), usedFallback: false,
};
} else {
// 未命中也走收斂主線即時生成（勿寫死應對方式），與命中時同一條劇情邏輯
const seed = drawSeed(state);
episodeSeed = seedLabel(seed);
ai = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${state.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${seedText(seed)}${keyItem ? `交鋒中自然點名一件關鍵道具「${keyItem}」一句帶過，勿羅列其他道具。` : ""}${timeText}${tribulationText}${routeInstruction}${rivalText}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`);
}
state.pregen = null;
const buffer = state.pregen2;
state.pregen2 = null;
const notices = [...extraNotices, ...applyTurn(state, ai.turn, option.style, prep, plannedDays, rivalDue, ai.elapsedMs, fortuneDue ? "天降機緣" : "", episodeSeed)];
// 選項細節在結算兌現：選了什麼、獎勵是什麼，結算區明示
if (state.lastDelta) {
state.lastDelta.rewards = [`抉擇「${option.label}」兌現：${option.rewardHint}`, ...state.lastDelta.rewards];
}
if (fortuneDue) state.nextFortuneTurn = state.turn + rand(3, 5);
// A/B 量測入存檔：命中率與等待歷史供畫面顯示、與原版對照
if (pregenHit) state.pregenHits += 1; else state.pregenMisses += 1;
state.lastPregenHit = pregenHit;
// 本集等待＝等預生成完成＋結算（命中但等了 18 秒就老實記 18 秒）
const totalWaitMs = args.waitedMs + ai.elapsedMs;
state.lastWaitMs = totalWaitMs;
state.waitHistoryMs = [...state.waitHistoryMs, totalWaitMs].slice(-30);
// 管線緩衝晉升：下下集已備好且排程未變（無待渡劫/機緣選宗門/宿敵剛出場）就接棒
if (buffer && buffer.turn === state.turn && !state.pendingTribulation
&& !(buffer.seed && state.recentSeeds.includes(buffer.seed))
&& !state.pendingFortune && !rivalDue && state.status === "playing") {
state.pregen = buffer;
}
state.lastChoiceStyle = option.style;
state.lastChoiceLabel = option.label;
state.lastChoiceThrill = option.risk;
state.lastChoiceReward = option.rewardHint;
await saveState(ctx, state);
await appendLog(ctx, state.turn, option.label, state.story, state.systemNotice);
return { state, elapsedMs: ai.elapsedMs, usedFallback: ai.usedFallback, notices, pregenHit };
},
}),

prefetchNext: defineAction({
description: "背景收斂式單預生成下一集主線並快取（1 倍 token、不分叉），玩家選任一具體選項直接命中、零等待推進。",
request: z.object({}),
response: z.object({ ready: z.boolean(), turn: z.number(), genMs: z.number() }),
async handler(ctx) {
const state = await loadState(ctx);
if (!state || state.status !== "playing" || state.pendingTribulation || state.options.length !== 3) {
return { ready: false, turn: state?.turn ?? 0, genMs: 0 };
}
if (state.pregen?.turn === state.turn) {
// 下一集已備好：趁玩家閱讀再往前備一集當緩衝（機緣選宗門集不備，選邊未定）
if (state.pregen2?.turn === state.turn + 1 || state.pendingFortune) {
return { ready: true, turn: state.turn, genMs: state.pregen.genMs };
}
const next = state.pregen;
const rivalDue2 = Boolean(state.rival && state.turn + 2 >= state.rival.nextReturnTurn);
const fortuneDue2 = state.route !== "未定" && state.turn + 2 >= state.nextFortuneTurn;
const plannedDays2 = planSpanDays(state);
const brief2 = stateBrief({ ...state, turn: state.turn + 1 });
// 緩衝集種子避開近 5 集與下一集種子，連續兩集不撞事件/場景
const seed2 = drawSeed(state, [next.seed]);
const ai2 = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${next.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${seedText(seed2)}本集跨度約${formatSpan(plannedDays2)}，點明歲月流逝勿寫成一天。${fortuneDue2 ? "機緣事件：秘境/傳承/大比獎勵找上門，大賺。" : ""}${rivalDue2 ? rivalInstruction(state, false) : ""}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`,
{ brief: brief2, prevStory: next.story });
const fresh2 = await loadState(ctx);
if (fresh2 && fresh2.status === "playing" && !fresh2.pendingTribulation) {
const bufferEp = {
turn: state.turn + 1, story: ai2.turn.story, systemNotice: ai2.turn.systemNotice,
options: ai2.turn.options, plannedDays: plannedDays2, genMs: ai2.elapsedMs,
seed: seedLabel(seed2),
};
if (fresh2.turn === state.turn) {
fresh2.pregen2 = bufferEp;
fresh2.pregenGenHistoryMs = [...fresh2.pregenGenHistoryMs, ai2.elapsedMs].slice(-30);
await saveState(ctx, fresh2);
} else if (fresh2.turn === state.turn + 1 && !fresh2.pregen && !fresh2.pendingFortune) {
// 緩衝生成期間玩家已推進：直接接棒成下一集預生成，不浪費
fresh2.pregen = bufferEp;
fresh2.pregenGenHistoryMs = [...fresh2.pregenGenHistoryMs, ai2.elapsedMs].slice(-30);
await saveState(ctx, fresh2);
}
}
return { ready: true, turn: state.turn, genMs: next.genMs };
}
const turnAtStart = state.turn;
const fortuneDue = !state.pendingFortune && state.route !== "未定" && state.turn + 1 >= state.nextFortuneTurn;
const rivalDue = Boolean(state.rival && state.turn + 1 >= state.rival.nextReturnTurn) && !state.pendingFortune;
const rivalText = rivalDue ? rivalInstruction(state, false) : "";
const tribulationText = state.lastTribulation && !state.lastTribulation.injected
? `開頭承接渡劫餘威（${state.lastTribulation.targetRealm}威壓全場），再接選擇。` : "";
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
const plannedDays = planSpanDays(state);
const seed = drawSeed(state);
const ai = await aiAdvance(ctx, state,
`下集交鋒：玩家將從三個具體選項擇一（${state.options.map((o) => o.label).join("／")}），三者殊途同歸回同一主線，勿寫死選了哪個，用「你早有準備」帶過，重點寫對手來回與反殺。${seedText(seed)}本集跨度約${formatSpan(plannedDays)}，點明歲月流逝勿寫成一天。${tribulationText}${routeInstruction}${rivalText}兌現爽法：主角大贏、反派吃癟、好處到手，結尾留鉤子。`);
// 生成期間玩家可能抽卡/推進：重讀最新存檔，集數未變才寫快取，絕不覆蓋新進度
const fresh = await loadState(ctx);
if (!fresh || fresh.turn !== turnAtStart || fresh.status !== "playing") {
return { ready: false, turn: fresh?.turn ?? turnAtStart, genMs: ai.elapsedMs };
}
fresh.pregen = {
turn: turnAtStart, story: ai.turn.story, systemNotice: ai.turn.systemNotice,
options: ai.turn.options, plannedDays, genMs: ai.elapsedMs, seed: seedLabel(seed),
};
fresh.pregenGenHistoryMs = [...fresh.pregenGenHistoryMs, ai.elapsedMs].slice(-30);
await saveState(ctx, fresh);
return { ready: true, turn: turnAtStart, genMs: ai.elapsedMs };
},
}),

benchEpisodes: defineAction({
description: "A/B 量測：連推多集，模擬每集閱讀 readMs 毫秒後才點推進，量背景預生成耗時與實際等待（含命中率與中位數）。",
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
const r = await Actions.chooseOption.handler(ctx, { index: i % 3, prepItemIds: [], prepDrawnNames: [], waitedMs });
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
description: "渡劫：跨大境界雷劫考驗，選硬扛/祭法寶/嗑丹三種渡法，全部成功但獎勵不同，成功才真正突破大境界。",
request: z.object({ method: z.enum(["hard", "artifact", "pill"]) }),
response: z.object({
state: stateSchema,
result: z.object({
kind: z.string(), method: z.string(), methodLabel: z.string(), targetRealm: z.string(),
bolts: z.number(), boltName: z.string(), dangerLabel: z.string(),
timeLabel: z.string(), age: z.number(),
rewardText: z.string(), rewards: z.array(z.string()),
powerBefore: z.number(), powerAfter: z.number(), powerGain: z.number(),
}),
notices: z.array(z.string()),
}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束，請重開新局");
const pending = state.pendingTribulation;
if (!pending) throw new Error("目前沒有待渡的雷劫，修為滿格跨大境界時才會觸發");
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
const levelGain = toMajor >= 6 ? 2 : 1; // 高境界雷劫更兇，雷紋強化也更強
target.level += levelGain;
if (!target.desc.includes("雷紋")) target.desc = `${target.desc}（經雷劫淬煉，浮現雷紋）`;
rewards.push(`🔮「${target.name}」擋劫耗耐久 ${before - target.durability}（剩 ${target.durability}/${target.maxDurability}，不損毀）`,
`⬆️「${target.name}」雷紋強化等級 +${levelGain}（現 +${target.level}，戰力 ${effPower(target)}）`, `⚔️ 永久戰力 +${artPct}%`);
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
// 跨大境界共同結算：渡劫成功才真正跨境
state.realmIdx = pending.toRealmIdx;
state.cultivation = Math.min(pending.overflow, CULT_THRESHOLD - 1);
const overflowExcess = Math.max(0, pending.overflow - (CULT_THRESHOLD - 1));
if (overflowExcess > 0) {
const overflowStones = overflowExcess * 10 * (1 + toMajor);
state.spiritStones += overflowStones;
rewards.push(`💎 溢出修為轉化靈石 +${overflowStones}`);
}
// 渡劫前後歲月：閉關蓄勢＋雷劫淬煉，境界越高耗年越久
const tribYears = 1 + toMajor + rand(0, toMajor);
const tribTimeLabel = advanceTime(state, tribYears * 365);
rewards.push(`⏳ 歲月 +${tribTimeLabel}（閉關渡劫，現年 ${state.age} 歲）`);
state.pendingTribulation = null;
state.breakthroughs += 1;
bumpTasks(state, "breakthrough", 1);
const lifeGain = 40 + toMajor * 60;
const stonesGain = 500 * (1 + toMajor);
state.lifespanLeft += lifeGain;
state.maxHp += 40 + toMajor * 10;
state.hp = state.maxHp;
const ticketGain = 2 + Math.ceil(toMajor / 2);
state.tickets += ticketGain;
state.spiritStones += stonesGain;
rewards.unshift(`🎉 ${successWord}・突破至${pending.targetRealm}（${pending.dangerLabel}）`,
`⏳ 壽元 +${lifeGain} 年`, `💎 靈石 +${stonesGain}`, `🎟 抽卡券 +${ticketGain}`, "❤️ 氣血補滿");
const rewardText = rewards.join("；");
narrative = `閉關${tribTimeLabel}蓄勢後，${narrative}`;
state.lastTribulation = {
kind: pending.kind, method: args.method, targetRealm: pending.targetRealm,
rewardText, narrative, turn: state.turn, injected: false,
};
state.systemNotice = `【系統】${successWord}！${state.name}以「${methodLabel}」通過${pending.kind}，突破至${pending.targetRealm}！`;
const powerAfter = powerOf(state);
const powerGain = Math.max(1, powerAfter - powerBefore);
if (state.lastDelta) {
state.lastDelta = {
...state.lastDelta,
breakthrough: pending.targetRealm, breakthroughKind: "tribulation", tribulationKind: "",
powerGain,
rewards: [...state.lastDelta.rewards.filter((r) => !r.startsWith("⚡")),
`${pending.kind === "築基試煉" ? "🏯" : "⚡"} ${successWord}・${pending.targetRealm}（${methodLabel}）`],
};
}
if (state.realmIdx >= REALMS.length * LAYERS) {
state.status = "ascended";
state.ending = `${pending.kind}——${pending.dangerLabel}，${pending.bolts} 道${pending.boltName}劈落，你以「${methodLabel}」硬生生扛下最後一道天劫。霞光萬道，仙門洞開——${state.name}，白日飛升！回首來路，從${state.origin}到今日仙人，這一路的嘲諷、追殺與機緣，都成了登仙的階梯。`;
}
const notices = settleTasks(state);
checkAchievements(state);
await saveState(ctx, state);
await appendLog(ctx, state.turn, `【渡劫】${methodLabel}`, narrative, state.systemNotice);
return {
state,
result: {
kind: pending.kind, method: args.method, methodLabel, targetRealm: pending.targetRealm,
bolts: pending.bolts, boltName: pending.boltName, dangerLabel: pending.dangerLabel,
timeLabel: tribTimeLabel, age: state.age,
rewardText, rewards, powerBefore, powerAfter, powerGain,
},
notices,
};
},
}),

drawCards: defineAction({
description: "抽卡：單抽或十連，用靈石或抽卡券支付，十連保底寶品、50 抽保底仙品以上。",
request: z.object({
count: z.union([z.literal(1), z.literal(10)]),
payWith: z.enum(["stones", "tickets"]),
}),
response: z.object({ state: stateSchema, drawn: z.array(itemSchema), copied: z.boolean(), notices: z.array(z.string())}),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
if (state.status!== "playing") throw new Error("本局已結束");
const discount = state.systemType === "抽獎系統"? 0.8: 1;
const stoneCost = Math.round((args.count === 10? 900: 100) * discount);
const ticketCost = args.count === 10? 9: 1;
if (args.payWith === "stones") {
if (state.spiritStones < stoneCost) throw new Error(`靈石不足，需要 ${stoneCost} 靈石`);
state.spiritStones -= stoneCost;
} else {
if (state.tickets < ticketCost) throw new Error(`抽卡券不足，需要 ${ticketCost} 張`);
state.tickets -= ticketCost;
}
const drawn: Item[] = [];
for (let i = 0; i < args.count; i++) {
// 十連最後一抽保底寶品以上（前九抽皆低於寶品時）
const force = args.count === 10 && i === 9 && !drawn.some((d) => RARITIES.indexOf(d.rarity as Rarity) >= 2)
? "寶品" as Rarity : undefined;
drawn.push({...drawOne(state, force)});
}
let copied = false;
const notices: string[] = [];
if (state.systemType === "複製系統" && Math.random() < 0.25 && drawn.length) {
const best = [...drawn].sort((a, b) => effPower(b) - effPower(a))[0];
if (best) {
const copy = gainItem(state, { name: best.name, type: best.type, rarity: best.rarity, desc: best.desc});
copied = true;
notices.push(`【複製系統】複製「${best.name}」${copy.autoUsed ? `：${copy.autoEffect}` : "，再得一件"}`);
}
}
const autoUsed = drawn.filter((d) => d.autoKind === "use");
if (autoUsed.length) {
notices.push(`💊 自動服用 ${autoUsed.length} 件：${autoUsed.map((d) => `${d.name}（${d.autoEffect}）`).join("、")}`);
}
const decomposed = drawn.filter((d) => d.autoKind === "decompose");
if (decomposed.length) {
notices.push(`♻️ 凡品自動分解 ${decomposed.length} 件：${decomposed.map((d) => `${d.name}（${d.autoEffect}）`).join("、")}`);
}
for (const d of drawn.filter((x) => x.autoKind === "fuse")) {
notices.push(`🌱 ${d.name}自動融合：${d.autoEffect}（常駐生效，不進背包）`);
}
for (const d of drawn.filter((x) => x.autoKind === "convert")) {
notices.push(`🔁 ${d.name}：${d.autoEffect}`);
}
bumpTasks(state, "draws", args.count);
notices.push(...settleTasks(state));
checkAchievements(state);
await saveState(ctx, state);
return { state, drawn, copied, notices};
},
}),

useItem: defineAction({
description: "手動服用一顆背包中的丹藥或消耗品（自動服用開啟時新獲得的會即時入帳，這是給舊庫存與關閉自動時用）。",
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
description: "花靈石修復法寶/功法/靈寵的耐久，補滿為止，費用隨境界與稀有度計算。",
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
return { state, message: `🔧 修復「${item.name}」耐久補滿（${item.maxDurability}/${item.maxDurability}），靈石 -${cost}` };
},
}),

decomposeItems: defineAction({
description: "分解背包物品換靈石：可指定單件（耐久道具整件分解），或批量分解全部凡品與靈品。",
request: z.object({ itemId: z.string().min(1).nullable().default(null), lowRarityBulk: z.boolean().default(false) }),
response: z.object({ state: stateSchema, message: z.string() }),
async handler(ctx, args) {
const state = await loadState(ctx);
if (!state) throw new Error("尚無存檔，請先開局");
const scale = 1 + majorOf(state.realmIdx);
const valueOf = (i: Item) => (i.rarity === "凡品" ? 30 : i.rarity === "靈品" ? 80 : i.rarity === "寶品" ? 200 : 500) * scale;
let stones = 0;
let count = 0;
if (args.lowRarityBulk) {
const targets = state.inventory.filter((i) => i.rarity === "凡品" || i.rarity === "靈品");
if (!targets.length) throw new Error("背包裡沒有凡品或靈品可分解");
for (const t of targets) { stones += valueOf(t) * t.count; count += t.count; }
state.inventory = state.inventory.filter((i) => i.rarity !== "凡品" && i.rarity !== "靈品");
} else if (args.itemId) {
const item = state.inventory.find((i) => i.id === args.itemId);
if (!item) throw new Error("背包裡沒有這件物品");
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
description: "一鍵服用背包中全部丹藥與消耗品，效果即時入帳。",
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
return { state, message: args.enabled ? "💊 自動服用已開啟：抽到或買到的丹藥消耗品即時入帳" : "自動服用已關閉：丹藥會進背包，手動服用" };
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


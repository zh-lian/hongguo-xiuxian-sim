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
};
const SYSTEM_DESC: Record<string, string> = {
  "抽獎系統": "抽卡八折，開局送 5 張抽卡券。歐皇專屬。",
  "任務系統": "任務獎勵 +50%，做任務就能變強。",
  "簽到系統": "每集自動簽到：靈石 +80、氣運 +1。",
  "複製系統": "獲得物品時有機率複製一份，抽卡也有機會。",
  "打臉系統": "打臉成功額外獎勵聲望與靈石，越打越富。",
  "躺平系統": "每集自動修煉 +8 並回復氣血，躺著也能升級。",
};

const RARITY_STYLE: Record<string, { text: string; border: string; bg: string }> = {
  "凡品": { text: "#a8b0bd", border: "rgba(168,176,189,0.45)", bg: "rgba(168,176,189,0.07)" },
  "靈品": { text: "#4ade80", border: "rgba(74,222,128,0.55)", bg: "rgba(74,222,128,0.08)" },
  "寶品": { text: "#60a5fa", border: "rgba(96,165,250,0.6)", bg: "rgba(96,165,250,0.09)" },
  "仙品": { text: "#c084fc", border: "rgba(192,132,252,0.65)", bg: "rgba(192,132,252,0.1)" },
  "神品": { text: "#ffd75e", border: "rgba(255,200,60,0.9)", bg: "rgba(255,190,40,0.13)" },
};
const STYLE_STYLE: Record<string, string> = { "莽": "#e04a3a", "穩": "#3fd8c7", "騷": "#e8b64c" };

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
const MAX_ITEM_LEVEL = 10;
const effPower = (i: Item) =>
  Math.round(i.power * (1 + 2.2 * (1 - Math.pow(0.86, Math.min(Math.max(i.level, 0), MAX_ITEM_LEVEL)))));
const displayName = (i: Item) => `${i.name}${i.level > 0 ? ` +${i.level}${i.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}` : ""}`;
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
  sum + (EXCLUSIVE_CATALOG.find((c) => c.name === e.name)?.powerPct ?? 0) * e.strength, 0);
// 被動總覽（與 server passiveTotals 同步）：機緣頁/狀態面板顯示貢獻，不再玩完無感
function passiveTotalsClient(state: GameState) {
  const totals = { power: 0, cult: 0, stones: 0, rep: 0, pity: 0 };
  for (const e of state.protoCollection) {
    const def = EXCLUSIVE_CATALOG.find((c) => c.name === e.name);
    if (def) totals[def.kind] += def.value * e.strength;
  }
  return totals;
}
const fmtPct = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
type Debut = NonNullable<ApiResponse<typeof api, "settleAuction">["debut"]>;

function powerOf(state: GameState): number {
  const major = majorOf(state.realmIdx);
  const layer = state.realmIdx % LAYERS;
  const equip = state.inventory.reduce((s, i) =>
    s + ((isDurableType(i.type) && !isBroken(i)) || i.type === "體質" ? effPower(i) : 0), 0);
  const pow50 = Math.pow(50, Math.min(major, 60));
  return Math.floor((100 * pow50 * (1 + layer * 0.4 + state.cultivation / (CULT_THRESHOLD * 2.5)) + equip * pow50) * (1 + state.powerBonusPct / 100) * (1 + passivePowerPct(state) / 100));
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
  const [breakthroughAnim, setBreakthroughAnim] = useState<{ realmIdx: number; layers: number } | null>(null);
  const prevRealmRef = useRef<number | null>(null);
  // 收斂式單預生成：劇情一顯示就在背景推演下一集單一主線，推進時直接命中
  const prefetchRef = useRef<{ turn: number; promise: Promise<unknown>; startedAt: number; readyAt: number | null } | null>(null);
  const [waitingPrefetch, setWaitingPrefetch] = useState(false);
  const [prefetchStatus, setPrefetchStatus] = useState<"idle" | "generating" | "ready">("idle");
  const advanceT0Ref = useRef<number | null>(null);
  // 劇情觸發機緣：推進當下開啟的拍賣/賭石彈窗（snapshot 固定競拍當下餘額/排程）
  const [storyEvent, setStoryEvent] = useState<{ kind: StoryEventKind; snapshot: GameState; snap: PrefetchSnap } | null>(null);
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
      prefetchRef.current = null; setPrefetchStatus("idle");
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
      setState(r.state); setPendingChoice(null);
      setLastElapsed(advanceT0Ref.current ? Date.now() - advanceT0Ref.current : r.elapsedMs);
      advanceT0Ref.current = null;
      setPrepIndex(null); setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]); setTab("story"); scrollTop();
      if (r.notices.length) showToast(r.notices.join("；"));
      else if (r.usedFallback) showToast("系統推演逾時，先用備用劇情推進");
    },
    onError: (e) => { setPendingChoice(null); onErr(e); },
  });
  const resolveTrib = useMutation({
    mutationFn: (args: { method: "hard" | "artifact" | "pill"; timingScore: number; perfectCount: number }) =>
      api.resolveTribulation(args),
    onSuccess: (r) => {
      // 渡劫成功有專屬演出，抑制小層突破動畫重複觸發
      prevRealmRef.current = r.state.realmIdx;
      setState(r.state);
      setTribResult(r.result);
      if (tribSnapRef.current) {
        tribSnapRef.current = null;
      }
      if (r.notices.length) showToast(r.notices.join("；"));
    },
    onError: onErr,
  });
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
      prefetchRef.current = null; setPrefetchStatus("idle"); setLastElapsed(null);
      setShowPrologue(false); setOpeningStatus("idle"); openingKeyRef.current = "";
      setPrologueShownMs(null); setOpeningReadyMs(null); beginT0Ref.current = null;
      queryClient.setQueryData<GameData>(["game"], { state: null, log: [], shop: [] });
      setDrawn(null); setTab("story"); setTribResult(null); setBreakthroughAnim(null);
    },
    onError: onErr,
  });

  const ascension = useMutation({
    mutationFn: (choice: "continue" | "rebirth") => api.ascensionChoice({ choice }),
    onSuccess: (r, choice) => {
      showToast(r.message);
      if (choice === "rebirth") {
        prefetchRef.current = null; setPrefetchStatus("idle");
        setState(r.state); setTab("story"); setDrawn(null); setLastElapsed(null);
        setTribResult(null); setBreakthroughAnim(null);
        setShowPrologue(true); setOpeningReadyMs(null);
        openingKeyRef.current = "";
        scrollTop();
        fireOpening(`${r.state.name}-rebirth-${Date.now()}`);
      } else {
        setState(r.state);
      }
    },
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
  const gamePlaying = gameState?.status === "playing" && gameState.options.length === 3;
  useEffect(() => {
    if (gameTurn === null || !gamePlaying) return;
    if (prefetchRef.current?.turn === gameTurn) return;
    setPrefetchStatus("generating");
    const entry: { turn: number; promise: Promise<unknown>; startedAt: number; readyAt: number | null } = {
      turn: gameTurn, startedAt: performance.now(), readyAt: null,
      promise: Promise.resolve(null),
    };
    entry.promise = api.prefetchNext({})
      .then((r) => {
        entry.readyAt = performance.now();
        if (prefetchRef.current?.turn === gameTurn) setPrefetchStatus(r.ready ? "ready" : "idle");
        // 下一集備好後再往前備一集緩衝（不擋推進，推進只等下一集）
        if (r.ready) void api.prefetchNext({}).catch(() => null);
        return r;
      })
      .catch(() => { if (prefetchRef.current?.turn === gameTurn) setPrefetchStatus("idle"); return null; });
    prefetchRef.current = entry;
  }, [gameTurn, gamePlaying]);

  // 渡劫遮等待量測起點：雷劫出現當下，背景同時預生成下一集（渡劫互動遮生成）
  const pendingTribNow = Boolean(game.data?.state?.pendingTribulation);
  useEffect(() => {
    if (pendingTribNow && !tribSnapRef.current) {
      tribSnapRef.current = { startedAt: performance.now(), snap: prefetchSnap() };
    } else if (pendingTribNow && tribSnapRef.current && !tribSnapRef.current.snap) {
      tribSnapRef.current.snap = prefetchSnap();
    }
    if (!pendingTribNow && !tribResult) tribSnapRef.current = null;
    // 渡劫結束後補備緩衝集（待渡期間伺服器只備下一集、不備緩衝）
    if (prevTribRef.current && !pendingTribNow) void api.prefetchNext({}).catch(() => null);
    prevTribRef.current = pendingTribNow;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTribNow, prefetchStatus]);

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
  const realmIdxNow = game.data?.state?.realmIdx ?? null;
  useEffect(() => {
    if (realmIdxNow === null) { prevRealmRef.current = null; return; }
    const prev = prevRealmRef.current;
    prevRealmRef.current = realmIdxNow;
    if (prev !== null && realmIdxNow > prev && !showPrologue) {
      setBreakthroughAnim({ realmIdx: realmIdxNow, layers: realmIdxNow - prev });
    }
  }, [realmIdxNow, showPrologue]);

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
    const run = async () => {
      let waitedMs = 0;
      if (pf && pf.turn === fromTurn) {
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
    const kind = dueStoryEvent(state, deferredEventRef.current);
    const advancePromise = run();
    advancePromiseRef.current = advancePromise;
    if (!kind) {
      void advancePromise.catch(() => null);
      return;
    }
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

  return (
    <div className="min-h-screen">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {busy && !storyEvent && <WaitingOverlay state={state} pendingChoice={pendingChoice} />}
      {state && !showPrologue && !storyEvent && (state.pendingTribulation || tribResult) && (
        <TribulationOverlay
          state={state} result={tribResult}
          resolving={resolveTrib.isPending}
          onResolve={(method, timingScore, perfectCount) => resolveTrib.mutate({ method, timingScore, perfectCount })}
          onClose={() => { setTribResult(null); scrollTop(); }}
        />
      )}
      {state && state.ascensionChoicePending && !showPrologue && !storyEvent && !state.pendingTribulation && !tribResult && (
        <AscensionChoiceOverlay state={state} busy={ascension.isPending}
          onChoice={(c) => ascension.mutate(c)} />
      )}
      {breakthroughAnim && state && !showPrologue && !storyEvent && !state.pendingTribulation && !tribResult && (
        <BreakthroughOverlay
          realmIdx={breakthroughAnim.realmIdx} layers={breakthroughAnim.layers}
          power={powerOf(state)}
          onClose={() => setBreakthroughAnim(null)}
        />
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
            return { message: r.message, itemLabel: r.itemLabel, debut: r.debut };
          })}
          onClose={(settled) => closeStoryEvent("auction", settled)} />
      )}
      {storyEvent?.kind === "stone" && (
        <StoneOverlay state={storyEvent.snapshot} settling={settleStone.isPending}
          snap={storyEvent.snap}
          onSettle={(args) => settleAfterAdvance(async () => {
            const r = await settleStone.mutateAsync(args);
            return { outcome: r.outcome, message: r.message, itemLabel: r.itemLabel, stonesDelta: r.stonesDelta, debut: r.debut };
          })}
          onClose={(settled) => closeStoryEvent("stone", settled)} />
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
            {state.status !== "playing" ? (
              <EndingScreen
                state={state}
                onInherit={(talent) => { setInherited(talent); abandon.mutate(); }}
                onFresh={() => { setInherited(null); abandon.mutate(); }}
              />
            ) : tab === "story" && prepIndex !== null ? (
              <PrepScreen
                state={state} shop={game.data?.shop ?? []}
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
                onBack={() => { setPrepIndex(null); setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]); }}
                onAdvance={(skip) => handleAdvance({
                  index: prepIndex,
                  prepItemIds: skip ? [] : prepItemIds,
                  prepDrawnNames: skip ? [] : prepDrawnNames,
                })}
                advancing={busy}
              />
            ) : tab === "story" ? (
              <StoryTab state={state} choosing={busy} lastElapsed={lastElapsed} prefetchStatus={prefetchStatus}
                onChoose={(i) => { setPrepIndex(i); setPrepItemIds([]); setPrepDrawnNames([]); setPrepDrawLog([]); }} />
            ) : tab === "bag" ? (
              <BagTab state={state} onUse={(id) => useItem.mutate(id)} using={useItem.isPending}
                onDecomposeOne={(id) => decompose.mutate({ itemId: id, lowRarityBulk: false })}
                decomposing={decompose.isPending}
                onUseAll={() => useAll.mutate()} usingAll={useAll.isPending}
                onToggleAutoUse={(v) => setAutoUse.mutate(v)}
                onRepair={(id) => repair.mutate(id)} repairing={repair.isPending} />
            ) : tab === "tasks" ? (
              <TasksTab state={state} />
            ) : (
              <LogTab log={log} state={state} />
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
                    key={key} type="button" aria-label={label} aria-current={tab === key}
                    onClick={() => { setTab(key); scrollTop(); }}
                    className={`flex flex-col items-center gap-0.5 py-2.5 text-xs ${tab === key ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}
                  >
                    <span className="text-lg leading-none" aria-hidden>{icon}</span>
                    {label}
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

// ---------- 小層突破動畫（1.5 秒，可跳過） ----------
// 飛升/登天道選擇：繼續仙界篇無盡爽下去，或重生繼承——永不強制結束
function AscensionChoiceOverlay(props: { state: GameState; busy: boolean; onChoice: (c: "continue" | "rebirth") => void }) {
  const [confirmRebirth, setConfirmRebirth] = useState(false);
  const { state } = props;
  const major = majorOf(state.realmIdx);
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 backdrop-blur-sm" role="dialog" aria-modal="true"
      aria-label="飛升選擇：繼續仙界篇或重生繼承" data-sfx-zone="custom">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-5 py-8 pb-safe-offset-28 [&>*]:shrink-0">
        <p className="text-center text-5xl" aria-hidden>🌈</p>
        <h2 className="font-display mt-3 text-center text-3xl font-black leading-normal text-[#ffd75e]">
          {major >= 15 ? "登臨天道" : "白日飛升"}
        </h2>
        <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
          {state.name}已踏入{realmName(state.realmIdx)}——仙門之後不是終點。
          {major >= 15 ? "天道之上還有重天，" : "真仙、金仙、太乙、大羅、準聖、聖人、天道，"}
          修仙之路無盡延續。接下來，怎麼爽？
        </p>
        <button type="button" disabled={props.busy} onClick={() => props.onChoice("continue")}
          aria-label="繼續仙界篇爽下去"
          className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-50">
          ⚡ 繼續{major >= 15 ? "登天" : "仙界篇"}，爽下去
        </button>
        <p className="mt-1.5 text-center text-xs text-[var(--dim)]">境界、寶物、靈石全保留，劇情無盡推進</p>
        {!confirmRebirth ? (
          <button type="button" disabled={props.busy} onClick={() => setConfirmRebirth(true)}
            aria-label="重生繼承"
            className="mt-5 w-full rounded-xl border border-[rgba(63,216,199,0.6)] py-3.5 text-base font-black leading-normal text-[var(--jade)] disabled:opacity-50">
            ♻️ 重生繼承，重新打臉
          </button>
        ) : (
          <div className="mt-5 rounded-xl border border-[rgba(63,216,199,0.5)] bg-[rgba(63,216,199,0.06)] p-4">
            <p className="text-sm leading-relaxed">
              重生回煉氣一層，保留：專屬被動寶物 {state.protoCollection.length} 件、稱號「前世・{state.identityTitle || realmName(state.realmIdx)}」（修煉 +20%）、靈根與成就，另送抽卡券 10 張。
            </p>
            <button type="button" disabled={props.busy} onClick={() => props.onChoice("rebirth")}
              aria-label="確認重生繼承"
              className="font-display mt-3 w-full rounded-xl bg-[var(--jade)] py-3.5 text-lg font-black leading-normal text-[#04241f] disabled:opacity-50">
              確認重生
            </button>
            <button type="button" disabled={props.busy} onClick={() => setConfirmRebirth(false)}
              aria-label="取消重生"
              className="mt-2 w-full rounded-xl border border-[var(--border)] py-2.5 text-sm text-[var(--dim)]">
              先不重生
            </button>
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

function TribulationOverlay(props: {
  state: GameState; result: TribResult | null; resolving: boolean;
  onResolve: (method: TribMethod, timingScore: number, perfectCount: number) => void; onClose: () => void;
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
  const [boltState, setBoltState] = useState<"charge" | "struck">("charge");
  const [grades, setGrades] = useState<{ label: string; score: number }[]>([]);
  const [lastGrade, setLastGrade] = useState<{ label: string; score: number } | null>(null);
  const [fast, setFast] = useState(false);
  const timersRef = useRef<number[]>([]);
  const chargeStartRef = useRef(0);
  const resolvedRef = useRef(false);
  const gradesRef = useRef<{ label: string; score: number }[]>([]);
  const fastRef = useRef(false);

  const later = (fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, fastRef.current ? Math.min(ms, 160) : ms));
  };
  useEffect(() => () => timersRef.current.forEach((t) => window.clearTimeout(t)), []);

  // 雷雲匯聚兩拍就進選法，不再劈完才選
  useEffect(() => {
    if (result) return;
    sfx.heartbeat();
    const t = window.setTimeout(() => setPhase((p) => (p === "gather" ? "choose" : p)), 2600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chargeMs = bolts <= 3 ? 2600 : bolts <= 6 ? 2200 : 1900;

  const finishAll = (all: { label: string; score: number }[], m: TribMethod) => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    const score = Math.round(all.reduce((s, g) => s + g.score, 0) / Math.max(1, all.length));
    const perfect = all.filter((g) => g.score >= 100).length;
    props.onResolve(m, score, perfect);
  };

  const startBolt = (idx: number, m: TribMethod) => {
    setBoltIdx(idx);
    setBoltState("charge");
    setLastGrade(null);
    chargeStartRef.current = performance.now();
    sfx.charge((fastRef.current ? 300 : chargeMs) / 1000);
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
    if (!method || boltState !== "charge" || gradesRef.current.length > boltIdx) return;
    const elapsed = performance.now() - chargeStartRef.current;
    const diff = Math.abs(elapsed - (fastRef.current ? 300 : chargeMs));
    const grade = diff <= 200 ? { label: "完美抵擋！", score: 100 }
      : diff <= 500 ? { label: "穩健抵擋", score: 70 }
      : elapsed < chargeMs ? { label: "出手太早", score: 40 }
      : { label: "出手稍晚", score: 40 };
    strike(boltIdx, method, grade);
  };

  const chooseMethod = (m: TribMethod) => {
    sfx.click();
    setMethod(m);
    setPhase("strikes");
    gradesRef.current = [];
    setGrades([]);
    later(() => startBolt(0, m), 900);
  };

  const skipStrikes = () => {
    if (!method) return;
    timersRef.current.forEach((t) => window.clearTimeout(t));
    const rest = Array.from({ length: bolts - gradesRef.current.length },
      () => ({ label: "穩健抵擋", score: 70 }));
    const all = [...gradesRef.current, ...rest];
    gradesRef.current = all;
    setGrades(all);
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
    <div data-sfx-zone="custom" className="fixed inset-0 z-[60] overflow-y-auto bg-[rgba(2,3,8,0.94)] backdrop-blur-sm"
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
              {dangerLabel}
              <br />描述再兇險也一定突破，成功即踏入
              <span className="font-black text-[#ffd75e]">{pending.targetRealm}</span>
              <br />先選渡法，再逐道抓準時機抵擋——抵擋越準，獎勵檔位越高。
              <br /><span className="text-[var(--jade)]">☯ 下一集劇情背景預生成中，渡劫結束直接接上</span>
            </p>
            <button type="button" aria-label="跳過雷雲匯聚，直接選渡法"
              onClick={() => setPhase("choose")}
              className="mt-10 rounded-full border px-5 py-2 text-sm" style={{ borderColor: cfg.color, color: cfg.color }}>
              跳過匯聚，選渡法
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

            {/* 時機光圈：外圈收攏與內圈重合的瞬間點抵擋 */}
            <div className="relative mt-6 flex h-44 w-44 items-center justify-center" aria-hidden>
              <div className="absolute h-24 w-24 rounded-full border-2 border-dashed" style={{ borderColor: cfg.color }} />
              {boltState === "charge" && (
                <div key={`ring-${boltIdx}-${fast ? "f" : "n"}`} className="timing-ring absolute h-24 w-24 rounded-full border-4"
                  style={{
                    borderColor: cfg.color,
                    boxShadow: `0 0 24px ${cfg.color}`,
                    animationDuration: `${fast ? 300 : chargeMs}ms`,
                  }} />
              )}
              <span className="text-6xl">{boltState === "struck" ? (lastGrade && lastGrade.score >= 70 ? "🛡️" : cfg.icon) : cfg.icon}</span>
            </div>
            <p className="min-h-7 text-center text-lg font-black" style={{ color: cfg.color }} role="status">
              {boltState === "charge"
                ? (isGate ? "關卡威壓匯聚中…光圈重合瞬間點抵擋！" : `${boltName}蓄勢中…光圈重合瞬間點抵擋！`)
                : lastGrade ? `${lastGrade.label}（${lastGrade.score} 分）` : ""}
            </p>
            <button type="button" onClick={tapResist}
              disabled={boltState !== "charge" || props.resolving}
              aria-label={isGate ? "抵擋這一關" : "抵擋這一道天雷"}
              className="font-display mt-3 w-full rounded-2xl py-5 text-2xl font-black leading-normal tracking-[0.3em] text-black disabled:opacity-40"
              style={{ backgroundColor: cfg.color, boxShadow: `0 0 32px ${cfg.color}88` }}>
              🛡️ 抵 擋
            </button>
            <div className="mt-3 flex w-full items-center justify-between gap-2">
              <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速演出"}
                aria-pressed={fast}
                onClick={() => { fastRef.current = !fast; setFast(!fast); }}
                className="rounded-full border border-[var(--border)] px-4 py-2 text-xs text-[var(--dim)]">
                {fast ? "⏩ 加速中（點恢復）" : "⏩ 加速演出"}
              </button>
              <button type="button" aria-label="跳過抵擋演出，直接結算"
                onClick={skipStrikes} disabled={props.resolving}
                className="rounded-full border px-4 py-2 text-xs disabled:opacity-40"
                style={{ borderColor: cfg.color, color: cfg.color }}>
                跳過演出（剩餘算穩健）
              </button>
            </div>
            {props.resolving && <p className="mt-4 text-sm text-[var(--dim)]">⚡ 天雷結算中…</p>}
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
  "【系統】築基不扛雷（築基丹/三關試煉，天道築基獎勵更高）；金丹起雷劫，元嬰起雷劫＋心魔雙考，怎麼渡都贏。",
  "【系統】任務完成自動結算領獎，不用手動領；打臉任務獎勵最肥。",
  "【系統】騷操作必掉機緣，腦洞也是戰力。",
  "【系統】法寶功法靈寵有耐久與等級：重複抽到不堆疊，直接升等補耐久；耐久歸零只是損壞待修、永不消失（+10 滿級也一樣），背包花靈石修回滿、費用隨品級。靈根抽到自動融合。",
  "【系統】戰力看品級：基礎戰力每高一品 x4，成長遞減封頂 +10——寶品滿級 217，仙品 +0 就 320，神品 +0 高達 1280，低品級疊再多也壓不過高品級。",
  "【系統】時間會流逝：打臉數日、閉關秘境數月、渡劫數年，境界越高單集跨度越長，不會化神還十六歲。",
  "【系統】聲望高了，宗門團寵與拍賣撿漏都會找上門。",
  "【系統】戰力隨境界指數膨脹：煉氣百級，渡劫京級，後期戰天戰地戰空氣。",
  "【系統】煉氣期一集可連破 1-3 層；築基後一階一階穩步升，每集只升一層——拍賣奪寶、賭石大漲、渡劫抵擋九十分以上、因果造化、宿敵大打臉頓悟等機緣降臨時，才能連破跳階。跨大境界過考驗，雷越劈越兇（青雷→紫雷→金雷→滅世黑雷），但一定突破。",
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
  const stage = sec < 3 ? "推演因果" : sec < 7 ? "結算機緣" : sec < 12 ? "生成選項" : "天機較慢，系統加急中";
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
    if (st.achievements.length) personal.push(`【成就】已解鎖 ${st.achievements.length} 項：${st.achievements[st.achievements.length - 1]}`);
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
          你選了「<span className="font-bold text-[#ffd75e]">{props.pendingChoice}</span>」，因果正在結算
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
        {["推演因果", "結算機緣", "生成選項"].map((label, i) => (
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
        </p>
      </div>

      <section className="sys-frame story-in mt-6 rounded-2xl p-5" aria-label="背景故事">
        <div className="novel-body font-display text-[17px] leading-loose">
          {paragraphs.map((para, i) => (
            <p key={i} className={i === 0 ? "novel-dropcap" : para.startsWith("「") ? "novel-dialogue" : undefined}>
              {para}
            </p>
          ))}
        </div>
        <p className="mt-5 border-t border-[rgba(232,182,76,0.25)] pt-3 text-center text-sm text-[var(--dim)]">
          —— 而命運的齒輪，正在這一夜悄悄轉動。
        </p>
      </section>

      {state.rival && (
        <section className="mt-4 rounded-xl border border-[rgba(224,74,58,0.45)] bg-[rgba(224,74,58,0.07)] px-4 py-3" aria-label="宿敵預告">
          <p className="font-display font-black text-[#ff9a8a]">
            🤡 宿敵・{state.rival.archetype}（名字第一章揭曉）
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--text)]">
            {state.rival.relation}，口頭禪「{state.rival.catchphrase}」。
            第一章她/他就會來羞辱你——之後每隔一兩集就帶著更強的靠山回來刷臉，每次都被打臉，
            只能望著你的背影望塵莫及。
          </p>
          <p className="mt-1.5 text-sm leading-relaxed">
            <span className="font-bold text-[var(--jade)]">即將綁定{state.systemType}：</span>
            <span className="text-[var(--text)]">{SYSTEM_DESC[state.systemType]}</span>
          </p>
        </section>
      )}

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
          放棄這一局，重新取名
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
  const [origin, setOrigin] = useState<(typeof ORIGINS)[number]>(() => pickRandom(ORIGINS));
  const [systemType, setSystemType] = useState<(typeof SYSTEMS)[number]>(() => pickRandom(SYSTEMS));
  const [rolling, setRolling] = useState<"origin" | "system" | "both" | null>(null);
  const [showCustom, setShowCustom] = useState(false);

  const roll = (which: "origin" | "system" | "both") => {
    if (rolling) return;
    setRolling(which);
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (which !== "system") setOrigin(pickRandom(ORIGINS));
      if (which !== "origin") setSystemType(pickRandom(SYSTEMS));
      if (ticks >= 10) {
        window.clearInterval(timer);
        setRolling(null);
      }
    }, 70);
  };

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

        <p className="mt-4 text-center text-xs text-[var(--dim)]">出身與系統已隨機抽好，滿意就直接開始，不滿意重抽。</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[rgba(63,216,199,0.4)] bg-black/30 p-3.5">
            <p className="text-xs tracking-widest text-[var(--jade)]">出身</p>
            <p className="font-display mt-1.5 text-xl font-bold leading-snug">{origin}</p>
            <p className="mt-1.5 min-h-10 text-xs leading-relaxed text-[var(--dim)]">{ORIGIN_DESC[origin]}</p>
            <button type="button" onClick={() => roll("origin")} disabled={rolling !== null}
              className="mt-2 w-full rounded-lg border border-[rgba(63,216,199,0.5)] py-2 text-sm text-[var(--jade)] disabled:opacity-50">
              {rolling === "origin" || rolling === "both" ? "命運轉動中…" : "🎲 重抽出身"}
            </button>
          </div>
          <div className="rounded-xl border border-[rgba(232,182,76,0.5)] bg-black/30 p-3.5">
            <p className="text-xs tracking-widest text-[var(--accent)]">綁定系統</p>
            <p className="font-display mt-1.5 text-xl font-bold leading-snug">{systemType}</p>
            <p className="mt-1.5 min-h-10 text-xs leading-relaxed text-[var(--dim)]">{SYSTEM_DESC[systemType]}</p>
            <button type="button" onClick={() => roll("system")} disabled={rolling !== null}
              className="mt-2 w-full rounded-lg border border-[rgba(232,182,76,0.6)] py-2 text-sm text-[var(--accent)] disabled:opacity-50">
              {rolling === "system" || rolling === "both" ? "系統匹配中…" : "🎲 重抽系統"}
            </button>
          </div>
        </div>

        <button type="button" onClick={() => roll("both")} disabled={rolling !== null}
          className="mt-3 w-full rounded-lg border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] disabled:opacity-50">
          全部重抽
        </button>
        <button type="button" aria-expanded={showCustom} onClick={() => setShowCustom((v) => !v)}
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
          <p className="text-xs tracking-widest text-[var(--jade)]">選出身（點選）</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="listbox" aria-label="選擇出身">
            {ORIGINS.map((o) => (
              <button key={o} type="button" role="option" aria-selected={origin === o}
                onClick={() => setOrigin(o)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${origin === o
                  ? "bg-[var(--jade)] text-black"
                  : "border border-[var(--border)] text-[var(--dim)]"}`}>
                {o}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs tracking-widest text-[var(--accent)]">選系統（點選）</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="listbox" aria-label="選擇系統類型">
            {SYSTEMS.map((sys) => (
              <button key={sys} type="button" role="option" aria-selected={systemType === sys}
                onClick={() => setSystemType(sys)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${systemType === sys
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] text-[var(--dim)]"}`}>
                {sys}
              </button>
            ))}
          </div>
        </div>
          </div>
        )}
        <button
          type="button" disabled={props.starting || !name.trim()}
          onClick={() => props.onStart(name.trim(), origin, systemType)}
          className="font-display mt-3 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-50"
        >
          {props.starting ? "系統覺醒中…" : "⚡ 開始修仙，系統覺醒"}
        </button>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">煉氣一層 → 渡劫飛升 → 仙界篇（真仙→金仙→太乙→大羅→準聖→聖人→天道）無盡延續<br />舞台：山村 → 宗門 → 上界 → 仙界 → 諸天 → 戰天道、戰虛空</p>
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
            【{state.systemType}】{state.inheritedTalent ? `・${state.inheritedTalent}` : ""}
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
    if (sent.includes("「")) {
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

function StoryTab(props: { state: GameState; choosing: boolean; lastElapsed: number | null; prefetchStatus: "idle" | "generating" | "ready"; onChoose: (i: number) => void }) {
  const { state } = props;
  const [paper, setPaper] = useState(() => localStorage.getItem("story-paper") === "1");
  const [serif, setSerif] = useState(() => localStorage.getItem("story-serif") !== "0");
  const baseParas = storyParagraphs(state.story);
  const opener = styleOpener(state);
  const paras = opener && baseParas.length
    ? [baseParas[0] as string, opener, ...baseParas.slice(1)]
    : baseParas;
  const eventName = state.lastDelta?.tribulationKind || state.lastDelta?.eventType || "日常";
  return (
    <section className="mt-4" aria-label="劇情">
      {state.systemNotice && (
        <p key={`${state.turn}-notice`} className="notice-in jade-frame rounded-xl bg-[rgba(63,216,199,0.06)] px-3.5 py-2.5 text-sm font-medium text-[var(--jade)]">
          <span className="mr-1.5 rounded bg-[rgba(63,216,199,0.18)] px-1.5 py-0.5 text-[11px] font-black">系統</span>
          {state.systemNotice}
        </p>
      )}
      <article key={state.turn}
        className={`story-in mt-3 rounded-2xl border p-5 ${paper ? "novel-paper border-[#d8c49a] bg-[#f3e9d2] text-[#2b2118] shadow-[inset_0_0_40px_rgba(160,120,60,0.18)]" : "border-[var(--border)] bg-[var(--surface)]"}`}
        aria-label={`第${state.turn}集劇情正文`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className={`font-display text-xl font-black tracking-wide ${paper ? "text-[#5a3d12]" : "text-[var(--accent)]"}`}>
              第{state.turn}集・{eventName}
            </h2>
            <p className={`mt-0.5 text-xs ${paper ? "text-[#8a7350]" : "text-[var(--dim)]"}`}>
              {state.name}・{realmName(state.realmIdx)}・{state.age}歲
              {state.lastDelta?.timeLabel ? `・本集歲月 ${state.lastDelta.timeLabel}` : ""}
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
            const isDialogue = para.includes("「") && !isHook;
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

      <p className="font-display mt-5 text-center text-sm tracking-[0.3em] text-[var(--dim)]">— 下 一 集 ， 你 選 —</p>
      <p className="mt-1 text-center text-[11px] text-[var(--dim)]">選定後先進戰前準備：抽獎、逛商城、用道具當附加條件（可跳過）</p>
      <div className="mt-3 grid gap-2.5">
        {state.options.map((opt, i) => (
          <button
            key={`${state.turn}-${i}`} type="button" disabled={props.choosing}
            onClick={() => props.onChoose(i)}
            aria-label={`選項${i + 1}（${opt.style}）：${opt.label}`}
            className="rounded-2xl border bg-[var(--surface)] p-4 text-left transition-colors active:bg-[var(--surface2)] disabled:opacity-50"
            style={{ borderColor: `${STYLE_STYLE[opt.style] ?? "#888"}66` }}
          >
            <span className="flex items-center gap-2">
              <span className="font-display rounded-md px-2 py-0.5 text-sm font-black text-black"
                style={{ backgroundColor: STYLE_STYLE[opt.style] ?? "#888" }}>{opt.style}</span>
              <span className="font-display text-[17px] font-bold leading-snug">{opt.label}</span>
            </span>
            <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
              <span>🔥 爽點：{opt.risk}</span>
              <span>🎁 {opt.rewardHint}</span>
            </span>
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
  state: GameState; shop: ShopItem[];
  option: GameState["options"][number] | undefined;
  storyDeferred: Record<StoryEventKind, number>;
  prepItemIds: string[]; prepDrawnNames: string[]; onToggleItem: (id: string) => void;
  prepDrawLog: Item[]; drawing: boolean; onDraw: (count: 1 | 10 | "all", payWith: "stones" | "tickets") => void;
  onBuy: (id: string) => void; buying: boolean;
  onBack: () => void; onAdvance: (skip: boolean) => void; advancing: boolean;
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
  return (
    <section className="mt-4" aria-label="戰前準備">
      <div className="sys-frame rounded-2xl p-4">
        <p className="font-display text-xl font-black text-[var(--accent)]">⚔️ 戰前準備</p>
        {props.option && (
          <p className="mt-1.5 text-sm">
            本集爽法：<span className="font-bold text-[#ffd75e]">【{props.option.style}】{props.option.label}</span>
            <span className="text-[var(--dim)]">（🔥 {props.option.risk}）</span>
          </p>
        )}
        <p className="mt-1 text-xs text-[var(--dim)]">抽獎、購物、用道具都會變成本集附加條件，劇情必須兌現效果。💎 {state.spiritStones}・🎟 {state.tickets}</p>
        {storyEventPreview(state, props.storyDeferred) && (
          <p className="notice-in mt-2 rounded-lg border border-[rgba(255,200,60,0.6)] bg-[rgba(255,190,40,0.12)] px-3 py-2 text-xs font-bold text-[#ffe9a8]"
            aria-label="本次推進機緣預告">
            {storyEventPreview(state, props.storyDeferred)}（先抽卡存錢再推進，別把靈石抽光）
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <button type="button" disabled={props.advancing} onClick={() => props.onAdvance(true)}
            className="rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)] disabled:opacity-50">
            ⏩ 跳過，直接推進
          </button>
          <button type="button" disabled={props.advancing} onClick={props.onBack}
            className="rounded-xl border border-[var(--border)] py-3 text-sm text-[var(--dim)] disabled:opacity-50">
            ← 返回改選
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
        <p className="font-display font-black">🎒 ③ 使用道具（最多 3 件，已選 {props.prepItemIds.length}）</p>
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
                    <span className="shrink-0 text-[11px] text-[var(--dim)]">{item.rarity}・{item.type}{isUniqueItem(item) ? "・唯一" : ""}・{broken ? "🔧 損壞待修・先去背包修復" : consumable ? "消耗" : `祭出扣耐久・戰力 ${effPower(item)}`}</span>
                  </span>
                  <span className="mt-1 block text-xs text-[var(--dim)]">{item.desc}</span>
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

      {(props.prepItemIds.length > 0 || props.prepDrawnNames.length > 0) && (
        <div className="jade-frame mt-4 rounded-2xl bg-[rgba(63,216,199,0.06)] p-4" aria-label="附加條件清單">
          <p className="font-display font-black text-[var(--jade)]">📋 本集附加條件清單</p>
          <ul className="mt-1.5 grid gap-1 text-sm">
            {props.prepDrawnNames.map((n) => <li key={`drawn-${n}`}>🎴 新抽到的「{n}」（結算兌現）</li>)}
            {props.prepItemIds.map((id) => {
              const item = state.inventory.find((i) => i.id === id);
              return item ? <li key={id}>🧪 使用「{displayName(item)}」：{item.desc}{item.maxDurability > 0 ? `（祭出扣 1 耐久，剩 ${item.durability - 1}/${item.maxDurability}）` : ""}</li> : null;
            })}
          </ul>
          <p className="mt-1.5 text-xs text-[var(--dim)]">推進時作為附加提示詞注入，AI 劇情必須兌現。</p>
        </div>
      )}

      <div className="h-20" aria-hidden />
      <div className="pointer-events-none fixed inset-x-0 bottom-safe-offset-20 z-40">
        <div className="mx-auto w-full max-w-2xl px-4">
          <button type="button" disabled={props.advancing} onClick={() => props.onAdvance(false)}
            className="font-display pointer-events-auto w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)] disabled:opacity-50">
            {props.advancing ? "推演中…" : "⚡ 推進劇情"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------- 抽獎結果彈窗（與戰前準備狀態隔離，關閉即清除） ----------
const RARITY_RANK: Record<string, number> = { "神品": 0, "仙品": 1, "寶品": 2, "靈品": 3, "凡品": 4 };
function bestRarity(items: Item[]): string {
  return [...items].sort((a, b) => (RARITY_RANK[a.rarity] ?? 9) - (RARITY_RANK[b.rarity] ?? 9))[0]?.rarity ?? "凡品";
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
                  className={`${item.rarity === "神品" ? "god-glow" : "card-flip"} flex min-h-[104px] flex-col rounded-xl border-2 px-1 py-2 text-center`}
                  style={{ borderColor: style.border, background: `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.45))`, animationDelay: `${i * 70}ms` }}>
                  <p className="text-[9px] tracking-wide" style={{ color: style.text }}>{item.rarity}・{item.type}</p>
                  <p className="font-display mt-1 text-[12px] font-black leading-tight" style={{ color: style.text }}>{item.name}</p>
                  <p className="mt-auto pt-1 text-[9px] leading-tight text-[var(--dim)]">
                    {item.autoKind === "decompose" ? `♻️ ${item.autoEffect}`
                      : item.autoKind === "fuse" ? `🌱 ${item.autoEffect}`
                      : item.autoKind === "convert" ? `🔁 ${item.autoEffect}`
                      : item.autoKind === "overflow" ? `🌟 ${item.autoEffect}`
                      : item.autoUsed ? `💊 ${item.autoEffect}`
                      : `戰力 ${effPower(item)}${item.maxDurability > 0 ? `・耐久 ${item.maxDurability}` : ""}`}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {props.notices.length > 0 && (
          <ul className="mt-3 grid gap-1 text-xs leading-relaxed text-[var(--jade)]">
            {props.notices.map((n, i) => <li key={`${n}-${i}`}>{n}</li>)}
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
            {state.achievements.map((a) => <li key={a}>・{a}</li>)}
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

function LogTab({ log, state }: { log: GameData["log"]; state: GameState }) {
  const collected = new Map(state.protoCollection.map((e) => [e.name, e.strength]));
  return (
    <section className="mt-4" aria-label="劇情紀錄">
      <p className="font-display text-lg font-black">🗂 劇情紀錄</p>
      <div className="sys-frame mt-3 rounded-2xl p-4" aria-label="專屬被動寶物牆">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-display text-lg font-black text-[var(--accent)]">✦ 專屬被動寶物牆</p>
          <p className="text-sm font-black text-[#ffd75e]">{collected.size}/{EXCLUSIVE_CATALOG.length}</p>
        </div>
        <p className="mt-0.5 text-xs text-[var(--dim)]">抽卡池抽不到、不佔背包、獲得即永久生效，唯一不可重複。拍賣會與賭石限定。</p>
        <div className="mt-2.5 h-2.5 overflow-hidden rounded-full border border-[rgba(232,182,76,0.4)] bg-black/60" aria-label={`收集進度 ${collected.size}/${EXCLUSIVE_CATALOG.length}`}>
          <div className="h-full rounded-full bg-gradient-to-r from-[#b97f1e] via-[var(--accent)] to-[#ffe9a8] transition-all duration-700"
            style={{ width: `${(collected.size / EXCLUSIVE_CATALOG.length) * 100}%` }} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {EXCLUSIVE_CATALOG.map((c) => {
            const strength = collected.get(c.name);
            const owned = strength !== undefined;
            const style = RARITY_STYLE[c.rarity] ?? RARITY_STYLE["寶品"] as { text: string; border: string; bg: string };
            return (
              <div key={c.name}
                className={`rounded-xl border p-2.5 text-center ${owned ? "" : "opacity-45 saturate-0"}`}
                style={{ borderColor: owned ? style.border : "var(--border)", background: owned ? `linear-gradient(170deg, ${style.bg}, rgba(0,0,0,0.45))` : "rgba(0,0,0,0.3)" }}
                aria-label={`${c.name}，${owned ? `已收集，被動${c.passiveLabel}${strength < 1 ? "（搶奪半效）" : ""}` : "尚未收集"}`}>
                <p className="text-3xl" aria-hidden>{owned ? c.icon : "❓"}</p>
                <p className="font-display mt-1 text-[13px] font-black leading-snug" style={{ color: owned ? style.text : "var(--dim)" }}>
                  {owned ? c.name : "？？？"}
                </p>
                <p className="mt-0.5 text-[10px] tracking-widest" style={{ color: owned ? style.text : "var(--dim)" }}>{c.rarity}・{c.source}</p>
                <p className={`mt-1 text-[11px] font-bold leading-snug ${owned ? "text-[var(--jade)]" : "text-[var(--dim)]"}`}>
                  {owned ? `${c.passiveLabel}${strength < 1 ? "（半效）" : ""}` : "尚未收集"}
                </p>
              </div>
            );
          })}
        </div>
      </div>
      <RivalCard state={state} />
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

// 劇情觸發判定：推進到拍賣排程集/坊市集自動進互動（拍賣優先），先離開延後一集
function dueStoryEvent(state: GameState, deferred: Record<StoryEventKind, number>): StoryEventKind | null {
  if (state.protoAuction && state.turn + 1 >= state.protoAuction.eventTurn && state.turn >= deferred.auction) return "auction";
  if (state.nextStoneTurn > 0 && state.turn + 1 >= state.nextStoneTurn && state.turn >= deferred.stone
    && state.spiritStones >= 200 * (1 + majorOf(state.realmIdx))) return "stone";
  return null;
}
function storyEventPreview(state: GameState, deferred: Record<StoryEventKind, number>): string | null {
  const kind = dueStoryEvent(state, deferred);
  if (kind === "auction" && state.protoAuction)
    return `🔨 本次推進將進拍賣會：壓軸${state.protoAuction.rarity}「${state.protoAuction.itemName}」約需 💎 ${state.protoAuction.threshold.toLocaleString("zh-TW")}（你有 💎 ${state.spiritStones.toLocaleString("zh-TW")}）`;
  if (kind === "stone")
    return `🪨 本次推進將路過坊市賭石攤：原石 💎 ${(200 * (1 + majorOf(state.realmIdx))).toLocaleString("zh-TW")} 起（你有 💎 ${state.spiritStones.toLocaleString("zh-TW")}）`;
  return null;
}
const AUCTION_CROWD = [
  "全場倒吸一口涼氣！", "圍觀者議論紛紛，眼睛都直了。", "有人手裡的茶盞都掉地上了。",
  "「這手筆……」長老們面面相覷。", "全場寂靜，只剩呼吸聲。", "角落裡有人倒吸涼氣：「瘋了，都瘋了！」",
] as const;
const AUCTION_NPCS = ["郡城世家少主", "丹宗長老", "神秘黑袍人", "上界使者", "散修大能"] as const;

function AuctionOverlay(props: {
  state: GameState; settling: boolean; snap: PrefetchSnap | null;
  onSettle: (result: "win" | "rob" | "fold", finalPrice: number) => Promise<{ message: string; itemLabel: string; debut: Debut | null }>;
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
  const [fast, setFast] = useState(false);
  const timersRef = useRef<number[]>([]);
  const recordedRef = useRef(false);
  const fastRef = useRef(false);
  const priceRef = useRef(price);
  const rivalName = state.rival?.name ?? "宿敵";

  useEffect(() => () => timersRef.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, fastRef.current ? Math.max(120, ms / 7) : ms));
  };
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
                    onClick={() => { fastRef.current = !fast; setFast(!fast); }}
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
      {debut && <DebutOverlay debut={debut} onClose={() => setDebut(null)} />}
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
  }) => Promise<{ outcome: string; message: string; itemLabel: string; stonesDelta: number; debut: Debut | null }>;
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
  const [phase, setPhase] = useState<"pick" | "window-cut" | "window" | "deep-cut" | "deep" | "full-cut" | "result">("pick");
  const [windowSignal, setWindowSignal] = useState<WindowSignal>("fog");
  const [secondSignal, setSecondSignal] = useState<SecondSignal | null>(null);
  const [cutBeat, setCutBeat] = useState("");
  const [result, setResult] = useState<{ outcome: string; message: string; itemLabel: string; stonesDelta: number; debut: Debut | null } | null>(null);
  const [debut, setDebut] = useState<Debut | null>(null);
  const [error, setError] = useState("");
  const [fast, setFast] = useState(false);
  const timersRef = useRef<number[]>([]);
  const recordedRef = useRef(false);
  const fastRef = useRef(false);
  const cost = tiers[tier]?.cost ?? 0;
  const chosen = picked !== null ? stones[picked] : undefined;

  useEffect(() => () => timersRef.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, fastRef.current ? Math.max(120, ms / 7) : ms));
  };
  const recordOnce = () => {
    if (!recordedRef.current) {
      recordedRef.current = true;
    }
  };

  // 三段切演出：每段切石刀聲＋圍觀者反應＋訊號揭曉，決策點在段與段之間
  const playCut = (stage: "window" | "deep" | "full", done: () => void) => {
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
    if (!chosen) return;
    const doSettle = async () => {
      try {
        const r = await props.onSettle({
          tier, clueScore: chosen.clueScore, windowSignal, depth, secondSignal,
        });
        setResult(r);
        setPhase("result");
        if (r.debut) setDebut(r.debut);
        if (r.outcome === "treasure") { sfx.fanfare(); vibrate([50, 40, 100]); }
        else if (r.stonesDelta > 0) { sfx.coin(); vibrate(50); }
        else { sfx.bust(); vibrate(60); }
        recordOnce();
      } catch (e) {
        setError(e instanceof Error ? e.message : "切石失敗");
        setPhase(depth === "stop1" ? "window" : "deep");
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

  const cutting = phase === "window-cut" || phase === "deep-cut" || phase === "full-cut";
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
        {error && <p className="mt-3 text-center text-sm text-[#ff9a8a]">{error}</p>}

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
              <div key={phase} className="cut-progress h-full rounded-full bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"
                style={{ animationDuration: `${fast ? 700 : 4900}ms` }} />
            </div>
            <p key={cutBeat} className="crowd-in mt-4 min-h-12 text-center text-base leading-relaxed text-[#c9f5ee]" role="status">
              {cutBeat}
            </p>
            <button type="button" aria-label={fast ? "恢復正常演出速度" : "加速切石演出"} aria-pressed={fast}
              onClick={() => { fastRef.current = !fast; setFast(!fast); }}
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
              <button type="button" disabled={props.settling} onClick={() => void settle("stop1")}
                aria-label={`停手賣給商人，穩拿 ${Math.round(cost * win.offerMult)} 靈石`}
                className="rounded-xl border border-[rgba(232,182,76,0.7)] px-3 py-4 text-base font-black leading-snug text-[var(--accent)] disabled:opacity-50">
                🤝 停手賣掉，穩拿 💎 {Math.round(cost * win.offerMult).toLocaleString("zh-TW")}
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">
                  {win.offerMult >= 1 ? `淨賺 💎 ${Math.round(cost * (win.offerMult - 1)).toLocaleString("zh-TW")}` : `止損，少虧 💎 ${Math.round(cost * (1 - win.offerMult)).toLocaleString("zh-TW")}`}
                </span>
              </button>
              <button type="button" disabled={props.settling} onClick={deepCut}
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
              <button type="button" disabled={props.settling} onClick={() => void settle("stop2")}
                aria-label={`停手賣給商人，穩拿 ${Math.round(cost * sec.offerMult)} 靈石`}
                className="rounded-xl border border-[rgba(232,182,76,0.7)] px-3 py-4 text-base font-black leading-snug text-[var(--accent)] disabled:opacity-50">
                🤝 停手賣掉，穩拿 💎 {Math.round(cost * sec.offerMult).toLocaleString("zh-TW")}
                <span className="mt-0.5 block text-xs font-bold leading-normal opacity-80">
                  {sec.offerMult >= 1 ? `淨賺 💎 ${Math.round(cost * (sec.offerMult - 1)).toLocaleString("zh-TW")}` : `止損，少虧 💎 ${Math.round(cost * (1 - sec.offerMult)).toLocaleString("zh-TW")}`}
                </span>
              </button>
              <button type="button" disabled={props.settling} onClick={() => void settle("full")}
                aria-label="全切到底，賭被動寶物"
                className="font-display rounded-xl bg-[var(--accent)] py-4 text-lg font-black leading-normal tracking-widest text-[var(--on-accent)] disabled:opacity-50">
                💥 全切到底，賭寶物！
              </button>
              <p className="text-center text-[11px] text-[var(--dim)]">全切：出寶物／靈石礦心／開垮碎靈石，三選一，貪不貪由你</p>
            </div>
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
      {debut && <DebutOverlay debut={debut} onClose={() => setDebut(null)} />}
    </div>
  );
}

// 專屬被動寶物登場：3-4 秒分段演出——暗場寂靜→光柱降臨→圖案現形→名稱逐字→印章蓋下
function DebutOverlay(props: { debut: Debut; onClose: () => void }) {
  const { debut } = props;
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
      role="dialog" aria-modal="true" aria-label={`專屬被動寶物登場：${debut.name}`}>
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
            ✦ {debut.source}・專屬被動寶物 ✦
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
                aria-hidden>永久生效</span>
              <p className="text-[11px] tracking-[0.35em] text-[var(--jade)]">被 動 技 能・永 久 生 效</p>
              <p className="font-display mt-1 text-2xl font-black text-[var(--jade)]">
                {debut.passiveLabel}{debut.strength < 1 ? "（搶奪半效）" : ""}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">不佔背包・不用使用・唯一不可重複</p>
            </div>
            <p className="mt-3 text-sm text-[#ffe9a8]">🏆 寶物收集 {debut.collected}/{debut.total}{debut.isNew ? "・新收集！" : ""}</p>
            <button type="button" onClick={() => { sfx.coin(); props.onClose(); }} aria-label="收下被動寶物"
              className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black leading-normal tracking-widest text-[var(--on-accent)] shadow-[0_0_32px_rgba(232,182,76,0.5)]">
              收下，永久生效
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
            {state.achievements.map((a) => <li key={a}>・{a}</li>)}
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

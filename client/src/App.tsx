import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";

type GameData = ApiResponse<typeof api, "getGame">;
type DrawSummary = ApiResponse<typeof api, "drawCards">["summary"];
type GameState = NonNullable<GameData["state"]>;
type Item = GameState["inventory"][number];

const ORIGINS = [
  "村莊少年", "雜靈根外門弟子", "退婚贅婿", "種田凡人得神葫蘆", "宗門團寵小師弟",
  "聚寶盆小販", "重生歸來的廢柴少主", "被逐出師門的煉丹學徒", "山村獵戶之子", "魔修遺孤",
] as const;
const SYSTEMS = ["抽獎系統", "任務系統", "簽到系統", "複製系統", "打臉系統", "躺平系統"] as const;
const REALMS = ["煉氣", "築基", "金丹", "元嬰", "化神", "煉虛", "合體", "大乘", "渡劫"];
const LAYERS = 9;
const CULT_THRESHOLD = 240; // 每小層修為門檻（與 server 同步，小突破一集 1-3 層看機緣）
const LAYER_NAMES = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];
const STAGE_MAP = ["山村外門", "宗門", "郡城", "州府", "上界", "仙界", "諸天萬界", "天道戰場", "虛空之巔"];
const ENEMY_TIER = ["同門天驕", "宗門長老", "郡城世家", "州府霸主", "上界聖子", "仙界仙君", "諸天至尊", "天道化身", "法則與虛空本身"];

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
    : major < REALMS.length - 1 ? `${REALMS[major + 1]}神品機率再提升`
    : "獎池已全開，神品機率封頂";
  return { cap, capPct, nextHint };
}

function realmName(idx: number): string {
  if (idx >= REALMS.length * LAYERS) return "飛升成仙";
  return `${REALMS[Math.floor(idx / LAYERS)] ?? "煉氣"}${LAYER_NAMES[idx % LAYERS] ?? "一"}層`;
}
const majorOf = (idx: number) => Math.min(REALMS.length - 1, Math.floor(idx / LAYERS));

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
const isUniqueItem = (i: Item) => i.rarity === "仙品" || i.rarity === "神品" || i.type === "體質";
// 成長屬性：遞減成長、封頂 +10（與 server 同步）。倍率上限約 x2.71 < 品級階梯 x4，
// 低一品級滿成長永遠追不上高一品級 +0（寶品滿級 217 < 仙品+0 320 < 神品+0 1280）
const MAX_ITEM_LEVEL = 10;
const effPower = (i: Item) =>
  Math.round(i.power * (1 + 2.2 * (1 - Math.pow(0.86, Math.min(Math.max(i.level, 0), MAX_ITEM_LEVEL)))));
const displayName = (i: Item) => `${i.name}${i.level > 0 ? ` +${i.level}${i.level >= MAX_ITEM_LEVEL ? "・滿級" : ""}` : ""}`;
const REPAIR_COST: Record<string, number> = { "凡品": 10, "靈品": 20, "寶品": 60, "仙品": 160, "神品": 400 };
const repairCostOf = (state: GameState, i: Item) =>
  Math.max(0, i.maxDurability - i.durability) * (REPAIR_COST[i.rarity] ?? 30) * (1 + majorOf(state.realmIdx));

function DurabilityBar({ item }: { item: Item }) {
  if (item.maxDurability <= 0) return null;
  const pct = Math.max(0, Math.min(100, (item.durability / item.maxDurability) * 100));
  const low = item.durability <= 1;
  return (
    <span className="mt-1.5 flex items-center gap-1.5" aria-label={`耐久 ${item.durability}/${item.maxDurability}`}>
      <span className="text-[10px] text-[var(--dim)]">耐久</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-black/60">
        <span className={`block h-full rounded-full ${low ? "bg-[var(--danger)]" : "bg-gradient-to-r from-[#1f8a7d] to-[var(--jade)]"}`}
          style={{ width: `${pct}%` }} />
      </span>
      <span className={`text-[10px] font-bold ${low ? "text-[#ff9a8a]" : "text-[var(--dim)]"}`}>
        {item.durability}/{item.maxDurability}{low ? "・快損毀！" : ""}
      </span>
    </span>
  );
}

// 戰力指數膨脹，公式與 server 同步：煉氣百級 → 渡劫京級
function powerOf(state: GameState): number {
  const major = majorOf(state.realmIdx);
  const layer = state.realmIdx % LAYERS;
  const equip = state.inventory.reduce((s, i) =>
    s + (isDurableType(i.type) || i.type === "體質" ? effPower(i) : 0), 0);
  return Math.floor((100 * Math.pow(50, major) * (1 + layer * 0.4 + state.cultivation / (CULT_THRESHOLD * 2.5)) + equip * Math.pow(50, major)) * (1 + state.powerBonusPct / 100));
}
function formatPower(v: number): string {
  const units: [number, string][] = [[1e20, "垓"], [1e16, "京"], [1e12, "兆"], [1e8, "億"], [1e4, "萬"]];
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
// 開局等待時依出身預告宿敵（與 server rivalArchetypeFor 對應，名字第一集揭曉）
function rivalTeaser(origin: string): string {
  if (origin === "重生歸來的廢柴少主" || origin === "村莊少年")
    return "冒牌貨假少爺——取代你在家中長大、享盡資源的那個人，第一集就會來羞辱你，之後隔三差五帶外援回來刷臉。";
  if (["宗門團寵小師弟", "雜靈根外門弟子", "被逐出師門的煉丹學徒", "魔修遺孤"].includes(origin))
    return "宗門小師妹——團寵跋扈、仗著師兄師尊撐腰，第一集就會來羞辱你，之後隔三差五帶外援回來刷臉。";
  return "退婚女配——嫌你廢柴、當眾甩退婚書的那個人，第一集就會來羞辱你，之後隔三差五帶外援回來刷臉。";
}
const pickRandom = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)] ?? (arr[0] as T);

const SURNAMES = ["林", "葉", "蕭", "楚", "沈", "陸", "顧", "蘇", "江", "秦"];
const GIVEN = ["凡", "澈", "塵", "玄", "逸", "寒", "九", "長生", "無忌", "天行", "青冥", "歸塵"];
const randomName = () => `${pickRandom(SURNAMES)}${pickRandom(GIVEN)}`;

type Tab = "story" | "bag" | "tasks" | "log";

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
  const prefetchRef = useRef<{ turn: number; promise: Promise<unknown> } | null>(null);
  const [waitingPrefetch, setWaitingPrefetch] = useState(false);
  const [prefetchStatus, setPrefetchStatus] = useState<"idle" | "generating" | "ready">("idle");
  const advanceT0Ref = useRef<number | null>(null);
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
  const onErr = (e: unknown) => showToast(e instanceof Error ? e.message : "系統出錯，請再試一次");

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
    mutationFn: (args: { index: number; prepItemIds: string[]; prepDrawnNames: string[]; waitedMs: number }) => api.chooseOption(args),
    onSuccess: (r) => {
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
    mutationFn: (method: "hard" | "artifact" | "pill") => api.resolveTribulation({ method }),
    onSuccess: (r) => {
      // 渡劫成功有專屬演出，抑制小層突破動畫重複觸發
      prevRealmRef.current = r.state.realmIdx;
      setState(r.state);
      setTribResult(r.result);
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

  const busy = choose.isPending || waitingPrefetch;

  const gameState = game.data?.state ?? null;
  const gameTurn = gameState?.turn ?? null;
  const gamePlaying = gameState?.status === "playing" && !gameState.pendingTribulation
    && gameState.options.length === 3;
  useEffect(() => {
    if (gameTurn === null || !gamePlaying) return;
    if (prefetchRef.current?.turn === gameTurn) return;
    setPrefetchStatus("generating");
    const promise = api.prefetchNext({})
      .then((r) => {
        if (prefetchRef.current?.turn === gameTurn) setPrefetchStatus(r.ready ? "ready" : "idle");
        // 下一集備好後再往前備一集緩衝（不擋推進，推進只等下一集）
        if (r.ready) void api.prefetchNext({}).catch(() => null);
        return r;
      })
      .catch(() => { if (prefetchRef.current?.turn === gameTurn) setPrefetchStatus("idle"); return null; });
    prefetchRef.current = { turn: gameTurn, promise };
  }, [gameTurn, gamePlaying]);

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

  return (
    <div className="min-h-screen">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {busy && <WaitingOverlay state={state} pendingChoice={pendingChoice} />}
      {state && !showPrologue && (state.pendingTribulation || tribResult) && (
        <TribulationOverlay
          state={state} result={tribResult}
          resolving={resolveTrib.isPending}
          onResolve={(method) => resolveTrib.mutate(method)}
          onClose={() => { setTribResult(null); scrollTop(); }}
        />
      )}
      {breakthroughAnim && state && !showPrologue && !state.pendingTribulation && !tribResult && (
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
      {toast && (
        <div className="notice-in fixed inset-x-4 top-safe-offset-4 z-50 mx-auto max-w-md rounded-xl border border-[rgba(232,182,76,0.6)] bg-[#171207] px-4 py-3 text-center text-sm text-[#ffd75e] shadow-lg" role="status">
          {toast}
        </div>
      )}

      <div className="mx-auto w-full max-w-2xl px-4 pt-3">
        <BgmControl scene={bgmScene}
          variant={state?.status === "playing" && tab === "log" ? "full" : "toggle"} />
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
                option={state.options[prepIndex]}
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
                onAdvance={(skip) => {
                  advanceT0Ref.current = Date.now();
                  setPendingChoice(state.options[prepIndex]?.label ?? null);
                  const args = {
                    index: prepIndex,
                    prepItemIds: skip ? [] : prepItemIds,
                    prepDrawnNames: skip ? [] : prepDrawnNames,
                  };
                  const pf = prefetchRef.current;
                  if (pf && pf.turn === state.turn) {
                    // 背景預生成還沒好就等它；等了多久老實記進本集等待統計
                    setWaitingPrefetch(true);
                    const waitStart = Date.now();
                    void Promise.race([
                      pf.promise,
                      new Promise((resolve) => window.setTimeout(resolve, 45000)),
                    ]).finally(() => {
                      setWaitingPrefetch(false);
                      choose.mutate({ ...args, waitedMs: Date.now() - waitStart });
                    });
                  } else {
                    choose.mutate({ ...args, waitedMs: 0 });
                  }
                }}
                advancing={choose.isPending}
              />
            ) : tab === "story" ? (
              <StoryTab state={state} choosing={choose.isPending} lastElapsed={lastElapsed} prefetchStatus={prefetchStatus}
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

// 原曲串流兩種音源（紀錄頁可切，預設 Apple）：
// ① Apple Music 官方 30 秒試聽直鏈（無廣告，播完循環同一首）
// ② B站官方嵌入 player.bilibili.com（整首 1 小時/10 小時循環版、danmaku=0 關彈幕、
//    播放器最小化隱藏；載入失敗自動退回 Apple 試聽）
// 預設曲目囚籠：開啟即播囚籠完整循環，不自動切去 Overturn/REVENGE；
// 其他曲目只在紀錄頁手動選，場景排隊預設也以囚籠為主。
// Apple 試聽載入失敗退回上方 WebAudio 合成。
interface BgmTrack { id: string; title: string; short: string; url: string; bili: string; volFactor: number }
const BGM_TRACKS: BgmTrack[] = [
  { id: "qiulao", title: "囚籠 Ashe", short: "囚籠", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/4c/92/e6/4c92e6a7-5401-4106-c9d8-37bd554d6d48/mzaf_9234015137128142648.plus.aac.p.m4a", bili: "BV1Mt476wEM5", volFactor: 0.9 },
  { id: "overturn", title: "Overturn（反轉進行曲）GFY1994", short: "Overturn", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/e0/4f/65/e04f6578-0d7c-fabc-6ac0-02417bb6e587/mzaf_3381717397143344812.plus.aac.p.m4a", bili: "BV1JkRhB4ErT", volFactor: 1 },
  { id: "revenge", title: "REVENGE (Super Slowed) 1HXSX", short: "REVENGE", url: "https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/1a/2e/96/1a2e962c-c044-07ad-d30e-4ad450476e7e/mzaf_1084949390464269104.plus.aac.p.m4a", bili: "BV1hTDaBvEwS", volFactor: 1 },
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

function BgmControl(props: { scene: BgmScene; variant: "toggle" | "full" }) {
  // 預設開啟（記住開關）；瀏覽器擋自動播放，第一次任意觸控即開始播囚籠
  const [on, setOn] = useState(() => localStorage.getItem("bgm-on") !== "0");
  const [biliNonce, setBiliNonce] = useState(0);
  const [mode, setMode] = useState<"audio" | "synth" | "bilibili" | null>(null);
  const [source, setSource] = useState<"apple" | "bilibili">(() =>
    localStorage.getItem("bgm-source") === "bilibili" ? "bilibili" : "apple");
  const [notice, setNotice] = useState(() =>
    localStorage.getItem("bgm-on") !== "0" ? "點任意處開始播放囚籠" : "");
  const [currentId, setCurrentId] = useState(DEFAULT_TRACK);
  const [repeatOne, setRepeatOne] = useState(false);
  const [progress, setProgress] = useState({ t: 0, d: 0 });
  const [volume, setVolume] = useState(() => {
    const saved = Number(localStorage.getItem("bgm-volume"));
    return saved > 0 && saved <= 1 ? saved : 0.5;
  });
  const engineRef = useRef<BgmEngine | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fadeRef = useRef<number | undefined>(undefined);
  const sceneRef = useRef(props.scene);
  sceneRef.current = props.scene;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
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
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const biliLoadedRef = useRef(false);
  const biliTimerRef = useRef<number | undefined>(undefined);

  const current = trackById(currentId);
  const queuedId = SCENE_TRACK[props.scene];
  const nextId = repeatOne || queuedId === currentId ? currentId : queuedId;
  const targetVol = () => Math.min(1, volumeRef.current * trackById(currentRef.current).volFactor);

  const fadeAudio = (to: number, ms: number, done?: () => void) => {
    const audio = audioRef.current;
    if (!audio) { done?.(); return; }
    window.clearInterval(fadeRef.current);
    const from = audio.volume;
    const t0 = Date.now();
    fadeRef.current = window.setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms);
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k >= 1) { window.clearInterval(fadeRef.current); done?.(); }
    }, 40);
  };

  const startSynth = (why: string) => {
    setMode("synth");
    modeRef.current = "synth";
    setNotice(why);
    audioRef.current?.pause();
    if (!engineRef.current) {
      engineRef.current = createBgmEngine(sceneRef.current, volumeRef.current);
    } else {
      const e = engineRef.current;
      e.scene = sceneRef.current; e.pendingScene = null; e.step = 0;
      e.nextTime = e.ctx.currentTime + 0.1;
      void e.ctx.resume();
      const now = e.ctx.currentTime;
      e.master.gain.cancelScheduledValues(now);
      e.master.gain.setValueAtTime(0, now);
      e.master.gain.linearRampToValueAtTime(volumeRef.current, now + 0.6);
    }
  };

  // 播一首完整曲目（不 loop，播完由 onEnded 決定下一首）
  const playTrack = (id: string) => {
    if (sourceRef.current === "bilibili") {
      // B站整首循環版：換曲只換 iframe src，播完不切（1 小時/10 小時版）
      setCurrentId(id);
      currentRef.current = id;
      setMode("bilibili");
      modeRef.current = "bilibili";
      setNotice("B站整首循環載入中…");
      biliLoadedRef.current = false;
      window.clearTimeout(biliTimerRef.current);
      const token = ++playTokenRef.current;
      biliTimerRef.current = window.setTimeout(() => {
        if (!biliLoadedRef.current && onRef.current && playTokenRef.current === token
          && sourceRef.current === "bilibili") {
          setSource("apple");
          sourceRef.current = "apple";
          localStorage.setItem("bgm-source", "apple");
          setNotice("B站載入失敗，已退回 Apple 試聽");
          playTrack(currentRef.current);
        }
      }, 12000);
      audioRef.current?.pause();
      return;
    }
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
    audio.loop = false;
    audio.src = track.url;
    audio.volume = 0;
    audio.play()
      .then(() => { if (playTokenRef.current === token) fadeAudio(targetVol(), 600); })
      .catch(fail);
    window.setTimeout(() => { if (!settled && audio.readyState < 3) fail(); }, 9000);
  };

  // 一首播完：預設囚籠完整循環；手動選的其他曲目播完回囚籠，不自動輪播
  const handleEnded = () => {
    if (!onRef.current) return;
    const cur = currentRef.current;
    playTrack(repeatRef.current || cur === DEFAULT_TRACK ? cur : DEFAULT_TRACK);
  };

  useEffect(() => () => {
    const e = engineRef.current;
    if (e) { window.clearInterval(e.timer); void e.ctx.close(); }
    window.clearInterval(fadeRef.current);
    window.clearTimeout(biliTimerRef.current);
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
    setNotice(sourceRef.current === "bilibili" ? "B站整首循環載入中…" : "原曲載入中…");
    const startId = playedRef.current ? currentRef.current : DEFAULT_TRACK;
    playedRef.current = true;
    if (sourceRef.current === "bilibili") setBiliNonce((n) => n + 1);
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
      window.clearTimeout(biliTimerRef.current);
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
  const switchSource = (next: "apple" | "bilibili") => {
    if (next === sourceRef.current) return;
    setSource(next);
    sourceRef.current = next;
    localStorage.setItem("bgm-source", next);
    if (!onRef.current) { setNotice(""); return; }
    localStorage.setItem("bgm-on", "1");
    playedRef.current = true;
    playTrack(currentRef.current);
  };
  const selectTrack = (id: string) => {
    if (on && id === currentRef.current && modeRef.current !== "synth") return;
    setOn(true);
    onRef.current = true;
    localStorage.setItem("bgm-on", "1");
    playedRef.current = true;
    setNotice(sourceRef.current === "bilibili" ? "B站整首循環載入中…" : "原曲載入中…");
    playTrack(id);
  };

  const audioEl = (
    <audio ref={audioRef} preload="none" aria-hidden
      onEnded={handleEnded}
      onTimeUpdate={(ev) => {
        const a = ev.currentTarget;
        if (!a.duration) return;
        setProgress({ t: a.currentTime, d: a.duration });
        // 結尾最後 0.9 秒輕淡出，下一首淡入接上，不硬切
        const remain = a.duration - a.currentTime;
        if (onRef.current && modeRef.current === "audio" && remain < 0.9 && remain > 0) {
          a.volume = Math.max(0, targetVol() * (remain / 0.9));
        }
      }} />
  );

  const biliEl = on && source === "bilibili" ? (
    <iframe key={`${current.bili}-${biliNonce}`} title={`B站播放器 ${current.title}`} aria-hidden tabIndex={-1}
      src={`https://player.bilibili.com/player.html?bvid=${current.bili}&page=1&high_quality=1&danmaku=0&autoplay=1`}
      allow="autoplay; fullscreen" referrerPolicy="no-referrer-when-downgrade"
      onLoad={() => { biliLoadedRef.current = true; setNotice("播放器已載入，若沒聲音請在紀錄頁切回 Apple 試聽"); }}
      onError={() => { biliLoadedRef.current = false; }}
      className="pointer-events-none absolute h-px w-px opacity-0" />
  ) : null;

  // 主頁面只留小開關；完整控制（選曲/下一首/循環/音量/進度/音源）在紀錄頁。
  // 同一個元件實例切換長相，audio 元素位置固定，切頁不中斷播放。
  if (props.variant === "toggle") {
    return (
      <div className="relative mb-2 flex justify-end" aria-label="背景音樂開關">
        {audioEl}
        {biliEl}
        <button type="button" data-bgm-toggle onClick={toggle} aria-pressed={on}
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
      {biliEl}
      <div className="flex items-center gap-2.5">
        <button type="button" data-bgm-toggle onClick={toggle} aria-pressed={on}
          aria-label={on ? "關閉背景音樂" : "開啟背景音樂"}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${on
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          {on ? "🎵 BGM 開" : "🔇 BGM 關"}
        </button>
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--dim)]">
          {on
            ? mode === "bilibili" ? `B站整首循環：${current.title}${notice ? `（${notice}）` : ""}`
              : mode === "audio" ? `播放中：${current.title}`
              : mode === "synth" ? `合成播放中：${BGM_LABEL[props.scene]}`
              : notice || "載入中…"
            : "BGM 已關；開啟即播囚籠完整循環，選曲與音源在這裡手動換"}
        </span>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--dim)]">
          音量
          <input type="range" min={0.05} max={1} step={0.05} value={volume}
            disabled={source === "bilibili"}
            aria-label="BGM 音量"
            onChange={(ev) => {
              const v = Number(ev.target.value);
              setVolume(v);
              volumeRef.current = v;
              localStorage.setItem("bgm-volume", String(v));
              if (modeRef.current === "audio" && audioRef.current) {
                audioRef.current.volume = Math.min(1, v * current.volFactor);
              }
              const e = engineRef.current;
              if (e && on && modeRef.current === "synth") e.master.gain.linearRampToValueAtTime(v, e.ctx.currentTime + 0.15);
            }}
            className="w-20 accent-[var(--accent)]" />
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="BGM 音源選擇">
        <span className="text-[11px] text-[var(--dim)]">音源</span>
        <button type="button" aria-pressed={source === "apple"} aria-label="音源 Apple 試聽"
          onClick={() => switchSource("apple")}
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${source === "apple"
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          🍎 Apple 試聽 30 秒
        </button>
        <button type="button" aria-pressed={source === "bilibili"} aria-label="音源 B站整首循環"
          onClick={() => switchSource("bilibili")}
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${source === "bilibili"
            ? "bg-[var(--accent)] text-[var(--on-accent)]"
            : "border border-[var(--border)] text-[var(--dim)]"}`}>
          📺 B站整首循環
        </button>
        {source === "bilibili" && (
          <span className="text-[11px] text-[var(--dim)]">整首循環不切歌，音量用系統音量</span>
        )}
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
              : currentId === DEFAULT_TRACK ? "（囚籠完整循環）"
              : "（手動曲目播完回囚籠）"}
          </p>
        </div>
      )}
      {on && notice && mode !== "bilibili" && (
        <p className="mt-1.5 text-[11px] text-[#ff9a8a]">{notice}</p>
      )}
    </div>
  );
}

// ---------- 小層突破動畫（1.5 秒，可跳過） ----------
function BreakthroughOverlay(props: { realmIdx: number; layers: number; power: number; onClose: () => void }) {
  useEffect(() => {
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
      <p className="font-display realm-pop relative mt-3 text-center text-6xl font-black text-[#ffd75e] drop-shadow-[0_0_32px_rgba(255,200,60,0.8)]">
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
  onResolve: (method: TribMethod) => void; onClose: () => void;
}) {
  const pending = props.state.pendingTribulation;
  const result = props.result;
  const kind = result?.kind ?? pending?.kind ?? "雷劫";
  const bolts = result?.bolts ?? pending?.bolts ?? 3;
  const boltName = result?.boltName ?? pending?.boltName ?? "青雷";
  const dangerLabel = result?.dangerLabel ?? pending?.dangerLabel ?? "三道青雷，雷雲初聚";
  const cfg = { icon: TRIB_ICON[kind] ?? "⚡", color: pending?.boltColor ?? "#ffd75e" };
  const [phase, setPhase] = useState<"gather" | "strikes" | "choose">("gather");
  const [strike, setStrike] = useState(0);
  const skippedRef = useRef(false);

  useEffect(() => {
    if (result) return;
    // 道數越多劈越密：三道青雷慢慢劈，九道滅世黑雷連珠炮（都可跳過）
    const gap = bolts <= 3 ? 750 : bolts <= 6 ? 520 : 400;
    const timers = [window.setTimeout(() => {
      if (!skippedRef.current) { setPhase("strikes"); setStrike(1); }
    }, 1000)];
    for (let n = 2; n <= bolts; n++) {
      timers.push(window.setTimeout(() => { if (!skippedRef.current) setStrike(n); }, 1000 + (n - 1) * gap));
    }
    timers.push(window.setTimeout(() => { if (!skippedRef.current) setPhase("choose"); }, 1000 + bolts * gap));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bestArtifact = [...props.state.inventory]
    .filter((i) => isDurableType(i.type) && i.durability > 0)
    .sort((a, b) => effPower(b) - effPower(a))[0];
  const bagPill = props.state.inventory.find((i) => i.type === "丹藥");
  const labels = TRIB_METHOD_LABELS[kind] ?? { hard: "硬扛天雷", artifact: "祭法寶擋劫", pill: "嗑丹渡劫" };
  const toMajor = pending ? Math.floor(pending.toRealmIdx / LAYERS) : 1;
  const methods: { method: TribMethod; icon: string; reward: string }[] = [
    { method: "hard", icon: "💪", reward: kind === "築基試煉"
      ? `不用丹藥硬闖三關，天道築基根基最穩：永久戰力 +${6 + toMajor * 2}%・氣血上限 +${10 + toMajor * 5}，獎勵比丹藥築基更高`
      : `${boltName}淬體：永久戰力 +${6 + toMajor * 2}%・氣血上限 +${10 + toMajor * 5}，戰力漲最兇（獎勵隨兇險放大）` },
    { method: "artifact", icon: "🔮", reward: bestArtifact
      ? `祭「${displayName(bestArtifact)}」擋劫：耗耐久 2（剩 ${Math.max(1, bestArtifact.durability - 2)}/${bestArtifact.maxDurability}，不損毀）・雷紋強化等級 +${toMajor >= 6 ? 2 : 1}・永久戰力 +${2 + toMajor}%`
      : `無法寶可用：系統借護體虛影擋劫・靈石獎勵・永久戰力 +${2 + toMajor}%` },
    { method: "pill", icon: "💊", reward: kind === "築基試煉"
      ? `服「${bagPill?.name ?? "系統贈的築基丹"}」丹藥築基，穩妥過關：壽元 +${30 + toMajor * 20} 年・氣運 +${5 + toMajor * 2}・抽卡券 +1`
      : `嗑「${bagPill?.name ?? "系統贈的渡劫丹"}」：壽元 +${30 + toMajor * 20} 年・氣運 +${5 + toMajor * 2}・抽卡券 +1，活最久` },
  ];

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-[rgba(2,3,8,0.94)] backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={result ? `渡劫成功，突破至${result.targetRealm}` : `${kind}考驗`}>
      {/* 雷雲 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-44 overflow-hidden" aria-hidden>
        {[6, 26, 48, 70, 88].map((left, i) => (
          <div key={i} className="storm-cloud absolute -top-14 h-36 w-56 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(70,80,110,0.95),rgba(10,12,22,0)70%)]"
            style={{ left: `${left - 14}%`, animationDelay: `${i * 0.45}s` }} />
        ))}
      </div>
      {phase === "strikes" && !result && kind !== "築基試煉" && (
        <>
          <div key={`flash-${strike}`} className="trib-flash pointer-events-none absolute inset-0"
            style={{ background: `radial-gradient(ellipse_at_top, ${cfg.color}66, transparent 60%)` }} aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center" aria-hidden>
            <svg key={`bolt-${strike}`} className="bolt-strike h-[46vh] w-24" viewBox="0 0 100 300"
              style={{ filter: `drop-shadow(0 0 18px ${cfg.color})` }}>
              <polygon points="58,0 30,120 48,120 22,300 78,105 56,105 84,0" fill={cfg.color} />
            </svg>
          </div>
        </>
      )}
      {result && (
        <div className="gold-flash pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,215,94,0.5),transparent_65%)]" aria-hidden />
      )}

      <div key={phase === "strikes" ? `shake-${strike}` : "still"}
        className={`relative mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center px-5 py-10 pb-safe ${phase === "strikes" && !result ? "screen-shake" : ""}`}>
        {result ? (
          <>
            <p className="text-6xl" aria-hidden>{cfg.icon}</p>
            <p className="font-display realm-pop mt-3 text-center text-4xl font-black leading-snug text-[#ffd75e] drop-shadow-[0_0_28px_rgba(255,200,60,0.85)]">
              {result.kind === "築基試煉" ? "築基成功" : "渡劫成功"}・{result.targetRealm}
            </p>
            <p className="mt-2 text-center text-sm text-[var(--dim)]">閉關{result.timeLabel}，以「{result.methodLabel}」通過{result.kind}——{result.dangerLabel}（現年 {result.age} 歲）</p>
            <div className="power-surge mt-5 text-center" aria-label={`戰力從 ${formatPower(result.powerBefore)} 漲到 ${formatPower(result.powerAfter)}`}>
              <p className="text-xs tracking-[0.35em] text-[var(--dim)]">⚔️ 戰 力 跳 漲</p>
              <p className="font-display mt-1 text-4xl font-black text-[#ffd75e]">
                {formatPower(result.powerBefore)} → {formatPower(result.powerAfter)}
              </p>
              <p className="mt-1 text-lg font-black text-[var(--jade)]">+{formatPower(result.powerGain)}</p>
            </div>
            <ul className="mt-5 grid w-full gap-1.5" aria-label="渡劫獎勵清單">
              {result.rewards.map((r) => (
                <li key={r} className="rounded-lg bg-[rgba(255,200,60,0.1)] px-3 py-2 text-center text-sm text-[#ffe9a8]">{r}</li>
              ))}
            </ul>
            <button type="button" onClick={props.onClose} aria-label="繼續修仙"
              className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)]">
              繼續修仙
            </button>
          </>
        ) : pending && phase !== "choose" ? (
          <>
            <p className={`${kind === "心魔劫" || kind === "天道注視" ? "eye-pulse" : ""} text-7xl`} aria-hidden>{cfg.icon}</p>
            <p className="font-display mt-4 text-center text-4xl font-black tracking-wide" style={{ color: cfg.color }}>
              {kind}將至
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
              {phase === "gather" ? dangerLabel
                : kind === "築基試煉" ? `第${CN_NUM[strike - 1] ?? strike}關・${["靈力關", "肉身關", "神識關"][strike - 1] ?? "神識關"}`
                : `第${CN_NUM[strike - 1] ?? strike}道${boltName}${strike >= bolts ? "・最兇一道" : ""}`}
              <br />描述再兇險也一定突破，成功即踏入
              <span className="font-black text-[#ffd75e]">{pending.targetRealm}</span>
            </p>
            <div className="mt-5 flex gap-1.5" aria-label={`天雷進度 ${strike}/${bolts}`}>
              {Array.from({ length: bolts }, (_, i) => i + 1).map((n) => (
                <span key={n} className={`h-2.5 w-7 rounded-full ${strike >= n ? "" : "bg-black/60"}`}
                  style={strike >= n ? { backgroundColor: cfg.color, boxShadow: `0 0 12px ${cfg.color}` } : undefined} />
              ))}
            </div>
            <button type="button" aria-label="跳過雷劫動畫"
              onClick={() => { skippedRef.current = true; setStrike(bolts); setPhase("choose"); }}
              className="mt-10 rounded-full border px-5 py-2 text-sm" style={{ borderColor: cfg.color, color: cfg.color }}>
              跳過動畫
            </button>
          </>
        ) : pending ? (
          <>
            <p className="text-5xl" aria-hidden>{cfg.icon}</p>
            <p className="font-display mt-3 text-center text-3xl font-black" style={{ color: cfg.color }}>
              {kind}已至
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[var(--dim)]">
              {dangerLabel}，{kind === "築基試煉" ? "三關已闖完，選築基方式" : `${bolts} 道${boltName}已劈完，選渡劫方式`}——<span className="font-bold text-[var(--jade)]">一定突破，差別只在獎勵</span>。
              <br />成功即突破至<span className="font-black text-[#ffd75e]">{pending.targetRealm}</span>
              {pending.overflow > 0 ? `・溢出修為 ${pending.overflow} 渡後入帳` : ""}
            </p>
            <div className="mt-5 grid w-full gap-2.5">
              {methods.map((m) => (
                <button key={m.method} type="button" disabled={props.resolving}
                  onClick={() => props.onResolve(m.method)}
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
  "【系統】法寶功法靈寵有耐久與等級：重複抽到不堆疊，直接升等補耐久；靈根抽到自動融合。",
  "【系統】戰力看品級：基礎戰力每高一品 x4，成長遞減封頂 +10——寶品滿級 217，仙品 +0 就 320，神品 +0 高達 1280，低品級疊再多也壓不過高品級。",
  "【系統】時間會流逝：打臉數日、閉關秘境數月、渡劫數年，境界越高單集跨度越長，不會化神還十六歲。",
  "【系統】聲望高了，宗門團寵與拍賣撿漏都會找上門。",
  "【系統】戰力隨境界指數膨脹：煉氣百級，渡劫京級，後期戰天戰地戰空氣。",
  "【系統】小突破一集可連破 1-3 層看機緣；跨大境界過考驗，雷越劈越兇（青雷→紫雷→金雷→滅世黑雷），但一定突破。",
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
            第一章她/他就會來羞辱你——之後隔三差五帶外援回來刷臉，每次都被打臉，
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
        className="font-display mt-6 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-60"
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
      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--dim)]" aria-label="開局量測">
        {props.prologueShownMs !== null && `背景故事 ${(props.prologueShownMs / 1000).toFixed(1)} 秒顯示`}
        {ready && Math.max(props.openingReadyMs ?? 0, state.openingGenMs) > 0
          ? `・第一章生成 ${(Math.max(props.openingReadyMs ?? 0, state.openingGenMs) / 1000).toFixed(1)} 秒`
          : "・第一章背景生成中（約 30–45 秒），先讀序章"}
        {ready && (props.prefetchStatus === "ready"
          ? "・第二集也已備好 ✓"
          : props.prefetchStatus === "generating" ? "・第二集背景預生成中…" : "")}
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
          <span className="text-[var(--jade)]">收斂預生成：下一集背景先備好，推進零等待。</span>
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
          className="font-display mt-3 w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.35)] disabled:opacity-50"
        >
          {props.starting ? "系統覺醒中…" : "⚡ 開始修仙，系統覺醒"}
        </button>
        <p className="mt-3 text-center text-xs text-[var(--dim)]">煉氣一層 → 九大境界八十一層 → 渡劫飛升<br />舞台：山村 → 宗門 → 郡城 → 州府 → 上界 → 仙界 → 諸天 → 戰天道、戰虛空</p>
      </section>
    </main>
  );
}

// ---------- 狀態面板 ----------
// ---------- 小丑宿敵卡 ----------
function RivalCard({ state, full }: { state: GameState; full?: boolean }) {
  const r = state.rival;
  if (!r && !state.pastRivals.length) return null;
  const gap = r ? state.realmIdx - r.realmIdx : 0;
  const gapText = !r ? "" : gap > 0
    ? `落後你 ${gap} 層${gap >= 9 ? `（約 ${Math.floor(gap / 9)} 個大境界）` : ""}`
    : gap < 0 ? `暫時領先你 ${-gap} 層` : "與你同層";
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
              {r.faceSlaps === 0
                ? (r.nextReturnTurn <= state.turn + 1 ? "下集正式登場羞辱你" : `約第 ${r.nextReturnTurn} 集登場羞辱你`)
                : `下次約第 ${r.nextReturnTurn} 集帶靠山「${r.nextAid}」回來`}
            </span>
            {full && r.lastReturnTurn > 0 && (
              <span className="rounded-full bg-black/35 px-2 py-0.5 text-[var(--dim)]">上次刷臉：第 {r.lastReturnTurn} 集</span>
            )}
          </div>
          <div className="mt-2" aria-label={`與宿敵境界差距 ${gap} 層`}>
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
        <div className="min-w-0">
          <p className="font-display break-words text-xl font-black leading-snug">
            {state.name}
            <span className="mt-0.5 block text-xs font-normal text-[var(--dim)]">{state.origin}</span>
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
        <div className="shrink-0 text-right">
          <p className="text-xs text-[var(--dim)]">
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
        <div className="relative shrink-0 text-right" aria-label={`戰力 ${formatPower(powerOf(state))}`}>
          <p className="text-[11px] tracking-widest text-[var(--dim)]">⚔️ 戰力</p>
          <p className="font-display text-3xl font-black leading-tight text-[#ffd75e] drop-shadow-[0_0_16px_rgba(255,200,60,0.55)]">
            {formatPower(powerOf(state))}
          </p>
          {state.lastDelta && state.lastDelta.powerGain > 0 && state.status === "playing" && (
            <span key={`${state.turn}-${state.lastDelta.powerGain}`}
              className="power-float pointer-events-none absolute right-0 top-full whitespace-nowrap text-sm font-black text-[var(--jade)]">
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
              : (state.realmIdx + 1) % LAYERS === 0 || state.realmIdx + 1 >= REALMS.length * LAYERS
                ? state.realmIdx + 1 === LAYERS
                  ? `距築基試煉還差 ${CULT_THRESHOLD - state.cultivation} 修為（滿格觸發築基三關，不扛雷）`
                  : `距雷劫還差 ${CULT_THRESHOLD - state.cultivation} 修為（滿格觸發跨大境界考驗）`
                : `距下一層（${realmName(state.realmIdx + 1)}）還差 ${CULT_THRESHOLD - state.cultivation} 修為`}
          </span>
          <span>修為 {state.cultivation}/{CULT_THRESHOLD}</span>
        </p>
        {state.cultivationPool > 0 && (
          <p className="mt-1 rounded-lg bg-[rgba(63,216,199,0.1)] px-2 py-1 text-xs text-[var(--jade)]" aria-label={`修為池 ${state.cultivationPool}`}>
            🏺 修為池 {state.cultivationPool}：丹藥修為先入池，推進劇情結算時釋放（每集最多破 3 層，跨大境界先過考驗），戰前準備嗑丹不直接跳境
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
// 附加條件長字串只抽名稱顯示，完整效果收進摺疊，避免大膠囊擁擠
function prepNames(text: string): string[] {
  const body = text.replace(/^附加條件：/, "");
  const segs: string[] = [];
  let depth = 0; let cur = "";
  for (const ch of body) {
    if (ch === "（" || ch === "「") depth += 1;
    if (ch === "）" || ch === "」") depth = Math.max(0, depth - 1);
    if (ch === "、" && depth === 0) { segs.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) segs.push(cur);
  return segs.map((seg) => {
    const drawn = seg.match(/新抽到的「([^」]+)」/);
    if (drawn?.[1]) return `${drawn[1]}（新抽）`;
    return (seg.split("（")[0] ?? seg).trim();
  }).filter(Boolean);
}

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
        {prep.map((r) => (
          <div key={r} className="mt-2 rounded-xl border border-[rgba(63,216,199,0.35)] bg-[rgba(63,216,199,0.06)] px-3 py-2.5">
            <p className="text-[11px] font-bold text-[var(--jade)]">📋 附加條件已兌現</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {prepNames(r).map((n) => (
                <span key={n} className="rounded-md bg-black/35 px-2 py-1 text-xs font-medium text-[#c9f5ee]">{n}</span>
              ))}
            </div>
            <details className="mt-1.5">
              <summary className="cursor-pointer text-[11px] text-[var(--dim)]">看完整效果</summary>
              <p className="mt-1 break-words text-xs leading-relaxed text-[var(--dim)]">{r}</p>
            </details>
          </div>
        ))}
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
        <div className="mt-3 rounded-xl border border-[rgba(63,216,199,0.35)] bg-[rgba(63,216,199,0.06)] px-3 py-2 text-[11px] leading-relaxed text-[var(--dim)]"
          aria-label="預生成量測">
          <span className="font-black text-[var(--jade)]">收斂預生成</span>
          {(() => {
            const waitMs = props.lastElapsed ?? (state.lastWaitMs > 0 ? state.lastWaitMs : null);
            const total = state.pregenHits + state.pregenMisses;
            const parts: string[] = [];
            if (waitMs !== null) {
              parts.push(`本集等待 ${(waitMs / 1000).toFixed(1)} 秒${state.lastPregenHit === true ? "（預生成命中）" : state.lastPregenHit === false ? "（即時生成）" : ""}`);
            }
            if (total > 0) parts.push(`預生成命中 ${state.pregenHits}/${total}（${Math.round((state.pregenHits / total) * 100)}%）`);
            if (state.waitHistoryMs.length >= 3) parts.push(`等待中位數 ${(medianMs(state.waitHistoryMs) / 1000).toFixed(1)} 秒`);
            if (state.pregenGenHistoryMs.length >= 3) parts.push(`背景生成中位數 ${(medianMs(state.pregenGenHistoryMs) / 1000).toFixed(1)} 秒`);
            parts.push(props.prefetchStatus === "ready" ? "下一集已備好 ✓" : props.prefetchStatus === "generating" ? "下一集背景推演中…" : "下一集待推演");
            return <span>・{parts.join("・")}</span>;
          })()}
        </div>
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
                <span className="block text-xs font-bold opacity-80">💎 {tenCost}</span>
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
                <span className="block text-xs font-bold opacity-80">🎟 9</span>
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
        <p className="mt-0.5 text-xs text-[var(--dim)]">符籙消耗一張；法寶/功法/靈寵祭出扣 1 點耐久，歸零損毀（背包可修復）。丹藥已自動服用、靈根已自動融合常駐生效，都不用在這裡選。共 {state.inventory.length} 件，先顯示最有用的 {visiblePrepItems.length} 件。</p>
        {state.inventory.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">背包是空的，先抽卡或逛商城。</p>
        ) : (
          <div className="mt-2.5 grid gap-2">
            {visiblePrepItems.map((item) => {
              const selected = props.prepItemIds.includes(item.id);
              const consumable = item.type === "丹藥" || item.type === "符籙" || item.type === "消耗品";
              return (
                <button key={item.id} type="button" aria-pressed={selected}
                  aria-label={`${selected ? "取消使用" : "使用"}${item.name}`}
                  onClick={() => props.onToggleItem(item.id)}
                  className={`rounded-xl border p-3 text-left ${selected ? "border-[var(--jade)] bg-[rgba(63,216,199,0.1)]" : "border-[var(--border)] bg-black/25"}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold">{selected ? "✅ " : ""}{displayName(item)}{!isDurableType(item.type) && item.type !== "體質" && item.count > 1 ? ` x${item.count}` : ""}</span>
                    <span className="shrink-0 text-[11px] text-[var(--dim)]">{item.rarity}・{item.type}{isUniqueItem(item) ? "・唯一" : ""}・{consumable ? "消耗" : `祭出扣耐久・戰力 ${effPower(item)}`}</span>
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
            className="font-display pointer-events-auto w-full rounded-xl bg-[var(--accent)] py-4 text-xl font-black tracking-widest text-[var(--on-accent)] shadow-[0_0_28px_rgba(232,182,76,0.4)] disabled:opacity-50">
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
      <div className="sys-frame notice-in max-h-[86vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-4 pb-safe sm:rounded-3xl"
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
                {summary.poolGain > 0 ? `・修為池 +${summary.poolGain}` : ""}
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
    s + (isDurableType(i.type) || i.type === "體質" ? effPower(i) : 0), 0);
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
            const low = item.rarity === "靈品";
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
                  <span className="shrink-0 rounded-md bg-black/40 px-2 py-1 text-[11px] text-[var(--dim)]">
                    戰力 {effPower(item)}{item.level > 0 ? `（基礎 ${item.power}）` : ""}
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
                      🔧 修復耐久（💎 {repairCostOf(state, item)}）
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
  if (!log.length) return <p className="mt-8 text-center text-sm text-[var(--dim)]">尚無劇情紀錄。</p>;
  return (
    <section className="mt-4" aria-label="劇情紀錄">
      <p className="font-display text-lg font-black">🗂 劇情紀錄</p>
      <RivalCard state={state} full />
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
          className="font-display mt-3 w-full rounded-xl bg-[var(--accent)] py-4 text-lg font-black tracking-widest text-[var(--on-accent)]">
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

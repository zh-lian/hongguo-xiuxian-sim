import { useEffect, useRef, useState } from "react";

// ---------- 全域聲光層：WebAudio 合成音效＋震動＋數字滾動 ----------
// 不嵌入任何音檔：按鈕/過場/落錘/錢幣/切石/雷聲全即時合成，跟 BGM 同路線。
// 分級不吵：一般按鈕極輕 tap、切頁/選項中輕、關鍵時刻（突破/渡劫/登場/抽到仙神）
// 才有專屬音並 duck BGM 讓位。音效開關存 localStorage（預設開），主畫面可切換，
// 第一次使用者手勢才建立 AudioContext。
// 固定混音（無音量滑桿，只留開關）：音效主增益固定壓過 BGM（BGM 固定 0.2，
// 見 App.tsx BgmControl），關鍵音再 duck BGM 至 1/4；主增益後串壓縮器防疊音爆音。
const SFX_FIXED_GAIN = 0.42;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

export const sfxMuted = () => localStorage.getItem("sfx-on") === "0";
export function setSfxMuted(muted: boolean) {
  localStorage.setItem("sfx-on", muted ? "0" : "1");
  // 多個開關實例（主畫面/演出彈窗）同步狀態
  window.dispatchEvent(new CustomEvent("sfx-toggle", { detail: muted }));
}

// 關鍵音效 duck BGM：通知 BgmControl 把背景音樂壓到約 1/4，ms 後恢復
export function duckBgm(ms = 1600) {
  if (sfxMuted()) return;
  window.dispatchEvent(new CustomEvent("sfx-duck", { detail: { ms } }));
}

function ensureCtx(): AudioContext | null {
  if (sfxMuted()) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = SFX_FIXED_GAIN;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.knee.value = 18;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.18;
      master.connect(limiter).connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
  const ac = ensureCtx();
  if (!ac || !master) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, vol: number, filterFreq: number, type: BiquadFilterType = "lowpass", delay = 0, slideTo?: number) {
  const ac = ensureCtx();
  if (!ac || !master) return;
  const t0 = ac.currentTime + delay;
  const len = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(filterFreq, t0);
  if (slideTo) filter.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
}

export const sfx = {
  // 一般按鈕：極輕一聲，連點不吵
  tap: () => tone(1250, 0.045, "sine", 0.1, 980),
  // 切分頁：柔和雙音，像翻頁
  tab: () => { tone(740, 0.07, "sine", 0.16); tone(988, 0.09, "sine", 0.14, undefined, 0.05); },
  // 選劇情選項：定音一錘（輕版落錘）
  select: () => { tone(587, 0.12, "triangle", 0.32); tone(880, 0.16, "triangle", 0.3, undefined, 0.07); },
  // 推進下一集：破空＋鐘聲
  advance: () => {
    noise(0.35, 0.22, 900, "bandpass", 0, 2600);
    tone(784, 0.4, "sine", 0.3, undefined, 0.1);
    tone(1174, 0.5, "sine", 0.22, undefined, 0.2);
  },
  // 新一集抵達：系統叮聲
  episode: () => { tone(1318, 0.28, "sine", 0.3); tone(1760, 0.36, "sine", 0.2, undefined, 0.1); },
  // 抽卡啟動：洗牌沙沙＋上升音
  draw: () => {
    for (let i = 0; i < 4; i++) noise(0.07, 0.2, 4200, "highpass", i * 0.06);
    tone(523, 0.3, "triangle", 0.28, 1046, 0.18);
  },
  // 一般成功（買/用/領獎）：輕快上行
  success: () => { tone(784, 0.12, "triangle", 0.3); tone(1046, 0.18, "triangle", 0.28, undefined, 0.08); },
  // 失敗/不足：低沉兩聲，不刺耳
  error: () => { tone(330, 0.16, "triangle", 0.3, 262); tone(262, 0.22, "triangle", 0.28, 196, 0.13); },
  // 警示（放棄確認等）：短促低音
  warn: () => tone(220, 0.2, "sawtooth", 0.16, 185),
  // 彈窗開/關
  open: () => tone(660, 0.1, "sine", 0.2, 880),
  close: () => tone(660, 0.09, "sine", 0.16, 494),
  // 小層突破：靈氣匯聚上行＋鐘鳴，duck BGM
  breakthrough: () => {
    duckBgm(1900);
    tone(440, 0.7, "sine", 0.3, 1320);
    [880, 1174, 1568, 2093].forEach((f, i) => tone(f, 0.55, "triangle", 0.42, undefined, 0.22 + i * 0.13));
    noise(0.8, 0.16, 6000, "highpass", 0.2);
  },
  click: () => tone(880, 0.07, "sine", 0.35),
  bid: () => { tone(660, 0.12, "triangle", 0.6); tone(990, 0.16, "triangle", 0.5, undefined, 0.07); },
  rivalBid: () => { tone(392, 0.16, "sawtooth", 0.22, 330); tone(523, 0.14, "triangle", 0.4, undefined, 0.08); },
  coin: () => {
    for (let i = 0; i < 5; i++) tone(1500 + Math.random() * 900, 0.09, "square", 0.12, undefined, i * 0.055);
  },
  hammer: () => {
    duckBgm(900);
    noise(0.16, 0.9, 900, "lowpass");
    tone(140, 0.28, "sine", 0.9, 70);
    tone(2200, 0.05, "square", 0.08);
  },
  crowd: () => {
    noise(0.7, 0.32, 1200, "bandpass", 0, 700);
    for (let i = 0; i < 4; i++) tone(500 + Math.random() * 500, 0.22, "sine", 0.1, 800 + Math.random() * 400, i * 0.09);
  },
  ambush: () => {
    tone(196, 0.5, "sawtooth", 0.35, 392);
    noise(0.4, 0.4, 2000, "highpass");
    tone(1046, 0.3, "square", 0.18, undefined, 0.12);
  },
  cut: () => noise(0.9, 0.5, 3200, "bandpass", 0, 900),
  crack: () => {
    noise(0.28, 0.85, 2600, "highpass");
    tone(180, 0.35, "sine", 0.7, 60, 0.03);
    for (let i = 0; i < 3; i++) noise(0.08, 0.4, 4000, "highpass", 0.1 + i * 0.09);
  },
  reveal: () => {
    duckBgm(1800);
    [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.4, "triangle", 0.5, undefined, i * 0.11));
    sfx.coin();
  },
  bust: () => { tone(330, 0.5, "triangle", 0.5, 165); noise(0.5, 0.25, 500); },
  thunder: () => {
    duckBgm(1400);
    noise(1.1, 1, 3800, "lowpass", 0, 120);
    tone(90, 1, "sine", 0.9, 40);
    noise(0.18, 0.7, 6000, "highpass");
  },
  charge: (durSec: number) => tone(220, durSec, "sine", 0.28, 880),
  perfect: () => {
    [880, 1174, 1568].forEach((f, i) => tone(f, 0.35, "sine", 0.55, undefined, i * 0.07));
    noise(0.35, 0.3, 5000, "highpass");
  },
  good: () => { tone(784, 0.25, "sine", 0.5); tone(1046, 0.3, "sine", 0.45, undefined, 0.09); },
  partial: () => tone(440, 0.35, "triangle", 0.5, 330),
  fanfare: () => {
    duckBgm(2600);
    [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.7, "triangle", 0.55, undefined, i * 0.16));
    tone(1318, 1.1, "sine", 0.5, undefined, 0.85);
    noise(1.2, 0.18, 6000, "highpass", 0.2);
  },
  stamp: () => {
    noise(0.14, 0.9, 700);
    tone(110, 0.4, "sine", 0.95, 55);
  },
  heartbeat: () => { tone(65, 0.16, "sine", 0.9, 50); tone(65, 0.14, "sine", 0.7, 50, 0.22); },
};

export function vibrate(pattern: number | number[]) {
  if (sfxMuted()) return;
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    navigator.vibrate?.(pattern);
  } catch { /* 不支援震動的裝置靜默 */ }
}

// 數字滾動：值變化時從舊值 ease-out 滾到新值（價格/戰力/結算金額）
export function AnimatedNumber(props: {
  value: number;
  format?: (v: number) => string;
  durationMs?: number;
  className?: string;
}) {
  const [shown, setShown] = useState(props.value);
  const fromRef = useRef(props.value);
  const rafRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    const to = props.value;
    if (from === to) { setShown(to); return; }
    const dur = props.durationMs ?? 650;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = from + (to - from) * eased;
      setShown(v);
      fromRef.current = v;
      if (p < 1) rafRef.current = requestAnimationFrame(tick);
      else fromRef.current = to;
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [props.value, props.durationMs]);
  const format = props.format ?? ((v: number) => `${Math.round(v).toLocaleString("zh-TW")}`);
  return <span className={props.className}>{format(shown)}</span>;
}

// 音效開關（主畫面＋各演出共用同一狀態，localStorage 持久、事件同步）
export function SfxToggle() {
  const [muted, setMuted] = useState(sfxMuted);
  useEffect(() => {
    const onToggle = (ev: Event) => setMuted(Boolean((ev as CustomEvent<boolean>).detail));
    window.addEventListener("sfx-toggle", onToggle);
    return () => window.removeEventListener("sfx-toggle", onToggle);
  }, []);
  return (
    <button type="button" data-sfx="none" aria-pressed={!muted}
      aria-label={muted ? "開啟音效與震動" : "關閉音效與震動"}
      onClick={() => {
        const next = !muted;
        setSfxMuted(next);
        setMuted(next);
        if (!next) sfx.coin();
      }}
      className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)]">
      {muted ? "🔇 音效關" : "🔊 音效開"}
    </button>
  );
}

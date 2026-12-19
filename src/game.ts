import {
  AUDIO_DEFAULTS,
  createAudio,
  DEFAULT_TRACK,
  TRACK_IDS,
  trackCredit,
  trackName,
} from './audio';
import type { SfxName } from './audio/types';
import { isBoss } from './game/balance';
import { setMobAppearSpeed, validSpeed } from './game/debug-speed';
import { formatNumber } from './game/format';
import { grantWorldReward, markSeen } from './game/items';
import {
  choosePick,
  companionClick,
  createState,
  forcePickOffer,
  heroDamage,
  heroDps,
  heroMaxHp,
  heroMaxMana,
  setAutoAdvance,
  stageSwitchTarget,
  switchStage,
  update,
  type GameEvent,
  type GameState,
} from './game/state';
import { Loop } from './loop';
import { SceneRenderer, sceneContent } from './render/scene';
import { SpriteCache } from './render/sprites';
import { computeView, type View } from './render/view';
import {
  clearSave,
  loadSave,
  readSavePreview,
  toSaveData,
  validateSaveData,
  writeSave,
  type AudioSettings,
  type SaveData,
} from './save';
import { takeSaveLink } from './save-link';
import { SfxMixer } from './sfx-mixer';
import { coinSpin, icons, type SpriteDef } from './sprites';
import { STYLES } from './styles';
import { createBrowserTabGuard, TAB_LOCK_STYLES } from './tab-guard';
import { buildPalette, resolveTheme, type Palette, type ThemeMode } from './theme';
import { createShow, setFlag } from './ui/dom';
import { createMenu, MENU_STYLES } from './ui/menu';
import { Dialogs, MODAL_STYLES } from './ui/modal';
import { createSoundPanel, SOUND_STYLES } from './ui/sound';
import { createDebugPanel, type DebugPanel } from './ui/debug';
import { createStatsWindow, STATS_STYLES } from './ui/stats';
import { createPickPanel, PICK_STYLES } from './ui/pick';
import { ASCEND_STYLES, createAscendConfirm } from './ui/ascend';
import { ascend } from './game/ascend';
import { createToast, GEAR_STYLES, refreshNewItemFlag } from './ui/gear';
import { RAINBOW_STYLES } from './ui/rainbow';
import { createMotion } from './motion';
import { createNowPlaying, NOW_PLAYING_STYLES } from './ui/now-playing';
import { createQuest, QUEST_STYLES } from './ui/quest';

export type GameOptions = {
  saveKey: string;
  theme: ThemeMode;
  debug: boolean;
};

export type GameHandle = {
  setTheme(mode: ThemeMode): void;
  destroy(): void;
};

const AUTOSAVE_MS = 5000;
/** CSS px kept free at the top of the canvas for the HUD. */
const HUD_HEIGHT = 64;
/** Below this box width the HUD buttons stack down the right edge and the scene goes compact. */
const COMPACT_WIDTH = 768;
/** CSS px the stacked HUD column takes on compact boxes (4 × 44 px buttons + gaps). */
const COMPACT_HUD_HEIGHT = 200;
/** CSS px kept free at the bottom on compact boxes for the AUTO toggle and the debugger. */
const COMPACT_BOTTOM = 64;
/** Music switch order; '' = off. */
const TRACK_CYCLE = [...TRACK_IDS, ''];

const HTML = `
  <div class="box" part="box">
    <canvas aria-hidden="true"></canvas>
    <div class="hud">
      <div class="hud-left">
        <button class="hp" type="button" data-act="stats" aria-haspopup="dialog" aria-label="Hero stats" title="Hero HP · click for stats">
          <img class="hero-icon" width="24" height="24" alt="" />
          <span class="bar"><span class="bar-fill"></span></span>
          <span class="hp-text"></span>
        </button>
        <div class="mana" title="Mana · the crow returns 1 per click">
          <span class="mana-icon" aria-hidden="true"></span>
          <span class="bar"><span class="bar-fill"></span></span>
          <span class="mana-text"></span>
        </div>
        <div class="coins" title="Coins"><img class="coin-icon" width="16" height="16" alt="" /><span class="coin-text"></span></div>
      </div>
      <div class="hud-center">
        <button class="stage-btn" type="button" data-act="stage-prev" aria-label="Previous stage" title="Previous stage">◀</button>
        <span class="stage"></span>
        <button class="stage-btn" type="button" data-act="stage-next" aria-label="Next stage" title="Next stage">▶</button>
      </div>
      <div class="hud-right">
        <button class="icon-btn" type="button" data-act="pause" aria-label="Pause"><img width="24" height="24" alt="" /></button>
        <button class="icon-btn" type="button" data-act="music"><img width="24" height="24" alt="" /></button>
        <button class="icon-btn" type="button" data-act="sound" aria-label="Sound settings" aria-haspopup="dialog"><img width="24" height="24" alt="" /></button>
        <button class="icon-btn" type="button" data-act="menu" aria-label="Menu" aria-haspopup="dialog"><img width="24" height="24" alt="" /><span class="new-flag" hidden></span></button>
      </div>
    </div>
    <button class="auto-btn toggle" type="button" data-act="auto" title="Auto-advance: go to the next stage after a win"></button>
    <div class="overlay"><button class="start" type="button">Start</button></div>
    <div class="overlay tab-lock" role="alert" hidden><p>The game is open in another tab</p><button class="start" type="button" data-act="take-over">Play here</button></div>
  </div>`;

/**
 * Wires one game instance into a shadow root: DOM, canvas sizing, theme,
 * HUD, menu, audio, save, loop and pause rules. Game rules live in `game/`.
 */
export function createGame(root: ShadowRoot, host: HTMLElement, opts: GameOptions): GameHandle {
  root.innerHTML = `<style>${STYLES}${MODAL_STYLES}${MENU_STYLES}${SOUND_STYLES}${RAINBOW_STYLES}${GEAR_STYLES}${STATS_STYLES}${ASCEND_STYLES}${PICK_STYLES}${NOW_PLAYING_STYLES}${QUEST_STYLES}${TAB_LOCK_STYLES}</style>${HTML}`;
  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const box = $('.box');
  const canvas = $<HTMLCanvasElement>('canvas');
  const overlay = $('.overlay');
  const startButton = $<HTMLButtonElement>('.start');
  const menuButton = $<HTMLButtonElement>('[data-act="menu"]');
  const soundButton = $<HTMLButtonElement>('[data-act="sound"]');
  const statsButton = $<HTMLButtonElement>('[data-act="stats"]');
  const autoButton = $<HTMLButtonElement>('[data-act="auto"]');
  const prevStageButton = $<HTMLButtonElement>('[data-act="stage-prev"]');
  const nextStageButton = $<HTMLButtonElement>('[data-act="stage-next"]');
  const pauseButton = $<HTMLButtonElement>('[data-act="pause"]');
  const musicButton = $<HTMLButtonElement>('[data-act="music"]');
  const ctx = canvas.getContext('2d')!;

  const storage = safeLocalStorage();
  const preview = readSavePreview(storage, opts.saveKey);
  const { saved, status: loadStatus } = loadSave(storage, opts.saveKey);
  // TODO(save notice): show this in the UI. Until then, log it.
  if (loadStatus === 'backup') console.warn('[afk] Save was damaged; loaded the backup.');
  if (loadStatus === 'reset') console.warn('[afk] Save and backup were damaged; new game.');
  if (preview?.stage) startButton.textContent = `Continue · ${preview.stage}`;
  // Only one tab runs and writes the save; the others show `.tab-lock`.
  const tabGuard = createBrowserTabGuard(opts.saveKey, storage);

  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  let themeMode = opts.theme;
  let palette: Palette = currentPalette();
  const sprites = new SpriteCache(palette);
  // Animations setting (On by default, even when the OS asks for reduced motion).
  const motion = createMotion(box, saved?.settings.motion);
  const scene = new SceneRenderer(motion.reduced);
  let state: GameState = createState(saved?.progress);
  let view: View = computeView(1, 1, 1, sceneContent());
  let debugPanel: DebugPanel | null = null;
  let started = false;
  let paused = false;
  let onScreen = true;
  let fpsFrames = 0;
  let fpsTime = performance.now();
  let fps = 0;

  const audioSettings: AudioSettings = {
    muted: saved?.audio.muted ?? AUDIO_DEFAULTS.muted,
    track: TRACK_CYCLE.includes(saved?.audio.track ?? '-') ? saved!.audio.track! : DEFAULT_TRACK,
    musicVolume: saved?.audio.musicVolume ?? AUDIO_DEFAULTS.musicVolume,
    sfxVolume: saved?.audio.sfxVolume ?? AUDIO_DEFAULTS.sfxVolume,
  };
  const audio = createAudio();
  audio.setMuted(audioSettings.muted);
  audio.setTrack(audioSettings.track);
  audio.setMusicVolume(audioSettings.musicVolume);
  audio.setSfxVolume(audioSettings.sfxVolume);
  const mixer = new SfxMixer();
  let pendingSfx: SfxName[] = [];

  // ── Dialogs (menu modal, sound popover): one open at a time ──────────────

  const dialogs = new Dialogs(root, box);
  // Closing the menu marks the accessories it showed as seen (the "new" marks and the button badge go away).
  dialogs.onClose = (el) => {
    if (el !== menu.el) return;
    const ids = menu.takeShownItems();
    if (ids.length) act((s) => markSeen(s, ids));
  };
  const saveLink = takeSaveLink(location, history);
  const menu = createMenu({
    act,
    iconUrl,
    // The confirm dialog takes the menu's place (one dialog at a time); No/Yes bring the menu back.
    // Deferred: this runs inside the menu's click, and the box's click handler (Dialogs) would
    // otherwise see that click as "outside" the new dialog and close it again.
    confirmAscend: () =>
      setTimeout(() => dialogs.open(ascendConfirm.el, menuButton, ascendConfirm.noButton), 0),
    save: {
      read: saveData,
      apply: importSave,
      tracks: TRACK_CYCLE,
      link: saveLink,
    },
    motion: {
      get: motion.get,
      toggle() {
        motion.set(motion.reduced() ? 'on' : 'reduced');
        menu.refreshSettings();
        if (!loop.running) draw();
        saveNow();
      },
    },
  });
  const sound = createSoundPanel(
    {
      toggleMute() {
        audioSettings.muted = !audioSettings.muted;
        audio.setMuted(audioSettings.muted);
        refreshAudioButtons();
        saveNow();
      },
      setVolume(key, value) {
        audioSettings[key] = value;
        if (key === 'musicVolume') audio.setMusicVolume(value);
        else audio.setSfxVolume(value);
      },
      commit: saveNow,
      credit: trackCredit,
    },
    audioSettings,
  );
  const stats = createStatsWindow();
  const pick = createPickPanel();
  const ascendConfirm = createAscendConfirm();
  autoButton.before(menu.el, sound.el, stats.el, ascendConfirm.el, pick.el);
  const toast = createToast(box, { iconUrl });
  const quest = createQuest(box, menuButton, menu.el);
  const noteEl = document.createElement('div');
  noteEl.className = 'now-playing';
  noteEl.setAttribute('role', 'status');
  box.append(noteEl);
  const nowPlaying = createNowPlaying(noteEl);
  /** "♪ title by author" for a few seconds; called when the music starts or the track is switched. */
  const announceTrack = () =>
    nowPlaying.announce(audioSettings.muted ? undefined : trackCredit(audioSettings.track));
  if (saveLink) {
    // A `#save=` link: open Help on the import preview, above the Start overlay.
    menu.el.style.zIndex = '4';
    menu.select('help');
    menu.refresh(state);
    dialogs.open(menu.el, menuButton, menu.focusTarget);
    menu.el.querySelector('.save-msg')?.scrollIntoView({ block: 'center' });
  }

  // Debug only (the debugger's Speed section): game clock multiplier, ×1 unless set.
  let debugGameSpeed = 1;
  const loop = new Loop(
    (dt) => {
      state = update(state, dt);
      handleEvents(state.events);
    },
    draw,
    () => debugGameSpeed,
  );

  function handleEvents(events: readonly GameEvent[]): void {
    let save = false;
    for (const e of events) {
      if (e.type === 'sfx') pendingSfx.push(e.name);
      else if (e.type === 'save') save = true;
      else if (e.type === 'item') toast.show(e.item, e.soldFor, e.reward);
    }
    scene.onEvents(state, events, view);
    syncPick();
    if (save) saveNow();
  }

  /**
   * Shows the "Choose a skill" panel while an offer is open and hides it
   * after the pick. It is a locked dialog, so it also takes the place of any
   * dialog that was open (the menu can be reopened after choosing).
   */
  function syncPick(): void {
    if (state.pick) {
      if (!started || !tabGuard.owner) return;
      pick.refresh(state);
      if (!dialogs.isOpen(pick.el)) dialogs.open(pick.el, autoButton, pick.focusTarget());
    } else if (dialogs.isOpen(pick.el)) {
      dialogs.close();
      pick.refresh(state);
    }
  }

  /** Applies a pure action; ignored when the action didn't change anything. */
  function act(fn: (s: GameState) => GameState): void {
    const next = fn(state);
    if (next === state) return;
    state = next;
    handleEvents(state.events);
    refreshUi();
    if (!loop.running) draw();
  }

  /** Back to Shop → Ascend (after answering the confirm dialog). */
  function openAscendMenu(): void {
    menu.select('shop');
    menu.selectSub('shop', 'ascend');
    menu.refresh(state);
    dialogs.open(menu.el, menuButton, menu.focusTarget);
  }

  function saveNow(): void {
    if (!started || !tabGuard.owner) return;
    writeSave(storage, opts.saveKey, saveData());
  }

  // ── Theme & sizing ───────────────────────────────────────────────────────

  function currentPalette(): Palette {
    const theme = resolveTheme(themeMode, document.documentElement.classList, colorScheme.matches);
    const style = getComputedStyle(host);
    return buildPalette(theme, (name) => style.getPropertyValue(name));
  }

  function applyTheme(): void {
    palette = currentPalette();
    sprites.setPalette(palette);
    for (const [k, v] of Object.entries(palette)) box.style.setProperty(`--_${k}`, v);
    $<HTMLImageElement>('.coin-icon').src = iconUrl(coinSpin);
    $<HTMLImageElement>('.hero-icon').src = iconUrl(icons.hero);
    menu.refreshIcons();
    menuButton.querySelector('img')!.src = iconUrl(icons.menu);
    refreshPauseButton();
    refreshAudioButtons();
    if (!loop.running) draw();
  }

  /** Everything the game saves right now. */
  function saveData(): SaveData {
    return toSaveData(state, audioSettings, __VERSION__, { motion: motion.get() });
  }

  function iconUrl(def: SpriteDef): string {
    return sprites.frame(def, 0).toDataURL();
  }

  function resize(): void {
    // Inside the border: the canvas fills the padding box.
    const compact = box.clientWidth < COMPACT_WIDTH;
    view = computeView(
      box.clientWidth,
      box.clientHeight,
      window.devicePixelRatio || 1,
      sceneContent(compact),
      compact ? COMPACT_HUD_HEIGHT : HUD_HEIGHT,
      compact ? COMPACT_BOTTOM : 0,
    );
    if (canvas.width !== view.pxWidth) canvas.width = view.pxWidth;
    if (canvas.height !== view.pxHeight) canvas.height = view.pxHeight;
    // Resizing clears the canvas, so repaint even when paused.
    draw();
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  function draw(): void {
    if (pendingSfx.length) {
      for (const name of mixer.mix(pendingSfx, performance.now() / 1000)) audio.play(name);
      pendingSfx = [];
    }
    scene.draw(ctx, state, view, palette, sprites);
    refreshHud();
    if (dialogs.isOpen(menu.el)) menu.refresh(state);
    if (dialogs.isOpen(stats.el)) stats.refresh(state);
    if (opts.debug) drawDebug();
  }

  const show = createShow();

  function refreshHud(): void {
    const hp = state.duel.heroHp;
    const maxHp = heroMaxHp(state);
    const fill = $('.bar-fill');
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    fill.style.width = `${pct}%`;
    fill.classList.toggle('low', pct < 30);
    show($('.hp-text'), `${hp}/${maxHp}`);
    const maxMana = heroMaxMana(state);
    $('.mana .bar-fill').style.width =
      `${Math.max(0, Math.min(100, (state.mana / maxMana) * 100))}%`;
    show($('.mana-text'), `${state.mana}/${maxMana}`);
    show($('.coin-text'), formatNumber(state.coins));
    const stage = $('.stage');
    show(stage, `${isBoss(state.stage) ? 'BOSS' : 'STAGE'} ${state.world}.${state.stage}`);
    stage.classList.toggle('boss', isBoss(state.stage));
    setFlag(prevStageButton, 'disabled', !stageSwitchTarget(state, 'prev'));
    setFlag(nextStageButton, 'disabled', !stageSwitchTarget(state, 'next'));
    quest.refresh(state);
    refreshNewItemFlag(menuButton, $('.new-flag'), state.items);
    show(autoButton, state.autoAdvance ? 'AUTO ON' : 'AUTO OFF');
    autoButton.setAttribute('aria-pressed', String(state.autoAdvance));
  }

  function refreshUi(): void {
    syncPick();
    refreshHud();
    if (dialogs.isOpen(menu.el)) menu.refresh(state);
    if (dialogs.isOpen(stats.el)) stats.refresh(state);
  }

  function refreshPauseButton(): void {
    pauseButton.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    pauseButton.querySelector('img')!.src = iconUrl(paused ? icons.play : icons.pause);
  }

  function refreshAudioButtons(): void {
    const label = `Music: ${trackName(audioSettings.track)} (click to switch)`;
    musicButton.setAttribute('aria-label', label);
    show(musicButton, label, 'title');
    musicButton.querySelector('img')!.src = iconUrl(
      audioSettings.track ? icons.music : icons.musicOff,
    );
    const soundLabel = `Sound settings (${audioSettings.muted ? 'muted' : 'on'})`;
    soundButton.setAttribute('aria-label', soundLabel);
    show(soundButton, soundLabel, 'title');
    soundButton.querySelector('img')!.src = iconUrl(audioSettings.muted ? icons.sfxOff : icons.sfx);
    sound.refresh(audioSettings);
  }

  function drawDebug(): void {
    fpsFrames++;
    const now = performance.now();
    if (now - fpsTime >= 500) {
      fps = Math.round((fpsFrames * 1000) / (now - fpsTime));
      fpsFrames = 0;
      fpsTime = now;
    }
    const d = state.duel;
    debugPanel?.setStats(
      `v${__VERSION__} ${loop.running ? 'running' : 'paused'} fps ${fps} scale ${view.scale}\n` +
        `${d.phase} t${d.tick} hero ${d.heroHp} mob ${d.mob.hp}/${d.mob.maxHp} ` +
        `dmg ${heroDamage(state)} vs ${d.mob.damage}
` +
        `dps ${formatNumber(heroDps(state))} max ${formatNumber(state.maxDps)} ascends ${state.ascends}`,
    );
  }

  // ── Debugger (bottom-left, `debug` attribute or ?afkdebug) ───────────────

  function debugApply(data: unknown): string[] | null {
    const result = validateSaveData(data, TRACK_CYCLE);
    if (!result.ok) return result.errors;
    state = createState(result.progress);
    Object.assign(audioSettings, result.audio);
    motion.set(result.settings.motion);
    menu.refreshSettings();
    audio.setMuted(audioSettings.muted);
    audio.setTrack(audioSettings.track);
    audio.setMusicVolume(audioSettings.musicVolume);
    audio.setSfxVolume(audioSettings.sfxVolume);
    refreshAudioButtons();
    writeSave(storage, opts.saveKey, saveData());
    if (!started) startButton.textContent = `Continue · ${state.world}.${state.stage}`;
    refreshUi();
    if (!loop.running) draw();
    return null;
  }

  /** Help → Load: the current game becomes the backup, then `data` replaces it. */
  function importSave(data: SaveData): string[] | null {
    writeSave(storage, opts.saveKey, saveData());
    return debugApply(data);
  }

  function debugReset(): void {
    clearSave(storage, opts.saveKey);
    state = createState();
    if (!started) startButton.textContent = 'Start';
    saveNow(); // keeps the audio settings once the game is running
    refreshUi();
    if (!loop.running) draw();
  }

  // ── Running / pausing ────────────────────────────────────────────────────

  /** Runs only after Start, while on screen, in a visible tab and not paused. */
  function syncRunning(): void {
    const shouldRun = started && !paused && onScreen && !document.hidden && tabGuard.owner;
    if (shouldRun === loop.running) return;
    if (shouldRun) {
      loop.start();
      audio.resume();
    } else {
      loop.stop();
      audio.pause();
      draw();
    }
  }

  // ── Controls ─────────────────────────────────────────────────────────────

  box.addEventListener('click', (e) => {
    const target = (e.target as Element).closest<HTMLElement>('[data-act]');
    switch (target?.dataset.act) {
      case 'pause':
        paused = !paused;
        refreshPauseButton();
        syncRunning();
        return;
      case 'music': {
        const i = TRACK_CYCLE.indexOf(audioSettings.track);
        audioSettings.track = TRACK_CYCLE[(i + 1) % TRACK_CYCLE.length];
        audio.setTrack(audioSettings.track);
        announceTrack();
        refreshAudioButtons();
        saveNow();
        return;
      }
      case 'sound':
        dialogs.toggle(sound.el, soundButton);
        return;
      case 'menu':
        if (dialogs.isOpen(menu.el)) {
          dialogs.close();
        } else {
          menu.refresh(state);
          dialogs.open(menu.el, menuButton, menu.focusTarget);
        }
        return;
      case 'quest':
        // Straight to Shop → Companions.
        menu.select('shop');
        menu.selectSub('shop', 'companions');
        menu.refresh(state);
        if (!dialogs.isOpen(menu.el)) dialogs.open(menu.el, menuButton, menu.focusTarget);
        return;
      case 'stats':
        if (dialogs.isOpen(stats.el)) {
          dialogs.close();
        } else {
          stats.refresh(state);
          dialogs.open(stats.el, statsButton);
        }
        return;
      case 'ascend-yes':
        act(ascend);
        openAscendMenu();
        return;
      case 'ascend-no':
        openAscendMenu();
        return;
      case 'auto':
        act((s) => setAutoAdvance(s, !s.autoAdvance));
        return;
      case 'pick': {
        if (!pick.ready()) return;
        const index = Number(target?.dataset.index);
        act((s) => choosePick(s, index));
        return;
      }
      case 'stage-prev':
        act((s) => switchStage(s, 'prev'));
        return;
      case 'stage-next':
        act((s) => switchStage(s, 'next'));
        return;
      case 'take-over':
        tabGuard.claim();
        return;
    }
  });

  // A click or tap anywhere on the game screen (not on a control or a
  // dialog) makes the companion peck. Cooldown and phase rules are in
  // `companionClick`; nothing happens while paused.
  box.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || !loop.running) return;
    const target = e.target as Element;
    if (
      target.closest('button, a, input, select, textarea, label, [role="dialog"], .overlay, .dbg')
    ) {
      return;
    }
    // Feedback on every click, even on cooldown, so the player sees it registered.
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const px = ((e.clientX - rect.left) * canvas.width) / rect.width;
      const py = ((e.clientY - rect.top) * canvas.height) / rect.height;
      scene.onClick(state, px, py, view);
    }
    act(companionClick);
  });

  startButton.addEventListener('click', () => {
    if (started) return;
    started = true;
    overlay.hidden = true;
    syncPick();
    void audio.start();
    announceTrack();
    saveNow();
    syncRunning();
  });

  /** Shows `.tab-lock` and makes the rest of the box inert while another tab owns the game. */
  function showTabLock(owner: boolean): void {
    const lock = $('.tab-lock');
    lock.hidden = owner;
    for (const el of box.children) if (el !== lock) (el as HTMLElement).inert = !owner;
  }

  function onTabOwner(owner: boolean): void {
    showTabLock(owner);
    if (owner) {
      // The other tab played on meanwhile: continue from its save.
      const fresh = loadSave(storage, opts.saveKey).saved;
      if (fresh) {
        state = createState(fresh.progress);
        if (!started) startButton.textContent = `Continue · ${state.world}.${state.stage}`;
        refreshUi();
        draw();
      }
    } else {
      dialogs.close();
    }
    syncRunning();
  }
  tabGuard.onChange(onTabOwner);

  const autosave = window.setInterval(() => {
    if (loop.running) saveNow();
  }, AUTOSAVE_MS);

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(box);
  window.addEventListener('resize', resize); // catches devicePixelRatio changes (zoom)

  const intersectionObserver = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    syncRunning();
  });
  intersectionObserver.observe(host);

  function onVisibility(): void {
    if (document.hidden) saveNow();
    syncRunning();
  }
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', saveNow);

  // `auto` theme: follow `<html class>` and the OS colour scheme.
  const htmlObserver = new MutationObserver(applyTheme);
  htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  colorScheme.addEventListener('change', applyTheme);

  if (opts.debug) {
    debugPanel = createDebugPanel(
      box,
      {
        read: saveData,
        apply: debugApply,
        reset: debugReset,
        offerPick: () => act(forcePickOffer),
        giveWorldReward: () => act(grantWorldReward),
        setGameSpeed(m) {
          debugGameSpeed = validSpeed(m);
        },
        setMobAppearSpeed,
        previewRain(counts) {
          scene.setRainPreview(counts);
          if (!loop.running) draw();
        },
      },
      TRACK_CYCLE,
      { saveKey: opts.saveKey },
    );
  }
  showTabLock(tabGuard.owner);
  applyTheme();
  resize();

  return {
    setTheme(mode) {
      themeMode = mode;
      applyTheme();
    },
    destroy() {
      saveNow();
      tabGuard.destroy();
      dialogs.destroy();
      debugPanel?.destroy();
      toast.destroy();
      quest.destroy();
      nowPlaying.destroy();
      noteEl.remove();
      loop.stop();
      audio.pause();
      audio.setTrack('');
      window.clearInterval(autosave);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      htmlObserver.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', onVisibility);
      colorScheme.removeEventListener('change', applyTheme);
      root.innerHTML = '';
    },
  };
}

function safeLocalStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

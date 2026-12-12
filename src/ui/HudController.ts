import type {
  CharacterId,
  DistrictId,
  GarmentSlot,
  OutfitState,
  PowerId,
  SkyMode,
} from '../../shared/protocol.ts';
import {
  DEFAULT_OUTFITS,
  GARMENTS_BY_SLOT,
  WARDROBE_SWATCHES,
} from '../character/WardrobeCatalog.ts';
import type { RoomStatus } from '../net/RoomClient.ts';
import type { MiniGameHudState, MiniGameId } from '../world/MiniGameSystem.ts';
import type { SitSpot } from '../world/PlanetTerrain.ts';
import {
  ACHIEVEMENTS,
  TREASURE_DEFS,
  type AchievementDef,
  type SavedProgress,
} from '../world/ProgressionSystem.ts';

const DISTRICT_META: Record<DistrictId, { name: string; color: string }> = {
  'neon-yokocho': { name: 'Neon Yokocho', color: '#f0c34e' },
  'torii-shrine': { name: 'Torii Shrine & Bamboo', color: '#df584b' },
  'sakura-canal': { name: 'Sakura Canal & Tea Garden', color: '#f4a4c0' },
  'fuji-onsen': { name: 'Mt. Fuji Onsen Peak', color: '#7bc1e3' },
};

const SKY_LABELS: Record<SkyMode, string> = {
  'golden-afternoon': '☀️ Afternoon',
  'spring-noon': '🌤️ Spring Noon',
  'neon-night': '🌧️ Rainy Night',
  'snowy-twilight': '❄️ Twilight',
};

const EMOJI_CHOICES = ['❤️', '🔥', '🌊', '⚡', '❄️', '🚃', '🌸', '🦖'];

export interface HudCallbacks {
  onSelectTitleCharacter: (char: CharacterId) => void;
  onStartGame: (char: CharacterId, roomCode: string) => void;
  onSelectPower: (power: PowerId) => void;
  onCastPower: () => void;
  onCycleSky: () => void;
  onToggleFlight: () => void;
  onToggleSit: () => void;
  onContextInteract: () => void;
  onToggleWardrobe: (open: boolean) => void;
  onChangeOutfit: (outfit: OutfitState) => void;
  onSwapCharacter: () => void;
  onSendEmote: (emoji: string) => void;
  onToggleMute: () => boolean;
  onResetPlanet: () => void;
  onStartMiniGame: (game: MiniGameId) => void;
  onStopMiniGame: () => void;
  onTeleportToSpot: (spotId: string) => void;
}

type JournalTab = 'achievements' | 'stamps' | 'treasures';

export class HudController {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;

  private selectedCharacter: CharacterId = 'theo';
  private activePower: PowerId = 'laser';
  private activeSlot: GarmentSlot = 'hat';
  private activeJournalTab: JournalTab = 'achievements';
  private outfit: OutfitState = { ...DEFAULT_OUTFITS.theo };
  private wardrobeOpen = false;
  private journalOpen = false;
  private miniGamesOpen = false;
  private emoteOpen = false;
  private helpOpen = false;
  private inGame = false;

  private latestProgress: SavedProgress | null = null;
  private sitSpots: SitSpot[] = [];

  // DOM refs
  private readonly titleOverlay: HTMLDivElement;
  private readonly roomInput: HTMLInputElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly gameHud: HTMLDivElement;
  private readonly districtNameEl: HTMLSpanElement;
  private readonly districtDotEl: HTMLSpanElement;
  private readonly skyBtn: HTMLButtonElement;
  private readonly flightBadgeEl: HTMLDivElement;
  private readonly trainBadgeEl: HTMLDivElement;
  private readonly roomTextEl: HTMLSpanElement;
  private readonly swapBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly journalBtn: HTMLButtonElement;
  private readonly miniGamesBtn: HTMLButtonElement;
  private readonly flyBtn: HTMLButtonElement;
  private readonly sitBtn: HTMLButtonElement;
  private readonly wardrobeBtn: HTMLButtonElement;
  private readonly emotePopover: HTMLDivElement;
  private readonly wardrobeDrawer: HTMLDivElement;
  private readonly journalDrawer: HTMLDivElement;
  private readonly journalBody: HTMLDivElement;
  private readonly miniGamesDrawer: HTMLDivElement;
  private readonly miniGameList: HTMLDivElement;
  private readonly miniGameBanner: HTMLDivElement;
  private readonly contextPromptBtn: HTMLButtonElement;
  private readonly garmentGrid: HTMLDivElement;
  private readonly swatchRow: HTMLDivElement;
  private readonly controlsCard: HTMLDivElement;
  private readonly toastBanner: HTMLDivElement;
  private readonly achBanner: HTMLDivElement;

  private toastTimer = 0;
  private achTimer = 0;

  constructor(root: HTMLElement, initialRoomCode: string, isMuted: boolean, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;

    this.root.innerHTML = `
      <div class="title-overlay" id="title-overlay">
        <div class="title-banner">
          <h1 class="title-wordmark">WALK</h1>
          <div class="title-sub">Tiny Japan Adventure · Theo &amp; Menthy</div>
        </div>
        <div class="comic-card title-panel">
          <div class="char-picker">
            <button type="button" class="char-card selected" data-char="theo">
              <div class="char-name"><span>Theo</span><span>🔥</span></div>
              <div class="char-desc">Curly blonde · Oversized tee &amp; clogs</div>
            </button>
            <button type="button" class="char-card" data-char="menthy">
              <div class="char-name"><span>Menthy</span><span>⚡</span></div>
              <div class="char-desc">Balayage blonde · Shades &amp; maxi skirt</div>
            </button>
          </div>
          <div class="room-row">
            <input id="room-code-input" class="room-input" maxlength="6" placeholder="AUTO" aria-label="Room Code" />
            <button type="button" id="start-lounge-btn" class="comic-btn primary start-btn">Enter Tiny Japan</button>
          </div>
        </div>
      </div>

      <div id="game-hud" class="hidden">
        <div class="hud-top">
          <div class="hud-cluster">
            <div class="comic-card district-pill">
              <span class="district-dot" id="district-dot"></span>
              <span id="district-name">Neon Yokocho</span>
            </div>
            <button type="button" class="comic-btn sky-btn" id="sky-btn" title="Cycle Sky & Weather (T)">☀️ Afternoon</button>
            <div class="comic-card status-badge hidden" id="flight-badge">✈️ Flying</div>
            <div class="comic-card status-badge train-badge hidden" id="train-badge">🚃 On Enoden Train</div>
          </div>
          <div class="hud-cluster">
            <button type="button" id="journal-btn" class="comic-btn primary" title="Achievements, Stamps & Treasures (J)">🏆 0/16</button>
            <button type="button" id="minigames-btn" class="comic-btn" title="Mini-Games (M)">🎮 Play</button>
            <div class="comic-card room-pill">
              <span id="room-status-text">Room WALK · 1/2</span>
              <button type="button" id="copy-link-btn" class="comic-btn">Invite</button>
              <button type="button" id="swap-char-btn" class="comic-btn">Switch</button>
            </div>
            <button type="button" id="mute-btn" class="comic-btn">${isMuted ? '🔇' : '🔊'}</button>
            <button type="button" id="help-btn" class="comic-btn">?</button>
          </div>
        </div>

        <div id="minigame-banner" class="comic-card minigame-banner hidden"></div>
        <div id="toast-banner" class="comic-card toast-banner hidden"></div>
        <div id="ach-banner" class="comic-card ach-banner hidden"></div>

        <div id="controls-card" class="comic-card controls-card hidden">
          <h3>Controls &amp; Elemental Combos</h3>
          <div><b>WASD / Arrows</b>: Walk or fly · <b>Shift</b>: Sprint / Swoop</div>
          <div><b>Space</b>: Jump · <b>Double-Space / F</b>: Flight (<b>Space / C</b> up/down)</div>
          <div><b>1–4 + Click / E</b>: Cast Superpowers (aim with cursor!)</div>
          <div><b>R</b>: Board / Exit Enoden Train or Start Pillar</div>
          <div><b>G</b>: Sit (grounded only — collect Tourist Stamps!)</div>
          <div><b>T</b>: Cycle Sky/Weather · <b>J</b>: Achievements · <b>M</b>: Mini-Games · <b>O</b>: Outfit</div>
          <div class="combo-cheatsheet">
            <b>Elemental Reactions (Mix any two!):</b><br/>
            🔥+🌊 Steam Detonation · 🔥+⚡ Plasma Overload<br/>
            🌊+⚡ Electro-Surge · 🌊+❄️ Deep Freeze<br/>
            🔥+❄️ Thermal Shatter · ⚡+❄️ Superconduct Nova
          </div>
        </div>

        <div id="wardrobe-drawer" class="comic-card side-drawer hidden">
          <div class="wardrobe-head">
            <h2>Wardrobe</h2>
            <div style="display:flex;gap:6px;">
              <button type="button" id="reset-outfit-btn" class="comic-btn">Road Look</button>
              <button type="button" id="close-wardrobe-btn" class="comic-btn">Done</button>
            </div>
          </div>
          <div class="slot-tabs">
            <button type="button" class="comic-btn active" data-slot="hat">Hat</button>
            <button type="button" class="comic-btn" data-slot="shirt">Shirt</button>
            <button type="button" class="comic-btn" data-slot="pants">Pants</button>
          </div>
          <div class="swatch-row" id="swatch-row"></div>
          <div class="garment-grid" id="garment-grid"></div>
        </div>

        <div id="journal-drawer" class="comic-card side-drawer hidden">
          <div class="wardrobe-head">
            <h2>Explorer Log</h2>
            <button type="button" id="close-journal-btn" class="comic-btn">Close</button>
          </div>
          <div class="slot-tabs">
            <button type="button" class="comic-btn active" data-jtab="achievements">🏆 Trophies</button>
            <button type="button" class="comic-btn" data-jtab="stamps">🎫 Stamps</button>
            <button type="button" class="comic-btn" data-jtab="treasures">💎 Loot</button>
          </div>
          <div class="journal-body" id="journal-body"></div>
        </div>

        <div id="minigames-drawer" class="comic-card side-drawer minigames-drawer hidden">
          <div class="wardrobe-head">
            <h2>🎮 Mini-Games</h2>
            <button type="button" id="close-minigames-btn" class="comic-btn">Close</button>
          </div>
          <div class="minigame-list" id="minigame-list"></div>
        </div>

        <div class="hud-bottom">
          <button type="button" id="context-prompt-btn" class="comic-btn primary context-prompt hidden"></button>
          <div id="emote-popover" class="comic-card emote-popover hidden">
            ${EMOJI_CHOICES.map((e) => `<button type="button" class="comic-btn emote-choice" data-emoji="${e}">${e}</button>`).join('')}
          </div>
          <div class="comic-card power-dock">
            <button type="button" class="comic-btn active" data-power="laser"><span class="kbd-hint">1</span> 🔥 Laser</button>
            <button type="button" class="comic-btn" data-power="aqua"><span class="kbd-hint">2</span> 🌊 Water</button>
            <button type="button" class="comic-btn" data-power="volt"><span class="kbd-hint">3</span> ⚡ Volt</button>
            <button type="button" class="comic-btn" data-power="frost"><span class="kbd-hint">4</span> ❄️ Frost</button>
            <span class="dock-divider"></span>
            <button type="button" id="fly-btn" class="comic-btn"><span class="kbd-hint">F</span> Fly</button>
            <button type="button" id="sit-btn" class="comic-btn"><span class="kbd-hint">G</span> Sit</button>
            <button type="button" id="wardrobe-btn" class="comic-btn"><span class="kbd-hint">O</span> Outfit</button>
            <button type="button" id="emote-btn" class="comic-btn"><span class="kbd-hint">H</span> Emote</button>
            <button type="button" id="reset-planet-btn" class="comic-btn" title="Rebuild destroyed props & reset world">↺</button>
          </div>
        </div>
      </div>
    `;

    this.titleOverlay = this.root.querySelector('#title-overlay')!;
    this.roomInput = this.root.querySelector('#room-code-input')!;
    this.startBtn = this.root.querySelector('#start-lounge-btn')!;
    this.gameHud = this.root.querySelector('#game-hud')!;
    this.districtNameEl = this.root.querySelector('#district-name')!;
    this.districtDotEl = this.root.querySelector('#district-dot')!;
    this.skyBtn = this.root.querySelector('#sky-btn')!;
    this.flightBadgeEl = this.root.querySelector('#flight-badge')!;
    this.trainBadgeEl = this.root.querySelector('#train-badge')!;
    this.roomTextEl = this.root.querySelector('#room-status-text')!;
    this.swapBtn = this.root.querySelector('#swap-char-btn')!;
    this.muteBtn = this.root.querySelector('#mute-btn')!;
    this.journalBtn = this.root.querySelector('#journal-btn')!;
    this.miniGamesBtn = this.root.querySelector('#minigames-btn')!;
    this.flyBtn = this.root.querySelector('#fly-btn')!;
    this.sitBtn = this.root.querySelector('#sit-btn')!;
    this.wardrobeBtn = this.root.querySelector('#wardrobe-btn')!;
    this.emotePopover = this.root.querySelector('#emote-popover')!;
    this.wardrobeDrawer = this.root.querySelector('#wardrobe-drawer')!;
    this.journalDrawer = this.root.querySelector('#journal-drawer')!;
    this.journalBody = this.root.querySelector('#journal-body')!;
    this.miniGamesDrawer = this.root.querySelector('#minigames-drawer')!;
    this.miniGameList = this.root.querySelector('#minigame-list')!;
    this.miniGameBanner = this.root.querySelector('#minigame-banner')!;
    this.contextPromptBtn = this.root.querySelector('#context-prompt-btn')!;
    this.garmentGrid = this.root.querySelector('#garment-grid')!;
    this.swatchRow = this.root.querySelector('#swatch-row')!;
    this.controlsCard = this.root.querySelector('#controls-card')!;
    this.toastBanner = this.root.querySelector('#toast-banner')!;
    this.achBanner = this.root.querySelector('#ach-banner')!;

    if (initialRoomCode) {
      this.roomInput.value = initialRoomCode;
      this.startBtn.textContent = `Join Room ${initialRoomCode}`;
      this.selectTitleCharacter('menthy');
    }

    this.wireEvents();
    this.renderWardrobeItems();
  }

  private wireEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.char-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectTitleCharacter(btn.dataset.char as CharacterId);
      });
    });

    this.roomInput.addEventListener('input', () => {
      const clean = this.roomInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      this.roomInput.value = clean;
      this.startBtn.textContent = clean ? `Join Room ${clean}` : 'Enter Tiny Japan';
    });

    this.startBtn.addEventListener('click', () => {
      this.inGame = true;
      this.titleOverlay.classList.add('hidden');
      this.gameHud.classList.remove('hidden');
      this.cb.onStartGame(this.selectedCharacter, this.roomInput.value.trim());
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-power]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.power as PowerId;
        this.setActivePower(p);
        this.cb.onSelectPower(p);
        this.cb.onCastPower();
      });
    });

    this.skyBtn.addEventListener('click', () => this.cb.onCycleSky());
    this.flyBtn.addEventListener('click', () => this.cb.onToggleFlight());
    this.sitBtn.addEventListener('click', () => this.cb.onToggleSit());
    this.contextPromptBtn.addEventListener('click', () => this.cb.onContextInteract());
    this.wardrobeBtn.addEventListener('click', () => this.toggleWardrobe());
    this.journalBtn.addEventListener('click', () => this.toggleJournal());
    this.miniGamesBtn.addEventListener('click', () => this.toggleMiniGames());

    this.root.querySelector('#close-wardrobe-btn')!.addEventListener('click', () => this.toggleWardrobe(false));
    this.root.querySelector('#close-journal-btn')!.addEventListener('click', () => this.toggleJournal(false));
    this.root.querySelector('#close-minigames-btn')!.addEventListener('click', () => this.toggleMiniGames(false));

    this.root.querySelector('#reset-outfit-btn')!.addEventListener('click', () => {
      this.outfit = { ...DEFAULT_OUTFITS[this.selectedCharacter] };
      this.cb.onChangeOutfit(this.outfit);
      this.renderWardrobeItems();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeSlot = btn.dataset.slot as GarmentSlot;
        this.root.querySelectorAll('[data-slot]').forEach((el) => {
          el.classList.toggle('active', el === btn);
        });
        this.renderWardrobeItems();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-jtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeJournalTab = btn.dataset.jtab as JournalTab;
        this.root.querySelectorAll('[data-jtab]').forEach((el) => {
          el.classList.toggle('active', el === btn);
        });
        this.renderJournal();
      });
    });

    this.root.querySelector('#emote-btn')!.addEventListener('click', () => this.toggleEmoteMenu());
    this.root.querySelectorAll<HTMLButtonElement>('[data-emoji]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji || '❤️';
        this.toggleEmoteMenu(false);
        this.cb.onSendEmote(emoji);
      });
    });

    this.root.querySelector('#copy-link-btn')!.addEventListener('click', () => {
      const url = window.location.href;
      void navigator.clipboard?.writeText(url).catch(() => {});
      this.showToast(`Invite link copied! (${url.split('?')[1] || 'room'})`);
    });

    this.swapBtn.addEventListener('click', () => this.cb.onSwapCharacter());

    this.muteBtn.addEventListener('click', () => {
      const muted = this.cb.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    this.root.querySelector('#help-btn')!.addEventListener('click', () => {
      this.helpOpen = !this.helpOpen;
      if (this.helpOpen) this.closeSideDrawers();
      this.controlsCard.classList.toggle('hidden', !this.helpOpen);
    });

    this.root.querySelector('#reset-planet-btn')!.addEventListener('click', () => {
      this.cb.onResetPlanet();
      this.showToast('World rebuilt & reset ✨');
    });
  }

  private closeSideDrawers(): void {
    if (this.wardrobeOpen) {
      this.wardrobeOpen = false;
      this.wardrobeDrawer.classList.add('hidden');
      this.wardrobeBtn.classList.remove('active');
      this.cb.onToggleWardrobe(false);
    }
    this.journalOpen = false;
    this.journalDrawer.classList.add('hidden');
    this.miniGamesOpen = false;
    this.miniGamesDrawer.classList.add('hidden');
  }

  closeAllDrawers(): boolean {
    const hadAny =
      this.wardrobeOpen || this.journalOpen || this.miniGamesOpen || this.helpOpen || this.emoteOpen;
    this.closeSideDrawers();
    this.helpOpen = false;
    this.controlsCard.classList.add('hidden');
    this.toggleEmoteMenu(false);
    return hadAny;
  }

  private selectTitleCharacter(char: CharacterId): void {
    this.selectedCharacter = char;
    this.outfit = { ...DEFAULT_OUTFITS[char] };
    this.root.querySelectorAll<HTMLButtonElement>('.char-card').forEach((c) => {
      c.classList.toggle('selected', c.dataset.char === char);
    });
    this.cb.onSelectTitleCharacter(char);
    this.renderWardrobeItems();
  }

  setCharacter(char: CharacterId, outfit: OutfitState): void {
    this.selectedCharacter = char;
    this.outfit = { ...outfit };
    this.renderWardrobeItems();
  }

  setActivePower(power: PowerId): void {
    this.activePower = power;
    this.root.querySelectorAll<HTMLButtonElement>('[data-power]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.power === this.activePower);
    });
  }

  toggleWardrobe(force?: boolean): void {
    if (!this.inGame) return;
    const next = force ?? !this.wardrobeOpen;
    if (next) {
      this.closeSideDrawers();
      this.helpOpen = false;
      this.controlsCard.classList.add('hidden');
      this.toggleEmoteMenu(false);
    }
    this.wardrobeOpen = next;
    this.wardrobeDrawer.classList.toggle('hidden', !this.wardrobeOpen);
    this.wardrobeBtn.classList.toggle('active', this.wardrobeOpen);
    if (this.wardrobeOpen) this.renderWardrobeItems();
    this.cb.onToggleWardrobe(this.wardrobeOpen);
  }

  toggleJournal(force?: boolean): void {
    if (!this.inGame) return;
    const next = force ?? !this.journalOpen;
    if (next) {
      this.closeSideDrawers();
      this.helpOpen = false;
      this.controlsCard.classList.add('hidden');
    }
    this.journalOpen = next;
    this.journalDrawer.classList.toggle('hidden', !this.journalOpen);
    if (this.journalOpen) this.renderJournal();
  }

  toggleMiniGames(force?: boolean): void {
    if (!this.inGame) return;
    const next = force ?? !this.miniGamesOpen;
    if (next) {
      this.closeSideDrawers();
      this.helpOpen = false;
      this.controlsCard.classList.add('hidden');
    }
    this.miniGamesOpen = next;
    this.miniGamesDrawer.classList.toggle('hidden', !this.miniGamesOpen);
    if (this.miniGamesOpen) this.renderMiniGames();
  }

  toggleEmoteMenu(force?: boolean): void {
    if (!this.inGame) return;
    this.emoteOpen = force ?? !this.emoteOpen;
    this.emotePopover.classList.toggle('hidden', !this.emoteOpen);
  }

  setDistrict(district: DistrictId): void {
    const meta = DISTRICT_META[district];
    this.districtNameEl.textContent = meta.name;
    this.districtDotEl.style.background = meta.color;
  }

  setSkyMode(mode: SkyMode): void {
    this.skyBtn.textContent = SKY_LABELS[mode];
  }

  setFlightState(flying: boolean): void {
    this.flightBadgeEl.classList.toggle('hidden', !flying);
    this.flyBtn.classList.toggle('sky-active', flying);
  }

  setTrainState(riding: boolean): void {
    this.trainBadgeEl.classList.toggle('hidden', !riding);
  }

  setSitState(sitting: boolean): void {
    this.sitBtn.classList.toggle('active', sitting);
  }

  setContextPrompt(text: string | null): void {
    if (!text) {
      this.contextPromptBtn.classList.add('hidden');
      return;
    }
    this.contextPromptBtn.textContent = text;
    this.contextPromptBtn.classList.remove('hidden');
  }

  setProgress(progress: SavedProgress, sitSpots: SitSpot[]): void {
    this.latestProgress = progress;
    this.sitSpots = sitSpots;
    this.journalBtn.textContent = `🏆 ${progress.achievements.length}/${ACHIEVEMENTS.length}`;
    if (this.journalOpen) this.renderJournal();
    if (this.miniGamesOpen) this.renderMiniGames();
  }

  setMiniGameState(state: MiniGameHudState): void {
    if (!state.active) {
      this.miniGameBanner.classList.add('hidden');
      return;
    }
    this.miniGameBanner.classList.remove('hidden');
    this.miniGameBanner.innerHTML = `
      <span class="mg-title">${state.title}</span>
      <span class="mg-stat">⏱ ${state.timeLeft}s</span>
      <span class="mg-stat">⭐ ${state.score}</span>
      <span class="mg-sub">${state.progressText}</span>
      <button type="button" id="stop-mg-btn" class="comic-btn">Stop</button>
    `;
    this.miniGameBanner.querySelector('#stop-mg-btn')?.addEventListener('click', () => {
      this.cb.onStopMiniGame();
    });
  }

  setRoomStatus(status: RoomStatus, roomCode: string, partnerChar: CharacterId | null): void {
    if (status === 'full') {
      this.showToast(`Room ${roomCode} already has Theo & Menthy — playing solo!`);
      this.roomTextEl.textContent = `Solo`;
      this.swapBtn.classList.remove('hidden');
      return;
    }
    if (status === 'solo') {
      this.roomTextEl.textContent = `Solo · ${roomCode || 'Offline'}`;
      this.swapBtn.classList.remove('hidden');
      return;
    }
    if (partnerChar) {
      const partnerName = partnerChar === 'theo' ? 'Theo' : 'Menthy';
      this.roomTextEl.textContent = `${roomCode} · 2/2 (${partnerName})`;
      this.swapBtn.classList.add('hidden');
    } else {
      this.roomTextEl.textContent = `${roomCode} · 1/2`;
      this.swapBtn.classList.remove('hidden');
    }
  }

  showToast(text: string): void {
    this.toastBanner.textContent = text;
    this.toastBanner.classList.remove('hidden');
    this.toastTimer = 3.2;
  }

  showAchievement(ach: AchievementDef): void {
    this.achBanner.innerHTML = `
      <div class="ach-icon">${ach.icon}</div>
      <div>
        <div class="ach-kicker">ACHIEVEMENT UNLOCKED!</div>
        <div class="ach-title">${ach.title}</div>
        <div class="ach-desc">${ach.desc}</div>
      </div>
    `;
    this.achBanner.classList.remove('hidden');
    this.achTimer = 4.2;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastBanner.classList.add('hidden');
    }
    if (this.achTimer > 0) {
      this.achTimer -= dt;
      if (this.achTimer <= 0) this.achBanner.classList.add('hidden');
    }
  }

  private renderJournal(): void {
    const p = this.latestProgress;
    if (!p) return;

    if (this.activeJournalTab === 'achievements') {
      const unlocked = new Set(p.achievements);
      const statsHtml = `
        <div class="journal-stats">
          <span>💥 Smashed: <b>${p.propsDestroyed}</b></span>
          <span>⚗️ Combos: <b>${p.reactionsSeen.length}/6</b></span>
          <span>👹 Yokai KO: <b>${p.monstersDefeated}</b></span>
          <span>🎫 Stamps: <b>${p.stamps.length}/${this.sitSpots.length}</b></span>
        </div>
      `;
      this.journalBody.innerHTML =
        statsHtml +
        ACHIEVEMENTS.map((a) => {
          const done = unlocked.has(a.id);
          return `
            <div class="journal-card ${done ? 'done' : 'locked'}">
              <div class="jc-icon">${a.icon}</div>
              <div class="jc-main">
                <div class="jc-title">${a.title} ${done ? '✓' : ''}</div>
                <div class="jc-desc">${a.desc}</div>
              </div>
            </div>
          `;
        }).join('');
      return;
    }

    if (this.activeJournalTab === 'stamps') {
      const stamped = new Set(p.stamps);
      this.journalBody.innerHTML =
        `<div class="journal-stats"><span>Collected <b>${p.stamps.length}/${this.sitSpots.length}</b> Tourist Stamps · Sit (G) on benches &amp; overlooks!</span></div>` +
        this.sitSpots
          .map((s) => {
            const done = stamped.has(s.id);
            const distName = DISTRICT_META[s.district].name;
            return `
              <div class="journal-card ${done ? 'done' : 'locked'}">
                <div class="jc-icon">${done ? '🎫' : '📍'}</div>
                <div class="jc-main">
                  <div class="jc-title">${s.label}</div>
                  <div class="jc-desc">${done ? s.blurb : `District: ${distName} — sit here to stamp!`}</div>
                </div>
                ${done ? `<button type="button" class="comic-btn go-btn" data-go-spot="${s.id}">Go</button>` : ''}
              </div>
            `;
          })
          .join('');

      this.journalBody.querySelectorAll<HTMLButtonElement>('[data-go-spot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.toggleJournal(false);
          this.cb.onTeleportToSpot(btn.dataset.goSpot!);
        });
      });
      return;
    }

    // Treasures tab
    const found = new Set(p.treasures);
    this.journalBody.innerHTML =
      `<div class="journal-stats"><span>Discovered <b>${p.treasures.length}/${TREASURE_DEFS.length}</b> Curiosities hidden around Japan!</span></div>` +
      TREASURE_DEFS.map((t) => {
        const done = found.has(t.id);
        return `
          <div class="journal-card ${done ? 'done' : 'locked'}">
            <div class="jc-icon">${done ? '💎' : '❓'}</div>
            <div class="jc-main">
              <div class="jc-title">${done ? t.name : 'Undiscovered Curiosity'}</div>
              <div class="jc-desc">${done ? t.blurb : `Hint: ${t.hint}`}</div>
            </div>
          </div>
        `;
      }).join('');
  }

  private renderMiniGames(): void {
    const p = this.latestProgress;
    const cards: { id: MiniGameId; icon: string; title: string; desc: string; best: string }[] = [
      {
        id: 'rings',
        icon: '✈️',
        title: 'Ring Flight Rush',
        desc: 'Swoop through 12 floating golden sky hoops curving all around tiny Japan in 50 seconds!',
        best: p?.bestRingTime != null ? `Best time: ${p.bestRingTime}s` : 'Not cleared yet',
      },
      {
        id: 'arena',
        icon: '👹',
        title: 'Yokai Elemental Arena',
        desc: 'Battle rapid waves of Oni, Lantern Yokai & Slimes for 45s. Chain Elemental Reactions for +200 bonus!',
        best: `Best score: ${p?.bestArenaScore ?? 0}`,
      },
      {
        id: 'derby',
        icon: '💥',
        title: 'Destruction Derby',
        desc: '35-second rampage! Blast golden barrels & crates with your Solar Laser & Overload explosions!',
        best: `Best score: ${p?.bestDerbyScore ?? 0}`,
      },
    ];

    this.miniGameList.innerHTML = cards
      .map(
        (c) => `
      <div class="mg-card">
        <div class="mg-card-head">
          <span>${c.icon} ${c.title}</span>
          <button type="button" class="comic-btn primary" data-play-mg="${c.id}">Play</button>
        </div>
        <div class="jc-desc">${c.desc}</div>
        <div class="mg-best">${c.best}</div>
      </div>
    `,
      )
      .join('');

    this.miniGameList.querySelectorAll<HTMLButtonElement>('[data-play-mg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toggleMiniGames(false);
        this.cb.onStartMiniGame(btn.dataset.playMg as MiniGameId);
      });
    });
  }

  private renderWardrobeItems(): void {
    const colorKey = `${this.activeSlot}Color` as keyof OutfitState;
    const itemKey = this.activeSlot;
    const currentItem = this.outfit[itemKey];
    const currentColor = this.outfit[colorKey];

    this.swatchRow.innerHTML = WARDROBE_SWATCHES.map(
      (s) =>
        `<button type="button" class="swatch-btn ${s.hex.toLowerCase() === currentColor.toLowerCase() ? 'selected' : ''}" style="background:${s.hex}" title="${s.name}" data-swatch="${s.hex}"></button>`,
    ).join('');

    this.swatchRow.querySelectorAll<HTMLButtonElement>('[data-swatch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.dataset.swatch!;
        this.outfit = { ...this.outfit, [colorKey]: hex };
        this.cb.onChangeOutfit(this.outfit);
        this.renderWardrobeItems();
      });
    });

    const items = GARMENTS_BY_SLOT[this.activeSlot];
    this.garmentGrid.innerHTML = items
      .map(
        (g) => `
      <button type="button" class="garment-item ${g.id === currentItem ? 'selected' : ''}" data-garment="${g.id}">
        <div class="garment-label">${g.label}</div>
        <div class="garment-tag">${g.tag}</div>
      </button>
    `,
      )
      .join('');

    this.garmentGrid.querySelectorAll<HTMLButtonElement>('[data-garment]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.garment!;
        this.outfit = { ...this.outfit, [itemKey]: id };
        this.cb.onChangeOutfit(this.outfit);
        this.renderWardrobeItems();
      });
    });
  }
}

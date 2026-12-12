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

const DISTRICT_META: Record<DistrictId, { name: string; color: string }> = {
  'neon-yokocho': { name: 'Neon Yokocho', color: '#f0c34e' },
  'torii-shrine': { name: 'Torii Shrine & Bamboo', color: '#df584b' },
  'sakura-canal': { name: 'Sakura Canal & Tea Garden', color: '#f4a4c0' },
  'fuji-onsen': { name: 'Mt. Fuji Onsen Peak', color: '#7bc1e3' },
};

const SKY_LABELS: Record<SkyMode, string> = {
  'golden-afternoon': 'Golden Afternoon',
  'spring-noon': 'Spring Noon',
  'neon-night': 'Neon Rainy Night',
  'snowy-twilight': 'Snowy Twilight',
};

const EMOJI_CHOICES = ['❤️', '🌸', '✨', '👋', '🍜', '🎆'];

export interface HudCallbacks {
  onSelectTitleCharacter: (char: CharacterId) => void;
  onStartGame: (char: CharacterId, roomCode: string) => void;
  onSelectPower: (power: PowerId) => void;
  onCastPower: () => void;
  onToggleFlight: () => void;
  onToggleSit: () => void;
  onToggleWardrobe: (open: boolean) => void;
  onChangeOutfit: (outfit: OutfitState) => void;
  onSwapCharacter: () => void;
  onSendEmote: (emoji: string) => void;
  onToggleMute: () => boolean;
  onResetPlanet: () => void;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;

  private selectedCharacter: CharacterId = 'theo';
  private activePower: PowerId = 'bloom';
  private activeSlot: GarmentSlot = 'hat';
  private outfit: OutfitState = { ...DEFAULT_OUTFITS.theo };
  private wardrobeOpen = false;
  private emoteOpen = false;
  private helpOpen = false;
  private inGame = false;

  // Key DOM refs
  private readonly titleOverlay: HTMLDivElement;
  private readonly roomInput: HTMLInputElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly gameHud: HTMLDivElement;
  private readonly districtNameEl: HTMLSpanElement;
  private readonly districtDotEl: HTMLSpanElement;
  private readonly skyBadgeEl: HTMLSpanElement;
  private readonly flightBadgeEl: HTMLSpanElement;
  private readonly roomTextEl: HTMLSpanElement;
  private readonly swapBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly flyBtn: HTMLButtonElement;
  private readonly sitBtn: HTMLButtonElement;
  private readonly wardrobeBtn: HTMLButtonElement;
  private readonly emotePopover: HTMLDivElement;
  private readonly wardrobeDrawer: HTMLDivElement;
  private readonly garmentGrid: HTMLDivElement;
  private readonly swatchRow: HTMLDivElement;
  private readonly controlsCard: HTMLDivElement;
  private readonly toastBanner: HTMLDivElement;
  private toastTimer = 0;

  constructor(root: HTMLElement, initialRoomCode: string, isMuted: boolean, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;

    this.root.innerHTML = `
      <div class="title-overlay" id="title-overlay">
        <div class="title-banner">
          <h1 class="title-wordmark">WALK</h1>
          <div class="title-sub">Tiny Japan Lounge · Theo &amp; Menthy</div>
        </div>
        <div class="comic-card title-panel">
          <div class="char-picker">
            <button type="button" class="char-card selected" data-char="theo">
              <div class="char-name"><span>Theo</span><span>🌀</span></div>
              <div class="char-desc">Curly blonde · Oversized tee &amp; clogs</div>
            </button>
            <button type="button" class="char-card" data-char="menthy">
              <div class="char-name"><span>Menthy</span><span>🌸</span></div>
              <div class="char-desc">Balayage blonde · Shades &amp; maxi skirt</div>
            </button>
          </div>
          <div class="room-row">
            <input id="room-code-input" class="room-input" maxlength="6" placeholder="AUTO" aria-label="Room Code" />
            <button type="button" id="start-lounge-btn" class="comic-btn primary start-btn">Start Lounge</button>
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
            <div class="comic-card status-badge" id="sky-badge">Golden Afternoon</div>
            <div class="comic-card status-badge hidden" id="flight-badge">Flying</div>
          </div>
          <div class="hud-cluster">
            <div class="comic-card room-pill">
              <span id="room-status-text">Room WALK · 1/2</span>
              <button type="button" id="copy-link-btn" class="comic-btn">Copy Invite</button>
              <button type="button" id="swap-char-btn" class="comic-btn">Switch</button>
            </div>
            <button type="button" id="mute-btn" class="comic-btn">${isMuted ? '🔇' : '🔊'}</button>
            <button type="button" id="help-btn" class="comic-btn">?</button>
          </div>
        </div>

        <div id="toast-banner" class="comic-card toast-banner hidden"></div>

        <div id="controls-card" class="comic-card controls-card hidden">
          <h3>Controls</h3>
          <div><b>WASD / Arrows</b>: Walk or fly</div>
          <div><b>Space</b>: Jump · <b>Double-Space / F</b>: Flight</div>
          <div><b>Space / C</b> (in air): Ascend / Descend · <b>Shift</b>: Swoop</div>
          <div><b>Drag Mouse</b>: Orbit · <b>Wheel</b>: Zoom</div>
          <div><b>1–4</b> + <b>Click / E</b>: Cast Power</div>
          <div><b>O / Tab</b>: Wardrobe · <b>G</b>: Sit · <b>H</b>: Emote</div>
        </div>

        <div id="wardrobe-drawer" class="comic-card wardrobe-drawer hidden">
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

        <div class="hud-bottom">
          <div id="emote-popover" class="comic-card emote-popover hidden">
            ${EMOJI_CHOICES.map((e) => `<button type="button" class="comic-btn emote-choice" data-emoji="${e}">${e}</button>`).join('')}
          </div>
          <div class="comic-card power-dock">
            <button type="button" class="comic-btn active" data-power="bloom"><span class="kbd-hint">1</span> 🌸 Bloom</button>
            <button type="button" class="comic-btn" data-power="gale"><span class="kbd-hint">2</span> 🌀 Gale</button>
            <button type="button" class="comic-btn" data-power="spark"><span class="kbd-hint">3</span> ⚡ Spark</button>
            <button type="button" class="comic-btn" data-power="skyshift"><span class="kbd-hint">4</span> 🌅 Skyshift</button>
            <span class="dock-divider"></span>
            <button type="button" id="fly-btn" class="comic-btn"><span class="kbd-hint">F</span> Fly</button>
            <button type="button" id="sit-btn" class="comic-btn"><span class="kbd-hint">G</span> Sit</button>
            <button type="button" id="wardrobe-btn" class="comic-btn"><span class="kbd-hint">O</span> Outfit</button>
            <button type="button" id="emote-btn" class="comic-btn"><span class="kbd-hint">H</span> Emote</button>
            <button type="button" id="reset-planet-btn" class="comic-btn" title="Reset Planet powers">↺</button>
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
    this.skyBadgeEl = this.root.querySelector('#sky-badge')!;
    this.flightBadgeEl = this.root.querySelector('#flight-badge')!;
    this.roomTextEl = this.root.querySelector('#room-status-text')!;
    this.swapBtn = this.root.querySelector('#swap-char-btn')!;
    this.muteBtn = this.root.querySelector('#mute-btn')!;
    this.flyBtn = this.root.querySelector('#fly-btn')!;
    this.sitBtn = this.root.querySelector('#sit-btn')!;
    this.wardrobeBtn = this.root.querySelector('#wardrobe-btn')!;
    this.emotePopover = this.root.querySelector('#emote-popover')!;
    this.wardrobeDrawer = this.root.querySelector('#wardrobe-drawer')!;
    this.garmentGrid = this.root.querySelector('#garment-grid')!;
    this.swatchRow = this.root.querySelector('#swatch-row')!;
    this.controlsCard = this.root.querySelector('#controls-card')!;
    this.toastBanner = this.root.querySelector('#toast-banner')!;

    if (initialRoomCode) {
      this.roomInput.value = initialRoomCode;
      this.startBtn.textContent = `Join Room ${initialRoomCode}`;
      // Default second arrival smoothly to Menthy if joining existing room
      this.selectTitleCharacter('menthy');
    }

    this.wireEvents();
    this.renderWardrobeItems();
  }

  private wireEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.char-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = btn.dataset.char as CharacterId;
        this.selectTitleCharacter(ch);
      });
    });

    this.roomInput.addEventListener('input', () => {
      const clean = this.roomInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      this.roomInput.value = clean;
      this.startBtn.textContent = clean ? `Join Room ${clean}` : 'Start Lounge';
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

    this.flyBtn.addEventListener('click', () => this.cb.onToggleFlight());
    this.sitBtn.addEventListener('click', () => this.cb.onToggleSit());
    this.wardrobeBtn.addEventListener('click', () => this.toggleWardrobe());
    this.root.querySelector('#close-wardrobe-btn')!.addEventListener('click', () => this.toggleWardrobe(false));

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
      this.controlsCard.classList.toggle('hidden', !this.helpOpen);
    });

    this.root.querySelector('#reset-planet-btn')!.addEventListener('click', () => {
      this.cb.onResetPlanet();
      this.showToast('Planet reset to sunlit calm ✨');
    });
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
    this.wardrobeOpen = force ?? !this.wardrobeOpen;
    this.wardrobeDrawer.classList.toggle('hidden', !this.wardrobeOpen);
    this.wardrobeBtn.classList.toggle('active', this.wardrobeOpen);
    if (this.wardrobeOpen) {
      this.helpOpen = false;
      this.controlsCard.classList.add('hidden');
      this.toggleEmoteMenu(false);
      this.renderWardrobeItems();
    }
    this.cb.onToggleWardrobe(this.wardrobeOpen);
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
    this.skyBadgeEl.textContent = SKY_LABELS[mode];
  }

  setFlightState(flying: boolean): void {
    this.flightBadgeEl.classList.toggle('hidden', !flying);
    this.flyBtn.classList.toggle('sky-active', flying);
  }

  setSitState(sitting: boolean): void {
    this.sitBtn.classList.toggle('active', sitting);
  }

  setRoomStatus(status: RoomStatus, roomCode: string, partnerChar: CharacterId | null): void {
    if (status === 'full') {
      this.showToast(`Room ${roomCode} already has Theo & Menthy — lounging solo!`);
      this.roomTextEl.textContent = `Solo Lounge`;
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
      this.roomTextEl.textContent = `Room ${roomCode} · 2/2 (${partnerName})`;
      this.swapBtn.classList.add('hidden');
    } else {
      this.roomTextEl.textContent = `Room ${roomCode} · 1/2`;
      this.swapBtn.classList.remove('hidden');
    }
  }

  showToast(text: string): void {
    this.toastBanner.textContent = text;
    this.toastBanner.classList.remove('hidden');
    this.toastTimer = 3.0;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastBanner.classList.add('hidden');
      }
    }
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

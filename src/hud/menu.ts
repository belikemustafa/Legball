import {
  DEFAULT_MATCH_CONFIG,
  FORMATIONS,
  TACTICAL_STYLES,
  TEAMS,
  getTacticalStyle,
  getTeamById,
  type CameraMode,
  type ControlScheme,
  type DifficultyId,
  type FormationId,
  type MatchConfig,
  type TacticsConfig,
  type TeamColorId,
  type TeamDef,
} from '../game/data';
import { isTouchDevice } from '../game/input';

export type LobbyTabId = 'teams' | 'tactics' | 'settings';

export interface MenuControllerCallbacks {
  onStartMatch: (config: MatchConfig) => void;
  onToggleAudio: () => boolean;
  onControlSchemeChange: (scheme: ControlScheme) => void;
}

export function renderJerseySvg(team: TeamDef, number = 10, compact = false): string {
  const sizeAttr = compact ? 'width="38" height="40"' : 'class="jersey-svg"';
  return `
    <svg viewBox="0 0 96 100" ${sizeAttr} aria-hidden="true">
      <path d="M26 14 L38 10 Q48 18 58 10 L70 14 L88 30 L76 44 L66 36 L66 72 L30 72 L30 36 L20 44 L8 30 Z"
        fill="${team.jersey}" stroke="rgba(255,255,255,0.28)" stroke-width="2" />
      <path d="M38 10 Q48 20 58 10" fill="none" stroke="${team.trim}" stroke-width="3.5" />
      <rect x="30" y="74" width="16" height="18" rx="1.5" fill="${team.shorts}" stroke="rgba(255,255,255,0.18)" stroke-width="1.2" />
      <rect x="50" y="74" width="16" height="18" rx="1.5" fill="${team.shorts}" stroke="rgba(255,255,255,0.18)" stroke-width="1.2" />
      <text x="48" y="54" text-anchor="middle" font-family="Barlow Condensed, sans-serif" font-weight="800" font-size="24" fill="${team.textOnPrimary}">${number}</text>
    </svg>
  `;
}

export class GameMenuController {
  private readonly config: MatchConfig = structuredClone(DEFAULT_MATCH_CONFIG);
  private readonly callbacks: MenuControllerCallbacks;

  private readonly screenHome = document.getElementById('screen-home')!;
  private readonly screenLobby = document.getElementById('screen-lobby')!;
  private readonly matchHud = document.getElementById('match-hud')!;

  private readonly homePreviewStrip = document.getElementById('home-preview-strip')!;
  private readonly homeTeamCard = document.getElementById('home-team-card')!;
  private readonly awayTeamCard = document.getElementById('away-team-card')!;
  private readonly clashBanner = document.getElementById('kit-clash-banner')!;
  private readonly lobbySummary = document.getElementById('lobby-summary')!;
  private readonly gamepadBadge = document.getElementById('gamepad-badge')!;

  private readonly tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  private readonly panels: Record<LobbyTabId, HTMLElement> = {
    teams: document.getElementById('panel-teams')!,
    tactics: document.getElementById('panel-tactics')!,
    settings: document.getElementById('panel-settings')!,
  };

  private readonly tacticsCanvas = document.getElementById('tactics-board-canvas') as HTMLCanvasElement;
  private readonly tacticsCtx = this.tacticsCanvas.getContext('2d')!;
  private readonly tacticsClubLabel = document.getElementById('tactics-club-label')!;
  private readonly tacticsFormationBadge = document.getElementById('tactics-formation-badge')!;
  private readonly formationChips = document.getElementById('formation-chips')!;
  private readonly styleList = document.getElementById('tactic-style-list')!;
  private readonly styleDesc = document.getElementById('tactic-style-desc')!;

  private readonly sliderDepth = document.getElementById('slider-depth') as HTMLInputElement;
  private readonly sliderWidth = document.getElementById('slider-width') as HTMLInputElement;
  private readonly sliderPress = document.getElementById('slider-press') as HTMLInputElement;
  private readonly valDepth = document.getElementById('val-depth')!;
  private readonly valWidth = document.getElementById('val-width')!;
  private readonly valPress = document.getElementById('val-press')!;

  private readonly controlChips = document.getElementById('control-chips')!;
  private readonly durationChips = document.getElementById('duration-chips')!;
  private readonly difficultyChips = document.getElementById('difficulty-chips')!;
  private readonly cameraChips = document.getElementById('camera-chips')!;
  private readonly menuMuteBtn = document.getElementById('menu-btn-mute') as HTMLButtonElement;

  constructor(callbacks: MenuControllerCallbacks) {
    this.callbacks = callbacks;
    if (isTouchDevice()) {
      this.config.controlScheme = 'touch';
    }
    this.bindHomeEvents();
    this.bindLobbyEvents();
    this.renderAll();
  }

  private animateEnter(el: HTMLElement): void {
    el.classList.add('is-entering');
    el.hidden = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => el.classList.remove('is-entering'));
    });
  }

  showHome(): void {
    this.screenLobby.hidden = true;
    this.matchHud.hidden = true;
    this.animateEnter(this.screenHome);
    this.renderHomePreview();
  }

  showLobby(initialTab: LobbyTabId = 'teams'): void {
    this.screenHome.hidden = true;
    this.matchHud.hidden = true;
    this.animateEnter(this.screenLobby);
    this.selectTab(initialTab);
    this.renderAll();
  }

  showMatchHud(): void {
    this.screenHome.hidden = true;
    this.screenLobby.hidden = true;
    this.matchHud.hidden = false;
  }

  isLobbyOpen(): boolean {
    return !this.screenLobby.hidden;
  }

  setGamepadConnected(connected: boolean, label: string): void {
    this.gamepadBadge.hidden = !connected;
    if (connected) {
      this.gamepadBadge.textContent = label.toLowerCase().includes('xbox')
        ? 'XBOX PAD READY'
        : label.toLowerCase().includes('dual') || label.toLowerCase().includes('playstation')
          ? 'CONTROLLER READY'
          : 'JOYSTICK READY';
    }
  }

  syncQuickTactics(tactics: TacticsConfig): void {
    this.config.homeTactics = { ...tactics };
    this.renderTacticsControls();
    this.drawTacticsBoard();
    this.renderSummary();
  }

  syncMuteButton(muted: boolean): void {
    this.menuMuteBtn.textContent = muted ? 'AUDIO: OFF' : 'AUDIO: ON';
    this.menuMuteBtn.setAttribute('aria-pressed', String(muted));
  }

  getConfig(): MatchConfig {
    return structuredClone(this.config);
  }

  private bindHomeEvents(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.dataset.nav;
        if (nav === 'quick') {
          this.showMatchHud();
          this.callbacks.onStartMatch(this.getConfig());
        } else if (nav === 'tactics') {
          this.showLobby('tactics');
        } else if (nav === 'settings') {
          this.showLobby('settings');
        } else {
          this.showLobby('teams');
        }
      });
    });

    this.menuMuteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleAudio();
      this.syncMuteButton(muted);
    });
  }

  private bindLobbyEvents(): void {
    this.tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => {
        this.selectTab((tab.dataset.tab as LobbyTabId) ?? 'teams');
      });
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const next = this.tabs[(idx + dir + this.tabs.length) % this.tabs.length];
        next.focus();
        this.selectTab((next.dataset.tab as LobbyTabId) ?? 'teams');
      });
    });

    document.getElementById('btn-swap-teams')!.addEventListener('click', () => {
      const prevHome = this.config.homeTeam;
      this.config.homeTeam = this.config.awayTeam;
      this.config.awayTeam = prevHome;
      this.renderAll();
    });

    document.getElementById('btn-random-teams')!.addEventListener('click', () => {
      const i1 = Math.floor(Math.random() * TEAMS.length);
      let i2 = Math.floor(Math.random() * TEAMS.length);
      if (i2 === i1) i2 = (i1 + 1) % TEAMS.length;
      this.config.homeTeam = TEAMS[i1].id;
      this.config.awayTeam = TEAMS[i2].id;
      this.renderAll();
    });

    document.getElementById('btn-fix-clash')!.addEventListener('click', () => {
      const next = TEAMS.find((t) => t.id !== this.config.homeTeam);
      if (next) {
        this.config.awayTeam = next.id;
        this.renderAll();
      }
    });

    const onSlider = () => {
      this.config.homeTactics.depth = Number(this.sliderDepth.value);
      this.config.homeTactics.width = Number(this.sliderWidth.value);
      this.config.homeTactics.press = Number(this.sliderPress.value);
      this.valDepth.textContent = String(this.config.homeTactics.depth);
      this.valWidth.textContent = String(this.config.homeTactics.width);
      this.valPress.textContent = String(this.config.homeTactics.press);
      this.drawTacticsBoard();
    };
    this.sliderDepth.addEventListener('input', onSlider);
    this.sliderWidth.addEventListener('input', onSlider);
    this.sliderPress.addEventListener('input', onSlider);

    document.getElementById('btn-lobby-back')!.addEventListener('click', () => this.showHome());
    document.getElementById('btn-play-match')!.addEventListener('click', () => {
      this.showMatchHud();
      this.callbacks.onStartMatch(this.getConfig());
    });
  }

  private selectTab(id: LobbyTabId): void {
    for (const tab of this.tabs) {
      const active = tab.dataset.tab === id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    (Object.keys(this.panels) as LobbyTabId[]).forEach((key) => {
      this.panels[key].hidden = key !== id;
    });
    if (id === 'tactics') {
      this.drawTacticsBoard();
    }
  }

  private renderAll(): void {
    this.renderHomePreview();
    this.renderTeamCards();
    this.renderTacticsControls();
    this.renderSettingsControls();
    this.drawTacticsBoard();
    this.renderSummary();
  }

  private renderHomePreview(): void {
    const home = getTeamById(this.config.homeTeam);
    const away = getTeamById(this.config.awayTeam);
    this.homePreviewStrip.innerHTML = `
      <div class="preview-club">
        ${renderJerseySvg(home, 9, true)}
        <div class="preview-club-info">
          <span class="preview-club-code">${home.short}</span>
          <span class="preview-club-form">${this.config.homeTactics.formation}</span>
        </div>
      </div>
      <span class="preview-vs">VS</span>
      <div class="preview-club">
        <div class="preview-club-info" style="text-align:right">
          <span class="preview-club-code">${away.short}</span>
          <span class="preview-club-form">${this.config.awayTactics.formation}</span>
        </div>
        ${renderJerseySvg(away, 10, true)}
      </div>
    `;
  }

  private renderTeamCards(): void {
    this.renderSingleTeamCard(this.homeTeamCard, 'home', this.config.homeTeam);
    this.renderSingleTeamCard(this.awayTeamCard, 'away', this.config.awayTeam);
    this.clashBanner.hidden = this.config.homeTeam !== this.config.awayTeam;
  }

  private renderSingleTeamCard(container: HTMLElement, side: 'home' | 'away', selectedId: TeamColorId): void {
    const team = getTeamById(selectedId);
    const isHome = side === 'home';

    container.innerHTML = `
      <div>
        <div class="team-side-tag">${isHome ? 'HOME · YOU CONTROL' : 'AWAY · CPU OPPONENT'}</div>
        <div class="team-hero">
          ${renderJerseySvg(team, isHome ? 9 : 10, false)}
          <div>
            <h3 class="team-club-name">${team.name.toUpperCase()}</h3>
            <div class="team-club-sub">11-A-SIDE · ${isHome ? this.config.homeTactics.formation : this.config.awayTactics.formation}</div>
          </div>
        </div>
        <div class="ratings-list">
          <div class="rating-row">
            <span>ATT</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${team.ratings.att}%"></div></div>
            <span>${team.ratings.att}</span>
          </div>
          <div class="rating-row">
            <span>MID</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${team.ratings.mid}%"></div></div>
            <span>${team.ratings.mid}</span>
          </div>
          <div class="rating-row">
            <span>DEF</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${team.ratings.def}%"></div></div>
            <span>${team.ratings.def}</span>
          </div>
        </div>
      </div>
      <div>
        <div class="group-label" style="margin-bottom:8px">JERSEY COLOR</div>
        <div class="swatch-grid">
          ${TEAMS.map(
            (t) => `
              <button type="button" class="swatch-btn" data-side="${side}" data-team="${t.id}" aria-pressed="${t.id === selectedId}" aria-label="${t.name} (${t.short})">
                <span class="swatch-dot" style="background:${t.jersey}"></span>
                <span>${t.short}</span>
              </button>
            `
          ).join('')}
        </div>
      </div>
    `;

    container.querySelectorAll<HTMLButtonElement>('.swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const teamId = btn.dataset.team as TeamColorId;
        if (side === 'home') this.config.homeTeam = teamId;
        else this.config.awayTeam = teamId;
        this.renderAll();
      });
    });
  }

  private renderTacticsControls(): void {
    const home = getTeamById(this.config.homeTeam);
    this.tacticsClubLabel.textContent = `${home.name.toUpperCase()} · 11-A-SIDE`;
    this.tacticsFormationBadge.textContent = this.config.homeTactics.formation;

    const formations = Object.keys(FORMATIONS) as FormationId[];
    this.formationChips.innerHTML = formations
      .map(
        (f) => `
          <button type="button" class="fc-chip" data-formation="${f}" aria-pressed="${f === this.config.homeTactics.formation}">${f}</button>
        `
      )
      .join('');
    this.formationChips.querySelectorAll<HTMLButtonElement>('[data-formation]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.homeTactics.formation = btn.dataset.formation as FormationId;
        this.renderTacticsControls();
        this.drawTacticsBoard();
        this.renderSummary();
        this.renderHomePreview();
      });
    });

    this.styleList.innerHTML = TACTICAL_STYLES.map(
      (st) => `
        <button type="button" class="fc-chip" data-style="${st.id}" aria-pressed="${st.id === this.config.homeTactics.style}">
          ${st.hotkey}. ${st.label.toUpperCase()}
        </button>
      `
    ).join('');
    this.styleList.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = getTacticalStyle(btn.dataset.style as TacticsConfig['style']);
        this.config.homeTactics.style = preset.id;
        this.config.homeTactics.depth = preset.defLine;
        this.config.homeTactics.width = preset.width;
        this.config.homeTactics.press = preset.press;
        this.renderTacticsControls();
        this.drawTacticsBoard();
        this.renderSummary();
      });
    });

    const activeStyle = getTacticalStyle(this.config.homeTactics.style);
    this.styleDesc.textContent = activeStyle.description;

    this.sliderDepth.value = String(this.config.homeTactics.depth);
    this.sliderWidth.value = String(this.config.homeTactics.width);
    this.sliderPress.value = String(this.config.homeTactics.press);
    this.valDepth.textContent = String(this.config.homeTactics.depth);
    this.valWidth.textContent = String(this.config.homeTactics.width);
    this.valPress.textContent = String(this.config.homeTactics.press);
  }

  private renderSettingsControls(): void {
    const controls: Array<{ id: ControlScheme; label: string }> = [
      { id: 'auto', label: 'AUTO DETECT' },
      { id: 'keyboard', label: 'KEYBOARD ONLY' },
      { id: 'mouse_keyboard', label: 'MOUSE + KEYS' },
      { id: 'gamepad', label: 'JOYSTICK ONLY' },
      { id: 'touch', label: 'MOBILE TOUCH' },
    ];
    this.controlChips.innerHTML = controls
      .map(
        (c) =>
          `<button type="button" class="fc-chip" data-ctrl="${c.id}" aria-pressed="${c.id === this.config.controlScheme}">${c.label}</button>`
      )
      .join('');
    this.controlChips.querySelectorAll<HTMLButtonElement>('[data-ctrl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.controlScheme = btn.dataset.ctrl as ControlScheme;
        this.callbacks.onControlSchemeChange(this.config.controlScheme);
        this.renderSettingsControls();
      });
    });

    const durations = [
      { sec: 180, label: '3 MIN' },
      { sec: 300, label: '5 MIN' },
      { sec: 480, label: '8 MIN' },
    ];
    this.durationChips.innerHTML = durations
      .map(
        (d) =>
          `<button type="button" class="fc-chip" data-dur="${d.sec}" aria-pressed="${d.sec === this.config.durationSeconds}">${d.label}</button>`
      )
      .join('');
    this.durationChips.querySelectorAll<HTMLButtonElement>('[data-dur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.durationSeconds = Number(btn.dataset.dur);
        this.renderSettingsControls();
        this.renderSummary();
      });
    });

    const diffs: Array<{ id: DifficultyId; label: string }> = [
      { id: 'amateur', label: 'AMATEUR' },
      { id: 'pro', label: 'PRO' },
      { id: 'world_class', label: 'WORLD CLASS' },
    ];
    this.difficultyChips.innerHTML = diffs
      .map(
        (d) =>
          `<button type="button" class="fc-chip" data-diff="${d.id}" aria-pressed="${d.id === this.config.difficulty}">${d.label}</button>`
      )
      .join('');
    this.difficultyChips.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.difficulty = btn.dataset.diff as DifficultyId;
        this.renderSettingsControls();
        this.renderSummary();
      });
    });

    const cams: Array<{ id: CameraMode; label: string }> = [
      { id: 'broadcast', label: 'BROADCAST' },
      { id: 'broadcast_wide', label: 'BROADCAST WIDE' },
      { id: 'follow', label: 'DYNAMIC FOLLOW' },
    ];
    this.cameraChips.innerHTML = cams
      .map(
        (c) =>
          `<button type="button" class="fc-chip" data-cam="${c.id}" aria-pressed="${c.id === this.config.cameraMode}">${c.label}</button>`
      )
      .join('');
    this.cameraChips.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.cameraMode = btn.dataset.cam as CameraMode;
        this.renderSettingsControls();
      });
    });
  }

  private drawTacticsBoard(): void {
    const ctx = this.tacticsCtx;
    const w = this.tacticsCanvas.width;
    const h = this.tacticsCanvas.height;
    const pad = 16;
    const pw = w - pad * 2;
    const ph = h - pad * 2;

    ctx.fillStyle = '#1b4722';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(pad, pad + (ph / 10) * i, pw, ph / 10);
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.36)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(pad, pad, pw, ph);
    ctx.beginPath();
    ctx.moveTo(pad, h / 2);
    ctx.lineTo(w - pad, h / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeRect(w / 2 - 76, pad, 152, 56);
    ctx.strokeRect(w / 2 - 76, h - pad - 56, 152, 56);

    const home = getTeamById(this.config.homeTeam);
    const slots = FORMATIONS[this.config.homeTactics.formation];
    const depthShift = ((this.config.homeTactics.depth - 50) / 50) * 0.08;
    const widthScale = 0.78 + (this.config.homeTactics.width / 100) * 0.36;

    for (const slot of slots) {
      const adjNx = slot.role === 'gk' ? slot.nx : Math.min(-0.02, slot.nx + depthShift);
      const adjNz = slot.nz * widthScale;

      const cx = w / 2 + adjNz * pw;
      const cy = h - pad - ((adjNx + 0.5) * ph * 1.15);

      ctx.fillStyle = slot.role === 'gk' ? home.gkJersey : home.jersey;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = slot.role === 'gk' ? '#ffffff' : home.textOnPrimary;
      ctx.font = '700 11px Barlow Condensed, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slot.number), cx, cy + 0.5);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px Inter, sans-serif';
      ctx.fillText(slot.label, cx, cy + 20);
    }
  }

  private renderSummary(): void {
    const home = getTeamById(this.config.homeTeam);
    const away = getTeamById(this.config.awayTeam);
    const style = getTacticalStyle(this.config.homeTactics.style);
    const mins = Math.round(this.config.durationSeconds / 60);
    this.lobbySummary.textContent = `${home.short} (${this.config.homeTactics.formation} · ${style.label.toUpperCase()}) VS ${away.short} · ${mins} MIN`;
  }
}

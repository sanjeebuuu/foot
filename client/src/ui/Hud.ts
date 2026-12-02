import { MatchSnapshot, PlayerSnapshot } from '@football/shared';

export class Hud {
  private root: HTMLElement;
  private scoreBlueEl!: HTMLElement;
  private scoreRedEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private phaseBadgeEl!: HTMLElement;
  private pingEl!: HTMLElement;
  private staminaFillEl!: HTMLElement;
  private chargeWrapEl!: HTMLElement;
  private chargeLabelEl!: HTMLElement;
  private chargeFillEl!: HTMLElement;
  private tackleCdEl!: HTMLElement;
  private diveCdEl!: HTMLElement;
  private gkControlsEl!: HTMLElement;
  private goalBannerEl!: HTMLElement;
  private goalTitleEl!: HTMLElement;
  private goalSubEl!: HTMLElement;
  private controlsOverlayEl!: HTMLElement;
  private aimDotEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;

  constructor(
    container: HTMLElement,
    private onToggleMute: () => boolean,
    private onLeaveMatch: () => void
  ) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer hidden';
    this.root.innerHTML = `
      <div class="hud-top-left">
        <button class="hud-btn" id="hud-btn-leave" type="button">Menu</button>
        <button class="hud-btn" id="hud-btn-mute" type="button">Sound: ON</button>
      </div>

      <div class="hud-scoreboard">
        <div class="team-box blue">
          <span class="team-tag">BLUE</span>
          <span class="team-score" id="hud-score-blue">0</span>
        </div>
        <div class="clock-box">
          <span id="hud-timer">05:00</span>
          <span class="phase-tag" id="hud-phase">KICKOFF</span>
        </div>
        <div class="team-box red">
          <span class="team-score" id="hud-score-red">0</span>
          <span class="team-tag">RED</span>
        </div>
      </div>

      <div class="hud-top-right">
        <div class="hud-pill" id="hud-ping">PING: -- ms</div>
        <button class="hud-btn" id="hud-btn-controls" type="button">Controls [H]</button>
      </div>

      <div class="aim-reticle" id="hud-aim-dot"></div>

      <div class="goal-banner hidden" id="hud-goal-banner">
        <div class="goal-title" id="hud-goal-title">GOAL!</div>
        <div class="goal-sub" id="hud-goal-sub"></div>
      </div>

      <div class="hud-bottom-center">
        <div class="charge-wrap hidden" id="hud-charge-wrap">
          <span class="charge-label" id="hud-charge-label">SHOOT</span>
          <div class="bar-track"><div class="bar-fill charge" id="hud-charge-fill"></div></div>
        </div>
        <div class="stamina-wrap">
          <span class="stamina-label">STAMINA</span>
          <div class="bar-track"><div class="bar-fill stamina" id="hud-stamina-fill"></div></div>
        </div>
        <div class="ability-row">
          <div class="ability-chip" id="hud-tackle-cd"><kbd>Q</kbd> Tackle: Ready</div>
          <div class="ability-chip hidden" id="hud-dive-cd"><kbd>1/2/3</kbd> Dive: Ready</div>
        </div>
      </div>

      <div class="controls-overlay hidden" id="hud-controls-overlay">
        <div class="controls-card">
          <h3>Controls</h3>
          <div class="ctrl-grid">
            <span>Move</span><span><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></span>
            <span>Aim / Camera</span><span><kbd>Click</kbd> lock mouse</span>
            <span>Sprint</span><span><kbd>Shift</kbd></span>
            <span>Pass (hold/release)</span><span><kbd>E</kbd> or <kbd>RMB</kbd></span>
            <span>Shoot (hold/release)</span><span><kbd>Space</kbd> or <kbd>LMB</kbd></span>
            <span>Lofted Shot</span><span>Hold <kbd>R</kbd> / <kbd>Ctrl</kbd> + Shoot</span>
            <span>Tackle</span><span><kbd>Q</kbd></span>
            <span>Press Carrier</span><span>Hold <kbd>F</kbd></span>
            <span>GK Dive (L / Up / R)</span><span><kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> or <kbd>Alt</kbd>+<kbd>LMB</kbd></span>
            <span>Camera View</span><span><kbd>C</kbd> (3rd person / Broadcast)</span>
            <span>Toggle Help / Mute</span><span><kbd>H</kbd> / <kbd>M</kbd></span>
          </div>
          <div class="ctrl-note" id="hud-gk-note">Goalkeeper: Hold ball up to 4s &bull; <kbd>E</kbd>/<kbd>RMB</kbd> Throw &bull; <kbd>Space</kbd>/<kbd>LMB</kbd> Punt</div>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    this.scoreBlueEl = this.root.querySelector('#hud-score-blue')!;
    this.scoreRedEl = this.root.querySelector('#hud-score-red')!;
    this.timerEl = this.root.querySelector('#hud-timer')!;
    this.phaseBadgeEl = this.root.querySelector('#hud-phase')!;
    this.pingEl = this.root.querySelector('#hud-ping')!;
    this.staminaFillEl = this.root.querySelector('#hud-stamina-fill')!;
    this.chargeWrapEl = this.root.querySelector('#hud-charge-wrap')!;
    this.chargeLabelEl = this.root.querySelector('#hud-charge-label')!;
    this.chargeFillEl = this.root.querySelector('#hud-charge-fill')!;
    this.tackleCdEl = this.root.querySelector('#hud-tackle-cd')!;
    this.diveCdEl = this.root.querySelector('#hud-dive-cd')!;
    this.gkControlsEl = this.root.querySelector('#hud-gk-note')!;
    this.goalBannerEl = this.root.querySelector('#hud-goal-banner')!;
    this.goalTitleEl = this.root.querySelector('#hud-goal-title')!;
    this.goalSubEl = this.root.querySelector('#hud-goal-sub')!;
    this.controlsOverlayEl = this.root.querySelector('#hud-controls-overlay')!;
    this.aimDotEl = this.root.querySelector('#hud-aim-dot')!;
    this.muteBtnEl = this.root.querySelector('#hud-btn-mute')!;

    this.root.querySelector('#hud-btn-controls')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleControls();
    });
    this.muteBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.syncMuteLabel(this.onToggleMute());
    });
    this.root.querySelector('#hud-btn-leave')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onLeaveMatch();
    });
  }

  public syncMuteLabel(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? 'Sound: OFF' : 'Sound: ON';
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  public toggleControls(): void {
    this.controlsOverlayEl.classList.toggle('hidden');
  }

  public setPing(ms: number | null): void {
    this.pingEl.textContent = ms === null ? 'OFFLINE' : `PING: ${Math.round(ms)} ms`;
  }

  public update(snapshot: MatchSnapshot, localPlayer: PlayerSnapshot | undefined, pointerLocked: boolean): void {
    this.scoreBlueEl.textContent = String(snapshot.scoreBlue);
    this.scoreRedEl.textContent = String(snapshot.scoreRed);

    const secs = Math.ceil(snapshot.matchTimeRemaining);
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    this.timerEl.textContent = snapshot.phase === 'golden_goal' ? 'OT' : `${mm}:${ss}`;

    const phaseLabel =
      snapshot.phase === 'golden_goal'
        ? 'GOLDEN GOAL'
        : snapshot.phase === 'kickoff'
          ? 'KICKOFF'
          : snapshot.phase === 'goal'
            ? 'GOAL!'
            : snapshot.phase === 'finished'
              ? 'FULL TIME'
              : 'LIVE';
    this.phaseBadgeEl.textContent = phaseLabel;

    if (snapshot.phase === 'goal') {
      this.goalBannerEl.classList.remove('hidden');
      this.goalBannerEl.classList.toggle('blue', snapshot.lastScorerTeam === 'blue');
      this.goalBannerEl.classList.toggle('red', snapshot.lastScorerTeam === 'red');
      this.goalTitleEl.textContent = `${snapshot.lastScorerTeam === 'blue' ? 'BLUE' : 'RED'} SCORES!`;
      this.goalSubEl.textContent = snapshot.lastScorerName ? `Scored by ${snapshot.lastScorerName}` : '';
    } else {
      this.goalBannerEl.classList.add('hidden');
    }

    this.aimDotEl.classList.toggle('hidden', !pointerLocked);

    if (!localPlayer) return;

    this.staminaFillEl.style.width = `${Math.max(0, Math.min(100, localPlayer.stamina))}%`;

    if (localPlayer.chargeType !== 'none') {
      this.chargeWrapEl.classList.remove('hidden');
      this.chargeLabelEl.textContent = localPlayer.chargeType === 'shoot' ? 'SHOOT POWER' : 'PASS POWER';
      this.chargeFillEl.style.width = `${Math.min(100, Math.round(localPlayer.chargeRatio * 100))}%`;
    } else {
      this.chargeWrapEl.classList.add('hidden');
    }

    if (localPlayer.role === 'keeper') {
      this.tackleCdEl.classList.add('hidden');
      this.diveCdEl.classList.remove('hidden');
      this.gkControlsEl.classList.remove('hidden');
      if (localPlayer.diveCooldown > 0) {
        this.diveCdEl.innerHTML = `<kbd>1/2/3</kbd> Dive: ${localPlayer.diveCooldown.toFixed(1)}s`;
        this.diveCdEl.classList.add('cooling');
      } else {
        this.diveCdEl.innerHTML = `<kbd>1/2/3</kbd> Dive: Ready`;
        this.diveCdEl.classList.remove('cooling');
      }
    } else {
      this.tackleCdEl.classList.remove('hidden');
      this.diveCdEl.classList.add('hidden');
      this.gkControlsEl.classList.add('hidden');
      if (localPlayer.tackleCooldown > 0) {
        this.tackleCdEl.innerHTML = `<kbd>Q</kbd> Tackle: ${localPlayer.tackleCooldown.toFixed(1)}s`;
        this.tackleCdEl.classList.add('cooling');
      } else {
        this.tackleCdEl.innerHTML = `<kbd>Q</kbd> Tackle: Ready`;
        this.tackleCdEl.classList.remove('cooling');
      }
    }
  }

  public dispose(): void {
    this.root.remove();
  }
}

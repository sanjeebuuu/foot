import { MatchMode, PlayerSnapshot, Role, RoomStateInfo, Team } from '@football/shared';
import { SavedReconnectInfo } from '../net/NetClient';

export interface MenuCallbacks {
  onQuickPlay: (name: string, mode: MatchMode) => void;
  onCreatePrivate: (name: string, mode: MatchMode) => void;
  onJoinCode: (name: string, code: string) => void;
  onPractice: (name: string, mode: MatchMode) => void;
  onSoloPractice: (name: string) => void;
  onReconnect: (info: SavedReconnectInfo) => void;
  onSelectSlot: (team: Team, role: Role) => void;
  onToggleReady: (ready: boolean) => void;
  onStartMatch: () => void;
  onLeaveLobby: () => void;
  onRematch: () => void;
  onBackToMenu: () => void;
}

export class MenuOverlay {
  private root: HTMLElement;
  private mainCard: HTMLElement;
  private lobbyCard: HTMLElement;
  private postMatchCard: HTMLElement;
  private errorBanner: HTMLElement;
  private reconnectBar: HTMLElement;
  private reconnectBtn: HTMLButtonElement;
  private nameInput: HTMLInputElement;
  private codeInput: HTMLInputElement;
  private modeButtons: NodeListOf<HTMLButtonElement>;
  private selectedMode: MatchMode = '3v3';
  private reconnectInfo: SavedReconnectInfo | null = null;
  private localReady = false;

  constructor(container: HTMLElement, private callbacks: MenuCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'menu-backdrop';
    this.root.innerHTML = `
      <div class="menu-card" id="menu-main-card">
        <div class="brand-header">
          <div class="brand-badge">3D MULTIPLAYER</div>
          <h1>FOOTBALL</h1>
          <p>Physics-driven Rematch-style arena football. 2v2 / 3v3 / 4v4 with smart bots.</p>
        </div>

        <div class="reconnect-bar hidden" id="menu-reconnect-bar">
          <span>Active match found — reclaim your slot?</span>
          <button class="btn primary" id="btn-reconnect" type="button">Reconnect</button>
        </div>

        <div class="error-banner hidden" id="menu-error"></div>

        <label class="field-label" for="menu-name-input">Player Name</label>
        <input id="menu-name-input" class="text-input" type="text" maxlength="16" placeholder="Striker" value="Striker" />

        <label class="field-label">Match Mode</label>
        <div class="mode-row">
          <button class="mode-btn" data-mode="2v2" type="button">2v2</button>
          <button class="mode-btn active" data-mode="3v3" type="button">3v3</button>
          <button class="mode-btn" data-mode="4v4" type="button">4v4</button>
        </div>

        <div class="menu-actions">
          <button class="btn primary" id="btn-quick-play" type="button">Quick Play</button>
          <button class="btn secondary" id="btn-create-private" type="button">Create Private Room</button>
          <button class="btn ghost" id="btn-practice" type="button">Offline Practice (vs Bots)</button>
          <button class="btn ghost" id="btn-solo-practice" type="button">Solo Practice (Dribble &amp; Shoot)</button>
        </div>

        <div class="join-row">
          <input id="menu-code-input" class="text-input code-input" type="text" maxlength="6" placeholder="ROOM CODE" />
          <button class="btn secondary" id="btn-join-code" type="button">Join Room</button>
        </div>
      </div>

      <div class="menu-card hidden" id="menu-lobby-card">
        <div class="lobby-top">
          <div>
            <span class="brand-badge" id="lobby-mode-badge">3V3</span>
            <h2>Room <span id="lobby-room-code">-----</span></h2>
          </div>
          <button class="btn ghost small" id="btn-copy-code" type="button">Copy Code</button>
        </div>
        <p class="lobby-hint">Click any open slot to choose your team & role. Empty slots are filled with bots.</p>

        <div class="teams-grid">
          <div class="team-col blue">
            <h3>BLUE TEAM</h3>
            <div id="lobby-slots-blue"></div>
          </div>
          <div class="team-col red">
            <h3>RED TEAM</h3>
            <div id="lobby-slots-red"></div>
          </div>
        </div>

        <div class="lobby-footer">
          <button class="btn ghost" id="btn-leave-lobby" type="button">Leave</button>
          <button class="btn secondary" id="btn-ready" type="button">Ready</button>
          <button class="btn primary" id="btn-start-match" type="button">Start Match</button>
        </div>
      </div>

      <div class="menu-card hidden" id="menu-postmatch-card">
        <div class="brand-header">
          <div class="brand-badge">FULL TIME</div>
          <h1 id="post-winner-title">BLUE WINS!</h1>
          <div class="post-score" id="post-final-score">0 - 0</div>
        </div>
        <div class="mvp-banner hidden" id="post-mvp-banner"></div>
        <div class="stats-table-wrap" id="post-stats-table"></div>
        <div class="menu-actions">
          <button class="btn primary" id="btn-rematch" type="button">Rematch</button>
          <button class="btn ghost" id="btn-back-menu" type="button">Back to Menu</button>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    this.mainCard = this.root.querySelector('#menu-main-card')!;
    this.lobbyCard = this.root.querySelector('#menu-lobby-card')!;
    this.postMatchCard = this.root.querySelector('#menu-postmatch-card')!;
    this.errorBanner = this.root.querySelector('#menu-error')!;
    this.reconnectBar = this.root.querySelector('#menu-reconnect-bar')!;
    this.reconnectBtn = this.root.querySelector('#btn-reconnect')!;
    this.nameInput = this.root.querySelector('#menu-name-input')!;
    this.codeInput = this.root.querySelector('#menu-code-input')!;
    this.modeButtons = this.root.querySelectorAll('.mode-btn');

    try {
      const savedName = localStorage.getItem('football_player_name');
      if (savedName) this.nameInput.value = savedName;
    } catch {
      // Ignore storage access errors in restricted browsers
    }

    this.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.modeButtons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedMode = (btn.dataset.mode as MatchMode) || '3v3';
      });
    });

    const getName = (): string => {
      const val = this.nameInput.value.trim() || 'Striker';
      try {
        localStorage.setItem('football_player_name', val);
      } catch {
        // Ignore storage errors
      }
      return val;
    };

    this.root.querySelector('#btn-quick-play')?.addEventListener('click', () => {
      this.clearError();
      this.callbacks.onQuickPlay(getName(), this.selectedMode);
    });

    this.root.querySelector('#btn-create-private')?.addEventListener('click', () => {
      this.clearError();
      this.callbacks.onCreatePrivate(getName(), this.selectedMode);
    });

    this.root.querySelector('#btn-join-code')?.addEventListener('click', () => {
      this.clearError();
      const code = this.codeInput.value.trim().toUpperCase();
      if (!code) {
        this.showError('Enter a room code first.');
        return;
      }
      this.callbacks.onJoinCode(getName(), code);
    });

    this.root.querySelector('#btn-practice')?.addEventListener('click', () => {
      this.clearError();
      this.callbacks.onPractice(getName(), this.selectedMode);
    });

    this.root.querySelector('#btn-solo-practice')?.addEventListener('click', () => {
      this.clearError();
      this.callbacks.onSoloPractice(getName());
    });

    this.reconnectBtn.addEventListener('click', () => {
      if (this.reconnectInfo) {
        this.callbacks.onReconnect(this.reconnectInfo);
      }
    });

    this.root.querySelector('#btn-copy-code')?.addEventListener('click', () => {
      const code = this.root.querySelector('#lobby-room-code')?.textContent || '';
      navigator.clipboard?.writeText(code).catch(() => {});
    });

    this.root.querySelector('#btn-leave-lobby')?.addEventListener('click', () => {
      this.callbacks.onLeaveLobby();
    });

    this.root.querySelector('#btn-ready')?.addEventListener('click', () => {
      this.localReady = !this.localReady;
      this.callbacks.onToggleReady(this.localReady);
    });

    this.root.querySelector('#btn-start-match')?.addEventListener('click', () => {
      this.callbacks.onStartMatch();
    });

    this.root.querySelector('#btn-rematch')?.addEventListener('click', () => {
      this.callbacks.onRematch();
    });

    this.root.querySelector('#btn-back-menu')?.addEventListener('click', () => {
      this.callbacks.onBackToMenu();
    });
  }

  public setReconnectCandidate(info: SavedReconnectInfo | null): void {
    this.reconnectInfo = info;
    this.reconnectBar.classList.toggle('hidden', !info);
  }

  public showError(msg: string): void {
    this.errorBanner.textContent = msg;
    this.errorBanner.classList.remove('hidden');
  }

  public clearError(): void {
    this.errorBanner.classList.add('hidden');
  }

  public showMain(): void {
    this.root.classList.remove('hidden');
    this.mainCard.classList.remove('hidden');
    this.lobbyCard.classList.add('hidden');
    this.postMatchCard.classList.add('hidden');
  }

  public showLobby(room: RoomStateInfo, localPlayerId: string): void {
    this.root.classList.remove('hidden');
    this.mainCard.classList.add('hidden');
    this.lobbyCard.classList.remove('hidden');
    this.postMatchCard.classList.add('hidden');

    this.root.querySelector('#lobby-room-code')!.textContent = room.roomCode;
    this.root.querySelector('#lobby-mode-badge')!.textContent = room.mode.toUpperCase();

    const blueEl = this.root.querySelector('#lobby-slots-blue')!;
    const redEl = this.root.querySelector('#lobby-slots-red')!;
    blueEl.innerHTML = '';
    redEl.innerHTML = '';

    for (const slot of room.slots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isMe = slot.playerId === localPlayerId;
      btn.className = `slot-item ${slot.playerId ? 'occupied' : 'open'} ${isMe ? 'me' : ''}`;

      const roleTag = slot.role === 'keeper' ? 'GK' : 'OUT';
      const label = slot.playerId ? slot.playerName || 'Player' : 'Bot (Click to Join)';
      const status = slot.playerId ? (slot.ready ? 'READY' : 'WAIT') : 'BOT';
      btn.innerHTML = `<span class="role-badge">${roleTag}</span><span class="slot-name">${escapeHtml(label)}</span><span class="slot-status">${status}</span>`;

      if (!slot.playerId) {
        btn.addEventListener('click', () => {
          this.callbacks.onSelectSlot(slot.team, slot.role);
        });
      }

      (slot.team === 'blue' ? blueEl : redEl).appendChild(btn);
    }

    const startBtn = this.root.querySelector('#btn-start-match') as HTMLButtonElement;
    const isHost = room.hostId === localPlayerId;
    startBtn.classList.toggle('hidden', !isHost);
  }

  public showPostMatch(
    winner: Team | null,
    scoreBlue: number,
    scoreRed: number,
    canRematch: boolean,
    players: PlayerSnapshot[] = []
  ): void {
    this.root.classList.remove('hidden');
    this.mainCard.classList.add('hidden');
    this.lobbyCard.classList.add('hidden');
    this.postMatchCard.classList.remove('hidden');

    this.root.querySelector('#post-winner-title')!.textContent =
      winner === 'blue' ? 'BLUE WINS!' : winner === 'red' ? 'RED WINS!' : 'FULL TIME';
    this.root.querySelector('#post-final-score')!.textContent = `${scoreBlue} - ${scoreRed}`;

    const mvpBanner = this.root.querySelector('#post-mvp-banner')!;
    const statsWrap = this.root.querySelector('#post-stats-table')!;

    if (players.length > 0) {
      const scored = players
        .map((p) => {
          const s = p.stats ?? { goals: 0, assists: 0, saves: 0, tackles: 0 };
          const pts =
            s.goals * 4 + s.assists * 3 + s.saves * 2 + s.tackles * 1 + (winner && p.team === winner ? 0.5 : 0);
          return { p, s, pts };
        })
        .sort((a, b) => b.pts - a.pts);

      const mvp = scored[0]!;
      mvpBanner.classList.remove('hidden');
      mvpBanner.innerHTML = `<span class="mvp-crown">🏆 MATCH MVP</span> <strong>${escapeHtml(mvp.p.name)}</strong> <span class="mvp-meta">(${mvp.p.team.toUpperCase()} &bull; ${mvp.s.goals}G ${mvp.s.assists}A ${mvp.s.saves}SV ${mvp.s.tackles}TKL)</span>`;

      const rows = scored
        .map(
          ({ p, s }, idx) => `
          <tr class="${idx === 0 ? 'mvp-row' : ''} team-${p.team}">
            <td>${idx === 0 ? '🏆 ' : ''}${escapeHtml(p.name)}</td>
            <td>${p.team.toUpperCase()}</td>
            <td>${s.goals}</td>
            <td>${s.assists}</td>
            <td>${s.saves}</td>
            <td>${s.tackles}</td>
          </tr>`
        )
        .join('');

      statsWrap.innerHTML = `
        <table class="stats-table">
          <thead><tr><th>Player</th><th>Team</th><th>G</th><th>A</th><th>SV</th><th>TKL</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>`;
    } else {
      mvpBanner.classList.add('hidden');
      statsWrap.innerHTML = '';
    }

    const rematchBtn = this.root.querySelector('#btn-rematch') as HTMLButtonElement;
    rematchBtn.classList.toggle('hidden', !canRematch);
  }

  public hide(): void {
    this.root.classList.add('hidden');
  }
}

function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  );
}

import { DiveDirection, PlayerInput } from '@football/shared';

export interface CameraModeListener {
  (): void;
}

/**
 * Clean input abstraction supporting keyboard + mouse (and extensible to gamepad later).
 */
export class InputManager {
  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  private seq = 0;
  private enabled = false;

  private aimYaw = 0;
  private lastMouseDeltaX = 0;
  private curveAccum = 0;
  private pointerLocked = false;
  private pendingTackle = false;
  private pendingSkill = false;
  private pendingDive: DiveDirection = 0;
  private onCamToggle: CameraModeListener | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    canvas.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.mouseButtons.clear();
      this.pendingTackle = false;
      this.pendingSkill = false;
      this.pendingDive = 0;
      this.curveAccum = 0;
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
  }

  public setCameraToggleListener(cb: CameraModeListener): void {
    this.onCamToggle = cb;
  }

  public getAimYaw(): number {
    return this.aimYaw;
  }

  public setAimYaw(yaw: number): void {
    this.aimYaw = yaw;
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public requestLock(): void {
    if (this.enabled && !this.pointerLocked && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  }

  public sampleInput(cameraYaw: number): PlayerInput {
    let rawForward = 0;
    let rawRight = 0;

    if (this.enabled) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) rawForward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) rawForward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawRight += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawRight -= 1;
    }

    const len = Math.hypot(rawForward, rawRight);
    if (len > 1) {
      rawForward /= len;
      rawRight /= len;
    }

    const cos = Math.cos(cameraYaw);
    const sin = Math.sin(cameraYaw);
    const moveX = rawForward * cos - rawRight * sin;
    const moveZ = rawForward * sin + rawRight * cos;

    const sprint = this.enabled && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const passHold = this.enabled && (this.keys.has('KeyE') || this.keys.has('KeyR'));
    const lofted =
      this.enabled &&
      (this.mouseButtons.has(2) || this.keys.has('KeyR') || this.keys.has('ControlLeft'));
    const shootHold =
      this.enabled &&
      (this.keys.has('Space') || this.mouseButtons.has(0) || this.mouseButtons.has(2));
    const press = this.enabled && this.keys.has('KeyF');

    let curve = 0;
    if (shootHold) {
      if (this.keys.has('KeyZ')) this.curveAccum = Math.max(-1, this.curveAccum - 0.06);
      else if (this.keys.has('KeyX')) this.curveAccum = Math.min(1, this.curveAccum + 0.06);
      curve = this.curveAccum;
    } else {
      this.curveAccum = 0;
    }

    const tackle = this.enabled && this.pendingTackle;
    this.pendingTackle = false;

    const skillMove = this.enabled && this.pendingSkill;
    this.pendingSkill = false;

    const dive = this.enabled ? this.pendingDive : 0;
    this.pendingDive = 0;

    this.seq += 1;
    return {
      seq: this.seq,
      moveX,
      moveZ,
      aimYaw: this.aimYaw,
      sprint,
      passHold,
      shootHold,
      lofted,
      curve,
      tackle,
      press,
      skillMove,
      dive,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      if (document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
      }
    }
    this.keys.add(e.code);

    if (!e.repeat) {
      if (e.code === 'KeyQ') this.pendingTackle = true;
      if (e.code === 'KeyV') this.pendingSkill = true;
      if (e.code === 'Digit1') this.pendingDive = 1;
      if (e.code === 'Digit2') this.pendingDive = 2;
      if (e.code === 'Digit3') this.pendingDive = 3;
      if (e.code === 'Space' && (this.keys.has('KeyA') || this.keys.has('ArrowLeft'))) {
        this.pendingDive = 1;
      } else if (e.code === 'Space' && (this.keys.has('KeyD') || this.keys.has('ArrowRight'))) {
        this.pendingDive = 3;
      } else if (e.code === 'Space' && (this.keys.has('KeyW') || this.keys.has('ArrowUp'))) {
        this.pendingDive = 2;
      }
      if (e.code === 'KeyC') this.onCamToggle?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (!this.enabled) return;
    // Alt + click triggers directional keeper dive based on mouse sweep or A/D
    if (e.altKey && e.button === 0) {
      if (this.keys.has('KeyA') || this.lastMouseDeltaX < -2) {
        this.pendingDive = 1;
      } else if (this.keys.has('KeyD') || this.lastMouseDeltaX > 2) {
        this.pendingDive = 3;
      } else {
        this.pendingDive = 2;
      }
      return;
    }

    this.mouseButtons.add(e.button);
    if (!this.pointerLocked) {
      this.requestLock();
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    this.mouseButtons.delete(e.button);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (!this.enabled) return;
    if (this.pointerLocked) {
      this.lastMouseDeltaX = e.movementX;
      if (this.keys.has('ControlLeft') && (this.keys.has('Space') || this.mouseButtons.has(0) || this.mouseButtons.has(2))) {
        this.curveAccum = Math.max(-1, Math.min(1, this.curveAccum + e.movementX * 0.008));
      } else {
        this.aimYaw += e.movementX * 0.0032;
      }
    }
  };

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.mouseButtons.clear();
  };
}

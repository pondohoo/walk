import * as THREE from 'three';
import type {
  CharacterId,
  ClientMessage,
  OutfitState,
  PlayerSnapshot,
  PowerCastEvent,
  ServerMessage,
  SkyMode,
  WorldState,
} from '../../shared/protocol.ts';
import type { CharacterRig } from '../character/CharacterRig.ts';

export type RoomStatus = 'idle' | 'connecting' | 'connected' | 'solo' | 'full';

export class RoomClient {
  status: RoomStatus = 'idle';
  roomCode = '';
  playerId = '';
  localCharacter: CharacterId = 'theo';
  partnerCharacter: CharacterId | null = null;

  private ws: WebSocket | null = null;
  private partnerRig: CharacterRig | null = null;
  private partnerScene: THREE.Scene;

  private readonly targetPos = new THREE.Vector3();
  private readonly targetQuat = new THREE.Quaternion();
  private partnerSpeed = 0;
  private partnerFlying = false;
  private partnerSitting = false;
  private partnerCastingTimer = 0;

  private lastSendAt = 0;

  onStatusChanged?: (status: RoomStatus, roomCode: string, partnerChar: CharacterId | null) => void;
  onAssignedCharacter?: (char: CharacterId) => void;
  onWorldSync?: (worldState: WorldState) => void;
  onPartnerPowerCast?: (event: PowerCastEvent) => void;
  onPartnerEmote?: (emoji: string) => void;

  constructor(scene: THREE.Scene) {
    this.partnerScene = scene;
  }

  static readRoomCodeFromUrl(): string {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room') || '';
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }

  static generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  connect(roomCode: string, preferredChar: CharacterId, outfit: OutfitState): void {
    this.roomCode = roomCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || RoomClient.generateRoomCode();
    this.localCharacter = preferredChar;
    this.status = 'connecting';
    this.onStatusChanged?.(this.status, this.roomCode, this.partnerCharacter);

    // Update browser URL cleanly so user can copy-paste invite link anytime
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', this.roomCode);
    window.history.replaceState({}, '', nextUrl.toString());

    const params = new URLSearchParams(window.location.search);
    const wsOverride =
      params.get('ws') ||
      (import.meta as unknown as { env?: { VITE_WS_URL?: string } }).env?.VITE_WS_URL;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = wsOverride || `${proto}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const fallbackTimer = window.setTimeout(() => {
        if (this.status === 'connecting') {
          this.status = 'solo';
          this.onStatusChanged?.('solo', this.roomCode, null);
        }
      }, 2200);

      ws.addEventListener('open', () => {
        window.clearTimeout(fallbackTimer);
        this.send({
          type: 'join',
          roomCode: this.roomCode,
          character: preferredChar,
          outfit,
        });
      });

      ws.addEventListener('message', (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        this.handleMessage(msg);
      });

      ws.addEventListener('error', () => {
        window.clearTimeout(fallbackTimer);
        if (this.status === 'connecting') {
          this.status = 'solo';
          this.onStatusChanged?.('solo', this.roomCode, null);
        }
      });

      ws.addEventListener('close', () => {
        window.clearTimeout(fallbackTimer);
        if (this.status === 'connected') {
          this.status = 'solo';
          this.despawnPartner();
          this.onStatusChanged?.('solo', this.roomCode, null);
        }
      });
    } catch {
      this.status = 'solo';
      this.onStatusChanged?.('solo', this.roomCode, null);
    }
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'joined':
        this.playerId = msg.playerId;
        this.roomCode = msg.roomCode;
        this.localCharacter = msg.character;
        this.status = 'connected';
        this.onAssignedCharacter?.(msg.character);
        this.onWorldSync?.(msg.worldState);
        if (msg.partner) {
          this.spawnOrUpdatePartner(msg.partner);
        } else {
          this.despawnPartner();
        }
        this.onStatusChanged?.('connected', this.roomCode, this.partnerCharacter);
        break;

      case 'room_full':
        this.status = 'full';
        this.onStatusChanged?.('full', msg.roomCode, null);
        break;

      case 'partner_joined':
        this.spawnOrUpdatePartner(msg.partner);
        this.onStatusChanged?.(this.status, this.roomCode, this.partnerCharacter);
        break;

      case 'partner_left':
        this.despawnPartner();
        this.onStatusChanged?.(this.status, this.roomCode, null);
        break;

      case 'state_update':
        if (this.partnerRig) {
          this.targetPos.set(...msg.snapshot.pos);
          this.targetQuat.set(...msg.snapshot.quat);
          this.partnerSpeed = msg.snapshot.speed;
          this.partnerFlying = msg.snapshot.flying;
          this.partnerSitting = msg.snapshot.sitting;
          if (msg.snapshot.castingPower) this.partnerCastingTimer = 0.35;
        }
        break;

      case 'outfit_update':
        this.partnerRig?.applyOutfit(msg.outfit);
        break;

      case 'character_swapped':
        this.partnerCharacter = msg.character;
        this.partnerRig?.setCharacter(msg.character, msg.outfit);
        this.onStatusChanged?.(this.status, this.roomCode, this.partnerCharacter);
        break;

      case 'power_cast':
        this.onWorldSync?.(msg.worldState);
        this.onPartnerPowerCast?.(msg.event);
        this.partnerCastingTimer = 0.35;
        break;

      case 'emote':
        this.partnerRig?.triggerEmote(msg.emoji);
        this.onPartnerEmote?.(msg.emoji);
        break;

      case 'world_sync':
        this.onWorldSync?.(msg.worldState);
        break;
    }
  }

  private async ensurePartnerRigClass(): Promise<typeof CharacterRig> {
    const mod = await import('../character/CharacterRig.ts');
    return mod.CharacterRig;
  }

  private spawnOrUpdatePartner(snapshot: PlayerSnapshot): void {
    this.partnerCharacter = snapshot.character;
    this.targetPos.set(...snapshot.pos);
    this.targetQuat.set(...snapshot.quat);
    this.partnerSpeed = snapshot.speed;
    this.partnerFlying = snapshot.flying;
    this.partnerSitting = snapshot.sitting;

    if (this.partnerRig) {
      this.partnerRig.setCharacter(snapshot.character, snapshot.outfit);
      this.partnerRig.root.position.copy(this.targetPos);
      this.partnerRig.root.quaternion.copy(this.targetQuat);
      return;
    }

    void this.ensurePartnerRigClass().then((RigCtor) => {
      if (this.partnerCharacter !== snapshot.character) return;
      const rig = new RigCtor(snapshot.character, snapshot.outfit, true);
      rig.root.position.copy(this.targetPos);
      rig.root.quaternion.copy(this.targetQuat);
      this.partnerScene.add(rig.root);
      this.partnerRig = rig;
    });
  }

  private despawnPartner(): void {
    this.partnerCharacter = null;
    if (this.partnerRig) {
      this.partnerRig.root.removeFromParent();
      this.partnerRig = null;
    }
  }

  sendSnapshot(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    speed: number,
    flying: boolean,
    sitting: boolean,
    outfit: OutfitState,
    ridingTrain = false,
  ): void {
    if (this.status !== 'connected') return;
    const now = performance.now();
    if (now - this.lastSendAt < 50) return; // 20Hz cap
    this.lastSendAt = now;

    this.send({
      type: 'state_update',
      snapshot: {
        pos: [pos.x, pos.y, pos.z],
        quat: [quat.x, quat.y, quat.z, quat.w],
        speed,
        flying,
        sitting,
        ridingTrain,
        castingPower: null,
        outfit,
      },
    });
  }

  sendSkyChange(skyMode: SkyMode): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'sky_change', skyMode });
  }

  sendOutfit(outfit: OutfitState): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'outfit_update', outfit });
  }

  sendSwapCharacter(character: CharacterId, outfit: OutfitState): void {
    this.localCharacter = character;
    if (this.status !== 'connected') return;
    this.send({ type: 'swap_character', character, outfit });
  }

  sendPowerCast(event: Omit<PowerCastEvent, 'caster' | 'timestamp'>): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'power_cast', event });
  }

  sendEmote(emoji: string): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'emote', emoji });
  }

  sendWorldReset(): void {
    if (this.status !== 'connected') return;
    this.send({ type: 'world_reset' });
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  update(dt: number): void {
    if (!this.partnerRig) return;
    this.partnerRig.root.position.lerp(this.targetPos, Math.min(1, dt * 14));
    this.partnerRig.root.quaternion.slerp(this.targetQuat, Math.min(1, dt * 14));
    if (this.partnerCastingTimer > 0) {
      this.partnerCastingTimer = Math.max(0, this.partnerCastingTimer - dt);
    }
    this.partnerRig.update(dt, {
      speed: this.partnerSpeed,
      flying: this.partnerFlying,
      sitting: this.partnerSitting,
      grounded: !this.partnerFlying,
      castingTimer: this.partnerCastingTimer,
      tiltForward: 0,
      tiltSide: 0,
    });
  }

  getPartnerSummary(): {
    connected: boolean;
    character: CharacterId | null;
    pos: [number, number, number] | null;
  } {
    if (!this.partnerRig || !this.partnerCharacter) {
      return { connected: false, character: null, pos: null };
    }
    const p = this.partnerRig.root.position;
    return {
      connected: true,
      character: this.partnerCharacter,
      pos: [p.x, p.y, p.z],
    };
  }
}

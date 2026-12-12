export type CharacterId = 'theo' | 'menthy';

export type DistrictId =
  | 'neon-yokocho'
  | 'torii-shrine'
  | 'sakura-canal'
  | 'fuji-onsen';

export type PowerId = 'bloom' | 'gale' | 'spark' | 'skyshift';

export type SkyMode =
  | 'golden-afternoon'
  | 'spring-noon'
  | 'neon-night'
  | 'snowy-twilight';

export type GarmentSlot = 'hat' | 'shirt' | 'pants';

export interface OutfitState {
  hat: string;
  hatColor: string;
  shirt: string;
  shirtColor: string;
  pants: string;
  pantsColor: string;
}

export interface LotusPadState {
  id: string;
  dir: [number, number, number];
  altitude: number;
  radius: number;
}

export interface WorldState {
  skyMode: SkyMode;
  bloomedIds: string[];
  sparkedIds: string[];
  lotusPads: LotusPadState[];
  resetEpoch: number;
}

export interface PlayerSnapshot {
  id: string;
  character: CharacterId;
  pos: [number, number, number];
  quat: [number, number, number, number];
  speed: number;
  flying: boolean;
  sitting: boolean;
  castingPower: PowerId | null;
  outfit: OutfitState;
}

export type ComboId =
  | 'sakura-vortex'
  | 'hanabi-festival'
  | 'spirit-lanterns'
  | 'aurora-flurry';

export interface PowerCastEvent {
  power: PowerId;
  caster: CharacterId;
  dir: [number, number, number];
  forward?: [number, number, number];
  targetIds?: string[];
  lotusPad?: LotusPadState;
  nextSkyMode?: SkyMode;
  combo?: ComboId;
  timestamp: number;
}

export type ClientMessage =
  | {
      type: 'join';
      roomCode: string;
      character: CharacterId;
      outfit: OutfitState;
    }
  | {
      type: 'state_update';
      snapshot: Omit<PlayerSnapshot, 'id' | 'character'>;
    }
  | {
      type: 'outfit_update';
      outfit: OutfitState;
    }
  | {
      type: 'swap_character';
      character: CharacterId;
      outfit?: OutfitState;
    }
  | {
      type: 'power_cast';
      event: Omit<PowerCastEvent, 'caster' | 'timestamp'>;
    }
  | {
      type: 'emote';
      emoji: string;
    }
  | {
      type: 'world_reset';
    };

export type ServerMessage =
  | {
      type: 'joined';
      playerId: string;
      roomCode: string;
      character: CharacterId;
      partner: PlayerSnapshot | null;
      worldState: WorldState;
    }
  | {
      type: 'room_full';
      roomCode: string;
    }
  | {
      type: 'partner_joined';
      partner: PlayerSnapshot;
    }
  | {
      type: 'partner_left';
      playerId: string;
      character: CharacterId;
    }
  | {
      type: 'state_update';
      snapshot: PlayerSnapshot;
    }
  | {
      type: 'outfit_update';
      playerId: string;
      character: CharacterId;
      outfit: OutfitState;
    }
  | {
      type: 'character_swapped';
      playerId: string;
      character: CharacterId;
      outfit: OutfitState;
    }
  | {
      type: 'power_cast';
      event: PowerCastEvent;
      worldState: WorldState;
    }
  | {
      type: 'emote';
      playerId: string;
      character: CharacterId;
      emoji: string;
    }
  | {
      type: 'world_sync';
      worldState: WorldState;
    };

export const SKY_MODE_ORDER: SkyMode[] = [
  'golden-afternoon',
  'spring-noon',
  'neon-night',
  'snowy-twilight',
];

export function createInitialWorldState(): WorldState {
  return {
    skyMode: 'golden-afternoon',
    bloomedIds: [],
    sparkedIds: [],
    lotusPads: [],
    resetEpoch: 0,
  };
}

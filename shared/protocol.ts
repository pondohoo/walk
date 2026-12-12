export type CharacterId = 'theo' | 'menthy';

export type DistrictId =
  | 'neon-yokocho'
  | 'torii-shrine'
  | 'sakura-canal'
  | 'fuji-onsen';

export type PowerId = 'laser' | 'aqua' | 'volt' | 'frost';

export type ElementType = 'fire' | 'water' | 'volt' | 'frost';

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

export interface WorldState {
  skyMode: SkyMode;
  bloomedIds: string[];
  sparkedIds: string[];
  destroyedIds: string[];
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
  ridingTrain?: boolean;
  castingPower: PowerId | null;
  outfit: OutfitState;
}

export type ComboId =
  | 'steam-burst'
  | 'plasma-overload'
  | 'electro-surge'
  | 'deep-freeze'
  | 'thermal-shatter'
  | 'superconduct-nova';

export interface PowerCastEvent {
  power: PowerId;
  caster: CharacterId;
  origin: [number, number, number];
  target: [number, number, number];
  dir: [number, number, number];
  forward?: [number, number, number];
  targetIds?: string[];
  destroyedIds?: string[];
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
      type: 'sky_change';
      skyMode: SkyMode;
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
    destroyedIds: [],
    resetEpoch: 0,
  };
}

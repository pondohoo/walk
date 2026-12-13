import type { CharacterId, GarmentSlot, OutfitState } from '../../shared/protocol.ts';

export interface GarmentOption {
  id: string;
  label: string;
  tag: string;
}

export const WARDROBE_SWATCHES: { name: string; hex: string }[] = [
  { name: 'Ink Navy', hex: '#183448' },
  { name: 'Sand', hex: '#d3c6ae' },
  { name: 'Charcoal', hex: '#2c2f36' },
  { name: 'Plum Slate', hex: '#4e3e4d' },
  { name: 'Cream', hex: '#f2ead4' },
  { name: 'Sakura', hex: '#f29eb9' },
  { name: 'Matcha', hex: '#6ca875' },
  { name: 'Sky', hex: '#6fb6e0' },
  { name: 'Vermilion', hex: '#dc5445' },
  { name: 'Mustard', hex: '#eab749' },
  { name: 'Indigo', hex: '#384b7a' },
  { name: 'Warm Clay', hex: '#b67d5b' },
];

export const GARMENTS_BY_SLOT: Record<GarmentSlot, GarmentOption[]> = {
  hat: [
    { id: 'none', label: 'No Hat', tag: 'Natural' },
    { id: 'sunglasses', label: 'Head Shades', tag: 'Road' },
    { id: 'bucket-hat', label: 'Bucket Hat', tag: 'Tokyo' },
    { id: 'kitsune-mask', label: 'Kitsune Mask', tag: 'Shrine' },
    { id: 'straw-kasa', label: 'Straw Kasa', tag: 'Classic' },
    { id: 'beanie', label: 'Rib Beanie', tag: 'Cozy' },
    { id: 'cat-ears', label: 'Neko Ears', tag: 'Playful' },
    { id: 'beret', label: 'Wool Beret', tag: 'Cafe' },
  ],
  shirt: [
    { id: 'oversized-tee', label: 'Oversized Tee', tag: 'Road' },
    { id: 'fitted-top', label: 'Fitted Cami', tag: 'Road' },
    { id: 'haori-jacket', label: 'Haori Coat', tag: 'Kyoto' },
    { id: 'hoodie', label: 'Cozy Hoodie', tag: 'Street' },
    { id: 'bomber-jacket', label: 'Sukajan Bomber', tag: 'Yokocho' },
    { id: 'ramen-tee', label: 'Ramen Graphic', tag: 'Diner' },
    { id: 'cardigan', label: 'Knit Cardigan', tag: 'Tea' },
    { id: 'yukata-top', label: 'Yukata Wrap', tag: 'Festival' },
  ],
  pants: [
    { id: 'wide-pants', label: 'Wide Trousers', tag: 'Road' },
    { id: 'maxi-skirt', label: 'Long Skirt', tag: 'Road' },
    { id: 'pleated-skirt', label: 'Pleated Skirt', tag: 'Harajuku' },
    { id: 'cargo-pants', label: 'Cargo Pants', tag: 'Shibuya' },
    { id: 'hakama', label: 'Hakama', tag: 'Shrine' },
    { id: 'baggy-jorts', label: 'Baggy Shorts', tag: 'Chill' },
    { id: 'sweatpants', label: 'Lounge Sweats', tag: 'Cozy' },
    { id: 'slim-jeans', label: 'Denim Jeans', tag: 'Classic' },
  ],
};

export const DEFAULT_OUTFITS: Record<CharacterId, OutfitState> = {
  theo: {
    hat: 'none',
    hatColor: '#2c2f36',
    shirt: 'oversized-tee',
    shirtColor: '#183448',
    pants: 'wide-pants',
    pantsColor: '#d3c6ae',
  },
  menthy: {
    hat: 'sunglasses',
    hatColor: '#2c2f36',
    shirt: 'fitted-top',
    shirtColor: '#f2ead4',
    pants: 'maxi-skirt',
    pantsColor: '#4e3e4d',
  },
};

export function cloneOutfit(outfit: OutfitState): OutfitState {
  return { ...outfit };
}

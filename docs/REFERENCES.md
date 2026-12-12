# References

External inspiration, tooling, and design notes used while building **Walk**.

## Inspiration & Design
- **Messenger by Abeto** — https://messenger.abeto.co
  - Visual & interaction inspiration: cel-shaded miniature spherical planet, curved horizon 3/4 camera, crisp ink outlines, and lightweight browser multiplayer.
- **grill-with-docs skill** — https://github.com/mattpocock/skills/tree/main/skills/engineering/grill-with-docs
  - Used to establish domain language ([GLOSSARY.md](../GLOSSARY.md)) and architectural decision records ([docs/adr/](adr/)).

## Character & World Notes
- **Characters:** Theo (curly sandy-blonde hair, oversized tee, suede clogs + white socks) and Menthy (balayage dark-roots-to-blonde long hair, sunglasses, lace-up boots), styled procedurally in `src/character/`.
- **Guestbook Easter Egg:** Tatami Tea Pavilion features a procedural canvas guestbook doodle ("Guests: Theo & Menthy · From: Brazil & China") in `src/world/Districts.ts`.
- **Avatar Rig Reference:** Inspired by procedural Three.js articulated avatar geometry patterns (separate torso/hips/limbs/footwear mounts and silhouette-only hair ink layer).

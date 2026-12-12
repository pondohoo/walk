# Procedural Three.js geometry with custom toon shaders

We are authoring Theo, Menthy, their modular garments, and the Japanese landmarks procedurally in Three.js with cel-shaded and ink-outline shaders rather than importing external `.glb` models. There is no local Blender pipeline available, procedural meshes keep the browser payload tiny like Messenger, and custom geometry gives exact control over Theo and Menthy's likenesses, clean Hat/Shirt/Pants swapping, and reactive environment animations.

## Considered Options

- **External glTF/GLB asset pipeline**: Higher organic sculpt detail, but harder to match specific personal likenesses, keep consistent modular garment rigs across characters, and maintain without a 3D modeling toolchain.

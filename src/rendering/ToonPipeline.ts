import * as THREE from 'three';

const OUTLINE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const OUTLINE_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tNormal;
  uniform sampler2D tDepth;
  uniform vec2 uResolution;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform vec3 uInkColor;
  uniform float uInkOpacity;
  uniform float uThickness;

  varying vec2 vUv;

  float linearizeDepth(float depthSample) {
    float zNdc = depthSample * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear));
  }

  void main() {
    vec4 baseColor = texture2D(tDiffuse, vUv);
    vec2 texel = uThickness / uResolution;

    vec2 uvBL = vUv + vec2(-texel.x, -texel.y);
    vec2 uvTR = vUv + vec2( texel.x,  texel.y);
    vec2 uvTL = vUv + vec2(-texel.x,  texel.y);
    vec2 uvBR = vUv + vec2( texel.x, -texel.y);

    float dC  = linearizeDepth(texture2D(tDepth, vUv).x);
    float dBL = linearizeDepth(texture2D(tDepth, uvBL).x);
    float dTR = linearizeDepth(texture2D(tDepth, uvTR).x);
    float dTL = linearizeDepth(texture2D(tDepth, uvTL).x);
    float dBR = linearizeDepth(texture2D(tDepth, uvBR).x);

    vec3 nC  = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
    vec3 nBL = texture2D(tNormal, uvBL).xyz * 2.0 - 1.0;
    vec3 nTR = texture2D(tNormal, uvTR).xyz * 2.0 - 1.0;
    vec3 nTL = texture2D(tNormal, uvTL).xyz * 2.0 - 1.0;
    vec3 nBR = texture2D(tNormal, uvBR).xyz * 2.0 - 1.0;

    float minD = min(dC, min(min(dBL, dTR), min(dTL, dBR)));
    if (minD > uCameraFar * 0.94) {
      gl_FragColor = baseColor;
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      return;
    }

    // Grazing-angle compensation prevents smooth curved globe terrain from dark banding
    float ndotv = clamp(abs(nC.z), 0.0, 1.0);
    float grazingScale = 1.0 + 9.0 * pow(1.0 - ndotv, 2.3);
    float depthDiag1 = abs(dBL - dTR);
    float depthDiag2 = abs(dTL - dBR);
    float depthDiff = sqrt(depthDiag1 * depthDiag1 + depthDiag2 * depthDiag2);
    float depthThresh = max(0.22, 0.032 * minD * grazingScale);
    float depthEdge = smoothstep(depthThresh, depthThresh * 1.9, depthDiff);

    vec3 nDiff1 = nBL - nTR;
    vec3 nDiff2 = nTL - nBR;
    float normalDiff = sqrt(dot(nDiff1, nDiff1) + dot(nDiff2, nDiff2));
    float normalEdge = smoothstep(0.42, 0.72, normalDiff);

    // Mask normal edge when all samples are far sky
    float fgMask = step(dC, uCameraFar * 0.95);
    float edge = clamp(max(depthEdge, normalEdge * fgMask), 0.0, 1.0);

    vec3 finalRgb = mix(baseColor.rgb, uInkColor, edge * uInkOpacity);
    gl_FragColor = vec4(finalRgb, baseColor.a);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Objects on this layer get ink only on their silhouette (depth edges), not on
 * internal creases — used for characters to preserve fine facial and garment details.
 */
export const INK_SILHOUETTE_LAYER = 2;

/**
 * Renders Three.js scene with crisp Messenger-style depth+normal screen-space ink outlines.
 */
export class ToonPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly colorTarget: THREE.WebGLRenderTarget;
  private readonly normalTarget: THREE.WebGLRenderTarget;
  private readonly normalMaterial: THREE.MeshNormalMaterial;
  private readonly flatNormalMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.5, 1), side: THREE.DoubleSide });
  private readonly postScene: THREE.Scene;
  private readonly postCamera: THREE.OrthographicCamera;
  private readonly postMaterial: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number, dpr: number) {
    this.renderer = renderer;
    const w = Math.max(1, Math.floor(width * dpr));
    const h = Math.max(1, Math.floor(height * dpr));

    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);

    this.colorTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });

    this.normalTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      depthTexture,
    });

    this.normalMaterial = new THREE.MeshNormalMaterial();

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMaterial = new THREE.ShaderMaterial({
      vertexShader: OUTLINE_VERTEX,
      fragmentShader: OUTLINE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.colorTarget.texture },
        tNormal: { value: this.normalTarget.texture },
        tDepth: { value: depthTexture },
        uResolution: { value: new THREE.Vector2(w, h) },
        uCameraNear: { value: 0.2 },
        uCameraFar: { value: 300 },
        uInkColor: { value: new THREE.Color('#1f2a2e') },
        uInkOpacity: { value: 0.85 },
        uThickness: { value: 1.05 * Math.min(dpr, 1.5) },
      },
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMaterial);
    quad.frustumCulled = false;
    this.postScene.add(quad);
  }

  setInkColor(color: THREE.ColorRepresentation, opacity = 0.85): void {
    (this.postMaterial.uniforms.uInkColor.value as THREE.Color).set(color);
    this.postMaterial.uniforms.uInkOpacity.value = opacity;
  }

  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.floor(width * dpr));
    const h = Math.max(1, Math.floor(height * dpr));
    this.colorTarget.setSize(w, h);
    this.normalTarget.setSize(w, h);
    (this.postMaterial.uniforms.uResolution.value as THREE.Vector2).set(w, h);
    this.postMaterial.uniforms.uThickness.value = 1.05 * Math.min(dpr, 1.5);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.postMaterial.uniforms.uCameraNear.value = camera.near;
    this.postMaterial.uniforms.uCameraFar.value = camera.far;

    const prevLayers = camera.layers.mask;
    camera.layers.enable(INK_SILHOUETTE_LAYER);

    // 1. Render full cel-shaded scene + sky + VFX to colorTarget
    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // 2. Temporarily hide non-outlined elements (sky dome, particles, VFX ribbons)
    // Skip traversing descendants of already-hidden groups so entire VFX subtrees stay hidden
    const hidden: THREE.Object3D[] = [];
    const hideNoOutline = (obj: THREE.Object3D): void => {
      if (!obj.visible) return;
      if (obj.userData.noOutline) {
        obj.visible = false;
        hidden.push(obj);
        return;
      }
      for (const child of obj.children) hideNoOutline(child);
    };
    hideNoOutline(scene);

    // Clear normal target to camera-facing neutral normal (0.5, 0.5, 1.0)
    const prevClearColor = new THREE.Color();
    this.renderer.getClearColor(prevClearColor);
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevOverride = scene.overrideMaterial;
    // A color background force-clears depth each render(); keep it out of the normal passes.
    const prevBackground = scene.background;
    scene.background = null;

    // Shadows were already rendered in the color pass.
    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setRenderTarget(this.normalTarget);
    this.renderer.setClearColor(0x8080ff, 1);
    this.renderer.clear();
    scene.overrideMaterial = this.normalMaterial;
    camera.layers.disable(INK_SILHOUETTE_LAYER);
    this.renderer.render(scene, camera);
    // Silhouette-only objects write a flat camera-facing normal (depth edges still ink).
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    camera.layers.set(INK_SILHOUETTE_LAYER);
    scene.overrideMaterial = this.flatNormalMaterial;
    this.renderer.render(scene, camera);
    this.renderer.autoClear = prevAutoClear;
    camera.layers.mask = prevLayers;
    this.renderer.shadowMap.autoUpdate = prevShadowAuto;

    // Restore scene state
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    this.renderer.setClearColor(prevClearColor, prevClearAlpha);
    for (const obj of hidden) obj.visible = true;

    // 3. Composite crisp ink outlines directly to canvas
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }

  dispose(): void {
    this.colorTarget.dispose();
    this.normalTarget.dispose();
    this.normalMaterial.dispose();
    this.flatNormalMaterial.dispose();
    this.postMaterial.dispose();
  }
}

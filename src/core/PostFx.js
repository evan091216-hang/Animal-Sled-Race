import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * 반사용 환경 맵: 하늘 그라데이션 + 해 + 눈 바닥을 작은 장면으로 그려 PMREM으로 굽는다.
 * 광택 있는 썰매 도장, 헬멧, 눈동자, 얼음에 하늘이 비친다.
 */
export function buildEnvironment(renderer, palette) {
  const env = new THREE.Scene();
  const sky = new THREE.Color(palette.sky), horizon = new THREE.Color(palette.horizon), ground = new THREE.Color(palette.snow || '#eef3f7');
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { top: { value: sky }, mid: { value: horizon }, ground: { value: ground } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 ground; varying vec3 vP;
        void main(){
          float h = vP.y;
          vec3 c = h > 0.0 ? mix(mid, top, pow(clamp(h*1.4,0.0,1.0), 0.6)) : mix(mid, ground*0.85, clamp(-h*4.0,0.0,1.0));
          // 해 (반사에 밝은 점으로 맺힌다)
          vec3 sd = normalize(vec3(0.45, 0.75, 0.32));
          float s = max(dot(normalize(vP), sd), 0.0);
          c += vec3(1.0, 0.92, 0.78) * (pow(s, 600.0) * 30.0 + pow(s, 12.0) * 0.35);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  env.add(dome);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.02);
  pmrem.dispose();
  dome.geometry.dispose(); dome.material.dispose();
  return rt.texture;
}

// 색 보정: 채도·대비를 살짝 올리고, 그림자는 차갑게 밝은 곳은 따뜻하게, 가장자리는 어둡게(비네트)
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, saturation: { value: 1.18 }, contrast: { value: 1.1 }, vignette: { value: 0.32 }, warm: { value: 0.035 }, speedBlur: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float saturation; uniform float contrast; uniform float vignette; uniform float warm; uniform float speedBlur; varying vec2 vUv;
    void main(){
      vec4 t = texture2D(tDiffuse, vUv);
      vec3 c = t.rgb;
      // 속도감: 화면 가장자리로 갈수록 중심에서 퍼지는 방향으로 번진다 (중앙 썰매는 또렷)
      if (speedBlur > 0.001) {
        vec2 dv = vUv - vec2(0.5, 0.42);
        float w = smoothstep(0.12, 0.7, length(dv)) * speedBlur;
        vec3 acc = c;
        for (int i = 1; i <= 6; i++) acc += texture2D(tDiffuse, vUv - dv * w * 0.04 * float(i)).rgb;
        c = acc / 7.0;
      }
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, saturation);
      c = (c - 0.18) * contrast + 0.18;
      float k = smoothstep(0.05, 0.6, l);
      c += warm * vec3(1.0, 0.35, -0.6) * k - warm * vec3(0.3, 0.0, -0.5) * (1.0 - k) * 0.6;
      vec2 d = vUv - 0.5;
      c *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = vec4(max(c, 0.0), t.a);
    }`,
};

/** 화면 효과 묶음. quality.post: 'none' | 'basic'(블룸·색보정) | 'full'(+ 앰비언트 오클루전) */
export class PostFx {
  constructor(renderer, scene, camera, quality) {
    this.renderer = renderer;
    this.mode = quality.post || 'none';
    if (this.mode === 'none') return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.antialias ? 4 : 0 });
    const c = new EffectComposer(renderer, rt);
    c.addPass(new RenderPass(scene, camera));
    if (this.mode === 'full') {
      const ao = new GTAOPass(scene, camera, innerWidth, innerHeight);
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12 });
      ao.blendIntensity = 0.8;
      c.addPass(ao);
      this.ao = ao;
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.4, 3.2);
    c.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    c.addPass(this.grade);
    c.addPass(new OutputPass());
    this.composer = c;
  }
  setSpeed(v) { if (this.grade) this.grade.uniforms.speedBlur.value = v; }
  get enabled() { return this.mode !== 'none'; }
  setSize(w, h) {
    if (!this.composer) return;
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }
  render(scene, camera, dt) {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(scene, camera);
  }
}

/**
 * warp.js
 * Warp-tunnel transition between the gift box and the wish sky (Three.js, already loaded).
 * gift.js calls WarpIntro.play(onArrive) once the lid pops off:
 *  1. VORTEX  — a white-blue swirl grows out of the box while the gift is sucked into it.
 *  2. WARP    — the camera dives down a nebula tunnel; star streaks rush past faster and faster, twisting.
 *  3. BLOOM   — at top speed the centre glows softly over the whole screen (0.4 s).
 *  4. TITLE   — the glow turns into a dark pink-black screen where "KIM THANH / GRADUATION" glows in, then fades.
 *  5. ARRIVE  — the dark screen fades away to reveal the wish sky; onArrive() opens the thank-you card.
 * Returns false when WebGL is unavailable, so gift.js can use its plain fade instead.
 */
(function () {
  'use strict';

  // ===== [MÀU TINH VÂN & TIA SAO — chỉnh tại đây] =====
  // Cùng bảng màu với bầu trời (space.js) và hộp quà (gift.css) để chuyển cảnh liền mạch
  const NEBULA = ['#7952b3', '#db2777', '#f9a8d4'];   // tím của bầu trời, hồng đậm & hồng nhạt của ruy băng
  const STREAK_COLORS = ['#ffffff', '#f9a8d4', '#c4b5fd', '#f472b6'];  // trắng, hồng nhạt, tím, hồng ruy băng
  const VORTEX_COLOR = '249, 168, 212';               // tâm xoáy: lõi trắng, viền hồng như ánh sáng từ hộp (R, G, B)
  const BLOOM_CENTER = '255, 240, 247';               // ánh sáng thoát cổng — ở giữa (trắng hồng)
  const BLOOM_EDGE = '196, 181, 253';                 // ánh sáng thoát cổng — ở viền (tím nhạt)
  // ===== [TỐC ĐỘ ĐƯỜNG HẦM — chỉnh tại đây] =====
  const T_VORTEX = 0.8;    // giây: tâm xoáy hiện ra, hộp quà bị hút vào
  const T_WARP = 2.4;      // giây: lao trong đường hầm (tăng tốc dần)
  const T_BLOOM = 0.4;     // giây: bùng sáng ở cuối đường hầm
  const T_SETTLE = 1.2;    // giây: màn tối mờ dần, lộ ra bầu trời lời chúc
  // ===== [CHỮ CUỐI ĐƯỜNG HẦM — chỉnh tại đây] =====
  const TITLE_LINES = ['KIM THA[N]H', 'GRADUATION']; // mỗi phần tử là một dòng; chữ trong [ ] bị lật ngược (THAИH)
  const TITLE_FONT = 'Italiana';                     // Google Font, nạp trong index.html
  const TITLE_COLOR = '#ffe4f1';                     // màu chữ (hồng rất nhạt)
  const TITLE_GLOW = '255, 42, 133';                 // màu viền sáng neon (R, G, B)
  const TITLE_BG = 'radial-gradient(circle at 50% 50%, #2a0f24 0%, #050306 75%)';  // nền hồng đen như hộp quà
  const T_TITLE = 2;       // giây: cả hiệu ứng chữ (25% trượt lên · 50% đứng yên ≈ 1 giây · 25% trượt lên & mờ) — keyframes ở cuối gift.css
  const MAX_SPEED = 600;   // tốc độ tối đa (đơn vị/giây)
  const MAX_TWIST = 1.6;   // tốc độ xoáy quanh trục tâm (rad/giây)
  // ===== [HẾT] =====

  const MOBILE = window.matchMedia('(max-width: 640px)').matches;
  const STREAKS = MOBILE ? 350 : 700;
  const LEN = 600;          // tunnel length
  const RADIUS = 30;

  const NEBULA_FRAG = `
    uniform float uScroll, uFade;
    uniform vec3 uC1, uC2, uC3;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    // value noise that wraps every P cells around the tunnel, so there is no seam
    float vnoise(vec2 p, float P) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash(vec2(mod(i.x, P), i.y)),       b = hash(vec2(mod(i.x + 1.0, P), i.y));
      float c = hash(vec2(mod(i.x, P), i.y + 1.0)), d = hash(vec2(mod(i.x + 1.0, P), i.y + 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    void main() {
      vec2 p = vec2(vUv.x * 8.0, vUv.y * 10.0 + uScroll);  // long clouds along the tunnel, not rings
      float n = vnoise(p, 8.0) * 0.55 + vnoise(p * 2.0, 16.0) * 0.3 + vnoise(p * 4.0, 32.0) * 0.15;
      vec3 col = mix(uC1, uC2, smoothstep(0.3, 0.7, n));
      col = mix(col, uC3, smoothstep(0.6, 0.85, vnoise(p * 0.5 + 7.0, 4.0)));
      float a = n * n * uFade * smoothstep(0.0, 0.25, vUv.y);  // fade near the camera
      gl_FragColor = vec4(col * a * 1.8, 1.0);
    }`;
  const NEBULA_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

  function glowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.2, `rgba(${VORTEX_COLOR},0.85)`);
    grad.addColorStop(0.5, `rgba(${VORTEX_COLOR},0.2)`);
    grad.addColorStop(1, `rgba(${VORTEX_COLOR},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  function play(onArrive) {
    if (!window.THREE) return false;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: !MOBILE });
    } catch (e) {
      return false;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(innerWidth, innerHeight);
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:10001;pointer-events:none';
    document.body.appendChild(canvas);

    const bloom = document.createElement('div');
    bloom.setAttribute('aria-hidden', 'true');
    bloom.style.cssText = `position:fixed;inset:0;z-index:10002;pointer-events:none;opacity:0;
      background:radial-gradient(circle at 50% 50%, rgba(${BLOOM_CENTER},1) 0%, rgba(${BLOOM_CENTER},0.92) 30%, rgba(${BLOOM_EDGE},0.85) 100%);
      transition:opacity ${T_BLOOM}s cubic-bezier(0.4, 0, 0.6, 1)`;
    document.body.appendChild(bloom);

    // Title screen sits above the glow; it fades in once we leave the tunnel
    const title = document.createElement('div');
    title.className = 'warp-title';  // exempt from the reduced-motion override in style.css
    title.setAttribute('aria-hidden', 'true');
    title.style.cssText = `position:fixed;inset:0;z-index:10003;pointer-events:none;opacity:0;
      display:flex;align-items:center;justify-content:center;background:${TITLE_BG};
      transition:opacity 0.5s ease`;
    const words = document.createElement('div');
    words.style.cssText = `font-family:'${TITLE_FONT}',serif;font-weight:400;color:${TITLE_COLOR};text-align:center;
      font-size:clamp(2.2rem, 9.5vw, 6.5rem);line-height:1.15;letter-spacing:0.14em;margin-right:-0.14em;
      text-shadow:0 0 6px rgba(${TITLE_GLOW},0.9),0 0 22px rgba(${TITLE_GLOW},0.6),0 0 60px rgba(${TITLE_GLOW},0.35);
      --warp-title-dur:${T_TITLE}s`;
    words.className = 'warp-title-text';
    TITLE_LINES.forEach((line) => {
      const el = document.createElement('div');
      // "[X]" → X mirrored; spacing goes in a margin outside the flip so the gap stays on the right
      line.split(/(\[.\])/).forEach((part) => {
        if (!/^\[.\]$/.test(part)) return el.append(part);
        const flip = document.createElement('span');
        flip.textContent = part[1];
        flip.style.cssText = 'display:inline-block;transform:scaleX(-1);letter-spacing:0;margin-right:0.14em';
        el.appendChild(flip);
      });
      words.appendChild(el);
    });
    title.appendChild(words);
    document.body.appendChild(title);
    if (document.fonts) document.fonts.load(`1em '${TITLE_FONT}'`).catch(() => {});  // fetch now, not when shown

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 1000);
    const spin = new THREE.Group();   // everything twists around the tunnel axis together
    scene.add(spin);

    // Nebula tube: an open cylinder seen from the inside, laid along -z
    const nebula = new THREE.ShaderMaterial({
      vertexShader: NEBULA_VERT,
      fragmentShader: NEBULA_FRAG,
      uniforms: {
        uScroll: { value: 0 }, uFade: { value: 0 },
        uC1: { value: new THREE.Color(NEBULA[0]) }, uC2: { value: new THREE.Color(NEBULA[1]) }, uC3: { value: new THREE.Color(NEBULA[2]) },
      },
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const tubeGeo = new THREE.CylinderGeometry(RADIUS, RADIUS, LEN, 48, 1, true);
    const tube = new THREE.Mesh(tubeGeo, nebula);
    tube.rotation.x = -Math.PI / 2;  // cylinder top (uv.y = 1) points away from the camera
    tube.position.z = -LEN / 2 + 5;
    spin.add(tube);

    // Star streaks: one line segment each, head bright and tail fading to black (additive)
    const pos = new Float32Array(STREAKS * 6);
    const col = new Float32Array(STREAKS * 6);
    const stars = [];
    const tmp = new THREE.Color();
    for (let i = 0; i < STREAKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 2 + Math.random() * (RADIUS - 4);
      stars.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, z: -Math.random() * LEN });
      tmp.set(STREAK_COLORS[i % STREAK_COLORS.length]);
      col.set([tmp.r, tmp.g, tmp.b, 0, 0, 0], i * 6);
    }
    const streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    streakGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const streakMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    spin.add(new THREE.LineSegments(streakGeo, streakMat));

    // Vortex: a glowing point at the end of the tunnel
    const glowTex = glowTexture();
    const vortexMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const vortex = new THREE.Sprite(vortexMat);
    vortex.position.z = -80;
    scene.add(vortex);

    const onResize = () => {
      camera.aspect = innerWidth / innerHeight;
      renderer.setSize(innerWidth, innerHeight);
    };
    addEventListener('resize', onResize);

    document.body.classList.add('is-warping');  // space.js pauses the sky behind us
    const t0 = performance.now();
    let last = t0;
    let bloomed = false;
    let raf = 0;

    function frame(now) {
      const t = (now - t0) / 1000;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // One smooth curve over the whole trip, so speed never jumps between phases
      const u = Math.min(1, t / (T_VORTEX + T_WARP));
      const k = Math.min(1, t / T_VORTEX);
      const ease = k * k * (3 - 2 * k);
      const speed = 15 + (MAX_SPEED - 15) * u * u * u;
      const fade = ease * (0.6 + 0.4 * u);
      const twist = 0.2 + MAX_TWIST * u * u;
      streakMat.opacity = ease;
      vortexMat.opacity = ease;
      vortex.scale.setScalar(4 + 26 * ease + 50 * u * u);
      camera.fov = 70 + 30 * u * u * u;                      // stretch the view as we speed up
      camera.updateProjectionMatrix();

      nebula.uniforms.uFade.value = fade;
      nebula.uniforms.uScroll.value += Math.min(speed, 220) * dt * (10 / LEN);  // capped so clouds glide, not strobe
      spin.rotation.z += twist * dt;

      const len = Math.min(60, 0.5 + speed * 0.07);
      for (let i = 0; i < STREAKS; i++) {
        const s = stars[i];
        s.z += speed * dt;
        if (s.z > 5) s.z -= LEN;
        pos[i * 6] = pos[i * 6 + 3] = s.x;
        pos[i * 6 + 1] = pos[i * 6 + 4] = s.y;
        pos[i * 6 + 2] = s.z;
        pos[i * 6 + 5] = s.z - len;
      }
      streakGeo.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);

      // 3. bloom starts T_BLOOM before the end of the warp, so it peaks at top speed
      if (!bloomed && t >= T_VORTEX + T_WARP - T_BLOOM) {
        bloomed = true;
        bloom.style.opacity = '1';
      }
      if (t >= T_VORTEX + T_WARP) return arrive();
      raf = requestAnimationFrame(frame);
    }

    // 4-5. Tear down the tunnel behind the glow, show the title, then reveal the sky
    function arrive() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', onResize);
      tubeGeo.dispose(); nebula.dispose(); streakGeo.dispose(); streakMat.dispose();
      vortexMat.dispose(); glowTex.dispose(); renderer.dispose();
      canvas.remove();
      document.body.classList.remove('is-warping');
      onArrive();  // sky and thank-you card get ready behind the title screen

      title.style.opacity = '1';
      setTimeout(() => bloom.remove(), 600);
      words.classList.add('is-playing');

      // When the text has gone, fade the dark screen to reveal the sky, then take it out of the page
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        title.style.transition = `opacity ${T_SETTLE}s cubic-bezier(0.2, 0, 0.2, 1)`;
        title.style.opacity = '0';
        setTimeout(() => { title.style.display = 'none'; title.remove(); }, T_SETTLE * 1000 + 100);
      };
      words.addEventListener('animationend', finish, { once: true });
      setTimeout(finish, T_TITLE * 1000 + 3000);  // safety net only: animationend normally fires first, even on a slow phone
    }

    raf = requestAnimationFrame(frame);
    return true;
  }

  window.WarpIntro = { play };
})();

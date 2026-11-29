// 3D view for STL and 3MF. Only loaded when a model is opened.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';

const fmt = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));

export async function showModel(box, url, ext) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = await res.arrayBuffer();

  let object;
  if (ext === 'stl') {
    const geom = new STLLoader().parse(buf);
    geom.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: geom.hasColors ? 0xffffff : 0x5b93c9,
      vertexColors: !!geom.hasColors,
      roughness: 0.55, metalness: 0.05,
    });
    object = new THREE.Mesh(geom, mat);
  } else {
    object = new ThreeMFLoader().parse(buf);
    // A 3MF without colour info gets the loader's white default material: use the same blue as STL.
    object.traverse((o) => {
      if (o.isMesh && [].concat(o.material).every((m) => m.name === THREE.Loader.DEFAULT_MATERIAL_NAME)) {
        o.material = new THREE.MeshStandardMaterial({ color: 0x5b93c9, roughness: 0.55, metalness: 0.05, flatShading: true });
      }
    });
  }

  // STL/3MF are Z-up (as in a slicer). three.js is Y-up.
  const holder = new THREE.Group();
  holder.add(object);
  holder.rotation.x = -Math.PI / 2;
  holder.updateMatrixWorld(true);

  const bbox = new THREE.Box3().setFromObject(holder);
  const dim = bbox.getSize(new THREE.Vector3());
  const center = bbox.getCenter(new THREE.Vector3());
  // Centre the model on the "bed" with its bottom at y = 0.
  holder.position.set(-center.x, -bbox.min.y, -center.z);

  const scene = new THREE.Scene();
  scene.add(holder);
  const maxDim = Math.max(dim.x, dim.y, dim.z) || 1;

  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const grid = new THREE.GridHelper(maxDim * 2, 20, dark ? 0x555555 : 0xbbbbbb, dark ? 0x333333 : 0xdddddd);
  scene.add(grid);

  scene.add(new THREE.HemisphereLight(0xffffff, dark ? 0x333333 : 0x888888, 1.6));
  const camera = new THREE.PerspectiveCamera(40, 1, maxDim / 1000, maxDim * 100);
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(1, 2, 3);
  camera.add(key); // the light follows the camera so the side you look at is lit
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  box.append(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  const target = new THREE.Vector3(0, dim.y / 2, 0);

  const radius = dim.length() / 2 || 1;
  const home = () => {
    // Distance at which the model's bounding sphere fits both vertically and horizontally.
    const vHalf = (camera.fov * Math.PI) / 360;
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const d = (radius / Math.sin(Math.min(vHalf, hHalf))) * 1.1;
    const dir = new THREE.Vector3(0.6, 0.5, 0.75).normalize();
    camera.position.copy(target).addScaledVector(dir, d);
    controls.target.copy(target);
    controls.update();
    draw();
  };

  const draw = () => renderer.render(scene, camera);
  controls.addEventListener('change', draw);

  const resize = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(box);

  let wire = false;
  const setWire = () => object.traverse((o) => {
    if (o.isMesh) for (const m of [].concat(o.material)) m.wireframe = wire;
  });

  const btn = (label, fn) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  };
  const tools = document.createElement('div');
  tools.className = 'tools';
  tools.append(
    btn('Wireframe', () => { wire = !wire; setWire(); draw(); }),
    btn('Reset', home),
  );
  const info = document.createElement('div');
  info.className = 'overlay';
  // dim in three.js coordinates: x = width, z = depth, y = height
  info.textContent = `${fmt(dim.x)} × ${fmt(dim.z)} × ${fmt(dim.y)} mm`;
  box.append(info, tools);

  resize();
  home();

  return () => {
    ro.disconnect();
    controls.dispose();
    scene.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) m.dispose();
    });
    renderer.dispose();
    renderer.forceContextLoss();
  };
}

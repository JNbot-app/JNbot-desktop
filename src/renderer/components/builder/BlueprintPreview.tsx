import { useEffect, useRef, useState } from 'react';
import { theme } from 'antd';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { parseState, type Blueprint } from 'common/builder/blueprint';
import { blockBoxes, blockColor, entityBoxes, isEmissive, isTransparent, type Box } from './blockModel';
import { atlasTexture, loadTextures, texturedFaces, texturedGeometry, texturesReady } from './blockTextures';

const geometries = new Map<string, THREE.BufferGeometry>();
/** Paintings have no texture here; one warm canvas tone stands out from walls. */
const PAINTING_COLOR = 0xb5733a;

function geometryFor(key: string, boxes: () => Box[] = () => blockBoxes(key)) {
  let geometry = geometries.get(key);
  if (!geometry) {
    const parts = boxes().map(([x0, y0, z0, x1, y1, z1]) =>
      new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
    geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts)!;
    geometries.set(key, geometry);
  }
  return geometry;
}

/** Shared by every textured layer, so they're never disposed. */
let textured: Record<'opaque' | 'translucent' | 'emissive', THREE.Material> | undefined;
function texturedMaterial(name: string) {
  const map = atlasTexture()!;
  textured ??= {
    opaque: new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 }),
    translucent: new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false }),
    emissive: new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.6 }),
  };
  return isTransparent(name) ? textured.translucent : isEmissive(name) ? textured.emissive : textured.opaque;
}
const disposeLayer = ({ mesh }: Layer) => {
  if (!Object.values(textured ?? {}).includes(mesh.material as THREE.Material)) (mesh.material as THREE.Material).dispose();
  mesh.dispose();
};

const jitter = (x: number, y: number, z: number) => {
  const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return 0.9 + (h - Math.floor(h)) * 0.2;
};

type Layer = { mesh: THREE.InstancedMesh; ys: Int32Array };
type View = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  group: THREE.Group;
  grid?: THREE.GridHelper;
  layers: Layer[];
  size?: string;
  render: () => void;
};

type Props = { blueprint?: Blueprint; maxY: number };

/** Orbitable 3D preview: one instanced mesh per block state, sliceable by Y. */
const BlueprintPreview = ({ blueprint, maxY }: Props) => {
  const ref = useRef<HTMLDivElement>(null);
  const view = useRef<View>();
  const { token } = theme.useToken();
  const [texturesLoaded, setTexturesLoaded] = useState(0);

  useEffect(() => {
    if (blueprint) loadTextures(blueprint.palette).then((added) => added && setTexturesLoaded((n) => n + 1));
  }, [blueprint]);

  useEffect(() => {
    const el = ref.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.6, 1, 0.35);
    scene.add(sun);
    const group = new THREE.Group();
    scene.add(group);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    view.current = { renderer, scene, camera, controls, group, layers: [], render };
    return () => {
      observer.disconnect();
      controls.dispose();
      view.current!.layers.forEach(disposeLayer);
      renderer.dispose();
      el.removeChild(renderer.domElement);
      view.current = undefined;
    };
  }, []);

  useEffect(() => {
    const v = view.current!;
    v.scene.background = new THREE.Color(token.colorBgContainer);
    v.render();
  }, [token.colorBgContainer]);

  useEffect(() => {
    // Give textures a moment so the first frame isn't a flash of plain colors.
    if (!blueprint || texturesReady(blueprint.palette)) return show();
    const timer = setTimeout(show, 150);
    return () => clearTimeout(timer);

    function show() {
      const v = view.current!;
      for (const layer of v.layers) {
        v.group.remove(layer.mesh);
        disposeLayer(layer);
      }
      v.layers = [];
      if (v.grid) v.scene.remove(v.grid);
      if (!blueprint) return v.render();

      const [sx, sy, sz] = blueprint.size;
      const perState = new Map<number, number[]>();
      blueprint.forEach((x, y, z, _state, id) => {
        const list = perState.get(id) ?? perState.set(id, []).get(id)!;
        list.push(x, y, z);
      });
      const matrix = new THREE.Matrix4();
      const color = new THREE.Color();
      for (const [id, cells] of perState) {
        const state = blueprint.palette[id];
        const { name } = parseState(state);
        const faces = texturedFaces(state);
        const texturedGeo = faces && texturedGeometry(state, faces);
        const base = new THREE.Color(blockColor(state));
        const material = texturedGeo ? texturedMaterial(name) : new THREE.MeshLambertMaterial({
          transparent: isTransparent(name),
          opacity: isTransparent(name) ? 0.45 : 1,
          depthWrite: !isTransparent(name),
          emissive: isEmissive(name) ? base.clone().multiplyScalar(0.6) : 0x000000,
        });
        const count = cells.length / 3;
        const mesh = new THREE.InstancedMesh(texturedGeo ?? geometryFor(state), material, count);
        // Cells arrive in y order, so slicing is just lowering the instance count.
        const ys = new Int32Array(count);
        for (let i = 0; i < count; i++) {
          const [x, y, z] = [cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]];
          ys[i] = y;
          mesh.setMatrixAt(i, matrix.makeTranslation(x, y, z));
          if (!texturedGeo) mesh.setColorAt(i, color.copy(base).multiplyScalar(jitter(x, y, z)));
        }
        mesh.renderOrder = isTransparent(name) ? 1 : 0;
        v.group.add(mesh);
        v.layers.push({ mesh, ys });
      }
      for (const e of blueprint.entities) {
        const material = new THREE.MeshLambertMaterial({ color: PAINTING_COLOR });
        const mesh = new THREE.InstancedMesh(geometryFor(`entity:${e.id}:${e.facing}`, () => entityBoxes(e)), material, 1);
        mesh.setMatrixAt(0, matrix.makeTranslation(...e.pos));
        v.group.add(mesh);
        v.layers.push({ mesh, ys: Int32Array.of(e.pos[1]) });
      }
      v.group.position.set(-sx / 2, 0, -sz / 2);

      const span = Math.max(sx, sz);
      v.grid = new THREE.GridHelper(span + 16, span + 16, token.colorBorder, token.colorBorderSecondary);
      v.grid.position.y = 0.001;
      v.scene.add(v.grid);

      // Reframe only when the footprint changes, so edits keep the user's view.
      const size = blueprint.size.join('x');
      if (v.size !== size) {
        v.size = size;
        const d = Math.max(sx, sy, sz) * 1.2 + 4;
        v.controls.target.set(0, sy / 3, 0);
        v.camera.position.set(d * 0.8, d * 0.65, d);
        v.controls.update();
      }
      applySlice(v, maxY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint, texturesLoaded, token.colorBorder, token.colorBorderSecondary]);

  useEffect(() => {
    if (view.current) applySlice(view.current, maxY);
  }, [maxY]);

  return <div ref={ref} style={{ width: '100%', height: '100%', minHeight: 0 }} />;
};

function applySlice(v: View, maxY: number) {
  for (const { mesh, ys } of v.layers) {
    let lo = 0, hi = ys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ys[mid] <= maxY) lo = mid + 1;
      else hi = mid;
    }
    mesh.count = lo;
  }
  v.render();
}

export default BlueprintPreview;

import * as THREE from 'three';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { TerrainSystem } from './TerrainSystem.js';
import { AssetManager } from './AssetManager.js';
import { FoliageSystem } from './FoliageSystem.js';
import { EditorControls } from './EditorControls.js';
import { SpawnSystem } from './SpawnSystem.js';
import { NpcPlacement } from './NpcPlacement.js';
import { QuestEditor } from './QuestEditor.js';
import { Serializer } from './Serializer.js';
import { procedures } from './Prefabs.js';
import { FOLIAGE_TYPES, LIMITS } from './LevelFormat.js';
import { setWoodlandEnvironment } from './WoodlandEnvironment.js';
import { configureWorldTextures, loadWorldTextures } from './WorldTextures.js';
import { COLLISION_BOX, COLLISION_BOX_SIZE, COLLISION_FLOOR, CollisionWorld, isManualCollider } from './CollisionWorld.js';

const MODES = { 'Ландшафт': 'terrain', 'Постройки и декор': 'assets', 'Коллизии': 'collisions',
  'Растительность': 'foliage', 'Точки появления': 'spawns', 'NPC': 'npcs', 'Квесты': 'quests', 'Тест-режим': 'test' };
const HINTS = {
  terrain: 'Зажмите ЛКМ для работы кистью. Выравнивание берёт высоту в начале мазка.',
  place: 'ЛКМ ставит модель. Q/E или колесо поворачивают её. Масштаб задаётся в панели.',
  select: 'ЛКМ выделяет модель. Используйте манипулятор для трансформации и Delete для удаления.',
  collisionPlace: 'Выберите размеры и поставьте блок ЛКМ. Q/E или колесо поворачивают его.',
  collisionSelect: 'ЛКМ выделяет блок. Используйте манипулятор для трансформации и Delete для удаления.',
  foliage: 'Зажмите ЛКМ для посадки. Ластик удаляет траву и кусты внутри кольца.',
  spawns: 'Выберите монстра. ЛКМ по земле ставит точку, ЛКМ по метке выделяет её. Delete удаляет выбранную точку.',
  npcs: 'Выберите шаблон. ЛКМ по земле ставит NPC, ЛКМ по метке выделяет его. Задания и товары настраиваются в панели.',
  quests: 'Создайте задание, затем назначьте его квестодателю в режиме NPC.',
  test: 'WASD — ходьба, Shift — бег, Space — прыжок. Удерживайте ПКМ для обзора. Esc — выход.',
};
const $ = id => document.getElementById(id);
const emptyFoliage = () => Object.fromEntries(FOLIAGE_TYPES.map(type => [type, []]));
const isCollider = object => isManualCollider(object.userData.prefab);

function collisionBoxPreview(floor) {
  const group = new THREE.Group();
  const size = COLLISION_BOX_SIZE;
  const geometry = new THREE.BoxGeometry(size, size, size).translate(0, size / 2, 0);
  const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: floor ? '#83dd8b' : '#41c9ef', transparent: true, opacity: .23, depthWrite: false,
  }));
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: floor ? '#b1ffae' : '#8ae9ff' }));
  outline.userData.editorOutline = true;
  group.add(fill, outline);
  return group;
}

function createLighting(scene) {
  scene.add(new THREE.HemisphereLight('#e6f3fa', '#62684d', 2.15));
  const key = new THREE.DirectionalLight('#ffe8bf', 2.55);
  key.position.set(-62, 112, 62);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = .12;
  key.shadow.bias = -.00025;
  scene.add(key);
  return key;
}

export class LevelEditor {
  constructor(guard) {
    this.guard = guard;
    this.canvas = $('world');
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#506773');
    this.scene.fog = new THREE.Fog('#506773', 110, 340);
    this.camera = new THREE.PerspectiveCamera(44, 1, .1, 1400);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.light = createLighting(this.scene);
    this.controls = new EditorControls(this.camera, this.canvas, this.scene);
    this.assets = new AssetManager(this.scene);
    this.serializer = new Serializer(this, guard);
    this.ray = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.settings = {
      mode: 'terrain', tool: 'raise', radius: 9, strength: 8, surface: 1,
      prefab: 'house', objectMode: 'place', yaw: 0, scale: 1, transform: 'translate',
      collisionMode: 'place', collisionPrefab: COLLISION_BOX, collisionYaw: 0, collisionTop: 0,
      collisionWidth: COLLISION_BOX_SIZE, collisionHeight: COLLISION_BOX_SIZE, collisionDepth: COLLISION_BOX_SIZE,
      plant: 'grass', vegetationTool: 'plant', plantRadius: 7, density: 22, minScale: .7, maxScale: 1.45,
    };
    this.selection = null;
    this.pointerOver = false;
    this.point = null;
    this.stroke = null;
    this.busy = false;
    this.dirty = false;
    this.placing = false;
    this.locked = false;
    this.last = null;
    this.makeMarker();
    this.controls.gizmo.addEventListener('objectChange', () => this.onTransform());
  }

  async initialize() {
    const response = await this.guard.request('/level-editor/prefabs.json');
    if (!response.ok) throw new Error('Не удалось загрузить префабы.');
    const { prefabs, spawnTypes, npcCatalog } = await response.json();
    this.prefabDefinitions = prefabs;
    await loadWorldTextures(undefined, new URL('./assets/textures/', import.meta.url));
    configureWorldTextures(this.renderer);
    this.spawns = new SpawnSystem(this.scene, new Map(spawnTypes.map(entry => [entry.id, entry])));
    this.npcs = new NpcPlacement(this.scene, npcCatalog, () => { this.changed(); this.metrics(); });
    this.quests = new QuestEditor(npcCatalog, () => {
      this.npcs.setQuests(this.quests.serialize());
      this.changed();
    });
    this.settings.spawnType = spawnTypes[0].id;
    for (const { id, name, procedural, model } of prefabs) {
      const source = isManualCollider(id) ? () => collisionBoxPreview(id === COLLISION_FLOOR)
        : (procedural ? procedures[procedural] : model);
      this.assets.registerPrefab(id, name, source);
    }
    this.settings.prefab = prefabs.find(({ id }) => !isManualCollider(id))?.id;
    this.createPanel();
    this.bindEvents();
    await this.openWorld();
    if (!this.terrain) throw new Error($('status').textContent);
    $('loading').hidden = true;
    $('editor').hidden = false;
    this.resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = this.canvas;
      if (!width || !height) return;
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    });
    this.resize.observe(this.canvas);
    this.renderer.setAnimationLoop(time => this.frame(time));
    void this.refreshCatalogue();
  }

  createPanel() {
    const state = this.settings;
    const gui = this.gui = new GUI({ container: $('gui'), title: 'Инструменты сцены' });
    this.modeController = gui.add(state, 'mode', MODES).name('Режим').onChange(mode => this.changeMode(mode));
    const terrain = gui.addFolder('Кисть ландшафта');
    terrain.add(state, 'tool', { 'Поднять': 'raise', 'Опустить': 'lower', 'Сгладить': 'smooth', 'Выровнять': 'flatten', 'Покраска': 'paint' }).name('Действие');
    terrain.add(state, 'radius', 2, 48, 1).name('Радиус');
    terrain.add(state, 'strength', .5, 30, .5).name('Сила');
    terrain.add(state, 'surface', { 'По высоте': 0, 'Трава': 1, 'Грунт': 2, 'Камень': 3 }).name('Покрытие');
    const assets = gui.addFolder('Постройки');
    const addObjectTools = (folder, property) => folder.add(state, property, { 'Разместить': 'place', 'Выделить': 'select' }).name('Действие').onChange(mode => {
      if (mode === 'place') this.select(null);
      this.updateHint();
      void this.refreshGhost();
    });
    this.objectMode = addObjectTools(assets, 'objectMode');
    this.bindPrefabController(assets.add(state, 'prefab', this.prefabChoices()));
    this.yawController = assets.add(state, 'yaw', -180, 180, 1).name('Поворот, °');
    assets.add(state, 'scale', .1, 12, .05).name('Масштаб');
    const addSelectionTools = folder => {
      folder.add(state, 'transform', { 'Перемещение': 'translate', 'Поворот': 'rotate', 'Масштаб': 'scale' })
        .name('Манипулятор').listen().onChange(mode => this.controls.gizmo.setMode(mode));
      folder.add({ remove: () => this.removeSelection() }, 'remove').name('Удалить выбранное');
    };
    addSelectionTools(assets);
    const collisions = gui.addFolder('Блоки коллизий');
    this.collisionMode = addObjectTools(collisions, 'collisionMode');
    this.collisionType = collisions.add(state, 'collisionPrefab', { 'Препятствие': COLLISION_BOX, 'Настил': COLLISION_FLOOR })
      .name('Тип').onChange(prefab => {
        if (this.selection && isCollider(this.selection)) void this.convertCollider(prefab);
        else void this.refreshGhost();
      });
    this.topController = collisions.add(state, 'collisionTop').step(.01)
      .name('Верх по центру, Y').hide().onFinishChange(height => this.setPlatformTop(height));
    collisions.add(state, 'collisionWidth', COLLISION_BOX_SIZE * .1, COLLISION_BOX_SIZE * 12, .1).name('Ширина');
    collisions.add(state, 'collisionHeight', COLLISION_BOX_SIZE * .1, COLLISION_BOX_SIZE * 12, .1).name('Высота');
    collisions.add(state, 'collisionDepth', COLLISION_BOX_SIZE * .1, COLLISION_BOX_SIZE * 12, .1).name('Глубина');
    this.collisionYawController = collisions.add(state, 'collisionYaw', -180, 180, 1).name('Поворот, °');
    addSelectionTools(collisions);
    const foliage = gui.addFolder('Кисть растительности');
    foliage.add(state, 'vegetationTool', { 'Посадка': 'plant', 'Ластик': 'erase' }).name('Действие');
    foliage.add(state, 'plant', { 'Трава': 'grass', 'Куст': 'shrub', 'Ель': 'tree', 'Дуб': 'oak',
      'Золотой дуб': 'goldOak', 'Папоротник': 'fern', 'Полевые цветы': 'flowers' }).name('Вид');
    foliage.add(state, 'plantRadius', 1, 48, 1).name('Радиус');
    foliage.add(state, 'density', 1, 75, 1).name('Плотность');
    foliage.add(state, 'minScale', .1, 12, .05).name('Мин. масштаб');
    foliage.add(state, 'maxScale', .1, 12, .05).name('Макс. масштаб');
    const spawns = gui.addFolder('Точки появления');
    const spawnTypes = Object.fromEntries([...this.spawns.definitions].map(([id, { name, level, elite }]) =>
      [`${elite ? '♛ ' : ''}${name} · ур. ${level}`, id]));
    spawns.add(state, 'spawnType', spawnTypes).name('Монстр');
    spawns.add({ remove: () => this.removeSelection() }, 'remove').name('Удалить точку');
    this.folders = { terrain, assets, collisions, foliage, spawns };
    this.changeMode(state.mode);
  }

  prefabChoices() {
    const choices = new Map();
    for (const [id, { name }] of this.assets.prefabs) {
      if (!isManualCollider(id)) choices.set(choices.has(name) ? name + ' · ' + id : name, id);
    }
    return Object.fromEntries(choices);
  }

  bindPrefabController(controller) {
    this.prefabController = controller.name('Префаб').onChange(() => {
      this.objectMode.setValue('place');
      this.canvas.focus({ preventScroll: true });
    });
  }

  addImportedPrefab(prefab) {
    if (this.assets.prefabs.has(prefab.id)) return;
    this.assets.registerPrefab(prefab.id, prefab.name, prefab.model);
    this.prefabDefinitions.push(prefab);
    this.bindPrefabController(this.prefabController.options(this.prefabChoices()));
  }

  async refreshMissingPrefabs(level) {
    if (level.objects.every(({ prefab }) => this.assets.prefabs.has(prefab))) return;
    const response = await this.guard.request('/level-editor/prefabs.json');
    if (!response.ok) throw new Error('Не удалось обновить каталог моделей.');
    for (const prefab of (await response.json()).prefabs) this.addImportedPrefab(prefab);
  }

  bindEvents() {
    $('import-fbx').addEventListener('click', () => $('fbx-file').click());
    $('fbx-file').addEventListener('change', event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      void this.runTask('Импортируем FBX…', async () => {
        const { convertFbx } = await import('./FbxImport.js');
        const body = await convertFbx(file);
        const name = file.name.replace(/\.fbx$/i, '').trim().slice(0, 64) || 'Модель';
        const { prefab } = await this.serializer.api('models?' + new URLSearchParams({ name }), {
          method: 'POST', headers: { 'Content-Type': 'model/gltf-binary' }, body,
        });
        this.addImportedPrefab(prefab);
        this.modeController.setValue('assets');
        this.prefabController.setValue(prefab.id);
        this.status('Модель в каталоге. Укажите место на карте.');
      });
    });
    document.addEventListener('contextmenu', event => event.preventDefault());
    this.canvas.addEventListener('pointermove', event => {
      this.readPointer(event);
      this.controls.aimTest(event);
    });
    this.canvas.addEventListener('pointerleave', () => { this.pointerOver = false; });
    this.canvas.addEventListener('pointerdown', event => this.pointerDown(event));
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.canvas.addEventListener(name, event => {
        if (this.stroke?.id === event.pointerId) this.stroke = null;
        if (this.controls.testPointer === event.pointerId) this.controls.testPointer = null;
      });
    }
    this.canvas.addEventListener('wheel', event => {
      if (!this.placingPrefab()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.rotatePreview(Math.sign(event.deltaY) * 15);
    }, { capture: true, passive: false });
    window.addEventListener('keydown', event => this.pressKey(event));
    window.addEventListener('keyup', event => this.controls.key(event, false));
    window.addEventListener('blur', () => { this.stroke = null; this.controls.testPointer = null; });
    window.addEventListener('beforeunload', event => { if ((this.dirty || this.quests.pending) && !this.locked) event.preventDefault(); });
    $('save-map').addEventListener('click', () => void this.save());
    $('open-world').addEventListener('click', () => void this.openWorld());
    $('publish-world').addEventListener('click', () => void this.publishWorld());
    $('load-map').addEventListener('click', () => void this.load());
    $('center-view').addEventListener('click', () => {
      if (this.controls.testing) this.modeController.setValue('terrain');
      this.controls.resetView(this.terrain);
    });
    $('new-map').addEventListener('click', () => $('grid-dialog').showModal());
    const expandSize = $('expand-size');
    const previewExpansion = () => {
      if (!expandSize.validity.valid) { $('expand-preview').textContent = 'Укажите допустимую сторону карты.'; return; }
      const { size, segments } = this.terrain.expansionGrid(expandSize.valueAsNumber);
      const resampled = Math.abs(size / segments - this.terrain.step) > 1e-8;
      $('expand-preview').textContent = `${size} × ${size}. Новая земля добавится со всех сторон.` +
        (resampled ? ' Высоты и покрытия будут пересчитаны на новой сетке.' : ' Шаг сетки сохранится.');
    };
    $('expand-map').addEventListener('click', () => {
      if (this.terrain.size >= LIMITS.sizeMax) return;
      expandSize.min = this.terrain.size + 1;
      expandSize.max = LIMITS.sizeMax;
      expandSize.value = Math.min(LIMITS.sizeMax, this.terrain.size * 2);
      previewExpansion();
      $('expand-dialog').showModal();
    });
    expandSize.addEventListener('input', previewExpansion);
    $('cancel-expand').addEventListener('click', () => $('expand-dialog').close());
    $('expand-form').addEventListener('submit', event => {
      event.preventDefault();
      const size = expandSize.valueAsNumber;
      $('expand-dialog').close();
      void this.runTask('Расширяем карту…', async () => {
        this.quests.requireApplied();
        const level = this.serialize();
        await this.installLevel({ ...level, terrain: this.terrain.expand(size) });
        this.changed();
        this.status(`Карта расширена до ${size} × ${size}. Сохраните черновик или опубликуйте карту.`);
      });
    });
    $('woodland-preset').addEventListener('click', () => void this.openWoodlandPreset());
    $('cancel-grid').addEventListener('click', () => $('grid-dialog').close());
    $('grid-form').addEventListener('submit', event => {
      event.preventDefault();
      const form = new FormData(event.target);
      const terrain = { size: Number(form.get('size')), segments: Number(form.get('segments')) };
      $('grid-dialog').close();
      if (!this.confirmReplace()) return;
      void this.runTask('Создаём карту…', async () => {
        await this.installLevel({ terrain, objects: [], foliage: emptyFoliage(), npcs: [] });
        this.serializer.reset();
        $('map-name').value = '';
        this.dirty = false;
        this.status('Создана новая карта.');
      });
    });
  }

  async installLevel(level) {
    const terrain = new TerrainSystem(level.terrain, level.theme);
    const foliage = new FoliageSystem(terrain);
    let objects;
    try {
      foliage.load(level.foliage);
      objects = await this.assets.prepare(level.objects, terrain);
    } catch (error) {
      terrain.dispose();
      foliage.dispose();
      throw error;
    }
    this.stroke = null;
    this.select(null);
    this.terrain?.dispose();
    this.foliage?.dispose();
    this.terrain = terrain;
    this.foliage = foliage;
    this.scene.add(terrain.mesh, foliage.root);
    this.assets.replace(objects);
    this.spawns.load(level.spawns ?? [], terrain);
    this.quests.install(level.quests ?? []);
    this.npcs.install(level, terrain);
    this.npcs.setQuests(this.quests.serialize());
    this.camera.far = Math.max(1400, terrain.size * 3);
    this.camera.updateProjectionMatrix();
    this.controls.orbit.maxDistance = Math.max(600, terrain.size);
    this.controls.resetView(terrain);
    this.modeController?.setValue('terrain');
    const extent = terrain.size * .76;
    Object.assign(this.light.shadow.camera, { left: -extent, right: extent, bottom: -extent, top: extent, near: 1, far: 800 });
    this.light.shadow.camera.updateProjectionMatrix();
    const woodland = level.theme === 'woodland';
    setWoodlandEnvironment(this.scene, this.camera, woodland);
    if (terrain.size > 1024) {
      this.camera.far = terrain.size * 3;
      this.camera.updateProjectionMatrix();
      if (this.scene.fog.isFogExp2) this.scene.fog.density = .9 / terrain.size;
      this.camera.position.set(0, terrain.size * .67, terrain.size * .3);
      this.controls.orbit.update();
    }
    this.light.color.set(woodland ? '#fff1d0' : '#ffe8bf');
    this.light.position.set(...(woodland ? [-120, 180, 95] : [-62, 112, 62]));
    this.light.shadow.normalBias = woodland ? .28 : .12;
    if (!woodland) {
      this.scene.fog.near = terrain.size * .86;
      this.scene.fog.far = terrain.size * 2.8;
    }
    this.metrics();
    this.renderer.shadowMap.needsUpdate = true;
  }

  changeMode(mode) {
    this.stroke = null;
    for (const [key, folder] of Object.entries(this.folders)) folder.show(key === mode);
    if (mode === 'test' && this.terrain) {
      this.controls.enableTest(new CollisionWorld(this.serialize(), this.prefabDefinitions));
    } else this.controls.disableTest();
    if (mode === 'test' || mode === 'assets' || mode === 'collisions') this.canvas.focus({ preventScroll: true });
    this.select(null);
    this.spawns.select(null);
    this.spawns.root.visible = mode === 'spawns';
    this.npcs.toggle(mode === 'npcs');
    $('quest-tool').hidden = mode !== 'quests';
    for (const object of this.assets.instances.values()) {
      if (isCollider(object)) object.visible = mode === 'collisions';
    }
    $('test-reticle').hidden = mode !== 'test';
    this.updateHint();
    void this.refreshGhost();
  }

  updateHint() {
    const { mode, objectMode, collisionMode } = this.settings;
    $('view-mode').textContent = Object.keys(MODES).find(name => MODES[name] === mode);
    const hint = mode === 'collisions' ? (collisionMode === 'place' ? 'collisionPlace' : 'collisionSelect') : mode;
    $('tool-hint').textContent = HINTS[mode === 'assets' ? objectMode : hint];
  }

  placingPrefab() {
    const { mode, objectMode, collisionMode } = this.settings;
    return !this.busy && ((mode === 'assets' && objectMode === 'place') || (mode === 'collisions' && collisionMode === 'place'));
  }

  placement() {
    const { mode, prefab, yaw, scale, collisionPrefab, collisionYaw, collisionWidth, collisionHeight, collisionDepth } = this.settings;
    if (mode === 'collisions') {
      return { prefab: collisionPrefab, yaw: collisionYaw,
        scale: [collisionWidth, collisionHeight, collisionDepth].map(size => size / COLLISION_BOX_SIZE) };
    }
    return { prefab, yaw, scale: [scale, scale, scale] };
  }

  async refreshGhost() {
    if (!this.placingPrefab()) return this.assets.clearGhost();
    try { await this.assets.preview(this.placement().prefab); }
    catch { if (this.placingPrefab()) this.status('Не удалось загрузить выбранный префаб.', true); }
  }

  rotatePreview(degrees) {
    const controller = this.settings.mode === 'collisions' ? this.collisionYawController : this.yawController;
    controller.setValue(THREE.MathUtils.euclideanModulo(controller.getValue() + degrees + 180, 360) - 180);
  }

  select(object) {
    this.selection = object;
    this.controls.gizmo.detach();
    if (object) {
      this.controls.gizmo.attach(object);
      if (isCollider(object)) {
        this.settings.collisionPrefab = object.userData.prefab;
        this.collisionType.updateDisplay();
      }
    }
    this.updatePlatformTop();
  }

  async convertCollider(prefab) {
    const object = this.selection, terrain = this.terrain;
    if (this.busy || object.userData.prefab === prefab) return;
    try {
      const replacement = await this.assets.convert(object, prefab, terrain);
      if (this.busy || this.selection !== object || this.settings.collisionPrefab !== prefab) return;
      this.assets.remove(object);
      this.assets.add(replacement);
      this.select(replacement);
      this.changed();
    } catch (error) {
      if (this.selection === object) {
        this.settings.collisionPrefab = object.userData.prefab;
        this.collisionType.updateDisplay();
        this.status(error.message, true);
      }
    }
  }

  updatePlatformTop() {
    const object = this.selection;
    const platform = object?.userData.prefab === COLLISION_FLOOR;
    this.topController.show(platform);
    if (!platform) return;
    this.settings.collisionTop = object.localToWorld(new THREE.Vector3(0, COLLISION_BOX_SIZE, 0)).y;
    this.topController.updateDisplay();
  }

  setPlatformTop(height) {
    const object = this.selection;
    if (this.busy || object?.userData.prefab !== COLLISION_FLOOR || !Number.isFinite(height)) return;
    const top = object.localToWorld(new THREE.Vector3(0, COLLISION_BOX_SIZE, 0)).y;
    object.position.y = THREE.MathUtils.clamp(object.position.y + height - top, -180, 180);
    object.userData.offset = object.position.y - this.terrain.getHeightAt(object.position.x, object.position.z);
    this.updatePlatformTop();
    this.changed();
  }

  onTransform() {
    if (!this.selection || !this.terrain) return;
    const object = this.selection, p = object.position, clamp = THREE.MathUtils.clamp;
    p.x = clamp(p.x, -this.terrain.half, this.terrain.half);
    p.z = clamp(p.z, -this.terrain.half, this.terrain.half);
    p.y = clamp(p.y, -180, 180);
    for (const axis of ['x', 'y', 'z']) object.scale[axis] = clamp(object.scale[axis], .1, 12);
    if (this.settings.transform === 'translate') {
      if (!this.controls.gizmo.axis?.includes('Y')) p.y = this.terrain.getHeightAt(p.x, p.z) + object.userData.offset;
      object.userData.offset = p.y - this.terrain.getHeightAt(p.x, p.z);
    }
    this.updatePlatformTop();
    this.changed();
  }

  removeSelection() {
    if (this.busy) return;
    if (this.settings.mode === 'npcs') return this.npcs.removeCurrent();
    if (this.settings.mode === 'spawns') {
      if (this.spawns.removeSelected()) { this.changed(); this.metrics(); }
      return;
    }
    if (!this.selection || !['assets', 'collisions'].includes(this.settings.mode)) return;
    this.assets.remove(this.selection);
    this.select(null);
    this.changed();
    this.metrics();
  }

  pressKey(event) {
    if (this.busy || this.locked || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest?.('input,select,button,textarea,[contenteditable],dialog')) return;
    if (this.controls.key(event, true)) return event.preventDefault();
    if (event.code === 'Escape') {
      if (this.controls.testing) this.modeController.setValue('terrain');
      else { this.stroke = null; this.select(null); this.spawns.select(null); this.npcs.choose(null); }
    } else if (event.code === 'Delete') {
      this.removeSelection();
    } else if (this.placingPrefab() && (event.code === 'KeyQ' || event.code === 'KeyE')) {
      this.rotatePreview(event.code === 'KeyQ' ? -15 : 15);
    }
  }

  readPointer(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    this.pointerOver = Math.abs(this.pointer.x) <= 1 && Math.abs(this.pointer.y) <= 1;
  }

  updateRay() {
    this.point = null;
    if (!this.pointerOver || this.controls.testing || this.busy) return;
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(this.pointer, this.camera);
    this.point = this.ray.intersectObject(this.terrain.mesh, false)[0]?.point || null;
  }

  pointerDown(event) {
    if (this.busy || this.locked) return;
    if (event.pointerType === 'touch' && !event.isPrimary) { this.stroke = null; return; }
    this.canvas.focus({ preventScroll: true });
    if (this.controls.testing) {
      if (event.button === 2 || event.pointerType === 'touch') {
        this.controls.testPointer = event.pointerId;
        this.canvas.setPointerCapture(event.pointerId);
      }
      return;
    }
    if (event.button !== 0 || this.controls.gizmo.dragging) return;
    this.readPointer(event);
    this.updateRay();
    const { mode } = this.settings;
    if (mode === 'assets' || mode === 'collisions') {
      const collisions = mode === 'collisions';
      const controller = collisions ? this.collisionMode : this.objectMode;
      const object = this.assets.pick(this.ray, candidate => isCollider(candidate) === collisions);
      if (object || controller.getValue() === 'select') {
        controller.setValue('select');
        this.select(object);
      } else if (this.point) {
        void this.placeObject(this.point.clone());
      }
      return;
    }
    if (mode === 'spawns') {
      const id = this.spawns.pick(this.ray);
      if (id) {
        const point = this.spawns.select(id);
        this.status(this.spawns.definitions.get(point.type).name + ' · X ' + point.x.toFixed(1) + ' · Z ' + point.z.toFixed(1));
      } else if (this.point) {
        try {
          this.spawns.select(this.spawns.place(this.settings.spawnType, this.point, this.terrain));
          this.changed();
          this.metrics();
        } catch (error) { this.status(error.message, true); }
      }
      return;
    }
    if (mode === 'npcs') {
      try { this.npcs.atPointer(this.ray, this.point, this.terrain); }
      catch (error) { this.status(error.message, true); }
      return;
    }
    if (mode === 'quests') return;
    if (!this.point) return;
    this.canvas.setPointerCapture(event.pointerId);
    this.stroke = { id: event.pointerId, height: this.point.y, elapsed: 0 };
    this.applyBrush(.045);
  }

  async placeObject(point) {
    if (this.placing) return;
    this.placing = true;
    const terrain = this.terrain, { mode } = this.settings, { prefab, scale, yaw } = this.placement();
    try {
      const object = await this.assets.place(prefab, point, terrain, THREE.MathUtils.degToRad(yaw), scale);
      if (terrain !== this.terrain || mode !== this.settings.mode || !this.placingPrefab()) return;
      this.assets.add(object);
      this.changed();
      this.metrics();
    } catch (error) { this.status(error.message, true); }
    finally { this.placing = false; }
  }

  applyBrush(dt) {
    if (!this.stroke || !this.point) return;
    const { x, z } = this.point, state = this.settings;
    if (state.mode === 'terrain') {
      if (!this.terrain.stroke(x, z, state, dt, this.stroke.height)) return;
      if (state.tool !== 'paint') {
        const radius = state.radius + this.terrain.step * Math.SQRT2;
        this.assets.snap(this.terrain, x, z, radius);
        this.foliage.snap(x, z, radius);
        this.spawns.snap(this.terrain);
        this.npcs.snap(this.terrain);
      }
    } else if (state.mode === 'foliage') {
      const count = state.vegetationTool === 'erase'
        ? this.foliage.erase(x, z, state.plantRadius)
        : this.foliage.paint(x, z, { ...state, radius: state.plantRadius });
      if (!count) return;
      this.metrics();
    } else return;
    this.changed();
  }

  makeMarker() {
    const position = new THREE.Float32BufferAttribute(new Float32Array(72 * 3), 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', position);
    this.marker = new THREE.LineLoop(geometry, new THREE.LineBasicMaterial({ color: '#ffe7a6', transparent: true, opacity: .95 }));
    this.marker.frustumCulled = false;
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  updateMarker() {
    const mode = this.settings.mode;
    this.marker.visible = Boolean(this.point && (mode === 'terrain' || mode === 'foliage'));
    if (!this.marker.visible) return;
    const radius = mode === 'terrain' ? this.settings.radius : this.settings.plantRadius;
    const { x, z } = this.point, position = this.marker.geometry.attributes.position;
    this.marker.material.color.set(mode === 'foliage' && this.settings.vegetationTool === 'erase' ? '#ffae94' : '#ffe7a6');
    for (let i = 0; i < position.count; i++) {
      const angle = i / position.count * 2 * Math.PI;
      const px = x + Math.cos(angle) * radius, pz = z + Math.sin(angle) * radius;
      position.setXYZ(i, px, this.terrain.getHeightAt(px, pz) + .1, pz);
    }
    position.needsUpdate = true;
  }

  frame(now) {
    const dt = this.last === null ? 0 : Math.min(.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.busy) this.controls.frame(dt);
    this.updateRay();
    if (this.stroke && this.point) {
      this.stroke.elapsed += dt;
      const delay = this.settings.mode === 'foliage' ? .11 : .033;
      if (this.stroke.elapsed >= delay) {
        this.applyBrush(this.stroke.elapsed);
        this.stroke.elapsed = 0;
      }
    }
    this.updateMarker();
    if (this.assets.ghost) {
      const { yaw, scale } = this.placement();
      this.assets.positionGhost(this.placingPrefab() ? this.point : null, this.terrain, THREE.MathUtils.degToRad(yaw), scale);
    }
    const point = this.controls.testing ? this.camera.position : this.point;
    const text = point ? `X ${point.x.toFixed(1)}  ·  Y ${point.y.toFixed(1)}  ·  Z ${point.z.toFixed(1)}` : 'Наведите курсор на землю';
    if ($('coordinates').textContent !== text) $('coordinates').textContent = text;
    this.renderer.render(this.scene, this.camera);
  }

  changed() {
    if (!this.dirty) this.status('Есть несохранённые изменения.');
    this.dirty = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  metrics() {
    const { size, segments } = this.terrain;
    $('grid-metric').textContent = `${size} × ${size} · ${segments} × ${segments}`;
    let collisions = 0;
    for (const object of this.assets.instances.values()) {
      if (isCollider(object)) collisions++;
    }
    $('object-count').textContent = this.assets.instances.size - collisions;
    $('collision-count').textContent = collisions;
    $('foliage-count').textContent = this.foliage.count + ' / ' + LIMITS.foliage;
    $('spawn-count').textContent = this.spawns.points.size + ' / ' + LIMITS.spawns;
    $('npc-count').textContent = this.npcs.points.size;
    $('expand-map').disabled = this.busy || size >= LIMITS.sizeMax;
    $('expand-map').title = size >= LIMITS.sizeMax ? 'Достигнут максимальный размер карты' : '';
  }

  serialize() {
    const { theme } = this.terrain;
    return { version: 1, ...(theme ? { theme } : {}), terrain: this.terrain.serialize(), objects: this.assets.serialize(),
      foliage: this.foliage.serialize(), spawns: this.spawns.serialize(), npcs: this.npcs.serialize(), quests: this.quests.serialize() };
  }

  status(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  confirmReplace() {
    return (!this.dirty && !this.quests.pending) || window.confirm('Открытие другой карты заменит несохранённые изменения. Продолжить?');
  }

  async runTask(message, task) {
    if (this.busy || this.locked) return;
    this.busy = true;
    $('expand-map').disabled = true;
    $('npc-tool').inert = true;
    $('quest-tool').inert = true;
    this.stroke = null;
    this.controls.keys.clear();
    this.controls.gizmo.enabled = false;
    this.controls.orbit.enabled = false;
    for (const id of ['save-map', 'load-map', 'open-world', 'publish-world', 'new-map', 'woodland-preset', 'import-fbx', 'map-name', 'center-view']) $(id).disabled = true;
    this.status(message);
    try { await task(); }
    catch (error) { this.status(error.message || 'Операция не удалась.', true); }
    finally {
      this.busy = false;
      $('expand-map').disabled = !this.terrain || this.terrain.size >= LIMITS.sizeMax;
      $('npc-tool').inert = false;
      $('quest-tool').inert = false;
      this.controls.gizmo.enabled = !this.controls.testing;
      this.controls.orbit.enabled = !this.controls.testing;
      for (const id of ['save-map', 'load-map', 'open-world', 'publish-world', 'new-map', 'woodland-preset', 'import-fbx', 'map-name', 'center-view']) $(id).disabled = false;
    }
  }

  async openWorld() {
    if (!this.confirmReplace()) return;
    await this.runTask('Открываем игровую карту…', async () => {
      const { revision } = await this.serializer.openWorld();
      $('map-name').value = '';
      this.dirty = false;
      this.status('Игровая карта «Тихий приют» · версия ' + revision);
    });
  }

  async openWoodlandPreset() {
    if (!this.confirmReplace()) return;
    await this.runTask('Создаём лесную долину…', async () => {
      const { buildNorthshireLocation, NORTHSHIRE_PRESET_NAME } = await import('./northshirePreset.js');
      await buildNorthshireLocation({
        terrain: this.terrain, assets: this.assets, foliage: this.foliage, scene: this.scene, camera: this.camera,
        installLevel: level => this.installLevel(level),
      });
      this.serializer.reset();
      $('map-name').value = NORTHSHIRE_PRESET_NAME;
      this.dirty = true;
      this.status('Загружен пресет «Долина Золотых Дубов». Сохраните черновик или опубликуйте его.');
    });
  }

  async publishWorld() {
    if (this.busy || this.locked || !window.confirm('Заменить текущую карту игры этой версией для всех игроков?')) return;
    await this.runTask('Публикуем игровую карту…', async () => {
      const { revision } = await this.serializer.publishWorld();
      this.dirty = false;
      this.status('Карта опубликована в игре · версия ' + revision);
    });
  }

  async save() {
    await this.runTask('Сохраняем карту…', async () => {
      const result = await this.serializer.saveLevelToServer($('map-name').value);
      $('map-name').value = result.name;
      this.dirty = false;
      this.status(`Сохранено · ${result.name} · версия ${result.revision}`);
      await this.refreshCatalogue();
    });
  }

  async load() {
    if (!this.confirmReplace()) return;
    await this.runTask('Загружаем карту…', async () => {
      const result = await this.serializer.loadLevelFromServer($('map-name').value);
      $('map-name').value = result.name;
      this.dirty = false;
      this.status(`Открыто · ${result.name} · версия ${result.revision}`);
    });
  }

  async refreshCatalogue() {
    try {
      const levels = await this.serializer.listLevels();
      $('saved-levels').replaceChildren(...levels.map(({ name }) => {
        const option = document.createElement('option');
        option.value = name;
        return option;
      }));
    } catch (error) {
      if (!this.dirty && !this.serializer.revision) this.status(error.message, true);
    }
  }

  lock() {
    this.locked = true;
    this.renderer.setAnimationLoop(null);
    this.resize?.disconnect();
    $('editor').hidden = true;
    $('loading').hidden = false;
  }
}

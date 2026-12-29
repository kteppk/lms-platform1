import { LoadingManager } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { LIMITS } from './LevelFormat.js';

export async function convertFbx(file) {
  if (!/\.fbx$/i.test(file.name)) throw new Error('Выберите файл .fbx.');
  if (file.size > 16 * 1024 * 1024) throw new Error('Файл FBX должен занимать не больше 16 МиБ.');
  const data = await file.arrayBuffer(), blobs = new Set();
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (url.startsWith('blob:')) { blobs.add(url); return url; }
    if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(url)) return url;
    throw new Error('Встройте текстуры PNG или JPEG в FBX при экспорте.');
  });
  let model;
  try {
    await new Promise((resolve, reject) => {
      manager.onLoad = resolve;
      manager.onError = () => reject(new Error('Не удалось прочитать встроенную текстуру FBX.'));
      manager.itemStart('fbx');
      try { model = new FBXLoader(manager).parse(data, ''); }
      catch (error) { reject(error); }
      finally { manager.itemEnd('fbx'); }
    });
    let meshes = 0, triangles = 0;
    model.traverse(object => {
      if (object.isSkinnedMesh) throw new Error('Для построек и декора экспортируйте FBX без скелета.');
      if (!object.isMesh) return;
      meshes++;
      triangles += (object.geometry.index?.count ?? object.geometry.attributes.position?.count ?? 0) / 3;
    });
    if (!meshes || !triangles || meshes > 256 || triangles > 200000) {
      throw new Error('Нужна модель с геометрией, до 256 мешей и до 200 000 треугольников.');
    }
    const result = await new GLTFExporter().parseAsync(model, {
      binary: true, animations: [], maxTextureSize: 1024,
    });
    if (result.byteLength > LIMITS.modelBytes) throw new Error('Модель после конвертации превышает 4 МиБ. Уменьшите геометрию или текстуры.');
    return result;
  } finally {
    for (const url of blobs) URL.revokeObjectURL(url);
    model?.traverse(object => {
      object.geometry?.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials.filter(Boolean)) {
        for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
        material.dispose();
      }
    });
  }
}

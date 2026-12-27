# 3D Anatomy Model License & Attribution Notice

All 3D geometry files (`.glb`) in `public/models/`, except the brain (see below), are licensed under the **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** license:

- License text: https://creativecommons.org/licenses/by-sa/4.0/
- The brain bundles (`brain-*.glb`) come straight from BodyParts3D and are licensed under the **Creative Commons Attribution 4.0 International (CC BY 4.0)** license: https://creativecommons.org/licenses/by/4.0/
- Site credits page: [/3dbody/credits](/3dbody/credits)

## Upstream Attribution

Apart from the brain, these `.glb` files are derived from the **Z-Anatomy** human anatomy model (pre-2027 CC BY-SA 4.0 release), which is itself derived from **BodyParts3D**:

1. **Z-Anatomy** — Gauthier Kervyn & Z-Anatomy contributors, licensed under **CC BY-SA 4.0** (pre-2027 release; see upstream [Z-LICENSE](https://docs.google.com/document/d/1peWW_7IiVgTTAwcI_auv38YSJ6qGWRuTMxzzhkRpXIk/edit?tab=t.0)).
   - Source repository: https://github.com/Z-Anatomy/Unity-app_Z-Anatomy
   - Pinned branch & commit: `PC-Version` @ `24cd3fb4873e546f5c569e80361fcd47de8a2936` (2026-12-16)
   - Source files used: `SkeletalSystem100.fbx`, `MuscularSystem100.fbx`, `NervousSystem100.fbx`, `CardioVascular41.fbx`, `VisceralSystem100.fbx`, `LymphoidOrgans100.fbx`, `Regions of human body100.fbx`
   - Note: NonCommercial reference sub-models mentioned in Z-LICENSE (Inner Ear, Kidney) are **not** included in these bundles. The kidney meshes that are included were compared with BodyParts3D and are its kidneys (`FJ3145`, `FJ3147`), triangle for triangle.

2. **BodyParts3D** — verbatim attribution per DBCLS license terms (`https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html`):
   > "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
   - DOI: `10.18908/lsdba.nbdc00837-000`
   - The brain uses the OBJ files of release 4.0 (`isa_BP3D_4.0_obj_99`) directly, scaled by 0.97475 and shifted to fit the skull of the Z-Anatomy model.

## Modifications Made

The upstream Z-Anatomy FBX models were modified by the reproducible Node build pipeline (`scripts/assets/build.mjs`) as follows:

- Converted binary FBX sources to glTF/GLB using `fbx2gltf` (`0.9.7-p1`).
- Selected structures of the limbs, trunk, organs, brain, head and neck into bundles per body area, side and system (`<area>-<side>-<system>.<hash8>.glb`) and built a whole-body context bundle (`overview.<hash8>.glb`) from skeletal and body-surface region meshes (excluding callout leader lines, attachment paint patches, hair, and nails).
- Baked world transforms into glTF meters (`+Y` up, `+Z` anterior, `-X` anatomical right, `+X` anatomical left).
- Dropped upstream materials, UVs, tangents, and vertex colors while retaining positions and normals.
- Renamed pickable structure nodes to `s__<structureId>__<partIndex>` with `extras.structureId`, and non-pickable overview context nodes to `context__skeleton` and `context__body_surface`.
- Applied conservative per-primitive simplification (`MeshoptSimplifier`, error ≤ 0.1%, verified world bounding-box drift ≤ 0.3 mm) on dense bone/muscle meshes (> 3,000 triangles); simplified nerves, arteries, and veins (> 500 triangles) with an error limit of 0.1 mm and the same bounding-box check; and applied heavier simplification to the non-pickable `overview` context meshes.
- Applied attribute quantization (`KHR_mesh_quantization`) and meshopt compression (`EXT_meshopt_compression`, level `medium`), verified post-decode within 0.5 mm world bounding-box tolerance on every structure node.

## Application Source Code

The **3D Body** web application source code (outside `public/models/`) is licensed under the **MIT License** and shared publicly on GitHub (`https://github.com/fammyfams/3dbody`). Under the ShareAlike terms of CC BY-SA 4.0, modified 3D model files and the asset pipeline that produces them are distributed publicly alongside the application.

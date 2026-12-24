// Compatibility surface for GLB callers. All loaders now produce the same scene.
export { parseGlb } from "../../components/rich-preview/model/gltf";
export type { ModelScene as GlbModel, Vec3 } from "../../components/rich-preview/model/scene";
export {
  FLOATS_PER_VERTEX,
  MAX_BYTES as MAX_GLB_BYTES,
} from "../../components/rich-preview/model/scene";

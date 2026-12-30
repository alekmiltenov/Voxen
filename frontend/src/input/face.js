import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import loader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import binary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import basicLoader from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url'
import basicBinary from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url'

// Google MediaPipe Face Landmarker, float16 v1 (Apache 2.0), served from public/.
export async function loadFace() {
  const simd = await FilesetResolver.isSimdSupported()
  return FaceLandmarker.createFromOptions({
    wasmLoaderPath: simd ? loader : basicLoader,
    wasmBinaryPath: simd ? binary : basicBinary,
  }, {
    baseOptions: { modelAssetPath: './face_landmarker.task' },
    runningMode: 'VIDEO',
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  })
}

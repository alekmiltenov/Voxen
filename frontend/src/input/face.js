import { FaceLandmarker } from '@mediapipe/tasks-vision'
import loader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import binary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

// Google's Face Landmarker. Everything comes with the app, the model (Apache 2.0) from public/, so that it works
// without the internet and no picture leaves the computer.
// shortcut: it follows one face. If a helper's face ever takes over, ask for two and follow the nearest one.
export const loadFace = () =>
  FaceLandmarker.createFromOptions({ wasmLoaderPath: loader, wasmBinaryPath: binary }, {
    baseOptions: { modelAssetPath: './face_landmarker.task' },
    runningMode: 'VIDEO',
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  })

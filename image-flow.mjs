import {imageReferenceSpec} from './image-references.mjs'
// Multi-image composition and edit workflows use contextImages. Starting
// images instead guide a single generation and are labeled separately.
export const referenceImageModel=id=>imageReferenceSpec(id)?.field==='contextImages'

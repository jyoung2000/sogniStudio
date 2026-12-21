// https://www.sogni.ai/models?view=table is more specific than the SDK's
// catalog tags. These exact variants are listed as included despite the
// two-stage Premium tag or a missing Core ML tier in the bundled catalog.
const coveredH3=/^minimax-h3-(?:fastvideo-int8_(?:a2v|flf2v|flfa2v|i2v|ia2v|t2v)_turbo|fastvideo-omni-int8_r2v_turbo|ref2va-fp8_r2v(?:_balanced)?)_2stage$/
const coveredCoreML=/^coreml-(?:(?:beautyBYSTABLEYOGI_v3|classicBYSTABLEYOGI_v2|darkBYSTABLEYOGI_v2|dreamBYSTABLEYOGI_v3)LCM|lcm_realisticLCMBYStable_v10)_(?:6bit|768)$/
export function coverage(model){
 if(!model?.id)return 'unknown'
 if(coveredH3.test(model.id))return 'included'
 const tags=Array.isArray(model.tags)?model.tags:[]
 if(tags.includes('premium'))return 'premium'
 if(tags.includes('standard')||coveredCoreML.test(model.id))return 'included'
 return 'unknown'
}
export function activePlan(sub){
 if(sub?.active!==true)return ''
 if(sub.tier==='unlimited')return 'Unlimited'
 if(sub.tier==='unlimited_pro')return 'Unlimited Pro'
 return ''
}
export function badgeText(kind,plan){
 if(kind==='premium')return 'Premium Spark'
 if(kind==='included')return plan?'Included in '+plan:'Unlimited eligible'
 return 'Coverage unknown'
}
export {hostedCoverage} from './cloud-models.mjs'

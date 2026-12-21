// Named tiers are provider-specific. Keep the exact delivered dimensions
// separate from the SDK fields so a two-stage canvas is only halved once.
import {h3VideoSizes} from './engine.mjs'

function choices(tiers,sendRatio=false){
 return tiers.flatMap(([tier,long,short,square,wide,high])=>
  [['landscape','16:9',long,short],['portrait','9:16',short,long],['square','1:1',square,square],
   ['wide','4:3',wide,high],['tall','3:4',high,wide]].map(([shape,ratio,width,height])=>({
    id:String(tier),label:tier===2160?'4K':tier+'p',shape,ratio,width,height,
    params:{width,height,...(sendRatio?{ratio}:{})}
   })))
}

// HappyWan and Seedance choose a resolution class by pixel area. A square
// in the 720p class therefore uses a 960px side, not 720px.
// https://docs.sogni.ai/models/happywan/
const areaTiers=[
 [720,1280,720,960,1112,834],
 [480,854,480,640,752,560],
 [1080,1920,1080,1440,1664,1248],
 [2160,3840,2160,2880,3328,2496]
]

// Default comes first for each shape. Unrecognized models and segmentation
// do not get guessed dimensions. Upscaling keeps the source's aspect ratio.
export function videoSizes(model=''){
 if(model.startsWith('minimax-h3-'))return h3VideoSizes(model)
 if(/^(relayvsr|flashvsr)_/.test(model)){
  const resolutions=model.startsWith('relayvsr_')?[1080,1440,2160]:[1080,1440]
  return resolutions.map(r=>({id:String(r),label:r===2160?'4K':r+'p',shape:'source',ratio:'Source',params:{upscaleResolution:r}}))
 }
 if(/^ltx2[35]-/.test(model)){
  // 64px grid for generation, 128px for the source-conditioned canvas.
  // https://docs.sogni.ai/models/ltx-2-5/
  return choices(model.includes('_v2v_')?[
   [1080,1920,1024,1024,1536,1152],[720,1408,768,768,1024,768],[2160,3840,2176,2176,3072,2304]
  ]:[
   [1080,1920,1088,1088,1536,1152],[720,1280,704,704,1024,768],[2160,3840,2176,2176,2816,2112]
  ])
 }
 if(model.startsWith('wan_v2.2-'))return choices([
  [720,1280,720,720,960,720],[480,832,480,480,640,480]
 ])
 // Wan 3 uses the short edge, plus a ratio, instead of an area band.
 if(model.startsWith('wan3.0-'))return choices([
  [720,1280,720,720,960,720],[480,854,480,480,640,480],[1080,1920,1080,1080,1440,1080]
 ],true)
 if(model.startsWith('happywan'))return choices(areaTiers.slice(0,3),true)
 if(model.startsWith('seedance-')){
  if(/-(flash|fast|mini)(-|$)/.test(model))return choices(areaTiers.slice(0,2))
  if(model.startsWith('seedance-2-6'))return choices(areaTiers.filter(([tier])=>tier!==480))
  return choices(areaTiers)
 }
 return []
}
export function videoSize(model,shape='landscape',id){
 const options=videoSizes(model).filter(c=>c.shape===shape)
 return options.find(c=>c.id===String(id))||options[0]
}

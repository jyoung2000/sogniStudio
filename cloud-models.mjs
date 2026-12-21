// Hosted tool selectors differ from Projects API model IDs. Keep the
// allowlists per tool so a saved preference cannot cross into another step.
// https://docs.sogni.ai/api-reference/direct-generation/
// https://docs.sogni.ai/api-reference/media-utilities/
// https://docs.sogni.ai/sogni-intelligence/creative-agent-workflows/
const videoTools=new Set(['generate_video','animate_photo','sound_to_video','video_to_video'])
export const cloudModelKey=toolName=>videoTools.has(toolName)?'videoModel':'model'

const fastH3=mode=>['minimax-h3-fasth3-'+mode+'-turbo','minimax-h3-fasth3-'+mode+'-turbo-2stage']
const h3=mode=>['minimax-h3-'+mode,'minimax-h3-'+mode+'-balanced','minimax-h3-'+mode+'-turbo',...fastH3(mode)]
const native={
 generate_image:['krea-2-turbo','z-turbo','z-image','ming-image-design','flux-3-klein',
  'qwen-2512','qwen-2512-lightning','dark-beast-krea2','chroma-v46-flash','chroma1-hd'],
 edit_image:['flux-3-klein','krea-identity-edit','qwen'],
 generate_video:['ltx25','ltx23','wan22',...h3('t2v'),...h3('r2v'),'minimax-h3-r2v-2stage',
  'minimax-h3-r2v-balanced-2stage','minimax-h3-r2v-prism','minimax-h3-r2v-prism-2stage'],
 animate_photo:['ltx25',...h3('i2v'),...h3('flf2v')],
 sound_to_video:[...fastH3('a2v'),...fastH3('ia2v'),...fastH3('flfa2v')],
 upscale_video:['flashvsr','relayvsr'],
 generate_music:['music3','turbo','sft'],
 generate_speech:['voice','design','clone']
}
const images=['gpt-image-2','gpt-image-2.5-sunburst','gpt-image-2.5-flare','gpt-image-2.6-sunburst',
 'gpt-image-2.6-flare','seedream-5-5','seedream-5-0-pro']
const seedance=['seedance2-5','seedance2-6']
const vendor={
 generate_image:images,edit_image:images,
 generate_video:['seedance2','seedance2-mini',...seedance,'seedance2-5-flash','happywan','happywan-prime','wan3.0-video'],
 animate_photo:['wan3.0-video'],
 sound_to_video:[...seedance,'wan3.0-video'],
 video_to_video:seedance
}
export const cloudOptions=Object.create(null)
for(const name of new Set([...Object.keys(native),...Object.keys(vendor)])){
 cloudOptions[name]=[...(native[name]||[]),...(vendor[name]||[])]
}

// Eligibility is for the named model only. It never authorizes a hosted
// workflow under Unlimited only, since other steps can incur charges.
const eligible=new Set(Object.values(native).flat())
const premium=new Set(Object.values(vendor).flat())
export const hostedCoverage=id=>premium.has(id)?'premium':eligible.has(id)?'included':'unknown'

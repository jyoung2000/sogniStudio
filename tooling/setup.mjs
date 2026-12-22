import {mkdir, symlink, readlink, readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const root='node_modules/@sogni-ai/sogni-creative-agent-skill'
const dir='../.agents/skills'
const link=dir+'/sogni-creative-agent'
const target=path.relative(dir,root)
await mkdir(dir,{recursive:true})
for(const skill of ['quality_audit','composition_planning','persona_management','media_analysis','asset_reference_management','video_generation','video_editing']){
 const doc=await readFile(root+'/skills/'+skill+'.md','utf8')
 if(!doc.includes('name: '+skill))throw Error('Missing '+skill)
 console.log('Verified',skill)
}
if(await readlink(link).catch(()=>null)!==target)await symlink(target,link,'dir')
console.log('Sogni project skill ready')

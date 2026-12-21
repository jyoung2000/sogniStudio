import test from 'node:test'
import assert from 'node:assert/strict'
import {restoreShotFiles,indexInputs,findCopies} from '../reference-recovery.js'
import {splitReferences} from '../history-draft.js'

function asset(n,content,kind='image'){
 const a={tag:'@'+kind+n,kind,name:n+'.png'}
 if(content)a.file=new File([content],a.name,{type:kind+'/png'})
 return a
}
test('reversed explicit bindings preserve original names and asset order across shots',async()=>{
 const refs=[asset(1),asset(2)]
 const item={mode:'single',refs,params:{contextImages:['@image2','@image1']}}
 const shot={params:{contextImages:['@image1','@image2']}}
 await restoreShotFiles(item,{...shot,refs:[asset(2,'left')]})
 assert.equal(await refs[0].file.text(),'left')
 assert.equal(refs[0].file.name,'1.png')
 assert.equal(refs[1].file,undefined)
 await restoreShotFiles(item,{...shot,refs:[asset(1,'right'),asset(2,'replacement')]})
 assert.equal(await refs[0].file.text(),'left')
 assert.equal(await refs[1].file.text(),'right')
})
test('H3 missing input slots stay empty and a shot cannot replace a timeline',async()=>{
 const refs=[asset(1),asset(2),asset(3),{...asset(1,null,'video'),timeline:true},asset(1,null,'audio')]
 const item={mode:'sequence',refs}
 const shot={params:{referenceImage:'@image1',contextImages:['@image2'],referenceVideo:'@video1',referenceAudio:'@audio1'},
  refs:[asset(1,'first'),{...asset(2,'third'),sourceSlot:'contextImage3'},asset(1,'excerpt','video'),asset(1,'sound','audio')]}
 await restoreShotFiles(item,shot)
 assert.deepEqual(await Promise.all(refs.map(r=>r.file?.text())),['first',undefined,'third',undefined,'sound'])
 await restoreShotFiles(item,{params:{referenceImage:'@image1',contextImages:['@image2']},refs:[asset(2,'second')]})
 assert.equal(await refs[1].file.text(),'second')
})
test('a changed persona cannot silently replace a lost original, even if the name and size match',async()=>{
 const person={id:'a',handle:'test'}
 const ref={...asset(1,'old'),persona:'@test'}
 const item={mode:'sequence',personas:[person],refs:[ref]}
 await indexInputs(item.refs)
 delete ref.file
 const profile={...person,photos:[asset(1,'new').file]}
 const find=()=>findCopies(item,[],[profile],null,new AbortController().signal)
 await find()
 assert.equal(splitReferences(item,[profile]).people.length,0)
 profile.photos.push(asset(2,'old').file)
 await find()
 assert.equal(await splitReferences(item,[profile]).people[0].photos[0].text(),'old')
})

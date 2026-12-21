import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activePlan,badgeText,coverage,hostedCoverage} from '../coverage.mjs'
const catalog=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
const byId=id=>catalog.find(model=>model.id===id)

test('actual Unlimited membership requires a known active entitlement',()=>{
 for(const sub of [undefined,{}, {tier:'unlimited',active:false},{tier:'other',active:true},{tier:'unlimited',active:'false'}]){
  assert.equal(activePlan(sub),'')
  assert.equal(badgeText('included',activePlan(sub)),'Unlimited eligible')
 }
 for(const [tier,label] of [['unlimited','Unlimited'],['unlimited_pro','Unlimited Pro']]){
  const plan=activePlan({tier,active:true})
  assert.equal(plan,label)
  assert.equal(badgeText('included',plan),'Included in '+label)
  assert.equal(badgeText('premium',plan),'Premium Spark')
  assert.equal(badgeText('unknown',plan),'Coverage unknown')
 }
})
test('exact included variants take precedence over stale tags, without guessing future variants',()=>{
 const twoStage=catalog.filter(m=>m.id.startsWith('minimax-h3-')&&m.id.endsWith('_2stage'))
 assert.equal(twoStage.filter(m=>m.tags.includes('premium')).length,9)
 for(const model of twoStage)assert.equal(coverage(model),'included',model.id)
 assert.equal(coverage(byId('minimax-h3-fastvideo-omni-int8_r2v_turbo')),'included')
 assert.equal(coverage(byId('coreml-beautyBYSTABLEYOGI_v3LCM_768')),'included')
 assert.equal(coverage(byId('yue2_3b_int8_convrot')),'unknown')
 assert.equal(coverage({id:'minimax-h3-new_2stage',tags:['premium']}),'premium')
 assert.equal(coverage({id:'missing',tags:['premium','standard']}),'premium')
 for(const id of ['gpt-image-2','seedance-2-5','wan3.0-video','happywan-prime'])assert.equal(coverage(byId(id)),'premium')
 assert.equal(coverage({id:'unlisted'}),'unknown')
 assert.equal(hostedCoverage('seedance2-5'),'premium')
 assert.equal(hostedCoverage('minimax-h3-r2v-turbo'),'included')
 assert.equal(hostedCoverage('custom'),'unknown')
})

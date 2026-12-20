// node --test tests/screenwriter.mjs. No network calls or account required.
import test from 'node:test'
import assert from 'node:assert/strict'
import {writeShots, enhancePersona} from '../screenwriter.js'

const profile = {
  handle:'Nova', name:'Nova', description:'Copper flight suit', wardrobe:'Amber gloves',
  aliases:'N', voiceNotes:'Measured pace', photos:[{private:'photo sentinel'}],
  voice:{private:'voice sentinel'}, sheet:{private:'sheet sentinel'}, id:'internal sentinel'
}
const shot = {
  shots:['@Nova enters @ridge',''], durations:[8,8], apiKey:'test-key',
  assets:[{tag:'@ridge',role:'Landscape',file:'file sentinel',url:'url sentinel'}],
  personas:[profile], style:'Documentary', instructions:'Track left', continuity:'Steady light',
  targetModel:'minimax-h3-ref2va-fp8_r2v'
}

function mock(t, reply, code = 200) {
  return t.mock.method(globalThis, 'fetch', async (url,request) => {
    assert.equal(url,'https://api.sogni.ai/v1/chat/completions')
    assert.equal(request.method,'POST')
    assert.equal(request.headers['api-key'],'test-key')
    const body = JSON.parse(request.body)
    assert.equal(body.billing_mode,'subscription')
    assert.equal(body.sogni_tools,false)
    assert.equal(body.sogni_tool_execution,false)
    assert.equal(body.chat_template_kwargs.enable_thinking,false)
    assert.equal(body.response_format.type,'json_schema')
    assert.doesNotMatch(request.body, /sentinel|test-key/)
    return Response.json(code !== 200 ? reply : {
      choices:[{message:{content:JSON.stringify(reply)}}]
    }, {status:code})
  })
}
function brief(mocked) {
  return JSON.parse(JSON.parse(mocked.mock.calls[0].arguments[1].body).messages[1].content)
}

test('uses exact per-shot lengths, character information and text only by default',async t => {
  const result = ['Track @Nova up @ridge.', 'Pan to @Nova.']
  const call = mock(t,{shots:result})
  assert.deepEqual(await writeShots(shot),result)
  const sent = brief(call)
  assert.deepEqual(sent.shots.map(x => x.seconds),[8,8])
  assert.equal(sent.personas[0].wardrobe,'Amber gloves')
  assert.equal(sent.continuity,shot.continuity)
  assert.equal(sent.instructions,shot.instructions)
  assert.equal(sent.targetModel,shot.targetModel)
  assert.equal(sent.assets[0].role,'Landscape')
})

test('validates all twelve shots, preserves edit scope, keeps source unchanged',async t => {
  const source = Array(12).fill('')
  source[0] = shot.shots[0]
  const result = Array(12).fill('@Nova on @ridge.')
  mock(t,{shots:result})
  const options = {...shot,shots:source,durations:Array(12).fill(15)}
  const extended = await writeShots({...options,task:'extend'})
  assert.deepEqual(extended,[source[0],...result.slice(1)])
  const polished = await writeShots({...options,task:'polish'})
  assert.deepEqual(polished,[result[0],...source.slice(1)])
  assert.equal(source[1],'')
})

test('image prompts do not receive scene lengths',async t => {
  const call = mock(t,{shots:['An amber landscape.']})
  await writeShots({...shot,media:'image',shots:['Mountains']})
  assert.equal(brief(call).shots[0].seconds,undefined)
})

test('persona edit includes notes without attached photos, IDs or voice',async t => {
  const call = mock(t,{description:'An explorer in an amber flight suit.'})
  const output = await enhancePersona({apiKey:shot.apiKey,profile})
  assert.equal(output,'An explorer in an amber flight suit.')
  assert.equal(brief(call).character.description,profile.description)
})

test('refuses missing artwork for explicitly requested analysis and missing notes for text alone',async t => {
  const call = mock(t,{})
  const opts = {apiKey:shot.apiKey,profile:{name:'Nova'}}
  await assert.rejects(enhancePersona({...opts,includePhotos:true}),/portrait/)
  await assert.rejects(enhancePersona(opts),/character notes/)
  await assert.rejects(writeShots({...shot,includePhotos:true}),/image references/)
  await assert.rejects(writeShots({...shot,shots:['@missing']}),/Unknown/)
  assert.equal(call.mock.callCount(),0)
})

for (const [name,output] of [
  ['short draft',['@Nova enters @ridge']],
  ['lost tag',['Enter @ridge','Look around']],
  ['invented tag',['@Nova enters @ridge','Follow @Luna']],
  ['empty shot',['@Nova enters @ridge','']],
  ['bad shot',['@Nova enters @ridge',4]]
]) {
  test('rejects '+name+' before changing a prompt',async t => {
    mock(t,{shots:output})
    await assert.rejects(writeShots(shot),/Original prompts kept/)
    assert.deepEqual(shot.shots,['@Nova enters @ridge',''])
  })
}

test('redacts a key reflected in an API error and does not retry with paid tokens',async t => {
  const call = mock(t,{error:{message:'No subscription for test-key'}},402)
  await assert.rejects(writeShots(shot),/No subscription for \[hidden\]/)
  assert.equal(call.mock.callCount(),1)
})

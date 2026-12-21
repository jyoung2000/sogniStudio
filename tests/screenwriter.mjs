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

test('single-shot editing uses the full timeline without touching any other shot',async t => {
  const call = mock(t,{shots:['ignored','Follow the ship toward the harbor.','ignored']})
  const shots = ['  @Nova starts   ', '', '  Dockside.\n']
  const options = {...shot,shots,durations:[15,11,10],task:'current',currentShot:1}
  const result = await writeShots(options)
  assert.deepEqual(result,[shots[0],'Follow the ship toward the harbor.',shots[2]])
  assert.deepEqual(brief(call).shots.map(s=>s.edit),[false,true,false])
  assert.deepEqual(brief(call).shots.map(s=>s.start),[0,15,26])
  await assert.rejects(writeShots({...options,currentShot:3}),/Select a shot/)
  assert.equal(call.mock.callCount(),1)
})

test('40 shots use one structured request with visual context and source offsets', async t => {
  const draft = Array.from({length:40},(_,i)=>'@Nova walks along @ridge at @video1 landmark '+i+'.')
  const call = mock(t,{shots:draft})
  const result = await writeShots({
    ...shot, shots:[shot.shots[0],...Array(39).fill('')], durations:Array(40).fill(15),
    assets:[...shot.assets,
      {kind:'video',tag:'@video1',role:'Camera movement',timeline:true,seconds:720,start:30,file:'sentinel'},
      {kind:'image',tag:'@image1',role:'Character @Nova',persona:'@Nova',file:'sentinel'}],
    visualStyle:{name:'sentinel',direction:'Painterly amber tones'},aspectRatio:'9:16'
  })
  assert.equal(call.mock.callCount(),1)
  assert.deepEqual(result,draft)
  const [,{body,headers}] = call.mock.calls[0].arguments
  assert.equal(headers['X-Sogni-Nonstream-Keepalive'],'true')
  const parsed = JSON.parse(body)
  assert.ok(parsed.max_tokens > 8192 && parsed.max_tokens <= 32768)
  const {minItems,maxItems} = parsed.response_format.json_schema.schema.properties.shots
  assert.equal(minItems,40)
  assert.equal(maxItems,40)
  const info = brief(call)
  assert.equal(info.aspectRatio,'9:16')
  assert.equal(info.visualStyle,'Painterly amber tones')
  assert.equal(info.shots.at(-1).start,585)
  assert.equal(info.shots.at(-1).sourceStart,615)
  assert.deepEqual(info.allowedTags,['@ridge','@video1','@Nova'])
  assert.equal(info.assets.at(-1).persona,'@Nova')
})

test('keeps quotes verbatim across languages and preserves repeated mentions',async t => {
  const shots = ['@Nova says “Hello!” then @Nova repeats «Hello!»', "A sign reads 'Don't turn left'."]
  const draft = ['Close on @Nova. "Hello!" @Nova repeats "Hello!"', 'An amber notice reads “Don\'t turn left”.']
  mock(t,{shots:draft})
  assert.deepEqual(await writeShots({...shot,shots}),draft)
})

for (const [label,source,text] of [
  ['altered dialogue','@Nova says “Hello, Sam!”','@Nova says “Howdy, Sam!”'],
  ['omitted inscription','The sign says 「おはよう」','The sign says 「こんにちは」'],
  ['reordered speech','"Yes." "No."','"No." "Yes."'],
  ['lost contraction',"The sign says 'Don't turn left'.","The sign says 'Go ahead'."],
  ['lost second reference','@Nova runs. @Nova turns.','@Nova runs and turns.']
]) {
  test('protects creator intent against '+label,async t => {
    const call = mock(t,{shots:[text]})
    await assert.rejects(writeShots({...shot,shots:[source]}),/Original prompts kept/)
    assert.equal(call.mock.callCount(),1)
  })
}

test('rejects injected handles in a persona draft without modifying its source',async t => {
  mock(t,{description:'Explorer in reflective gear with @unknown.'})
  await assert.rejects(enhancePersona({apiKey:shot.apiKey,profile}),/Original description kept/)
  assert.equal(profile.description,'Copper flight suit')
})

test('requires explicit video opt-in and usable source file before billing',async t => {
  const call = mock(t,{})
  const options = {...shot,includeVideoFrames:true}
  await assert.rejects(writeShots(options),/Add a reference video/)
  await assert.rejects(writeShots({...options,assets:[...shot.assets,{kind:'video',tag:'@video1'}]}),/Reattach/)
  assert.equal(call.mock.callCount(),0)
})

test('understands fenced multipart text after keepalive whitespace',async t => {
  const content = [{type:'text',text:'```json\n{"shots":'},{type:'text',text:'["@Nova enters @ridge","Done"]}\n```'}]
  t.mock.method(globalThis,'fetch',async()=>new Response('   '+JSON.stringify({
    choices:[{finish_reason:'stop',message:{content}}]
  })))
  assert.deepEqual(await writeShots(shot),['@Nova enters @ridge','Done'])
})

for (const [name,reply,reason] of [
  ['truncation',{choices:[{finish_reason:'length',message:{content:JSON.stringify({shots:shot.shots})}}]},/ran out of space/],
  ['malformed JSON',{choices:[{message:{content:'{"shots":["oops"'}}]},/incomplete draft/],
  ['late error',{error:{message:'Credit issue test-key'}},/Credit issue \[hidden\]/],
  ['tool call',{choices:[{finish_reason:'tool_calls',message:{content:JSON.stringify({shots:shot.shots})}}]},/stopped before/],
  ['refusal',{choices:[{finish_reason:'content_filter',message:{content:''}}]},/declined/]
]) {
  test('rejects '+name+' and makes no automatic retries',async t => {
    const call = t.mock.method(globalThis,'fetch',async()=>Response.json(reply))
    await assert.rejects(writeShots(shot),reason)
    assert.equal(call.mock.callCount(),1)
  })
}

test('one-minute H3 story receives the real render plan, frame continuity and vertical composition in one request',async t=>{
 const call=mock(t,{shots:['@Nova enters @ridge and follows the trail.']})
 await writeShots({...shot,shots:[shot.shots[0]],durations:[60],treatment:'whole',segments:[15,15,15,15],
   aspectRatio:'9:16',matchFrame:true,workflow:'Reference to video'})
 const b=brief(call)
 assert.deepEqual(b.renderSeconds,[15,15,15,15])
 assert.equal(b.workflow,'Reference to video')
 for(const phrase of ['H3','frame','vertical','continuous'])assert.ok(b.direction.join(' ').includes(phrase))
 assert.equal(call.mock.callCount(),1)
})

test('expansion can move a final quoted line out of the first shot while keeping it exact',async t=>{
 const draft=['@Nova climbs @ridge.','At the top @Nova says "Made it!"']
 mock(t,{shots:draft})
 assert.deepEqual(await writeShots({...shot,treatment:'expand',shots:['@Nova climbs @ridge and says "Made it!"','']}),draft)
})

import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const request=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params})
const input=[
 request(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'takechain-test',version:'1'}}),
 request(undefined,'notifications/initialized',{}),request(2,'tools/list',{})
].join('\n')+'\n'
const test=spawnSync(process.execPath,['node_modules/@sogni-ai/sogni-creative-agent-skill/desktop-extension/server/index.mjs'],{input,timeout:12000,encoding:'utf8',env:{PATH:process.env.PATH}})
assert.equal(test.status,0,test.stderr)
const results=test.stdout.trim().split('\n').map(s=>JSON.parse(s))
assert.ok(results.find(r=>r.id===1)?.result?.serverInfo)
const tools=results.find(r=>r.id===2)?.result?.tools
assert.ok(tools?.some(x=>/video/i.test(x.name)))
console.log('Sogni MCP ready with',tools.length,'tools')

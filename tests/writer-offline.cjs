// Hold a Studio draft open until the browser closes its original tab.
const fs=require('fs')
const dir=process.env.TEST_DIR
global.fetch=async(url,options)=>{
 if(url!=='https://api.sogni.ai/v1/chat/completions')return Response.json({},{status:401})
 if(options.headers.Authorization!=='Bearer private-test-key')throw Error('Incorrect authorization')
 const input=JSON.parse(options.body)
 const review=input.messages[0].content.includes('script critic')
 const brief=JSON.parse(input.messages[1].content)
 if(input.billing_mode!=='subscription'||!!brief.proposal!==review)throw Error('Unexpected request')
 fs.appendFileSync(dir+'/writer-calls',review?'review\n':'draft\n')
 if(!review)while(!fs.existsSync(dir+'/release-draft'))await new Promise(done=>setTimeout(done,100))
 const shots=brief.shots.map((_,i)=>(review?'Checked':'Draft')+' scene '+(i+1))
 return Response.json({choices:[{message:{content:JSON.stringify({shots})}}]})
}

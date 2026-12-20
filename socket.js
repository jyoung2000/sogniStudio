const sockets=new Map()
window.tcEvent=(id,event,data)=>sockets.get(id)?.receive(event,data)
export default class Socket {
 static OPEN=1
 static CONNECTING=0
 static CLOSING=2
 static CLOSED=3
 readyState=0
 id=crypto.randomUUID()
 constructor(url,options){
  const key=options?.headers?.['api-key']
  if(!key||new URL(url).origin!=='wss://socket.sogni.ai')throw Error('Invalid connection settings')
  sockets.set(this.id,this)
  if(window.Takechain){Takechain.connect(this.id,url,key);return}
  const ws=this.ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/connect')
  ws.onopen=()=>ws.send(JSON.stringify({key,url}))
  ws.onmessage=e=>this.receive(this.readyState===0?'open':'message',e.data)
  ws.onclose=e=>this.receive('close',e.code)
  ws.onerror=()=>this.receive('error')
 }
 receive(event,data){
  if(event==='open')this.readyState=1
  if(event==='close'){this.readyState=3;sockets.delete(this.id)}
  this['on'+event]?.({target:this,code:event==='close'?Number(data):undefined,reason:'',message:'Connection error',data:event==='message'?new Blob([data]):undefined})
 }
 send(data){if(this.ws)this.ws.send(data);else Takechain.send(this.id,data)}
 close(){this.readyState=2;if(this.ws)this.ws.close();else Takechain.close(this.id)}
}

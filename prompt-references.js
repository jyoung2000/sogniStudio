// Keep the native textarea for Android keyboards, selection, clipboard and
// undo. The inert copy paints the text without inserting markup into prompts.
export function highlightReferences(field){
 const box=document.createElement('div'),ink=document.createElement('div')
 box.className='refEditor'
 ink.className='refInk'
 ink.setAttribute('aria-hidden','true')
 field.before(box)
 box.append(ink,field)
 const scroll=()=>{
  ink.scrollTop=field.scrollTop
  ink.scrollLeft=field.scrollLeft
 }
 function layout(){
  if(ink.hidden||!field.clientWidth)return
  const css=getComputedStyle(field)
  for(const name of ['fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing',
   'wordSpacing','textAlign','direction','tabSize','padding','borderRadius','overflowWrap','whiteSpace'])
   ink.style[name]=css[name]
  ink.style.width=field.clientWidth+'px'
  ink.style.height=field.clientHeight+'px'
  ink.style.left=field.offsetLeft+field.clientLeft+'px'
  ink.style.top=field.offsetTop+field.clientTop+'px'
  scroll()
 }
 function paint(){
  const text=field.value
  const fragment=document.createDocumentFragment()
  let end=0
  // Do not treat the domain of an email address as a persona.
  for(const match of text.matchAll(/(?<![\w.@])@[\w-]+/g)){
   const mark=document.createElement('mark')
   mark.textContent=match[0]
   fragment.append(text.slice(end,match.index),mark)
   end=match.index+match[0].length
  }
  ink.hidden=!end
  box.classList.toggle('hasRefs',!!end)
  if(end)fragment.append(text.slice(end)+'\u200b')
  ink.replaceChildren(fragment)
  layout()
 }
 // Programmatic drafts, History and setRangeText do not fire input events.
 const value=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')
 Object.defineProperty(field,'value',{configurable:true,get:value.get,set(text){value.set.call(this,text);paint()}})
 const replace=field.setRangeText.bind(field)
 field.setRangeText=(...args)=>{replace(...args);paint()}
 field.addEventListener('input',paint)
 field.addEventListener('scroll',scroll,{passive:true})
 const resize=new ResizeObserver(layout)
 resize.observe(field)
 paint()
 return ()=>resize.disconnect()
}
